/** The Worker's own bundle in workerd, with its OAuth, an assistant's MCP client, and a person's browser. */
import { createHash, randomBytes } from "node:crypto";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { chromium, type Browser } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { unstable_readConfig } from "wrangler";
import pkg from "../../package.json" with { type: "json" };
import { wordsIn } from "../../src/words.ts";
import { FakeHelen, PERSON } from "../emulator/helen.ts";
import { OFFLINE, accessible } from "./browser.ts";
import { ROOT, WORKER } from "./build.ts";
import { until } from "./computer.ts";

const PIN = "2468";
const CLAUDE = "https://claude.ai/api/mcp/auth_callback";

let mf: Miniflare;
let origin: string;
let helen: FakeHelen;
const HELEN = new Set(["login.helen.fi", "www.helen.fi", "api.oma.helen.fi"]);
/** Hosts it asked, in order */
let hosts: string[];

async function outbound(request: Request): Promise<Response> {
  const url = new URL(request.url);
  hosts.push(url.host);
  if (!HELEN.has(url.host)) return new Response("not imitated", { status: 599 });
  const header = (name: string) => ({ [name]: request.headers.get(name) ?? "" });
  const answer = await helen.send({ url, method: request.method as "GET", headers: { ...header("Cookie"), ...header("Authorization"), ...header("x-device-id"), ...header("User-Agent") }, body: await request.text(), timeoutMs: 0 });
  const out = new Headers();
  for (const name of ["location", "content-type"]) if (answer.headers.get(name)) out.set(name, answer.headers.get(name)!);
  for (const c of answer.setCookies) out.append("Set-Cookie", c);
  return new Response(answer.body, { status: answer.status, headers: out });
}

beforeEach(async () => {
  [helen, hosts] = [new FakeHelen(), []];
  helen.clock = Date.now();
  const config = unstable_readConfig({ config: join(ROOT, "wrangler.jsonc") });
  mf = new Miniflare(
    convertV4MiniflareOptions({
      host: "127.0.0.1",
      port: 0,
      modulesRoot: WORKER,
      modules: [
        { type: "ESModule", path: join(WORKER, "index.js") },
        ...readdirSync(WORKER).filter((f) => f.endsWith(".yml")).map((f) => ({ type: "Text" as const, path: join(WORKER, f) })),
      ],
      compatibilityDate: config.compatibility_date!,
      compatibilityFlags: config.compatibility_flags,
      durableObjects: Object.fromEntries(config.durable_objects.bindings.map((b) => [b.name, { className: b.class_name!, useSQLite: true }])),
      kvNamespaces: config.kv_namespaces.map((k) => k.binding),
      // As the build of a copy without its update workflow sets it
      bindings: { OWNER_PIN: PIN, UPDATES_OFF: "someone/my-copy#main" },
      outboundService: (request: unknown) => outbound(request as Request) as never,
    }),
  );
  origin = (await mf.ready).origin;
});
afterEach(() => mf.dispose());

const post = (path: string, body: URLSearchParams | string, headers: Record<string, string> = {}) => fetch(origin + path, { method: "POST", body, headers, redirect: "manual" });

async function register(redirectUri: string): Promise<string> {
  const res = await post("/register", JSON.stringify({ client_name: "Test", redirect_uris: [redirectUri], token_endpoint_auth_method: "none" }), { "Content-Type": "application/json" });
  expect(res.status).toBe(201);
  return ((await res.json()) as { client_id: string }).client_id;
}

async function authorization(redirectUri = CLAUDE) {
  const clientId = await register(redirectUri);
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const query = new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: redirectUri, state: "st", code_challenge: challenge, code_challenge_method: "S256" });
  const token = async (fields: Record<string, string>) => post("/token", new URLSearchParams({ client_id: clientId, ...fields }));
  return {
    url: `${origin}/authorize?${query}`,
    exchange: async (code: string) => (await (await token({ grant_type: "authorization_code", code, redirect_uri: redirectUri, code_verifier: verifier })).json()) as { access_token: string; refresh_token: string },
    refresh: (refresh_token: string) => token({ grant_type: "refresh_token", refresh_token }),
  };
}

/** Speaks the newest protocol both know, or the one that the client's own default is. `speaks` says which. */
async function assistant(accessToken: string, mode: "auto" | "legacy" = "auto") {
  const client = new Client({ name: "test", version: "1" }, { versionNegotiation: { mode } });
  await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", origin), { requestInit: { headers: { Authorization: `Bearer ${accessToken}` } } }));
  const ask = async (name: string, args: Record<string, unknown> = {}) => ((await client.callTool({ name, arguments: args })).content as { text: string }[])[0]!.text;
  return Object.assign(ask, { speaks: client.getNegotiatedProtocolVersion() });
}

