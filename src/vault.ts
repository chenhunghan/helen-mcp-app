/**
 * The server's state, in a Durable Object (vault-do.ts): the login for Helen,
 * Helen's session, sign-ins in progress, one-time sign-in links, the PIN
 * lockout and the limits. Secrets are sealed with AES-GCM.
 *
 * The username and password are kept because Helen's session ends a day after
 * it was last used. A plain class over a storage interface, so it's testable
 * in Node.
 */
import type { AuthRequest } from "@cloudflare/workers-oauth-provider";
import { Sealer, UnsealError, constantTimeEqual, randomId } from "./crypto.ts";
import type { Saved } from "./helen/session.ts";

/** The subset of DurableObjectStorage the vault uses. */
export interface VaultStorage {
  get<T = unknown>(key: string): Promise<T | undefined>;
  put<T>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<boolean>;
  list<T = unknown>(options: { prefix: string }): Promise<Map<string, T>>;
}

/** Why a kept password isn't used any more: Helen didn't take it, or wants something else from the person */
export type Refusal = "wrong" | "step";

/** The person's own login for Oma Helen. Helen took it once, or it wouldn't be here. */
export interface Login {
  /** Made anew each time: what was begun with one login must never touch the next */
  id: string;
  username: string;
  password: string;
  savedAt: number;
  refused?: Refusal;
}

/** What pages may see: never the password. */
export type LoginInfo = Omit<Login, "id" | "password">;

export type SignInFailure = "wrong" | "step" | "stopped" | "offline" | "unexpected";

/** A sign-in in progress: connecting an assistant, a one-time link or Settings, or the first page of a server without a login. */
export interface SignInTransaction {
  kind: "authorize" | "signin" | "setup";
  authRequest?: AuthRequest;
  /**
   * authorize: who's asking. `assistant`: the one that people go back to, when
   * we know the address; `name`: what the app calls itself, or its verified domain.
   */
  client?: { name: string; host: string; assistant?: string; ownComputer: boolean };
  /** SHA-256 of the cookie that binds the sign-in to one browser */
  browser: string;
  stage: "pin" | "login";
  /** Sign-ins at Helen that were begun on this page: a form is good for one, however often it's sent */
  tries?: number;
  /** Why the last one failed */
  failed?: SignInFailure;
  /** signin: the one-time link's nonce, used up when the sign-in succeeds. Without one, it was started in Settings. */
  linkNonce?: string;
  /** signin: this server's PIN was given. A link without it is only good for the first login. */
  pinGiven?: true;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export const LIMITS = {
  /** Wrong PINs from one client (IP) before it's locked out */
  maxFailures: 5,
  lockoutMs: 15 * 60_000,
  /**
   * Wrong PINs from everyone before every PIN is refused for 24 hours from
   * the first: guesses spread over many addresses still run out. Apps
   * already connected keep working, and changing OWNER_PIN starts over.
   */
  maxFailuresPerDay: 50,
  /** A shorter OWNER_PIN is refused, like a missing one */
  minPinLength: 4,
  /** Sign-ins in progress and one-time links */
  signInMs: 15 * 60_000,
  /** Sign-ins at Helen with a password, all together: too many could lock the account. One a day is usual. */
  loginsPerHour: 4,
  loginsPerDay: 8,
  /** One-time sign-in links made per hour */
  linksPerHour: 30,
  /** After Helen has refused us, nothing is asked for this long */
  stoppedMs: HOUR,
  /** Expired records are swept at most this often per prefix */
  sweepEveryMs: 10 * 60_000,
  /** A disconnected app's grant id is refused this long: a grant lives 60 days unused */
  revokedMs: 61 * DAY,
} as const;

const LOGINS = [
  { bucket: "login-hour", limit: LIMITS.loginsPerHour, windowMs: HOUR },
  { bucket: "login-day", limit: LIMITS.loginsPerDay, windowMs: DAY },
];

type Expiring = { exp: number; sealed: string };

export type PinResult =
  | { ok: true }
  | { ok: false; reason: "wrong" | "unset" }
  | { ok: false; reason: "locked" | "locked-for-all"; retryAfterMs: number };

export type RateResult = { ok: true } | { ok: false; retryAfterMs: number };

/**
 * The PIN keyed with the encryption key: storage or a cookie holding it
 * doesn't give the PIN away to a 10,000-guess search.
 */
export async function pinFingerprint(sealer: Sealer, pin: string): Promise<string> {
  return (await sealer.sign(`owner-pin:${pin}`)).split(".")[1]!;
}

export class Vault {
  private sealer: Sealer;
  /**
   * What reads and then writes runs one at a time: sealing and comparing await
   * WebCrypto, which lets other requests in between.
   */
  private queue: Promise<unknown> = Promise.resolve();
  private lastSweep = new Map<string, number>();

