/** Requests to Helen leave from the Worker's `fetch` handler, which is in Finland, and not from the Durable Object. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { Desk } from "../src/desk.ts";
import type { Env } from "../src/env.ts";
import { NoAnswer, type Exchange } from "../src/helen/send.ts";
import { relayed, through, visit, type Relay } from "../src/relay.ts";
import { HelenVault, USER_AGENT } from "../src/vault-do.ts";
import { Vault } from "../src/vault.ts";
import { FakeHelen, PERSON } from "./emulator/helen.ts";
import { KEY, MemoryStorage } from "./support/desk.ts";

const HOUR = 3_600_000;
const YESTERDAY = { ask: "use", period: "yesterday" } as const;
const PAGE: Exchange = { url: new URL("https://www.helen.fi/a"), method: "GET", headers: {}, timeoutMs: 20_000 };
const FORM: Exchange = { ...PAGE, method: "POST", body: "a=1" };

/** The object as it runs, but by the imitation's clock */
function server() {
  const helen = new FakeHelen();
  const direct: string[] = [];
  const name = (url: string | URL, method: string) => `${method} ${new URL(url).pathname}`;
  vi.stubGlobal("fetch", async (url: URL, { method, headers, body }: { method: "GET"; headers: Record<string, string>; body?: string }) => {
    direct.push(name(url, method));
    const { status, headers: got, setCookies, body: text } = await helen.send({ url, method, headers, timeoutMs: 0, ...(body !== undefined && { body }) });
    const out = new Headers(setCookies.map((c): [string, string] => ["Set-Cookie", c]));
    if (got.get("location")) out.set("location", got.get("location")!);
    return new Response(text, { status, headers: out });
  });
  const object = new (class extends HelenVault {
    constructor(ctx: DurableObjectState, env: Env) {
      super(ctx, env);
      this.vault = new Vault(ctx.storage, { pin: undefined, encryptionKey: KEY }, helen.now);
      this.desk = new Desk({ vault: this.vault, send: relayed, userAgent: USER_AGENT, now: helen.now, wait: helen.wait });
    }
  })({ storage: new MemoryStorage() } as unknown as DurableObjectState, { TOKEN_ENCRYPTION_KEY: KEY } as Env);
  /** The handler, until it's gone: while the request with this number is on its way, which Helen gets or not */
  const handler = (lasts = Infinity, arrives = true) => {
    const carried: string[] = [];
    const relay: Relay = async (request) => {
      if (carried.length > lasts) throw new Error("The handler is gone");
      carried.push(name(request.url, request.method));
      const last = carried.length > lasts;
      if (last && !arrives) throw new Error("The handler is gone");
      const reply = await helen.send({ ...structuredClone(request), url: new URL(request.url) });
      if (last) throw new Error("The handler is gone");
      const location = reply.headers.get("location");
      return structuredClone({ reply: { ...reply, headers: location ? [["location", location]] : [] } });
    };
    return { relay, carried };
  };
  const signIn = async (relay?: Relay) => {
    await object.putSignIn("tx", { kind: "signin", browser: "", stage: "login" });
    return object.signIn("tx", 0, { ...PERSON }, relay);
  };
  return { helen, object, direct, handler, signIn };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("the relay", () => {
  it("carries the sign-in, the renewal and what's asked", async () => {
    const { helen, object, direct, handler, signIn } = server();
    const { relay, carried } = handler();
    expect(await signIn(relay)).toEqual({ ok: true, value: null });
    helen.clock += 5 * HOUR;
    expect(await object.ask(YESTERDAY, relay)).toMatchObject({ ok: true });
    expect(carried).toEqual(helen.requests.map((r) => `${r.method} ${r.url.pathname}`));
    expect(carried).toContain("POST /v28/refresh");
    expect(direct).toEqual([]);
  });

  it("is each caller's own, also when one waits for its turn", async () => {
    const { object, direct, handler, signIn } = server();
    await signIn(handler().relay);
    const [one, two] = [handler(), handler()];
    await Promise.all([object.ask(YESTERDAY, one.relay), object.ask({ ask: "prices" }, two.relay)]);
    for (const { carried } of [one, two]) expect(carried.length).toBeGreaterThan(0);
    expect([one, two].map(({ carried }) => carried.some((r) => r.includes("spot-prices")))).toEqual([false, true]);
    expect(direct).toEqual([]);
  });

  it.each([true, false])("never sends a login or a renewal again, wherever the handler is gone (the request had arrived: %s)", async (arrives) => {
    const all = server();
    const { relay, carried } = all.handler();
    await all.signIn(relay);
    const steps = carried.length;
    expect(steps).toBeGreaterThan(3);
    for (let at = 0; at < steps; at++) {
      const { helen, direct, handler, signIn } = server();
      const answer = await signIn(handler(at, arrives).relay);
      const posts = helen.requests.filter((r) => r.method === "POST").map((r) => r.url.pathname);
      expect(new Set(posts).size, carried[at]).toBe(posts.length);
      expect(helen.passwords, carried[at]).toBeLessThanOrEqual(1);
      // Nor a page of it: the address can hold a code that's good once
      expect(direct, carried[at]).toEqual([]);
      expect(helen.requests).toHaveLength(arrives ? at + 1 : at);
      // No answer isn't a refusal, so the password isn't given up
      expect(answer, carried[at]).toMatchObject({ ok: false, problem: "no-answer" });
    }

    const { helen, object, direct, handler, signIn } = server();
    await signIn(handler().relay);
    helen.clock += 5 * HOUR;
    helen.requests = [];
    expect(await object.ask(YESTERDAY, handler(0, arrives).relay)).toMatchObject({ ok: false, problem: "no-answer" });
    expect(helen.requests).toHaveLength(arrives ? 1 : 0);
    expect(direct).toEqual([]);
  });

  it("lets a question go on from the object once its handler is gone", async () => {
    const { helen, object, direct, handler, signIn } = server();
    await signIn(handler().relay);
    helen.requests = [];
    expect(await object.ask(YESTERDAY, handler(0, false).relay)).toMatchObject({ ok: true });
    expect(direct).toEqual(helen.requests.map((r) => `GET ${r.url.pathname}`));
    expect(direct[0]).toBe("GET /v28/contract/list");
  });

  it("isn't needed by a page of the version before an update", async () => {
    const { object, direct, signIn } = server();
    expect(await signIn()).toEqual({ ok: true, value: null });
    expect(await object.ask(YESTERDAY)).toMatchObject({ ok: true });
    expect(direct.length).toBeGreaterThan(4);
  });

  it("tells no answer from Helen as such, and doesn't ask again", async () => {
    const direct = vi.fn();
    vi.stubGlobal("fetch", direct);
    const err = await through(async () => ({ none: { reached: "beginning", timedOut: true } }), () => relayed(PAGE).catch((e: unknown) => e));
    expect(err).toBeInstanceOf(NoAnswer);
    expect(err).toMatchObject({ reached: "beginning", timedOut: true });
    expect(direct).not.toHaveBeenCalled();
  });

  it.each(["gone", "silent"])("takes a no for one that a handler told of before it was %s", async (how) => {
    vi.useFakeTimers();
    const direct = vi.fn();
    vi.stubGlobal("fetch", direct);
    const relay: Relay = async (_, refused) => {
      refused({ reply: { status: 429, headers: [], setCookies: [], body: "" } });
      return how === "gone" ? Promise.reject(new Error("The handler is gone")) : new Promise(() => undefined);
    };
    for (const request of [PAGE, FORM, { ...PAGE, headers: { Authorization: "Bearer a" } }]) {
      const said = through(relay, () => relayed(request));
      await vi.advanceTimersByTimeAsync(2 * PAGE.timeoutMs);
      expect(await said).toMatchObject({ status: 429 });
    }
    expect(direct).not.toHaveBeenCalled();
  });

  it("keeps nobody waiting for a handler that's lost without a word", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", async () => new Response("from the object"));
    const lost = vi.fn(() => new Promise<never>(() => undefined));
    const said = through(lost, async () => {
      const first = await relayed(FORM).catch((e: unknown) => e);
      expect(first).toBeInstanceOf(NoAnswer);
      return (await relayed(PAGE)).body;
    });
    await vi.advanceTimersByTimeAsync(2 * PAGE.timeoutMs);
    expect(await said).toBe("from the object");
    expect(lost).toHaveBeenCalledOnce();
  });

  it("carries only what can cross, and isn't used on the owner's computer", async () => {
    vi.stubGlobal("fetch", async () => new Response("a", { status: 302, headers: { Location: "/b", "Set-Cookie": "c=d" } }));
    let relay: Relay | undefined;
    const ns = { jurisdiction: () => ns, idFromName: () => "", get: () => ({}) };
    await visit({ VAULT: ns } as unknown as Env, async (_, given) => void (relay = given));
    expect(structuredClone(await relay!({ ...PAGE, url: PAGE.url.href }, () => undefined))).toMatchObject({ reply: { status: 302, setCookies: ["c=d"], body: "a" } });
    vi.stubGlobal("fetch", () => Promise.reject(new Error("no")));
    expect(await relay!({ ...PAGE, url: PAGE.url.href }, () => undefined)).toEqual({ none: { reached: "nothing", timedOut: false } });
    await visit({ VAULT: ns, LOCAL: {} } as unknown as Env, async (_, given) => void (relay = given));
    expect(relay).toBeUndefined();
  });
});
