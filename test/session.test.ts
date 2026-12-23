import { describe, expect, test } from "vitest";
import { Jar } from "../src/helen/cookies.ts";
import { HelenError } from "../src/helen/errors.ts";
import { Session, type Saved } from "../src/helen/session.ts";
import { FakeHelen, PERSON } from "./emulator/helen.ts";

const session = (fake: FakeHelen, saved?: Saved) => new Session({ send: fake.send, wait: fake.wait, now: fake.now, userAgent: "helen-mcp-app/test", ...(saved && { saved }) });
const HOUR = 3_600_000;
const problemOf = async (work: Promise<unknown>) => work.then(() => "none", (err: unknown) => (err instanceof HelenError ? err.problem : String(err)));
const paths = (fake: FakeHelen) => fake.requests.map((r) => `${r.method} ${r.url.hostname}${r.url.pathname}`);
const withPassword = (fake: FakeHelen) => fake.requests.filter((r) => r.body.has("password"));
const VIEW = "/uas/authn/12/view";
const SUBMIT = "POST login.helen.fi/uas/authn/3f1c-77-4b-9a-c2/submit";
const list = (s: Session) => s.read("contracts", "/contract/list", {});

describe("signing in", () => {
  test("goes helen.fi's own way, and sends the password once, to login.helen.fi only", async () => {
    const fake = new FakeHelen();
    const mine = session(fake);
    await mine.signIn(PERSON);
    expect(paths(fake)).toEqual([
      "POST login.helen.fi/uas/oauth2/authorization",
      "GET login.helen.fi/uas/authn/12/view",
      SUBMIT,
      "GET login.helen.fi/uas/authn/12/view",
      "GET www.helen.fi/authResponse",
      "GET api.oma.helen.fi/v21/login",
      "GET login.helen.fi/uas/oauth2/authorization",
      "GET login.helen.fi/uas/authn/12/view",
      "GET api.oma.helen.fi/v20/",
    ]);
    expect(withPassword(fake)).toHaveLength(1);
    expect(fake.requests.filter((r) => r.url.href.includes(encodeURIComponent(PERSON.password)) || JSON.stringify(r.headers).includes("7391"))).toEqual([]);
    expect(mine.progress).toBe("done");
    expect(await list(mine)).toHaveProperty("contracts");
  });

  test("says what it is, asks one thing at a time and pauses, but not where Helen's own pages lead on", async () => {
    const fake = new FakeHelen();
    const waits: number[] = [];
    const mine = new Session({ send: fake.send, now: fake.now, userAgent: "helen-mcp-app/test", wait: async (ms) => void waits.push(ms) });
    await Promise.all([mine.signIn(PERSON), list(mine), list(mine)]);
    expect(new Set(fake.requests.map((r) => r.headers["User-Agent"]))).toEqual(new Set(["helen-mcp-app/test"]));
    expect(fake.atOnce).toBe(1);
    // Before the password, and before each thing it reads
    expect(waits).toEqual(Array(3).fill(1000));
  });

  test("keeps neither the username nor the password, and no cookies but the interface's own", async () => {
    const fake = new FakeHelen();
    const mine = session(fake);
    await mine.signIn(PERSON);
    expect(mine.saved.token).toBeDefined();
    expect(JSON.stringify(mine.saved)).not.toMatch(/aino|7391/i);
    expect(mine.saved.cookies.map((c) => c.name).sort()).toEqual(["device-id", "login-nonce", "refresh-token"]);
  });

  test("sends no password when Helen's page doesn't come, or has no form", async () => {
    const fake = new FakeHelen();
    fake.hangs = (url) => url.pathname === VIEW;
    const mine = session(fake);
    expect(await problemOf(mine.signIn(PERSON))).toBe("no-answer");
    const other = new FakeHelen();
    other.instead = (url) => (url.pathname === VIEW ? { status: 200, type: "text/html", body: "<p>Muuttanut</p>" } : undefined);
    expect(await problemOf(session(other).signIn(PERSON))).toBe("unexpected");
    for (const { requests } of [fake, other]) expect(requests).toHaveLength(2);
    expect(withPassword(fake).concat(withPassword(other))).toEqual([]);
    expect(mine.progress).toBe("begun");
  });

  test("tries a wrong password once, and never again by itself", async () => {
    const fake = new FakeHelen();
    const mine = session(fake);
    expect(await problemOf(mine.signIn({ ...PERSON, password: "wrong" }))).toBe("wrong-login");
    const asked = fake.requests.length;
    expect(await problemOf(mine.signIn(PERSON))).toBe("wrong-login");
    expect(await problemOf(list(mine))).toBe("signed-out");
    expect(fake.requests).toHaveLength(asked);
    expect(fake.passwords).toBe(1);
  });

  test("doesn't send the password again when its answer never comes", async () => {
    const fake = new FakeHelen();
    fake.hangs = (_, method) => method === "POST" && fake.requests.length > 2;
    const mine = session(fake);
    expect(await problemOf(mine.signIn(PERSON))).toBe("no-answer");
    expect(mine.progress).toBe("password sent");
    expect(await problemOf(mine.signIn(PERSON))).toBe("wrong-login");
    expect(withPassword(fake)).toHaveLength(1);
  });

  test.each([
    ["another site's form", { status: 200, type: "text/html", body: '<form action="https://login.helen.fi.example/uas" method="post"><input name="username"><input name="password"></form>' }],
    ["a form without encryption", { status: 200, type: "text/html", body: '<form action="http://login.helen.fi/uas" method="post"><input name="username"><input name="password"></form>' }],
  ])("doesn't send the password to %s", async (_, page) => {
    const fake = new FakeHelen();
    fake.instead = (url) => (url.pathname === VIEW ? page : undefined);
    expect(await problemOf(session(fake).signIn(PERSON))).toBe("unexpected");
    expect(withPassword(fake)).toEqual([]);
  });

  test("doesn't follow when the password is to be sent on, or another site comes next", async () => {
    for (const [status, location, problem] of [[307, "https://login.helen.fi/uas/other", "unexpected"], [302, "https://bank.example/id", "extra-step"]] as const) {
      const fake = new FakeHelen();
      fake.afterPassword = { status, location };
      expect(await problemOf(session(fake).signIn(PERSON))).toBe(problem);
      expect(paths(fake).at(-1)).toBe(SUBMIT);
    }
  });

  test("says when Helen wants something more after the password", async () => {
    const fake = new FakeHelen();
    fake.afterPassword = { status: 200, type: "text/html", body: '<form action="/uas/otp" method="post"><input name="otp"></form>' };
    expect(await problemOf(session(fake).signIn(PERSON))).toBe("extra-step");
    expect(paths(fake).at(-1)).toBe(SUBMIT);
  });

  test("doesn't go round in circles", async () => {
    const fake = new FakeHelen();
    fake.instead = (url) => (url.hostname === "login.helen.fi" ? { status: 302, location: `/uas/${fake.requests.length}` } : undefined);
    expect(await problemOf(session(fake).signIn(PERSON))).toBe("unexpected");
    expect(fake.requests.length).toBeLessThan(20);
  });
});

