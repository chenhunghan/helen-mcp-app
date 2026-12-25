/**
 * The sign-in steps of `/authorize` (authorize.ts: this server's PIN, then the
 * login for Helen, skipped when there's one), of `/` while there's no login (the
 * same, landing.ts and local/app.ts), and of `/signin?t=…` (from a one-time link: the login for
 * Helen, after this server's PIN when there's one already, so a leaked link
 * can't replace it).
 */
import { readCookie, setCookie } from "./cookies.ts";
import { Sealer, ipNetwork, randomId } from "./crypto.ts";
import { encryptionKey, pinIsDigits, vaultOf, type Env } from "./env.ts";
import { TICK, ask, escapeHtml, field, page, pinField, takesLong, type PageOptions } from "./html.ts";
import { visit } from "./relay.ts";
import { checkSignInLink } from "./signin-link.ts";
import { LIMITS, type PinResult, type SignInFailure, type SignInTransaction } from "./vault.ts";
import { pageLanguage, wordsIn, type PageLanguage, type Words } from "./words.ts";

const COOKIE = "helen-";

/** Sign-ins one IP may start per 15 minutes: plenty for a person, little for a script. */
const STARTS_PER_IP = 20;

const minutes = (ms: number) => Math.ceil(ms / 60_000);

/** What a page needs to be shown. */
interface View {
  env: Env;
  language: PageLanguage;
  w: Words;
}
export function viewFor(request: Request, env: Env): View {
  const language = pageLanguage(request);
  return { env, language, w: wordsIn(language) };
}

export async function handleSignInLink(request: Request, env: Env): Promise<Response> {
  if (request.method === "POST") return continueSignIn(request, env);
  const limited = await limitStarts(request, env);
  if (limited) return limited;
  const v = viewFor(request, env);
  const token = new URL(request.url).searchParams.get("t") ?? "";
  // Opening the link doesn't use it up (previews, reloads): signing in does
  const nonce = await checkSignInLink(vaultOf(env), new Sealer(() => encryptionKey(env)), token);
  if (!nonce) return linkUsedPage(v);
  return startSignIn(v, { kind: "signin", linkNonce: nonce, stage: (await vaultOf(env).loginInfo()) ? "pin" : "login" });
}

/** The first page while there's no login that Helen takes: its end leads on to connecting an assistant. */
export async function setUp(request: Request, env: Env): Promise<Response | null> {
  const info = await vaultOf(env).loginInfo();
  if (info && !info.refused) return null;
  return (await limitStarts(request, env)) ?? startSignIn(viewFor(request, env), { kind: "setup", stage: "pin" });
}

/** From Settings, so after the PIN. */
export async function signInAgain(request: Request, env: Env): Promise<Response> {
  return startSignIn(viewFor(request, env), { kind: "signin", stage: "login" }, { username: (await vaultOf(env).loginInfo())?.username });
}

export async function limitStarts(request: Request, env: Env): Promise<Response | null> {
  const limit = await vaultOf(env).rateLimit(`start:${await clientKey(request)}`, STARTS_PER_IP, LIMITS.signInMs);
  if (limit.ok) return null;
  const v = viewFor(request, env);
  return textPage(v, v.w.tooManyTries, v.w.tryAgainIn(minutes(limit.retryAfterMs)), 429);
}

/** The cookie that binds a sign-in to this browser; set again on every step, as the sign-in's expiry moves. */
const bindCookie = (env: Env, id: string, secret: string) => setCookie(env, `${COOKIE}${id}`, secret, LIMITS.signInMs / 1000);

/** `typed`: for a page behind the PIN only */
export async function startSignIn(v: View, start: Omit<SignInTransaction, "browser">, typed?: Typed): Promise<Response> {
  const id = randomId();
  const secret = randomId();
  const tx: SignInTransaction = { ...start, browser: await sha256Hex(secret) };
  await vaultOf(v.env).putSignIn(id, tx);
  const res = render(v, id, tx, undefined, typed);
  res.headers.append("Set-Cookie", bindCookie(v.env, id, secret));
  return res;
}

