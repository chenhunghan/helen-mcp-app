/** A person's contracts, by the home that they're for. */
import type { Contract } from "./helen/answers.ts";
import { forUse, type Metered } from "./helen/client.ts";
import { Unclear } from "./periods.ts";

/** One meter, with the contracts for the electricity that's used there */
export interface Home extends Metered {
  street: string;
  contracts: Contract[];
}

export const runs = ({ starts, ends }: Contract, today: string): boolean => (starts === undefined || starts <= today) && (ends === undefined || ends > today);

export function homesOf(contracts: readonly Contract[], today: string): Home[] {
  const homes = new Map<string, Contract[]>();
  for (const contract of contracts.filter(forUse)) homes.set(contract.meter, [...(homes.get(contract.meter) ?? []), contract]);
  return [...homes].map(([meter, own]) => {
    const now = own.filter((c) => runs(c, today));
    // Helen can have only the grid transfer, when somebody else sells the electricity
    const sold = (now.length ? now : own).some((c) => c.domain === "electricity");
    return { meter, domain: sold ? "electricity" : "electricity-transfer", street: own.find((c) => c.street)?.street ?? "a home without an address", contracts: own };
  });
}

const plain = (text: string) => text.toLowerCase().replace(/\s+/g, " ").trim();

/** The home that's meant. With several, the one that has a contract now, if it's the only one. */
export function homeOf(homes: readonly Home[], today: string, wanted?: string): Home {
  if (!homes.length) throw new Unclear("Helen's list has no contract for electricity in this account.");
  const list = (of: readonly Home[]) => of.map((h) => h.street).join("; ");
  const partly = wanted === undefined ? homes.filter((h) => h.contracts.some((c) => runs(c, today))) : homes.filter((h) => plain(h.street).includes(plain(wanted)));
  // "Olematontie 3 A 7" is a part of "Olematontie 3 A 70" too
  const exactly = wanted === undefined ? [] : partly.filter((h) => plain(h.street) === plain(wanted));
  const found = exactly.length ? exactly : partly;
  const [home] = found.length ? found : wanted === undefined ? homes : [];
  if (!home) throw new Unclear(`There's no such home. These are: ${list(homes)}.`);
  if ((found.length || homes.length) > 1) throw new Unclear(`There are several homes. Ask the user which one, and give it in place: ${list(found.length ? found : homes)}.`);
  return home;
}
