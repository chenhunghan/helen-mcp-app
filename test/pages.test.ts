import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { declined, handleAuthorize } from "../src/authorize.ts";
import { Sealer } from "../src/crypto.ts";
import type { Env, WorkerEnv } from "../src/env.ts";
import { landing } from "../src/landing.ts";
import { app } from "../src/local/app.ts";
import { createSignInLink } from "../src/signin-link.ts";
import { site } from "../src/site.ts";
import { handleUpdates } from "../src/updates.ts";
import { wordsIn, pageLanguage } from "../src/words.ts";
import { PERSON } from "./emulator/helen.ts";
import { Visitor, seePage, type PageRules } from "./support/pages.ts";
import { ORIGIN, PIN, TestServer } from "./support/server.ts";

const CLAUDE = "https://claude.ai/api/mcp/auth_callback";

/** The OAuth library, as the pages use it. */
class FakeOAuth {
  redirectUri = CLAUDE;
  name = "Claude";
  completed = 0;
  grants: { id: string; clientId: string; redirectUri: string; createdAt: number }[] = [];
  parseAuthRequest = async () => ({ redirectUri: this.redirectUri, clientId: "c1", scope: [], state: "s" });
  describeConsent = async () => {
    const { host, hostname } = new URL(this.redirectUri);
    return { clientName: this.name, redirectHost: host, redirectIsLoopback: hostname === "localhost" };
  };
  completeAuthorization = async () => {
    this.grants.push({ id: `g${++this.completed}`, clientId: "c1", redirectUri: this.redirectUri, createdAt: 1_766_000_000 });
    return { redirectTo: `${this.redirectUri}?code=x&state=s` };
  };
  listUserGrants = async () => ({ items: this.grants });
  lookupClient = async () => ({ clientName: this.name, redirectUris: [this.redirectUri] });
  revokeGrant = async (id: string) => void (this.grants = this.grants.filter((g) => g.id !== id));
}

function setUp(language: string, o: ConstructorParameters<typeof TestServer>[0] = {}) {
  const t = new TestServer({ local: false, ...o });
  // The links' and cookies' times are the real clock's
  t.helen.clock = Date.now();
  const oauth = new FakeOAuth();
  const env = Object.assign(t.env, { OAUTH_PROVIDER: oauth }) as unknown as WorkerEnv;
  const handle = async (request: Request): Promise<Response> => {
    const { pathname } = new URL(request.url);
    if (pathname === "/authorize") return handleAuthorize(request, env);
    if (pathname === "/no") return declined(request, env);
    if (pathname === "/") return landing(request, env, "1.2.3");
    if (pathname.startsWith("/updates/")) return handleUpdates(request, env, readFileSync("docs/update-helen-mcp-app.yml", "utf8"));
    return site(request, env);
  };
  const w = wordsIn(pageLanguage(new Request(ORIGIN, { headers: { "Accept-Language": language } })));
  return { t, oauth, env, w, browser: (look?: (res: Response) => Promise<unknown>) => new Visitor(handle, ORIGIN, language, look) };
}

const linkFor = async (env: Env) => (await createSignInLink(env.VAULT.get(env.VAULT.idFromName("owner")), new Sealer("ab".repeat(32)), ORIGIN))!.slice(ORIGIN.length);