export async function continueSignIn(request: Request, env: Env): Promise<Response> {
  const v = viewFor(request, env);
  const form = await request.formData().catch(() => null);
  if (!form) return beginAgain(v, v.w.missing);
  const id = String(form.get("tx") ?? "");
  const tx = /^[\w-]{10,40}$/.test(id) ? await vaultOf(env).getSignIn(id) : null;
  const secret = readCookie(request, env, `${COOKIE}${id}`);
  if (!tx || !secret || (await sha256Hex(secret)) !== tx.browser) {
    return beginAgain(v, v.w.tooOld, ask(v.w.why, v.w.tooOldWhy));
  }
  const res = await signInStep(v, request, form, id, tx);
  // The last step clears the cookie; every other one renews it
  if (!res.headers.has("Set-Cookie")) res.headers.append("Set-Cookie", bindCookie(env, id, secret));
  return res;
}

/** What to say about a step that didn't work, and whether its fields are what was wrong. */
interface Problem {
  text: string;
  wrong: boolean;
  /** Helen itself didn't let this in, or didn't answer */
  shut?: boolean;
}

/** What was typed, shown again after an error, or kept: never a password, and only on the page that answers it. */
interface Typed {
  username?: string;
}

async function signInStep(v: View, request: Request, form: FormData, id: string, tx: SignInTransaction): Promise<Response> {
  const { env, w } = v;
  const vault = vaultOf(env);
  // Another tab or an earlier click used the link
  if (tx.linkNonce && !(await vault.peekLinkNonce(tx.linkNonce))) return linkUsedPage(v);
  const locked = await askPinNow(v, id, tx);
  if (locked) return locked;
  // Another step's form, sent again (the back button, a second click): show the step it's at
  const sent = form.has("pin") ? "pin" : form.has("password") ? "login" : null;
  if (sent !== tx.stage) return render(v, id, tx);

  if (tx.stage === "pin") {
    const check = await vault.checkPin(String(form.get("pin") ?? ""), await clientKey(request));
    const info = check.ok ? await vault.loginInfo() : null;
    // There's a login already (e.g. connecting a second app): done. A sign-in
    // link is for a new login, so it always goes on.
    if (check.ok && tx.kind !== "signin" && info && !info.refused) return finish(v, id, tx);
    const next: SignInTransaction = check.ok ? { ...tx, stage: "login", pinGiven: true } : tx;
    // Another request can have moved the sign-in on since this one loaded it: then the page shows where it is now
    if (await vault.updateSignIn(id, next, "pin")) {
      return check.ok ? render(v, id, next, undefined, { username: info?.username }) : render(v, id, next, { text: pinError(w, check), wrong: check.reason === "wrong" });
    }
    const current = await vault.getSignIn(id);
    return current ? render(v, id, current) : endedPage(v, tx);
  }

  const username = String(form.get("username") ?? "").trim();
  const password = String(form.get("password") ?? "");
  // Each form is good for one sign-in
  if (Number(form.get("try")) !== (tx.tries ?? 0)) return render(v, id, tx, failure(w, tx.failed), { username });
  if (!username || !password) return render(v, id, tx, { text: w.typeBoth, wrong: true }, { username });
  const answer = await visit(env, (v, relay) => v.signIn(id, tx.tries ?? 0, { username, password }, relay));
  if (answer.ok) return finish(v, id, tx, true);
  // Finished or deleted meanwhile
  const current = await vault.getSignIn(id);
  if (!current) return endedPage(v, tx);
  const lockedMeanwhile = await askPinNow(v, id, current);
  if (lockedMeanwhile) return lockedMeanwhile;
  const problem = answer.problem === "too-many-logins" ? { text: w.problems.tooMany(minutes(answer.retryAfterMs ?? 0)), wrong: false } : failure(w, current.failed);
  return render(v, id, current, problem, { username });
}

