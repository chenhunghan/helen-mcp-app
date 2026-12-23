/**
 * An imitation of Helen's sign-in and of Oma Helen's interface, with a person,
 * contracts and numbers of our own. docs/helen.md says who saw each part of the
 * real one. Guessed here: the pages' looks and texts, the redirect to a page of
 * its own before the sign-in form, every cookie's name and time but
 * `access-token`, `device-id` and `JSESSIONID`, that renewing changes the
 * cookie, the token's claims, and what `electricity-costs` holds beside the
 * names of its fields.
 *
 * It's strict where the real one may be: codes work once, only one version of
 * the login answers, and use is asked for in whole Finnish days and months.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { NoAnswer, type Exchange, type Reply } from "../../src/helen/send.ts";
import { addDays, dayOf, firstOfMonth, startOf } from "../../src/helen/time.ts";

export const PERSON = { username: "aino.kuvitelma@example.com", password: "Räntä&sade=7391" };
export const METER = "643007579876543210";
/** Everything of hers, for tests that look for it where it mustn't be */
export const PRIVATE = [PERSON.username, PERSON.password, METER, "Kuvitelma", "Aino", "Olematontie", "Kaarina", "20780", "Turku Artukainen", "Turku Energia", "PORSSI25", "Pörssisähkö", "PERUS22", "Marginaali", "8842017", "5531906", "0.39", "4.95", "18.742", "2023-05-16", "2025-09-01"];

const SITE_CLIENT = "239967c8-c1b3-4786-9cc9-035b181bfa75";
const APP_CLIENT = "7cde929b-a93b-4bea-985e-6782994d4114";
const HOUR = 3_600_000;

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] ?? c);
const html = (body: string, status = 200) => ({ status, type: "text/html;charset=UTF-8", body: `<!DOCTYPE html><html lang="fi"><head><title>Helen</title></head><body>${body}</body></html>` });
const json = (value: unknown, status = 200) => ({ status, type: "application/json", body: JSON.stringify(value) });
const wrong = (status: number, type: string, title: string) => json({ type, title, status }, status);
const NO_CONTRACT = wrong(403, "/problems/chart-data/no-relevant-contract", "No relevant contracts for delivery site in requested period");

interface Answer {
  status: number;
  type?: string;
  body?: string;
  location?: string;
  set?: string[];
  headers?: Record<string, string>;
}

export class FakeHelen {
  requests: { method: string; url: URL; headers: Record<string, string>; body: URLSearchParams }[] = [];
  /** Requests under way at the same time, at most */
  atOnce = 0;
  passwords = 0;
  clock = Date.parse("2026-03-17T10:20:00Z");
  /** Never answers these */
  hangs: (url: URL, method: string) => boolean = () => false;
  /** Answers with this in place of the usual */
  instead: (url: URL, method: string) => Answer | undefined = () => undefined;
  /** What comes after the right password */
  afterPassword: Answer | undefined;
  /** The new code gives cookies, but leaves asking for the token to Oma Helen */
  tokenOnlyByRefresh = false;
  /** As before 2026: only the login's own cookies can renew */
  noRefresh = false;
  tokenLasts = HOUR;
  /** Days until a day's use can be read */
  delay = 1;
  /** Meters that count by the hour have nothing by the quarter */
  quarters = true;

  #open = 0;
  #n = 0;
  #logins = new Map<string, { signedIn: boolean; client: string }>();
  #codes = new Map<string, string>();
  #tokens = new Set<string>();
  #renewals = new Map<string, string>();

  now = (): number => this.clock;
  wait = async (ms: number): Promise<void> => void (this.clock += ms);

