/**
 * Loaded into the built command before it runs: what it asks Helen goes to the
 * imitation. Any other address outside this computer is refused and written down.
 */
import { appendFileSync } from "node:fs";
import net from "node:net";

const { TEST_HELEN_PORT, TEST_NOTES } = process.env;
const IMITATED = new Set(["login.helen.fi", "www.helen.fi", "api.oma.helen.fi"]);
const HERE = new Set(["127.0.0.1", "localhost", "::1"]);

const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const [options, then] = Array.isArray(args[0]) ? args[0] : args;
  const host = options.host ?? "localhost";
  if (options.path || HERE.has(host)) return connect.apply(this, args);
  if (IMITATED.has(host)) return connect.call(this, { ...options, host: "127.0.0.1", port: Number(TEST_HELEN_PORT) }, then);
  appendFileSync(`${TEST_NOTES}/strays`, `${host}\n`);
  process.nextTick(() => this.destroy(new Error("Blocked by the test")));
  return this;
};

// The pause between two requests to Helen (src/helen/session.ts), which these tests would wait for hundreds of times
const later = globalThis.setTimeout;
globalThis.setTimeout = (run, ms, ...args) => later(run, ms === 1000 ? 1 : ms, ...args);

if (process.argv[2] === "serve") appendFileSync(`${TEST_NOTES}/servers`, `${process.pid}\n`);

if (process.env.TEST_REJECTION) {
  setTimeout(() => {
    console.error("something a library says");
    void Promise.reject(new Error("nobody waits for this"));
  }, 300);
}