describe("a refusal", () => {
  const captcha = '<form method="post"><input name="username"><input name="password"><div class="g-recaptcha"></div></form>';
  const refusals = [
    ["403", { status: 403, type: "text/html", body: "<h1>Forbidden</h1>" }],
    ["429", { status: 429 }],
    ["a captcha", { status: 200, type: "text/html", body: captcha }],
    ["a check of the browser", { status: 503, headers: { "cf-mitigated": "challenge" } }],
    ["a refusal with status 200", { status: 200, type: "text/html", body: "<html>The requested URL was rejected. Your support ID is: 123</html>" }],
  ] as const;

  test.each(refusals)("of the sign-in, by %s, ends everything", async (_, answer) => {
    // At the first request, at the sign-in form, and at the password. The last may not even be tried again.
    for (const at of [1, 2, 3]) {
      const fake = new FakeHelen();
      fake.instead = () => (fake.requests.length === at ? answer : undefined);
      const mine = session(fake);
      expect(await problemOf(mine.signIn(PERSON))).toBe("stopped");
      expect(await problemOf(list(mine))).toBe("signed-out");
      expect(await problemOf(mine.signIn(PERSON))).toBe("wrong-login");
      expect(fake.requests).toHaveLength(at);
    }
  });

  test("of a question ends everything too", async () => {
    for (const status of [403, 429]) {
      const fake = new FakeHelen();
      const mine = session(fake);
      await mine.signIn(PERSON);
      fake.instead = () => ({ status, type: "application/json", body: '{"type":"/problems/forbidden"}' });
      expect(await problemOf(list(mine))).toBe("stopped");
      fake.instead = () => undefined;
      const asked = fake.requests.length;
      expect(await problemOf(list(mine))).toBe("stopped");
      expect(fake.requests).toHaveLength(asked);
    }
  });
});

