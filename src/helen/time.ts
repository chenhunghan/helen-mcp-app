/** Helen counts in Finnish days and asks for them in UTC. */
const FINLAND = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Helsinki", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });

const DAY = 86_400_000;

function exactly(at: number): number {
  const p = Object.fromEntries(FINLAND.formatToParts(at).map(({ type, value }) => [type, Number(value)]));
  return Date.UTC(p["year"] ?? 0, (p["month"] ?? 1) - 1, p["day"], p["hour"], p["minute"], p["second"]);
}

/** How far ahead of UTC Finland is all of a UTC day, or null when that changes on it. Kept, since a season by the hour asks thousands of times. */
const ahead = new Map<number, number | null>();

/** Finland's clock at that moment, as if it were UTC */
function clock(at: number): number {
  const day = Math.floor(at / DAY);
  let offset = ahead.get(day);
  if (offset === undefined) {
    const [first, last] = [day * DAY, (day + 1) * DAY - 1000].map((edge) => exactly(edge) - edge);
    offset = first !== undefined && first === last ? first : null;
    ahead.set(day, offset);
  }
  return offset === null ? exactly(at) : Math.floor(at / 1000) * 1000 + offset;
}

/** The moment when a day, written "2026-03-29", begins in Finland. The clocks change there at 01:00 UTC, so midnight in UTC has the same offset. */
export function startOf(day: string): number {
  const midnight = Date.parse(`${day}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(midnight)) throw new RangeError("Not a day");
  return midnight - (clock(midnight) - midnight);
}

/** The Finnish day at that moment */
export const dayOf = (at: number): string => new Date(clock(at)).toISOString().slice(0, 10);

/** The hour of Finland's clock at that moment */
export const hourOf = (at: number): number => new Date(clock(at)).getUTCHours();

export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
}

/** The first day of the month that's so many months away from the day's own */
export function firstOfMonth(day: string, months = 0): string {
  const [year = 0, month = 1] = day.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1 + months, 1)).toISOString().slice(0, 10);
}
