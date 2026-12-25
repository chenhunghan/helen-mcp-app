/**
 * What a person asks about their electricity, answered in words. All sums are
 * made here, and the answer says what's measured, what's an estimate, and what
 * a price leaves out.
 */
import type { Contract, Price, Row } from "./helen/answers.ts";
import type { Helen, Period } from "./helen/client.ts";
import { HelenError } from "./helen/errors.ts";
import { addDays, dayOf, firstOfMonth, hourOf, startOf } from "./helen/time.ts";
import { homeOf, homesOf, runs, type Home } from "./homes.ts";
import { Unclear, WEEKDAYS, dayText, daysIn, earlier, mondayOf, monthText, periodText, spanOf, weekdayOf, weekdayText, yearOf, type Asked, type Named } from "./periods.ts";

export const GROUPS = ["total", "day", "week", "month", "year", "weekday", "hour"] as const;
export const COST_PERIODS = ["this_month", "last_month", "last_12_months", "this_year", "last_year"] as const satisfies readonly Named[];

export interface UseQuestion extends Asked {
  ask: "use";
  by?: (typeof GROUPS)[number];
  compare?: "before" | "year_before";
  place?: string;
}
export type Question =
  | UseQuestion
  | { ask: "cost"; period?: (typeof COST_PERIODS)[number]; from?: string; to?: string; place?: string }
  | { ask: "contract" }
  | { ask: "prices"; hours?: number };

export interface Contracts {
  contracts: Contract[];
  incomplete: boolean;
}

export interface Sources {
  helen: Pick<Helen, "use" | "costs" | "exchangePrices">;
  contracts: () => Promise<Contracts>;
  now: number;
}

/** More rows than this are no answer to read */
const MOST_LINES = 62;
/** In one request, by the day. From four years on, Helen can leave out a grid's readings without saying so. */
const MOST_DAYS = 1400;
/** What's read for one question, the time to compare with included */
const MOST_READ = 10 * 366;
/** By the hour, a season, and a month in one request */
const MOST_HOUR_DAYS = 100;
const HOUR_DAYS = 31;
const HOUR = 3_600_000;

export async function answer(question: Question, sources: Sources): Promise<string> {
  const today = dayOf(sources.now);
  switch (question.ask) {
    case "use":
      return use(question, sources, today);
    case "cost":
      return cost(question, sources, today);
    case "contract":
      return contract(await sources.contracts(), today);
    case "prices":
      return prices(question.hours ?? 3, sources, today);
  }
}

const total = (values: readonly number[]): number => values.reduce((a, b) => a + b, 0);
const kWh = (value: number): string => `${value.toFixed(Math.abs(value) < 99.95 ? 1 : 0)} kWh`;
const euros = (value: number): string => `€${value.toFixed(2)}`;
const cents = (value: number): string => value.toFixed(2);

const PARTLY = "Helen couldn't read all of its own systems, so a home or a contract may be missing here.";

/** The home that's meant, and how an answer names it. When Helen's list isn't whole it could be another one, so that's said. */
async function homeFor(place: string | undefined, contracts: Sources["contracts"], today: string): Promise<{ home: Home; at: string; partly: string[] }> {
  const { contracts: all, incomplete } = await contracts();
  const homes = homesOf(all, today);
  try {
    const home = homeOf(homes, today, place);
    return { home, at: homes.length > 1 || incomplete ? ` at ${home.street}` : "", partly: incomplete ? [PARTLY] : [] };
  } catch (err) {
    throw incomplete && err instanceof Unclear ? new Unclear(`${err.message} ${PARTLY}`) : err;
  }
}

// ── Use ─────────────────────────────────────────────

/** What was measured in some days, or null for days without a reading */
interface Piece extends Period {
  kWh: number | null;
  /** °C */
  outside: number | null;
}

const usedIn = ({ values }: Row): number | null => values["electricity"] ?? values["electricity_transfer"] ?? null;

/** Always by the day, also for years: a month's own row doesn't say which of its days were read. */
async function days(helen: Sources["helen"], home: Home, { from, until }: Period): Promise<Piece[]> {
  const list: Piece[] = [];
  for (let first = from; first < until; first = addDays(first, MOST_DAYS)) {
    const next = addDays(first, MOST_DAYS);
    const { rows } = await helen.use(home, "day", { from: first, until: next < until ? next : until }).catch(noneThen);
    list.push(...rows.map((row) => ({ from: dayOf(row.from), until: dayOf(row.to), kWh: usedIn(row), outside: row.values["ambient_temperature"] ?? null })));
  }
  return list;
}

