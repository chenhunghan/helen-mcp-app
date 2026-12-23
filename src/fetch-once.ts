/** One request to Helen from a Cloudflare Worker. */
import { MOST_BYTES, NoAnswer, type Send } from "./helen/send.ts";

export const fetchOnce: Send = async ({ url, method, headers, body, timeoutMs }) => {
  // Not AbortSignal.timeout(): it would keep the Durable Object awake, and that costs, for as long as it could have taken
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), timeoutMs);
  let reached: NoAnswer["reached"] = "nothing";
  try {
    const res = await fetch(url, { method, headers, redirect: "manual", signal: stop.signal, ...(body !== undefined && { body }) });
    reached = "beginning";
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of res.body ?? []) {
      if ((size += chunk.length) > MOST_BYTES) throw new Error("Too long");
      chunks.push(chunk);
    }
    return { status: res.status, headers: res.headers, setCookies: res.headers.getSetCookie(), body: await new Blob(chunks).text() };
  } catch {
    // The error's own words could hold an address
    throw new NoAnswer(reached, stop.signal.aborted);
  } finally {
    clearTimeout(timer);
  }
};
