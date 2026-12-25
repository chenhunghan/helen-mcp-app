/** The server's own objects and tools in this process, with an imitation of Helen and its clock around them. */
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { Desk } from "../../src/desk.ts";
import type { Env } from "../../src/env.ts";
import { Objects } from "../../src/local/objects.ts";
import { createServer } from "../../src/server.ts";
import { HelenVault, USER_AGENT } from "../../src/vault-do.ts";
import { Vault } from "../../src/vault.ts";
import { FakeHelen, PERSON } from "../emulator/helen.ts";
import { KEY, PIN } from "./desk.ts";

export { PIN };
export const ORIGIN = "https://helen.example";

/** Only Cloudflare carries a function to a Durable Object (test/relay.test.ts). */
function withoutRelay(vaults: Env["VAULT"]): Env["VAULT"] {
  const get = (id: DurableObjectId) =>
    new Proxy(vaults.get(id), {
      get: (vault, method) => {
        const call = Reflect.get(vault, method) as ((...args: unknown[]) => unknown) | undefined;
        return call && ((...args: unknown[]) => call(...args.filter((a) => typeof a !== "function")));
      },
    });
  const ns = { jurisdiction: () => ns, idFromName: (name: string) => vaults.idFromName(name), get };
  return ns as unknown as Env["VAULT"];
}

/** What Store keeps in a file, in memory. */
class MemoryStore {
  readonly kept = new Map<string, unknown>();
  get = (o: string, key: string): unknown => structuredClone(this.kept.get(`${o} ${key}`));
  put = (o: string, key: string, value: unknown): void => void this.kept.set(`${o} ${key}`, structuredClone(value));
  delete = (o: string, key: string): boolean => this.kept.delete(`${o} ${key}`);
  list = (o: string, prefix: string): Map<string, unknown> =>
    new Map([...this.kept].filter(([k]) => k.startsWith(`${o} ${prefix}`)).map(([k, v]) => [k.slice(o.length + 1), structuredClone(v)]));
  commit = (): void => undefined;
}

export class TestServer {
  readonly helen = new FakeHelen();
  readonly store = new MemoryStore();
  readonly env: Env;
  private objects: Objects<Env>;
  private n = 0;

  constructor(o: { pin?: string; local?: boolean } = {}) {
    const { helen } = this;
    const TestVault = class extends HelenVault {
      constructor(ctx: DurableObjectState, env: Env) {
        super(ctx, env);
        // As it runs, but by the imitation's clock, and waiting takes no time
        this.vault = new Vault(ctx.storage, { pin: env.OWNER_PIN, encryptionKey: KEY }, helen.now);
        this.desk = new Desk({ vault: this.vault, send: helen.send, userAgent: USER_AGENT, now: helen.now, wait: helen.wait });
      }
    };
    this.objects = new Objects<Env>(this.store, { HelenVault: TestVault });
    this.env = {
      VAULT: withoutRelay(this.objects.namespace("HelenVault") as Env["VAULT"]),
      OWNER_PIN: o.pin ?? PIN,
      TOKEN_ENCRYPTION_KEY: KEY,
      ...(o.local !== false && { LOCAL: { reset: "npx helen-mcp-app reset", send: helen.send } }),
    };
    this.objects.env = this.env;
  }

  get vault() {
    return this.env.VAULT.get(this.env.VAULT.idFromName("owner"));
  }

  /** A new PIN is in use after this, as the program does it. */
  restart(): void {
    this.objects.restart();
  }

  /** Signs in at Helen as the page does; the answer is the desk's. */
  async signIn(person = PERSON) {
    const tx = `sign-in-${++this.n}`;
    await this.vault.putSignIn(tx, { kind: "signin", browser: "", stage: "login" });
    const answer = await this.vault.signIn(tx, 0, { ...person });
    this.helen.requests = [];
    return answer;
  }

  /** An assistant's view: calls a tool and gives the text of its answer. */
  async assistant() {
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test", version: "1" });
    await Promise.all([createServer(this.env, ORIGIN).connect(b as never), client.connect(a)]);
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const { content, isError = false } = await client.callTool({ name, arguments: args });
      return { text: (content as { text: string }[]).map((c) => c.text).join("\n"), isError };
    };
    return Object.assign(client, { call, say: async (...what: Parameters<typeof call>): Promise<string> => (await call(...what)).text });
  }
}
