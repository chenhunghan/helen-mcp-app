/** One request to Helen from a Cloudflare Worker. */
import { MOST_BYTES, NoAnswer, refuses, type Exchange, type Reply } from "./helen/send.ts";

/** `refused` hears of a no as soon as it begins. */
export const fetchOnce = async ({ url, method, headers, body, timeoutMs }: Exchange, refused?: (no: Reply) => Promise<void>): Promise<Reply> => {
  // Not AbortSignal.timeout(): it would keep the Durable Object awake, and that costs, for as long as it could have taken
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), timeoutMs);
  let reached: NoAnswer["reached"] = "nothing";
  let no: Reply | undefined;
  try {
    const res = await fetch(url, { method, headers, redirect: "manual", signal: stop.signal, ...(body !== undefined && { body }) });
    reached = "beginning";
    const start: Reply = { status: res.status, headers: res.headers, setCookies: res.headers.getSetCookie(), body: "" };
    if (refuses(start)) no = start;
    if (no) await refused?.(no);
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of res.body ?? []) {
      if ((size += chunk.length) > MOST_BYTES) throw new Error("Too long");
      chunks.push(chunk);
    }
    return { ...start, body: await new Blob(chunks).text() };
  } catch {
    if (no) return no;
    // The error's own words could hold an address
    throw new NoAnswer(reached, stop.signal.aborted);
  } finally {
    clearTimeout(timer);
  }
};