describe("the Worker", () => {
  it("lets nobody in without a token, and says where to get one", async () => {
    const res = await post("/mcp", "{}", { "Content-Type": "application/json" });
    expect(res.status).toBe(401);
    expect(res.headers.get("WWW-Authenticate")).toContain("resource_metadata");
    expect(((await (await fetch(`${origin}/.well-known/oauth-authorization-server`)).json()) as { registration_endpoint: string }).registration_endpoint).toBe(`${origin}/register`);
    expect((await fetch(`${origin}/signin?t=x.y`)).status).toBe(410);
    expect((await fetch(`${origin}/nothing`)).status).toBe(404);
    expect(await (await fetch(`${origin}/muse.md`)).text()).toContain(`https://${new URL(origin).host}/mcp`);
    expect(hosts).toEqual([]);
  });

  it("limits how many apps can register, and never makes itself a way to other sites", async () => {
    for (let i = 0; i < 5; i++) await register(CLAUDE);
    expect((await post("/register", JSON.stringify({ redirect_uris: [CLAUDE] }), { "Content-Type": "application/json" })).status).toBe(429);
    const odd = await fetch(`${origin}/authorize?client_id=none&redirect_uri=https://evil.example/&response_type=code`, { redirect: "manual" });
    expect(odd.status).toBe(400);
    expect(odd.headers.get("Location")).toBeNull();
  });
});