const firstDayOf = (home: Home): string => home.contracts.map((c) => c.starts ?? "").sort()[0] ?? "";

/** Before the first contract, or after the last one, there's nothing to read. */
function noneThen(err: unknown): { rows: Row[] } {
  if (err instanceof HelenError && err.problem === "no-contract") return { rows: [] };
  throw err;
}

interface Sum extends Period {
  kWh: number;
  /** Days that were measured */
  days: number;
  outside: number | null;
}

/** Null when nothing was measured. */
function sumOf(list: readonly Piece[]): Sum | null {
  const read = list.filter((p) => p.kWh !== null);
  const [first, last] = [read[0], read.at(-1)];
  if (!first || !last) return null;
  const felt = read.flatMap((p) => (p.outside === null ? [] : [{ days: daysIn(p), outside: p.outside }]));
  const all = total(felt.map((f) => f.days));
  return {
    from: first.from,
    until: last.until,
    kWh: total(read.map((p) => p.kWh ?? 0)),
    days: total(read.map(daysIn)),
    outside: all ? total(felt.map((f) => f.outside * f.days)) / all : null,
  };
}

/** "Tue 17 Mar", with the year when it's another one than now */
const lately = (day: string, today: string): string => (yearOf(day) === yearOf(today) ? weekdayText(day) : `${weekdayText(day)} ${day.slice(0, 4)}`);
const perDay = (s: Sum): number => s.kWh / s.days;
const amounts = (s: Sum): string => `${kWh(s.kWh)}${s.days > 1 ? `, ${perDay(s).toFixed(1)} a day` : ""}${s.outside === null ? "" : `, ${s.outside.toFixed(1)} °C`}`;

async function use(q: UseQuestion, { helen, contracts }: Sources, today: string): Promise<string> {
  const span = spanOf(q, today, "last_30_days");
  if (span.from >= today) throw new Unclear("That began today, and today's use can be read tomorrow at the earliest. Ask for the time before it.");
  const by = q.by ?? "total";
  const { home, at, partly } = await homeFor(q.place, contracts, today);

  const past: Period = { from: span.from, until: span.until < today ? span.until : today };
  if (by === "hour") return [await byHour(helen, home, at, past), ...partly].join("\n");
  const before = q.compare && earlier({ ...span, until: past.until }, q.compare);
  if (daysIn({ from: before?.from ?? past.from, until: past.until }) > MOST_READ) throw new Unclear("Ask for at most ten years at a time, the time to compare with included.");
  if (by !== "total" && by !== "weekday") fewEnough(past, by);
  // One request for both times when nothing lies between them
  const together = before !== undefined && before.until >= past.from;
  const all = await days(helen, home, together ? { ...past, from: before.from } : past);
  const list = all.filter((p) => p.from >= past.from);
  const sum = sumOf(list);
  if (!sum) return [nothing(home, at, past, today), ...partly].join("\n");

  const lines = [`Electricity use${at}, ${periodText({ from: past.from, until: sum.until })}: ${amounts(sum)}.`];
  if (sum.until < span.until) lines.push(`Not complete: the newest reading is from ${lately(addDays(sum.until, -1), today)}.`);
  if (sum.from > past.from) lines.push(`There are no readings before ${dayText(sum.from)}.`);
  const gaps = daysIn(sum) - sum.days;
  if (sum.outside !== null) lines[0] += " The temperature is the average outside.";
  if (gaps) lines.push(`${gaps} days in between have no reading and aren't counted, so the real use is higher.`);

  if (q.compare) {
    const other = earlier({ ...span, until: sum.until }, q.compare);
    const then = together ? all.filter((p) => p.from >= other.from && p.from < other.until) : await days(helen, home, other);
    lines.push(difference(sum, sumOf(then), other));
  }
  if (by === "total") lines.push(...extremes(list, today));
  else lines.push(...grouped(list, by));
  return [...lines, ...partly].join("\n");
}

