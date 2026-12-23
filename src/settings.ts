/**
 * `/settings`: the owner's pages, behind the PIN: a short list (the login for
 * Helen and, on Cloudflare, the connected assistants), where each line
 * opens one question at `?show=…`. After the PIN, a signed cookie keeps them
 * open for 15 minutes; it's SameSite=Strict and every change is a same-origin
 * POST, so another site can't press the buttons.
 */
import { assistantAt } from "./assistants.ts";
import { readCookie, setCookie } from "./cookies.ts";
import { Sealer } from "./crypto.ts";
import { encryptionKey, pinIsDigits, vaultOf, type Env, type WorkerEnv } from "./env.ts";
import { TICK, ask, escapeHtml, page, pick, pinField, type PageOptions } from "./html.ts";
import { clientKey, forgotPin, pinError, signInAgain, viewFor } from "./signin.ts";
import { updatesLink } from "./updates.ts";
import { pinFingerprint, type PinResult } from "./vault.ts";
import type { PageLanguage } from "./words.ts";

const COOKIE = "helen-settings";
const OPEN_MS = 15 * 60_000;

type View = ReturnType<typeof viewFor>;

export async function handleSettings(request: Request, env: Env, version: string): Promise<Response> {
  const v = viewFor(request, env);
  const sealer = new Sealer(() => encryptionKey(env));
  const vault = vaultOf(env);
  // The PIN in env is the current one as soon as it changes; the vault learns it only at its next PIN check
  const pinMark = env.OWNER_PIN ? await pinFingerprint(sealer, env.OWNER_PIN) : null;
  const open = pinMark !== null && (await isOpen(request, env, sealer, await vault.settingsEpoch(), pinMark));
  if (request.method !== "POST") return open ? show(request, v, version) : pinPage(v);

  if (!sameOrigin(request)) return startOver(v, 403);
  const form = await request.formData().catch(() => null);
  if (!form) return startOver(v, 400);
  const action = String(form.get("action") ?? "");

  if (action === "pin") {
    const check = await vault.checkPin(String(form.get("pin") ?? ""), await clientKey(request));
    if (!check.ok) return pinPage(v, pinError(v.w, check), check.reason);
    const res = await home(v, version);
    const token = await sealer.sign(JSON.stringify({ t: "settings", e: await vault.settingsEpoch(), p: pinMark, exp: Date.now() + OPEN_MS }));
    res.headers.append("Set-Cookie", setCookie(env, COOKIE, token, OPEN_MS / 1000));
    return res;
  }
  if (!open) return pinPage(v, v.w.settingsTimedOut);

  switch (action) {
    case "lock": {
      // Closes every open Settings page, not just this browser's
      await vault.bumpSettingsEpoch();
      const res = settingsPage(v, { title: v.w.settingsClosed, body: `<p>${v.w.closePage}</p>` });
      res.headers.append("Set-Cookie", setCookie(env, COOKIE, "", 0));
      return res;
    }
    case "login":
      return signInAgain(request, env);
    case "forget": {
      await vault.forgetLogin();
      return settingsPage(v, { above: TICK, title: v.w.deleted, body: `<p>${v.w.deletedWhy}</p>${backToSettings(v)}` });
    }
    case "disconnect":
      return env.LOCAL ? home(v, version) : disconnectPage(v, env as WorkerEnv, String(form.get("grant") ?? ""));
    default:
      return home(v, version);
  }
}

async function disconnectPage(v: View, env: WorkerEnv, grant: string): Promise<Response> {
  const app = (await connectedApps(v, env)).find((a) => a.grant === grant);
  if (!app) return assistants(v, env);
  await disconnect(env, grant);
  return settingsPage(v, {
    above: TICK,
    title: v.w.disconnected(app.name),
    body: `<div class="end"><a class="go" href="/settings">${v.w.backToSettings}</a>${ask(v.w.didntKnow, v.w.didntKnowWhy)}</div>`,
  });
}

/**
 * Browsers send Origin on a POST; a different or "null" one is another site's
 * form. Without Origin, only a browser's own word that it's same-origin.
 */
export function sameOrigin(request: Request): boolean {
  const from = request.headers.get("Origin");
  if (from !== null) return from === new URL(request.url).origin;
  return request.headers.get("Sec-Fetch-Site") === "same-origin";
}

