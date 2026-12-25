/** Stands in for `cloudflare:workers` in the local build: the same Durable Object classes, run by ./objects.ts. */
export class DurableObject<Env = unknown> {
  protected ctx: DurableObjectState;
  protected env: Env;
  constructor(ctx: DurableObjectState, env: Env) {
    this.ctx = ctx;
    this.env = env;
  }
}

/** Only the Worker needs it: here a call goes on when its assistant has gone. */
export const waitUntil = (_work: Promise<unknown>): void => undefined;