function nothing(home: Home, at: string, past: Period, today: string): string {
  const first = firstDayOf(home);
  const late = past.until === today ? " A day can usually be read the next day, sometimes later: ask for last_7_days by day." : "";
  return `No readings${at} for ${periodText(past)}.${first > past.from ? ` Helen's first contract there began on ${dayText(first)}.` : late}`;
}

function difference(sum: Sum, before: Sum | null, asked: Period): string {
  if (!before) return `Nothing to compare with: no readings for ${periodText(asked)}.`;
  const change = Math.round((perDay(sum) / perDay(before) - 1) * 100);
  const how = !Number.isFinite(change) ? "" : change === 0 ? " Now it's about the same a day." : ` Now it's ${Math.abs(change)}% ${change > 0 ? "more" : "less"} a day.`;
  const short = before.days < daysIn(asked) ? ` Only ${before.days} of its ${daysIn(asked)} days have a reading.` : "";
  return `Compared with ${periodText(asked)}: ${amounts(before)}.${how}${short}`;
}

function extremes(list: readonly Piece[], today: string): string[] {
  const read = list.flatMap((p) => (p.kWh === null || daysIn(p) > 1 ? [] : [{ day: p.from, kWh: p.kWh }]));
  if (read.length < 3) return [];
  const sorted = read.toSorted((a, b) => b.kWh - a.kWh);
  const say = (p: { day: string; kWh: number } | undefined) => p && `${lately(p.day, today)}, ${kWh(p.kWh)}`;
  return [`Most in a day: ${say(sorted[0])}. Least: ${say(sorted.at(-1))}.`];
}

type Line = "day" | "week" | "month" | "year";
/** Where a line's days begin, and where the next line's do */
const BEGINS = { day: (d: string) => d, week: mondayOf, month: (d: string) => firstOfMonth(d), year: yearOf };
const NEXT = { day: (d: string) => addDays(d, 1), week: (d: string) => addDays(d, 7), month: (d: string) => firstOfMonth(d, 1), year: (d: string) => firstOfMonth(d, 12) };

/** Before Helen is asked: an answer with too many lines would be for nothing. */
function fewEnough({ from, until }: Period, by: Line): void {
  let lines = 0;
  for (let first = BEGINS[by](from); first < until; first = NEXT[by](first)) lines++;
  if (lines > MOST_LINES) throw new Unclear(`That would be ${lines} lines. Ask for a shorter time, or by ${by === "day" ? "week or month" : "month or year"}.`);
}

function grouped(list: readonly Piece[], by: Line | "weekday"): string[] {
  const keys = { ...BEGINS, weekday: (d: string) => String(weekdayOf(d)) };
  const groups = new Map<string, Piece[]>();
  for (const piece of list) {
    const key = keys[by](piece.from);
    groups.set(key, [...(groups.get(key) ?? []), piece]);
  }
  if (by === "weekday") {
    const each = WEEKDAYS.flatMap((name, i) => {
      const sum = sumOf(groups.get(String(i)) ?? []);
      return sum ? [`${name} ${perDay(sum).toFixed(1)}`] : [];
    });
    return [`Average kWh by the day of the week: ${each.join(", ")}.`];
  }
  const names = { day: weekdayText, week: (d: string) => `Week from ${dayText(d)}`, month: monthText, year: (d: string) => d.slice(0, 4) };
  const read = [...groups].map(([key, own]) => ({ key, sum: sumOf(own) }));
  // What wasn't read yet, or before the first contract, was mentioned already
  const shown = read.slice(
    read.findIndex((g) => g.sum),
    read.findLastIndex((g) => g.sum) + 1,
  );
  return shown.map(({ key, sum }) => {
    const part = sum && sum.days < daysIn({ from: key, until: NEXT[by](key) }) ? ` (${sum.days} days)` : "";
    return `${names[by](key)}: ${sum ? amounts(sum) + part : "no reading"}`;
  });
}

