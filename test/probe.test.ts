import { randomBytes } from "node:crypto";
import { describe, expect, test } from "vitest";
import { probe } from "../src/probe.ts";
import { safeAddress, safeCookie, safeName, shapeOf } from "../src/shape.ts";
import { FakeHelen, PERSON, PRIVATE } from "./emulator/helen.ts";

async function run(fake: FakeHelen, person = PERSON) {
  const lines: string[] = [];
  const fine = await probe({ person, send: fake.send, wait: fake.wait, now: fake.now, userAgent: "helen-mcp-app/test", print: (line) => void lines.push(line) });
  return { fine, said: lines.join("\n") };
}
const conclusions = (said: string) => said.split("\n").filter((line) => line.startsWith("=>"));

describe("the probe", () => {
  test("says how a sign-in lasts and how the answers are built", async () => {
    const fake = new FakeHelen();
    const { fine, said } = await run(fake);
    if (process.env["PROBE"]) process.stdout.write(`${said}\n`);
    expect(fine).toBe(true);
    expect(conclusions(said)).toEqual([
      "=> signing in: WORKS. The access token lasts 60 minutes; it holds user_id, exp, ?",
      "=> contracts: 3, 2 running now, 1 meters. Prices found: 3 by the month, 4 by use",
      expect.stringMatching(/^=> use by month, from the first contract on: 35 rows .*"month"; .*electricity in 35 \(from 35 months ago/),
      expect.stringMatching(/^=> use by day, the last 31: 31 rows of 24 hours, called "day"; .*electricity in 31 \(from 32 days ago to 12 hours ago\)/),
      expect.stringMatching(/^=> use by quarter, for one day: 96 rows of 15 minutes, .*add up to the day's use: yes$/),
      expect.stringMatching(/^=> use by hour, for one day: 24 rows of 60 minutes, .*add up to the day's use: yes$/),
      expect.stringMatching(/^=> costs by month, the last 12 and this one: 13 rows .*electricity_energy_cost_vat in 13/),
      expect.stringMatching(/^=> exchange prices, today and tomorrow: 192 rows of 15 minutes, .*electricity_spot_prices_vat in 96 /),
      "=> going on without the password: WORKS. The access token lasts 60 minutes; it holds user_id, exp, ?",
      "=> cookies that last longest: refresh-token (lasts 24 hours), device-id (lasts 24 hours), login-nonce (lasts 60 minutes)",
    ]);
    expect(said).toContain("sets cookies: access-token (lasts 2 minutes, says inside 60 minutes), refresh-token (lasts 24 hours), device-id (lasts 24 hours)");
    expect(said).toMatch(/Everything worked\. 17 requests in 1\d\.\d s\.$/);
    expect(fake.requests).toHaveLength(17);
    expect(fake.passwords).toBe(1);
  });

  test("shows nothing of hers", async () => {
    const fake = new FakeHelen();
    const { said } = await run(fake);
    expect(PRIVATE.filter((word) => said.toLowerCase().includes(word.toLowerCase()))).toEqual([]);
    const codes = fake.requests.flatMap((r) => [...r.url.searchParams].filter(([name]) => ["code", "state", "client_id", "start"].includes(name)).map(([, value]) => value));
    const secrets = [...codes, ...fake.requests.flatMap((r) => [r.headers["Authorization"]?.slice(7) ?? "-----", ...(r.headers["Cookie"] ?? "").split("; ").map((c) => c.slice(c.indexOf("=") + 1))])].filter(Boolean);
    expect(secrets.length).toBeGreaterThan(30);
    expect(secrets.filter((secret) => said.includes(secret))).toEqual([]);
  });

  test("lets nothing through, wherever Helen might put it", async () => {
    const secrets: string[] = [];
    // Letters, a name, digits, both, an address, and Finnish letters, none of them on a list
    const secret = (kind = secrets.length % 6): string => {
      const letters = [...randomBytes(9)].map((b) => "bcdfghjklmnpqrstvwxz"[b % 20]).join("");
      const digits = [...randomBytes(9)].map((b) => 1 + (b % 9)).join("");
      secrets.push(letters, digits);
      return [letters, `${letters[0]?.toUpperCase()}${letters.slice(1)}`, digits, `${letters}${digits}`, `${letters}@${digits}.fi`, `ä${letters}ö ${digits}`][kind] ?? "";
    };
    const nest = (depth: number): Record<string, unknown> => ({
      id: secret(),
      name: secret(),
      domain: secret(0),
      product_type: secret(1),
      status: secret(3),
      type: `/problems/${secret(0)}`,
      resolution: secret(),
      price_unit: secret(),
      [secret()]: secret(),
      [`meter_${secret(2)}`]: Number(secret(2)),
      [`${secret(0)}_cost`]: Number(secret(2)) / 1000,
      units: { [secret(1)]: secret(), electricity: secret(1) },
      date: `2025-12-19T${secret(2)}`,
      long: `${secret()} `.repeat(20),
      list: [secret(), Number(secret(2)), null, true],
      ...(depth && { more: nest(depth - 1), items: [nest(depth - 1), nest(0)] }),
    });
    const row = { start: "2026-03-16T10:00:00Z", stop: "2026-03-16T11:00:00Z" };
    const page = () =>
      `<title>${secret()}</title><!-- ${secret()} --><p class="${secret()}">${secret()}</p><a href="https://api.oma.helen.fi/${secret(0)}/login/${secret()}?${secret(0)}=${secret()}">${secret()}</a><a href="https://${secret(0)}.helen.fi/login">x</a>` +
      `<form action="/uas/${secret()}?${secret(3)}=${secret()}" method="${secret(0)}"><input name="${secret()}" type="${secret(0)}" value="${secret()}"></form>`;
    const headers = () => ({ server: secret(), "x-iinfo": secret(), [secret(0)]: secret() });
    const set = () => [`${secret(0)}=${secret()}; Path=/${secret(0)}`, `TS0${secret(2)}=${secret()}; Path=/`, `refresh-token-${secret()}=${secret()}; Max-Age=600`];
    const fake = new FakeHelen();
    fake.instead = (url) => {
      const extra = { headers: headers(), set: set() };
      if (url.pathname === "/v28/contract/list") return { ...extra, status: 200, type: "application/json", body: JSON.stringify({ ...nest(1), contracts: [{ ...nest(1), gsrn: secret(2), domain: "electricity", start_date: "2025-01-01T00:00:00" }] }) };
      if (url.pathname.endsWith("/refresh")) return { ...extra, status: 200, type: "application/json", body: JSON.stringify({ ...nest(0), access_token: `${secret()}.${Buffer.from(JSON.stringify({ ...nest(0), iat: 1, exp: 9e9 })).toString("base64url")}.${secret()}` }) };
      if (url.pathname.startsWith("/v28/")) return { ...extra, status: 200, type: "application/json", body: JSON.stringify({ ...nest(1), series: [{ ...nest(0), ...row, electricity: 1.5, electricity_energy_cost: 2, electricity_spot_prices: 3 }], missing_series: [secret()] }) };
      return undefined;
    };
    const signedIn = await run(fake);
    expect(conclusions(signedIn.said).filter((line) => line.includes("NOT DONE"))).toEqual([]);
    // And where the sign-in stops at pages nobody has seen
    let stopped = "";
    for (const at of ["/uas/authn/12/view", "/uas/oauth2/authorization"]) {
      const other = new FakeHelen();
      other.instead = (url) => (url.pathname === at ? { status: 200, type: "text/html", body: page(), headers: headers(), set: set() } : undefined);
      other.afterPassword = { status: 302, location: `https://${secret(0)}.fi/${secret()}?${secret(0)}=${secret()}` };
      stopped += (await run(other)).said;
      other.instead = () => undefined;
      stopped += (await run(other)).said;
      other.afterPassword = { status: 400, type: secret(), body: secret(), headers: headers() };
      stopped += (await run(other)).said;
    }
    const said = (signedIn.said + stopped).toLowerCase();
    expect(said).toContain("[?]".slice(1, 2));
    expect(secrets.length).toBeGreaterThan(500);
    expect(secrets.filter((s) => said.includes(s))).toEqual([]);
    // Nor a part of one: no digits together but those of times and counts, no word but ours
    expect(said).not.toMatch(/[1-9]{5}/);
  });

  test("shows where it stops when Helen doesn't answer", async () => {
    const fake = new FakeHelen();
    fake.hangs = (url) => url.pathname === "/uas/authn/12/view";
    const { fine, said } = await run(fake);
    expect(fine).toBe(false);
    expect(said).toContain("2. helen.fi's sign-in, led on: GET login.helen.fi/uas/authn/?/view, with _id, ?ID, locale\n  connected, but no answer, gave up waiting after 20.0 s");
    expect(conclusions(said)).toEqual(["=> signing in: NOT DONE. Helen didn't answer. (no-answer)"]);
    expect(said).toMatch(/Signing in didn't work\. 2 requests in 2\d\.\d s\.$/);
  });

  test("shows a refusal, a wrong password and a page it doesn't know, and asks nothing more", async () => {
    const refused = new FakeHelen();
    refused.instead = () => ({ status: 403, headers: { server: "BigIP" }, set: ["TS01a2b3c4=zzz; Path=/"], type: "text/html", body: "<p>Forbidden</p>" });
    const first = await run(refused);
    expect(first.said).toContain("status 403 after 0.2 s, server: BigIP\n  sets cookies: TS… (no time given)");
    expect(conclusions(first.said)).toEqual(["=> signing in: NOT DONE. Helen refused. This program doesn't try to get around that, and sends nothing more. (stopped)"]);
    expect(refused.requests).toHaveLength(1);

    const fake = new FakeHelen();
    expect(conclusions((await run(fake, { ...PERSON, password: "wrong" })).said)).toEqual([expect.stringContaining("(wrong-login)")]);
    expect(fake.passwords).toBe(1);

    fake.afterPassword = { status: 200, type: "text/html", body: '<script>x</script><form action="/uas/otp" method="post"><input name="kuvitelma" type="tel"></form>' };
    const { said } = await run(fake);
    expect(said).toContain("with 0 links and 1 scripts\n    form, POST to login.helen.fi/uas/?: ? (?)\n=> signing in: NOT DONE.");
    expect(said).toContain("(extra-step)");
  });

  test("goes on when one thing can't be read", async () => {
    const fake = new FakeHelen();
    fake.instead = (url) => (url.pathname.endsWith("/electricity-costs") ? { status: 404, type: "application/json", body: '{"type":"/problems/not-found"}' } : undefined);
    const { fine, said } = await run(fake);
    expect(fine).toBe(false);
    expect(said).toContain("=> costs by month, the last 12 and this one: NOT DONE. Helen answered with status 404. (unexpected)");
    expect(said).toContain("=> going on without the password: WORKS.");
    expect(said).toContain("Signing in worked, but not everything after it.");
  });
});

test("only words on the lists are shown", () => {
  expect(["electricity_energy_cost_vat", "customerVirtanen", "643007579876543210", "deliverySiteId", "x9_cost", "Päivi", ""].map(safeName)).toEqual(["electricity_energy_cost_vat", "customer?", "?", "deliverySiteId", "?_cost", "?", "?"]);
  expect(["TS01a2b3c4", "incap_ses_123_45", "TSUKKI", "JSESSIONID", "access-token"].map(safeCookie)).toEqual(["TS…", "incap_ses_…", "?", "JSESSIONID", "access-token"]);
  expect(["https://api.oma.helen.fi/v28/chart-data/643007/electricity?start=1&virtanen=2", "https://bank.example/login", "https://x.helen.fi/%E0%A4%A"].map((a) => safeAddress(new URL(a)))).toEqual(["api.oma.helen.fi/v28/chart-data/?/electricity, with start, ?", "another site/login", "another address of Helen's/?"]);
  // A kind only where a kind belongs: elsewhere the same word could be a name
  expect(shapeOf({ domain: "electricity", name: "electricity", units: { cost: "€", price: "Virtanen" } })).toEqual(["  fields", '    domain: "electricity"', "    name: text", "    units: fields", '      cost: "€"', "      price: text"]);
  expect(shapeOf([{ a: 1 }, { a: -2.25, b: null }, { a: null }])).toEqual(["  list of 3: fields", "    ?: number with up to 2 decimals, some below zero or nothing (2 of 4)"]);
});
