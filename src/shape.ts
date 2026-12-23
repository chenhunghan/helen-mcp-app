/**
 * What an answer from Helen looks like, without what it says. It's meant to be
 * shown to someone who helps with this program, so a name, an address, an
 * amount or an id must never come through, not even as the name of a field.
 * Only words on the lists here are ever printed.
 */
import { Page } from "./helen/page.ts";

/** Words in names of fields, cookies and addresses: Helen's own, and none that says something about a person */
const WORDS = new Set(
  `access account active actual address after agreement all allowed amount ambient and annual app application area at attributes auth authn authorization authresponse available average balance base basic basis begin bic bill
  billing bills building can cancelled capacity category center change channel charge chart city claims client code codes color comment community compensation company component components connection consumed consumer consumption contact content continue contract contracts cost costs
  count country created credit currency current customer daily data date day days default delivery demand description detail details device display distribution district document domain due duration effect effective electric electricity email end ended ends energy error errors
  estimate estimated event excluding exchange expires external extra failed fee fi field first fixed flex for forecast form from general given grid group gsrn has header heat hidden hour hourly humidity id identity ids impact in include included including index info interval invoice
  invoiced invoices is issue item items jsessionid key kind kwh lang language last level limit line link links list local locale localized location locked login logout main manager margin market max mean measurement measurements message messages messaging meta meter metering method min
  minimum maximum missing model month monthly name net network new next no normalized not note number oauth oauth2 of offer on open option options order organization origin other paid panel panels part partner passthrough password path payer payment pdf pending per percent percentage period
  periods permission personal phone plant plus point points post postal postfix power prefix prev previous price prices problem problems product production products profile property provider purchased quality quantity quarter quarterly rate read reading reason redirect reference refresh region
  registration related relative relay relevant remember renew renewable rented reset resolution response result return role roles saml scope scopes section sections series service session share signed site sites smart sold solar source sources spot standard start started starts state station status
  step stop stops street sub submit subtypes subtype sum supply switch symbol tarification tariff tax temperature template term terms text ticket time times title to token total totals transfer type types uas ubilogin unit units until update updated uri url usage use used user username
  userinfo utc valid validity value values vat version view visible voltage week weekday weekly without with xsrf csrf year yearly zone
  iss aud exp iat nbf jti azp acr amr nonce sid typ uid en sv`.split(/\s+/),
);

/** "electricity_energy_cost_vat" as it is, "meter_123" and "customerVirtanen" as "meter_?" and "customer?". */
export function safeName(name: string): string {
  if (WORDS.has(name.toLowerCase())) return name;
  const covered = name.replace(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+|[^A-Za-z_-]+/g, (word) => (WORDS.has(word.toLowerCase()) ? word : "?"));
  return covered.replace(/\?+/g, "?") || "?";
}

/** Protection in front of a site, by the names of its cookies. The rest of such a name is a number of its own. */
const GUARDS = ["TS", "BIGipServer", "visid_incap_", "incap_ses_", "nlbi_", "reese84", "__cf_bm", "cf_clearance", "_cfuvid", "ak_bmsc", "bm_", "_abck", "AWSALB", "ApplicationGatewayAffinity", "ARRAffinity", "datadome"];

export function safeCookie(name: string): string {
  const guard = GUARDS.find((g) => (g === "TS" ? /^TS[0-9a-f]{6,}/.test(name) : name.startsWith(g)));
  return guard ? `${guard}…` : safeName(name);
}

const HOSTS = ["login.helen.fi", "www.helen.fi", "api.oma.helen.fi", "web.oma.helen.fi", "api.omahelen.fi"];

/** "login.helen.fi/uas/oauth2/authorization, with code, state": the values stay out. */
export function safeAddress(url: URL): string {
  const host = HOSTS.includes(url.hostname) ? url.hostname : /\.(helen|omahelen)\.fi$/.test(url.hostname) ? "another address of Helen's" : "another site";
  const path = url.pathname.split("/").map((part) => (/^v\d\d?$/.test(part) || !part ? part : safeName(decoded(part)))).join("/");
  const query = [...new Set(url.searchParams.keys())].map(safeName);
  return `${host}${path}${query.length ? `, with ${query.join(", ")}` : ""}`;
}

function decoded(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return "?";
  }
}

/** Values that name a kind of thing. They're shown in fields that hold such a kind, and nowhere else. */
const KINDS = new Set(
  `electricity|electricity-transfer|electricity-production|heat|cool|district-heating|district-cooling|energy|transfer|production|rented-production|valid|invalid|estimated|quarter|hour|day|month|year|unknown
  |kWh|MWh|c/kWh|snt/kWh|€/kWh|€/MWh|€/kk|€/mån|€/mo|snt/kk|€|EUR|°C|%|bearer`.split(/\s*\|\s*/),
);
const NAMES_A_KIND = /(^|_)(domain|type|status|resolution|unit|channel)$/;