/** An average day, hour by hour */
async function byHour(helen: Sources["helen"], home: Home, at: string, past: Period): Promise<string> {
  if (daysIn(past) > MOST_HOUR_DAYS) throw new Unclear(`By the hour, ask for at most ${MOST_HOUR_DAYS} days.`);
  const rows: Row[] = [];
  for (let from = past.from; from < past.until; from = addDays(from, HOUR_DAYS)) {
    const until = addDays(from, HOUR_DAYS);
    rows.push(...(await helen.use(home, "hour", { from, until: until < past.until ? until : past.until }).catch(noneThen)).rows);
  }
  const read = rows.flatMap((row) => (usedIn(row) === null ? [] : [{ day: dayOf(row.from), hour: hourOf(row.from), hours: (row.to - row.from) / HOUR, kWh: usedIn(row) ?? 0 }]));
  const count = new Set(read.map((r) => r.day)).size;
  const [first, last] = [read[0], read.at(-1)];
  if (!first || !last) return `No readings by the hour${at} for ${periodText(past)}.`;
  const all = total(read.map((r) => r.kWh));
  const hours = Array.from({ length: 24 }, (_, hour) => {
    const own = read.filter((r) => r.hour === hour);
    const kWh = total(own.map((r) => r.kWh));
    // When the clocks change, 03 comes twice or not at all. A day can also be read in part.
    const times = total(own.map((r) => r.hours));
    return { hour, kWh, each: times ? kWh / times : null };
  });
  const share = (from: number, until: number) => (all ? Math.round((total(hours.filter((h) => h.hour >= from && h.hour < until).map((h) => h.kWh)) / all) * 100) : 0);
  const [day, evening] = [share(7, 17), share(17, 22)];
  const top = hours.toSorted((a, b) => (b.each ?? -1) - (a.each ?? -1)).slice(0, 3).map(({ hour }) => clock(hour));
  return [
    `Electricity use${at} by the hour, ${periodText({ from: first.day, until: addDays(last.day, 1) })}, ${count} days with readings: ${(all / count).toFixed(1)} kWh on an average day.`,
    `Most in the hours that begin at ${top.join(", ")}.`,
    `Shares: 7-17 ${day}%, 17-22 ${evening}%, night 22-7 ${100 - day - evening}%.`,
    `Average kWh in the hour from: ${hours.map((h) => `${clock(h.hour)} ${h.each === null ? "-" : h.each.toFixed(2)}`).join(", ")}.`,
  ].join("\n");
}

const clock = (hour: number): string => String(hour).padStart(2, "0");

// ── Costs ───────────────────────────────────────────

/** A month's costs, with tax. Null where Helen has none. */
interface Month {
  month: string;
  energy: number;
  fees: number | null;
  kWh: number | null;
  /** c/kWh at the exchange when the electricity was used, and on average */
  exchange: number | null;
  average: number | null;
}