  constructor(
    private storage: VaultStorage,
    private secrets: {
      pin?: string;
      /** The key, or a loader for the generated one */
      encryptionKey?: string | (() => Promise<string | undefined>);
    },
    private now: () => number = Date.now,
  ) {
    this.sealer = new Sealer(secrets.encryptionKey);
  }

  private serial<T>(run: () => Promise<T>): Promise<T> {
    const next = this.queue.then(run);
    this.queue = next.catch(() => undefined);
    return next;
  }

  // ── Owner PIN ─────────────────────────────────────

  /**
   * Constant-time check. 5 failures, each within 15 minutes of the one before,
   * lock that client (a hash of the IP) out for 15 minutes, so one network
   * can't lock the owner out; 50 failures from everyone together refuse every
   * PIN for 24 hours. Only the Cloudflare account can change OWNER_PIN, so a
   * new PIN clears the counters: the owner's way out of a lockout someone else
   * caused.
   */
  checkPin(input: string, client = ""): Promise<PinResult> {
    return this.serial(() => this.checkPinNow(input, client));
  }

  private async checkPinNow(input: string, client: string): Promise<PinResult> {
    const pin = this.secrets.pin;
    if (!pin || pin.length < LIMITS.minPinLength) return { ok: false, reason: "unset" };
    await this.resetIfPinChanged(pin);
    const key = `pin:${client}`;
    const now = this.now();
    // Every wrong PIN of the last 24 hours, so the 50 hold over any 24 hours
    const recent = ((await this.storage.get<number[]>("pin-fails")) ?? []).filter((t) => t > now - DAY);
    if (recent.length >= LIMITS.maxFailuresPerDay) return { ok: false, reason: "locked-for-all", retryAfterMs: recent[0]! + DAY - now };
    const saved = await this.storage.get<{ failures: number; lockedUntil?: number; exp: number }>(key);
    // Failures older than the lockout window don't count any more
    const state = saved && saved.exp > now ? saved : { failures: 0, lockedUntil: undefined };
    if (state.lockedUntil && state.lockedUntil > now) return { ok: false, reason: "locked", retryAfterMs: state.lockedUntil - now };
    if (await constantTimeEqual(input, pin)) {
      await this.storage.delete(key);
      return { ok: true };
    }
    await this.storage.put("pin-fails", [...recent, now]);
    const failures = (state.lockedUntil ? 0 : state.failures) + 1;
    await this.sweep("pin:");
    if (failures >= LIMITS.maxFailures) {
      const lockedUntil = now + LIMITS.lockoutMs;
      await this.storage.put(key, { failures: 0, lockedUntil, exp: lockedUntil });
      return { ok: false, reason: "locked", retryAfterMs: LIMITS.lockoutMs };
    }
    await this.storage.put(key, { failures, exp: now + LIMITS.lockoutMs });
    return { ok: false, reason: "wrong" };
  }

  /** A new PIN also moves the Settings epoch on (Settings cookies carry the PIN's fingerprint too). */
  private async resetIfPinChanged(pin: string): Promise<void> {
    const fingerprint = await pinFingerprint(this.sealer, pin);
    const saved = await this.storage.get<string>("pin-fingerprint");
    if (saved === fingerprint) return;
    if (saved !== undefined) {
      for (const key of (await this.storage.list({ prefix: "pin:" })).keys()) await this.storage.delete(key);
      await this.storage.delete("pin-fails");
      await this.bumpSettingsEpoch();
    }
    await this.storage.put("pin-fingerprint", fingerprint);
  }

  // ── Settings sessions ─────────────────────────────

  /** Settings cookies carry this; Close settings and a new PIN move it on, which closes every open page. */
  async settingsEpoch(): Promise<number> {
    return (await this.storage.get<number>("settings-epoch")) ?? 0;
  }

  async bumpSettingsEpoch(): Promise<void> {
    await this.storage.put("settings-epoch", (await this.settingsEpoch()) + 1);
  }

