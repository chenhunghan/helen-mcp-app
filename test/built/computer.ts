/**
 * The owner's own computer: the built command with a data folder of its own,
 * and around it an imitation of Helen over HTTPS. Nothing it does leaves this computer.
 */
import { execFileSync, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { connect, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { FakeHelen, PERSON } from "../emulator/helen.ts";
import { Visitor } from "../support/pages.ts";
import { COMMAND } from "./build.ts";

export const PIN = "2468";

export const until = async (what: string, check: () => boolean | Promise<boolean>, ms = 15_000) => {
  for (const end = Date.now() + ms; !(await check()); await new Promise((r) => setTimeout(r, 25))) {
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
  }
};

export const running = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** As a crash or a power cut would, if it's still running. */
export function end(pid: number): void {
  try {
    process.kill(pid, "SIGKILL");
  } catch {
    // It ended by itself
  }
}

/** A person's browser on this computer's pages. */
export const browserAt = (origin: string): Visitor => new Visitor((request) => fetch(request, { redirect: "manual" }), origin, "en");

export async function startComputer(extra: Record<string, string> = {}) {
  const command = join(COMMAND, "index.js");
  const root = mkdtempSync(join(tmpdir(), "helen-"));
  // Longer than a socket's address can be: the server mustn't depend on it
  const dir = join(root, "data".repeat(25));
  const bin = join(root, "bin");
  mkdirSync(bin);
  // Instead of a browser window, a line in a file
  for (const name of ["open", "xdg-open"]) {
    writeFileSync(join(bin, name), `#!/bin/sh\necho "$1" >> '${root}/opened'\n`);
    chmodSync(join(bin, name), 0o755);
  }
  execFileSync(
    "openssl",
    ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "3650", "-subj", "/CN=Imitation", "-addext", "subjectAltName=DNS:login.helen.fi,DNS:www.helen.fi,DNS:api.oma.helen.fi", "-keyout", join(root, "key.pem"), "-out", join(root, "ca.pem")],
    { stdio: "ignore" },
  );

  const helen = new FakeHelen();
  helen.clock = Date.now();
  const site = await helen.listen({ key: readFileSync(join(root, "key.pem")), cert: readFileSync(join(root, "ca.pem")) });

  const env: Record<string, string> = {
    PATH: bin,
    HOME: root,
    HELEN_MCP_APP_DIR: dir,
    NODE_OPTIONS: `--import=${join(import.meta.dirname, "preload.mjs")}`,
    NODE_EXTRA_CA_CERTS: join(root, "ca.pem"),
    TEST_HELEN_PORT: String(site.port),
    TEST_NOTES: root,
    ...extra,
  };
  const notes = (name: string) => (existsSync(join(root, name)) ? readFileSync(join(root, name), "utf8").split("\n").filter(Boolean) : []);
  const servers = () => notes("servers").map(Number).filter(running);
  const clients: Client[] = [];
  const children: ChildProcessWithoutNullStreams[] = [];
  const dialled: Socket[] = [];

  return {
    command,
    dir,
    env,
    helen,
    /** Addresses besides Helen's it tried to reach: always a mistake */
    strays: () => notes("strays"),
    opened: () => notes("opened"),
    /** Every server process that's running: never more than one */
    servers,
    server: () => {
      const [pid, ...others] = servers();
      if (!pid || others.length) throw new Error(`Expected one server, got ${others.length + (pid ? 1 : 0)}`);
      return pid;
    },

    start(args: string[] = [], more: Record<string, string> = {}): ChildProcessWithoutNullStreams {
      const child = spawn(process.execPath, [command, ...args], { env: { ...env, ...more } });
      children.push(child);
      return child;
    },

    /** Runs the command as in a terminal. */
    run(args: string[], more: Record<string, string> = {}): Promise<{ code: number | null; stdout: string; stderr: string }> {
      return new Promise((done) => {
        const child = this.start(args, more);
        let [stdout, stderr] = ["", ""];
        child.stdout.on("data", (d) => (stdout += d));
        child.stderr.on("data", (d) => (stderr += d));
        child.once("close", (code) => done({ code, stdout, stderr }));
      });
    },

    /** A connection to the server, as the command makes it; null when there's no server. */
    async dial() {
      if (!existsSync(join(dir, "server.sock"))) return null;
      const here = process.cwd();
      process.chdir(dir);
      const socket = connect("server.sock");
      process.chdir(here);
      dialled.push(socket);
      const seen = { answer: "", ended: false };
      socket.on("data", (d) => (seen.answer += d)).on("error", () => undefined).on("close", () => (seen.ended = true));
      await until("the connection", () => !socket.connecting);
      return {
        seen,
        say: async (line: string) => {
          seen.answer = "";
          socket.write(`${line}\n`);
          await until("the server to say something", () => seen.answer !== "" || seen.ended);
        },
        end: () => void socket.destroy(),
      };
    },
    /** Whether the server stays when a command of this version comes. */
    async staysFor(version: string): Promise<boolean> {
      const c = await this.dial();
      await c?.say(`version ${version}`);
      c?.end();
      return !!c && c.seen.answer !== "";
    },

    /** An assistant that starts the command. */
    async assistant(more: Record<string, string> = {}) {
      const client = new Client({ name: "test", version: "1" });
      await client.connect(new StdioClientTransport({ command: process.execPath, args: [command], env: { ...env, ...more } }));
      clients.push(client);
      return Object.assign(client, {
        say: async (name: string, args: Record<string, unknown> = {}) => ((await client.callTool({ name, arguments: args })).content as { text: string }[])[0]!.text,
      });
    },

    /** The address that `setup` opens. */
    async setupUrl(more: Record<string, string> = {}): Promise<URL> {
      const { stdout, stderr } = await this.run(["setup"], more);
      const url = /http:\S+/.exec(stdout)?.[0];
      if (!url) throw new Error(`No sign-in page: ${stdout}${stderr}`);
      return new URL(url);
    },

    /** The owner at the sign-in page: chooses this server's PIN and logs in to Helen. */
    async owner(more: Record<string, string> = {}): Promise<Visitor> {
      const url = await this.setupUrl(more);
      const owner = browserAt(url.origin);
      await owner.open(url.pathname + url.search);
      if (owner.heading === "Choose a PIN") await owner.send({ "new-pin": PIN, again: PIN });
      else await owner.send({ pin: PIN });
      await owner.send({ ...PERSON });
      if (owner.heading !== "Done, you're logged in") throw new Error(`Not signed in: ${owner.heading}`);
      return owner;
    },

    async stop(): Promise<void> {
      await Promise.all(clients.map((c) => c.close().catch(() => undefined)));
      for (const child of children) child.kill("SIGKILL");
      for (const socket of dialled) socket.destroy();
      for (const pid of servers()) end(pid);
      site.close();
      await until("the server to end", () => servers().length === 0);
      rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    },
  };
}

export type Computer = Awaited<ReturnType<typeof startComputer>>;
