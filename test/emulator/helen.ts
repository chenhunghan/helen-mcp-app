/**
 * An imitation of Helen's sign-in and of Oma Helen's interface, with a person,
 * contracts and numbers of our own. Its steps, addresses, cookies and fields
 * are built as `npm run probe` saw the real ones in December 2026.
 * docs/helen.md says what's still a guess; "covered" marks names that the probe
 * doesn't show, so ours are invented.
 *
 * It's strict where the real one may be: codes and renewals work once, only one
 * version of the login answers, and use is asked for in whole Finnish days and
 * months.
 */
import { createServer, type RequestListener, type Server } from "node:http";
import { createServer as createSecure } from "node:https";
import type { AddressInfo } from "node:net";
import { NoAnswer, type Exchange, type Reply } from "../../src/helen/send.ts";
import { addDays, dayOf, startOf } from "../../src/helen/time.ts";
import { VAT, averageSpot, nextRow, purchasedSpot, quartersIn, sum, used, type Quarter } from "./meter.ts";

export const PERSON = { username: "aino.kuvitelma@example.com", password: "Räntä&sade=7391" };
export const METER = "643007579876543210";
/** Everything of hers, for tests that look for it where it mustn't be */
export const PRIVATE = [PERSON.username, PERSON.password, METER, "Kuvitelma", "Aino", "Olematontie", "Kaarina", "20780", "Turku Artukainen", "Turku Energia", "PORSSI25", "Pörssisähkö", "PERUS22", "Marginaali", "8842017", "5531906", "0.39", "4.95", "9.11", "2023-05-16", "2025-09-01", "NDEAFIHH", "Nordea", "77441207"];
/** What no tool may ever say: everything above but the products, prices, days and the home's street */
export const SECRET = [PERSON.username, PERSON.password, METER, "Aino", "20780", "8842017", "5531906", "NDEAFIHH", "Nordea", "77441207", "Laskutustie", "654321", "990017"];

const SITE_CLIENT = "239967c8-c1b3-4786-9cc9-035b181bfa75";
const APP_CLIENT = "7cde929b-a93b-4bea-985e-6782994d4114";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] ?? c);
/** A page with as many kB, links and scripts as the real one */
function html(body: string, { status = 200, kB = 0, links = 0, scripts = 0 } = {}): Answer {
  const page = `<!DOCTYPE html><html lang="fi"><head><title>Helen</title>${"<script></script>".repeat(scripts)}</head><body>${body}${'<a href="https://www.helen.fi/ohje">Ohje</a>'.repeat(links)}</body></html>`;
  return { status, type: "text/html;charset=UTF-8", body: page + " ".repeat(Math.max(0, kB * 1000 - page.length)) };
}
const json = (value: unknown, status = 200): Answer => ({ status, type: "application/json", body: JSON.stringify(value) });
const wrong = (status: number, type: string, title: string) => json({ type, title, status }, status);
const unauthorized = () => wrong(401, "/problems/unauthorized", "Unauthorized");
const NO_CONTRACT = wrong(403, "/problems/chart-data/no-relevant-contract", "No relevant contracts for delivery site in requested period");

export interface Answer {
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
  /** Passwords that came, right or wrong */
  passwords = 0;
  clock = Date.parse("2026-03-17T10:20:00Z");
  /** What the person's password is now */
  password = PERSON.password;
  /** Never answers these */
  hangs: (url: URL, method: string) => boolean = () => false;
  /** Answers with this in place of the usual */
  instead: (url: URL, method: string) => Answer | undefined = () => undefined;
  /** What comes after the right password */
  afterPassword: Answer | undefined;
  /** Runs before an answer goes out, to hold it back */
  before: (url: URL) => Promise<void> = async () => undefined;
  tokenLasts = HOUR;
  renewalLasts = DAY;
  /** Days until a day's use can be read */
  delay = 1;
  /** Days that never got a reading, by the day */
  unread: string[] = [];
  /** The exchange's prices are known until the end of this many days from today. By 15 it's the next day's too. */
  pricesUntil: number | undefined;

