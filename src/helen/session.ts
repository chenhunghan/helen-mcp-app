/**
 * One person's sign-in at Oma Helen, and every request made with it. Requests
 * go out one at a time, with a pause unless a browser would go on by itself, to
 * Helen's own addresses only. Once Helen refuses, nothing more is sent.
 *
 * The order of the sign-in's steps follows oma-helen-cli by Caro Hautamäki and
 * others, https://github.com/carohauta/oma-helen-cli
 */
import { Jar, type Cookie } from "./cookies.ts";
import { HelenError } from "./errors.ts";
import { Page, valueOf } from "./page.ts";
import { NoAnswer, type Exchange, type Reply, type Send } from "./send.ts";
import { endOf } from "./token.ts";

const LOGIN = "https://login.helen.fi";
const SITE = "https://www.helen.fi";
const API = "https://api.oma.helen.fi";
/** Its older address, which some of Helen's pages still name */
const OLD_API = "https://api.omahelen.fi";
/** Where the browser would end up. We never ask it for anything. */
const APP = "https://web.oma.helen.fi";
const DATA = `${API}/v28`;
/** The version of the login that answers, whatever a page of Helen's says */
const LOGIN_VERSION = "v21";

/** What the form on helen.fi's own sign-in page sends */
const FROM_SITE = new URL(
  `${LOGIN}/uas/oauth2/authorization?${new URLSearchParams({
    response_type: "code",
    scope: "openid offline_access",
    template: "integrated",
    client_id: "239967c8-c1b3-4786-9cc9-035b181bfa75",
    redirect_uri: `${SITE}/authResponse`,
    state: "s:a|l:fi",
    locale: "fi",
  })}`,
);

const TOKEN = "access-token";
const RENEWAL = "refresh-token";
const DEVICE = "device-id";

const PAUSE_MS = 1_000;
const PAGE_MS = 20_000;
const MAX_REDIRECTS = 6;
/** Pages between the password and the token. Three are known. */
const MAX_PAGES = 5;
/** Far more than a question needs, so that nothing can go round in circles */
const MAX_REQUESTS = 60;

/** Everything needed to go on for a day without the password. As secret as the password itself. */
export interface Saved {
  cookies: Cookie[];
  token?: string;
}

/** What one request came to, for the probe */
export interface Heard {
  step: string;
  redirected: boolean;
  method: Exchange["method"];
  url: URL;
  ms: number;
  reply?: Reply;
  failure?: NoAnswer;
  sets: Cookie[];
}

export type Progress = "not begun" | "begun" | "password sent" | "done";

export interface SessionOptions {
  send: Send;
  userAgent: string;
  saved?: Saved;
  heard?: (heard: Heard) => void;
  /** Called with what to save whenever Helen gives something new. Each renewal ends the one before it. */
  keep?: (saved: Saved) => Promise<void>;
  /** When Helen last answered, shared with the sessions before this one */
  last?: { at: number };
  wait?: (ms: number) => Promise<void>;
  now?: () => number;
}

const signedOut = () => new HelenError("signed-out", "Not signed in to Oma Helen, or the sign-in has ended.");

/** An answer with status 403 that only says there was no contract then. Any other is a refusal. */
function saysNoContract({ status, body }: Reply): boolean {
  if (status !== 403) return false;
  try {
    return (JSON.parse(body) as { type?: unknown } | null)?.type === "/problems/chart-data/no-relevant-contract";
  } catch {
    return false;
  }
}

export class Session {
  readonly #o: SessionOptions;
  #jar: Jar;
  #token: string | undefined;
  #requests = 0;
  #progress: Progress = "not begun";
  #stopped: HelenError | undefined;
  #last: Promise<unknown> = Promise.resolve();

  constructor(options: SessionOptions) {
    this.#o = options;
    this.#jar = new Jar(options.saved?.cookies);
    this.#token = options.saved?.token;
  }

