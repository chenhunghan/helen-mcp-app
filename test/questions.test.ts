import { describe, expect, test } from "vitest";
import { earlier, isDay, periodText, spanOf } from "../src/periods.ts";
import type { Question } from "../src/questions.ts";
import { addDays, dayOf, startOf } from "../src/helen/time.ts";
import { FakeHelen, METER, SECRET, contract } from "./emulator/helen.ts";
import { VAT, averageSpot, purchasedSpot, quartersIn, quartersOf, sum, used, type Quarter } from "./emulator/meter.ts";
import { Office } from "./support/desk.ts";

/** Tuesday 17 March 2026, 12:20 in Finland. The newest reading is from Monday. */
const TODAY = "2026-03-17";
const say = async (question: Question, prepare?: (helen: FakeHelen) => void) => (await Office.open(prepare)).say(question);
/** The meter's own quarters, from the first day to the last */
const between = (first: string, last: string): Quarter[] => quartersIn(startOf(first), startOf(addDays(last, 1)));
const kWh = (first: string, last: string): number => used(between(first, last));
const rounded = (value: number): string => `${value.toFixed(value < 99.95 ? 1 : 0)} kWh`;

describe("use", () => {
  test("the last 30 days, with how much a day", async () => {
    const text = await say({ ask: "use" });
    const all = kWh("2026-02-15", "2026-03-16");
    expect(text).toContain(`Electricity use, 15 Feb - 16 Mar 2026: ${rounded(all)}, ${(all / 30).toFixed(1)} a day`);
    expect(text).not.toContain("Not complete");
    expect(text).toMatch(/Most in a day: Sun 15 Feb, 20\.9 kWh\. Least: Mon 16 Mar, 14\.7 kWh\./);
  });

  test("a month that isn't over, compared with as many days of the one before", async () => {
    const text = await say({ ask: "use", period: "this_month", compare: "before" });
    const [now, before] = [kWh("2026-03-01", "2026-03-16"), kWh("2026-02-01", "2026-02-16")];
    expect(text).toContain(`1-16 Mar 2026: ${rounded(now)}`);
    expect(text).toContain("Not complete: the newest reading is from Mon 16 Mar.");
    expect(text).toContain(`Compared with 1-16 Feb 2026: ${rounded(before)}`);
    expect(text).toContain(`Now it's ${Math.round((1 - now / before) * 100)}% less a day.`);
  });

  test("compares by the day, since months aren't as long as each other", async () => {
    const text = await say({ ask: "use", period: "last_month", compare: "before" });
    const [february, january] = [kWh("2026-02-01", "2026-02-28") / 28, kWh("2026-01-01", "2026-01-31") / 31];
    expect(text).toContain(`Now it's ${Math.round((1 - february / january) * 100)}% less a day.`);
    expect(await say({ ask: "use", period: "last_month", compare: "year_before" })).toContain("Compared with February 2025: 493 kWh");
  });

  test("by day, week, month and day of the week", async () => {
    const office = await Office.open();
    const days = await office.say({ ask: "use", period: "last_week", by: "day" });
    expect(days.split("\n").slice(1)).toHaveLength(7);
    expect(days).toContain(`Sat 14 Mar: ${rounded(used(quartersOf("2026-03-14")))}, 1.1 °C`);
    const weeks = await office.say({ ask: "use", from: "2026-01-10", to: "2026-03-10", by: "week" });
    expect(weeks).toMatch(/Week from 5 Jan 2026: .* \(2 days\)\nWeek from 12 Jan 2026: [^(]*\n/);
    const months = await office.say({ ask: "use", period: "last_12_months", by: "month" });
    expect(months.split("\n").slice(1)).toHaveLength(12);
    expect(months).toContain(`Dec 2025: ${rounded(kWh("2025-12-01", "2025-12-31"))}`);
    const week = await office.say({ ask: "use", period: "last_7_days", by: "weekday" });
    expect(week).toContain(`Mon ${used(quartersOf("2026-03-16")).toFixed(1)}, Tue ${used(quartersOf("2026-03-10")).toFixed(1)}, Wed`);
  });

  test("by the hour, on an average day", async () => {
    const text = await say({ ask: "use", period: "last_7_days", by: "hour" });
    const quarters = between("2026-03-10", "2026-03-16");
    const at = (from: number, until: number) => sum(quarters.filter((q) => q.hour >= from && q.hour < until).map((q) => q.kWh));
    expect(text).toContain(`7 days with readings: ${(at(0, 24) / 7).toFixed(1)} kWh on an average day.`);
    expect(text).toContain(`07 ${(at(7, 8) / 7).toFixed(2)}, `);
    expect(text).toContain(`7-17 ${Math.round((at(7, 17) / at(0, 24)) * 100)}%, 17-22 ${Math.round((at(17, 22) / at(0, 24)) * 100)}%`);
    expect(text).toMatch(/Most in the hours that begin at (17|18|19|20), (17|18|19|20), (17|18|19|20)\./);
    expect(text.split("Average kWh")[1]!.match(/\d\d \d\.\d\d/g)).toHaveLength(24);
  });

  test("a season by the hour takes a month at a time, and leaves out no day", async () => {
    const office = await Office.open();
    const text = await office.say({ ask: "use", from: "2025-12-07", to: "2026-03-16", by: "hour" });
    expect(text).toContain(`100 days with readings: ${(kWh("2025-12-07", "2026-03-16") / 100).toFixed(1)} kWh on an average day`);
    expect(office.paths.filter((p) => p.endsWith("/electricity"))).toHaveLength(4);
    expect(await office.say({ ask: "use", from: "2025-12-06", to: "2026-03-16", by: "hour" })).toMatch(/^unclear: By the hour, ask for at most 100 days/);
  });

  test("days with 23 and 25 hours count as the days they are", async () => {
    for (const [day, now] of [["2025-10-26", "2025-10-28T10:00:00Z"], ["2026-03-29", "2026-03-31T10:00:00Z"]] as const) {
      const quarters = quartersOf(day);
      expect(quarters).toHaveLength(day === "2025-10-26" ? 100 : 92);
      const office = await Office.open((helen) => void (helen.clock = Date.parse(now)));
      const question = { ask: "use", from: day, to: day } as const;
      expect(await office.say(question)).toContain(`: ${rounded(used(quarters))}, `);
      expect(await office.say({ ...question, by: "hour" })).toContain(`1 days with readings: ${used(quarters).toFixed(1)} kWh`);
      expect(office.helen.requests.at(-1)!.url.searchParams.get("start")).toBe(new Date(startOf(day)).toISOString());
    }
  });

  test("each hour's average is of the times it was there: 03 comes twice in October, and never on one day in March", async () => {
    const each = (text: string) => new Map([...text.split("in the hour from: ")[1]!.matchAll(/(\d\d) (\d+\.\d\d|-)/g)].map((m) => [Number(m[1]), m[2]!]));
    for (const [from, to, now] of [["2025-10-26", "2025-10-26", "2025-10-28T10:00:00Z"], ["2025-10-20", "2025-10-26", "2025-10-28T10:00:00Z"], ["2026-03-29", "2026-03-29", "2026-03-31T10:00:00Z"], ["2026-03-23", "2026-03-29", "2026-03-31T10:00:00Z"]] as const) {
      const text = await say({ ask: "use", from, to, by: "hour" }, (helen) => void (helen.clock = Date.parse(now)));
      const hours = Array.from({ length: 24 }, (_, hour) => between(from, to).filter((q) => q.hour === hour));
      expect([...each(text)], from).toEqual(hours.map((own, hour) => [hour, own.length ? (used(own) / (own.length / 4)).toFixed(2) : "-"]));
    }
  });

  test("an hour that wasn't read doesn't lower that hour's average", async () => {
    const office = await Office.open();
    // Sunday's meter was read only until noon
    office.rewrite("resolution=hour", (row) => void (Date.parse(row.start) >= Date.parse("2026-03-15T10:00:00Z") && (row["electricity"] = null)));
    const text = await office.say({ ask: "use", from: "2026-03-14", to: "2026-03-15", by: "hour" });
    const saturday = (hour: number) => used(quartersOf("2026-03-14").filter((q) => q.hour === hour)).toFixed(2);
    expect(text).toContain(`18 ${saturday(18)}, 19 ${saturday(19)}, 20 ${saturday(20)}, `);
    expect(text).toMatch(/Most in the hours that begin at (17|18|19|20), (17|18|19|20), (17|18|19|20)\./);
  });

  test("days without a reading are said, never counted as nothing used", async () => {
    const text = await say({ ask: "use", period: "last_7_days", by: "day" }, (helen) => {
      helen.unread = ["2026-03-12"];
      helen.delay = 3;
    });
    const read = ["2026-03-10", "2026-03-11", "2026-03-13", "2026-03-14"].map((day) => used(quartersOf(day)));
    expect(text).toContain(`${rounded(sum(read))}, ${(sum(read) / 4).toFixed(1)} a day`);
    expect(text).toContain("Not complete: the newest reading is from Sat 14 Mar.");
    expect(text).toContain("1 days in between have no reading and aren't counted, so the real use is higher.");
    expect(text).toContain("Thu 12 Mar: no reading");
    expect(text).not.toContain("Sun 15 Mar:");
  });

  test("a time without readings is said, and why", async () => {
    expect(await say({ ask: "use", period: "yesterday" }, (helen) => void (helen.delay = 2))).toBe("No readings for Mon 16 Mar 2026. A day can usually be read the next day, sometimes later: ask for last_7_days by day.");
    expect(await say({ ask: "use", from: "2020-01-01", to: "2020-12-31" })).toBe("No readings for 2020. Helen's first contract there began on 16 May 2023.");
    expect(await say({ ask: "use", period: "last_month", compare: "year_before" }, (helen) => void (helen.contracts = helen.contracts.slice(1, 2)))).toContain("Nothing to compare with: no readings for February 2025.");
    // A part of the time to compare with
    expect(await say({ ask: "use", from: "2024-05-01", to: "2024-05-31", compare: "year_before" })).toContain("Only 16 of its 31 days have a reading.");
  });

  test("today can't be read, and the future neither", async () => {
    const first = (helen: FakeHelen) => void (helen.clock = Date.parse("2026-03-01T10:00:00Z"));
    expect(await say({ ask: "use", period: "this_month" }, first)).toMatch(/^unclear: That began today/);
    expect(await say({ ask: "use", from: "2026-03-17" })).toMatch(/^unclear: That time hasn't been yet/);
  });

  test("many years, with only the days there were", async () => {
    const office = await Office.open();
    const years = await office.say({ ask: "use", from: "2023-01-01", by: "year" });
    const all = kWh("2023-05-16", "2026-03-16");
    expect(years).toContain(`1 Jan 2023 - 16 Mar 2026: ${rounded(all)}, ${(all / 1036).toFixed(1)} a day`);
    expect(years).toContain("There are no readings before 16 May 2023.");
    expect(years).toContain(`2023: ${rounded(kWh("2023-05-16", "2023-12-31"))}, 11.0 a day`);
    expect(years).toMatch(/2026: .* \(75 days\)$/);
    expect(years).not.toContain("Not complete");
    // A day of another year is said with its year
    expect(await office.say({ ask: "use", from: "2023-01-01" })).toMatch(/Most in a day: \w{3} \d+ \w{3} 202[345], .*\. Least: \w{3} \d+ \w{3} 202[345], /);
    // Any first and last day will do
    expect(await office.say({ ask: "use", from: "2023-06-15", by: "month" })).toContain(`Jun 2023: ${rounded(kWh("2023-06-15", "2023-06-30"))}`);
    expect(await office.say({ ask: "use", from: "2023-06-15", by: "weekday" })).toMatch(/Average kWh by the day of the week: Mon /);
  });

  test("years ago are asked for by the day too, in few requests, and at most ten years", async () => {
    const office = await Office.open((helen) => void (helen.contracts = [contract({ id: 1, code: "K", name: "Kauan", starts: "2014-01-01", prices: [["Energia", 8, "snt/kWh"]] })]));
    const asked = async (question: Question) => {
      office.helen.requests = [];
      const text = await office.say(question);
      const times = office.helen.requests.filter((r) => r.url.pathname.endsWith("/electricity")).map(({ url }) => {
        expect(url.searchParams.get("resolution")).toBe("day");
        return ["start", "stop"].map((name) => dayOf(Date.parse(url.searchParams.get(name)!)));
      });
      return { text, times };
    };
    const ten = await asked({ ask: "use", from: "2016-03-17", by: "year" });
    expect(ten.text).toContain(`17 Mar 2016 - 16 Mar 2026: ${rounded(kWh("2016-03-17", "2026-03-16"))}`);
    expect(ten.times).toHaveLength(3);
    // No day is left out or asked for twice, also when it's compared
    const nine = await asked({ ask: "use", from: "2017-03-17", compare: "year_before" });
    expect(nine.text).toContain(`Compared with 17 Mar 2016 - 16 Mar 2025: ${rounded(kWh("2016-03-17", "2025-03-16"))}`);
    for (const { times } of [ten, nine]) {
      expect(times[0]![0]).toBe("2016-03-17");
      expect(times.at(-1)![1]).toBe(TODAY);
      times.forEach(([from, until], i) => {
        expect((Date.parse(until!) - Date.parse(from!)) / 86_400_000).toBeLessThanOrEqual(1400);
        if (i) expect(from).toBe(times[i - 1]![1]);
      });
    }
    for (const question of [{ ask: "use", from: "2015-01-01" }, { ask: "use", from: "2016-03-17", compare: "year_before" }, { ask: "use", from: "2020-01-01", compare: "before" }] as const) {
      expect(await asked(question)).toEqual({ text: expect.stringMatching(/^unclear: Ask for at most ten years at a time/), times: [] });
    }
    // Nor is Helen asked for what would be too many lines
    expect(await asked({ ask: "use", from: "2017-01-01", by: "week" })).toEqual({ text: expect.stringMatching(/^unclear: That would be 482 lines/), times: [] });
    expect(await asked({ ask: "use", period: "last_12_months", by: "day" })).toEqual({ text: expect.stringMatching(/^unclear: That would be 365 lines/), times: [] });
  });

  test("over years too, days without a reading are said, and don't lower the average", async () => {
    const july = Array.from({ length: 20 }, (_, i) => addDays("2025-07-05", i));
    const office = await Office.open((helen) => {
      helen.clock = Date.parse("2026-03-02T10:00:00Z");
      helen.delay = 4;
      helen.unread = july;
    });
    const text = await office.say({ ask: "use", from: "2023-12-01", to: "2026-02-28", by: "month" });
    expect(text).toContain("Not complete: the newest reading is from Thu 26 Feb.");
    expect(text).toContain("20 days in between have no reading and aren't counted");
    const read = kWh("2025-07-01", "2025-07-31") - kWh("2025-07-05", "2025-07-24");
    expect(text).toMatch(new RegExp(`Jul 2025: ${rounded(read)}, ${(read / 11).toFixed(1)} a day, .* \\(11 days\\)`));
  });

  test("years compared with the same days a year earlier, or with as many days before them", async () => {
    const office = await Office.open();
    // Until 16 March, not until the month's end
    const earlier = kWh("2023-05-16", "2025-03-16");
    const text = await office.say({ ask: "use", from: "2024-01-01", compare: "year_before" });
    expect(text).toContain(`Compared with 1 Jan 2023 - 16 Mar 2025: ${rounded(earlier)}, ${(earlier / 671).toFixed(1)} a day`);
    expect(text).toContain(`Now it's ${Math.round((kWh("2024-01-01", "2026-03-16") / 806 / (earlier / 671) - 1) * 100)}% more a day.`);
    expect(await office.say({ ask: "use", from: "2023-10-01", compare: "before" })).toContain(`Compared with 16 Apr 2021 - 30 Sep 2023: ${rounded(kWh("2023-05-16", "2023-09-30"))}`);
  });

  test("what's compared is asked for once when the two times touch, and alone when they don't", async () => {
    const office = await Office.open();
    const reads = async (question: Question) => {
      office.helen.requests = [];
      await office.say(question);
      return office.paths.filter((p) => p.endsWith("/electricity")).length;
    };
    expect(await reads({ ask: "use", period: "last_month", compare: "before" })).toBe(1);
    expect(await reads({ ask: "use", period: "last_12_months", compare: "year_before" })).toBe(1);
    // Eleven months that nobody asked about lie between these
    expect(await reads({ ask: "use", period: "last_month", compare: "year_before" })).toBe(2);
    expect(await reads({ ask: "use", period: "this_month", compare: "before" })).toBe(2);
  });
});

describe("homes", () => {
  const cottage = (more: Partial<Parameters<typeof contract>[0]> = {}) => contract({ id: 7, code: "M", name: "Mökkisähkö", starts: "2024-01-01", meter: "643007570000000001", street: "Rantapolku 9", prices: [["Energia", 8, "snt/kWh"]], ...more });

  test("the one with a contract now is meant, and others by a part of the street", async () => {
    const moved = await Office.open((helen) => helen.contracts.push(cottage({ ends: "2025-01-01" })));
    expect(await moved.say({ ask: "use" })).toMatch(/^Electricity use at Olematontie 3 A 7, /);
    expect(await moved.say({ ask: "use", place: "rantapolku", from: "2024-06-01", to: "2024-06-30" })).toMatch(/^Electricity use at Rantapolku 9, June 2024/);
    expect(moved.helen.requests.at(-1)!.url.pathname).toContain("643007570000000001");
    expect(await moved.say({ ask: "use", place: "Kalle" })).toBe("unclear: There's no such home. These are: Olematontie 3 A 7; Rantapolku 9.");
  });

  test("with two now, the person is asked which", async () => {
    const both = await Office.open((helen) => helen.contracts.push(cottage()));
    for (const question of [{ ask: "use" }, { ask: "cost" }] as const) expect(await both.say(question)).toMatch(/^unclear: There are several homes\. .*Olematontie 3 A 7; Rantapolku 9\.$/);
    expect(await both.say({ ask: "cost", place: "Olematon" })).toMatch(/^Cost of electricity at Olematontie 3 A 7,/);
    expect(await both.say({ ask: "contract" })).toMatch(/Olematontie 3 A 7:\n[^]*Rantapolku 9:\nElectricity: "Mökkisähkö"/);
  });

  test("the one whose street was given in full is meant, though another begins with the same", async () => {
    const office = await Office.open((helen) => helen.contracts.push(cottage({ street: "Olematontie 3 A 70" })));
    const listed = /in place: (.*)\.$/.exec(await office.say({ ask: "use" }))![1]!.split("; ");
    expect(listed).toEqual(["Olematontie 3 A 7", "Olematontie 3 A 70"]);
    for (const place of [...listed, " olematontie  3 a 7"]) expect((await office.say({ ask: "use", place })).toLowerCase()).toContain(`electricity use at ${place.trim().toLowerCase().replace("  ", " ")},`);
    // A part that fits both is still asked about
    expect(await office.say({ ask: "use", place: "Olematontie 3" })).toMatch(/^unclear: There are several homes/);
  });

  test("where Helen has only the grid transfer, use is read by the grid's own meter, and there are no costs", async () => {
    const office = await Office.open((helen) => void (helen.contracts = helen.contracts.slice(2)));
    expect(await office.say({ ask: "use", period: "last_month" })).toContain(rounded(kWh("2026-02-01", "2026-02-28")));
    expect(office.helen.requests.at(-1)!.url.searchParams.get("channel")).toBe("osv");
    expect(await office.say({ ask: "cost" })).toMatch(/^unclear: Helen has only the grid transfer there, and another company sells the electricity/);
  });

  test("a list that Helen couldn't read as a whole is said in each answer, with the street that it's for", async () => {
    const partly = "Helen couldn't read all of its own systems, so a home or a contract may be missing here.";
    const all = [...new FakeHelen().contracts, cottage()];
    const asked = async (left: typeof all, question: Question) => {
      const office = await Office.open((helen) => void (helen.contracts = all));
      office.helen.instead = (url) => (url.pathname.endsWith("/list") ? { status: 200, type: "application/json", body: JSON.stringify({ contracts: left, failed_sources: ["x"] }) } : undefined);
      return office.say(question);
    };
    // The other home is missing, so nobody was asked which one
    const only = [all[3]!];
    for (const question of [{ ask: "use", period: "last_month" }, { ask: "use", period: "last_7_days", by: "hour" }, { ask: "use", from: "2020-01-01", to: "2020-12-31" }, { ask: "cost" }] as const) {
      const text = await asked(only, question);
      expect(text).toContain(" at Rantapolku 9");
      expect(text.endsWith(partly), text).toBe(true);
    }
    expect((await asked(only, { ask: "prices" })).endsWith(partly)).toBe(true);
    // The contract for electricity is missing: nobody knows who sells it then
    expect(await asked([all[2]!], { ask: "cost" })).toBe(`unclear: Helen's list has only the grid transfer at Olematontie 3 A 7. ${partly}`);
    expect(await asked([], { ask: "use" })).toBe(`unclear: Helen's list has no contract for electricity in this account. ${partly}`);
    expect(await asked(all, { ask: "cost" })).toBe(`unclear: There are several homes. Ask the user which one, and give it in place: Olematontie 3 A 7; Rantapolku 9. ${partly}`);
    expect(await asked(only, { ask: "use", place: "Olematontie" })).toBe(`unclear: There's no such home. These are: Rantapolku 9. ${partly}`);
  });

  test("costs are told for the time when Helen sold the electricity, also after another company took over", async () => {
    const ended = (day: string) => (helen: FakeHelen) => void (helen.contracts = [contract({ id: 1, code: "P", name: "Perussähkö", starts: "2023-05-16", ends: day, prices: [["Perusmaksu", 4.95, "€/kk"], ["Energia", 9.11, "snt/kWh"]] }), helen.contracts[2]!]);
    const cost = (question: Omit<Extract<Question, { ask: "cost" }>, "ask">, day = "2025-07-01") => say({ ask: "cost", ...question }, ended(day));
    const half = await cost({ from: "2025-01", to: "2025-06" });
    expect(half).toMatch(new RegExp(`\\nTogether €[\\d.]+ for ${rounded(kWh("2025-01-01", "2025-06-30"))}\\.\\n`));
    // What another company sold is in no line and in no sum
    const year = await cost({ period: "last_year" });
    expect(year.match(/^\w{3} 2025: €/gm)).toHaveLength(6);
    expect(/Together .*/.exec(year)![0]).toBe(/Together .*/.exec(half)![0]);
    // Not even when it began in the middle of a month
    const middle = await cost({ from: "2025-05", to: "2025-06" }, "2025-06-15");
    expect(middle).toMatch(new RegExp(`\\nJun 2025: .*\\(${rounded(kWh("2025-06-01", "2025-06-14"))} at 9\\.11 c\\)`));
    expect(middle).not.toContain("Not complete");
    // It's asked for as Helen's own electricity
    const office = await Office.open(ended("2025-07-01"));
    await office.say({ ask: "cost", period: "last_year" });
    expect(office.helen.requests.slice(1).map((r) => r.url.searchParams.get("channel"))).toEqual(["oh", "oh"]);
    // Whatever Helen gives for the time after it isn't its own
    office.rewrite("/electricity-costs?", (row) => void (Date.parse(row.start) >= startOf("2025-07-01") && (row["electricity_energy_cost_vat"] = 9)));
    expect(await office.say({ ask: "cost", period: "last_year" })).toBe(year);
    // Since then nobody here knows
    for (const question of [{}, { period: "last_month" }, { from: "2025-07", to: "2025-12" }] as const) expect(await cost(question)).toMatch(/^unclear: Helen has only the grid transfer there, and another company sells the electricity/);
    // This month too, if it was Helen's until the 5th
    expect(await cost({}, "2026-03-06")).toMatch(new RegExp(`\\nMar 2026 so far: .*\\(${rounded(kWh("2026-03-01", "2026-03-05"))} at 9\\.11 c\\)`));
  });

  test("an account without any is said", async () => {
    const office = await Office.open((helen) => void (helen.contracts = [cottage({ domain: "heat" })]));
    expect(await office.say({ ask: "use" })).toBe("unclear: Helen's list has no contract for electricity in this account.");
    expect(await office.say({ ask: "contract" })).toBe("There are other contracts too, which this server doesn't read: heat.");
  });
});

describe("costs", () => {
  /** With tax, by the invented contracts: a fixed price until September 2025, and the exchange's after it */
  const energy = (q: Quarter) => (q.kWh * (dayOf(q.at) < "2025-09-01" ? 9.11 : 0.39 + q.spot * VAT)) / 100;
  const euros = (value: number) => `€${value.toFixed(2)}`;

  test("this month so far, with the one before, and an estimate of all of it", async () => {
    const office = await Office.open();
    const text = await office.say({ ask: "cost" });
    const quarters = between("2026-03-01", "2026-03-16");
    const sofar = sum(quarters.map(energy));
    expect(text).toContain(`Mar 2026 so far: ${euros(sofar + (4.95 * 16) / 31)} = energy ${euros(sofar)} (${rounded(used(quarters))} at ${((sofar / used(quarters)) * 100).toFixed(2)} c) + monthly fees ${euros((4.95 * 16) / 31)}. Exchange: yours ${(purchasedSpot(quarters) * VAT).toFixed(2)}, average ${(averageSpot(between("2026-03-01", "2026-03-31")) * VAT).toFixed(2)}.`);
    expect(text).toContain("Feb 2026: ");
    expect(text).toContain(`Estimate for all of Mar 2026: about €${Math.round((sofar / 16) * 31 + 4.95)}, if the other days are like the 16 that were read (to Mon 16 Mar). Exchange prices change a lot`);
    expect(text).toContain("In Mar 2026 the energy cost €1.03 more than at exchange prices without a margin (0.39 c/kWh). In an exchange-price contract, that's its margin.");
    expect(text).toContain("not the bill");
    expect(text).toContain("electricity tax) is not included");
    expect(office.paths).toEqual(["GET api.oma.helen.fi/v28/contract/list", ...["electricity-costs", "electricity"].map((what) => `GET api.oma.helen.fi/v28/chart-data/${METER}/${what}`)]);
  });

  test("a month that was asked for and has no reading yet is named, not only the one before it", async () => {
    const cost = async (period: "this_month" | "this_year" | undefined, now: string, { delay = 1, zero = false } = {}) => {
      const office = await Office.open((helen) => void ((helen.clock = Date.parse(now)), (helen.delay = delay)));
      // Whether Helen gives nothing or 0 for days that nobody has read isn't known
      if (zero) office.rewrite("/electricity-costs?", (row) => { for (const name of Object.keys(row)) row[name] ??= 0; });
      return office.say({ ask: "cost", ...(period && { period }) });
    };
    const nothing = (month: string) => `${month}: nothing yet. A day can usually be read the next day, sometimes later.`;
    // At 00:30 and 23:30 in Finland, on 1 January, 1 March and 1 April, and on 1 November, a week after the clocks changed
    for (const [now, last, month] of [
      ["2025-12-31T22:30:00Z", "Dec 2025", "Jan 2026"],
      ["2026-01-01T21:30:00Z", "Dec 2025", "Jan 2026"],
      ["2026-02-28T22:30:00Z", "Feb 2026", "Mar 2026"],
      ["2026-03-01T21:30:00Z", "Feb 2026", "Mar 2026"],
      ["2026-03-31T21:30:00Z", "Mar 2026", "Apr 2026"],
      ["2025-11-01T21:30:00Z", "Oct 2025", "Nov 2025"],
    ] as const) {
      for (const zero of [false, true]) {
        const text = await cost(undefined, now, { zero });
        expect(text, now).toMatch(new RegExp(`\\n${last}: €\\d[^]*\\n${nothing(month)}\\n`));
        expect(text).not.toContain(`${month} so far`);
        expect(text).not.toContain("stimate");
      }
    }
    // The question is the same for the year on its first day, and until the first reading comes
    expect(await cost("this_year", "2026-01-01T08:00:00Z")).toContain(nothing("Jan 2026"));
    expect(await cost("this_month", "2026-03-02T21:30:00Z", { delay: 2 })).toContain(nothing("Mar 2026"));
    // The day after, there's something
    const second = await cost("this_year", "2026-01-01T22:30:00Z");
    expect(second).toMatch(/\nJan 2026 so far: €\d.*\n/);
    expect(second).toContain("if the other days are like the 1 that were read (to Thu 1 Jan)");
    expect(second).not.toContain("nothing yet");
    // Nobody has been asked for this month here
    expect(await say({ ask: "cost", period: "last_month" }, (helen) => void (helen.clock = Date.parse("2026-03-01T08:00:00Z")))).not.toContain("nothing yet");
    // Moved in today: there's nothing at all to show
    const today = await say({ ask: "cost" }, (helen) => {
      helen.clock = Date.parse("2026-03-01T08:00:00Z");
      helen.contracts = [contract({ id: 1, code: "K", name: "K", starts: "2026-03-01", prices: [["Energia", 10, "snt/kWh"]] })];
    });
    expect(today).toBe(nothing("Mar 2026"));
    // The contract's last day was the 1st, and it isn't read yet
    const over = await say({ ask: "cost" }, (helen) => {
      helen.clock = Date.parse("2026-03-02T08:00:00Z");
      helen.delay = 2;
      helen.contracts = [contract({ id: 1, code: "K", name: "K", starts: "2025-03-01", ends: "2026-03-02", prices: [["Energia", 10, "snt/kWh"]] })];
    });
    expect(over).toContain(nothing("Mar 2026"));
  });

  test("what Helen gives no costs for is named, also when that's a part of a month", async () => {
    const since = (day: string) => (helen: FakeHelen) => void (helen.contracts = [contract({ id: 1, code: "K", name: "K", starts: day, prices: [["Energia", 10, "snt/kWh"], ["Perusmaksu", 4.95, "€/kk"]] })]);
    const text = await say({ ask: "cost", period: "last_12_months" }, since("2025-12-10"));
    expect(text.match(/^\w{3} 20\d\d: €/gm)).toHaveLength(3);
    expect(text).toContain("\nHelen has no costs for 1 Mar - 9 Dec 2025.\n");
    // From one year to the next
    expect(await say({ ask: "cost", from: "2025-11", to: "2026-02" }, since("2026-01-08"))).toContain("Helen has no costs for 1 Nov 2025 - 7 Jan 2026.");
    expect(await say({ ask: "cost" }, since("2026-03-10"))).toContain("Helen has no costs for 1-9 Mar 2026.");
    expect(await say({ ask: "cost", period: "last_12_months" })).not.toContain("no costs");
    // On the first day without a contract
    const over = await say({ ask: "cost" }, (helen) => {
      helen.clock = Date.parse("2026-03-01T08:00:00Z");
      helen.contracts = [contract({ id: 1, code: "K", name: "K", starts: "2024-01-01", ends: "2026-03-01", prices: [["Energia", 10, "snt/kWh"]] })];
    });
    expect(over).toMatch(/\nFeb 2026: €.*\nHelen has no costs for Sun 1 Mar 2026\.\n/);
  });

  describe("a value that Helen leaves out", () => {
    /** December to February, with this in January's row in place of what Helen gives */
    const january = async (address: string, values: Record<string, number | null>, question: Question = { ask: "cost", from: "2025-12", to: "2026-02" }) => {
      const office = await Office.open();
      office.rewrite(address, (row) => void (dayOf(Date.parse(row.start)).startsWith("2026-01") && Object.assign(row, values)));
      return office.say(question);
    };
    const COSTS = "/electricity-costs?";
    const USE = `/${METER}/electricity?`;
    const all = kWh("2025-12-01", "2026-02-28");
    const without = all - kWh("2026-01-01", "2026-01-31");
    const more = (text: string) => Number(/the energy cost €([\d.]+) more/.exec(text)![1]);

    test("a whole month: it's named, and in no sum", async () => {
      const text = await january(COSTS, { electricity_energy_cost_vat: null });
      expect(text).not.toContain("Jan 2026:");
      expect(text).toContain("Helen has no costs for Jan 2026.");
      expect(text).toContain(` for ${rounded(without)}.`);
      // Also when it's the only month that was asked for
      expect(await january(COSTS, { electricity_energy_cost_vat: null }, { ask: "cost", from: "2026-01", to: "2026-01" })).toMatch(/\nDec 2025: €.*\nHelen has no costs for Jan 2026\.\n/);
    });

    test("the monthly fees", async () => {
      const text = await january(COSTS, { electricity_energy_fixed_cost_vat: null });
      expect(text).toMatch(/\nJan 2026: €78\.33 = energy €78\.33 \(557 kWh at 14\.06 c\), without monthly fees, which Helen doesn't give\. Exchange/);
      expect(text).toContain(`Together €225.69 for ${rounded(all)}, without the fees that Helen doesn't give.`);
    });

    test("the use", async () => {
      const text = await january(USE, { electricity: null });
      expect(text).toContain("Jan 2026: €83.28 = energy €78.33 (Helen doesn't say for how much) + monthly fees €4.95.");
      expect(text).toContain("Together €230.64.");
      expect(text).toContain("Without Jan 2026, which can't be compared, the energy cost €3.97 more than at exchange prices");
      expect(text).not.toContain("0.0 kWh");
    });

    test("the exchange's price", async () => {
      const text = await january(COSTS, { purchased_electricity_spot_prices_vat: null });
      expect(text).toContain(`Together €230.64 for ${rounded(all)}.`);
      expect(text).toContain("Without Jan 2026, which can't be compared, the energy cost €3.97 more than at exchange prices");
      expect(more(text)).toBeLessThan(more(await january(COSTS, {})));
    });

    test("isn't a 0 that Helen gives: an empty home that was read", async () => {
      const office = await Office.open();
      const inJanuary = (row: { start: string }) => dayOf(Date.parse(row.start)).startsWith("2026-01");
      office.rewrite(USE, (row) => void (inJanuary(row) && (row["electricity"] = 0)));
      office.rewrite(COSTS, (row) => void (inJanuary(row) && Object.assign(row, { electricity_energy_cost_vat: 0, electricity_energy_fixed_cost_vat: 0, purchased_electricity_spot_prices_vat: null })));
      const text = await office.say({ ask: "cost", from: "2025-12", to: "2026-02" });
      expect(text).toContain("\nJan 2026: €0.00 = energy €0.00 (0.0 kWh) + monthly fees €0.00.\n");
      expect(text).toContain(` for ${rounded(without)}.`);
      expect(text).toContain("In these months the energy cost");
      expect(text).not.toMatch(/no costs|Not complete/);
    });
  });

  describe("the estimate for a month in which a contract begins or ends", () => {
    type Prices = Parameters<typeof contract>[0]["prices"];
    const TEN: Prices = [["Perusmaksu", 6.2, "€/kk"], ["Energia", 10, "snt/kWh"]];
    const ten = (starts: string, ends?: string, prices = TEN) => contract({ id: 1, code: "K", name: "Kiinteä", starts, ...(ends && { ends }), prices });
    const estimate = async (contracts: ReturnType<typeof ten>[], now = "2026-03-17T10:20:00Z") => {
      const text = await say({ ask: "cost" }, (helen) => void ((helen.contracts = contracts), (helen.clock = Date.parse(now))));
      return text.split("\n").at(-2)!;
    };
    /** 10 c/kWh and 0.20 € a day, if the other days are like the ones that were read */
    const about = (first: string, last: string, days: number) => `about €${Math.round((kWh(first, last) / 10 / ((Date.parse(last) - Date.parse(first)) / 86_400_000 + 1) + 0.2) * days)}, if`;

    test("counts the days from its beginning", async () => {
      expect(await estimate([ten("2026-03-10")])).toBe(`Estimate for 10-31 Mar 2026, when Helen sells the electricity: ${about("2026-03-10", "2026-03-16", 22)} the other days are like the 7 that were read (to Mon 16 Mar).`);
    });

    test("counts the days to its end", async () => {
      expect(await estimate([ten("2024-01-01", "2026-03-21")])).toBe(`Estimate for 1-20 Mar 2026, when Helen sells the electricity: ${about("2026-03-01", "2026-03-16", 20)} the other days are like the 16 that were read (to Mon 16 Mar).`);
    });

    test("isn't needed any more when it's over and all of its days were read", async () => {
      expect(await estimate([ten("2024-01-01", "2026-03-06")])).toBe("That's all for Mar 2026: Helen sold the electricity until Thu 5 Mar.");
      expect(await estimate([ten("2024-01-01", "2026-03-17")])).toBe("That's all for Mar 2026: Helen sold the electricity until Mon 16 Mar.");
    });

    test("is for all of the month when one contract follows another, each with its own fee", async () => {
      expect(await estimate([ten("2024-01-01", "2026-03-11"), ten("2026-03-11", undefined, [["Perusmaksu", 0, "€/kk"], ["Energia", 10, "snt/kWh"]])])).toContain(`Estimate for all of Mar 2026: about €${Math.round((kWh("2026-03-01", "2026-03-16") / 160) * 31 + 2)}, if`);
    });

    test("goes on when Helen's list names the contract that follows", async () => {
      const ends = ten("2025-03-21", "2026-03-21");
      ends.attributes.contract_renewal = { contract_id: 2, name: "Uusi", start_date: "2026-03-21T00:00:00", end_date: null, old_contract_end_date: "2026-03-21T00:00:00" };
      expect(await estimate([ends])).toContain(`Estimate for all of Mar 2026: ${about("2026-03-01", "2026-03-16", 31)}`);
      // Also from the day it begins, for as long as it isn't in the list itself
      expect(await estimate([ends], "2026-03-24T10:20:00Z")).toMatch(/^Estimate for all of Mar 2026: .*the 23 that were read/);
      // And once it is, and has ended
      const next = ten("2026-03-21", "2026-03-26", [["Perusmaksu", 0, "€/kk"], ["Energia", 10, "snt/kWh"]]);
      expect(await estimate([ends, next])).toMatch(/^Estimate for 1-25 Mar 2026, when/);
    });

    test("says it when the fee isn't known", async () => {
      expect(await estimate([ten("2024-01-01", undefined, [["Energia", 10, "snt/kWh"]])])).toMatch(/^Estimate for all of Mar 2026: about €\d+ without monthly fees, if/);
      expect(await estimate([ten("2024-01-01", undefined, [["Perusmaksu", 0, "€/kk"], ["Energia", 10, "snt/kWh"]])])).toMatch(/^Estimate for all of Mar 2026: about €\d+, if/);
      // Also when only one of two contracts has none
      const two = await estimate([ten("2024-01-01", "2026-03-11"), ten("2026-03-11", undefined, [["Energia", 10, "snt/kWh"]])]);
      expect(two).toMatch(/^Estimate for all of Mar 2026: about €\d+ without one contract's monthly fees, if/);
    });

    test("is right on the days around the change to summer time, and late in the evening", async () => {
      for (const [now, last, days] of [["2026-03-28T22:30:00Z", "Sat 28 Mar", 28], ["2026-03-29T20:30:00Z", "Sat 28 Mar", 28], ["2026-03-29T21:30:00Z", "Sun 29 Mar", 29], ["2026-03-31T20:30:00Z", "Mon 30 Mar", 30]] as const) {
        expect(await estimate([ten("2024-01-01")], now)).toBe(`Estimate for all of Mar 2026: ${about("2026-03-01", `2026-03-${days}`, 31)} the other days are like the ${days} that were read (to ${last}).`);
      }
    });
  });

  test("a month whose last days aren't read yet isn't given as a whole one", async () => {
    const cost = (question: Omit<Extract<Question, { ask: "cost" }>, "ask">, now: string, delay = 1) => say({ ask: "cost", ...question }, (helen) => void ((helen.clock = Date.parse(now)), (helen.delay = delay)));
    const missing = (days: string) => `Not complete: no reading for ${days}, so the real cost is probably higher.`;
    // 1 March and 1 January, at 00:30 and 23:30 in Finland
    for (const now of ["2026-02-28T22:30:00Z", "2026-03-01T21:30:00Z"]) {
      for (const period of ["last_month", "last_12_months", "this_month"] as const) expect(await cost({ period }, now, 3), `${period} ${now}`).toContain(missing("27-28 Feb 2026"));
      expect(await cost({ period: "last_month" }, now)).not.toContain("Not complete");
    }
    for (const now of ["2025-12-31T22:30:00Z", "2026-01-01T21:30:00Z"]) {
      expect(await cost({ period: "last_year" }, now, 2)).toContain(missing("Wed 31 Dec 2025"));
      expect(await cost({ period: "last_year" }, now)).not.toContain("Not complete");
    }
    // Later on, days that never got a reading
    const gaps = await say({ ask: "cost", from: "2025-12", to: "2026-01" }, (helen) => void (helen.unread = ["2025-12-12", "2025-12-13", "2026-01-31"]));
    expect(gaps).toContain(missing("12-13 Dec 2025, Sat 31 Jan 2026"));
    expect(gaps).toContain(`(${rounded(kWh("2025-12-01", "2025-12-31") - kWh("2025-12-12", "2025-12-13"))} at `);
    const many = await say({ ask: "cost", period: "last_year" }, (helen) => void (helen.unread = ["2025-02-02", "2025-04-02", "2025-06-02", "2025-08-02"]));
    expect(many).toContain(missing("4 days between 2 Feb 2025 and 2 Aug 2025"));
    // Days before a contract aren't missing
    const moved = await say({ ask: "cost", from: "2025-12", to: "2026-02" }, (helen) => void (helen.contracts = [contract({ id: 1, code: "K", name: "K", starts: "2025-12-10", prices: [["Energia", 10, "snt/kWh"]] })]));
    expect(moved).not.toContain("Not complete");
  });

  test("a year, with its sum, and against the exchange's prices", async () => {
    const text = await say({ ask: "cost", period: "last_12_months" });
    const quarters = between("2025-03-01", "2026-02-28");
    const [paid, exchange] = [sum(quarters.map(energy)), sum(quarters.map((q) => (q.kWh * q.spot * VAT) / 100))];
    expect(text.match(/^\w{3} 20\d\d: €/gm)).toHaveLength(12);
    const together = Number(/Together €([\d.]+) for 4638 kWh/.exec(text)![1]);
    expect(Math.abs(together - paid - 12 * 4.95)).toBeLessThan(0.05);
    const more = Number(/In these months the energy cost €([\d.]+) more than at exchange prices/.exec(text)![1]);
    expect(Math.abs(more - (paid - exchange))).toBeLessThan(0.05);
    // Two contracts in that time: the difference is nobody's margin
    expect(text).not.toContain("that's its margin");
    expect(text).not.toContain("Estimate");
    const average = sum([...Map.groupBy(quarters, (q) => dayOf(q.at).slice(0, 7)).values()].map((month) => used(month) * averageSpot(month) * VAT)) / 100;
    expect(text).toContain(`Your hours were dearer than average at the exchange, by ${(((exchange - average) / used(quarters)) * 100).toFixed(2)} c/kWh.`);
  });

  test("a fixed price that was better than the exchange's", async () => {
    const text = await say({ ask: "cost", from: "2025-03", to: "2025-03" });
    const quarters = between("2025-03-01", "2025-03-31");
    const less = sum(quarters.map((q) => (q.kWh * (q.spot * VAT - 9.11)) / 100));
    expect(less).toBeGreaterThan(0);
    expect(text).toContain(`In Mar 2025 the energy cost ${euros(less)} less than at exchange prices without a margin`);
  });

  test("months without a contract, too long a time, and the first day of a month", async () => {
    expect(await say({ ask: "cost", from: "2020-01", to: "2020-03" })).toBe("Helen has no costs for 1 Jan - 31 Mar 2020.");
    expect(await say({ ask: "cost", from: "2020-01" })).toMatch(/^unclear: Ask for at most three years/);
    // What was used isn't there yet on the first
    expect(await say({ ask: "cost" }, (helen) => void (helen.clock = Date.parse("2026-03-01T10:00:00Z")))).toMatch(/Feb 2026: €/);
  });
});

describe("contracts", () => {
  test("what they're called, cost and how they end", async () => {
    expect(await say({ ask: "contract" })).toMatchInlineSnapshot(`
      "Electricity: "Pörssisähkö", exchange price, since 1 Sep 2025, valid until further notice.
        Prices with VAT: Perusmaksu 4.95 €/month; Marginaali 0.39 c/kWh.
        Ending it: Helen's list doesn't say. Helen's website said in December 2026 that a contract until further notice has 14 days' notice. The contract itself decides.
      Grid transfer (Turku Energia Sähköverkot Oy): "Yleissiirto", since 16 May 2023, valid until further notice.
        Prices with VAT: Perusmaksu 11.2 €/month; Siirto 5.31 c/kWh; Sähkövero 2.71828 c/kWh.
      Ended: "Perussähkö" (16 May 2023 - 31 Aug 2025)."
    `);
  });

  test("an end, a new price and the contract that follows", async () => {
    const text = await say({ ask: "contract" }, (helen) => {
      const c = contract({ id: 1, code: "K", name: "Kiinteä 12 kk", starts: "2025-06-01", ends: "2026-06-01", prices: [["Energia", 8.5, "snt/kWh"]] });
      const [energy] = c.products[0]!.components;
      energy!.prices.push({ ...energy!.prices[0]!, price: 9.5, start_date: "2026-03-31T21:00:00Z", end_date: null, status: "valid" });
      c.attributes.contract_renewal = { contract_id: 2, name: "Pörssisähkö", start_date: "2026-06-01T00:00:00", end_date: null, old_contract_end_date: "2026-06-01T00:00:00" };
      helen.contracts = [c];
    });
    expect(text).toMatchInlineSnapshot(`
      "Electricity: "Kiinteä 12 kk", since 1 Jun 2025, ends on 31 May 2026.
        Prices with VAT: Energia 8.5 c/kWh (from 1 Apr 2026: 9.5).
        A new contract follows: "Pörssisähkö", from 1 Jun 2026.
        Ending it: Helen's list doesn't say. Helen's website says a fixed-term contract usually runs to its end."
    `);
  });

  test("says when Helen couldn't read them all, and asks again the next time", async () => {
    const office = await Office.open();
    office.helen.instead = (url) => (url.pathname.endsWith("/list") ? { status: 200, type: "application/json", body: JSON.stringify({ contracts: [], failed_sources: ["x"] }) } : undefined);
    expect(await office.say({ ask: "contract" })).toMatch(/no contracts in this account\.\nHelen couldn't read all of its own systems/);
    office.helen.instead = () => undefined;
    expect(await office.say({ ask: "contract" })).toContain("Pörssisähkö");
    // Then it's remembered for ten minutes
    office.helen.requests = [];
    office.helen.clock += 9 * 60_000;
    expect(await office.say({ ask: "contract" })).toContain("Pörssisähkö");
    expect(office.paths).toEqual([]);
    office.helen.clock += 60_000;
    await office.say({ ask: "contract" });
    expect(office.paths).toEqual(["GET api.oma.helen.fi/v28/contract/list"]);
  });
});

describe("the exchange's prices", () => {
  const price = (quarters: Quarter[]) => (averageSpot(quarters) * VAT).toFixed(2);
  /** The cheapest by trying them all */
  const cheapest = (from: number, until: number, count: number, end = until) => {
    const list = quartersIn(from, until);
    const windows = list.flatMap((q, i) => (i + count <= list.length && q.at < end ? [list.slice(i, i + count)] : []));
    return windows.toSorted((a, b) => averageSpot(a) - averageSpot(b))[0]!;
  };
  const clock = (at: number) => new Date(at).toLocaleTimeString("en-GB", { timeZone: "Europe/Helsinki", hour: "2-digit", minute: "2-digit" });

  test("now, by the hour, and the cheapest hours that are left today", async () => {
    const text = await say({ ask: "prices" });
    const today = quartersOf(TODAY);
    const now = today.find((q) => q.at === Date.parse("2026-03-17T10:15:00Z"))!;
    expect(text).toContain(`Now (12:15-12:30): ${price([now])}.`);
    expect(text).toContain(`Today, Tue 17 Mar: average ${price(today)}, `);
    const best = cheapest(now.at, startOf("2026-03-18"), 12);
    expect(text).toContain(`Cheapest 3 h in a row from now on: ${clock(best[0]!.at)}-${clock(best.at(-1)!.at + 900_000)}, average ${price(best)}.`);
    expect(text).toContain(`12 ${price(today.filter((q) => q.hour === 12))}, 13 `);
    expect(text).toContain("Tomorrow: not known yet. The prices usually come at about 15.");
    expect(text).toContain('Your contract "Pörssisähkö" follows these. It adds: Marginaali 0.39 c/kWh.');
  });

  test("tomorrow's too, once they're known", async () => {
    const text = await say({ ask: "prices", hours: 2 }, (helen) => void (helen.clock = Date.parse("2026-03-17T20:10:00Z")));
    const best = cheapest(startOf("2026-03-18"), startOf("2026-03-19"), 8);
    expect(text).toMatch(/Tomorrow, Wed 18 Mar: average /);
    expect(text).toContain(`Cheapest 2 h in a row: ${clock(best[0]!.at)}-${clock(best.at(-1)!.at + 900_000)}, average ${price(best)}.`);
    // Late in the evening the cheapest hours that begin today end tomorrow
    const night = cheapest(Date.parse("2026-03-17T20:00:00Z"), startOf("2026-03-19"), 8, startOf("2026-03-18"));
    expect(text).toContain(`Cheapest 2 h in a row from now on: ${clock(night[0]!.at)}-${clock(night.at(-1)!.at + 900_000)} the next day, average ${price(night)}.`);
    expect(await say({ ask: "prices" }, (helen) => ((helen.clock = Date.parse("2026-03-17T14:00:00Z")), (helen.pricesUntil = 0)))).toContain("about 15, so they're late.");
  });

  test("a day of 25 hours has them all", async () => {
    const text = await say({ ask: "prices" }, (helen) => void (helen.clock = Date.parse("2025-10-26T06:00:00Z")));
    const line = text.split("\n").find((l) => l.startsWith("  By the hour"))!;
    expect(line.match(/\d\d \d+\.\d\d/g)).toHaveLength(25);
    expect(line.match(/ 03 /g)).toHaveLength(2);
  });

  test("when Helen has no answer for tomorrow, today's are asked for alone", async () => {
    const office = await Office.open();
    office.helen.instead = (url) => (url.searchParams.get("stop") === "2026-03-18T22:00:00.000Z" ? { status: 422, type: "application/json", body: "{}" } : undefined);
    expect(await office.say({ ask: "prices" })).toMatch(/Today, Tue 17 Mar: average [^]*Tomorrow: not known yet/);
  });

  test("a price of one's own doesn't follow them", async () => {
    const text = await say({ ask: "prices" }, (helen) => void (helen.contracts = [contract({ id: 1, code: "K", name: "Kiinteä", starts: "2025-06-01", prices: [["Perusmaksu", 4, "€/kk"], ["Energia", 8.5, "snt/kWh"]] })]));
    expect(text).toContain(`Your own price doesn't follow these. Your contract "Kiinteä": Energia 8.5 c/kWh.`);
  });
});

test("no answer says a number, a name or an address that nobody asked for", async () => {
  const office = await Office.open();
  const questions: Question[] = [{ ask: "use", by: "day" }, { ask: "use", by: "hour" }, { ask: "use", period: "last_12_months", by: "month", compare: "year_before" }, { ask: "cost", period: "last_12_months" }, { ask: "cost" }, { ask: "contract" }, { ask: "prices" }];
  const all: string[] = [];
  for (const question of questions) all.push(await office.say(question));
  for (const secret of [...SECRET, "Olematontie", "Kaarina"]) expect(all.join("\n").toLowerCase()).not.toContain(secret.toLowerCase());
  // The longest answers there are, in characters
  expect(Math.max(...all.map((text) => text.length))).toBeLessThan(2000);
  expect((await office.say({ ask: "use", from: "2026-01-14", by: "day" })).length).toBeLessThan(2200);
});

describe("times", () => {
  test("are the calendar's, seen from today", () => {
    const span = (period: Parameters<typeof spanOf>[0]["period"], today = TODAY) => {
      const { from, until } = spanOf({ period }, today, "last_30_days");
      return `${from} ${until}`;
    };
    expect([span("yesterday"), span("this_week"), span("last_week"), span("last_7_days"), span("this_month"), span("last_month"), span("last_12_months"), span("this_year"), span("last_year"), span(undefined)]).toEqual([
      "2026-03-16 2026-03-17",
      "2026-03-16 2026-03-23",
      "2026-03-09 2026-03-16",
      "2026-03-10 2026-03-17",
      "2026-03-01 2026-04-01",
      "2026-02-01 2026-03-01",
      "2025-03-01 2026-03-01",
      "2026-01-01 2027-01-01",
      "2025-01-01 2026-01-01",
      "2026-02-15 2026-03-17",
    ]);
    expect(span("last_month", "2026-01-31")).toBe("2025-12-01 2026-01-01");
  });

  test("before: as many days, or the same days of another month or year", () => {
    const before = (from: string, to: string, which: "before" | "year_before" = "before") => periodText(earlier(spanOf({ from, to }, "2027-01-01", "last_30_days"), which));
    expect(before("2026-03-01", "2026-03-31")).toBe("February 2026");
    expect(before("2026-01-01", "2026-03-31")).toBe("1 Oct - 31 Dec 2025");
    expect(before("2026-03-02", "2026-03-05")).toBe("26 Feb - 1 Mar 2026");
    expect(before("2026-02-10", "2026-02-12", "year_before")).toBe("10-12 Feb 2025");
    expect(before("2024-02-29", "2024-02-29", "year_before")).toBe("Wed 1 Mar 2023");
    // The 30 days of a month that's going on, against a shorter one: no day of this month is in both
    expect(earlier({ from: "2026-03-01", until: "2026-03-31", step: { months: 1 } }, "before")).toEqual({ from: "2026-02-01", until: "2026-03-01" });
  });

  test("that aren't there are refused", () => {
    const why = (asked: Parameters<typeof spanOf>[0]) => () => spanOf(asked, TODAY, "last_30_days");
    expect(why({ from: "2026-02-30" })).toThrow("2026-02-30 isn't a day of the calendar.");
    expect(why({ from: "2026-13-01" })).toThrow("isn't a day");
    expect(why({ to: "2026-03-01" })).toThrow("first day too");
    expect(why({ from: "2026-03-05", to: "2026-03-04" })).toThrow("before the first");
    expect(why({ from: "2026-03-05", period: "this_week" })).toThrow("not both");
    expect([isDay("2028-02-29"), isDay("2026-02-29"), isDay("2026-2-1")]).toEqual([true, false, false]);
  });
});
