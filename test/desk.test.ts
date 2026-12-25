import { describe, expect, test, vi } from "vitest";
import { HelenError } from "../src/helen/errors.ts";
import type { Question } from "../src/questions.ts";
import { FakeHelen, PERSON, SECRET, type Answer } from "./emulator/helen.ts";
import { Office } from "./support/desk.ts";

const HOUR = 3_600_000;
const YESTERDAY: Question = { ask: "use", period: "yesterday" };
const html = (body: string, status = 200): Answer => ({ status, type: "text/html", body });
const problem = async (office: Office, question: Question = YESTERDAY) => {
  const answer = await office.desk.ask(question);
  return answer.ok ? "none" : answer.problem;
};
const isSubmit = (url: URL) => url.pathname.endsWith("/submit");

describe("the kept login", () => {
  test("is tried once when the person types it, and kept only if Helen takes it", async () => {
    const office = new Office();
    expect(await problem(office)).toBe("no-login");
    expect(await office.signIn({ ...PERSON, password: "wrong" })).toMatchObject({ ok: false, problem: "wrong-login" });
    expect(await office.vault.loginInfo()).toBeNull();
    expect(office.helen.passwords).toBe(1);
    expect(await office.signIn()).toEqual({ ok: true, value: null });
    expect(await office.vault.loginInfo()).toEqual({ username: PERSON.username, savedAt: office.helen.clock });
    expect(await problem(office)).toBe("none");
    expect(office.helen.passwords).toBe(2);
  });

  test("isn't used while Helen's session goes on, also after the server slept", async () => {
    const office = await Office.open();
    for (const hours of [5, 10, 8]) {
      office.helen.clock += hours * HOUR;
      office.restart();
      expect(await problem(office)).toBe("none");
      expect(office.paths).toEqual(["POST api.oma.helen.fi/v28/refresh", "GET api.oma.helen.fi/v28/contract/list", expect.stringContaining("/electricity")]);
      office.helen.requests = [];
    }
    expect(office.helen.passwords).toBe(1);
    // A day after the sign-in only the password helps, however often it was renewed
    office.helen.clock += HOUR;
    expect(await problem(office)).toBe("none");
    expect(office.helen.passwords).toBe(2);
    expect(office.paths[0]).toBe("POST login.helen.fi/uas/oauth2/authorization");
  });

  test("signs in again by itself when the session has ended, only when something is asked", async () => {
    const office = await Office.open();
    office.helen.clock += 25 * HOUR;
    office.restart();
    expect(office.helen.requests).toEqual([]);
    expect(await problem(office)).toBe("none");
    expect(office.helen.passwords).toBe(2);
    // By its own word: Helen wasn't asked to find out
    expect(office.paths[0]).toBe("POST login.helen.fi/uas/oauth2/authorization");
    expect(office.paths.some((p) => p.endsWith("/refresh"))).toBe(false);
  });

  test("and when Helen ended it before its time, once", async () => {
    const office = await Office.open();
    office.helen.endSessions();
    expect(await problem(office)).toBe("none");
    expect(office.helen.passwords).toBe(2);
    // An answer that says "signed out" to everything isn't a reason to go on trying
    office.helen.instead = (url) => (url.pathname.startsWith("/v28/") ? { status: 401 } : undefined);
    office.helen.clock += HOUR;
    expect(await problem(office)).toBe("signed-out");
    expect(office.helen.passwords).toBe(3);
  });

  test("is never sent again once Helen refused it, until the person enters another", async () => {
    const office = await Office.open();
    office.helen.password = "Changed at Helen";
    office.helen.endSessions();
    expect(await problem(office)).toBe("wrong");
    expect(office.helen.passwords).toBe(2);
    expect(await office.vault.loginInfo()).toMatchObject({ refused: "wrong" });
    office.helen.requests = [];
    office.helen.clock += 48 * HOUR;
    office.restart();
    for (const question of [YESTERDAY, { ask: "prices" }] as const) expect(await problem(office, question)).toBe("wrong");
    expect(office.helen.requests).toEqual([]);
    // A new one, typed wrong, doesn't bring the old one back
    expect(await office.signIn()).toMatchObject({ problem: "wrong-login" });
    expect(await problem(office)).toBe("wrong");
    expect(await office.signIn({ ...PERSON, password: "Changed at Helen" })).toMatchObject({ ok: true });
    expect(await problem(office)).toBe("none");
  });

  test.each<[string, Answer]>([
    ["a page that asks for more", html('<form action="/uas/otp" method="post"><input name="otp"></form>')],
    ["another site", { status: 302, location: "https://bank.example/id" }],
    ["an error", html("<h1>Virhe</h1>", 404)],
  ])("isn't sent again after %s either", async (_, answer) => {
    const office = await Office.open();
    office.helen.afterPassword = answer;
    office.helen.endSessions();
    expect(await problem(office)).toBe("step");
    office.helen.afterPassword = undefined;
    office.helen.clock += 48 * HOUR;
    office.restart();
    expect(await problem(office)).toBe("step");
    expect(office.helen.passwords).toBe(2);
  });

  test("is kept when Helen is down: that's no refusal", async () => {
    const office = await Office.open();
    office.helen.endSessions();
    // A sign-in page that doesn't come all day: no password goes out, so none is counted
    office.helen.hangs = (url) => url.pathname.endsWith("/view");
    for (let i = 0; i < 12; i++) expect(await problem(office)).toBe("no-answer");
    office.helen.hangs = isSubmit;
    expect(await problem(office)).toBe("no-answer");
    expect(await office.vault.loginInfo()).not.toHaveProperty("refused");
    office.helen.hangs = () => false;
    office.helen.instead = (url) => (isSubmit(url) ? html("", 503) : undefined);
    expect(await problem(office)).toBe("no-answer");
    office.helen.instead = () => undefined;
    expect(await problem(office)).toBe("none");
  });

  test("is counted whenever the password went out, also without an answer", async () => {
    const office = await Office.open();
    office.helen.endSessions();
    office.helen.hangs = isSubmit;
    for (let i = 0; i < 3; i++) expect(await problem(office)).toBe("no-answer");
    office.helen.requests = [];
    expect(await problem(office)).toBe("too-many-logins");
    expect(office.helen.requests.map((r) => r.url.hostname)).not.toContain("login.helen.fi");
  });

  test("isn't sent twice for one question, though Helen takes back what it gave for it", async () => {
    const office = await Office.open();
    office.helen.endSessions();
    office.helen.instead = (url) => (url.pathname.includes("/v28/") ? { status: 401 } : undefined);
    expect(await problem(office)).toBe("signed-out");
    expect(office.helen.passwords).toBe(2);
    expect(await office.vault.loginInfo()).not.toHaveProperty("refused");
    office.helen.instead = () => undefined;
  });

  test("isn't used up by a question that signed in at once and was still refused", async () => {
    const office = await Office.open();
    office.helen.clock += 25 * HOUR;
    office.helen.instead = (url) => (url.pathname.includes("/v28/") ? { status: 401 } : undefined);
    expect(await problem(office)).toBe("signed-out");
    office.helen.instead = () => undefined;
    // That was one of the four in an hour, and not two
    for (let i = 0; i < 3; i++) {
      office.helen.endSessions();
      expect(await problem(office)).toBe("none");
    }
    office.helen.endSessions();
    expect(await problem(office)).toBe("too-many-logins");
  });

  test("brings its own contracts, not those of the login before it", async () => {
    const office = await Office.open();
    expect(await office.say({ ask: "contract" })).toContain("Pörssisähkö");
    for (const c of office.helen.contracts) for (const p of c.products) p.localized_name.fi = "Uusi sähkö";
    expect(await office.say({ ask: "contract" })).toContain("Pörssisähkö");
    await office.signIn();
    expect(await office.say({ ask: "contract" })).toContain("Uusi sähkö");
  });

  test("signs in 4 times an hour and 8 a day at most, however often something is asked", async () => {
    const office = await Office.open();
    office.helen.renewalLasts = 0;
    const ask = async () => {
      office.helen.endSessions();
      return office.desk.ask(YESTERDAY);
    };
    for (let i = 0; i < 3; i++) expect(await ask()).toMatchObject({ ok: true });
    expect(await ask()).toMatchObject({ problem: "too-many-logins", retryAfterMs: expect.any(Number) });
    expect(office.helen.passwords).toBe(4);
    office.helen.clock += HOUR;
    for (let i = 0; i < 6; i++) await ask();
    office.helen.clock += HOUR;
    expect(await ask()).toMatchObject({ problem: "too-many-logins" });
    // What the person types counts too
    expect(await office.signIn()).toMatchObject({ problem: "too-many-logins" });
    expect(office.helen.passwords).toBe(8);
    office.helen.clock += 23 * HOUR;
    expect(await ask()).toMatchObject({ ok: true });
  });
});