  // ── Disconnected apps ─────────────────────────────

  /**
   * A grant the owner disconnected. The OAuth library's revoke can lose to a
   * token refresh that started before it, which writes the grant back; /mcp
   * refuses these ids whatever the library still holds.
   */
  async markGrantRevoked(grantId: string): Promise<void> {
    await this.sweep("revoked:");
    await this.storage.put(`revoked:${grantId}`, { exp: this.now() + LIMITS.revokedMs });
  }

  async grantRevoked(grantId: string): Promise<boolean> {
    const rec = await this.storage.get<{ exp: number }>(`revoked:${grantId}`);
    return !!rec && rec.exp > this.now();
  }

  // ── Limits ────────────────────────────────────────

  /** Counts one event in `bucket`; refused once `limit` is reached within the window. */
  rateLimit(bucket: string, limit: number, windowMs: number): Promise<RateResult> {
    return this.serial(() => this.reserve([{ bucket, limit, windowMs }]));
  }

  private async reserve(buckets: { bucket: string; limit: number; windowMs: number }[]): Promise<RateResult> {
    const now = this.now();
    const states = await Promise.all(buckets.map((b) => this.counted(b.bucket, b.windowMs)));
    // Full until enough of the oldest are a window ago
    const full = buckets.flatMap(({ limit, windowMs }, i) => (states[i]!.length < limit ? [] : [states[i]!.at(-limit)! + windowMs]));
    if (full.length) return { ok: false, retryAfterMs: Math.max(...full) - now };
    await this.sweep("rate:");
    for (const [i, b] of buckets.entries()) await this.keepCounted(b.bucket, b.windowMs, [...states[i]!, now]);
    return { ok: true };
  }

  /** When each event of the last `windowMs` was counted, oldest first: so a limit holds over any such time. */
  private async counted(bucket: string, windowMs: number): Promise<number[]> {
    const now = this.now();
    const rec = await this.storage.get<{ times?: number[]; count: number; exp: number }>(`rate:${bucket}`);
    // Up to 0.2.1 only how many: the first began the window that ends at `exp`, the others can have come at any time since
    const times = rec?.times ?? Array.from({ length: rec?.count ?? 0 }, (_, i) => (i ? Math.min(rec!.exp, now) : rec!.exp - windowMs));
    return times.filter((t) => t > now - windowMs);
  }

  private async keepCounted(bucket: string, windowMs: number, times: number[]): Promise<void> {
    // `count` is for an earlier version, should somebody go back to one
    await this.storage.put(`rate:${bucket}`, { times, count: times.length, exp: (times.at(-1) ?? this.now()) + windowMs });
  }

  /** Counts one sign-in at Helen before it's made, so none can go uncounted. */
  private reserveLogin(): Promise<RateResult> {
    return this.reserve(LOGINS);
  }

  /** One that was counted never came as far as the password: that can't lock an account, and Helen can be down for hours. */
  returnLogin(): Promise<void> {
    return this.serial(async () => {
      // The desk makes one sign-in at a time, so it's the last one
      for (const { bucket, windowMs } of LOGINS) await this.keepCounted(bucket, windowMs, (await this.counted(bucket, windowMs)).slice(0, -1));
    });
  }

  // ── The login for Helen ───────────────────────────

  /** Null when there's none, or when it can't be opened because the encryption key changed. */
  private async open<T>(key: "login" | "session"): Promise<T | null> {
    const sealed = await this.storage.get<string>(key);
    if (!sealed) return null;
    try {
      return await this.sealer.open<T>(key, sealed);
    } catch (err) {
      if (!(err instanceof UnsealError)) throw err;
      return null;
    }
  }

  async loginInfo(): Promise<LoginInfo | null> {
    const login = await this.open<Login>("login");
    return login && { username: login.username, savedAt: login.savedAt, ...(login.refused && { refused: login.refused }) };
  }

  /** The login in use without its password, and Helen's session if there's one. */
  async visit(): Promise<{ login: Omit<Login, "password">; saved: Saved | undefined } | null> {
    const login = await this.open<Login>("login");
    if (!login) return null;
    const { password: _, ...rest } = login;
    return { login: rest, saved: (await this.open<Saved>("session")) ?? undefined };
  }

