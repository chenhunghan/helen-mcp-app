import { describe, expect, test } from "vitest";
import { readContracts, readSeries, type Contract } from "../src/helen/answers.ts";
import { Helen } from "../src/helen/client.ts";
import { addDays, dayOf, firstOfMonth, startOf } from "../src/helen/time.ts";
import { FakeHelen, METER, PERSON } from "./emulator/helen.ts";

async function signedIn(fake = new FakeHelen()) {
  const helen = new Helen({ send: fake.send, wait: fake.wait, now: fake.now, userAgent: "helen-mcp-app/test" });
  await helen.session.signIn(PERSON);
  const { contracts } = await helen.contracts();
  return { fake, helen, contract: contracts.at(-1) as Contract, contracts };
}
const total = (rows: { values: Record<string, number | null> }[]) => Math.round(rows.reduce((sum, r) => sum + (r.values["electricity"] ?? 0), 0) * 100) / 100;

describe("reading", () => {
  test("contracts, with their prices", async () => {
    const { contracts } = await signedIn();
    expect(contracts).toHaveLength(2);
    expect(contracts[1]).toEqual({
      id: "5531906",
      meter: METER,
      domain: "electricity",
      starts: "2025-09-01",
      ends: undefined,
      street: "Olematontie 3 A 7",
      products: [
        {
          type: "energy",
          code: "PORSSI25",
          name: "Pörssisähkö",
          prices: [
            { name: "Perusmaksu", price: 4.95, unit: "€/kk", monthly: true },
            { name: "Marginaali", price: 0.39, unit: "snt/kWh", monthly: false },
          ],
        },
      ],
    });
  });

  test("use, in every resolution, in Finnish days", async () => {
    const { helen, contract, fake } = await signedIn();
    const day = { from: "2026-03-10", until: "2026-03-11" };
    const [quarters, hours, days] = [await helen.use(contract, "quarter", day), await helen.use(contract, "hour", day), await helen.use(contract, "day", day)];
    expect([quarters, hours, days].map((s) => [s.rows.length, total(s.rows)])).toEqual([[96, 12.48], [24, 12.48], [1, 12.48]]);
    expect(quarters.units["electricity"]).toBe("kWh");
    const months = await helen.use(contract, "month", { from: "2023-05-01", until: "2026-04-01" });
    expect(months.rows).toHaveLength(35);
    expect(fake.requests.at(-1)?.url.searchParams.get("start")).toBe("2023-04-30T21:00:00.000Z");
    // The day the clocks change has 23 hours, and nothing there yet
    const short = await helen.use(contract, "hour", { from: "2026-03-29", until: "2026-03-30" });
    expect(short.rows).toHaveLength(23);
    expect(short.rows.every((r) => r.values["electricity"] === null)).toBe(true);
  });

  test("costs and exchange prices", async () => {
    const { helen, contract } = await signedIn();
    expect((await helen.costs(contract, "month", { from: "2026-01-01", until: "2026-03-01" })).rows.map((r) => r.values["electricity_energy_cost_vat"])).toEqual([21.37, 22.37]);
    expect((await helen.exchangePrices({ from: "2026-03-17", until: "2026-03-18" })).rows).toHaveLength(96);
  });

  test("a time before the first contract is said, and isn't a refusal", async () => {
    const { helen, contract } = await signedIn();
    await expect(helen.use(contract, "day", { from: "2020-01-01", until: "2020-02-01" })).rejects.toMatchObject({ problem: "no-contract" });
    expect((await helen.use(contract, "day", { from: "2026-03-10", until: "2026-03-11" })).rows).toHaveLength(1);
  });

  test("the grid's meter by its own channel, and values that Helen dropped are an error", async () => {
    const fake = new FakeHelen();
    for (const c of fake.contracts) c.domain = "electricity-transfer";
    const { helen, contract } = await signedIn(fake);
    expect((await helen.use(contract, "day", { from: "2026-03-10", until: "2026-03-11" })).rows[0]?.values["electricity_transfer"]).toBeCloseTo(12.48);
    await expect(helen.use(contract, "month", { from: "2022-01-01", until: "2026-03-01" })).rejects.toMatchObject({ problem: "unexpected" });
  });

  test("only reads: what isn't a sign-in or a renewal is a GET", async () => {
    const { fake, helen, contract } = await signedIn();
    await helen.costs(contract, "day", { from: "2026-03-10", until: "2026-03-11" });
    await helen.session.renew();
    expect(fake.requests.filter((r) => r.method === "POST").map((r) => r.url.pathname)).toEqual(["/uas/oauth2/authorization", "/uas/authn/view", "/v28/refresh"]);
  });

  test("an answer that isn't as we know it is an error, never an empty list", () => {
    for (const answer of [null, [], {}, { contracts: null }, { contracts: ["x"] }]) expect(() => readContracts(answer)).toThrow(/this program knows/);
    for (const answer of [null, {}, { series: {} }, { series: [{ start: "x", stop: "y", electricity: 1 }] }]) expect(() => readSeries(answer, ["electricity"])).toThrow(/this program knows/);
    const row = { start: "2026-01-01T00:00:00Z", stop: "2026-01-01T01:00:00Z" };
    for (const answer of [{ series: [] }, { series: [{ ...row, other: 1 }] }, { series: [{ ...row, electricity: null }], missing_series: ["electricity"] }]) expect(() => readSeries(answer, ["electricity"])).toThrow(/without the values/);
    expect(readContracts({ contracts: [], failed_sources: ["x"] })).toEqual({ contracts: [], incomplete: true });
    // One odd contract doesn't hide the others
    expect(readContracts({ contracts: [{ domain: "heat" }, { domain: "electricity", gsrn: 64, start_date: "2025-01-01T00:00:00" }] }).contracts.map((c) => [c.meter, c.starts])).toEqual([["", undefined], ["64", "2025-01-01"]]);
  });
});

test("Finnish days begin at Finnish midnight, summer and winter", () => {
  const utc = (day: string) => new Date(startOf(day)).toISOString();
  expect(["2026-01-10", "2026-03-29", "2026-03-30", "2026-10-25", "2026-10-26"].map(utc)).toEqual(["2026-01-09T22:00:00.000Z", "2026-03-28T22:00:00.000Z", "2026-03-29T21:00:00.000Z", "2026-10-24T21:00:00.000Z", "2026-10-25T22:00:00.000Z"]);
  expect(dayOf(Date.parse("2026-01-31T22:00:00Z"))).toBe("2026-02-01");
  expect([addDays("2026-02-28", 1), firstOfMonth("2026-01-31", -1), firstOfMonth("2026-12-05", 1)]).toEqual(["2026-03-01", "2025-12-01", "2027-01-01"]);
  expect(() => startOf("2026-1-1")).toThrow(RangeError);
});