async function cost(q: Extract<Question, { ask: "cost" }>, { helen, contracts }: Sources, today: string): Promise<string> {
  const span = spanOf({ ...q, ...(q.from !== undefined && { from: `${q.from}-01` }), ...(q.to !== undefined && { to: lastDayOf(q.to) }) }, today, "this_month");
  const thisMonth = firstOfMonth(today);
  const until = span.until > thisMonth ? firstOfMonth(thisMonth, 1) : span.until;
  if (daysIn({ ...span, until }) > 36 * 31) throw new Unclear("Ask for at most three years at a time.");
  const { home: found, at, partly } = await homeFor(q.place, contracts, today);
  const soFar: Period = { from: span.from, until: until <= today ? until : addDays(today, 1) };
  // By the time that was asked for: Helen can have sold the electricity until another company did
  const sales = salesOf(found, today);
  const sold = (day: string) => sales.some((c) => runs(c, day));
  if (found.domain !== "electricity" && !stretches(soFar, sold).length) {
    if (partly.length) throw new Unclear(`Helen's list has only the grid transfer${at}. ${PARTLY}`);
    throw new Unclear(`Helen has only the grid transfer${at || " there"}, and another company sells the electricity. So Helen doesn't know what it cost. The prices for the transfer are in electricity_contract.`);
  }
  const home: Home = { ...found, domain: "electricity" };

  // One month says little by itself
  const from = until === firstOfMonth(span.from, 1) ? firstOfMonth(span.from, -1) : span.from;
  const costs = (await helen.costs(home, "month", { from, until }).catch(noneThen)).rows;
  // By the day, to know which days those costs are for, and to leave out what another company sold
  const read = costs.length ? (await days(helen, home, { from, until: until < today ? until : today })).filter((p) => p.kWh !== null && sold(p.from)) : [];
  const months = costs.flatMap((row): Month[] => {
    const month = dayOf(row.from);
    const energy = row.values["electricity_energy_cost_vat"] ?? null;
    const own = read.filter((p) => firstOfMonth(p.from) === month);
    // Helen may give 0 for a month without a reading: that's no cost either
    if (energy === null || (energy === 0 && !own.length) || !stretches({ from: month, until: dayOf(row.to) }, sold).length) return [];
    return [
      {
        month,
        energy,
        fees: row.values["electricity_energy_fixed_cost_vat"] ?? null,
        kWh: own.length ? total(own.map((p) => p.kWh ?? 0)) : null,
        exchange: row.values["purchased_electricity_spot_prices_vat"] ?? null,
        average: row.values["electricity_spot_prices_vat"] ?? null,
      },
    ];
  });
  const listed = (day: string) => months.some((m) => m.month === firstOfMonth(day));
  const absent: string[] = [];
  if (until > thisMonth && !listed(today) && stretches({ from: thisMonth, until: soFar.until }, sold).length) absent.push(`${monthText(thisMonth)}${at}: nothing yet. A day can usually be read the next day, sometimes later.`);
  const none = stretches(soFar, (day) => !sold(day) || (!listed(day) && day < thisMonth));
  if (none.length) absent.push(`Helen has no costs${at} for ${datesText(none)}.`);
  if (!months.length) return [...absent, ...partly].join("\n");

  const lines = [
    `Cost of electricity${at}, with VAT. Exchange prices are c/kWh without a margin: "yours" is at the times you used it, "average" is the whole month's.`,
    ...months.map(costLine(thisMonth)),
    ...absent,
  ];
  const asked = months.filter((m) => m.month >= span.from);
  if (asked.length > 1) {
    const used = asked.some((m) => m.kWh === null) ? "" : ` for ${kWh(total(asked.map((m) => m.kWh ?? 0)))}`;
    lines.push(`Together ${euros(total(asked.map((m) => m.energy + (m.fees ?? 0))))}${used}${asked.some((m) => m.fees === null) ? ", without the fees that Helen doesn't give" : ""}.`);
  }
  const known = new Set(read.map((p) => p.from));
  const unread = stretches({ from, until: until < thisMonth ? until : thisMonth }, (day) => sold(day) && !known.has(day) && months.some((m) => m.month === firstOfMonth(day) && m.kWh !== null));
  if (unread.length) lines.push(`Not complete: no reading for ${datesText(unread)}, so the real cost is probably higher.`);
  lines.push(...againstExchange(asked, home, today));
  const latest = asked.at(-1);
  if (latest?.month === thisMonth) lines.push(wholeMonth(latest, sales, sumOf(read.filter((p) => p.from >= thisMonth)), today));
  lines.push("This is Helen's own calculation from your use, not the bill. Grid transfer (the grid company's fees and the electricity tax) is not included.", ...partly);
  return lines.join("\n");
}

/** The days of a time that `fit`, as the stretches that they make */
function stretches({ from, until }: Period, fit: (day: string) => boolean): Period[] {
  const list: Period[] = [];
  for (let day = from; day < until; day = addDays(day, 1)) {
    if (!fit(day)) continue;
    const last = list.at(-1);
    if (last?.until === day) last.until = addDays(day, 1);
    else list.push({ from: day, until: addDays(day, 1) });
  }
  return list;
}

/** "27-28 Feb 2026", "Jan 2026" as in the months' own lines, or how many days when they're scattered */
function datesText(list: readonly Period[]): string {
  const [first, last] = [list[0], list.at(-1)];
  if (!first || !last || list.length <= 3) return list.map((p) => (p.from.endsWith("-01") && p.until === firstOfMonth(p.from, 1) ? monthText(p.from) : periodText(p))).join(", ");
  return `${total(list.map(daysIn))} days between ${dayText(first.from)} and ${dayText(addDays(last.until, -1))}`;
}

function lastDayOf(month: string): string {
  return addDays(firstOfMonth(`${month}-01`, 1), -1);
}

