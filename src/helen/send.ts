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
