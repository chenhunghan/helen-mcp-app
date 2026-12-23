import { describe, expect, test } from "vitest";
import { readContracts, readSeries, type Contract } from "../src/helen/answers.ts";
import { Helen } from "../src/helen/client.ts";
import { Session } from "../src/helen/session.ts";
import { addDays, dayOf, firstOfMonth, hourOf, startOf } from "../src/helen/time.ts";
import { FakeHelen, METER, PERSON, contract as made } from "./emulator/helen.ts";
import { VAT, averageSpot, purchasedSpot, quartersOf, sum, used } from "./emulator/meter.ts";

async function signedIn(fake = new FakeHelen()) {
  const helen = new Helen(new Session({ send: fake.send, wait: fake.wait, now: fake.now, userAgent: "helen-mcp-app/test" }), fake.now);
  await helen.session.signIn(PERSON);
  const { contracts } = await helen.contracts();
  return { fake, helen, contract: contracts[1] as Contract, contracts };
}
const total = (rows: { values: Record<string, number | null> }[]) => Math.round(rows.reduce((sum, r) => sum + (r.values["electricity"] ?? 0), 0) * 100) / 100;

describe("reading", () => {
  test("contracts, with their prices", async () => {
    const { contracts } = await signedIn();
    expect(contracts.map((c) => [c.domain, c.starts, c.ends])).toEqual([["electricity", "2023-05-16", "2025-09-01"], ["electricity", "2025-09-01", undefined], ["electricity-transfer", "2023-05-16", undefined]]);
    expect(contracts[1]).toEqual({
      meter: METER,
      domain: "electricity",
      starts: "2025-09-01",
      street: "Olematontie 3 A 7",
      grid: "Turku Energia Sähköverkot Oy",
      products: [
        {
          type: "energy",
          kinds: ["spot-electricity"],
          name: "Pörssisähkö",
          prices: [
            { name: "Perusmaksu", price: 4.95, unit: "€/month", monthly: true },
            { name: "Marginaali", price: 0.39, unit: "c/kWh", monthly: false },
          ],
        },
      ],
    });
  });

  test("a price to come, a contract to come, and no price that isn't one", () => {
    const now = Date.parse("2026-03-17T10:00:00Z");
    const c = made({ id: 1, code: "A", name: "Sähkö", starts: "2025-01-01", ends: "2026-06-01", prices: [["Perusmaksu", 5, "€/kk"], ["Energia", 8, "snt/kWh"], ["Muu", 1, "€/kk"]] });
    const [fee, energy, other] = c.products[0]!.components;
    const later = (price: number, start_date: string, status = "valid") => ({ ...fee!.prices[0]!, price, start_date, end_date: null, status });
    fee!.prices.push(later(7, "2026-08-31T21:00:00Z"), later(6, "2026-04-30T21:00:00Z"));
    energy!.prices.push(later(9, "2026-04-30T21:00:00Z", "prediction"));
    other!.is_valid_price = false;
    c.attributes.contract_renewal = { contract_id: 2, name: "Uusi", start_date: "2026-06-01T00:00:00", end_date: null, old_contract_end_date: "2026-06-01T00:00:00" };
    c.fixed_term_end_date = "2026-06-01T00:00:00";
    const [read] = readContracts({ contracts: [c], failed_sources: [] }, now).contracts;
    expect(read?.products[0]?.prices).toEqual([
      { name: "Perusmaksu", price: 5, unit: "€/month", monthly: true, next: { price: 6, from: "2026-05-01" } },
      { name: "Energia", price: 8, unit: "c/kWh", monthly: false },
    ]);
    expect(read).toMatchObject({ ends: "2026-06-01", fixedUntil: "2026-06-01", next: { name: "Uusi", starts: "2026-06-01" } });
  });

  test("use, in every resolution, in Finnish days", async () => {
    const { helen, contract, fake } = await signedIn();
    const day = { from: "2026-03-10", until: "2026-03-11" };
    const [quarters, hours, days] = [await helen.use(contract, "quarter", day), await helen.use(contract, "hour", day), await helen.use(contract, "day", day)];
    const all = used(quartersOf("2026-03-10"));
    expect([quarters, hours, days].map((s) => [s.rows.length, total(s.rows)])).toEqual([[96, all], [24, all], [1, all]]);
    expect(quarters.units["electricity"]).toBe("kWh");
    expect(days.rows[0]?.values["purchased_electricity_spot_prices_vat"]).toBeCloseTo(purchasedSpot(quartersOf("2026-03-10")) * VAT);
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
    const [day] = (await helen.costs(contract, "day", { from: "2026-03-10", until: "2026-03-11" })).rows;
    const quarters = quartersOf("2026-03-10");
    expect(day?.values["electricity_energy_cost_vat"]).toBeCloseTo(sum(quarters.map((q) => (q.kWh * (0.39 + q.spot * VAT)) / 100)));
    expect(day?.values["electricity_spot_prices"]).toBeCloseTo(averageSpot(quarters));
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
    expect((await helen.use(contract, "day", { from: "2026-03-10", until: "2026-03-11" })).rows[0]?.values["electricity_transfer"]).toBeCloseTo(used(quartersOf("2026-03-10")));
    await expect(helen.use(contract, "month", { from: "2022-01-01", until: "2026-04-01" })).rejects.toMatchObject({ problem: "unexpected" });
  });

  test("only reads: what isn't a sign-in or a renewal is a GET", async () => {
    const { fake, helen, contract } = await signedIn();
    await helen.costs(contract, "day", { from: "2026-03-10", until: "2026-03-11" });
    await helen.session.renew();
    expect(fake.requests.filter((r) => r.method === "POST").map((r) => r.url.pathname)).toEqual(["/uas/oauth2/authorization", "/uas/authn/3f1c-77-4b-9a-c2/submit", "/v28/refresh"]);
  });

  test("an answer that isn't as we know it is an error, never an empty list", () => {
    for (const answer of [null, [], {}, { contracts: null }, { contracts: ["x"] }]) expect(() => readContracts(answer, 0)).toThrow(/this program knows/);
    for (const answer of [null, {}, { series: {} }, { series: [{ start: "x", stop: "y", electricity: 1 }] }]) expect(() => readSeries(answer, ["electricity"])).toThrow(/this program knows/);
    const row = { start: "2026-01-01T00:00:00Z", stop: "2026-01-01T01:00:00Z" };
    for (const answer of [{ series: [] }, { series: [{ ...row, other: 1 }] }, { series: [{ ...row, electricity: null }], missing_series: ["electricity"] }]) expect(() => readSeries(answer, ["electricity"])).toThrow(/without the values/);
    expect(readContracts({ contracts: [], failed_sources: ["x"] }, 0)).toEqual({ contracts: [], incomplete: true });
    // One odd contract doesn't hide the others
    expect(readContracts({ contracts: [{ domain: "heat" }, { domain: "electricity", gsrn: 64, start_date: "2025-01-01T00:00:00" }] }, 0).contracts.map((c) => [c.meter, c.starts])).toEqual([["", undefined], ["64", "2025-01-01"]]);
  });
});

test("Finnish days begin at Finnish midnight, summer and winter", () => {
  const utc = (day: string) => new Date(startOf(day)).toISOString();
  expect(["2026-01-10", "2026-03-29", "2026-03-30", "2026-10-25", "2026-10-26"].map(utc)).toEqual(["2026-01-09T22:00:00.000Z", "2026-03-28T22:00:00.000Z", "2026-03-29T21:00:00.000Z", "2026-10-24T21:00:00.000Z", "2026-10-25T22:00:00.000Z"]);
  expect(dayOf(Date.parse("2026-01-31T22:00:00Z"))).toBe("2026-02-01");
  expect([addDays("2026-02-28", 1), firstOfMonth("2026-01-31", -1), firstOfMonth("2026-12-05", 1)]).toEqual(["2026-03-01", "2025-12-01", "2027-01-01"]);
  expect(() => startOf("2026-1-1")).toThrow(RangeError);
  // Before and after the clocks change, on that very day
  expect(["2026-03-29T00:59:00Z", "2026-03-29T01:00:00Z", "2026-10-25T00:30:00Z", "2026-10-25T01:30:00Z", "2026-07-01T21:00:00Z"].map((at) => hourOf(Date.parse(at)))).toEqual([2, 4, 3, 3, 0]);
});