const costLine =
  (thisMonth: string) =>
  (m: Month): string => {
    const each = m.kWh ? ` at ${cents((m.energy / m.kWh) * 100)} c` : "";
    const exchange = m.exchange === null || m.average === null ? "" : ` Exchange: yours ${cents(m.exchange)}, average ${cents(m.average)}.`;
    return `${monthText(m.month)}${m.month === thisMonth ? " so far" : ""}: ${euros(m.energy + (m.fees ?? 0))} = energy ${euros(m.energy)} (${m.kWh === null ? "Helen doesn't say for how much" : kWh(m.kWh) + each})${m.fees === null ? ", without monthly fees, which Helen doesn't give" : ` + monthly fees ${euros(m.fees)}`}.${exchange}`;
  };

const isExchange = (c: Contract): boolean => c.products.some((p) => p.kinds.includes("spot-electricity"));

function againstExchange(months: readonly Month[], home: Home, today: string): string[] {
  const known = months.flatMap((m) => (m.exchange === null || m.average === null || !m.kWh ? [] : [{ ...m, kWh: m.kWh, exchange: m.exchange, average: m.average }]));
  // Nothing used is nothing to compare. Anything else that's left out is said.
  const left = stretches({ from: months[0]?.month ?? today, until: firstOfMonth(months.at(-1)?.month ?? today, 1) }, (day) => months.some((m) => m.month === firstOfMonth(day) && m.kWh !== 0 && !known.some((k) => k.month === m.month)));
  const used = total(known.map((m) => m.kWh));
  if (!used) return [];
  const extra = total(known.map((m) => m.energy - (m.kWh * m.exchange) / 100));
  const timing = total(known.map((m) => (m.kWh * (m.exchange - m.average)) / 100));
  const each = (euro: number) => `${cents((Math.abs(euro) / used) * 100)} c/kWh`;
  const when = left.length ? `Without ${datesText(left)}, which can't be compared,` : months.length > 1 ? "In these months" : `In ${monthText(months[0]?.month ?? today)}`;
  const now = home.contracts.find((c) => c.domain === "electricity" && runs(c, today));
  // The same contract all the time, or nobody can say what the difference is
  const margin = now && isExchange(now) && (now.starts ?? "") <= (known[0]?.month ?? "");
  const lines = [
    Math.abs(extra) < 0.005
      ? `${when} the energy cost the same as at exchange prices.`
      : `${when} the energy cost ${euros(Math.abs(extra))} ${extra > 0 ? "more" : "less"} than at exchange prices without a margin (${each(extra)}).${margin ? " In an exchange-price contract, that's its margin." : ""}`,
  ];
  if (Math.abs(timing) >= 0.005) lines.push(`Your hours were ${timing < 0 ? "cheaper" : "dearer"} than average at the exchange, by ${each(timing)}.`);
  return lines;
}

/** The contracts for the electricity itself. Today's, or one that ended this month, goes on when another is named to follow it that isn't in the list yet. */
function salesOf(home: Home, today: string): Contract[] {
  const all = home.contracts.filter((c) => c.domain === "electricity");
  const lately = (c: Contract) => (c.starts ?? "") <= today && (c.ends ?? today) >= firstOfMonth(today);
  const listed = (c: Contract) => all.some((other) => (other.starts ?? "") > today || (c.ends !== undefined && (other.starts ?? "") >= c.ends));
  return all.map((c) => (c.next && lately(c) && !listed(c) ? { ...c, ends: undefined } : c));
}

/** What this month comes to if it goes on as it began. `read`: its days with a reading. */
function wholeMonth({ month, energy }: Month, sales: readonly Contract[], read: Sum | null, today: string): string {
  if (!read) return "There's no estimate for this month: none of its days can be read yet.";
  const all: Period = { from: month, until: firstOfMonth(month, 1) };
  // A contract can begin or end in the middle of it
  const sold = stretches(all, (day) => sales.some((c) => runs(c, day)));
  const days = total(sold.map(daysIn));
  if (days === read.days) return `That's all for ${monthText(month)}: Helen sold the electricity until ${weekdayText(addDays(read.until, -1))}.`;
  const fees = sales.flatMap((c) => {
    const own = total(stretches(all, (day) => runs(c, day)).map(daysIn));
    return own ? [c.products.flatMap((p) => p.prices).filter((p) => p.monthly && p.unit === "€/month").map((p) => (p.price * own) / daysIn(all))] : [];
  });
  const unknown = fees.filter((of) => !of.length).length;
  const without = !unknown ? "" : unknown === fees.length ? " without monthly fees" : " without one contract's monthly fees";
  const what = days === daysIn(all) ? `all of ${monthText(month)}` : `${datesText(sold)}, when Helen sells the electricity`;
  const changes = sales.some((c) => runs(c, today) && isExchange(c)) ? " Exchange prices change a lot, so it can go either way." : "";
  return `Estimate for ${what}: about €${Math.round((energy / read.days) * days + total(fees.flat()))}${without}, if the other days are like the ${read.days} that were read (to ${weekdayText(addDays(read.until, -1))}).${changes}`;
}

