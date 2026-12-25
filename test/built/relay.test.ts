/** The built Worker over real connections: what's sent to Helen when an assistant or a browser hangs up, or when Cloudflare ends the handler that sends. */
import { createHash, randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { type RequestListener, request } from "node:http";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { afterEach, describe, expect, it } from "vitest";
import { unstable_readConfig } from "wrangler";
import { FakeHelen, PERSON } from "../emulator/helen.ts";
import { ROOT, WORKER } from "./build.ts";
import { until } from "./computer.ts";

const PIN = "2468";
const CLAUDE = "https://claude.ai/api/mcp/auth_callback";
const PASSWORD = "POST /uas/authn/3f1c-77-4b-9a-c2/submit";
const RENEWAL = "POST /v28/refresh";
const CONTRACTS = "GET /v28/contract/list";

/** The object, whose handler marks what it sends with `X-Way`, and is gone once an answer isn't there in time */
const around = (waits: number) => `import server, { HelenVault as Real } from "./index.js";
export default server;
let gone = false;
const over = (relay) => relay && (async (request, ...rest) => {
  if (gone) throw new Error("The handler is gone");
  let timer;
  const late = new Promise((_, no) => (timer = setTimeout(() => ((gone = true), no(new Error("The handler is gone"))), ${waits})));
  return Promise.race([relay({ ...request, headers: { ...request.headers, "X-Way": "handler" } }, ...rest), late]).finally(() => clearTimeout(timer));
});
export class HelenVault extends Real {
  ask(question, relay) { return super.ask(question, over(relay)); }
  signIn(tx, tries, person, relay) { return super.signIn(tx, tries, person, over(relay)); }
}`;

const undo: (() => unknown)[] = [];
afterEach(async () => {
  for (const fn of undo.splice(0).reverse()) await fn();
});

async function server({ waits = 60_000 } = {}) {
  const helen = new FakeHelen();
  helen.clock = Date.now();
  /** What Helen got, and whether it came by way of the handler */
  const heard: { what: string; way: string | undefined }[] = [];
  /** An answer in place of the imitation's. `stops`: its page begins and never ends */
  const over: { instead: (what: string) => { status: number; headers?: Record<string, string>; stops: true } | Promise<undefined> | undefined } = { instead: () => undefined };
  const outbound: RequestListener = async (req, res) => {
    const url = new URL(req.url!, `https://${req.headers.host}`);
    const what = `${req.method} ${url.pathname}`;
    heard.push({ what, way: req.headers["x-way"] as string | undefined });
    const body = await text(req);
    const other = await over.instead(what);
    if (other) return void res.writeHead(other.status, other.headers).write("{");
    const headers = { Cookie: req.headers.cookie ?? "", Authorization: req.headers.authorization ?? "", "x-device-id": String(req.headers["x-device-id"]) };
    const answer = await helen.send({ url, method: req.method as "GET", headers, body, timeoutMs: 0 });
    for (const name of ["location", "content-type"]) if (answer.headers.get(name)) res.setHeader(name, answer.headers.get(name)!);
    res.setHeader("Set-Cookie", answer.setCookies);
    res.writeHead(answer.status).end(answer.body);
  };
  const config = unstable_readConfig({ config: join(ROOT, "wrangler.jsonc") });
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      host: "127.0.0.1",
      port: 0,
      modulesRoot: WORKER,
      modules: [
        { type: "ESModule", path: join(WORKER, "around.js"), contents: around(waits) },
        { type: "ESModule", path: join(WORKER, "index.js") },
        ...readdirSync(WORKER).filter((f) => f.endsWith(".yml")).map((f) => ({ type: "Text" as const, path: join(WORKER, f), contents: readFileSync(join(WORKER, f), "utf8") })),
      ],
      compatibilityDate: config.compatibility_date!,
      compatibilityFlags: config.compatibility_flags,
      durableObjects: Object.fromEntries(config.durable_objects.bindings.map((b) => [b.name, { className: b.class_name!, useSQLite: true }])),
      kvNamespaces: config.kv_namespaces.map((k) => k.binding),
      bindings: { OWNER_PIN: PIN },
      // Real connections, so that a page can begin and never end
      outboundService: { node: outbound },
      // Past Miniflare's own front, which goes on with a request whose sender has left
      unsafeDirectSockets: [{ host: "127.0.0.1", port: 0 }],
    }),
  );
  undo.push(() => mf.dispose());
  const { origin } = await mf.ready;

  /** A browser without scripts */
  const cookies = new Map<string, string>();
  const headers = () => ({ Origin: origin, "Content-Type": "application/x-www-form-urlencoded", Cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join("; ") });
  const open = async (path: string, body?: string): Promise<string> => {
    const res = await fetch(new URL(path, origin), { redirect: "manual", headers: headers(), ...(body !== undefined && { method: "POST", body }) });
    for (const c of res.headers.getSetCookie()) cookies.set(c.slice(0, c.indexOf("=")), c.slice(c.indexOf("=") + 1).split(";")[0]!);
    const to = res.headers.get("location");
    return to?.startsWith("/") ? open(to) : (to ?? res.text());
  };
  /** Where a page's form goes, filled in */
  const filled = (html: string, fields: Record<string, string>) => {
    const form = /<form[^>]*method="post"[^]*?<\/form>/.exec(html)?.[0] ?? "";
    const hidden = [...form.matchAll(/<input type="hidden" name="([^"]*)" value="([^"]*)"/g)].map((m) => [m[1]!, m[2]!]);
    return { path: /action="([^"]*)"/.exec(form)?.[1]?.replaceAll("&amp;", "&") ?? "/", body: new URLSearchParams({ ...Object.fromEntries(hidden), ...fields }).toString() };
  };
  const send = (html: string, fields: Record<string, string>) => {
    const { path, body } = filled(html, fields);
    return open(path, body);
  };

  /** Sends this, and breaks the connection off once `asked` is true */
  const hangUp = async (path: string, with_: Record<string, string>, body: string, asked: () => boolean): Promise<void> => {
    // Tokens are for the server's usual address
    const left = request(new URL(path, await mf.unsafeGetDirectURL()).href, { method: "POST", headers: { ...with_, Host: new URL(origin).host } }).on("error", () => undefined);
    left.end(body);
    await until("Helen to be asked", asked);
    left.socket!.resetAndDestroy();
    // Long enough for the server to notice
    await new Promise((r) => setTimeout(r, 300));
  };

  /** The page for the login, behind the PIN */
  const loginPage = async () => send(await open("/"), { pin: PIN });
  const signIn = async () => void (await send(await loginPage(), PERSON));
  const connect = async (): Promise<string> => {
    const json = { "Content-Type": "application/json" };
    const { client_id } = (await (await fetch(`${origin}/register`, { method: "POST", headers: json, body: JSON.stringify({ client_name: "Test", redirect_uris: [CLAUDE], token_endpoint_auth_method: "none" }) })).json()) as { client_id: string };
    const verifier = randomBytes(32).toString("base64url");
    const query = new URLSearchParams({ response_type: "code", client_id, redirect_uri: CLAUDE, state: "st", code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256" });
    const back = await send(await open(`/authorize?${query}`), { pin: PIN });
    const code = /[?&;]code=([^&"]+)/.exec(back)![1]!;
    const token = await fetch(`${origin}/token`, { method: "POST", body: new URLSearchParams({ client_id, grant_type: "authorization_code", code: decodeURIComponent(code), redirect_uri: CLAUDE, code_verifier: verifier }) });
    return ((await token.json()) as { access_token: string }).access_token;
  };
  const assistant = async (token: string, mode: "auto" | "legacy" = "auto", how: typeof fetch = fetch) => {
    const client = new Client({ name: "test", version: "1" }, { versionNegotiation: { mode } });
    await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", origin), { requestInit: { headers: { Authorization: `Bearer ${token}` } }, fetch: how }));
    return async (name: string, args: Record<string, unknown> = {}) => ((await client.callTool({ name, arguments: args })).content as { text: string }[])[0]!.text;
  };
  /** An assistant asks this, and hangs up once `asked` is true */
  const asksAndLeaves = async (token: string, mode: "auto" | "legacy", tool: string, args: Record<string, unknown>, asked: () => boolean) => {
    let done = false;
    const ask = await assistant(token, mode, async (url, init) => {
      if (!String(init?.body).includes('"tools/call"')) return fetch(url, init);
      await hangUp("/mcp", Object.fromEntries(new Headers(init!.headers)), String(init!.body), asked);
      done = true;
      return new Promise(() => undefined);
    });
    void ask(tool, args).catch(() => undefined);
    await until("the assistant to leave", () => done);
  };
  /** Holds back the answer to this until `go` */
  const hold = (which: string) => {
    let go = () => {};
    const held = new Promise<undefined>((resolve) => (go = () => resolve(undefined)));
    over.instead = (what) => (what === which ? held : undefined);
    return () => go();
  };
  const vaults = await mf.getDurableObjectNamespace("VAULT");
  const isKept = async () => (await (vaults.get(vaults.idFromName("owner")) as unknown as { loginInfo(): Promise<unknown> }).loginInfo()) !== null;
  const count = (what: string) => heard.filter((h) => h.what === what).length;
  return { helen, isKept, heard, over, count, hold, headers, filled, hangUp, loginPage, signIn, connect, assistant, asksAndLeaves };
}

describe("hanging up", () => {
  it.each([
    ["auto", RENEWAL],
    ["legacy", RENEWAL],
    ["auto", CONTRACTS],
    ["legacy", CONTRACTS],
  ] as const)("as an assistant (%s) doesn't make Helen asked twice for %s", async (mode, which) => {
    const at = await server();
    await at.signIn();
    const token = await at.connect();
    if (which === RENEWAL) at.helen.forgetTokens();
    at.heard.length = 0;
    const go = at.hold(which);
    await at.asksAndLeaves(token, mode, "electricity_contract", {}, () => at.count(which) > 0);
    // Behind the first, whose answer it can use
    const second = (await at.assistant(token))("electricity_contract");
    go();
    expect(await second).toContain("contract");
    expect(at.count(which)).toBe(1);
    expect(new Set(at.heard.map((h) => h.way))).toEqual(new Set(["handler"]));
    expect(at.helen.passwords).toBe(1);
  });

  it("as a browser doesn't make the password sent twice, and the login is kept", async () => {
    const at = await server();
    const { path, body } = at.filled(await at.loginPage(), PERSON);
    const go = at.hold(PASSWORD);
    await at.hangUp(path, at.headers(), body, () => at.count(PASSWORD) > 0);
    go();
    await until("the login to be kept", at.isKept);
    expect(at.helen.passwords).toBe(1);
    expect(new Set(at.heard.map((h) => h.way))).toEqual(new Set(["handler"]));
  });
});

describe("a handler that ended with a request on its way", () => {
  const lost = async () => {
    const at = await server({ waits: 3_000 });
    await at.signIn();
    const ask = await at.assistant(await at.connect());
    at.heard.length = 0;
    return { ...at, ask: () => ask("electricity_contract") };
  };

  it("lets what's read be asked for once more", async () => {
    const at = await lost();
    let first = true;
    at.over.instead = (what) => (what === CONTRACTS && first ? ((first = false), new Promise(() => undefined)) : undefined);
    expect(await at.ask()).not.toContain("didn't answer");
    expect(at.heard.filter((h) => h.what === CONTRACTS).map((h) => h.way)).toEqual(["handler", undefined]);
  });

  it("never lets a renewal be sent again, whose token is good once", async () => {
    const at = await lost();
    at.helen.forgetTokens();
    at.over.instead = (what) => (what === RENEWAL ? new Promise(() => undefined) : undefined);
    expect(await at.ask()).toContain("Helen didn't answer");
    expect(at.count(RENEWAL)).toBe(1);
  });

  it.each([
    ["a 403", { status: 403 }, "refused"],
    ["a 429", { status: 429 }, "too many requests"],
    ["a browser check", { status: 503, headers: { "cf-mitigated": "challenge" } }, "asks for a browser"],
  ])("never follows %s with another try, though its page was lost", async (_, no, says) => {
    const at = await lost();
    at.over.instead = () => ({ ...no, stops: true });
    expect(await at.ask()).toContain(says);
    expect(await at.ask()).toContain(says);
    expect(at.heard).toHaveLength(1);
  });
});