describe("a person with a browser", () => {
  let browser: Browser;
  beforeAll(async () => void (browser = await chromium.launch(OFFLINE)));
  afterAll(() => browser?.close());

  it.each(["fi-FI", "en-GB"] as const)("sees at once that a login is on its way, and sends it once, in %s", async (locale) => {
    const w = wordsIn(locale.slice(0, 2) as "fi" | "en");
    const context = await browser.newContext({ locale });
    const page = await context.newPage();
    const heading = (name: string) => page.getByRole("heading", { level: 1, name }).waitFor();
    const enterPin = async () => {
      await heading(w.enterPin);
      await page.getByLabel(w.yourPin).fill(PIN);
      await page.getByRole("button", { name: w.next, exact: true }).click();
      await heading(w.logInTo);
    };
    // Nothing can be asked of a page whose answer is on its way, so it tells by itself, after each press
    const told: { ignored: boolean; shows: string; says: string }[] = [];
    page.on("console", (m) => m.text().startsWith("{") && told.push(JSON.parse(m.text()) as (typeof told)[number]));
    await page.addInitScript({
      content: `addEventListener("submit", (event) => setTimeout(() => console.log(JSON.stringify({
        ignored: event.defaultPrevented, shows: document.querySelector(".busy")?.textContent, says: document.querySelector("[role=status]")?.textContent }))))`,
    });

    await page.goto(origin);
    await enterPin();
    // Back, and the button there works again
    await page.goBack();
    await enterPin();

    await page.getByLabel(w.username).fill(PERSON.username);
    await page.getByLabel(w.password).fill(PERSON.password);
    const { x, y } = (await page.getByRole("button", { name: w.logIn, exact: true }).boundingBox())!;
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    helen.before = () => held;
    let posts = 0;
    page.on("request", (request) => request.method() === "POST" && posts++);
    told.length = 0;
    await page.mouse.click(x + 9, y + 9);
    await page.mouse.click(x + 9, y + 9);
    await page.keyboard.press("Enter");
    await until("three presses", () => told.length === 3);
    const busy = { shows: w.loggingIn, says: w.loggingIn };
    expect(told).toEqual([{ ignored: false, ...busy }, { ignored: true, ...busy }, { ignored: true, ...busy }]);
    await until("Helen to be asked", () => helen.requests.length > 0);
    release();
    await heading(w.loggedIn);
    expect(posts).toBe(1);
    expect(helen.passwords).toBe(1);
    await context.close();
  });

  it("logs in without scripts as well", async () => {
    const w = wordsIn("en");
    const context = await browser.newContext({ locale: "en-GB", javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto(origin);
    await page.getByLabel(w.yourPin).fill(PIN);
    await page.getByRole("button", { name: w.next, exact: true }).click();
    await page.getByLabel(w.username).fill(PERSON.username);
    await page.getByLabel(w.password).fill(PERSON.password);
    await page.getByRole("button", { name: w.logIn, exact: true }).click();
    await page.getByRole("heading", { level: 1, name: w.loggedIn }).waitFor();
    expect(helen.passwords).toBe(1);
    await context.close();
  });

  it.each(["fi-FI", "en-GB"] as const)("gets from the plain address to an assistant that answers, in %s", async (locale) => {
    const w = wordsIn(locale.slice(0, 2) as "fi" | "en");
    const context = await browser.newContext({ locale, permissions: ["clipboard-read", "clipboard-write"] });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("console", (m) => m.type() === "error" && !/status of 400/.test(m.text()) && errors.push(m.text()));
    const heading = async (text: string) => {
      await page.getByRole("heading", { level: 1, name: text }).waitFor();
      await accessible(page);
    };

    const press = (name: string) => page.getByRole("button", { name, exact: true }).click();
    const follow = (name: string) => page.getByRole("link", { name, exact: true }).click();

    // The only address anyone types
    await page.goto(origin);
    await heading(w.enterPin);
    await page.getByLabel(w.yourPin).fill("0000");
    await page.keyboard.press("Enter");
    await page.getByText(w.pinWrong).waitFor();
    // The field that was wrong has the cursor
    await page.keyboard.type(PIN);
    await page.keyboard.press("Enter");
    await heading(w.logInTo);
    await page.getByLabel(w.username).fill(PERSON.username);
    await page.getByLabel(w.password).fill(PERSON.password);
    await press(w.logIn);
    await heading(w.loggedIn);
    await follow(w.next);
    await heading(w.whichAssistant);
    await follow("Claude");
    await heading(w.copyAddress);
    // Copying the address goes on to the next step
    await follow(w.copy);
    await heading(w.addIn("Claude"));
    const address = await page.evaluate("navigator.clipboard.readText()");
    expect(address).toBe(`${origin}/mcp`);

    // What an assistant does with the address: it's told where to ask for a way in
    const refused = await fetch(address as string, { method: "POST", body: "{}", headers: { "Content-Type": "application/json" } });
    expect(refused.headers.get("WWW-Authenticate")).toContain(`resource_metadata="${origin}/.well-known/oauth-protected-resource`);
    const auth = await authorization();
    let back = "";
    await context.route("https://claude.ai/**", (route) => {
      back = route.request().url();
      return route.fulfill({ body: "back" });
    });
    await page.goto(auth.url);
    await heading(w.letUse("Claude"));
    await page.getByLabel(w.yourPin).fill(PIN);
    await press(w.allow);
    await page.waitForURL("https://claude.ai/**");
    expect(errors).toEqual([]);

    const { access_token, refresh_token } = await auth.exchange(new URL(back).searchParams.get("code")!);
    const ask = await assistant(access_token);
    expect(ask.speaks).toBe("2026-07-28");
    const older = await assistant(access_token, "legacy");
    expect(older.speaks).toBe("2025-11-25");
    expect(await older("electricity_account")).toContain("There's a login for Helen here");
    expect(await ask("electricity_use", { period: "last_7_days" })).toMatch(/^Electricity use, .*: \d+ kWh/);
    expect(await ask("electricity_cost", { period: "last_12_months" })).toMatch(/€[\d.]+ = energy €[\d.]+/);
    expect(helen.passwords).toBe(1);
    expect(helen.atOnce).toBe(1);
    expect(new Set(hosts)).toEqual(HELEN);
    expect(new Set(helen.requests.map((r) => r.headers["User-Agent"]))).toEqual(new Set([`helen-mcp-app/${pkg.version}`]));

    // Disconnected in Settings: refused at once, also with a new token
    await page.goto(`${origin}/settings`);
    await page.getByLabel(w.yourPin).fill(PIN);
    await page.keyboard.press("Enter");
    await heading(w.settings);
    const updates = await page.getByRole("link", { name: w.updates }).getAttribute("href");
    const editor = new URL((await fetch(origin + updates, { redirect: "manual" })).headers.get("Location")!);
    expect(editor.pathname).toBe("/someone/my-copy/new/main");
    expect(editor.searchParams.get("value")).toContain("name: Update helen-mcp-app");
    await page.getByRole("link", { name: w.assistants }).click();
    await heading(w.whoCanUse);
    await page.getByRole("link", { name: "Claude" }).click();
    await page.getByRole("button", { name: w.disconnect }).click();
    await heading(w.disconnected("Claude"));
    await expect(assistant(access_token)).rejects.toThrow();
    expect((await auth.refresh(refresh_token)).status).toBe(400);
    // Deleted in Settings: the plain address asks for it again
    await follow(w.backToSettings);
    await page.getByRole("link", { name: w.helenLogin }).click();
    await follow(w.deleteIt);
    await heading(w.deleteLogin);
    await press(w.delete);
    await heading(w.deleted);
    await page.goto(origin);
    await heading(w.enterPin);
    await context.close();
  });
});
