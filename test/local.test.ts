import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, test, vi } from "vitest";
import pkg from "../package.json" with { type: "json" };
import { fetchOnce } from "../src/fetch-once.ts";
import { MOST_BYTES } from "../src/helen/send.ts";
import { sendOnce } from "../src/local/send-once.ts";
import { apart, Cancelled, typed, type Terminal } from "../scripts/type.ts";
import { FakeHelen, PERSON, PRIVATE } from "./emulator/helen.ts";

const closing: (() => void)[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  for (const close of closing.splice(0)) close();
});

describe("one request", () => {
  async function against(listener: RequestListener) {
    let heard = 0;
    const server = createServer((req, res) => (heard++, listener(req, res)));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    closing.push(() => (server.closeAllConnections(), void server.close()));
    vi.stubEnv("FAKE_HELEN", `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    const ask = (timeoutMs = 5000, method: "GET" | "POST" = "GET") => sendOnce({ url: new URL("https://login.helen.fi/uas?a=1"), method, headers: { "User-Agent": "helen-mcp-app/test" }, timeoutMs });
    return { ask, heard: () => heard };
  }

  test("brings back the answer, and goes out once, also after a 421", async () => {
    const { ask, heard } = await against((req, res) => res.writeHead(421, { "Set-Cookie": ["a=1", "b=2"], "X-Own": "yes" }).end(`${req.method} ${req.headers.host} ${req.url} ${req.headers["user-agent"]} ${req.headers["accept-encoding"]} ${req.headers["content-length"]} ä`));
    const reply = await ask(5000, "POST");
    expect([reply.status, reply.setCookies, reply.headers.get("X-Own"), reply.headers.get("other"), reply.body]).toEqual([421, ["a=1", "b=2"], "yes", null, "POST login.helen.fi /uas?a=1 helen-mcp-app/test identity 0 ä"]);
    expect(heard()).toBe(1);
  });

  test("gives up in time, and says how far it came", async () => {
    const silent = await against(() => undefined);
    await expect(silent.ask(100)).rejects.toMatchObject({ timedOut: true });
    const half = await against((_, res) => void res.writeHead(200, { "Content-Length": "100" }).write("half"));
    await expect(half.ask(200)).rejects.toMatchObject({ timedOut: true, reached: "beginning" });
    const broken = await against((req) => void req.socket.destroy());
    await expect(broken.ask()).rejects.toMatchObject({ timedOut: false });
    const breaksOff = await against((_, res) => void res.writeHead(200, { "Content-Length": "100" }).write("half", () => res.destroy()));
    await expect(breaksOff.ask()).rejects.toMatchObject({ timedOut: false, reached: "beginning" });
    const switches = await against((_, res) => void res.socket!.end("HTTP/1.1 101 Switching Protocols\r\nConnection: upgrade\r\nUpgrade: x\r\n\r\n"));
    await expect(switches.ask()).rejects.toMatchObject({ timedOut: false });
  });

  test("takes a part of an answer that's too long for nothing", async () => {
    const sized = (size: number) => against((_, res) => void res.end("x".repeat(size)));
    expect((await (await sized(MOST_BYTES)).ask(20_000)).body).toHaveLength(MOST_BYTES);
    await expect((await sized(MOST_BYTES + 1)).ask(20_000)).rejects.toMatchObject({ reached: "beginning", timedOut: false });
  });

  test.each([[403, {}], [429, {}], [503, { "cf-mitigated": "challenge" }]])("takes a %i %j for one also when its page breaks off", async (status, headers) => {
    const { ask, heard } = await against((_, res) => void res.writeHead(status, { "Content-Length": "100", ...headers }).write("half", () => res.destroy()));
    expect(await ask()).toMatchObject({ status, body: "" });
    expect(heard()).toBe(1);
  });

  test("never leaves this computer in a test", async () => {
    await expect(sendOnce({ url: new URL("https://login.helen.fi/"), method: "GET", headers: {}, timeoutMs: 1000 })).rejects.toMatchObject({ reached: "nothing" });
  });
});

describe("one request from Cloudflare", () => {
  /** As the Worker sends it: with fetch() */
  async function against(listener: RequestListener) {
    let heard = 0;
    const server = createServer((req, res) => (heard++, listener(req, res)));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    closing.push(() => (server.closeAllConnections(), void server.close()));
    const url = new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/uas?a=1`);
    return { ask: (timeoutMs = 5000) => fetchOnce({ url, method: "POST", headers: { "User-Agent": "helen-mcp-app/test" }, body: "b=ä", timeoutMs }), heard: () => heard };
  }

  test("brings back the answer, and follows no redirect", async () => {
    const { ask, heard } = await against((req, res) => res.writeHead(302, { "Set-Cookie": ["a=1", "b=2"], Location: "/other" }).end(`${req.method} ${req.url} ${req.headers["user-agent"]} ä`));
    const reply = await ask();
    expect([reply.status, reply.setCookies, reply.headers.get("location"), reply.body]).toEqual([302, ["a=1", "b=2"], "/other", "POST /uas?a=1 helen-mcp-app/test ä"]);
    expect(heard()).toBe(1);
  });

  test("takes a no for one also when its page never ends", async () => {
    const { ask } = await against((_, res) => void res.writeHead(403, { "Content-Length": "100" }).write("half"));
    expect(await ask(200)).toMatchObject({ status: 403, body: "" });
  });

  test("gives up in time, and takes a part for nothing", async () => {
    await expect((await against(() => undefined)).ask(100)).rejects.toMatchObject({ timedOut: true });
    await expect((await against((_, res) => void res.writeHead(200, { "Content-Length": "100" }).write("half"))).ask(200)).rejects.toMatchObject({ timedOut: true, reached: "beginning" });
    expect((await (await against((_, res) => void res.end("x".repeat(MOST_BYTES)))).ask(20_000)).body).toHaveLength(MOST_BYTES);
    await expect((await against((_, res) => void res.end("x".repeat(MOST_BYTES + 1)))).ask(20_000)).rejects.toMatchObject({ timedOut: false, reached: "beginning" });
  });
});

