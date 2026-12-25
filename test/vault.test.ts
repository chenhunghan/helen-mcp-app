import { beforeEach, describe, expect, it } from "vitest";
import { Sealer } from "../src/crypto.ts";
import { encryptionKey, type Env } from "../src/env.ts";
import { LIMITS, Vault, type SignInTransaction } from "../src/vault.ts";
import { MemoryStorage } from "./support/desk.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const PERSON = { username: "aino@example.com", password: "secret-password" };
const SAVED = { cookies: [], token: "secret-token" };
const tx = (more: Partial<SignInTransaction> = {}): SignInTransaction => ({ kind: "signin", browser: "b", stage: "login", ...more });

let storage: MemoryStorage;
let now: number;
let vault: Vault;
const open = (pin = "1234", encryptionKey = "ab".repeat(32)) => new Vault(storage, { pin, encryptionKey }, () => now);
beforeEach(() => {
  storage = new MemoryStorage();
  now = 1_000_000_000_000;
  vault = open();
});
const save = async (person = PERSON) => {
  await vault.putSignIn("saving", tx());
  expect(await vault.saveLoginFor("saving", person, SAVED)).toBe(true);
  return (await vault.visit())!.login.id;
};

describe("this server's PIN", () => {
  it("may be 4 characters, and has to be", async () => {
    expect(await vault.checkPin("1234")).toEqual({ ok: true });
    expect(await open("123").checkPin("123")).toEqual({ ok: false, reason: "unset" });
  });

  it("locks out the one who guesses, not the owner", async () => {
    for (let i = 0; i < 4; i++) expect(await vault.checkPin("0000", "thief")).toEqual({ ok: false, reason: "wrong" });
    expect(await vault.checkPin("0000", "thief")).toMatchObject({ reason: "locked" });
    expect(await vault.checkPin("1234", "thief")).toMatchObject({ reason: "locked" });
    expect(await vault.checkPin("1234", "owner")).toEqual({ ok: true });
    now += 15 * MINUTE;
    expect(await vault.checkPin("1234", "thief")).toEqual({ ok: true });
  });

  it("is refused to everyone after 50 wrong ones a day, until it's changed", async () => {
    await vault.checkPin("1234");
    for (let i = 0; i < LIMITS.maxFailuresPerDay; i++) await vault.checkPin("0000", `address ${i}`);
    expect(await vault.checkPin("1234", "owner")).toMatchObject({ reason: "locked-for-all" });
    const epoch = await vault.settingsEpoch();
    expect(await open("9999").checkPin("9999", "owner")).toEqual({ ok: true });
    expect(await vault.settingsEpoch()).toBe(epoch + 1);
  });

  it("counts guesses that are sent together", async () => {
    const answers = await Promise.all(Array.from({ length: 10 }, () => vault.checkPin("0000", "thief")));
    expect(answers.filter((a) => !a.ok && a.reason === "wrong")).toHaveLength(4);
  });
});

describe("the encryption key", () => {
  it("is asked for again after it couldn't be loaded, also by those who asked together", async () => {
    let loads = 0;
    const load = async () => {
      if (++loads === 1) throw new Error("no answer");
      return "ab".repeat(32);
    };
    vault = new Vault(storage, { pin: "1234", encryptionKey: load }, () => now);
    const both = await Promise.allSettled([vault.checkPin("1234"), vault.putSignIn("t", tx())]);
    expect(both.map((r) => r.status)).toEqual(["rejected", "rejected"]);
    expect(await vault.checkPin("1234")).toEqual({ ok: true });
    await vault.putSignIn("t", tx());
    expect(await vault.getSignIn("t")).toEqual(tx());
    // Once it's there, it's kept
    expect(loads).toBe(2);
  });

  it("reaches the next request when the one that asked first is gone before it came", async () => {
    let loads = 0;
    // Cloudflare never settles what a request waited for once it has ended
    const keyring = { generatedKey: () => (++loads === 1 ? new Promise<string>(() => {}) : Promise.resolve("ab".repeat(32))) };
    const vaults = { jurisdiction: () => vaults, idFromName: (name: string) => name, get: () => keyring };
    const env = { VAULT: vaults } as unknown as Env;
    void encryptionKey(env);
    expect(await encryptionKey(env)).toBe("ab".repeat(32));
    // Once it's there, it's kept
    await encryptionKey(env);
    expect(loads).toBe(2);
  });
});

