import { beforeEach, describe, expect, it } from "vitest";
import pkg from "../package.json" with { type: "json" };
import { museGuide } from "../src/muse.ts";
import { LIMITS } from "../src/vault.ts";
import { PERSON, SECRET } from "./emulator/helen.ts";
import { ORIGIN, TestServer } from "./support/server.ts";

let t: TestServer;
let app: Awaited<ReturnType<TestServer["assistant"]>>;
const open = async (o?: ConstructorParameters<typeof TestServer>[0]) => {
  t = new TestServer(o);
  app = await t.assistant();
};
beforeEach(() => open());

/** Every tool, with everything it can be asked for. */
const QUESTIONS: [tool: string, args?: Record<string, unknown>][] = [
  ["electricity_use"],
  ["electricity_use", { period: "last_12_months", by: "month", compare: "year_before" }],
  ["electricity_use", { from: "2026-03-01", to: "2026-03-10", by: "day" }],
  ["electricity_use", { by: "hour" }],
  ["electricity_cost"],
  ["electricity_cost", { period: "last_12_months" }],
  ["electricity_contract"],
  ["electricity_prices", { hours: 2 }],
];
const LINK = new RegExp(`${ORIGIN}/signin\\?t=\\S+`);

describe("without a login", () => {
  it("gives a link to this server's own page, never asks for the password in chat", async () => {
    for (const [tool, args] of [...QUESTIONS, ["electricity_account"] as const]) {
      const { text, isError } = await app.call(tool, args);
      expect(text).toContain("There's no login for Helen here yet.");
      expect(text).toMatch(LINK);
      expect(text).toContain("never in this chat");
      expect(isError).toBe(false);
    }
    expect(t.helen.requests).toHaveLength(0);
  });

  it("points to the settings after too many links", async () => {
    for (let i = 0; i < LIMITS.linksPerHour; i++) expect(await app.say("electricity_account")).toMatch(LINK);
    const text = await app.say("electricity_account");
    expect(text).not.toMatch(LINK);
    expect(text).toContain(`Too many sign-in links were made in the last hour. The user can also log in at ${ORIGIN}/settings.`);
  });
});

describe("with a login", () => {
  beforeEach(async () => void (await t.signIn()));

  it("answers everything, and tells nothing of the account, the person or the password", async () => {
    const texts: string[] = [];
    for (const [tool, args] of [...QUESTIONS, ["electricity_account"] as const]) {
      const { text, isError } = await app.call(tool, args);
      expect(isError, text).toBe(false);
      texts.push(text);
    }
    expect(texts.map((text) => text.split("\n")[0])).toMatchInlineSnapshot(`
      [
        "Electricity use, 15 Feb - 16 Mar 2026: 507 kWh, 16.9 a day, -0.5 °C. The temperature is the average outside.",
        "Electricity use, 1 Mar 2025 - 28 Feb 2026: 4638 kWh, 12.7 a day, 8.0 °C. The temperature is the average outside.",
        "Electricity use, 1-10 Mar 2026: 167 kWh, 16.7 a day, -0.1 °C. The temperature is the average outside.",
        "Electricity use by the hour, 15 Feb - 16 Mar 2026, 30 days with readings: 16.9 kWh on an average day.",
        "Cost of electricity, with VAT. Exchange prices are c/kWh without a margin: "yours" is at the times you used it, "average" is the whole month's.",
        "Cost of electricity, with VAT. Exchange prices are c/kWh without a margin: "yours" is at the times you used it, "average" is the whole month's.",
        "Electricity: "Pörssisähkö", exchange price, since 1 Sep 2025, valid until further notice.",
        "Finland's exchange prices for electricity, c/kWh with VAT, without a margin or the grid's fees.",
        "There's a login for Helen here, and it's used when something is asked. Settings, also for deleting it: https://helen.example/settings",
      ]
    `);
    for (const secret of SECRET) expect(texts.join("\n")).not.toContain(secret);
    expect(t.helen.passwords).toBe(1);
  });

  it("asks one thing at a time and says what it is, also when an assistant calls every tool at once", async () => {
    await Promise.all(QUESTIONS.map(([tool, args]) => app.say(tool, args)));
    expect(t.helen.atOnce).toBe(1);
    expect(new Set(t.helen.requests.map((r) => r.headers["User-Agent"]))).toEqual(new Set([`helen-mcp-app/${pkg.version}`]));
  });

  it("takes a wrong question back with a reason", async () => {
    expect(await app.call("electricity_use", { period: "today" })).toMatchObject({ isError: true });
    expect(await app.call("electricity_use", { from: "2026-02-30" })).toMatchObject({ isError: true });
    expect(await app.call("electricity_use", { from: "2026-03-10", to: "2026-03-01" })).toMatchObject({ isError: true });
    expect(t.helen.requests).toHaveLength(0);
  });

  it("gives a new link when Helen doesn't take the password any more", async () => {
    t.helen.endSessions();
    t.helen.password = "changed";
    const text = await app.say("electricity_use");
    expect(text).toContain("Helen didn't take the kept username and password. They were sent once and won't be sent again.");
    expect(text).toMatch(LINK);
    expect(await app.say("electricity_account")).toMatch(LINK);
    t.helen.requests = [];
    expect(await app.say("electricity_cost")).toMatch(LINK);
    expect(t.helen.requests).toHaveLength(0);
  });

  it("gives a link for a new password when it's asked for", async () => {
    const usual = await app.say("electricity_account");
    expect(usual).toBe(`There's a login for Helen here, and it's used when something is asked. Settings, also for deleting it: ${ORIGIN}/settings`);
    expect(await app.say("electricity_account", { sign_in: true })).toMatch(LINK);
    expect(t.helen.requests).toHaveLength(0);
  });
});