// ── Contracts ───────────────────────────────────────

const KIND = new Map([["spot-electricity", "exchange price"]]);
const pricesOf = (list: readonly Price[]): string =>
  list.map((p) => `${p.name} ${p.price} ${p.unit}${p.next ? ` (from ${dayText(p.next.from)}: ${p.next.price})` : ""}`).join("; ");

function contract({ contracts, incomplete }: Contracts, today: string): string {
  const homes = homesOf(contracts, today);
  const lines: string[] = [];
  for (const home of homes) {
    if (homes.length > 1) lines.push(`${home.street}:`);
    const order = [...home.contracts].sort((a, b) => a.domain.localeCompare(b.domain) || (b.starts ?? "").localeCompare(a.starts ?? ""));
    const over = order.filter((c) => c.ends !== undefined && c.ends <= today);
    for (const c of order) if (!over.includes(c)) lines.push(...describe(c, today));
    if (over.length) lines.push(`Ended: ${over.map((c) => `${titleOf(c)} (${c.starts ? periodText({ from: c.starts, until: c.ends ?? today }) : `until ${dayText(addDays(c.ends ?? today, -1))}`})`).join("; ")}.`);
  }
  const others = [...new Set(contracts.filter((c) => !homes.some((h) => h.contracts.includes(c)) && runs(c, today)).map((c) => c.domain))];
  if (others.length) lines.push(`There are other contracts too, which this server doesn't read: ${others.join(", ")}.`);
  if (!lines.length) lines.push("Helen's list has no contracts in this account.");
  if (incomplete) lines.push("Helen couldn't read all of its own systems, so something may be missing from this list.");
  return lines.join("\n");
}

const titleOf = (c: Contract): string => `"${c.products.map((p) => p.name).filter(Boolean).join(" + ") || "a contract without a name"}"`;

function describe(c: Contract, today: string): string[] {
  const sells = c.domain === "electricity";
  const kinds = [...new Set(c.products.flatMap((p) => p.kinds))].map((kind) => KIND.get(kind) ?? kind);
  const starts = c.starts ? `${c.starts > today ? "begins on" : "since"} ${dayText(c.starts)}` : "";
  const ends = c.ends ? `ends on ${dayText(addDays(c.ends, -1))}` : "valid until further notice";
  const fixed = c.fixedUntil && c.fixedUntil !== c.ends ? `fixed term until ${dayText(addDays(c.fixedUntil, -1))}` : "";
  const lines = [
    `${sells ? "Electricity" : `Grid transfer${c.grid ? ` (${c.grid})` : ""}`}: ${[titleOf(c) + (kinds.length ? `, ${kinds.join(", ")}` : ""), starts, ends, fixed].filter(Boolean).join(", ")}.`,
    `  Prices with VAT: ${pricesOf(c.products.flatMap((p) => p.prices)) || "Helen gives none"}.`,
  ];
  if (c.next) lines.push(`  A new contract follows: "${c.next.name}"${c.next.starts ? `, from ${dayText(c.next.starts)}` : ""}.`);
  if (sells) {
    lines.push(
      c.ends || c.fixedUntil
        ? "  Ending it: Helen's list doesn't say. Helen's website says a fixed-term contract usually runs to its end."
        : "  Ending it: Helen's list doesn't say. Helen's website said in December 2026 that a contract until further notice has 14 days' notice. The contract itself decides.",
    );
  }
  return lines;
}

// ── Exchange prices ─────────────────────────────────

const PRICE = "electricity_spot_prices_vat";