function textKind(value: string, key: string, parent: string): string {
  if (!value.trim()) return "empty text";
  if (KINDS.has(value) && (NAMES_A_KIND.test(key) || parent === "units" || parent.endsWith("_unit"))) return `"${value}"`;
  if (/^\/problems\/[a-z/-]+$/.test(value) && !value.split(/[/-]/).some((word) => word && !WORDS.has(word))) return `"${value}"`;
  if (/^\d{4}-\d{2}-\d{2}([T ][\d:.]+)?(Z|[+-][\d:]+)?$/.test(value)) return `date like ${value.replace(/\d/g, "0")}`;
  if (/^\d+$/.test(value)) return `text of ${value.length} digits`;
  return value.length > 100 ? "long text" : "text";
}

interface Shape {
  seen: number;
  nulls: number;
  numbers: { count: number; decimals: number; negative: boolean };
  kinds: Set<string>;
  objects: number;
  fields: Map<string, Shape>;
  lengths: number[];
  items: Shape | undefined;
}
const empty = (): Shape => ({ seen: 0, nulls: 0, numbers: { count: 0, decimals: 0, negative: false }, kinds: new Set(), objects: 0, fields: new Map(), lengths: [], items: undefined });

function add(shape: Shape, value: unknown, key: string, parent: string): void {
  shape.seen++;
  if (value === null || value === undefined) shape.nulls++;
  else if (Array.isArray(value)) {
    shape.lengths.push(value.length);
    shape.items ??= empty();
    for (const item of value) add(shape.items, item, key, parent);
  } else if (typeof value === "object") {
    shape.objects++;
    for (const [own, field] of Object.entries(value)) {
      const name = safeName(own);
      const inner = shape.fields.get(name) ?? empty();
      shape.fields.set(name, inner);
      add(inner, field, own, key);
    }
  } else if (typeof value === "number") {
    shape.numbers.count++;
    shape.numbers.decimals = Math.max(shape.numbers.decimals, String(value).split(".")[1]?.length ?? 0);
    shape.numbers.negative ||= value < 0;
  } else shape.kinds.add(typeof value === "string" ? textKind(value, key, parent) : "yes/no");
}

function draw(shape: Shape, indent: string, lines: string[]): string {
  const { numbers, kinds } = shape;
  const parts = [...kinds].sort().slice(0, 8);
  if (kinds.size > 8) parts.push("…");
  if (numbers.count) parts.push(`${numbers.decimals ? `number with up to ${numbers.decimals} decimals` : "whole number"}${numbers.negative ? ", some below zero" : ""}`);
  if (shape.lengths.length) {
    const [least, most] = [Math.min(...shape.lengths), Math.max(...shape.lengths)];
    parts.push(`list of ${least === most ? most : `${least} to ${most}`}${shape.items?.seen ? `: ${draw(shape.items, indent, lines)}` : ""}`);
  }
  if (shape.objects) {
    const drawn = [...shape.fields].map(([name, field]) => {
      const inner: string[] = [];
      const kind = draw(field, `${indent}  `, inner);
      return { name: `${name}${field.seen < shape.objects ? ` (in ${field.seen} of ${shape.objects})` : ""}`, kind, inner };
    });
    // Many fields of one kind, such as the start times of everything measured, take one line
    if (drawn.length > 2 && drawn.every(({ kind, inner }) => !inner.length && kind === drawn[0]?.kind)) parts.push(`fields ${drawn.map(({ name }) => name).join(", ")}, each ${drawn[0]?.kind}`);
    else {
      parts.push("fields");
      for (const { name, kind, inner } of drawn) lines.push(`${indent}${name}: ${kind}`, ...inner);
    }
  }
  if (shape.nulls) parts.push(parts.length ? `nothing (${shape.nulls} of ${shape.seen})` : "nothing");
  return parts.join(" or ") || "nothing";
}

/** Names of fields, kinds of values and how many. */
export function shapeOf(value: unknown): string[] {
  const shape = empty();
  add(shape, value, "", "");
  const lines: string[] = [];
  const top = draw(shape, "    ", lines);
  return [`  ${top}`, ...lines];
}

/** A web page's forms and links, without its words */
export function shapeOfPage(url: URL, html: string): string[] {
  const { forms, links, captcha, blocked } = new Page(url, html);
  const scripts = html.match(/<script\b/gi)?.length ?? 0;
  return [
    `  a web page of ${html.length < 1000 ? "less than 1" : Math.round(html.length / 1000)} kB, with ${links.length} links and ${scripts} scripts${/http-equiv=["']?refresh/i.test(html) ? ", leads on by itself" : ""}${captcha ? ", A CAPTCHA" : ""}${blocked ? ", A REFUSAL" : ""}`,
    ...links.filter((link) => link.pathname.includes("login") || link.hostname.startsWith("api.")).slice(0, 3).map((link) => `    link to ${safeAddress(link)}`),
    ...forms.slice(0, 6).map(({ action, method, fields }) => {
      const drawn = fields.filter((f) => f.name).map((f) => `${safeName(f.name)} (${safeName(f.type)}${f.type === "hidden" && f.value ? ", filled in" : ""})`);
      return `    form, ${method === "POST" ? "POST" : "GET"} to ${action ? safeAddress(action) : "no address"}: ${drawn.slice(0, 20).join(", ") || "no fields"}`;
    }),
  ];
}