  send = async (exchange: Exchange): Promise<Reply> => {
    this.atOnce = Math.max(this.atOnce, ++this.#open);
    try {
      await new Promise((resolve) => setImmediate(resolve));
      const url = new URL(exchange.url);
      this.requests.push({ method: exchange.method, url, headers: exchange.headers, body: new URLSearchParams(exchange.body) });
      if (this.hangs(url, exchange.method)) {
        this.clock += exchange.timeoutMs;
        throw new NoAnswer("connection", true);
      }
      this.clock += 200;
      const { status, type, body = "", location, set = [], headers = {} } = this.instead(url, exchange.method) ?? this.#answer(exchange);
      const all = new Map(Object.entries({ server: "nginx", ...(type && { "content-type": type }), ...(location && { location }), ...headers }));
      return { status, headers: { get: (name) => all.get(name.toLowerCase()) ?? null }, setCookies: set, body };
    } finally {
      this.#open--;
    }
  };

  /** Ends all sign-ins at login.helen.fi: from then on, only `/refresh` can renew. */
  forgetLogins(): void {
    this.#logins.clear();
  }
  forgetRenewals(): void {
    this.#renewals.clear();
  }
  forgetTokens(): void {
    this.#tokens.clear();
  }

  /** The same over HTTP, for the whole program: it's led here under Helen's own names (test/support/offline.mjs). */
  async listen(): Promise<{ address: string; close: () => void }> {
    const server: Server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk)).on("end", () => {
        const headers = Object.fromEntries(Object.entries(req.headersDistinct).map(([name, value]) => [name === "cookie" ? "Cookie" : name === "authorization" ? "Authorization" : name, (value ?? []).join(", ")]));
        void this.send({ url: new URL(req.url ?? "/", `https://${req.headers.host}`), method: req.method === "POST" ? "POST" : "GET", headers, body: Buffer.concat(chunks).toString("utf8"), timeoutMs: 0 }).then(
          ({ status, headers: h, setCookies, body }) => {
            const named = ["server", "content-type", "location"].flatMap((name) => (h.get(name) ? [[name, h.get(name) ?? ""] as const] : []));
            res.writeHead(status, { ...Object.fromEntries(named), "set-cookie": setCookies }).end(body);
          },
          () => undefined,
        );
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    return { address: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => (server.closeAllConnections(), void server.close()) };
  }

  #answer({ url, method, headers, body }: Exchange): Answer {
    const cookies = new Map((headers["Cookie"] ?? "").split("; ").map((c) => [c.slice(0, c.indexOf("=")), c.slice(c.indexOf("=") + 1)] as const));
    const at = `${method} ${url.hostname}${url.pathname}`;
    if (url.hostname === "login.helen.fi") return this.#login(at, url, cookies, new URLSearchParams(body));
    if (at === "GET www.helen.fi/authResponse") {
      if (!this.#spend(url, SITE_CLIENT)) return html("<h1>Virhe</h1>", 400);
      // An older address and version: neither answers any more
      const on = `https://api.omahelen.fi/v14/login?redirect=${encodeURIComponent("https://web.oma.helen.fi/personal")}&lang=fi`;
      return html(`<a href="/fi">Etusivu</a><a href="${esc(on)}" target="_top">Jatka</a>`);
    }
    if (at === "GET api.oma.helen.fi/v21/login") {
      const to = new URLSearchParams({ response_type: "code", scope: "openid", client_id: APP_CLIENT, redirect_uri: "https://api.oma.helen.fi/v20/", state: `st-${++this.#n}`, locale: url.searchParams.get("lang") ?? "fi" });
      return { status: 302, location: `https://login.helen.fi/uas/oauth2/authorization?${to}` };
    }
    if (at === "GET api.oma.helen.fi/v20/") {
      if (!this.#spend(url, APP_CLIENT)) return wrong(400, "/problems/login/code", "Bad code");
      const device = `dev-${++this.#n}-5b1f`;
      const token = this.#token();
      return {
        status: 302,
        location: "https://web.oma.helen.fi/personal",
        set: [
          ...(this.tokenOnlyByRefresh ? [] : [`access-token=${token}; Domain=.oma.helen.fi; Path=/; Secure`]),
          `device-id=${device}; Domain=.oma.helen.fi; Path=/; Secure; Max-Age=31536000`,
          ...(this.noRefresh ? [] : [this.#renewal(device)]),
        ],
      };
    }
    if (url.hostname !== "api.oma.helen.fi" || !url.pathname.startsWith("/v28/")) return html("<h1>404</h1>", 404);
    if (at === "POST api.oma.helen.fi/v28/refresh") {
      const mine = cookies.get("refresh-token") ?? "";
      const device = this.#renewals.get(mine);
      if (!device || headers["x-device-id"] !== device) return wrong(401, "/problems/unauthorized", "Unauthorized");
      this.#renewals.delete(mine);
      return { ...json({ access_token: this.#token() }), set: [this.#renewal(device)] };
    }
    const bearer = (headers["Authorization"] ?? "").replace(/^Bearer /, "");
    const end = this.#tokens.has(bearer) ? (JSON.parse(Buffer.from(bearer.split(".")[1] ?? "", "base64url").toString()) as { exp: number }).exp * 1000 : 0;
    if (end <= this.clock) return wrong(401, "/problems/unauthorized", "Unauthorized");
    return method === "GET" ? this.#data(url) : wrong(405, "/problems/method", "Method not allowed");
  }

  #login(at: string, url: URL, cookies: Map<string, string>, form: URLSearchParams): Answer {
    if (at.endsWith("/uas/oauth2/authorization")) {
      const client = url.searchParams.get("client_id") ?? "";
      const back = { [SITE_CLIENT]: "https://www.helen.fi/authResponse", [APP_CLIENT]: "https://api.oma.helen.fi/v20/" }[client];
      if (!back || url.searchParams.get("redirect_uri") !== back || url.searchParams.get("response_type") !== "code") return html("<h1>invalid_request</h1>", 400);
      let id = cookies.get("JSESSIONID") ?? "";
      const set: string[] = [];
      if (!this.#logins.has(id)) {
        id = `js${++this.#n}F00D`;
        set.push(`JSESSIONID=${id}; Path=/uas; Secure; HttpOnly`);
      }
      this.#logins.set(id, { signedIn: this.#logins.get(id)?.signedIn ?? false, client });
      return { status: 302, location: `/uas/authn/view?state=${encodeURIComponent(url.searchParams.get("state") ?? "")}`, set };
    }
    const login = this.#logins.get(cookies.get("JSESSIONID") ?? "");
    if (!at.endsWith("login.helen.fi/uas/authn/view") || !login) return html("<h1>Istunto on vanhentunut</h1>", 404);
    const state = url.searchParams.get("state") ?? "";
    const passOn = () => {
      const code = `code-${++this.#n}-9c2e`;
      this.#codes.set(code, login.client);
      const to = login.client === SITE_CLIENT ? "https://www.helen.fi/authResponse" : "https://api.oma.helen.fi/v20/";
      return html(`<h1>Pääsy sallittu</h1><form action="${to}" method="get"><input type="hidden" name="code" value="${code}"><input type="hidden" name="state" value="${esc(state)}"><button>Jatka</button></form><script>document.forms[0].submit()</script>`);
    };
    const ask = (error = "") =>
      html(`${error}<form action="/uas/haku" method="get"><input name="q"></form><form action="/uas/authn/view?state=${encodeURIComponent(state)}" method="post"><input type="hidden" name="lomake" value="kirjaudu"><input type="text" name="username"><input type="password" name="password"><button>Kirjaudu</button></form><a href="https://www.helen.fi/unohtunut">Unohtuiko salasana?</a>`);
    if (login.signedIn) return passOn();
    if (at.startsWith("GET")) return ask();
    this.passwords++;
    if (form.get("username") !== PERSON.username || form.get("password") !== PERSON.password || form.get("lomake") !== "kirjaudu") return ask("<p>Väärä käyttäjätunnus tai salasana</p>");
    if (this.afterPassword) return this.afterPassword;
    login.signedIn = true;
    return passOn();
  }

  #spend(url: URL, client: string): boolean {
    const code = url.searchParams.get("code") ?? "";
    const good = this.#codes.get(code) === client && url.searchParams.get("state") !== null;
    this.#codes.delete(code);
    return good;
  }

  #token(): string {
    const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const now = Math.floor(this.clock / 1000);
    const token = `${part({ alg: "RS256" })}.${part({ sub: "8842017", iss: "https://api.oma.helen.fi", iat: now, exp: now + this.tokenLasts / 1000, kuvitelma: "Aino" })}.sig${++this.#n}`;
    this.#tokens.add(token);
    return token;
  }

  #renewal(device: string): string {
    const value = `rt-${++this.#n}-77aa31`;
    this.#renewals.set(value, device);
    return `refresh-token=${value}; Domain=.oma.helen.fi; Path=/v28/refresh; Secure; HttpOnly; Max-Age=${30 * 24 * 3600}`;
  }

  contracts = [
    contract({ id: 5531900, code: "PERUS22", name: "Perussähkö", starts: "2023-05-16", ends: "2025-09-01", prices: [["Perusmaksu", 4.95, "€/kk", true], ["Energia", 9.11, "snt/kWh", false]] }),
    contract({ id: 5531906, code: "PORSSI25", name: "Pörssisähkö", starts: "2025-09-01", ends: null, prices: [["Perusmaksu", 4.95, "€/kk", true], ["Marginaali", 0.39, "snt/kWh", false]] }),
  ];

  #data(url: URL): Answer {
    if (url.pathname === "/v28/contract/list") return json({ contracts: this.contracts, failed_sources: [] });
    const [start, stop] = ["start", "stop"].map((name) => Date.parse(url.searchParams.get(name) ?? ""));
    if (start === undefined || stop === undefined || !(start < stop) || startOf(dayOf(start)) !== start || startOf(dayOf(stop)) !== stop) return wrong(422, "/problems/validation", "Not on a boundary");
    if (url.pathname === "/v28/chart-data/electricity/spot-prices/daily") return json(series("quarter", start, stop, { electricity_spot_prices_vat: ["c/kWh", (n) => 18.742 + n / 100], electricity_spot_prices: ["c/kWh", (n) => 14.934 + n / 100] }));

    const [, meter, what] = /^\/v28\/chart-data\/(\d+)\/(electricity|electricity-costs)$/.exec(url.pathname) ?? [];
    const resolution = url.searchParams.get("resolution") ?? "";
    const mine = this.contracts.filter((c) => c.gsrn === meter);
    const channel = mine.some((c) => c.domain === "electricity-transfer") ? "osv" : "oh";
    if (!meter || !mine.length) return wrong(404, "/problems/not-found", "Not found");
    if (!["quarter", "hour", "day", "month"].includes(resolution) || url.searchParams.get("channel") !== channel) return wrong(422, "/problems/validation", "Bad query");
    if (resolution === "month" && [start, stop].some((at) => !dayOf(at).endsWith("-01"))) return wrong(422, "/problems/validation", "Start must be on the month boundary");
    const began = Math.min(...mine.map((c) => startOf(c.start_date.slice(0, 10))));
    if (stop <= began) return NO_CONTRACT;
    const readable = startOf(addDays(dayOf(this.clock), -this.delay));
    const there = (from: number, to: number) => to > began && from < readable && (resolution !== "quarter" || this.quarters);
    const perDay = { quarter: 96, hour: 24, day: 1, month: 1 / 30 }[resolution as "quarter"];
    if (what === "electricity-costs") {
      const cost = (n: number) => 21.37 + n;
      return json(series(resolution, start, stop, { electricity_energy_cost: ["€", (n) => cost(n) / 1.255], electricity_energy_cost_vat: ["€", cost], electricity_energy_fixed_cost_vat: ["€", () => 4.95], ambient_temperature: ["°C", () => -3.4] }, there));
    }
    // From four years on, the grid's values are dropped, and nothing says so but missing_series
    if (channel === "osv" && stop - start > 1461 * 24 * HOUR) return json({ ...series(resolution, start, stop, { electricity_transfer: ["kWh", () => null] }), missing_series: ["electricity_transfer"] });
    return json(
      series(resolution, start, stop, { [channel === "osv" ? "electricity_transfer" : "electricity"]: ["kWh", () => 12.48 / perDay], ambient_temperature: ["°C", () => -3.4], electricity_spot_prices_vat: ["c/kWh", () => 7.123], electricity_spot_prices: ["c/kWh", () => 5.676] }, there),
    );
  }
}

function contract({ id, code, name, starts, ends, prices }: { id: number; code: string; name: string; starts: string; ends: string | null; prices: [string, number, string, boolean][] }) {
  const address = { city: "KAARINA", country: "Suomi", country_code: "FI", postal_code: "20780", postal_area: "KAARINA", street_address: "Olematontie 3 A 7" };
  return {
    billing: { address, billing_method: "e-invoice", bills_per_year: 12 },
    contract_id: id,
    gsrn: METER,
    customer_id: 8842017,
    delivery_site: { address, grid_company_name: "Turku Energia Sähköverkot Oy", gsrn: METER, id: 654321 },
    domain: "electricity",
    start_date: `${starts}T00:00:00`,
    end_date: ends && `${ends}T00:00:00`,
    products: [
      {
        id: code,
        name,
        localized_name: { fi: name, sv: name, en: name },
        product_type: "energy",
        components: prices.map(([label, price, unit, monthly]) => ({ id: `${code}_${label}`, name: label, price, price_without_vat: price / 1.255, price_unit: unit, is_base_price: monthly, prices: [{ price, price_unit: unit, start_date: `${starts}T21:00:00Z`, status: "valid" }] })),
      },
    ],
    attributes: null,
  };
}

function series(resolution: string, start: number, stop: number, fields: Record<string, [unit: string, value: (n: number) => number | null]>, there: (from: number, to: number) => boolean = () => true) {
  const utc = (at: number) => new Date(at).toISOString().replace(".000", "");
  const rows: Record<string, unknown>[] = [];
  for (let from = start, n = 0; from < stop; n++) {
    const to = resolution === "month" ? startOf(firstOfMonth(dayOf(from), 1)) : resolution === "day" ? startOf(addDays(dayOf(from), 1)) : from + (resolution === "hour" ? HOUR : HOUR / 4);
    const values = Object.entries(fields).map(([name, [, value]]) => [name, there(from, to) ? value(n) : null] as const);
    rows.push({ start: utc(from), stop: utc(to), ...Object.fromEntries(values) });
    from = to;
  }
  const each = (value: (name: string) => unknown) => Object.fromEntries(Object.keys(fields).map((name) => [name, value(name)]));
  return {
    start: utc(start),
    stop: utc(stop),
    resolution,
    units: each((name) => fields[name]?.[0]),
    ids: each((name) => (name.startsWith("ambient") ? "Turku Artukainen" : name.includes("spot") ? name : METER)),
    data_start_times: each(() => utc(start)),
    data_stop_times: each(() => utc(stop)),
    series: rows,
    missing_series: [] as string[],
  };
}