/** The PIN's page, when somebody has logged in since the link was opened: from then on the link needs it. */
async function askPinNow(v: View, id: string, tx: SignInTransaction): Promise<Response | null> {
  const vault = vaultOf(v.env);
  if (!tx.linkNonce || tx.pinGiven || tx.stage !== "login" || !(await vault.loginInfo())) return null;
  const next: SignInTransaction = { ...tx, stage: "pin" };
  if (await vault.updateSignIn(id, next, "login")) return render(v, id, next);
  const current = await vault.getSignIn(id);
  return current ? render(v, id, current) : endedPage(v, tx);
}

const failure = (w: Words, failed: SignInFailure | undefined): Problem | undefined => failed && { text: w.problems[failed], wrong: failed === "wrong", shut: failed === "stopped" || failed === "offline" };

/** `claimed`: saving the login already finished (deleted) this one. */
async function finish(v: View, id: string, tx: SignInTransaction, claimed = false): Promise<Response> {
  const { env, language, w } = v;
  const headers = { "Set-Cookie": setCookie(env, `${COOKIE}${id}`, "", 0) };
  // Two requests can reach the end together (a double click): the one that
  // removed the sign-in finishes it, so an app is connected once
  if (!claimed && !(await vaultOf(env).deleteSignIn(id))) {
    const res = endedPage(v, tx);
    res.headers.append("Set-Cookie", headers["Set-Cookie"]);
    return res;
  }
  if (tx.kind === "authorize") {
    const request = tx.authRequest!;
    const { redirectTo } = await env.OAUTH_PROVIDER!.completeAuthorization({ request, userId: "owner", metadata: {}, scope: request.scope, props: {} });
    const back = tx.client?.assistant ?? (tx.client?.ownComputer ? w.yourApp : tx.client?.host) ?? w.yourAssistant;
    return page({
      language,
      above: TICK,
      title: w.done,
      body: `<p>${escapeHtml(w.goingBack(back))}</p><div class="end"><a class="go" href="${escapeHtml(redirectTo)}">${escapeHtml(w.goTo(back))}</a></div>`,
      refresh: redirectTo,
      headers,
    });
  }
  // On the owner's own computer the assistant starts this server, so it's there already
  if (tx.kind === "setup" && !env.LOCAL) return page({ language, above: TICK, title: w.loggedIn, body: `<p>${w.nowAssistant}</p><div class="end"><a class="go" href="/">${w.next}</a></div>`, headers });
  return page({
    language,
    above: TICK,
    title: w.loggedIn,
    body: tx.linkNonce || tx.kind === "setup"
      ? `<p>${w.askAgain}</p><p class="say">${w.example}</p>`
      : `<div class="end"><a class="go" href="/settings">${w.backToSettings}</a></div>`,
    headers,
  });
}