describe("going on without the password", () => {
  const signedIn = async (fake: FakeHelen) => {
    const mine = session(fake);
    await mine.signIn(PERSON);
    fake.requests = [];
    return mine;
  };

  test("asks for a new token as Oma Helen does, from what was saved", async () => {
    const fake = new FakeHelen();
    const { saved } = await signedIn(fake);
    fake.clock += 20 * HOUR;
    const kept: Saved[] = [];
    const keep = async (s: Saved) => void kept.push(JSON.parse(JSON.stringify(s)) as Saved);
    const later = new Session({ send: fake.send, wait: fake.wait, now: fake.now, userAgent: "helen-mcp-app/test", saved: JSON.parse(JSON.stringify(saved)) as Saved, keep });
    expect(later.goesOn).toBe(true);
    // The token is over by its own word, so it isn't tried first
    expect(await list(later)).toHaveProperty("contracts");
    expect(paths(fake)).toEqual(["POST api.oma.helen.fi/v28/refresh", "GET api.oma.helen.fi/v28/contract/list"]);
    // Helen changed the cookie: only what was kept then works, and what was saved before doesn't
    expect(kept).toHaveLength(1);
    fake.clock += 2 * HOUR;
    expect(await problemOf(list(session(fake, saved)))).toBe("signed-out");
    expect(await list(session(fake, kept[0]))).toHaveProperty("contracts");
    expect(fake.passwords).toBe(1);
  });

  test("keeps what's new before anything else is asked, and asks nothing when that fails", async () => {
    const fake = new FakeHelen();
    const { saved } = await signedIn(fake);
    fake.clock += 2 * HOUR;
    const deleted = new HelenError("signed-out", "Deleted meanwhile");
    const later = new Session({ send: fake.send, wait: fake.wait, now: fake.now, userAgent: "x", saved, keep: () => Promise.reject(deleted) });
    await expect(list(later)).rejects.toBe(deleted);
    expect(paths(fake)).toEqual(["POST api.oma.helen.fi/v28/refresh"]);
  });

  test("knows by itself when a day has passed, and asks nothing then", async () => {
    const fake = new FakeHelen();
    const { saved } = await signedIn(fake);
    fake.clock += 24 * HOUR;
    const later = session(fake, saved);
    expect(later.goesOn).toBe(false);
    expect(await problemOf(list(later))).toBe("signed-out");
    expect(fake.requests).toEqual([]);
  });

  test("asks again once when Helen ended the token early", async () => {
    const fake = new FakeHelen();
    const mine = await signedIn(fake);
    fake.forgetTokens();
    expect(await list(mine)).toHaveProperty("contracts");
    expect(fake.requests).toHaveLength(3);
    fake.instead = (url) => (url.pathname === "/v28/contract/list" ? { status: 401 } : undefined);
    expect(await problemOf(list(mine))).toBe("signed-out");
    expect(fake.requests).toHaveLength(6);
  });

  test("sends nothing at all without a sign-in", async () => {
    const fake = new FakeHelen();
    expect(await problemOf(list(session(fake)))).toBe("signed-out");
    expect(fake.requests).toEqual([]);
  });
});

describe("cookies", () => {
  const at = (address: string) => new URL(address);

  test("go only where they came from, and never from or to another site", () => {
    const jar = new Jar();
    const taken = jar.take(at("https://api.oma.helen.fi/v20/"), ["wide=1; Domain=.oma.helen.fi; Path=/", "own=2", "renew=3; Domain=oma.helen.fi; Path=/v28/refresh", "all=4; Domain=fi", "strange=5; Domain=example.fi", "=6", "gone=7; Max-Age=0"], 0);
    expect(taken.map((c) => c.name)).toEqual(["wide", "own", "renew"]);
    expect(jar.header(at("https://api.oma.helen.fi/v28/refresh"), 0)).toBe("renew=3; wide=1");
    expect(jar.header(at("https://api.oma.helen.fi/v20/x"), 0)).toBe("own=2; wide=1");
    expect(jar.header(at("https://api.oma.helen.fi/v28/refreshed"), 0)).toBe("wide=1");
    for (const other of ["https://login.helen.fi/", "https://xoma.helen.fi/", "https://oma.helen.fi.example/"]) expect(jar.header(at(other), 0)).toBe("");
  });

  test("are replaced, end in time and can be taken back", () => {
    const jar = new Jar();
    const url = at("https://login.helen.fi/uas/view");
    jar.take(url, ["a=1; Path=/; Max-Age=60", "b=x=y; Path=/; Expires=Thu, 01 Jan 1970 00:02:00 GMT"], 0);
    expect(jar.header(url, 0)).toBe("a=1; b=x=y");
    expect(jar.header(url, 60_000)).toBe("b=x=y");
    jar.take(url, ["a=2; Path=/", "b=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT"], 1000);
    expect(jar.header(url, 1000)).toBe("a=2");
  });
});
