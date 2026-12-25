/**
 * Asks Helen one question at a time with the kept login: never two at once,
 * nothing by itself, and nothing for a while after Helen has refused. In the
 * Durable Object, so it's the same desk for every connected app.
 */
import { Helen } from "./helen/client.ts";
import { HelenError, type Problem } from "./helen/errors.ts";
import type { Send } from "./helen/send.ts";
import { Session, type Saved } from "./helen/session.ts";
import { Unclear } from "./periods.ts";
import { answer, type Contracts, type Question } from "./questions.ts";
import type { Refusal, SignInFailure, Vault } from "./vault.ts";

/** What crosses from the Durable Object: errors lose their class on the way, so they go as data. */
export type Answer<T> =
  | { ok: true; value: T }
  | { ok: false; problem: Problem | "no-login" | Refusal | "too-many-logins" | "too-many-questions" | "unclear" | "gone"; message: string; retryAfterMs?: number };
type No = Extract<Answer<never>, { ok: false }>;

/** Questions an hour: many times what a person asks, little for a program that has got stuck */
const QUESTIONS = { limit: 60, windowMs: 3_600_000 };
/** Contracts change a few times a year, and Helen collects them slowly from several systems */
const CONTRACTS_MS = 10 * 60_000;

const FAILURES: Partial<Record<No["problem"], SignInFailure>> = { "wrong-login": "wrong", "extra-step": "step", stopped: "stopped", "no-answer": "offline" };

export interface DeskOptions {
  vault: Vault;
  send: Send;
  userAgent: string;
  now?: () => number;
  wait?: (ms: number) => Promise<void>;
}

export class Desk {
  private queue: Promise<unknown> = Promise.resolve();
  /** In memory only, and gone with the login they belong to */
  private contracts: { login: string; until: number; found: Contracts } | undefined;

  /** In memory only: it's for a second */
  private last = { at: -Infinity };

  constructor(private o: DeskOptions) {}

  ask(question: Question): Promise<Answer<string>> {
    return this.oneByOne(async () => {
      const { vault } = this.o;
      const refused = await this.stopped();
      if (refused) return refused;
      const visit = await vault.visit();
      if (!visit) return { ok: false, problem: "no-login", message: "There's no login for Helen here yet." };
      const { login, saved } = visit;
      if (login.refused) return refusal(login.refused);
      const turn = await vault.rateLimit("questions", QUESTIONS.limit, QUESTIONS.windowMs);
      if (!turn.ok) return { ok: false, problem: "too-many-questions", message: `${QUESTIONS.limit} questions were asked in the last hour, this server's own limit.`, retryAfterMs: turn.retryAfterMs };

      const session = this.session(saved, async (kept) => {
        if (!(await vault.keepSession(login.id, kept))) throw new HelenError("signed-out", "The login was deleted or changed meanwhile.");
      });
      const signIn = async (): Promise<No | null> => {
        const turn = await vault.beginLogin(login.id);
        if (turn.ok) {
          await session.signIn({ username: turn.username, password: turn.password });
          await vault.loginWorked();
          return null;
        }
        if ("gone" in turn) return { ok: false, problem: "gone", message: "The login was deleted or changed meanwhile. Ask again." };
        return { ok: false, problem: "too-many-logins", message: "This server has signed in at Helen too often lately, its own limit against locking the account.", retryAfterMs: turn.retryAfterMs };
      };
      return this.heard(session, login.id, async () => {
        const run = async () => ({ ok: true as const, value: await answer(question, this.sources(session, login.id)) });
        const no = session.goesOn ? null : await signIn();
        if (no) return no;
        try {
          return await run();
        } catch (err) {
          // The session ended before its time. After a sign-in with the password, that's all there is.
          if (!(err instanceof HelenError) || err.problem !== "signed-out" || session.progress !== "not begun") throw err;
          return (await signIn()) ?? (await run());
        }
      });
    });
  }