describe("one at a time", () => {
  test("questions that come together make one sign-in, and never two requests at once", async () => {
    const office = await Office.open();
    office.helen.endSessions();
    const answers = await Promise.all([office.desk.ask(YESTERDAY), office.desk.ask({ ask: "prices" }), office.desk.ask({ ask: "cost" }), office.signIn()]);
    expect(answers.map((a) => a.ok)).toEqual([true, true, true, true]);
    // One for the questions and the one that was typed
    expect(office.helen.passwords).toBe(3);
    expect(office.helen.atOnce).toBe(1);
  });

  test("a form is good for one sign-in", async () => {
    const office = new Office();
    await office.vault.putSignIn("form", { kind: "signin", browser: "", stage: "login" });
    const both = await Promise.all([office.desk.signIn("form", 0, PERSON), office.desk.signIn("form", 0, PERSON)]);
    expect(both).toEqual([{ ok: true, value: null }, expect.objectContaining({ problem: "gone" })]);
    expect(office.helen.passwords).toBe(1);
  });
});

describe("deleting the login", () => {
  /** Holds Helen's answer to the first request that fits, until the login is deleted. */
  const deleteDuring = async (office: Office, fits: (url: URL) => boolean, go: () => Promise<unknown>) => {
    office.helen.before = async (url) => {
      if (!fits(url)) return;
      office.helen.before = async () => undefined;
      await office.desk.forget();
    };
    return go();
  };
  const nothingKept = (office: Office) => expect([...office.storage.kept.keys()].filter((key) => /^(login|session|tx:|link:)/.test(key))).toEqual([]);

  test("deletes it, the session, links and pages that were open", async () => {
    const office = await Office.open();
    await office.vault.issueLinkNonce();
    await office.vault.putSignIn("form", { kind: "signin", browser: "", stage: "login" });
    await office.desk.forget();
    nothingKept(office);
    expect(await problem(office)).toBe("no-login");
    expect(await office.desk.signIn("form", 0, PERSON)).toMatchObject({ problem: "gone" });
    expect(office.helen.requests).toEqual([]);
  });

  test("while a question waits for Helen: nothing comes back, and no password goes out", async () => {
    const office = await Office.open();
    office.helen.clock += 2 * HOUR;
    expect(await deleteDuring(office, (url) => url.pathname.endsWith("/refresh"), () => office.desk.ask(YESTERDAY))).toMatchObject({ problem: "gone" });
    nothingKept(office);
    expect(office.paths).toEqual(["POST api.oma.helen.fi/v28/refresh"]);
    expect(office.helen.passwords).toBe(1);
  });

  test("while it signs in by itself, or by the page", async () => {
    const office = await Office.open();
    office.helen.endSessions();
    expect(await deleteDuring(office, isSubmit, () => office.desk.ask(YESTERDAY))).toMatchObject({ problem: "signed-out" });
    nothingKept(office);
    const other = new Office();
    expect(await deleteDuring(other, isSubmit, () => other.signIn())).toMatchObject({ problem: "gone" });
    nothingKept(other);
  });

  test("another login that's entered meanwhile isn't touched by the one before", async () => {
    const office = await Office.open();
    office.helen.clock += 25 * HOUR;
    await office.vault.putSignIn("form", { kind: "signin", browser: "", stage: "login" });
    const other = { username: "toinen@example.com", password: "Toinen" };
    office.helen.before = async (url) => {
      if (!isSubmit(url)) return;
      office.helen.before = async () => undefined;
      await office.vault.saveLoginFor("form", other, { cookies: [] });
    };
    // Helen refuses the old one, whose place is taken by then
    office.helen.password = "Changed at Helen";
    await office.desk.ask(YESTERDAY);
    expect(await office.vault.loginInfo()).toEqual({ username: other.username, savedAt: expect.any(Number) });
  });
});