describe.each(["en-GB,en;q=0.9", "fi-FI,fi;q=0.9,en;q=0.5"])("every page, for a browser that asks for %s", (language) => {
  const lang = language.slice(0, 2) as "en" | "fi";
  /** A visitor whose every page is checked and saved under its flow and step. */
  const watched = (s: ReturnType<typeof setUp>, flow: string) => {
    let step = "";
    let rules: PageRules = {};
    const v = s.browser(async (res) => {
      const html = await seePage(res, `${lang} ${flow}`, step, rules);
      expect(html).toContain(`<html lang="${lang}">`);
    });
    return Object.assign(v, {
      /** The next page: its name for the review, and the heading it must have */
      see: async (name: string, heading: string, go: () => Promise<unknown>, r: PageRules = {}) => {
        step = name;
        rules = r;
        await go();
        expect(v.heading, `${flow}: ${name}`).toBe(heading);
      },
    });
  };

  it("leads from the plain address to a connected assistant, by its own links and buttons", async () => {
    const s = setUp(language);
    const { w, t } = s;
    const v = watched(s, "First visit");
    await v.see("1 PIN", w.enterPin, () => v.open("/"));
    await v.see("1 wrong PIN", w.enterPin, () => v.send({ pin: "0000" }));
    // The account isn't shown to anyone who only knows the address
    expect(await t.vault.loginInfo()).toBeNull();
    await v.see("2 Helen", w.logInTo, () => v.send({ pin: PIN }));
    await v.see("2 wrong password", w.logInTo, () => v.send({ username: PERSON.username, password: "wrong" }));
    // Left half done, the plain address begins again
    await v.see("1 PIN again", w.enterPin, () => v.open("/"));
    await v.see("2 Helen again", w.logInTo, () => v.send({ pin: PIN }));
    await v.see("3 logged in", w.loggedIn, () => v.send({ ...PERSON }));
    expect(v.says(w.nowAssistant)).toBe(true);
    await v.see("4 which", w.whichAssistant, () => v.follow(w.next));
    await v.see("5 copy (Claude)", w.copyAddress, () => v.follow("Claude"));
    const address = /data-copy="([^"]+)"/.exec(v.html)![1]!;
    await v.see("6 add (Claude)", w.addIn("Claude"), () => v.follow(w.copy), { words: 50 });
    expect(v.linkTo(w.open("Claude"))).toBe("https://claude.ai/customize/connectors");
    // Claude takes the address from here, and finds the way to this page by itself
    expect(address).toBe(`${ORIGIN}/mcp`);
    await v.see("7 Claude asks", w.letUse("Claude"), () => v.open("/authorize?x"));
    await v.see("8 done", w.done, () => v.send({ pin: PIN }));
    expect(v.linkTo(w.goTo("Claude"))).toBe(`${CLAUDE}?code=x&state=s`);
    expect(s.oauth.completed).toBe(1);
    expect(t.helen.passwords).toBe(2);
    // From then on the plain address is for one more assistant
    await v.see("another day", w.whichAssistant, () => v.open("/"));
    // And when Helen has refused the password, it asks for the new one
    t.helen.endSessions();
    t.helen.password = "changed";
    expect(await t.vault.ask({ ask: "contract" })).toMatchObject({ problem: "wrong" });
    await v.see("password changed", w.enterPin, () => v.open("/"));
    await v.see("password changed: Helen", w.logInTo, () => v.send({ pin: PIN }));
    await v.see("password changed: done", w.loggedIn, () => v.send({ username: PERSON.username, password: "changed" }));
  });

  it("adds the server to every assistant", async () => {
    const s = setUp(language);
    const { w } = s;
    await s.t.signIn();
    const v = watched(s, "Assistants");
    await v.see("1 which", w.whichAssistant, () => v.open("/"));
    expect(v.html).toContain("1.2.3");
    expect(v.html).not.toContain(PERSON.username);
    for (const [key, name] of [["claude", "Claude"], ["chatgpt", "ChatGPT"]] as const) {
      await v.see(`2 copy (${name})`, w.copyAddress, () => v.open(`/?for=${key}`));
      expect(v.html).toContain(`data-copy="${ORIGIN}/mcp"`);
      await v.see(`3 add (${name})`, w.addIn(name), () => v.open(`/?for=${key}&then=add`), { words: 50 });
    }
    await v.see("2 copy (Muse)", w.copyMessage, () => v.open("/?for=muse"));
    await v.see("3 paste (Muse)", w.pasteIn("Muse"), () => v.open("/?for=muse&then=add"));
    await v.see("2 copy (another)", w.copyAddress, () => v.open("/?for=other"));
    await v.see("3 paste (another)", w.pasteIn(undefined), () => v.open("/?for=other&then=add"));
    await v.see("odd address", w.whichAssistant, () => v.open("/?for=constructor"));
  });

  it("says what's missing before anyone can connect", async () => {
    for (const [name, change, title] of [
      ["no PIN", { OWNER_PIN: undefined }, "pinFirst"],
      ["short PIN", { OWNER_PIN: "12" }, "pinTooShort"],
      ["bad key", { TOKEN_ENCRYPTION_KEY: "short" }, "badKey"],
    ] as const) {
      const s = setUp(language);
      Object.assign(s.env, change);
      const v = watched(s, "Not ready");
      await v.see(name, s.w[title], () => v.open("/"), { technical: true, words: 60 });
    }
  });

  it("connects an assistant that comes first, and logs in to Helen on the way", async () => {
    const s = setUp(language);
    const { w, t } = s;
    const v = watched(s, "Connect");
    const ask = w.letUse("Claude");
    await v.see("1 PIN", ask, () => v.open("/authorize?x"));
    await v.see("1 wrong PIN", ask, () => v.send({ pin: "0000" }));
    expect(v.says(w.pinWrong)).toBe(true);
    await v.see("2 Helen", w.logInTo, () => v.send({ pin: PIN }));
    await v.see("2 only the username", w.logInTo, () => v.send({ username: PERSON.username, password: " ".trim() }));
    expect(v.says(w.typeBoth)).toBe(true);
    await v.see("2 wrong", w.logInTo, () => v.send({ username: PERSON.username, password: "not-this-one" }));
    expect(v.says(w.problems.wrong)).toBe(true);
    // The username stays in its field, the password never comes back
    expect(v.html).toContain(`value="${PERSON.username}"`);
    expect(v.html).not.toContain("not-this-one");
    t.helen.hangs = () => true;
    await v.see("2 no answer", w.logInTo, () => v.send({ ...PERSON }));
    expect(v.says(w.problems.offline)).toBe(true);
    expect(v.says(w.worksInBrowser)).toBe(true);
    t.helen.hangs = () => false;
    await v.see("3 done", w.done, () => v.send({ ...PERSON }));
    expect(v.html).toContain(`content="0;url=${CLAUDE}?code=x&amp;state=s"`);
    expect(s.oauth.completed).toBe(1);
    expect(await t.vault.loginInfo()).toEqual({ username: PERSON.username, savedAt: expect.any(Number) });

    // A second assistant needs only the PIN
    s.oauth.redirectUri = "http://localhost:3118/callback";
    s.oauth.name = "Some <b>app</b>";
    await v.see("1 PIN (app on this computer)", w.letUse(w.appHere), () => v.open("/authorize?x"));
    await v.see("3 done (second one)", w.done, () => v.send({ pin: PIN }));
    s.oauth.redirectUri = "https://unknown.example/callback";
    await v.see("1 PIN (unknown app)", w.letUse("unknown.example"), () => v.open("/authorize?x"), { words: 50 });
    expect(v.html).toContain("Some &lt;b&gt;app&lt;/b&gt;");
    await v.see("no", w.notConnected, () => v.follow(w.no));
  });

  it.each([true, false])("explains what Helen does (own computer: %s)", async (local) => {
    const flow = local ? "Trouble at home" : "Trouble";
    const start = async (name: string) => {
      const s = setUp(language, { local });
      const v = watched(s, flow);
      await v.open("/");
      await v.see(`Helen (${name})`, s.w.logInTo, () => v.send({ pin: PIN }));
      return { s, v, w: s.w, log: (step: string, password = PERSON.password) => v.see(step, s.w.logInTo, () => v.send({ username: PERSON.username, password })) };
    };
    const one = await start("limits");
    for (let i = 0; i < 4; i++) await one.log("wrong", "0000");
    await one.log("too many sign-ins");
    expect(one.v.says(one.w.problems.tooMany(60))).toBe(true);
    expect(one.s.t.helen.passwords).toBe(4);

    for (const [name, problem, trouble] of [
      ["one more step", "step", { afterPassword: { status: 200, type: "text/html", body: "<h1>Vahvista puhelimella</h1><form><input name=koodi></form>" } }],
      ["not the page we know", "unexpected", { instead: () => ({ status: 200, type: "text/html", body: "<h1>Huoltokatko</h1>" }) }],
      ["refused", "stopped", { instead: () => ({ status: 403, type: "text/html", body: "<h1>Forbidden</h1>" }) }],
    ] as const) {
      const { s, v, w, log } = await start(name);
      Object.assign(s.t.helen, trouble);
      await log(name);
      expect(v.says(w.problems[problem]), v.html).toBe(true);
      // Only where the address can be the reason
      expect(v.says(w.worksInBrowser)).toBe(!local && problem === "stopped");
      expect(await s.t.vault.loginInfo()).toBeNull();
    }
    const { v, w } = one;
    await v.open("/settings");
    for (let i = 0; i < 5; i++) await v.send({ pin: "0000" });
    await v.see("PIN locked", w.enterPin, () => v.send({ pin: PIN }));
    expect(v.says(w.pinLocked(15))).toBe(true);
    expect(v.says(w.forgotPin)).toBe(true);
  });

  it("logs in from a one-time link", async () => {
    const s = setUp(language);
    const { w, t, env } = s;
    const v = watched(s, "Link");
    const link = await linkFor(env);
    await v.see("1 Helen", w.logInTo, () => v.open(link));
    const other = watched(s, "Link");
    await other.open(link);
    await v.see("2 done", w.loggedIn, () => v.send({ ...PERSON }));
    expect(v.says(w.example)).toBe(true);
    await other.see("used in another tab", w.linkUsed, () => other.send({ ...PERSON }));
    await v.see("opened again", w.linkUsed, () => v.open(link));
    // Once there's a login, a link asks for the PIN: it can't replace the account by itself
    const again = await linkFor(env);
    await v.see("1 PIN", w.enterPin, () => v.open(again));
    await v.see("1 wrong PIN", w.enterPin, () => v.send({ pin: "1111" }));
    await v.see("2 Helen, again", w.logInTo, () => v.send({ pin: PIN }));
    // Another browser with the same form
    const stolen = watched(s, "Link");
    stolen.html = v.html;
    await stolen.see("too old", w.tooOld, () => stolen.send({ ...PERSON }));
    // It says how to go on: from the plain address
    await stolen.see("first page", w.whichAssistant, () => stolen.follow(w.firstPage));
    await t.vault.forgetLogin();
    await v.see("deleted meanwhile", w.tooOld, () => v.send({ ...PERSON }));
    expect(await t.vault.loginInfo()).toBeNull();
  });

  it("has settings", async () => {
    const s = setUp(language);
    const { w, t, oauth } = s;
    const v = watched(s, "Settings");
    await v.see("1 PIN", w.enterPin, () => v.open("/settings"));
    await v.see("1 wrong PIN", w.enterPin, () => v.send({ pin: "1111" }));
    await v.see("2 list (nothing yet)", w.settings, () => v.send({ pin: PIN }));
    await v.see("login (none)", w.noLogin, () => v.follow(w.helenLogin));
    await v.see("login: Helen", w.logInTo, () => v.send({ action: "login" }));
    await v.see("login: done", w.loggedIn, () => v.send({ ...PERSON }));
    await v.follow(w.backToSettings);
    await v.see("no assistant", w.noAssistants, () => v.follow(w.assistants));
    await oauth.completeAuthorization();
    oauth.redirectUri = "https://unknown.example/callback";
    oauth.name = "Homemade";
    await oauth.completeAuthorization();
    await v.see("2 list", w.settings, () => v.follow(w.back));
    expect(v.says(PERSON.username)).toBe(true);
    expect(v.html).toMatch(/Claude, Homemade|Homemade, Claude/);
    await v.see("assistants", w.whoCanUse, () => v.follow(w.assistants));
    await v.see("disconnect (known)", w.disconnectWho("Claude"), () => v.follow("Claude"));
    await v.follow(w.keep);
    await v.see("disconnect", w.disconnectWho("Homemade"), () => v.follow("Homemade"));
    await v.see("disconnected", w.disconnected("Homemade"), () => v.send({ action: "disconnect", grant: "g2" }));
    expect(await t.vault.grantRevoked("g2")).toBe(true);
    await v.follow(w.backToSettings);
    await v.see("login", w.yourLogin, () => v.follow(w.helenLogin));
    await v.see("new password", w.logInTo, () => v.send({ action: "login" }));
    expect(v.html).toContain(`value="${PERSON.username}"`);
    await v.open("/settings?show=login");
    await v.see("delete?", w.deleteLogin, () => v.follow(w.deleteIt));
    await v.see("deleted", w.deleted, () => v.send({ action: "forget" }));
    expect(await t.vault.loginInfo()).toBeNull();
    // Helen didn't take the kept password
    await t.signIn();
    t.helen.endSessions();
    t.helen.password = "changed";
    await t.vault.ask({ ask: "contract" });
    await v.see("2 list (refused)", w.settings, () => v.follow(w.backToSettings));
    expect(v.says(w.loginRefused)).toBe(true);
    await v.see("login (refused)", w.yourLogin, () => v.follow(w.helenLogin));
    await v.open("/settings");
    await v.see("closed", w.settingsClosed, () => v.send({ action: "lock" }));
    await v.see("sent from another site", w.startAgain, () => v.open("/settings", { method: "POST", body: "action=forget", headers: { Origin: "https://evil.example" } }));
    await v.see("timed out", w.enterPin, () => v.open("/settings", { method: "POST", body: new URLSearchParams({ action: "forget" }), headers: { Origin: ORIGIN } }));
    expect(v.says(w.settingsTimedOut)).toBe(true);
  });

  it("offers automatic updates while they're off", async () => {
    const s = setUp(language);
    const { w, env } = s;
    const v = watched(s, "Updates");
    const settings = async () => {
      await v.open("/settings");
      if (v.heading === w.enterPin) await v.send({ pin: PIN });
    };
    await v.see("settings (on)", w.settings, settings);
    expect(v.says(w.updates)).toBe(false);
    // The build couldn't tell which repository it's in, so there's no link to GitHub to give
    env.UPDATES_OFF = "unknown";
    await v.see("settings (off)", w.settings, settings);
    const link = /href="(\/updates\/[^"]+)"/.exec(v.html)![1]!;
    await v.see("by hand", w.turnOnUpdates, () => v.open(link), { technical: true, words: 60 });
    expect(v.html).toContain("docs/update-helen-mcp-app.yml");
    expect(v.html).toContain(".github/workflows/update-helen-mcp-app.yml");
  });

  it("chooses the PIN on the owner's own computer", async () => {
    const t = new TestServer({ local: true });
    t.helen.clock = Date.now();
    delete t.env.OWNER_PIN;
    const w = wordsIn(lang);
    const saved: string[] = [];
    const pages = app.pages({ env: t.env, origin: ORIGIN }, async (pin) => {
      if (t.env.OWNER_PIN) return false;
      saved.push((t.env.OWNER_PIN = pin));
      t.restart();
      return true;
    });
    const v = watched({ browser: (look: (res: Response) => Promise<unknown>) => new Visitor(pages, ORIGIN, language, look) } as never, "Own computer");
    await v.see("not set up", w.notSetUp, () => v.open("/settings"));
    const link = await linkFor(t.env);
    await v.see("1 choose a PIN", w.choosePin, () => v.open(link));
    await v.see("1 too short", w.choosePin, () => v.send({ "new-pin": "123", again: "123" }));
    await v.see("1 not the same", w.choosePin, () => v.send({ "new-pin": "1234", again: "1243" }));
    const before = v.html;
    await v.see("2 Helen", w.logInTo, () => v.send({ "new-pin": PIN, again: PIN }));
    const form = v.html;
    v.html = before;
    await v.see("a PIN already", w.havePin, () => v.open(link, { method: "POST", body: new URLSearchParams({ "new-pin": "9999", again: "9999" }), headers: { Origin: ORIGIN } }));
    expect(saved).toEqual([PIN]);
    // The plain address leads to the login here too, and to the settings when there's one
    const w2 = watched({ browser: (look: (res: Response) => Promise<unknown>) => new Visitor(pages, ORIGIN, language, look) } as never, "Own computer");
    await w2.see("plain address: PIN", w.enterPin, () => w2.open("/"));
    await w2.see("plain address: Helen", w.logInTo, () => w2.send({ pin: PIN }));
    await w2.see("plain address: done", w.loggedIn, () => w2.send({ ...PERSON }));
    expect(w2.says(w.example)).toBe(true);
    const at = await pages(new Request(`${ORIGIN}/`));
    expect([at.status, at.headers.get("Location")]).toEqual([302, "/settings"]);
    expect(form).toContain("name=\"password\"");
  });
});