describe("when Helen doesn't let this in", () => {
  it.each([true, false])("says so and stops, and on Cloudflare what else could work (own computer: %s)", async (local) => {
    await open({ local });
    await t.signIn();
    t.helen.instead = () => ({ status: 403, type: "text/html", body: "<h1>Forbidden</h1>" });
    const { text, isError } = await app.call("electricity_use");
    expect(isError).toBe(true);
    expect(text).toMatch(/refuse/i);
    expect(text.includes(`on the user's own computer: ${pkg.homepage}`)).toBe(!local);
    const asked = t.helen.requests.length;
    expect(await app.say("electricity_cost")).toContain("Try again in 60 minutes.");
    expect(await app.say("electricity_account")).toContain("Nothing is asked for 60 more minutes.");
    expect(t.helen.requests).toHaveLength(asked);
  });

  it("says the same when it doesn't answer", async () => {
    await open({ local: false });
    await t.signIn();
    t.helen.hangs = () => true;
    const { text, isError } = await app.call("electricity_use");
    expect(isError).toBe(true);
    expect(text).toContain("Helen may not let programs at Cloudflare in");
  });
});

describe("what the assistant is told", () => {
  it("marks every tool as one that only reads", async () => {
    const { tools } = await app.listTools();
    expect(tools.map((x) => x.name)).toEqual(["electricity_use", "electricity_cost", "electricity_contract", "electricity_prices", "electricity_account"]);
    for (const x of tools) expect(x.annotations?.readOnlyHint, x.name).toBe(true);
  });

  it("stays small", async () => {
    const { tools } = await app.listTools();
    const size = JSON.stringify(tools).length + app.getInstructions()!.length;
    expect(size).toBeLessThan(7000);
    await t.signIn();
    const sizes: Record<string, number> = { "tools and instructions": size };
    for (const [name, args] of QUESTIONS) sizes[`${name} ${JSON.stringify(args ?? {})}`] = (await app.say(name, args)).length;
    for (const [what, length] of Object.entries(sizes).slice(1)) expect(length, what).toBeLessThan(2500);
    // For the report: SIZES=1 npx vitest run test/server.test.ts
    if (process.env["SIZES"]) process.stderr.write(`${JSON.stringify(sizes, null, 1)}\n`);
  });

  it("tells it to be proactive, and forbids no routine", async () => {
    const { tools } = await app.listTools();
    const guide = museGuide("helen.example");
    // The server gives the list of tools: one in the guide misses what an update adds, and so does an allow-list
    expect(tools.filter(({ name }) => guide.includes(name))).toEqual([]);
    expect(guide).not.toMatch(/allow-?list|\ballow\s+(?:these|it|them|all|the)\b|allowed for good/i);
    for (const text of [app.getInstructions()!, museGuide("helen.example")]) {
      const plain = text.replace(/\s+/g, " ");
      expect(plain).toMatch(/be proactive/i);
      expect(plain).toMatch(/offer[^.:]* routine/i);
      expect(plain).toMatch(/only read[^.]* on your own initiative, without asking first/i);
      expect(plain).not.toMatch(/just asked|only (when|if) the user|(never|not|don't)[^.]*\b(routine|schedule|scheduled task|summary)\b/i);
    }
  });

  it("has nowhere to put a password", async () => {
    const { tools } = await app.listTools();
    for (const x of tools) expect(Object.keys((x.inputSchema.properties ?? {}) as object).join()).not.toMatch(/pin\b|user|password|login$/i);
    expect(PERSON.password).not.toBe("");
  });
});