describe("a refusal", () => {
  test.each([403, 429])("with status %i stops everything for an hour, and then the password is used once", async (status) => {
    const office = await Office.open();
    office.helen.instead = (url) => (url.pathname.startsWith("/v28/chart-data") ? { status, type: "application/json", body: "{}" } : undefined);
    expect(await problem(office)).toBe("stopped");
    office.helen.instead = () => undefined;
    office.helen.requests = [];
    office.helen.clock += HOUR - 1000;
    expect(await office.desk.ask({ ask: "contract" })).toMatchObject({ problem: "stopped", retryAfterMs: expect.any(Number) });
    expect(await office.signIn()).toMatchObject({ problem: "stopped" });
    expect(office.helen.requests).toEqual([]);
    office.helen.clock += 1000;
    expect(await problem(office)).toBe("none");
    expect(office.helen.passwords).toBe(2);
  });

  test("right after the password is one of the password too: only the person tries again", async () => {
    const office = await Office.open();
    office.helen.endSessions();
    office.helen.afterPassword = html('<div class="g-recaptcha"></div>');
    expect(await problem(office)).toBe("step");
    office.helen.afterPassword = undefined;
    expect(await problem(office)).toBe("stopped");
    office.helen.clock += 2 * HOUR;
    expect(await problem(office)).toBe("step");
    expect(office.helen.passwords).toBe(2);
  });

  test("too many requests, said to the password, isn't one of the password: it's tried once more, after the hour", async () => {
    const office = await Office.open();
    const limited = () => void (office.helen.instead = (url) => (isSubmit(url) ? html("", 429) : undefined));
    const again = async () => {
      expect(await problem(office)).toBe("stopped");
      office.helen.clock += HOUR;
      office.restart();
    };
    const submits = () => office.helen.requests.filter((r) => isSubmit(r.url)).length;
    office.helen.endSessions();
    limited();
    await again();
    office.helen.instead = () => undefined;
    expect(await problem(office)).toBe("none");
    // It worked since, so the next is a first one again. The one after that isn't
    office.helen.endSessions();
    limited();
    await again();
    expect(await problem(office)).toBe("step");
    expect(submits()).toBe(4);
    office.helen.clock += 2 * HOUR;
    expect(await problem(office)).toBe("step");
    expect(submits()).toBe(4);
  });

  test("a sign-in page that isn't as we know it stops it too, before any password", async () => {
    const office = await Office.open();
    office.helen.endSessions();
    office.helen.instead = (url) => (url.pathname.endsWith("/view") ? html("<h1>Uusi kirjautuminen</h1>") : undefined);
    expect(await problem(office)).toBe("unexpected");
    expect(await problem(office)).toBe("stopped");
    expect(office.helen.passwords).toBe(1);
    expect(await office.vault.loginInfo()).not.toHaveProperty("refused");
  });
});