function render(v: View, id: string, tx: SignInTransaction, problem?: Problem, typed: Typed = {}): Response {
  const { env, language, w } = v;
  /** Its own form: a password manager may press a button by itself, which must be the main one */
  const form = (fields: string) =>
    `<form method="post" action="${tx.kind === "authorize" ? "/authorize" : "/signin"}"><input type="hidden" name="tx" value="${escapeHtml(id)}">${fields}</form>`;
  const wrong = problem?.wrong;
  const show = (title: string, body: string) => page({ language, title, body, ...(problem && { error: problem.text, status: 400 }) });

  if (tx.stage === "pin") {
    const fields = `<div class="fields">${pinField(w, { digits: pinIsDigits(env), wrong })}</div>`;
    const forgot = problem ? forgotPin(v) : "";
    const c = tx.client;
    if (!c) return show(w.enterPin, `<p>${tx.kind === "setup" ? w.thenSetUp(!!env.LOCAL) : w.thenLogIn}</p>${form(`${fields}<div class="end"><button class="go">${w.next}</button>${forgot}</div>`)}`);
    // The name is the one we know the address by, never only what an app calls itself
    const known = c.assistant !== undefined || c.ownComputer;
    const itself = c.assistant ? "" : escapeHtml(w.callsItself(c.name.slice(0, 60)));
    return show(
      w.letUse(c.assistant ?? (c.ownComputer ? w.appHere : c.host)),
      `<p>${w.canChange}</p>${known ? `<p>${itself}${w.onlyIfAsked}</p>` : `<p class="warn">${w.unknownApp}${itself}${w.onlyIfSettingUp}</p>`}
${form(`${fields}<div class="end"><button class="go">${w.allow}</button>${forgot || `<a class="quiet" href="/no">${w.no}</a>`}</div>`)}`,
    );
  }

  // Only for a server at Cloudflare can its address be the reason
  const why = problem?.shut && !env.LOCAL ? ask(w.worksInBrowser, w.worksInBrowserWhy) : problem ? "" : ask(w.noPassword, w.noPasswordWhy);
  return show(
    w.logInTo,
    `${problem ? "" : `<p>${w.isKept}</p>`}
${form(`<input type="hidden" name="try" value="${tx.tries ?? 0}"><div class="fields">${field({ name: "username", label: w.username, autocomplete: "username", value: typed.username, wrong, attributes: `autocapitalize="none" spellcheck="false"` })}${field({ name: "password", label: w.password, type: "password", autocomplete: "current-password" })}</div>
<div class="end"><button class="go"${takesLong(w.loggingIn, w.stillLoggingIn)}>${w.logIn}</button>${ask(w.isItSafe, w.isItSafeWhy(!!env.LOCAL))}${why}</div>`)}`,
  );
}

/** Shown after a wrong PIN. */
export const forgotPin = ({ env, w }: View): string => ask(w.forgotPin, env.LOCAL ? w.forgotPinHere(escapeHtml(env.LOCAL.reset)) : w.forgotPinThere);

export function pinError(w: Words, check: Exclude<PinResult, { ok: true }>): string {
  switch (check.reason) {
    case "unset":
      return w.pinUnset;
    case "locked":
      return w.pinLocked(minutes(check.retryAfterMs));
    case "locked-for-all":
      return w.pinLockedForAll(Math.ceil(check.retryAfterMs / 3_600_000));
    case "wrong":
      return w.pinWrong;
  }
}

export function textPage({ language }: View, title: string, whatToDo: string, status: number, more: Partial<PageOptions> = {}): Response {
  return page({ language, title, body: `<p>${escapeHtml(whatToDo)}</p>`, status, ...more });
}

/** For a form or an address that's no good, so nobody knows what it was for. `more` is trusted HTML. */
export const beginAgain = ({ language, w }: View, title: string, more = ""): Response =>
  page({ language, title, status: 400, body: `<p>${w.startFromAssistant}</p><div class="end"><a class="go" href="/">${w.firstPage}</a>${more}</div>` });

/** The sign-in is gone. After a double click the browser shows this, not the first click's page: say how to go on. */
function endedPage(v: View, tx: SignInTransaction): Response {
  const { w } = v;
  if (tx.kind === "signin" && !tx.linkNonce) {
    return page({ language: v.language, title: w.finished, status: 409, body: `<p>${w.finishedSettings}</p><div class="end"><a class="go" href="/settings?show=login">${w.openSettings}</a></div>` });
  }
  if (tx.kind === "setup" && !v.env.LOCAL) return page({ language: v.language, title: w.finished, status: 409, body: `<p>${w.nowAssistant}</p><div class="end"><a class="go" href="/">${w.next}</a></div>` });
  return textPage(v, w.finished, tx.kind === "authorize" ? w.finishedApp : w.finishedChat, 409);
}

const linkUsedPage = (v: View): Response => textPage(v, v.w.linkUsed, v.w.linkUsedWhy, 410);

/**
 * Who's asking, for rate limits: the IP (an IPv6 address's /64, which is what
 * one connection gets), hashed.
 */
export async function clientKey(request: Request): Promise<string> {
  return (await sha256Hex(ipNetwork(request.headers.get("CF-Connecting-IP") ?? ""))).slice(0, 32);
}

async function sha256Hex(s: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  return [...d].map((b) => b.toString(16).padStart(2, "0")).join("");
}
