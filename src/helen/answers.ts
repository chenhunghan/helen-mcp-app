/**
 * Reads the answers of Oma Helen's interface. Something that isn't as we know
 * it is an error, never an empty list: a wrong question can get status 200 and
 * an answer without the values.
 */
import { HelenError } from "./errors.ts";
import { dayOf } from "./time.ts";

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown): string | undefined => (typeof value === "string" && value.trim() ? value : undefined);
const amount = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) ? value : undefined);
const objects = (value: unknown): Json[] => (Array.isArray(value) ? value.filter(isObject) : []);
const unknownForm = (what: string) => new HelenError("unexpected", `Helen's answer has no ${what} as this program knows it.`);

/** With tax. */
export interface Price {
  name: string;
  price: number;
  /** "€/month" or "c/kWh", or what Helen wrote if it's something else */
  unit: string;
  /** By the month, not by use */
  monthly: boolean;
  /** A new price that Helen has confirmed already, and the Finnish day it begins */
  next?: { price: number; from: string };
}

export interface Product {
  /** "energy" or "transfer", as far as known */
  type: string;
  /** Such as "spot-electricity" */
  kinds: string[];
  name: string;
  prices: Price[];
}

export interface Contract {
  /** The metering point's number (GSRN), which use and costs are asked by */
  meter: string;
  /** "electricity", "electricity-transfer", "electricity-production", heat and others */
  domain: string;
  /** Finnish days. The end is the first day without it. */
  starts: string | undefined;
  ends: string | undefined;
  /** Until when it can't be ended. That's a guess from its name. */
  fixedUntil: string | undefined;
  street: string | undefined;
  /** The company that owns the grid there */
  grid: string | undefined;
  products: Product[];
  /** The contract that follows this one */
  next: { name: string; starts: string | undefined } | undefined;
}

const day = (value: unknown): string | undefined => /^\d{4}-\d{2}-\d{2}/.exec(text(value) ?? "")?.[0];
/** The Finnish day of a moment in UTC */
const dayAt = (value: unknown): string | undefined => {
  const at = Date.parse(text(value) ?? "");
  return Number.isNaN(at) ? undefined : dayOf(at);
};
const UNITS = new Map([
  ["€/kk", "€/month"],
  ["snt/kWh", "c/kWh"],
]);
const named = (thing: Json): string => (isObject(thing["localized_name"]) ? text(thing["localized_name"]["fi"]) : undefined) ?? text(thing["name"]) ?? "";

function readPrice(part: Json, now: number): Price[] {
  const price = amount(part["price"]);
  if (price === undefined || part["is_valid_price"] === false) return [];
  const unit = text(part["price_unit"]) ?? "";
  // Helen lists forecasts too, with another status
  const later = objects(part["prices"])
    .filter((p) => p["status"] === "valid" && Date.parse(text(p["start_date"]) ?? "") > now)
    .sort((a, b) => String(a["start_date"]).localeCompare(String(b["start_date"])))[0];
  const [next, from] = [amount(later?.["price"]), dayAt(later?.["start_date"])];
  return [{ name: named(part), price, unit: UNITS.get(unit) ?? unit, monthly: part["is_base_price"] === true, ...(next !== undefined && from && next !== price && { next: { price: next, from } }) }];
}

export function readContracts(answer: unknown, now: number): { contracts: Contract[]; /** Helen couldn't ask all of its own systems */ incomplete: boolean } {
  if (!isObject(answer) || !Array.isArray(answer["contracts"])) throw unknownForm("list of contracts");
  const contracts = answer["contracts"].map((c: unknown): Contract => {
    if (!isObject(c)) throw unknownForm("contract");
    const site = isObject(c["delivery_site"]) ? c["delivery_site"] : {};
    const renewal = isObject(c["attributes"]) ? c["attributes"]["contract_renewal"] : undefined;
    return {
      meter: String(c["gsrn"] ?? ""),
      domain: text(c["domain"]) ?? "",
      starts: day(c["start_date"]),
      ends: day(c["end_date"]),
      fixedUntil: day(c["fixed_term_end_date"]),
      street: isObject(site["address"]) ? text(site["address"]["street_address"]) : undefined,
      grid: text(site["grid_company_name"]),
      products: objects(c["products"]).map((p) => ({
        type: text(p["product_type"]) ?? "",
        kinds: Array.isArray(p["product_subtypes"]) ? p["product_subtypes"].filter((kind) => typeof kind === "string") : [],
        name: named(p),
        prices: objects(p["components"]).flatMap((part) => readPrice(part, now)),
      })),
      next: isObject(renewal) ? { name: text(renewal["name"]) ?? "", starts: day(renewal["start_date"]) } : undefined,
    };
  });
  return { contracts, incomplete: Array.isArray(answer["failed_sources"]) && answer["failed_sources"].length > 0 };
}

export const RESOLUTIONS = ["quarter", "hour", "day", "month"] as const;
export type Resolution = (typeof RESOLUTIONS)[number];

export interface Row {
  /** Milliseconds */
  from: number;
  to: number;
  /** By Helen's own names. Null where Helen has none, or not yet. */
  values: Record<string, number | null>;
}

export interface Series {
  resolution: string;
  units: Record<string, string>;
  rows: Row[];
  /** What Helen says it left out */
  missing: string[];
}

/** One of `wants` must be there, if only as null: Helen can leave them all out and still answer 200. */
export function readSeries(answer: unknown, wants: readonly string[]): Series {
  if (!isObject(answer) || !Array.isArray(answer["series"])) throw unknownForm("series");
  const rows = answer["series"].map((row: unknown): Row => {
    const from = isObject(row) ? Date.parse(text(row["start"]) ?? "") : NaN;
    const to = isObject(row) ? Date.parse(text(row["stop"]) ?? "") : NaN;
    if (!isObject(row) || !(from < to)) throw unknownForm("time");
    const values = Object.entries(row).filter((entry): entry is [string, number | null] => entry[1] === null || amount(entry[1]) !== undefined);
    return { from, to, values: Object.fromEntries(values) };
  });
  const missing = Array.isArray(answer["missing_series"]) ? answer["missing_series"].filter((name) => typeof name === "string") : [];
  if (wants.every((name) => missing.includes(name) || !rows.some((row) => name in row.values))) {
    throw new HelenError("unexpected", "Helen answered without the values. They may not be there yet, or the time asked for may be too long.");
  }
  const units = isObject(answer["units"]) ? Object.entries(answer["units"]).filter((entry): entry is [string, string] => typeof entry[1] === "string") : [];
  return { resolution: text(answer["resolution"]) ?? "", units: Object.fromEntries(units), rows, missing };
}