  /** One sign-in with what the person typed, counted before it's made and never tried again. It's kept only if Helen takes it. */
  signIn(tx: string, tries: number, person: { username: string; password: string }): Promise<Answer<null>> {
    return this.oneByOne(async () => {
      const { vault } = this.o;
      const refused = await this.stopped();
      const turn = refused ? null : await vault.beginTry(tx, tries);
      if (turn && !turn.ok) {
        if ("gone" in turn) return { ok: false, problem: "gone", message: "This form was sent already." };
        return { ok: false, problem: "too-many-logins", message: "Too many sign-ins.", retryAfterMs: turn.retryAfterMs };
      }
      let saved: Saved | undefined;
      const session = this.session(undefined, async (kept) => void (saved = kept));
      const result =
        refused ??
        (await this.heard(session, undefined, async (): Promise<Answer<null>> => {
          await session.signIn(person);
          if (saved && (await vault.saveLoginFor(tx, person, saved))) return { ok: true, value: null };
          return { ok: false, problem: "gone", message: "This sign-in was finished or deleted meanwhile." };
        }));
      if (!result.ok && result.problem !== "gone") await vault.failTry(tx, FAILURES[result.problem] ?? "unexpected");
      return result;
    });
  }

  /** At once, also while Helen is answering: that question can't get the password or keep anything any more. */
  async forget(): Promise<void> {
    await this.o.vault.forgetLogin();
    this.contracts = undefined;
    void this.oneByOne(async () => void (this.contracts = undefined));
  }

  private session(saved: Saved | undefined, keep: (saved: Saved) => Promise<void>): Session {
    const { send, userAgent, wait, now } = this.o;
    return new Session({ send, userAgent, keep, last: this.last, ...(saved && { saved }), ...(wait && { wait }), ...(now && { now }) });
  }

  private sources(session: Session, login: string) {
    const now = (this.o.now ?? Date.now)();
    const helen = new Helen(session, () => now);
    const contracts = async (): Promise<Contracts> => {
      if (this.contracts?.login === login && this.contracts.until > now) return this.contracts.found;
      this.contracts = undefined;
      const found = await helen.contracts();
      if (!found.incomplete) this.contracts = { login, until: now + CONTRACTS_MS, found };
      return found;
    };
    return { helen, contracts, now };
  }

  /** Says why there's no answer, and marks what must not be tried again. `login` is the kept one, if it was used. */
  private async heard<T>(session: Session, login: string | undefined, run: () => Promise<Answer<T>>): Promise<Answer<T>> {
    try {
      return await run();
    } catch (err) {
      if (err instanceof Unclear) return { ok: false, problem: "unclear", message: err.message };
      // Any other error's own words could hold what must not be said
      const { problem, message } = err instanceof HelenError ? err : new HelenError("unexpected", "Something went wrong in this server.");
      const { vault } = this.o;
      const { progress } = session;
      if (problem === "no-answer" && progress === "begun") await vault.returnLogin();
      // A sign-in page that isn't as we know it won't be another in a minute
      if (problem === "stopped" || (login !== undefined && progress === "begun" && problem !== "no-answer")) await vault.stop(message);
      // Too many requests isn't about the password: one more try, after the hour's pause
      const oneMore = login !== undefined && progress === "password sent" && err instanceof HelenError && err.limited && (await vault.limitedOnce(login));
      if (login !== undefined && progress === "password sent" && problem !== "no-answer" && !oneMore) {
        const why: Refusal = problem === "wrong-login" ? "wrong" : "step";
        await vault.refuseLogin(login, why);
        return refusal(why);
      }
      return { ok: false, problem, message };
    }
  }

  private async stopped(): Promise<No | null> {
    const stop = await this.o.vault.stopped();
    return stop && { ok: false, problem: "stopped", message: stop.why, retryAfterMs: stop.retryAfterMs };
  }

  private oneByOne<T>(run: () => Promise<T>): Promise<T> {
    const next = this.queue.then(run);
    this.queue = next.catch(() => undefined);
    return next;
  }
}

const refusal = (why: Refusal): No => ({
  ok: false,
  problem: why,
  message:
    why === "wrong"
      ? "Helen didn't take the kept username and password. They were sent once and won't be sent again."
      : "Helen wanted something more than the username and password, which this server can't give. It won't try again by itself. The user should sign in at helen.fi/kirjautuminen with a browser and see what it asks.",
});