describe("the sign-in pages", () => {
  const start = async (s: ReturnType<typeof setUp>) => {
    const v = s.browser();
    await v.open("/authorize?x");
    return v.send({ pin: PIN });
  };

  it("make one sign-in of a double click, and show both what came of it", async () => {
    const s = setUp("en");
    const v = await start(s);
    const page = v.html;
    const click = async (password: string) => {
      v.html = page;
      return v.send({ username: PERSON.username, password }).then((x) => x.html);
    };
    const both = await Promise.all([click("0000"), click("0000")]);
    expect(s.t.helen.passwords).toBe(1);
    for (const html of both) expect(html).toContain("accept that");
    // The old form, sent again with the back button
    expect(await click("0000")).toContain("accept that");
    expect(s.t.helen.passwords).toBe(1);
  });

  it("connect an assistant once, however often the last form is sent", async () => {
    const s = setUp("en");
    const v = await start(s);
    const page = v.html;
    const answers = await Promise.all([0, 1, 2].map(async () => {
      v.html = page;
      return (await v.send({ ...PERSON })).heading;
    }));
    expect(answers.filter((h) => h === "Done")).not.toHaveLength(0);
    expect(s.oauth.completed).toBe(1);
    // Nor a second one, which needs only the PIN
    await v.open("/authorize?x");
    const second = v.html;
    await Promise.all([0, 1, 2].map(() => {
      v.html = second;
      return v.send({ pin: PIN });
    }));
    expect(s.oauth.completed).toBe(2);
  });

  it("ask for the PIN once somebody has logged in, also from a link that was opened before", async () => {
    const s = setUp("en");
    const { w, t, env } = s;
    const [one, late, other] = [await s.browser().open(await linkFor(env)), await s.browser().open(await linkFor(env)), await s.browser().open(await linkFor(env))];
    // Two at the same time: the second was let in by Helen too, and comes too late
    await Promise.all([one.send({ ...PERSON }), other.send({ ...PERSON })]);
    expect([one.heading, other.heading].sort()).toEqual([w.loggedIn, w.enterPin].sort());
    const mine = (await t.vault.loginInfo())!.savedAt;
    const passwords = t.helen.passwords;
    await late.send({ username: "toinen@example.com", password: "Toinen" });
    expect(late.heading).toBe(w.enterPin);
    // That password went nowhere, and the owner's login is still there
    expect(t.helen.passwords).toBe(passwords);
    expect((await t.vault.loginInfo())!.savedAt).toBe(mine);
    // With the PIN it goes on
    await late.send({ pin: PIN });
    expect(late.heading).toBe(w.logInTo);
    await late.send({ ...PERSON });
    expect(late.heading).toBe(w.loggedIn);
    expect((await t.vault.loginInfo())!.savedAt).toBeGreaterThan(mine);
  });

  it("keep other sites and other browsers out of Settings", async () => {
    const s = setUp("en");
    const v = s.browser();
    await v.open("/settings");
    await v.send({ pin: PIN });
    const post = (headers: Record<string, string>) => v.open("/settings", { method: "POST", body: new URLSearchParams({ action: "lock" }), headers });
    await post({ Origin: "https://evil.example" });
    expect(v.status).toBe(403);
    await post({ Origin: "null" });
    expect(v.status).toBe(403);
    await post({});
    expect(v.status).toBe(403);
    expect(await s.t.vault.settingsEpoch()).toBe(0);
    // Closed for every browser at once
    const other = s.browser();
    await other.open("/settings");
    await other.send({ pin: PIN });
    await post({ Origin: ORIGIN });
    await other.open("/settings");
    expect(other.heading).toBe(s.w.enterPin);
  });

  it("set the headers that keep the pages to themselves", async () => {
    const s = setUp("en");
    for (const path of ["/", "/settings", "/authorize?x"]) {
      let headers = new Headers();
      await s.browser(async (res) => void (headers = res.headers)).open(path);
      expect(headers.get("Content-Security-Policy"), path).toContain("default-src 'none'");
      expect(headers.get("Content-Security-Policy")).toContain("frame-ancestors 'none'");
      expect(headers.get("Cache-Control")).toBe("no-store");
      for (const c of headers.getSetCookie()) expect(c).toMatch(/^__Host-.*Path=\/; Secure; HttpOnly; SameSite=Strict/);
    }
  });
});

describe("the language", () => {
  const asked = (header?: string) => pageLanguage(new Request(ORIGIN, { headers: header ? { "Accept-Language": header } : {} }));
  it("is the first one the browser asks for that there is", () => {
    expect(asked("fi")).toBe("fi");
    expect(asked("de-DE,de;q=0.9,fi;q=0.8,en;q=0.7")).toBe("fi");
    expect(asked("en-US,en;q=0.9,fi;q=0.8")).toBe("en");
    for (const other of [undefined, "de", "*", ";;q=x", "fi;q=0,en;q=0.1"]) expect(asked(other)).toBe("en");
  });
});
