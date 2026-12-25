/**
 * One request from this computer, on a connection of its own. Not fetch(): in
 * Node.js it sends a request again by itself after some answers (421), and a
 * password must go out once.
 */
import { request } from "node:https";
import { MOST_BYTES, NoAnswer, refuses, type Reply, type Send } from "../helen/send.ts";

export const sendOnce: Send = ({ url, method, headers, body, timeoutMs }) =>
  new Promise<Reply>((resolve, reject) => {
    const signal = AbortSignal.timeout(timeoutMs);
    let reached: NoAnswer["reached"] = "nothing";
    let fail = () => reject(new NoAnswer(reached, signal.aborted));
    const length = method === "POST" ? { "Content-Length": String(Buffer.byteLength(body ?? "")) } : {};
    // Uncompressed: nothing here unpacks an answer
    const req = request(url.href, { method, headers: { ...headers, ...length, "Accept-Encoding": "identity" }, agent: false, signal });
    req.once("socket", (socket) => socket.once("secureConnect", () => (reached = "connection")));
    req.once("response", (res) => {
      reached = "beginning";
      const chunks: Buffer[] = [];
      let size = 0;
      const start = { status: res.statusCode ?? 0, headers: { get: (name: string) => [res.headers[name.toLowerCase()] ?? []].flat().join(", ") || null }, setCookies: res.headers["set-cookie"] ?? [], body: "" };
      if (refuses(start)) fail = () => resolve(start);
      res.on("data", (chunk: Buffer) => {
        chunks.push(chunk);
        if ((size += chunk.length) <= MOST_BYTES) return;
        // First, or what has come so far could still pass for the whole answer
        fail();
        req.destroy();
      });
      res.once("end", () => resolve({ ...start, body: Buffer.concat(chunks).toString("utf8") }));
      // An answer that breaks off ends with "close" only
      res.once("close", () => fail()).once("error", () => fail());
    });
    // Without "close", an answer that is neither would be waited for forever (101)
    req.once("error", () => fail()).once("close", () => fail());
    req.end(body);
  });
