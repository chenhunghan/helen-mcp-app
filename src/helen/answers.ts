/**
 * Reads the answers of Oma Helen's interface. Something that isn't as we know
 * it is an error, never an empty list: a wrong question can get status 200 and
 * an answer without the values.
 */
import { HelenError } from "./errors.ts";

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown): string | undefined => (typeof value === "string" && value.trim() ? value : undefined);
const amount = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) ? value : undefined);
const objects = (value: unknown): Json[] => (Array.isArray(value) ? value.filter(isObject) : []);
const unknownForm = (what: string) => new HelenError("unexpected", `Helen's answer has no ${what} as this program knows it.`);

export interface Price {
  name: string;
  /** With tax, in the unit beside it */
  price: number;
  unit: string;
  /** By the month, not by use */
  monthly: boolean;
}

export interface Product {
  /** "energy" or "transfer", as far as known */
  type: string;
  code: string;
  name: string;
  prices: Price[];
}

export interface Contract {
  id: string;
  /** The metering point's number (GSRN), which use and costs are asked by */
  meter: string;
  /** "electricity", "electricity-transfer", "electricity-production", heat and others */
  domain: string;
  /** Finnish days. The end is the first day without it. */
  starts: string | undefined;
  ends: string | undefined;
  street: string | undefined;
  products: Product[];
}

const day = (value: unknown): string | undefined => /^\d{4}-\d{2}-\d{2}/.exec(text(value) ?? "")?.[0];

export function readContracts(answer: unknown): { contracts: Contract[]; /** Helen couldn't ask all of its own systems */ incomplete: boolean } {
  if (!isObject(answer) || !Array.isArray(answer["contracts"])) throw unknownForm("list of contracts");
  const contracts = answer["contracts"].map((c: unknown): Contract => {
    if (!isObject(c)) throw unknownForm("contract");
    const address = isObject(c["delivery_site"]) ? c["delivery_site"]["address"] : undefined;
    return {
      id: String(c["contract_id"] ?? ""),
      meter: String(c["gsrn"] ?? ""),
      domain: text(c["domain"]) ?? "",
      starts: day(c["start_date"]),
      ends: day(c["end_date"]),
      street: isObject(address) ? text(address["street_address"]) : undefined,
      products: objects(c["products"]).map((p) => ({
        type: text(p["product_type"]) ?? "",
        code: text(p["id"]) ?? "",
        name: text(p["name"]) ?? "",
        prices: objects(p["components"]).flatMap((part) => {
          const price = amount(part["price"]);
          return price === undefined ? [] : [{ name: text(part["name"]) ?? "", price, unit: text(part["price_unit"]) ?? "", monthly: part["is_base_price"] === true }];
        }),
      })),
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