test("the first request of a question waits too, when Helen has only just answered another", async () => {
  const office = await Office.open();
  const waits: number[] = [];
  const { wait } = office.helen;
  office.helen.wait = async (ms) => (waits.push(ms), wait(ms));
  office.restart();
  await problem(office);
  const first = waits.length;
  await problem(office);
  // Its contracts are known by now, so it's one request
  expect(waits.length).toBe(first + 1);
  office.helen.clock += 60_000;
  await problem(office);
  expect(waits.length).toBe(first + 1);
});

test("60 questions an hour, more than anyone asks", async () => {
  const office = await Office.open();
  for (let i = 0; i < 60; i++) await office.desk.ask({ ask: "contract" });
  expect(await office.desk.ask({ ask: "contract" })).toMatchObject({ problem: "too-many-questions" });
  expect(office.paths.length).toBeLessThan(5);
});

test("a fault of our own says nothing of what it held", async () => {
  const office = await Office.open();
  vi.spyOn(office.vault, "keepSession").mockRejectedValue(new Error(PERSON.password));
  office.helen.clock += 2 * HOUR;
  const answer = await office.desk.ask(YESTERDAY);
  expect(answer).toEqual({ ok: false, problem: "unexpected", message: "Something went wrong in this server." });
  expect(new HelenError("unexpected", "x")).toBeInstanceOf(Error);
});

test("what's stored has no name, password or cookie to read", async () => {
  const office = await Office.open((helen: FakeHelen) => void (helen.tokenLasts = HOUR));
  await problem(office);
  const kept = JSON.stringify([...office.storage.kept]);
  expect(kept).toContain("session");
  // The last is a renewal's own value. Anything much shorter could be in the sealed text by chance
  for (const secret of [...SECRET, "refresh-token", "-77aa31"]) expect(kept).not.toContain(secret);
});