/**
 * Refused by /mcp and /token first, so it's disconnected from then on. A token
 * refresh racing the revoke can still write the grant back in the OAuth
 * library; it stays refused, the list leaves it out and revokes it again.
 */
async function disconnect(env: WorkerEnv, grant: string): Promise<void> {
  await vaultOf(env).markGrantRevoked(grant);
  await env.OAUTH_PROVIDER.revokeGrant(grant, "owner");
}

async function isOpen(request: Request, env: Env, sealer: Sealer, epoch: number, pinMark: string): Promise<boolean> {
  const payload = await sealer.verify(readCookie(request, env, COOKIE) ?? "");
  if (!payload) return false;
  try {
    const claim = JSON.parse(payload) as { t?: unknown; e?: unknown; p?: unknown; exp?: unknown };
    return claim.t === "settings" && claim.e === epoch && claim.p === pinMark && typeof claim.exp === "number" && claim.exp > Date.now();
  } catch {
    return false;
  }
}

/** The Origin check needs the referrer policy: with the default, browsers post "null". */
const settingsPage = (v: View, o: Omit<PageOptions, "language">) => page({ referrerPolicy: "same-origin", language: v.language, ...o });

const button = (action: string, label: string, cls: "go" | "quiet", hidden = "") =>
  `<form method="post" action="/settings"><input type="hidden" name="action" value="${action}">${hidden}<button class="${cls}">${escapeHtml(label)}</button></form>`;

const backToSettings = ({ w }: View) => `<div class="end"><a class="go" href="/settings">${w.backToSettings}</a></div>`;

/** `refused`: why the PIN wasn't taken. Then the way to a new one is there, also while every PIN is refused. */
function pinPage(v: View, error?: string, refused?: Exclude<PinResult, { ok: true }>["reason"]): Response {
  const { w } = v;
  return settingsPage(v, {
    title: w.enterPin,
    ...(error && { error, status: 400 }),
    body: `<p>${w.thenSettings}</p>
<form method="post" action="/settings"><input type="hidden" name="action" value="pin"><div class="fields">${pinField(w, { digits: pinIsDigits(v.env), wrong: refused === "wrong" })}</div>
<div class="end"><button class="go">${w.next}</button>${refused ? forgotPin(v) : ""}</div></form>`,
  });
}

async function show(request: Request, v: View, version: string): Promise<Response> {
  const { w } = v;
  const { searchParams } = new URL(request.url);
  switch (searchParams.get("show")) {
    case "login":
      return login(v);
    case "delete":
      return settingsPage(v, {
        title: w.deleteLogin,
        body: `<p>${w.deleteLoginWhy}</p><div class="end">${button("forget", w.delete, "go")}<a class="quiet" href="/settings?show=login">${w.keep}</a></div>`,
      });
    case "assistants":
      return v.env.LOCAL ? home(v, version) : assistants(v, v.env as WorkerEnv, searchParams.get("id") ?? undefined);
    default:
      return home(v, version);
  }
}

async function home(v: View, version: string): Promise<Response> {
  const { env, w } = v;
  const [info, apps, updates] = await Promise.all([vaultOf(env).loginInfo(), env.LOCAL ? null : connectedApps(v, env as WorkerEnv), updatesLink(env, "")]);
  const names = [...new Set((apps ?? []).map((a) => a.name))].join(", ");
  const state = !info ? w.notLoggedIn : info.refused ? w.loginRefused : info.username;
  return settingsPage(v, {
    title: w.settings,
    body: `<div class="fields">${pick(w.helenLogin, state, { href: "/settings?show=login" })}${apps ? pick(w.assistants, names || w.noneYet, { href: "/settings?show=assistants" }) : ""}${updates ? pick(w.updates, w.updatesOff, { href: updates }) : ""}</div>
<div class="end">${button("lock", w.closeSettings, "quiet")}${ask(w.whoMade, `${w.disclaimer} ${escapeHtml(w.version(version))}`)}</div>`,
  });
}

