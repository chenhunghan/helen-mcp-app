/** The times that people ask about, in Finnish days. A `Period` ends with the first day that's not in it. */
import type { Period } from "./helen/client.ts";
import { addDays, firstOfMonth } from "./helen/time.ts";

/** Something the person has to say differently. The message is for them. */
export class Unclear extends Error {}

export const PERIODS = ["yesterday", "this_week", "last_week", "last_7_days", "last_30_days", "this_month", "last_month", "last_12_months", "this_year", "last_year"] as const;
export type Named = (typeof PERIODS)[number];

export interface Asked {
  period?: Named;
  from?: string;
  to?: string;
}

export interface Span extends Period {
  /** What the time before it is counted by: so many days or so many months */
  step: { days: number } | { months: number };
}

export const daysIn = ({ from, until }: Period): number => Math.round((Date.parse(until) - Date.parse(from)) / 86_400_000);

/** 0 is Monday */
export const weekdayOf = (day: string): number => (new Date(day).getUTCDay() + 6) % 7;
export const mondayOf = (day: string): string => addDays(day, -weekdayOf(day));
export const yearOf = (day: string): string => `${day.slice(0, 4)}-01-01`;

/** The same day of another month, or the first of the next one when that month has no such day */
function monthsLater(day: string, months: number): string {
  const first = firstOfMonth(day, months);
  const there = addDays(first, Number(day.slice(8)) - 1);
  const next = firstOfMonth(first, 1);
  return there < next ? there : next;
}

function named(period: Named, today: string): Span {
  const [monday, month, year] = [mondayOf(today), firstOfMonth(today), yearOf(today)];
  switch (period) {
    case "yesterday":
      return { from: addDays(today, -1), until: today, step: { days: 1 } };
    case "this_week":
      return { from: monday, until: addDays(monday, 7), step: { days: 7 } };
    case "last_week":
      return { from: addDays(monday, -7), until: monday, step: { days: 7 } };
    case "last_7_days":
      return { from: addDays(today, -7), until: today, step: { days: 7 } };
    case "last_30_days":
      return { from: addDays(today, -30), until: today, step: { days: 30 } };
    case "this_month":
      return { from: month, until: firstOfMonth(month, 1), step: { months: 1 } };
    case "last_month":
      return { from: firstOfMonth(month, -1), until: month, step: { months: 1 } };
    case "last_12_months":
      return { from: firstOfMonth(month, -12), until: month, step: { months: 12 } };
    case "this_year":
      return { from: year, until: firstOfMonth(year, 12), step: { months: 12 } };
    case "last_year":
      return { from: firstOfMonth(year, -12), until: year, step: { months: 12 } };
  }
}

/** The whole time that was asked for, also what's still to come */
export function spanOf({ period, from, to }: Asked, today: string, otherwise: Named): Span {
  if (from === undefined && to === undefined) return named(period ?? otherwise, today);
  if (period !== undefined) throw new Unclear("Give either a period or from and to, not both.");
  if (from === undefined) throw new Unclear("Give the first day too, in from.");
  for (const day of [from, to ?? today]) if (!isDay(day)) throw new Unclear(`${day} isn't a day of the calendar.`);
  if (from >= today) throw new Unclear("That time hasn't been yet, so nothing was measured.");
  const until = to === undefined ? today : addDays(to, 1);
  if (until <= from) throw new Unclear("The last day is before the first one.");
  const months = (Number(until.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(until.slice(5, 7)) - Number(from.slice(5, 7));
  const whole = from.endsWith("-01") && until.endsWith("-01");
  return { from, until, step: whole ? { months } : { days: daysIn({ from, until }) } };
}

export const isDay = (text: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(text)) && addDays(text, 0) === text;

/** The time to compare with: as many days of the week, month or year before, or the same days a year earlier. */
export function earlier({ from, until, step }: Span, which: "before" | "year_before"): Period {
  const back = which === "year_before" ? { months: 12 } : step;
  const move = (day: string) => ("months" in back ? monthsLater(day, -back.months) : addDays(day, -back.days));
  const first = move(from);
  // 29 February alone has no such day a year earlier
  const end = move(until);
  return { from: first, until: end > first ? end : addDays(first, 1) };
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** "17 Mar 2026" */
export const dayText = (day: string): string => `${Number(day.slice(8))} ${monthOf(day).slice(0, 3)} ${day.slice(0, 4)}`;
/** "Tue 17 Mar" */
export const weekdayText = (day: string): string => `${WEEKDAYS[weekdayOf(day)]} ${dayText(day).slice(0, -5)}`;
/** "Mar 2026" */
export const monthText = (day: string): string => `${monthOf(day).slice(0, 3)} ${day.slice(0, 4)}`;
const monthOf = (day: string): string => MONTHS[Number(day.slice(5, 7)) - 1] ?? "";

/** "2025", "March 2026", "Tue 17 Mar 2026" or "1-16 Mar 2026" */
export function periodText({ from, until }: Period): string {
  const last = addDays(until, -1);
  if (from === last) return `${WEEKDAYS[weekdayOf(from)]} ${dayText(from)}`;
  if (from.endsWith("-01-01") && until === firstOfMonth(from, 12)) return from.slice(0, 4);
  if (from.endsWith("-01") && until === firstOfMonth(from, 1)) return `${monthOf(from)} ${from.slice(0, 4)}`;
  if (from.slice(0, 7) === last.slice(0, 7)) return `${Number(from.slice(8))}-${dayText(last)}`;
  return `${from.slice(0, 4) === last.slice(0, 4) ? dayText(from).slice(0, -5) : dayText(from)} - ${dayText(last)}`;
}
