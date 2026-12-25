/**
 * An invented home's electricity and an invented exchange, by the quarter of an
 * hour, so that every sum of them can be checked: days are sums of quarters and
 * months are sums of days. No real numbers.
 */
import { addDays, dayOf, firstOfMonth, startOf } from "../../src/helen/time.ts";

export const QUARTER = 15 * 60_000;
export const VAT = 1.255;

const round = (value: number, decimals: number) => Number(value.toFixed(decimals));
const hours = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Helsinki", hour: "2-digit", hourCycle: "h23" });
const hourOf = (at: number) => Number(hours.format(at));

/** A day's quarters: 92 or 100 of them when the clocks change */
export interface Quarter {
  at: number;
  hour: number;
  kWh: number;
  /** c/kWh without tax */
  spot: number;
}

const days = new Map<string, Quarter[]>();
export function quartersOf(day: string): Quarter[] {
  let list = days.get(day);
  if (!list) {
    const [from, to] = [startOf(day), startOf(addDays(day, 1))];
    const n = Math.round(from / 86_400_000);
    const winter = 1 + Math.cos(((n - 20) / 365.25) * 2 * Math.PI) / 2;
    const weekend = [0, 6].includes(new Date(`${day}T12:00:00Z`).getUTCDay());
    // Whole hours are 4 quarters, also in Finland
    let [hour, asked] = [0, NaN];
    list = Array.from({ length: (to - from) / QUARTER }, (_, i): Quarter => {
      const at = from + i * QUARTER;
      if (Math.floor(at / 3_600_000) !== asked) [hour, asked] = [hourOf(at), Math.floor(at / 3_600_000)];
      const evening = hour >= 17 && hour < 21 ? 0.21 : hour < 6 ? 0.04 : 0.1;
      return {
        at,
        hour,
        kWh: round(evening * winter * (weekend ? 1.3 : 1) + ((n * 7 + i) % 5) / 100, 2),
        spot: round((hour >= 17 && hour < 21 ? 11.4 : hour < 6 ? 1.2 : 5.3) * winter + ((n * 13 + i * 3) % 40) / 25, 3),
      };
    });
    days.set(day, list);
  }
  return list;
}

export const daysOf = (from: number, to: number): string[] => {
  const list: string[] = [];
  for (let day = dayOf(from); startOf(day) < to; day = addDays(day, 1)) list.push(day);
  return list;
};

/** Where one row ends that begins at `from` */
export function nextRow(resolution: string, from: number): number {
  if (resolution === "month") return startOf(firstOfMonth(dayOf(from), 1));
  if (resolution === "day") return startOf(addDays(dayOf(from), 1));
  return from + (resolution === "hour" ? 4 : 1) * QUARTER;
}

/** The quarters in a row, up to `until` */
export function quartersIn(from: number, to: number, until = to): Quarter[] {
  return daysOf(from, to).flatMap((day) => quartersOf(day)).filter((q) => q.at >= from && q.at < Math.min(to, until));
}

export const sum = (list: number[]): number => list.reduce((a, b) => a + b, 0);
export const used = (list: Quarter[]): number => round(sum(list.map((q) => q.kWh)), 2);
export const averageSpot = (list: Quarter[]): number => sum(list.map((q) => q.spot)) / list.length;
/** What was paid a kWh at the exchange's prices, by how much was used when */
export const purchasedSpot = (list: Quarter[]): number => sum(list.map((q) => q.kWh * q.spot)) / sum(list.map((q) => q.kWh));