  /** Only what Oma Helen's interface gets: the sign-in pages' own cookies aren't needed again. */
  get saved(): Saved {
    return { cookies: this.#jar.for(new URL(DATA)), ...(this.#token !== undefined && { token: this.#token }) };
  }

  /** Whether a question can be tried without the password. Helen has the last word. */
  get goesOn(): boolean {
    return !this.#over() || this.#renewable();
  }

  /** How far the sign-in with the password came. The password is sent once in a session's life. */
  get progress(): Progress {
    return this.#progress;
  }

  /** Once, whatever comes of it: a second wrong password could lock the account. */
  signIn(person: { username: string; password: string }): Promise<void> {
    return this.#alone(async () => {
      if (this.#progress !== "not begun") throw new HelenError("wrong-login", "This sign-in was tried already. Only the person themselves may begin another.");
      this.#progress = "begun";
      this.#jar = new Jar();
      this.#token = undefined;
      const form = (await this.#open("helen.fi's sign-in", FROM_SITE, "POST")).form("username", "password");
      if (!form) throw new HelenError("unexpected", "Helen's sign-in page doesn't ask for a username and password as we know it.");
      if (form.action?.origin !== LOGIN) throw new HelenError("unexpected", "Helen's sign-in form leads somewhere else than login.helen.fi, so the password wasn't sent.");
      const hidden = form.fields.filter((f) => f.type === "hidden" && f.name).map((f) => [f.name, f.value]);
      this.#progress = "password sent";
      const next = await this.#open("username and password", form.action, "POST", { ...Object.fromEntries(hidden), ...person });
      if (next.form("username", "password")) throw new HelenError("wrong-login", "Helen didn't take the username and password. They were sent once, and won't be sent again.");
      await this.#onwards(next);
      this.#progress = "done";
      await this.#keep();
    });
  }

  /** Goes on without the password, for as long as Helen lets us. */
  renew(): Promise<void> {
    return this.#alone(() => this.#renew());
  }

  /** Reads something from Oma Helen's interface. */
  read(step: string, path: string, query: Record<string, string>, timeoutMs = 30_000): Promise<unknown> {
    return this.#alone(async () => {
      const over = this.#over();
      if (over) await this.#renew();
      const ask = () => this.#ask(step, "GET", `${path}?${new URLSearchParams(query)}`, timeoutMs, { Authorization: `Bearer ${this.#token}` });
      let reply = await ask();
      if (reply.status === 401 && !over) {
        await this.#renew();
        reply = await ask();
      }
      if (reply.status === 401) throw signedOut();
      if (saysNoContract(reply)) throw new HelenError("no-contract", "Helen has no contract for that meter in that time.");
      return json(reply);
    });
  }

  /** From the page after the password to the access token. */
  async #onwards(page: Page): Promise<void> {
    for (let pages = 0; this.#token === undefined && pages < MAX_PAGES; pages++) {
      const pass = page.form("code", "state");
      const link = page.url.origin === SITE ? loginLink(page) : undefined;
      if (pass?.action) {
        const to = new URL(pass.action);
        to.search = new URLSearchParams([...to.searchParams, ["code", valueOf(pass, "code")], ["state", valueOf(pass, "state")]]).toString();
        page = await this.#open("passing on the code", to);
      } else if (link) {
        page = await this.#open("Oma Helen", link);
      } else if (page.url.origin === APP) {
        break;
      } else {
        throw new HelenError("extra-step", "Helen shows a page this program doesn't know, and may want something more from you. Sign in once with your browser and see what it asks.");
      }
    }
    if (this.#token === undefined) throw new HelenError("unexpected", "Helen gave no access token.");
  }

  /** What Oma Helen does when its token has ended. */
  async #renew(): Promise<void> {
    this.#token = undefined;
    if (!this.#renewable()) throw signedOut();
    const reply = await this.#ask("renewing", "POST", "/refresh", PAGE_MS);
    if (reply.status !== 200) throw signedOut();
    const token = (json(reply) as { access_token?: unknown } | null)?.access_token;
    if (typeof token !== "string" || !token) throw signedOut();
    this.#token = token;
    await this.#keep();
  }

  /** Oma Helen always sends both. Renewing gives a new one of the first only, so a sign-in lasts a day. */
  #renewable(): boolean {
    return [RENEWAL, DEVICE].every((name) => this.#jar.value(name, this.#now()) !== undefined);
  }

  #over(): boolean {
    return this.#token === undefined || (endOf(this.#token) ?? Infinity) <= this.#now();
  }

  async #keep(): Promise<void> {
    await this.#o.keep?.(this.saved);
  }

  #ask(step: string, method: Exchange["method"], path: string, timeoutMs: number, headers: Record<string, string> = {}): Promise<Reply> {
    const device = this.#jar.value(DEVICE, this.#now());
    return this.#exchange({ step, method, url: new URL(DATA + path), timeoutMs, headers: { Accept: "application/json", ...(device && { "x-device-id": device }), ...headers } });
  }

  /** The page at the end of any redirects, or as soon as Helen has given the access token. */
  async #open(step: string, start: URL, method: Exchange["method"] = "GET", fields?: Record<string, string>): Promise<Page> {
    let url = start;
    let body = fields && new URLSearchParams(fields).toString();
    for (let hops = 0; hops <= MAX_REDIRECTS; hops++) {
      const headers = { Accept: "text/html, */*;q=0.5", ...(body !== undefined && { "Content-Type": "application/x-www-form-urlencoded" }) };
      // A page after the password holds nothing to fill in: a browser leaves it at once, as it follows a redirect
      const reply = await this.#exchange({ step, redirected: hops > 0, atOnce: hops > 0 || method === "GET", method, url, timeoutMs: PAGE_MS, headers, ...(body !== undefined && { body }) });
      const next = reply.status >= 300 && reply.status < 400 ? URL.parse(reply.headers.get("location") ?? "", url.href) : null;
      if (!next || this.#token !== undefined) {
        const page = new Page(url, reply.body);
        if (page.captcha) throw this.#stop("asks for a captcha");
        if (page.blocked) throw this.#stop("refused");
        if (reply.status >= 400 && !page.form("username", "password")) throw new HelenError("unexpected", `Helen answered with status ${reply.status}.`);
        return page;
      }
      if (reply.status === 307 || reply.status === 308) {
        // These ask for the same again, and a password goes out once
        if (body !== undefined) throw new HelenError("unexpected", "Helen wanted the password sent on to another address, and it wasn't.");
      } else {
        method = "GET";
        body = undefined;
      }
      if (next.origin === APP) return new Page(next, "");
      url = next;
    }
    throw new HelenError("unexpected", "Helen kept leading from one address to another.");
  }

  #stop(why: string, limited = false): HelenError {
    this.#stopped = new HelenError("stopped", `Helen ${why}. This program doesn't try to get around that, and sends nothing more.`, limited);
    return this.#stopped;
  }

  async #exchange({ step, redirected = false, atOnce = false, ...request }: Exchange & { step: string; redirected?: boolean; atOnce?: boolean }): Promise<Reply> {
    const { url, method } = request;
    if (this.#stopped) throw this.#stopped;
    // The password, the codes and the cookies go to Helen, and nowhere else
    if (![LOGIN, SITE, API].includes(url.origin)) throw new HelenError("extra-step", "Helen led to another site, which this program doesn't open. Sign in once with your browser and see what it asks.");
    if (++this.#requests > MAX_REQUESTS) throw new HelenError("unexpected", "That took too many requests.");
    if (!atOnce && (this.#requests > 1 || this.#now() - (this.#o.last?.at ?? -Infinity) < PAUSE_MS)) await (this.#o.wait ?? pause)(PAUSE_MS);
    const cookie = this.#jar.header(url, this.#now());
    const began = this.#now();
    const heard = (rest: Pick<Heard, "reply" | "failure" | "sets">) => this.#o.heard?.({ step, redirected, method, url, ms: this.#now() - began, ...rest });
    let reply: Reply;
    try {
      reply = await this.#o.send({ ...request, headers: { "User-Agent": this.#o.userAgent, ...request.headers, ...(cookie && { Cookie: cookie }) } });
    } catch (err) {
      heard({ failure: err instanceof NoAnswer ? err : new NoAnswer("nothing", false), sets: [] });
      throw new HelenError("no-answer", "Helen didn't answer.");
    } finally {
      if (this.#o.last) this.#o.last.at = this.#now();
    }
    const sets = this.#jar.take(url, reply.setCookies, this.#now());
    heard({ reply, sets });
    const token = this.#jar.value(TOKEN, this.#now());
    if (token) {
      // As Oma Helen does: from here on it goes in a header of its own
      this.#token = token;
      this.#jar.drop(TOKEN);
    }
    if (reply.headers.get("cf-mitigated")) throw this.#stop("asks for a browser");
    if (reply.status === 429) throw this.#stop("says there were too many requests", true);
    if (reply.status === 403 && !saysNoContract(reply)) throw this.#stop("refused");
    if (reply.status >= 500) throw new HelenError("no-answer", `Helen's service doesn't work right now (${reply.status}).`);
    return reply;
  }

  #now(): number {
    return (this.#o.now ?? Date.now)();
  }

  /** One thing at a time, in the order they were asked for. */
  #alone<T>(work: () => Promise<T>): Promise<T> {
    const mine = this.#last.then(work);
    this.#last = mine.catch(() => undefined);
    return mine;
  }
}

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** The link that goes on from helen.fi. It can name an address and a version that no longer answer. */
function loginLink(page: Page): URL | undefined {
  const link = page.links.find((to) => (to.origin === API || to.origin === OLD_API) && /^\/v\d+\//.test(to.pathname));
  return link && new URL(link.pathname.replace(/^\/v\d+\//, `/${LOGIN_VERSION}/`) + link.search, API);
}

function json({ status, body }: Reply): unknown {
  if (status !== 200) throw new HelenError("unexpected", `Helen answered with status ${status}.`);
  try {
    return JSON.parse(body) as unknown;
  } catch {
    throw new HelenError("unexpected", "Helen's answer isn't in the form this program knows.");
  }
}
