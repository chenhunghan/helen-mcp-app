/**
 * Where requests to Helen leave from. Cloudflare runs the Worker's `fetch`
 * handler in Finland (`placement` in wrangler.jsonc), but not Durable Objects:
 * they stay where they were made. So the object still decides what is asked and
 * when, and hands each exchange back to the handler that called it.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { waitUntil } from "cloudflare:workers";
import { vaultOf, type Env } from "./env.ts";
import { fetchOnce } from "./fetch-once.ts";
import { NoAnswer, type Exchange, type Reply, type Send } from "./helen/send.ts";

/** An exchange and what came of it, as they can cross between the two: errors lose their class on the way, so they go as data */
type Asked = Omit<Exchange, "url"> & { url: string };
type Heard = { reply: Omit<Reply, "headers"> & { headers: [string, string][] } } | { none: Pick<NoAnswer, "reached" | "timedOut"> };
/** It throws only when the handler itself is gone. A no is told at once: the handler can be gone before the page that comes with it is there. */
export type Relay = (request: Asked, refused: (no: Heard) => void) => Promise<Heard>;

const carried = (reply: Reply): Heard => ({ reply: { ...reply, headers: [...(reply.headers as Headers)] } });

const relay: Relay = async (request, refused) => {
  try {
    return carried(await fetchOnce({ ...request, url: new URL(request.url) }, async (no) => refused(carried(no))));
  } catch (err) {
    const { reached, timedOut } = err as NoAnswer;
    return { none: { reached, timedOut } };
  }
};

/** In the `fetch` handler: a call to the vault that may ask Helen. */
export function visit<P extends Promise<unknown>>(env: Env, call: (vault: ReturnType<typeof vaultOf>, relay?: Relay) => P): P {
  // On the owner's computer everything leaves from there
  if (env.LOCAL) return call(vaultOf(env));
  const work = call(vaultOf(env), relay);
  // An assistant that gives up doesn't cut a visit off: Cloudflare keeps the handler for 30 more seconds
  waitUntil(Promise.resolve(work).catch(() => undefined));
  return work;
}

const current = new AsyncLocalStorage<{ relay: Relay | undefined }>();

/** In the Durable Object: what `run` asks of Helen goes through `relay`, also when it has to wait for its turn. */
export const through = <T>(relay: Relay | undefined, run: () => T): T => current.run({ relay }, run);

/** Beyond the handler's own limit. Without one here, a handler that's lost could keep every later question waiting */
const MARGIN_MS = 5_000;

/**
 * Without a relay it leaves from the object itself: from a page of the version
 * before an update, and once the handler is gone, long after its assistant.
 * What was read by then isn't lost, and a renewed login is kept.
 */
export const relayed: Send = async (request) => {
  const way = current.getStore();
  if (!way?.relay) return fetchOnce(request);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let no: Heard | undefined;
  const lost = new Promise<Heard>((resolve) => {
    timer = setTimeout(() => {
      way.relay = undefined;
      resolve(no ?? { none: { reached: "nothing", timedOut: true } });
    }, request.timeoutMs + MARGIN_MS);
  });
  let heard: Heard;
  try {
    heard = await Promise.race([way.relay({ ...request, url: request.url.href }, (refused) => void (no = refused)), lost]);
  } catch {
    way.relay = undefined;
    if (!no) {
      // It may have been sent: only what's read with the token is asked for again. The rest is a sign-in, whose addresses can hold a code that's good once, or its renewal
      if (request.method !== "GET" || !request.headers["Authorization"]) throw new NoAnswer("nothing", false);
      return fetchOnce(request);
    }
    heard = no;
  } finally {
    clearTimeout(timer);
  }
  if ("none" in heard) throw new NoAnswer(heard.none.reached, heard.none.timedOut);
  return { ...heard.reply, headers: new Headers(heard.reply.headers) };
};
