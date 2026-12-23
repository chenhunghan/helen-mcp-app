/**
 * Finds out what nobody knows yet: whether signing in to Oma Helen still works,
 * where it stops if it doesn't, how long a sign-in lasts, and how the answers
 * are built. It prints only their shape (shape.ts), and saves nothing.
 */
import type { Contract, Resolution, Series } from "./helen/answers.ts";
import { forUse, Helen, type Period } from "./helen/client.ts";
import type { Cookie } from "./helen/cookies.ts";
import { HelenError } from "./helen/errors.ts";
import type { NoAnswer, Reply, Send } from "./helen/send.ts";
import type { Heard } from "./helen/session.ts";
import { addDays, dayOf, firstOfMonth } from "./helen/time.ts";
import { claimsOf, endOf } from "./helen/token.ts";
import { safeAddress, safeCookie, safeName, shapeOf, shapeOfPage } from "./shape.ts";

export interface ProbeOptions {
  person: { username: string; password: string };
  send: Send;
  userAgent: string;
  print: (line: string) => void;
  wait?: (ms: number) => Promise<void>;
  now?: () => number;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

function length(ms: number): string {
  if (ms < 2 * HOUR) return `${Math.round(ms / 60_000)} minutes`;
  if (ms < 2 * DAY) return `${Math.round(ms / HOUR)} hours`;
  return ms < 90 * DAY ? `${Math.round(ms / DAY)} days` : `${Math.round(ms / DAY / 30.4)} months`;
}

const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} s`;

/** Never an error's own message, unless it's one of ours. */
const problem = (err: unknown): string => (err instanceof HelenError ? `${err.message} (${err.problem})` : "a fault in this program");

const failed = ({ reached, timedOut }: NoAnswer): string =>
  ({ nothing: "no connection", connection: "connected, but no answer", beginning: "the answer broke off" })[reached] + (timedOut ? ", gave up waiting" : "");

/** Programs that sites use at their door. Any other name is only "something else". */
function serverOf({ headers }: Reply): string {
  const server = headers.get("server") ?? "";
  const known = ["nginx", "Apache", "Microsoft-IIS", "Microsoft-Azure-Application-Gateway", "cloudflare", "AkamaiGHost", "BigIP", "awselb", "CloudFront", "envoy", "Varnish", "Jetty"].find((name) => server.toLowerCase().includes(name.toLowerCase()));
  const signs = Object.entries({ "cf-ray": "Cloudflare", "x-iinfo": "Imperva", "x-amz-cf-id": "CloudFront", "x-azure-ref": "Azure Front Door", "x-akamai-transformed": "Akamai", "retry-after": "a time to wait" }).filter(([name]) => headers.get(name) !== null);
  return [known ?? (server ? "something else" : "not named"), ...signs.map(([, sign]) => sign)].join(", ");
}

/** True when signing in and all that was read worked. */
export async function probe({ person, print, now = Date.now, ...options }: ProbeOptions): Promise<boolean> {
  let requests = 0;
  let fine = true;
  const began = now();

  const lasts = ({ name, value, expires }: Cookie): string => {
    const end = endOf(value);
    return `${safeCookie(name)} (${expires === undefined ? "no time given" : `lasts ${length(expires - now())}`}${end === undefined ? "" : `, says inside ${length(end - now())}`})`;
  };
  const heard = ({ step, redirected, method, url, ms, reply, failure, sets }: Heard): void => {
    print(`\n${++requests}. ${step}${redirected ? ", led on" : ""}: ${method} ${safeAddress(url)}`);
    if (!reply) {
      print(`  ${failure ? failed(failure) : "no answer"} after ${seconds(ms)}`);
      return;
    }
    const type = reply.headers.get("content-type") ?? "";
    print(`  status ${reply.status} after ${seconds(ms)}, server: ${serverOf(reply)}`);
    const to = URL.parse(reply.headers.get("location") ?? "", url.href);
    if (to && reply.status >= 300 && reply.status < 400) print(`  leads to ${safeAddress(to)}`);
    if (sets.length) print(`  sets cookies: ${sets.map(lasts).join(", ")}`);
    if (!reply.body.trim()) print("  empty");
    else if (/json/i.test(type)) {
      try {
        for (const line of shapeOf(JSON.parse(reply.body))) print(line);
      } catch {
        print("  not JSON after all");
      }
    } else if (/html/i.test(type) || /^\s*</.test(reply.body)) for (const line of shapeOfPage(url, reply.body)) print(line);
    else print("  another kind of text");
  };
  const helen = new Helen({ ...options, now, heard });
  const step = async <T>(what: string, ask: () => Promise<T>, say: (found: T) => string): Promise<T | undefined> => {
    try {
      const found = await ask();
      print(`=> ${what}: ${say(found)}`);
      return found;
    } catch (err) {
      fine = false;
      print(`=> ${what}: NOT DONE. ${problem(err)}`);
      return undefined;
    }
  };
  const tokenLasts = (): string => {
    const claims = claimsOf(helen.session.saved.token ?? "");
    if (!claims) return "The access token doesn't say how long it lasts";
    const [issued, end] = [claims["iat"], claims["exp"]].map((t) => (typeof t === "number" ? t * 1000 : undefined));
    return `The access token lasts ${end === undefined ? "for no time it names" : length(end - (issued ?? now()))}; it holds ${Object.keys(claims).map(safeName).join(", ")}`;
  };

  await step(
    "signing in",
    async () => {
      await helen.session.signIn(person);
      return true;
    },
    () => `WORKS. ${tokenLasts()}`,
  );
  const signedIn = helen.session.saved.token !== undefined;
  if (signedIn) {
    await read(helen, step, dayOf(now()), now);
    await step(
      "going on without the password",
      async () => {
        await helen.session.renew();
        return true;
      },
      () => `WORKS. ${tokenLasts()}`,
    );
    const kept = helen.session.saved.cookies.filter((c) => c.expires !== undefined);
    print(`=> cookies that last longest: ${kept.sort((a, b) => (b.expires ?? 0) - (a.expires ?? 0)).slice(0, 3).map(lasts).join(", ") || "none names a time"}`);
  }
  print(`\n${fine ? "Everything worked." : signedIn ? "Signing in worked, but not everything after it." : "Signing in didn't work."} ${requests} requests in ${seconds(now() - began)}.`);
  return fine;
}

type Step = <T>(what: string, ask: () => Promise<T>, say: (found: T) => string) => Promise<T | undefined>;

async function read(helen: Helen, step: Step, today: string, now: () => number): Promise<void> {
  const list = await step(
    "contracts",
    () => helen.contracts(),
    ({ contracts, incomplete }) => {
      const active = contracts.filter((c) => runs(c, today));
      const parts = contracts.flatMap((c) => c.products.flatMap((p) => p.prices));
      return `${contracts.length}, ${active.length} running now, ${new Set(contracts.map((c) => c.meter)).size} meters${incomplete ? ", NOT COMPLETE" : ""}. Prices found: ${parts.filter((p) => p.monthly).length} by the month, ${parts.filter((p) => !p.monthly).length} by use`;
    },
  );
  const started = list?.contracts.flatMap((c) => (forUse(c) && c.starts && c.starts <= today ? [{ ...c, starts: c.starts }] : []));
  // One that runs now, before the grid's own, and the newest
  const usable = started?.sort((a, b) => Number(runs(b, today)) - Number(runs(a, today)) || Number(b.domain === "electricity") - Number(a.domain === "electricity") || b.starts.localeCompare(a.starts));
  const contract = usable?.[0];
  if (!usable || !contract) return;

  const describe = (series: Series): string => aboutSeries(series, now());
  const sameMeter = usable.filter((c) => c.meter === contract.meter && c.domain === contract.domain);
  const first = sameMeter.map((c) => c.starts).sort()[0] ?? contract.starts;
  const tenYears = firstOfMonth(today, -120);
  const months: Period = { from: firstOfMonth(first > tenYears ? first : tenYears), until: firstOfMonth(today, 1) };
  await step("use by month, from the first contract on", () => helen.use(contract, "month", months), describe);
  const days = await step("use by day, the last 31", () => helen.use(contract, "day", { from: addDays(today, -31), until: today }), describe);

  // The newest day that has a value: later ones may not be there yet
  const newest = days?.rows.findLast((row) => used(row.values) !== undefined);
  const day = newest ? dayOf(newest.from) : addDays(today, -7);
  const total = newest && used(newest.values);
  const finer = (resolution: Resolution) =>
    step(`use by ${resolution}, for one day`, () => helen.use(contract, resolution, { from: day, until: addDays(day, 1) }), (series) => {
      const sum = series.rows.reduce((all, row) => all + (used(row.values) ?? 0), 0);
      return `${describe(series)}${total === undefined ? "" : `. They add up to the day's use: ${Math.abs(sum - total) <= 0.05 ? "yes" : "NO"}`}`;
    });
  const quarters = await finer("quarter");
  if (!quarters?.rows.some((row) => used(row.values) !== undefined)) await finer("hour");

  await step("costs by month, the last 12 and this one", () => helen.costs(contract, "month", { from: firstOfMonth(today, -12), until: firstOfMonth(today, 1) }), describe);
  await step("exchange prices, today", () => helen.exchangePrices({ from: today, until: addDays(today, 1) }), describe);
}

const runs = ({ starts, ends }: Contract, today: string): boolean => starts !== undefined && starts <= today && (ends === undefined || ends > today);
const used = (values: Series["rows"][number]["values"]): number | undefined => values["electricity"] ?? values["electricity_transfer"] ?? undefined;

function aboutSeries({ rows, resolution, missing }: Series, now: number): string {
  const steps = [...new Set(rows.map((row) => length(row.to - row.from)))];
  const names = [...new Set(rows.flatMap((row) => Object.keys(row.values)))];
  const ago = (at: number): string => (at > now ? `${length(at - now)} ahead` : `${length(now - at)} ago`);
  const fields = names.map((name) => {
    const filled = rows.filter((row) => typeof row.values[name] === "number");
    const [first, last] = [filled[0], filled.at(-1)];
    return `${safeName(name)} in ${filled.length}${first && last ? ` (from ${ago(first.from)} to ${ago(last.to)})` : ""}`;
  });
  return `${rows.length} rows of ${steps.slice(0, 4).join(" or ")}, called "${safeName(resolution)}"; ${fields.join("; ")}${missing.length ? `. Left out: ${missing.map(safeName).join(", ")}` : ""}`;
}
