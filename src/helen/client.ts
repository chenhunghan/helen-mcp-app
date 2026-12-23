/** What can be read from Oma Helen, for one signed-in person. It changes nothing there. */
import { readContracts, readSeries, type Contract, type Resolution, type Series } from "./answers.ts";
import type { Session } from "./session.ts";
import { startOf } from "./time.ts";

/** From the first Finnish day to the one after the last. By the month, both must be the first of a month. */
export interface Period {
  from: string;
  until: string;
}

/** What use and costs are asked by. A contract is one. */
export type Metered = Pick<Contract, "meter" | "domain">;

/** Whose reading it is: the electricity company's, or the grid's when Helen has only the transfer */
const channelOf = (metered: Metered): "oh" | "osv" => (metered.domain === "electricity-transfer" ? "osv" : "oh");

/** A contract for electricity that's bought or brought, not made. */
export const forUse = ({ domain, meter }: Metered): boolean => (domain === "electricity" || domain === "electricity-transfer") && meter !== "";

export class Helen {
  readonly session: Session;
  readonly now: () => number;

  constructor(session: Session, now: () => number = Date.now) {
    this.session = session;
    this.now = now;
  }

  /** Helen collects the list from several systems. Its own app waits two minutes for it, but assistants give up sooner. */
  async contracts(): Promise<ReturnType<typeof readContracts>> {
    return readContracts(await this.session.read("contracts", "/contract/list", { include_transfer: "true", update: "true", include_products: "true" }, 60_000), this.now());
  }

  /** Electricity used, with the exchange price and the weather where Helen has them */
  async use(contract: Metered, resolution: Resolution, period: Period): Promise<Series> {
    const query = { ...between(period), resolution, channel: channelOf(contract) };
    return readSeries(await this.session.read(`use by ${resolution}`, `/chart-data/${encodeURIComponent(contract.meter)}/electricity`, query), ["electricity", "electricity_transfer"]);
  }

  /** What it cost, as Helen counts it */
  async costs(contract: Metered, resolution: Resolution, period: Period): Promise<Series> {
    const query = { ...between(period), resolution, channel: channelOf(contract) };
    return readSeries(await this.session.read(`costs by ${resolution}`, `/chart-data/${encodeURIComponent(contract.meter)}/electricity-costs`, query), ["electricity_energy_cost_vat", "electricity_energy_cost", "electricity_transfer_cost_vat", "electricity_transfer_cost"]);
  }

  /** The exchange's prices, by the quarter of an hour, the same for everyone */
  async exchangePrices(period: Period): Promise<Series> {
    return readSeries(await this.session.read("exchange prices", "/chart-data/electricity/spot-prices/daily", between(period)), ["electricity_spot_prices_vat", "electricity_spot_prices"]);
  }
}

const between = ({ from, until }: Period) => ({ start: new Date(startOf(from)).toISOString(), stop: new Date(startOf(until)).toISOString() });