  /**
   * A sign-in's result: finishes the sign-in (deletes it) and saves, in one
   * turn, and uses up its one-time link. False, saving nothing, when the
   * sign-in is gone: it was deleted in Settings while Helen answered, or
   * another one used the link. Also when somebody else logged in meanwhile,
   * and this one came from a link without the PIN.
   */
  saveLoginFor(signIn: string, person: { username: string; password: string }, saved: Saved): Promise<boolean> {
    return this.serial(async () => {
      const login: Login = { id: randomId(), ...person, savedAt: this.now() };
      const [kept, session] = [await this.sealer.seal("login", login), await this.sealer.seal("session", saved)];
      const tx = await this.getExpiring<SignInTransaction>(`tx:${signIn}`, true);
      if (!tx || (tx.linkNonce && !tx.pinGiven && (await this.open<Login>("login")))) return false;
      if (tx.linkNonce && !(await this.storage.delete(`link:${tx.linkNonce}`))) return false;
      await this.storage.delete(`tx:${signIn}`);
      await this.storage.put("login", kept);
      await this.storage.put("session", session);
      return true;
    });
  }

  /** Helen's session, for the login it belongs to. False when that one was deleted or replaced meanwhile. */
  keepSession(id: string, saved: Saved): Promise<boolean> {
    return this.serial(async () => {
      const session = await this.sealer.seal("session", saved);
      if ((await this.open<Login>("login"))?.id !== id) return false;
      await this.storage.put("session", session);
      return true;
    });
  }

  /** The password, for one sign-in that's counted here. "gone" when the login was deleted, replaced or refused meanwhile. */
  beginLogin(id: string): Promise<{ ok: true; username: string; password: string } | { ok: false; gone: true } | Exclude<RateResult, { ok: true }>> {
    return this.serial(async () => {
      const login = await this.open<Login>("login");
      if (login?.id !== id || login.refused) return { ok: false, gone: true };
      const turn = await this.reserveLogin();
      return turn.ok ? { ok: true, username: login.username, password: login.password } : turn;
    });
  }

  /** Helen said "too many requests" to this login's password. False when it did the last time too: then nobody knows if it's about the account. */
  limitedOnce(id: string): Promise<boolean> {
    return this.serial(async () => {
      const again = (await this.storage.get<string>("limited")) === id;
      await this.storage.put("limited", id);
      return !again;
    });
  }

  async loginWorked(): Promise<void> {
    await this.storage.delete("limited");
  }

  /** Helen didn't take this login: it's never sent again. Only the person can enter a new one. */
  refuseLogin(id: string, refused: Refusal): Promise<void> {
    return this.serial(async () => {
      const login = await this.open<Login>("login");
      if (login?.id !== id) return;
      // The password that doesn't work any more isn't needed either
      await this.storage.put("login", await this.sealer.seal("login", { ...login, password: "", refused }));
      await this.storage.delete("session");
    });
  }

  /** Deletes the login and everything that could bring one back: the session, sign-ins in progress, links. */
  forgetLogin(): Promise<void> {
    return this.serial(async () => {
      for (const key of ["login", "session"]) await this.storage.delete(key);
      for (const prefix of ["tx:", "link:"]) for (const key of (await this.storage.list({ prefix })).keys()) await this.storage.delete(key);
    });
  }

  // ── When Helen says no ────────────────────────────

  /** Helen refused us: nothing is asked for an hour. Its session isn't used again either, or it could be refused for ever. */
  async stop(why: string): Promise<void> {
    await this.storage.put("stopped", { why, exp: this.now() + LIMITS.stoppedMs });
    await this.storage.delete("session");
  }

  async stopped(): Promise<{ why: string; retryAfterMs: number } | null> {
    const rec = await this.storage.get<{ why: string; exp: number }>("stopped");
    return rec && rec.exp > this.now() ? { why: rec.why, retryAfterMs: rec.exp - this.now() } : null;
  }

  // ── Sign-ins in progress ──────────────────────────

  /** A new sign-in; its later steps go through updateSignIn. */
  async putSignIn(id: string, tx: SignInTransaction): Promise<void> {
    await this.putExpiring(`tx:${id}`, tx, LIMITS.signInMs);
  }

  getSignIn(id: string): Promise<SignInTransaction | null> {
    return this.getExpiring<SignInTransaction>(`tx:${id}`);
  }