describe("typing in the terminal", () => {
  function terminal() {
    const input = Object.assign(new EventEmitter(), { isTTY: true, setRawMode: vi.fn(), resume: vi.fn(), pause: vi.fn(), setEncoding: vi.fn() });
    let shown = "";
    const output = { write: (text: string) => ((shown += text), true) };
    return { t: { input, output } as unknown as Terminal, type: (...pieces: string[]) => pieces.forEach((p) => input.emit("data", p)), shown: () => shown, input };
  }

  test("shows a password's letters nowhere", async () => {
    const { t, type, shown, input } = terminal();
    const asked = typed(t, "Password: ", false);
    type("s", "älä", "x", "\u007f", "\u001b[D", "7\r");
    expect(await asked).toBe("sälä7");
    expect(shown()).toBe("Password: \n");
    expect(input.setRawMode.mock.calls).toEqual([[true], [false]]);
    expect(input.listenerCount("data")).toBe(0);
  });

  test("shows a username while it's typed, on a screen that's forgotten", async () => {
    const { t, type, shown } = terminal();
    const asked = apart(t, () => typed(t, "Username: ", true));
    type("ai", "x", "\b", "no", "\n");
    expect(await asked).toBe("aino");
    expect(shown()).toBe("\u001b[?1049h\u001b[HUsername: aix\b \bno\n\u001b[?1049l");
  });

  test("stops at Ctrl and C, and gives the screen back", async () => {
    const { t, type, shown } = terminal();
    const asked = apart(t, () => typed(t, "Password: ", false));
    type("abc\u0003");
    await expect(asked).rejects.toBeInstanceOf(Cancelled);
    expect(shown().endsWith("\u001b[?1049l")).toBe(true);
  });
});

/** The program as a person starts it, on a terminal that's only pretended (test/support/terminal.mjs). */
describe("npm run probe", () => {
  async function run(typing: string, address = "") {
    const path = (name: string) => fileURLToPath(new URL(name, import.meta.url).href);
    const program = spawn(process.execPath, ["--import", path("support/offline.mjs"), "--import", path("support/terminal.mjs"), path("../scripts/probe.ts")], { env: { ...process.env, FAKE_HELEN: address, TYPED: typing, NODE_OPTIONS: "" } });
    let said = "";
    for (const stream of [program.stdout, program.stderr]) stream.setEncoding("utf8").on("data", (text: string) => (said += text));
    const code = await new Promise<number | null>((resolve) => program.once("close", resolve));
    // What a person can copy from the window afterwards: the other screen is gone
    return { code, said, left: said.replace(/\u001b\[\?1049h[^]*?\u001b\[\?1049l/g, "") };
  }

  test("signs in, prints and leaves nothing of what was typed", { timeout: 60_000 }, async () => {
    const fake = new FakeHelen();
    fake.clock = Date.now();
    fake.wait = async () => undefined;
    const { address, close } = await fake.listen();
    closing.push(close);
    const { code, said, left } = await run(`${PERSON.username}\r${PERSON.password}\r`, address);
    expect(left).toContain("Everything worked. 17 requests");
    expect(code).toBe(0);
    expect(said).toContain(PERSON.username);
    expect(said).not.toContain(PERSON.password);
    expect(PRIVATE.filter((word) => left.toLowerCase().includes(word.toLowerCase()))).toEqual([]);
    expect(new Set(fake.requests.map((r) => r.headers["user-agent"]))).toEqual(new Set([`helen-mcp-app/${pkg.version}`]));
  });

  test("sends nothing when nothing is typed, or when it's stopped", { timeout: 30_000 }, async () => {
    expect(await run("\r")).toMatchObject({ code: 1, left: "Nothing was typed, so nothing was sent.\n" });
    expect(await run("aino\rabc\u0003")).toMatchObject({ code: 1, left: "Stopped. Nothing was sent.\n" });
  });
});
