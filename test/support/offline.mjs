/**
 * Loaded into every test, and into the program when a test runs it as a whole
 * (NODE_OPTIONS): nothing goes past this computer. With an imitation's address
 * in FAKE_HELEN, every HTTPS request is led there under the name it asked for.
 */
import { Agent } from "node:https";
import net from "node:net";

const local = (host) => host === undefined || ["127.0.0.1", "localhost", "::1"].includes(host);
const refuse = (host) => new Error(`The tests keep this program off the internet (${host})`);

const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const options = Array.isArray(args[0]) ? args[0][0] : args[0];
  const host = typeof options === "object" ? options?.host : typeof args[1] === "string" ? args[1] : undefined;
  if (!local(host)) {
    process.nextTick(() => this.destroy(refuse(host)));
    return this;
  }
  return connect.apply(this, args);
};
Agent.prototype.createConnection = (options, done) => {
  if (!process.env.FAKE_HELEN) return void done(refuse(options.host));
  const to = new URL(process.env.FAKE_HELEN);
  done(null, net.connect({ host: to.hostname, port: Number(to.port) }));
};
