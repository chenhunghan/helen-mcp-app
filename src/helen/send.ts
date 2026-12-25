/**
 * One request and its answer. How it's sent depends on where the program runs:
 * a `Send` sends it once, follows no redirect and keeps no cookies.
 */
export interface Exchange {
  url: URL;
  method: "GET" | "POST";
  headers: Record<string, string>;
  body?: string;
  timeoutMs: number;
}

export interface Reply {
  status: number;
  headers: { get(name: string): string | null };
  setCookies: string[];
  body: string;
}

export type Send = (exchange: Exchange) => Promise<Reply>;

/** It's a no as soon as it begins, also when the rest is lost: what the rest says can only soften it. */
export const refuses = ({ status, headers }: Pick<Reply, "status" | "headers">): boolean => status === 403 || status === 429 || headers.get("cf-mitigated") !== null;

/** Many times the longest answer known. A longer one is no answer: a part of it must never pass for the whole. */
export const MOST_BYTES = 8 * 1024 * 1024;

/** Nobody knows whether Helen got the request. */
export class NoAnswer extends Error {
  /** How far it came: not even a connection, a connection, or the beginning of an answer */
  readonly reached: "nothing" | "connection" | "beginning";
  readonly timedOut: boolean;

  constructor(reached: NoAnswer["reached"], timedOut: boolean) {
    super("No answer");
    this.name = "NoAnswer";
    this.reached = reached;
    this.timedOut = timedOut;
  }
}
