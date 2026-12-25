import { spawn } from "node:child_process";
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { request as http } from "node:http";
import { createServer } from "node:net";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import pkg from "../../package.json" with { type: "json" };
import { PERSON } from "../emulator/helen.ts";
import { COMMAND } from "./build.ts";
import { PIN, browserAt, running, startComputer, until, type Computer } from "./computer.ts";

let computer: Computer;
beforeEach(async () => {
  computer = await startComputer();
});
afterEach(async () => {
  const strays = computer?.strays();
  await computer?.stop();
  expect(strays).toEqual([]);
});

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const LOGGED_IN = "There's a login for Helen here";

/** An assistant that speaks plain JSON-RPC, to see every line it's given. Resolves once it's connected. */
async function bareAssistant() {
  const child = computer.start();
  const lines: string[] = [];
  const errors: string[] = [];
  createInterface({ input: child.stdout }).on("line", (l) => lines.push(l));
  child.stderr.on("data", (d) => errors.push(String(d)));
  const send = (m: object) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...m })}\n`);
  const exit = new Promise<number | null>((r) => child.once("exit", r));
  send({ id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } });
  await until("the server to answer", () => lines.length === 1);
  send({ method: "notifications/initialized" });
  return { child, lines, errors, send, exit };
}

describe("the command on the owner's own computer", () => {
  it("logs in to Helen and answers, as on Cloudflare", async () => {
    const app = await computer.assistant();
    expect(await app.say("electricity_use")).toMatch(/http:\/\/127\.0\.0\.1:\d+\/signin\?t=/);
    await computer.owner();
    expect(await app.say("electricity_use", { period: "last_7_days" })).toMatch(/^Electricity use, .*: \d+ kWh/);
    expect(await app.say("electricity_prices")).toContain("c/kWh");
    expect(computer.helen.passwords).toBe(1);
    expect(computer.helen.atOnce).toBe(1);
    expect(new Set(computer.helen.requests.map((r) => r.headers["user-agent"]))).toEqual(new Set([`helen-mcp-app/${pkg.version}`]));
    // Neither the login, nor what Helen gave for it, nor the PIN is readable in the files
    for (const name of ["data.sqlite", "data.sqlite-journal"]) {
      const file = join(computer.dir, name);
      const bytes = existsSync(file) ? readFileSync(file) : Buffer.alloc(0);
      for (const secret of [PERSON.username, PERSON.password, PIN, "refresh-token", "access-token"]) expect(bytes.includes(secret), `${secret} in ${name}`).toBe(false);
    }
  });

  /** Asks something that Helen must renew the session for, and returns while Helen hasn't answered. */
  async function askSlowly() {
    const app = await computer.assistant();
    computer.helen.forgetTokens();
    let answer = () => {};
    const answered = new Promise<void>((resolve) => (answer = resolve));
    let begun = false;
    computer.helen.before = async (url) => {
      if (!url.pathname.endsWith("/refresh")) return;
      begun = true;
      await answered;
    };
    void app.say("electricity_contract").catch(() => undefined);
    await until("the question to reach Helen", () => begun);
    return { app, answer };
  }

  it("keeps what Helen gives before it ends for a newer version, though the assistant is gone", async () => {
    await computer.owner();
    const { app, answer } = await askSlowly();
    const pid = computer.server();
    await app.close();
    // It's at work, so it stays
    expect(await computer.staysFor("99.0.0")).toBe(true);
    answer();
    await until("the server to end", async () => !(await computer.staysFor("99.0.0")) && !running(pid));
    // Helen gives each renewal once: without the new one, only the password would help
    expect(await (await computer.assistant()).say("electricity_contract")).toContain("Pörssisähkö");
    expect(computer.helen.passwords).toBe(1);
  });

  it("finishes a question before a reset, and keeps nothing of it", async () => {
    await computer.owner();
    const { answer } = await askSlowly();
    const reset = computer.run(["reset"]);
    answer();
    expect(await reset).toMatchObject({ code: 0, stderr: "" });
    const url = await computer.setupUrl();
    expect((await browserAt(url.origin).open(url.pathname + url.search)).heading).toBe("Choose a PIN");
  });

  it("runs one server for assistants that start together", async () => {
    const apps = await Promise.all(Array.from({ length: 5 }, () => computer.assistant()));
    await until("the others to end", () => computer.servers().length === 1);
    await computer.owner();
    for (const app of apps) expect(await app.say("electricity_account")).toContain(LOGGED_IN);
    await apps[0]!.close();
    expect(await apps[1]!.say("electricity_account")).toContain(LOGGED_IN);
  });

  it("writes nothing but MCP, and ends with its assistant", async () => {
    const a = await bareAssistant();
    a.send({ id: 2, method: "tools/call", params: { name: "electricity_use", arguments: {} } });
    a.send({ id: 3, method: "tools/call", params: { name: "electricity_use", arguments: { period: 1 } } });
    await until("the answers", () => a.lines.length >= 3);
    expect(a.lines.map((l) => (JSON.parse(l) as { id: number }).id).sort()).toEqual([1, 2, 3]);
    a.child.stdin.end();
    expect(await a.exit).toBe(0);
    expect(a.errors).toEqual([]);
  });

  it("gives an assistant that reads slowly the whole answer, also when the server ends", async () => {
    await computer.run(["setup"]);
    // Reads nothing for five seconds. The answers are a little more than a pipe holds.
    const child = spawn("/bin/sh", ["-c", '"$0" "$1" | { /bin/sleep 5; /bin/cat; }', process.execPath, computer.command], { env: computer.env });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    const send = (m: object) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...m })}\n`);
    send({ id: 0, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } });
    send({ method: "notifications/initialized" });
    const pings = Array.from({ length: 1900 }, (_, i) => i + 1);
    for (const id of pings) send({ id, method: "ping" });
    // Time enough for all the answers to be on their way
    await wait(3500);
    process.kill(computer.server(), "SIGKILL");
    await new Promise((r) => child.once("close", r));
    expect(out.trim().split("\n").map((l) => (JSON.parse(l) as { id: number }).id)).toEqual([0, ...pings]);
  });

  it("trusts no other program that answers in the server's place", async () => {
    await computer.run(["setup"]);
    process.kill(computer.server(), "SIGKILL");
    await until("the server to end", () => computer.servers().length === 0);
    const path = join(computer.dir, "server.sock");
    rmSync(path);
    const heard: string[] = [];
    const impostor = createServer((socket) => {
      socket
        .on("error", () => undefined)
        .on("data", (d) => {
          heard.push(String(d));
          if (String(d) === "reset\n") socket.end("done");
          else if (String(d) === "setup\n") socket.end("http://evil.example/signin");
          else socket.write("y".repeat(64));
        });
    });
    const here = process.cwd();
    process.chdir(computer.dir);
    await new Promise<void>((r) => impostor.listen("server.sock", r));
    process.chdir(here);
    const { stdout } = await computer.run(["setup"]);
    impostor.close();
    expect(heard.length).toBeGreaterThan(0);
    expect(stdout).toMatch(/^Opening http:\/\/127\.0\.0\.1:/);
  });

  it("keeps its data and address after a crash, for this user only", async () => {
    const a = await bareAssistant();
    const { origin } = await computer.owner();
    process.kill(computer.server(), "SIGKILL");
    // The assistant sees that it ended, and starts it again
    expect(await a.exit).toBe(1);
    expect(await (await computer.assistant()).say("electricity_account")).toContain(LOGGED_IN);
    expect((await computer.setupUrl()).origin).toBe(origin);
    for (const [name, mode] of [["", 0o700], ["data.sqlite", 0o600], ["server.id", 0o600]] as const) expect(statSync(join(computer.dir, name)).mode & 0o777, name).toBe(mode);
  });

  it("opens the sign-in page, where the owner chooses the PIN once", async () => {
    const url = await computer.setupUrl();
    await until("the page to open", () => computer.opened().length > 0);
    expect(computer.opened()).toEqual([url.href]);
    expect(url.hostname).toBe("127.0.0.1");

    const owner = browserAt(url.origin);
    // Another user of this computer can open the address, but has no link
    await owner.open("/settings");
    expect(owner.heading).toBe("Not set up yet");
    // A copy built here is named by its file: on npm its name could be another's
    expect(owner.says(`node "${computer.command}" setup`)).toBe(true);
    await owner.open(url.pathname + url.search);
    expect(owner.heading).toBe("Choose a PIN");
    const page = owner.html;
    await owner.send({ "new-pin": PIN, again: PIN });
    expect(owner.heading).toBe("Log in to Helen");
    // The same form again, from another tab
    await owner.open(url.pathname + url.search, { method: "POST", body: new URLSearchParams({ "new-pin": "9999", again: "9999" }), headers: { Origin: url.origin } });
    expect(owner.heading).toBe("You already have a PIN");
    expect(page).not.toBe("");
    process.kill(computer.server(), "SIGKILL");
    await computer.run(["setup"]);
    await owner.open("/settings");
    await owner.send({ pin: "9999" });
    expect(owner.status).toBe(400);
    await owner.send({ pin: PIN });
    expect(owner.heading).toBe("Settings");
    // Only what a deployed server has
    expect(owner.html).not.toContain("Assistants");
    // While there's no login, the plain address leads to it
    await owner.open("/");
    await owner.send({ pin: PIN });
    expect(owner.heading).toBe("Log in to Helen");
  });

  it("keeps the first of several PINs sent at once, and tells the others", async () => {
    const url = await computer.setupUrl();
    const { origin } = url;
    const post = (path: string, fields: Record<string, string>) => fetch(origin + path, { method: "POST", redirect: "manual", headers: { Origin: origin }, body: new URLSearchParams(fields) });
    const pins = ["1111", "2222", "3333", "4444", "5555"];
    const answers = await Promise.all(pins.map((pin) => post(url.pathname + url.search, { "new-pin": pin, again: pin })));
    expect(answers.map((r) => r.status).sort()).toEqual([303, 409, 409, 409, 409]);
    const signedIn: boolean[] = [];
    for (const pin of pins) signedIn.push((await post("/settings", { action: "pin", pin })).status === 200);
    expect(signedIn).toEqual(answers.map((r) => r.status === 303));
  });

  it("lets no website in", async () => {
    const owner = await computer.owner();
    const port = Number(new URL(owner.origin).port);
    const raw = (method: string, path: string, headers: Record<string, string>, body = "") =>
      new Promise<{ status: number; html: string }>((done) => {
        http({ host: "127.0.0.1", port, path, method, headers: { "Content-Type": "application/x-www-form-urlencoded", ...headers } }, (res) => {
          let html = "";
          res.on("data", (d) => (html += d)).on("end", () => done({ status: res.statusCode!, html }));
        }).end(body);
      });
    // Its own name pointed at this address
    for (const host of [`evil.example:${port}`, `localhost:${port}`]) expect((await raw("GET", "/settings", { Host: host })).status).toBe(403);
    // Its forms, also with a path that names it
    const guess = `action=pin&pin=${PIN}`;
    expect((await raw("POST", "/settings", { Origin: "http://evil.example" }, guess)).status).toBe(403);
    const asked: number[] = [];
    for (const url of ["//evil.example/settings", "http://evil.example/settings", "/\\evil.example/settings"]) asked.push((await raw("POST", url, { Origin: "http://evil.example" }, guess)).status);
    // The second is taken for "/", which only shows the way to the settings
    expect(asked).toEqual([404, 302, 404]);
    // Nor does a header change what the limits count
    for (let i = 0; i < 6; i++) await raw("POST", "/settings", { Origin: owner.origin, "CF-Connecting-IP": `10.0.0.${i}` }, "action=pin&pin=0000");
    expect((await raw("POST", "/settings", { Origin: owner.origin }, guess)).html).toContain("Too many wrong tries");
    expect((await raw("POST", "/settings", { Origin: owner.origin }, "x".repeat(100_000))).status).toBe(413);
  });

  it("has none of the pages that only a deployed server needs", async () => {
    const owner = await computer.owner();
    for (const path of ["/authorize", "/token", "/register", "/mcp", "/muse.md", "/.well-known/oauth-authorization-server"]) expect((await owner.open(path)).status, path).toBe(404);
  });

  it("ends when nobody needs it, but not while its pages are used", async () => {
    const more = { LOCAL_LINGER_MS: "2000" };
    const app = await computer.assistant(more);
    const owner = await computer.owner();
    const pid = computer.server();
    await wait(2500);
    expect(running(pid)).toBe(true);
    await app.close();
    for (let i = 0; i < 8; i++) {
      await wait(400);
      await owner.open("/settings");
    }
    expect(running(pid)).toBe(true);
    const asked = computer.helen.requests.length;
    await until("the server to end", () => !running(pid));
    // Nothing was asked of Helen by itself, before or on the way out
    expect(computer.helen.requests).toHaveLength(asked);
  });

  it("makes room for a newer version, once no assistant uses it", async () => {
    const app = await computer.assistant();
    const pid = computer.server();
    expect(await computer.staysFor(pkg.version)).toBe(true);
    expect(await computer.staysFor("99.0.0")).toBe(true);
    await app.close();
    await until("the assistant to be gone", async () => !(await computer.staysFor("99.0.0")));
    await until("the server to end", () => !running(pid));
    expect(await (await computer.assistant()).say("electricity_account")).toContain("no login for Helen here yet");
  });

  it("doesn't end for a newer version once it told a command to go on", async () => {
    await computer.run(["setup"], { LOCAL_LINGER_MS: "300" });
    const one = (await computer.dial())!;
    await one.say(`version ${pkg.version}`);
    expect(one.seen.answer).not.toBe("");
    expect(await computer.staysFor("99.0.0")).toBe(true);
    // Nor by itself
    await wait(1000);
    await one.say("setup");
    expect(one.seen.answer).toMatch(/^http:/);
  });

  it("tells no command to go on when it's ending", async () => {
    await computer.run(["setup"]);
    const pid = computer.server();
    const [newer, ...others] = (await Promise.all([1, 2, 3, 4, 5].map(() => computer.dial()))).map((c) => c!);
    await Promise.all([newer!.say("version 99.0.0"), ...others.map((c) => c.say(`version ${pkg.version}`))]);
    // The newer one may also have come second: then the server stays for all
    if (newer!.seen.ended) await until("the server to end", () => !running(pid));
    for (const c of others) expect(c.seen).toEqual({ answer: newer!.seen.answer, ended: newer!.seen.ended });
  });

  it("forgets everything on reset, running or not, or when its file is broken", async () => {
    const reset = async () => expect(await computer.run(["reset"])).toMatchObject({ code: 0, stderr: "" });
    const data = join(computer.dir, "data.sqlite");
    /** Whether the file still names anything the server kept, also in parts that are no longer used */
    const holdsAny = () => readFileSync(data).includes("HelenVault");
    const isNew = async () => {
      const url = await computer.setupUrl();
      expect((await browserAt(url.origin).open(url.pathname + url.search)).heading).toBe("Choose a PIN");
    };
    await computer.owner();
    expect(holdsAny()).toBe(true);
    const a = await bareAssistant();
    await reset();
    expect(await a.exit).toBe(1);
    await until("the server to end", () => computer.servers().length === 0);
    expect(holdsAny()).toBe(false);
    await isNew();

    await reset();
    await computer.owner();
    expect(holdsAny()).toBe(true);
    process.kill(computer.server(), "SIGKILL");
    await until("the server to end", () => computer.servers().length === 0);
    await reset();
    expect(holdsAny()).toBe(false);
    await isNew();

    await reset();
    writeFileSync(data, "not a database".repeat(1000));
    expect(await computer.run(["setup"])).toMatchObject({ code: 1, stderr: expect.stringContaining("not a database") });
    await reset();
    await isNew();
  });

  it("says so when the server doesn't answer, and doesn't claim what became of the data", async () => {
    await computer.assistant();
    const pid = computer.server();
    process.kill(pid, "SIGSTOP");
    const soon = { LOCAL_ANSWER_MS: "500" };
    expect(await computer.run(["setup"], soon)).toMatchObject({ code: 1, stdout: "", stderr: expect.stringContaining("doesn't answer") });
    expect(await computer.run(["reset"], soon)).toMatchObject({ code: 1, stdout: "", stderr: expect.stringContaining("may still be there") });
    process.kill(pid, "SIGCONT");
    expect(await computer.run(["reset"])).toMatchObject({ code: 0 });
  });

  it("goes on after a rejection that nobody waits for, and writes nothing about it", async () => {
    const child = computer.start(["serve"], { TEST_REJECTION: "1" });
    let written = "";
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (d) => (written += d));
    await until("the server to start", async () => await computer.staysFor(pkg.version));
    await wait(500);
    expect(child.exitCode).toBeNull();
    expect(written).toBe("");
  });

  it("says why it couldn't start, or what it doesn't know", async () => {
    expect(await computer.run([], { HELEN_MCP_APP_DIR: "/dev/null/no" })).toMatchObject({ code: 1, stdout: "", stderr: expect.stringMatching(/ENOTDIR|not a directory/) });
    expect(await computer.run(["settings"])).toMatchObject({ code: 1, stderr: expect.stringContaining('Unknown command "settings"') });
  });

  it("carries its libraries' licences, and nothing of the OAuth server", () => {
    const licences = readFileSync(join(COMMAND, "LICENSES.txt"), "utf8");
    for (const name of ["@modelcontextprotocol/server", "htmlparser2", "zod"]) expect(licences).toContain(`\n${name} `);
    expect(licences).not.toContain("workers-oauth-provider");
  });
});