  #open = 0;
  #n = 0;
  #logins = new Map<string, { signedIn: boolean; client: string }>();
  #codes = new Map<string, string>();
  #tokens = new Set<string>();
  #renewals = new Map<string, { device: string; until: number }>();

  now = (): number => this.clock;
  wait = async (ms: number): Promise<void> => void (this.clock += ms);

  send = async (exchange: Exchange): Promise<Reply> => {
    this.atOnce = Math.max(this.atOnce, ++this.#open);
    try {
      await new Promise((resolve) => setImmediate(resolve));
      const url = new URL(exchange.url);
      this.requests.push({ method: exchange.method, url, headers: exchange.headers, body: new URLSearchParams(exchange.body) });
      await this.before(url);
      if (this.hangs(url, exchange.method)) {
        this.clock += exchange.timeoutMs;
        throw new NoAnswer("connection", true);
      }
      this.clock += 200;
      const { status, type, body = "", location, set = [], headers = {} } = this.instead(url, exchange.method) ?? this.#answer(exchange);
      const all = new Map(Object.entries({ ...(type && { "content-type": type }), ...(location && { location }), ...headers }));
      return { status, headers: { get: (name) => all.get(name.toLowerCase()) ?? null }, setCookies: set, body };
    } finally {
      this.#open--;
    }
  };

  /** Ends every sign-in, as if a day had passed: only the password helps then. */
  endSessions(): void {
    this.#logins.clear();
    this.#renewals.clear();
    this.#tokens.clear();
  }
  /** Ends the access tokens, which renewing replaces. */
  forgetTokens(): void {
    this.#tokens.clear();
  }

  /** The same over HTTP, or HTTPS with a certificate, for the whole program: it's led here under Helen's own names (test/support/offline.mjs, test/built/preload.mjs). */
  async listen(certificate?: { key: Buffer; cert: Buffer }): Promise<{ address: string; port: number; close: () => void }> {
    const answer: RequestListener = (req, res) => {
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
    };
    const server: Server = certificate ? createSecure(certificate, answer) : createServer(answer);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    return { address: `http://127.0.0.1:${port}`, port, close: () => (server.closeAllConnections(), void server.close()) };
  }

  #answer({ url, method, headers, body }: Exchange): Answer {
    const cookies = new Map((headers["Cookie"] ?? "").split("; ").map((c) => [c.slice(0, c.indexOf("=")), c.slice(c.indexOf("=") + 1)] as const));
    const at = `${method} ${url.hostname}${url.pathname}`;
    if (url.hostname === "login.helen.fi") return this.#login(at, url, cookies, new URLSearchParams(body));
    if (at === "GET www.helen.fi/authResponse") {
      if (!this.#spend(url, SITE_CLIENT)) return html("<h1>Virhe</h1>", { status: 400 });
      // An older address and version: neither answers any more
      const on = `https://api.omahelen.fi/v2/login?redirect=${encodeURIComponent("https://web.oma.helen.fi/")}&lang=fi`;
      return {
        ...html(`<a href="${esc(on)}" target="_top">Jatka</a>`, { kB: 3, scripts: 1 }),
        headers: { server: "cloudflare", "cf-ray": "0" },
        // covered
        set: ["EPiStateMarker=1; path=/", "vaihe=2; path=/; secure", "a1-b2-c3-d4-e5=3; path=/", ".AspNetCore.Session=4; path=/; httponly", "ARRAffinity=5; Path=/; Domain=www.helen.fi", "ARRAffinitySameSite=5; Path=/; Domain=www.helen.fi"],
      };
    }
    const server = { server: "Kestrel" };
    if (at === "GET api.oma.helen.fi/v21/login") {
      const to = new URLSearchParams({ response_type: "code", scope: "openid", client_id: APP_CLIENT, redirect_uri: "https://api.oma.helen.fi/v20/", state: `st-${++this.#n}`, ui_locales: url.searchParams.get("lang") ?? "fi" });
      return { status: 302, location: `https://login.helen.fi/uas/oauth2/authorization?${to}`, headers: server, set: [`login-nonce=n${this.#n}; Path=/; Secure; Max-Age=3600`] };
    }
    if (at === "GET api.oma.helen.fi/v20/") {
      if (!this.#spend(url, APP_CLIENT)) return wrong(400, "/problems/login/code", "Bad code");
      const device = `dev-${++this.#n}-5b1f`;
      return {
        status: 302,
        location: "https://web.oma.helen.fi/?lang=fi",
        headers: server,
        set: [`access-token=${this.#token()}; Domain=.oma.helen.fi; Path=/; Secure; Max-Age=120`, this.#renewal(device), `device-id=${device}; Domain=.oma.helen.fi; Path=/; Secure; Max-Age=86400`],
      };
    }
    if (url.hostname !== "api.oma.helen.fi" || !url.pathname.startsWith("/v28/")) return html("<h1>404</h1>", { status: 404 });
    if (at === "POST api.oma.helen.fi/v28/refresh") {
      const mine = cookies.get("refresh-token") ?? "";
      const known = this.#renewals.get(mine);
      if (!known || known.until <= this.clock || headers["x-device-id"] !== known.device) return unauthorized();
      this.#renewals.delete(mine);
      return { ...json({ access_token: this.#token() }), headers: server, set: [this.#renewal(known.device)] };
    }
    const bearer = (headers["Authorization"] ?? "").replace(/^Bearer /, "");
    const end = this.#tokens.has(bearer) ? (JSON.parse(Buffer.from(bearer.split(".")[1] ?? "", "base64url").toString()) as { exp: number }).exp * 1000 : 0;
    if (end <= this.clock) return unauthorized();
    return { ...(method === "GET" ? this.#data(url) : wrong(405, "/problems/method", "Method not allowed")), headers: server };
  }

  #login(at: string, url: URL, cookies: Map<string, string>, form: URLSearchParams): Answer {
    const view = (state: string) => `/uas/authn/12/view?_id=${++this.#n}&entityID=${encodeURIComponent(state)}&locale=fi`;
    if (at.endsWith("/uas/oauth2/authorization")) {
      const client = url.searchParams.get("client_id") ?? "";
      const back = { [SITE_CLIENT]: "https://www.helen.fi/authResponse", [APP_CLIENT]: "https://api.oma.helen.fi/v20/" }[client];
      if (!back || url.searchParams.get("redirect_uri") !== back || url.searchParams.get("response_type") !== "code") return html("<h1>invalid_request</h1>", { status: 400 });
      let id = cookies.get("JSESSIONID") ?? "";
      const set: string[] = [];
      if (!this.#logins.has(id)) {
        id = `js${++this.#n}F00D`;
        // covered
        set.push(`uas1=${id}; Path=/uas; Secure; HttpOnly`, `JSESSIONID=${id}; Path=/uas; Secure; HttpOnly`);
      }
      this.#logins.set(id, { signedIn: this.#logins.get(id)?.signedIn ?? false, client });
      return { status: 302, location: view(url.searchParams.get("state") ?? ""), set };
    }
    const login = this.#logins.get(cookies.get("JSESSIONID") ?? "");
    const state = url.searchParams.get("entityID") ?? "";
    if (!login) return html("<h1>Istunto on vanhentunut</h1>", { status: 404 });
    if (at === "GET login.helen.fi/uas/authn/12/view") {
      if (login.signedIn) {
        const code = `code-${++this.#n}-9c2e`;
        this.#codes.set(code, login.client);
        const [to, size] = login.client === SITE_CLIENT ? ["https://www.helen.fi/authResponse", { kB: 7, scripts: 9 }] : ["https://api.oma.helen.fi/v20/", { kB: 9, links: 5, scripts: 7 }];
        return html(`<h1>Pääsy sallittu</h1><form action="${to}" method="get"><input type="hidden" name="code" value="${code}"><input type="hidden" name="state" value="${esc(state)}"><button>Jatka</button></form>`, size);
      }
      const error = url.searchParams.has("virhe") ? "<p>Väärä käyttäjätunnus tai salasana</p>" : "";
      return html(`${error}<form action="/uas/authn/3f1c-77-4b-9a-c2/submit?entityID=${encodeURIComponent(state)}&locale=fi" method="post"><input type="text" name="username"><input type="password" name="password"><button>Kirjaudu</button></form>`, { kB: 7, links: 5, scripts: 8 });
    }
    if (at !== "POST login.helen.fi/uas/authn/3f1c-77-4b-9a-c2/submit") return html("<h1>404</h1>", { status: 404 });
    this.passwords++;
    if (form.get("username") !== PERSON.username || form.get("password") !== this.password) return { status: 302, location: `${view(state)}&virhe=1` };
    if (this.afterPassword) return this.afterPassword;
    login.signedIn = true;
    return { status: 302, location: view(state) };
  }

  #spend(url: URL, client: string): boolean {
    const code = url.searchParams.get("code") ?? "";
    const good = this.#codes.get(code) === client && url.searchParams.get("state") !== null;
    this.#codes.delete(code);
    return good;
  }

  #token(): string {
    const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
    // covered: "kanava"
    const token = `${part({ alg: "RS256" })}.${part({ user_id: "8842017", exp: Math.floor((this.clock + this.tokenLasts) / 1000), kanava: "Aino" })}.${"sig".repeat(30)}${++this.#n}`;
    this.#tokens.add(token);
    return token;
  }

  #renewal(device: string): string {
    const value = `rt-${++this.#n}-77aa31`;
    this.#renewals.set(value, { device, until: this.clock + this.renewalLasts });
    return `refresh-token=${value}; Domain=.oma.helen.fi; Path=/; Secure; HttpOnly; Max-Age=86400`;
  }

  contracts = [
    contract({ id: 5531900, code: "PERUS22", name: "Perussähkö", starts: "2023-05-16", ends: "2025-09-01", prices: [["Perusmaksu", 4.95, "€/kk"], ["Energia", 9.11, "snt/kWh"]] }),
    contract({ id: 5531906, code: "PORSSI25", name: "Pörssisähkö", starts: "2025-09-01", kinds: ["spot-electricity"], prices: [["Perusmaksu", 4.95, "€/kk"], ["Marginaali", 0.39, "c/kWh"]] }),
    contract({ id: 5531907, domain: "electricity-transfer", code: "1102", name: "Yleissiirto", starts: "2023-05-16", prices: [["Perusmaksu", 11.2, "€/kk"], ["Siirto", 5.31, "snt/kWh"], ["Sähkövero", 2.71828, "snt/kWh"]] }),
  ];

  #data(url: URL): Answer {
    if (url.pathname === "/v28/contract/list") return json({ contracts: this.contracts, failed_sources: [] });
    const [start, stop] = ["start", "stop"].map((name) => Date.parse(url.searchParams.get(name) ?? ""));
    if (start === undefined || stop === undefined || !(start < stop) || startOf(dayOf(start)) !== start || startOf(dayOf(stop)) !== stop) return wrong(422, "/problems/validation", "Not on a boundary");
    if (url.pathname === "/v28/chart-data/electricity/spot-prices/daily") {
      const today = dayOf(this.clock);
      const known = startOf(addDays(today, 1 + (this.pricesUntil ?? (this.clock >= startOf(today) + 15 * HOUR ? 1 : 0))));
      const forecasts = ["low", "low_vat", "high", "high_vat", "price", "price_vat"].map((name) => `electricity_spot_prices_forecast_${name}`);
      return json({ ...series("quarter", start, stop, { ...PRICES, ...HOURLY }, (_, to) => to <= known), missing_series: forecasts });
    }
    const [, meter, what] = /^\/v28\/chart-data\/(\d+)\/(electricity|electricity-costs)$/.exec(url.pathname) ?? [];
    const resolution = url.searchParams.get("resolution") ?? "";
    const mine = this.contracts.filter((c) => c.gsrn === meter);
    if (!meter || !mine.length) return wrong(404, "/problems/not-found", "Not found");
    const channel = mine.some((c) => c.domain === "electricity") ? "oh" : "osv";
    if (!["quarter", "hour", "day", "month"].includes(resolution) || url.searchParams.get("channel") !== channel) return wrong(422, "/problems/validation", "Bad query");
    if (resolution === "month" && [start, stop].some((at) => !dayOf(at).endsWith("-01"))) return wrong(422, "/problems/validation", "Start must be on the month boundary");
    const contracts = mine.filter((c) => c.domain === (channel === "oh" ? "electricity" : "electricity-transfer"));
    const began = Math.min(...contracts.map((c) => startOf(c.start_date.slice(0, 10))));
    if (stop <= began) return NO_CONTRACT;
    const readable = startOf(addDays(dayOf(this.clock), 1 - this.delay));
    const there = (from: number, to: number) => to > began && from < readable && !this.unread.includes(dayOf(from));
    /** Only what was read counts, also in a month that's not over */
    const read = (value: (q: Quarter[]) => number) => (q: Quarter[]) => value(q.filter(({ at }) => at >= began && at < readable));
    const purchased: Fields = resolution === "quarter" || resolution === "hour" ? {} : both("purchased_electricity_spot_prices", "c/kWh", METER, read(purchasedSpot), there);
    if (what === "electricity-costs") {
      const cost = both("electricity_energy_cost", "€", METER, read((q) => sum(q.map((x) => (x.kWh * priceAt(contracts, x)) / 100 / VAT))), there);
      const fixed = both("electricity_energy_fixed_cost", "€", METER, read((q) => sum(q.map((x) => feeAt(contracts, x))) / VAT), there);
      const { electricity_energy_cost = none, ...costVat } = cost;
      const { electricity_energy_fixed_cost = none, ...fixedVat } = fixed;
      return json(series(resolution, start, stop, { electricity_energy_cost, ...fixedVat, ...costVat, electricity_energy_fixed_cost, ...purchased, ...WEATHER(this.clock), ...PRICES }));
    }
    const name = channel === "osv" ? "electricity_transfer" : "electricity";
    // From four years on, the grid's values are dropped, and nothing says so but missing_series
    if (channel === "osv" && stop - start > 1461 * DAY) return json({ ...series(resolution, start, stop, { [name]: { unit: "kWh", id: METER, value: () => null } }), missing_series: [name] });
    return json(series(resolution, start, stop, { ...(resolution === "quarter" ? {} : WEATHER(this.clock)), [name]: { unit: "kWh", id: METER, value: read(used), there }, ...PRICES, ...purchased }));
  }
}

interface Field {
  unit: string;
  id: string;
  value: (quarters: Quarter[]) => number | null;
  /** Whether Helen has a value for this row */
  there?: (from: number, to: number) => boolean;
}
type Fields = Record<string, Field>;

const tidy = (value: number, decimals: number) => Number(value.toFixed(decimals));
/** One value without tax and one with it */
const both = (name: string, unit: string, id: string, value: (q: Quarter[]) => number, there?: Field["there"]): Fields => ({
  [name]: { unit, id, value: (q) => tidy(value(q), 10), ...(there && { there }) },
  [`${name}_vat`]: { unit, id, value: (q) => tidy(value(q) * VAT, 10), ...(there && { there }) },
});
const none: Field = { unit: "", id: "", value: () => null };
/** Helen names the one with tax first here */
const priceOf = (name: string, value: (q: Quarter[]) => number): Fields => Object.fromEntries(Object.entries(both(name, "c/kWh", "spot", value)).reverse());
const PRICES = priceOf("electricity_spot_prices", averageSpot);
const HOURLY = priceOf("electricity_spot_prices_hour_average", ([q]) => (q ? averageSpot(quartersIn(Math.floor(q.at / HOUR) * HOUR, (Math.floor(q.at / HOUR) + 1) * HOUR)) : NaN));
const WEATHER = (now: number): Fields => ({ ambient_temperature: { unit: "°C", id: "Turku Artukainen", value: (q) => tidy(8 - 11 * Math.cos((((q[0]?.at ?? 0) / DAY - 20) / 365.25) * 2 * Math.PI), 1), there: (_, to) => to <= now } });

/** With tax, for a kWh at that time */
function priceAt(contracts: FakeContract[], { at, spot }: Quarter): number {
  const parts = productAt(contracts, at)?.components.filter((c) => !c.is_base_price) ?? [];
  return sum(parts.map((c) => c.price)) + (parts.some((c) => c.name === "Marginaali") ? spot * VAT : 0);
}
const feeAt = (contracts: FakeContract[], { at }: Quarter): number => {
  const month = dayOf(at).slice(0, 7);
  const days = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate();
  return sum((productAt(contracts, at)?.components ?? []).filter((c) => c.is_base_price).map((c) => c.price)) / days / 96;
};
const productAt = (contracts: FakeContract[], at: number) => contracts.find((c) => startOf(c.start_date.slice(0, 10)) <= at && (!c.end_date || startOf(c.end_date.slice(0, 10)) > at))?.products[0];

interface Terms {
  id: number;
  code: string;
  name: string;
  starts: string;
  ends?: string;
  domain?: string;
  meter?: string;
  street?: string;
  kinds?: string[];
  prices: [name: string, price: number, unit: string][];
}
export type FakeContract = ReturnType<typeof contract>;
const words = (text: string) => ({ fi: text, sv: text, en: text });
const midnight = (day: string | undefined) => (day === undefined ? null : `${day}T00:00:00`);

export function contract({ id, code, name, starts, ends, domain = "electricity", meter = METER, street = "Olematontie 3 A 7", kinds = [], prices }: Terms) {
  const address = (street_address: string) => ({ city: "KAARINA", country: "Suomi", country_code: "FI", postal_code: "20780", postal_area: "KAARINA", street_address });
  return {
    // The bill goes to another address than the electricity
    billing: { address: address("Laskutustie 1"), billing_method: "e-invoice", bills_per_year: 12, e_invoice_bic: "NDEAFIHH", e_invoice_bank_name: { fi: "Nordea", sv: null, en: null }, has_pending_e_invoice: false },
    contract_id: id,
    // covered
    haltija: "Aino Kuvitelma",
    property_manager_id: null,
    payer_id: 8842017,
    external_key: "77441207",
    gsrn: meter,
    customer_id: 8842017,
    contract_partner_ids: [],
    delivery_site: { address: address(street), grid_company_name: "Turku Energia Sähköverkot Oy", gsrn: meter, id: 654321 },
    domain,
    end_date: midnight(ends),
    contract_end_date: midnight(ends),
    fixed_term_end_date: null as string | null,
    contract_stop_reason: ends ? "ended" : "none",
    products: [
      {
        attributes: domain === "electricity" ? null : { electricity_tax_category: "1" },
        // covered
        luokka: "A",
        id: code,
        name,
        localized_name: words(name),
        price_list_id: `${code}-1`,
        product_type: domain === "electricity" ? "energy" : "transfer",
        product_subtypes: kinds,
        components: prices.map(([label, price, unit]) => priced(`${code}_${label}`, label, price, unit, starts)),
        start_date: `${starts}T00:00:00`,
        end_date: midnight(ends),
        tarification_id: 12,
        // covered
        price_muutokset: [],
        price_muu_tieto: null,
        product_info_link: null,
        product_description: ends ? null : { text: { fi: name, sv: name, en: `${name}. `.repeat(12) }, link: { text: words("Lisää"), kohde: "tuote", kohde_id: "t1" } },
        components_description: null,
      },
    ],
    start_date: `${starts}T00:00:00`,
    pdf: domain === "electricity" ? "https://api.oma.helen.fi/sopimus.pdf" : null,
    production_distribution: ends || domain !== "electricity" ? null : { product_id: code, product_price_list_id: `${code}-1`, description: { alku_text: null, alku_components: [part("Tuuli", "#00aa00"), part("Vesi", "123456")] }, chart_data: { components: [{ color: "#00aa00", value: 60 }, { color: "123456", value: 40 }] } },
    related_delivery_site_id: null,
    attributes: {
      contract_created: `${starts}T08:00:00.000000Z`,
      contract_source: "web",
      // covered
      kanava: "verkko",
      contract_electricity_tax_category: domain === "electricity" ? "I" : "1",
      contract_can_be_renewed: false,
      contract_is_renewed: false,
      contract_renewal: null as { contract_id: number; name: string; start_date: string; end_date: string | null; old_contract_end_date: string } | null,
    },
    connection_point_id: domain === "electricity" ? null : 990017,
    passthrough_invoicing: false,
    is_oma_etu_plus: false,
    has_hsv_transfer: false,
  };
}

const part = (name: string, color: string) => ({ color, text: words(name), info_title: color === "123456" ? words(name) : null, info_description: color === "123456" ? words(`${name}. `.repeat(20)) : null });
const UNITS: Record<string, { fi: string; sv: string; en: string }> = { "€/kk": { fi: "€/kk", sv: "€/mån", en: "€/mo" } };

function priced(id: string, name: string, price: number, unit: string, starts: string) {
  const tax = name === "Sähkövero";
  const localized_price_unit = UNITS[unit] ?? { fi: "snt/kWh", sv: "c/kWh", en: "c/kWh" };
  const around = { price_prefix: null, price_postfix: tax ? words("vero") : null };
  const amount = { price, price_without_vat: tidy(price / VAT, 3), price_unit: unit };
  const past = { ...amount, localized_price_unit, ...around };
  return {
    id,
    name,
    localized_name: words(name),
    ...amount,
    ...around,
    // The first is over, and the second isn't
    prices: [
      { ...past, price: tidy(price * 1.1, 5), start_date: "2023-01-31T22:00:00Z", end_date: `${starts}T21:00:00Z`, status: "valid" },
      { ...past, start_date: `${starts}T21:00:00Z`, end_date: null as string | null, status: "valid" },
    ],
    localized_price_unit,
    is_base_price: unit === "€/kk",
    is_valid_price: true,
    // covered
    display_vuoro: 1,
    component_description: tax ? words("Vero menee valtiolle. ".repeat(6)) : null,
    component_info: null,
  };
}

function series(resolution: string, start: number, stop: number, fields: Fields, there: (from: number, to: number) => boolean = () => true) {
  const utc = (at: number) => new Date(at).toISOString().replace(".000", "");
  const rows: Record<string, unknown>[] = [];
  for (let from = start; from < stop; ) {
    const to = nextRow(resolution, from);
    const quarters = quartersIn(from, to);
    rows.push({ start: utc(from), stop: utc(to), ...Object.fromEntries(Object.entries(fields).map(([name, f]) => [name, there(from, to) && (f.there?.(from, to) ?? true) ? f.value(quarters) : null])) });
    from = to;
  }
  const each = (value: (field: Field) => unknown) => Object.fromEntries(Object.entries(fields).map(([name, field]) => [name, value(field)]));
  return {
    start: utc(start),
    stop: utc(stop),
    resolution,
    units: each((f) => f.unit),
    ids: each((f) => f.id),
    data_start_times: each(() => utc(start)),
    data_stop_times: each(() => utc(stop)),
    series: rows,
    missing_series: [] as string[],
  };
}
