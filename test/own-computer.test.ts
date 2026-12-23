import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { duplexPair, PassThrough } from "node:stream";
import { McpServer } from "@modelcontextprotocol/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearData, keepPin, lockData, serveAssistant } from "../src/local/daemon.ts";
import { Objects } from "../src/local/objects.ts";
import { InUseError, Lock, Store } from "../src/local/storage.ts";
import { TestServer } from "./support/server.ts";

let dir: string;
let file: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "helen-"));
  file = join(dir, "data.sqlite");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("a data file that can't be opened", () => {
  it("is deleted by a reset, but never while another process has the folder", () => {
    const other = lockData(dir)!;
    writeFileSync(file, "not a database".repeat(1000));
    expect(clearData(dir)).toBe(false);
    expect(existsSync(file)).toBe(true);
    other.release();
    expect(clearData(dir)).toBe(true);
    expect(existsSync(file)).toBe(false);
    lockData(dir)!.release();
  });

  it("is left as it is when it isn't broken", () => {
    const backup = new DatabaseSync(file);
    backup.exec("BEGIN EXCLUSIVE");
    expect(() => clearData(dir)).toThrow("locked");
    expect(existsSync(file)).toBe(true);
    backup.close();
    lockData(dir)!.release();
  });
});

describe("the PIN chosen on the first page", () => {
  const disk = (commit: () => void) => {
    const kept: unknown[] = [];
    return { kept, store: { put: (_: string, __: string, value: unknown) => void kept.push(value), commit } };
  };
  const noPin = () => {
    const { env } = new TestServer();
    delete env.OWNER_PIN;
    return env;
  };

  it("is in use only once it's on the disk", async () => {
    const env = noPin();
    const inUse: unknown[] = [];
    await keepPin(disk(() => inUse.push(env.OWNER_PIN)).store, env, "1234");
    expect(inUse).toEqual([undefined]);
    expect(env.OWNER_PIN).toBe("1234");

    const other = noPin();
    const full = disk(() => {
      throw new Error("disk full");
    });
    await expect(keepPin(full.store, other, "1234")).rejects.toThrow("disk full");
    expect(other.OWNER_PIN).toBeUndefined();
  });

  it("is the first of two sent at once", async () => {
    const env = noPin();
    const { kept, store } = disk(() => undefined);
    expect((await Promise.all([keepPin(store, env, "1234"), keepPin(store, env, "4321")])).sort()).toEqual([false, true]);
    expect(kept).toHaveLength(1);
    expect(JSON.stringify(kept)).not.toMatch(/1234|4321/);
  });
});