async function login(v: View): Promise<Response> {
  const { w } = v;
  const info = await vaultOf(v.env).loginInfo();
  const back = `<a class="quiet" href="/settings">${w.back}</a>`;
  if (!info) return settingsPage(v, { title: w.noLogin, body: `<div class="end">${button("login", w.logIn, "go")}${back}</div>` });
  return settingsPage(v, {
    title: w.yourLogin,
    body: `<p>${escapeHtml(info.username)}</p>
<div class="fields"><form method="post" action="/settings">${pick(w.logInAgain, info.refused ? w.loginRefused : w.logInAgainWhy, { name: "action", value: "login" })}</form>${pick(w.deleteIt, undefined, { href: "/settings?show=delete" })}</div>
<div class="end">${back}</div>`,
  });
}

async function assistants(v: View, env: WorkerEnv, id?: string): Promise<Response> {
  const { language, w } = v;
  const apps = await connectedApps(v, env);
  const app = apps.find((a) => a.grant === id);
  if (app) {
    return settingsPage(v, {
      title: w.disconnectWho(app.name),
      body: `<p>${w.disconnectWhy}</p>${app.known ? "" : `<p>${escapeHtml(w.goesBackTo(app.host))}</p>`}
<div class="end">${button("disconnect", w.disconnect, "go", `<input type="hidden" name="grant" value="${escapeHtml(app.grant)}">`)}<a class="quiet" href="/settings?show=assistants">${w.keep}</a></div>`,
    });
  }
  const lines = apps.map((a) => pick(a.name, w.since(day(a.createdAt, language)), { href: `/settings?show=assistants&id=${encodeURIComponent(a.grant)}` }));
  return settingsPage(v, {
    title: apps.length ? w.whoCanUse : w.noAssistants,
    body: `${lines.length ? `<div class="fields">${lines.join("")}</div>` : ""}
<div class="end">${apps.length ? "" : `<a class="go" href="/">${w.connectOne}</a>`}<a class="quiet" href="/settings">${w.back}</a></div>`,
  });
}

interface App {
  grant: string;
  name: string;
  host: string;
  /** The name is one we know its address by, not what it calls itself */
  known: boolean;
  createdAt: number;
}

async function connectedApps({ w }: View, env: WorkerEnv): Promise<App[]> {
  const grants: Awaited<ReturnType<WorkerEnv["OAUTH_PROVIDER"]["listUserGrants"]>>["items"] = [];
  let cursor: string | undefined;
  do {
    const list = await env.OAUTH_PROVIDER.listUserGrants("owner", { limit: 100, ...(cursor && { cursor }) });
    grants.push(...list.items);
    cursor = list.cursor;
  } while (cursor && grants.length < 500);
  const vault = vaultOf(env);
  const revoked = await Promise.all(grants.map((g) => vault.grantRevoked(g.id)));
  await Promise.all(grants.filter((_, i) => revoked[i]).map((g) => env.OAUTH_PROVIDER.revokeGrant(g.id, "owner").catch(() => undefined)));
  const apps = await Promise.all(
    grants
      .filter((_, i) => !revoked[i])
      .map(async (g): Promise<App> => {
        // A client metadata document's id is its URL: that host is verified, the name in it isn't
        const cimd = g.clientId.startsWith("https://");
        const client = cimd ? null : await env.OAUTH_PROVIDER.lookupClient(g.clientId).catch(() => null);
        const redirect = g.redirectUri ?? client?.redirectUris[0];
        const assistant = redirect ? assistantAt(redirect) : undefined;
        return {
          grant: g.id,
          name: assistant ?? ((cimd ? hostIn(g.clientId) : client?.clientName) || w.noName).slice(0, 60),
          host: (redirect && hostIn(redirect)) ?? w.unknownAddress,
          known: assistant !== undefined,
          createdAt: g.createdAt,
        };
      }),
  );
  return apps.sort((a, b) => b.createdAt - a.createdAt);
}

const hostIn = (url: string): string | undefined => URL.parse(url)?.host;

/** "3 December 2026", from milliseconds or seconds since 1970. */
const day = (t: number, language: PageLanguage): string =>
  new Intl.DateTimeFormat(language === "en" ? "en-GB" : language, { dateStyle: "long", timeZone: "Europe/Helsinki" }).format(t < 1e12 ? t * 1000 : t);

const startOver = (v: View, status: number): Response =>
  settingsPage(v, { title: v.w.startAgain, status, body: `<p>${v.w.nothingChanged}</p><div class="end"><a class="go" href="/settings">${v.w.openSettings}</a></div>` });