async function prices(hours: number, { helen, contracts, now }: Sources, today: string): Promise<string> {
  const { contracts: all, incomplete } = await contracts();
  const tomorrow = addDays(today, 1);
  const until = addDays(today, 2);
  const { rows } = await helen.exchangePrices({ from: today, until }).catch((err: unknown) => {
    // Nobody has seen yet what Helen answers for a day without prices
    if (err instanceof HelenError && err.problem === "unexpected") return helen.exchangePrices({ from: today, until: tomorrow });
    throw err;
  });
  const known = rows.flatMap((row) => (typeof row.values[PRICE] === "number" ? [{ from: row.from, to: row.to, price: row.values[PRICE] }] : []));
  const current = known.find((p) => p.from <= now && now < p.to);
  const lines = [
    "Finland's exchange prices for electricity, c/kWh with VAT, without a margin or the grid's fees.",
    current ? `Now (${time(current.from)}-${time(current.to)}): ${cents(current.price)}.` : "There's no price for this moment.",
  ];
  const quarters = hours * 4;
  for (const [name, day] of [["Today", today], ["Tomorrow", tomorrow]] as const) {
    const own = known.filter((p) => dayOf(p.from) === day);
    if (!own.length) {
      lines.push(day === tomorrow ? `Tomorrow: not known yet. The prices usually come at about 15${hourOf(now) >= 15 ? ", so they're late" : ""}.` : "Today: Helen has no prices.");
      continue;
    }
    const byHour = [...Map.groupBy(own, (p) => Math.floor(p.from / HOUR)).values()].map((of) => ({ from: of[0]?.from ?? 0, price: average(of) }));
    const sorted = byHour.toSorted((a, b) => a.price - b.price);
    const [low, high] = [sorted[0], sorted.at(-1)];
    const from = known.findIndex((p) => dayOf(p.from) === day && p.to > now);
    const best = from < 0 ? undefined : cheapest(known, from, quarters, startOf(addDays(day, 1)));
    lines.push(
      `${name}, ${weekdayText(day)}: average ${cents(average(own))}, lowest hour ${low && `${cents(low.price)} at ${clock(hourOf(low.from))}`}, highest ${high && `${cents(high.price)} at ${clock(hourOf(high.from))}`}.${
        best ? ` Cheapest ${hours} h in a row${day === today ? " from now on" : ""}: ${time(best.from)}-${time(best.to)}${dayOf(best.to - 1) === day ? "" : " the next day"}, average ${cents(best.price)}.` : ""
      }`,
      `  By the hour: ${byHour.map((h) => `${clock(hourOf(h.from))} ${cents(h.price)}`).join(", ")}`,
    );
  }
  lines.push(...ownPrice(all, today));
  if (incomplete) lines.push(PARTLY);
  return lines.join("\n");
}

const average = (list: readonly { price: number }[]): number => total(list.map((p) => p.price)) / list.length;
const TIME = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Helsinki", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const time = (at: number): string => TIME.format(at);

/** So many quarters without a gap, from the one at `first` on, that begin before `end` */
function cheapest(list: readonly { from: number; to: number; price: number }[], first: number, quarters: number, end: number): { from: number; to: number; price: number } | undefined {
  let best: { from: number; to: number; price: number } | undefined;
  for (let i = first; i + quarters <= list.length; i++) {
    const part = list.slice(i, i + quarters);
    const [begin, last] = [part[0], part.at(-1)];
    if (!begin || !last || begin.from >= end) break;
    if (part.some((p, n) => n > 0 && p.from !== part[n - 1]?.to)) continue;
    const price = average(part);
    if (!best || price < best.price - 1e-9) best = { from: begin.from, to: last.to, price };
  }
  return best;
}

/** What these prices mean for this person */
function ownPrice(contracts: readonly Contract[], today: string): string[] {
  const own = contracts.filter((c) => c.domain === "electricity" && runs(c, today));
  return [
    ...new Set(
      own.map((c) => {
        const byUse = pricesOf(c.products.flatMap((p) => p.prices).filter((p) => !p.monthly));
        return isExchange(c) ? `Your contract ${titleOf(c)} follows these. It adds: ${byUse || "nothing that Helen's list shows"}.` : `Your own price doesn't follow these. Your contract ${titleOf(c)}: ${byUse || "Helen's list shows no price"}.`;
      }),
    ),
  ];
}