  /**
   * A later step of a sign-in, saved only while it's still at the step the
   * request loaded: a slow request must not bring a finished sign-in back, nor
   * undo a step made meanwhile. Each step renews the sign-in's 15 minutes, also
   * when they ran out while the request was under way.
   */
  updateSignIn(id: string, tx: SignInTransaction, loaded: SignInTransaction["stage"]): Promise<boolean> {
    return this.serial(async () => {
      const saved = await this.getExpiring<SignInTransaction>(`tx:${id}`, true);
      if (saved?.stage !== loaded) return false;
      await this.putExpiring(`tx:${id}`, tx, LIMITS.signInMs);
      return true;
    });
  }

  /** Counts one sign-in at Helen, once for each form that was shown. "gone" for a form that was sent already. */
  beginTry(id: string, tries: number): Promise<{ ok: true } | { ok: false; gone: true } | Exclude<RateResult, { ok: true }>> {
    return this.serial(async () => {
      const tx = await this.getExpiring<SignInTransaction>(`tx:${id}`);
      if (tx?.stage !== "login" || (tx.tries ?? 0) !== tries) return { ok: false, gone: true };
      const turn = await this.reserveLogin();
      if (turn.ok) await this.putExpiring(`tx:${id}`, { ...tx, tries: tries + 1 }, LIMITS.signInMs);
      return turn;
    });
  }

  /** Kept with the sign-in, so that a second click on the same form hears it too. */
  failTry(id: string, failed: SignInFailure): Promise<void> {
    return this.serial(async () => {
      const tx = await this.getExpiring<SignInTransaction>(`tx:${id}`);
      if (tx) await this.putExpiring(`tx:${id}`, { ...tx, failed }, LIMITS.signInMs);
    });
  }

  /** True for the one call that removed it: a sign-in finishes once, however many requests reach the end. */
  deleteSignIn(id: string): Promise<boolean> {
    return this.serial(() => this.storage.delete(`tx:${id}`));
  }

  // ── One-time sign-in links ────────────────────────

  /** A single-use nonce for a sign-in link; null once the hour's links are used up. */
  async issueLinkNonce(): Promise<{ nonce: string; exp: number } | null> {
    if (!(await this.rateLimit("links", LIMITS.linksPerHour, HOUR)).ok) return null;
    const nonce = randomId();
    const exp = this.now() + LIMITS.signInMs;
    await this.sweep("link:");
    await this.storage.put(`link:${nonce}`, { exp });
    return { nonce, exp };
  }

  /** True while the nonce is unexpired and unused. */
  async peekLinkNonce(nonce: string): Promise<boolean> {
    const rec = await this.storage.get<{ exp: number }>(`link:${nonce}`);
    return !!rec && rec.exp > this.now();
  }

  // ── Expiring sealed records ───────────────────────

  private async putExpiring(key: string, value: unknown, ttlMs: number): Promise<void> {
    await this.sweep(`${key.split(":")[0]}:`);
    const rec: Expiring = { exp: this.now() + ttlMs, sealed: await this.sealer.seal(key, value) };
    await this.storage.put(key, rec);
  }

  /** `orExpired`: also a record that has expired but is still stored. */
  private async getExpiring<T>(key: string, orExpired = false): Promise<T | null> {
    const rec = await this.storage.get<Expiring>(key);
    if (!rec) return null;
    if (rec.exp <= this.now() && !orExpired) {
      await this.storage.delete(key);
      return null;
    }
    try {
      return await this.sealer.open<T>(key, rec.sealed);
    } catch (err) {
      if (!(err instanceof UnsealError)) throw err;
      await this.storage.delete(key);
      return null;
    }
  }

  /**
   * Deletes expired records under a prefix, so abandoned ones don't pile up.
   * Listing reads every row, so at most every 10 minutes per prefix.
   */
  private async sweep(prefix: string): Promise<void> {
    const now = this.now();
    if (now - (this.lastSweep.get(prefix) ?? -Infinity) < LIMITS.sweepEveryMs) return;
    this.lastSweep.set(prefix, now);
    for (const [key, rec] of await this.storage.list<{ exp?: number; count?: number; times?: number[] }>({ prefix })) {
      // What 0.2.1 counted can still count after its `exp`, for a day at most (see counted)
      const longer = rec?.count !== undefined && !rec.times ? DAY : 0;
      if (typeof rec?.exp === "number" && rec.exp + longer <= now) await this.storage.delete(key);
    }
  }
}