describe("an assistant's session", () => {
  it("ends when its connection breaks off, without waiting for an end of what it sends", async () => {
    const [ours, theirs] = duplexPair();
    let ended = 0;
    serveAssistant(ours, ours.pipe(new PassThrough()), () => {
      const server = new McpServer({ name: "t", version: "1" });
      server.server.onclose = () => ended++;
      return server;
    });
    const answer = new Promise((r) => theirs.once("data", r));
    theirs.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } })}\n`);
    await answer;
    ours.destroy();
    await vi.waitFor(() => expect(ended).toBe(1));
  });
});

describe("what the server keeps on this computer", () => {
  let store: Store;
  beforeEach(() => void (store = new Store(file)));
  afterEach(() => {
    try {
      store.close();
    } catch {
      // A test closed it
    }
  });
  /** Whether the file holds this, as after a crash */
  const inFile = (key: string) => readFileSync(file).includes(Buffer.from(key));

  class Counter {
    private inMemory = { secret: "its own" };
    constructor(private ctx: DurableObjectState) {}
    async add(): Promise<number> {
      const n = ((await this.ctx.storage.get<number>("n")) ?? 0) + 1;
      await this.ctx.storage.put("n", n);
      return n;
    }
    async keep(o: { secret: unknown }) {
      await this.ctx.storage.put("kept", o);
      o.secret = "changed";
    }
    async take(o: { secret: unknown }) {
      o.secret = "changed";
      return this.ctx.storage.get("kept");
    }
    async memory() {
      return this.inMemory;
    }
    async list(options: DurableObjectListOptions) {
      for (const k of ["a:1", "a:2", "b:1"]) await this.ctx.storage.put(k, k);
      return [...(await this.ctx.storage.list(options)).keys()];
    }
  }
  const counter = () => {
    const objects = new Objects<object>(store, { Counter: Counter as never });
    objects.env = {};
    const ns = objects.namespace("Counter") as { jurisdiction(j: string): { get(id: string): Record<string, (...a: unknown[]) => Promise<any>>; idFromName(n: string): string } };
    const eu = ns.jurisdiction("eu");
    return eu.get(eu.idFromName("one"));
  };

  it("belongs to one process", () => {
    const lock = new Lock(join(dir, "lock"));
    expect(() => new Lock(join(dir, "lock"))).toThrow(InUseError);
    lock.release();
    new Lock(join(dir, "lock")).release();
  });

  it("is on the disk, not only with the system, once a write is said to be done", () => {
    const db = (store as unknown as { db: DatabaseSync }).db;
    const pragma = (name: string) => Object.values(db.prepare(`PRAGMA ${name}`).get()!)[0];
    // FULL; on a Mac only fullfsync reaches the disk itself
    expect([pragma("synchronous"), pragma("fullfsync"), pragma("secure_delete"), pragma("journal_mode")]).toEqual([2, 1, 1, "truncate"]);
  });

  it("holds every write of a step, or none", async () => {
    store.put("o", "change-gone", 1);
    store.put("o", "limit-counted", 1);
    expect(inFile("change-gone")).toBe(false);
    await vi.waitFor(() => expect(inFile("change-gone")).toBe(true));
    expect(inFile("limit-counted")).toBe(true);
  });

  it("is written before the caller hears about it, or the caller hears that it wasn't", async () => {
    await counter()["keep"]!({ secret: "said-to-be-kept" });
    expect(inFile("said-to-be-kept")).toBe(true);
    const db = (store as unknown as { db: DatabaseSync }).db;
    const exec = db.exec.bind(db);
    db.exec = (sql) => {
      if (sql === "COMMIT") throw new Error("disk full");
      exec(sql);
    };
    await expect(counter()["add"]!()).rejects.toThrow("disk full");
    db.exec = exec;
    // Nor does what wasn't written count
    expect(await counter()["add"]!()).toBe(1);
  });

  it("leaves nothing readable of what was replaced, removed or cleared", () => {
    const secret = (c: string) => c.repeat(9000);
    for (const [key, value] of [["a", secret("x")], ["a", "new"], ["b", secret("y")]] as const) {
      store.put("o", key, value);
      store.commit();
    }
    store.delete("o", "b");
    store.commit();
    store.put("o", "c", secret("z"));
    store.clear();
    expect(store.get("o", "a")).toBeUndefined();
    for (const name of [file, `${file}-journal`]) {
      const bytes = readFileSync(name);
      for (const c of ["x", "y", "z"]) expect(bytes.includes(Buffer.from(c.repeat(50))), `${c} in ${name}`).toBe(false);
    }
  });

  it("is used by one instance for a name, whose calls don't mix, and which gives copies", async () => {
    const one = counter();
    const counts = await Promise.all(Array.from({ length: 50 }, () => one["add"]!()));
    expect(counts.sort((a, b) => a - b)).toEqual(Array.from({ length: 50 }, (_, i) => i + 1));
    const mine = { secret: "mine" };
    await one["keep"]!(mine);
    expect(await one["take"]!(mine)).toEqual({ secret: "mine" });
    expect(mine).toEqual({ secret: "mine" });
    (await one["memory"]!()).secret = "changed";
    expect(await one["memory"]!()).toEqual({ secret: "its own" });
    expect(await one["list"]!({ prefix: "a:" })).toEqual(["a:1", "a:2"]);
    await expect(one["list"]!({ prefix: "a:", reverse: true })).rejects.toThrow("reverse");
  });
});