describe("the login for Helen", () => {
  it("is kept sealed, and once for each sign-in", async () => {
    await vault.putSignIn("t", tx());
    expect(await Promise.all([vault.saveLoginFor("t", PERSON, SAVED), vault.saveLoginFor("t", PERSON, SAVED)])).toEqual([true, false]);
    expect(JSON.stringify([...storage.kept])).not.toMatch(/secret|aino/);
    expect(await vault.loginInfo()).toEqual({ username: PERSON.username, savedAt: now });
    const visit = await vault.visit();
    expect(visit).toEqual({ login: { id: expect.any(String), username: PERSON.username, savedAt: now }, saved: SAVED });
    // Another key: as if there were none
    expect(await open("1234", "cd".repeat(32)).loginInfo()).toBeNull();
  });

  it("isn't kept when it was deleted meanwhile, or its link was used by another", async () => {
    await vault.putSignIn("t", tx());
    await vault.forgetLogin();
    expect(await vault.saveLoginFor("t", PERSON, SAVED)).toBe(false);
    const { nonce } = (await vault.issueLinkNonce())!;
    await vault.putSignIn("a", tx({ linkNonce: nonce }));
    await vault.putSignIn("b", tx({ linkNonce: nonce }));
    expect(await vault.saveLoginFor("a", PERSON, SAVED)).toBe(true);
    expect(await vault.saveLoginFor("b", { ...PERSON, username: "other" }, SAVED)).toBe(false);
    expect(await vault.loginInfo()).toMatchObject({ username: PERSON.username });
    expect(await vault.peekLinkNonce(nonce)).toBe(false);
  });

  it("gives its password for a counted sign-in only: 4 an hour and 8 a day", async () => {
    const id = await save();
    const turns = await Promise.all(Array.from({ length: 6 }, () => vault.beginLogin(id)));
    expect(turns.filter((t) => t.ok)).toEqual(Array(4).fill({ ok: true, ...PERSON }));
    now += HOUR;
    for (let i = 0; i < 4; i++) expect(await vault.beginLogin(id)).toMatchObject({ ok: true });
    now += HOUR;
    expect(await vault.beginLogin(id)).toEqual({ ok: false, retryAfterMs: 22 * HOUR });
    await vault.returnLogin();
    expect(await vault.beginLogin(id)).toMatchObject({ ok: true });
    now += 22 * HOUR;
    expect(await vault.beginLogin(id)).toMatchObject({ ok: true });
  });

  it("is replaced from a link only with this server's PIN", async () => {
    const link = async (more: Partial<SignInTransaction> = {}) => {
      await vault.putSignIn("t", tx({ linkNonce: (await vault.issueLinkNonce())!.nonce, ...more }));
      return "t";
    };
    const other = { ...PERSON, username: "other" };
    expect(await vault.saveLoginFor(await link(), PERSON, SAVED)).toBe(true);
    expect(await vault.saveLoginFor(await link(), other, SAVED)).toBe(false);
    // Nor when Helen has refused the one that's there: a link that's opened then asks for the PIN too
    await vault.refuseLogin((await vault.visit())!.login.id, "wrong");
    expect(await vault.saveLoginFor(await link(), other, SAVED)).toBe(false);
    expect(await vault.loginInfo()).toMatchObject({ username: PERSON.username, refused: "wrong" });
    expect(await vault.saveLoginFor(await link({ pinGiven: true }), other, SAVED)).toBe(true);
    // From Settings: that's behind the PIN itself
    await save();
    // One that can't be opened any more counts as none, as on the link's first page
    storage.kept.set("login", "sealed.otherwise");
    expect(await vault.saveLoginFor(await link(), other, SAVED)).toBe(true);
  });

  it("is used at most 4 times in any hour and 8 in any day, however they're spread", async () => {
    const id = await save();
    const from = now;
    const made: number[] = [];
    // One early and the rest late: when the first hour or day is over, there isn't room for a whole new one
    const minutes = [0, ...Array.from({ length: 4 }, () => 59), ...Array.from({ length: 4 }, () => 60), 118, 119, 120, 180, 1439, 1440, 1441, 1500, 1501];
    for (const minute of minutes) {
      now = from + minute * MINUTE;
      const turn = await vault.beginLogin(id);
      if (turn.ok) made.push(minute);
      else {
        // It says when there's room again
        now += (turn as { retryAfterMs: number }).retryAfterMs - 1;
        expect(await vault.beginLogin(id)).toEqual({ ok: false, retryAfterMs: 1 });
      }
    }
    const most = (window: number) => Math.max(...made.map((t) => made.filter((x) => x >= t && x < t + window).length));
    expect([most(60), most(24 * 60)]).toEqual([4, 8]);
  });

  it("gets back only the last turn, when Helen never answered", async () => {
    const id = await save();
    const from = now;
    for (const minute of [0, 10, 20, 30]) {
      now = from + minute * MINUTE;
      expect(await vault.beginLogin(id)).toMatchObject({ ok: true });
    }
    await vault.returnLogin();
    expect(await vault.beginLogin(id)).toMatchObject({ ok: true });
    // The first is still the one that's over next
    expect(await vault.beginLogin(id)).toEqual({ ok: false, retryAfterMs: 30 * MINUTE });
    // Never fewer than none
    vault = open();
    storage.kept.delete("rate:login-hour");
    storage.kept.delete("rate:login-day");
    await vault.returnLogin();
    expect((await Promise.all(Array.from({ length: 5 }, () => vault.beginLogin(id)))).filter((t) => t.ok)).toHaveLength(4);
  });

  it("counts what version 0.2.1 counted, as late as it can have been", async () => {
    const id = await save();
    const old = (count: number, began: number) => {
      storage.kept.set("rate:login-hour", { count, exp: began + HOUR });
      storage.kept.set("rate:login-day", { count, exp: began + 24 * HOUR });
    };
    // 3 of these 4 were a minute ago, for all we know
    old(4, now - 59 * MINUTE);
    expect(await vault.beginLogin(id)).toEqual({ ok: false, retryAfterMs: MINUTE });
    now += MINUTE;
    // Another limit's turn tidies up, and must leave them
    await vault.rateLimit("links", 30, HOUR);
    expect(await vault.beginLogin(id)).toMatchObject({ ok: true });
    expect(await vault.beginLogin(id)).toEqual({ ok: false, retryAfterMs: HOUR });
    // Also when the first one after the update comes later
    vault = open();
    old(4, now - 100 * MINUTE);
    await vault.rateLimit("links", 30, HOUR);
    expect((await Promise.all([1, 2].map(() => vault.beginLogin(id)))).map((r) => r.ok)).toEqual([true, false]);
    // One that was under way during the update can be given back too
    old(4, now);
    await vault.returnLogin();
    expect((await Promise.all([1, 2].map(() => vault.beginLogin(id)))).map((r) => r.ok)).toEqual([true, false]);
    // And they end
    now += HOUR;
    for (let i = 0; i < 4; i++) expect(await vault.beginLogin(id)).toMatchObject({ ok: true });
  });

  it("is refused for good, and its password is gone then", async () => {
    const id = await save();
    await vault.refuseLogin(id, "wrong");
    expect(await vault.loginInfo()).toEqual({ username: PERSON.username, savedAt: now, refused: "wrong" });
    expect(await vault.beginLogin(id)).toEqual({ ok: false, gone: true });
    expect((await vault.visit())!.saved).toBeUndefined();
    const kept = await new Sealer("ab".repeat(32)).open("login", storage.kept.get("login") as string);
    expect(kept).toEqual({ id, username: PERSON.username, password: "", savedAt: now, refused: "wrong" });
    const second = await save();
    await vault.refuseLogin(id, "wrong");
    expect(await vault.beginLogin(second)).toMatchObject({ ok: true });
    expect(await vault.beginLogin(id)).toEqual({ ok: false, gone: true });
  });

  it("takes a new session only for the login it belongs to", async () => {
    const first = await save();
    const second = await save();
    expect(await vault.keepSession(first, { cookies: [], token: "old" })).toBe(false);
    expect((await vault.visit())!.saved).toEqual(SAVED);
    expect(await vault.keepSession(second, { cookies: [], token: "new" })).toBe(true);
    expect((await vault.visit())!.saved).toEqual({ cookies: [], token: "new" });
    await vault.forgetLogin();
    expect(await vault.keepSession(second, SAVED)).toBe(false);
    expect(await vault.visit()).toBeNull();
  });

  it("begins once for each form that was shown, and only at that step", async () => {
    await vault.putSignIn("t", tx());
    expect(await Promise.all([vault.beginTry("t", 0), vault.beginTry("t", 0)])).toEqual([{ ok: true }, { ok: false, gone: true }]);
    expect(await vault.beginTry("t", 1)).toEqual({ ok: true });
    await vault.putSignIn("t", tx({ stage: "pin" }));
    expect(await vault.beginTry("t", 0)).toEqual({ ok: false, gone: true });
    // A slow request from an earlier step doesn't bring that step back
    await vault.putSignIn("t", tx());
    expect(await vault.updateSignIn("t", tx({ stage: "pin" }), "pin")).toBe(false);
    expect(await vault.beginTry("t", 0)).toEqual({ ok: true });
    await vault.putSignIn("t", tx());
    now += 15 * MINUTE;
    expect(await vault.beginTry("t", 0)).toEqual({ ok: false, gone: true });
  });
});

it("a refusal by Helen stops everything for an hour, and its session isn't used again", async () => {
  await save();
  await vault.stop("Helen refused.");
  now += HOUR - 1;
  expect(await vault.stopped()).toEqual({ why: "Helen refused.", retryAfterMs: 1 });
  expect((await vault.visit())!.saved).toBeUndefined();
  now += 1;
  expect(await vault.stopped()).toBeNull();
});
