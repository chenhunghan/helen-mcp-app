/** The vault and the desk as they run, with an imitation of Helen and its clock, so that every date is known. */
import { Desk } from "../../src/desk.ts";
import type { Question } from "../../src/questions.ts";
import { Vault, type VaultStorage } from "../../src/vault.ts";
import { FakeHelen, PERSON } from "../emulator/helen.ts";

export const PIN = "2468";
export const KEY = "ab".repeat(32);

type Row = { start: string; stop: string } & Record<string, unknown>;

/** What a Durable Object stores, in memory. */
export class MemoryStorage implements VaultStorage {
  readonly kept = new Map<string, unknown>();
  get = async <T>(key: string) => structuredClone(this.kept.get(key)) as T | undefined;
  put = async (key: string, value: unknown) => void this.kept.set(key, structuredClone(value));
  delete = async (key: string) => this.kept.delete(key);
  list = async <T>({ prefix }: { prefix: string }) => new Map([...this.kept].filter(([key]) => key.startsWith(prefix))) as Map<string, T>;
}

export class Office {
  readonly helen = new FakeHelen();
  readonly storage = new MemoryStorage();
  vault = this.open();
  desk = this.sit();
  private n = 0;

  private open(): Vault {
    return new Vault(this.storage, { pin: PIN, encryptionKey: KEY }, this.helen.now);
  }
  private sit(): Desk {
    return new Desk({ vault: this.vault, send: this.helen.send, userAgent: "helen-mcp-app/test", now: this.helen.now, wait: this.helen.wait });
  }
  /** Forgets what's in memory only, as a Durable Object that slept. */
  restart(): void {
    this.vault = this.open();
    this.desk = this.sit();
  }

  /** Changes the rows of each answer whose address has this in it. */
  rewrite(address: string, change: (row: Row) => void): void {
    const { send } = this.helen;
    this.helen.send = async (exchange) => {
      const reply = await send(exchange);
      if (!exchange.url.href.includes(address)) return reply;
      const answer = JSON.parse(reply.body) as { series: Row[] };
      answer.series.forEach(change);
      return { ...reply, body: JSON.stringify(answer) };
    };
    this.restart();
  }

  /** As the page does it */
  async signIn(person = PERSON) {
    const tx = `sign-in-${++this.n}`;
    await this.vault.putSignIn(tx, { kind: "signin", browser: "", stage: "login" });
    return this.desk.signIn(tx, 0, { ...person });
  }

  /** Signed in, with nothing asked yet */
  static async open(prepare: (helen: FakeHelen) => void = () => undefined): Promise<Office> {
    const office = new Office();
    prepare(office.helen);
    const answer = await office.signIn();
    if (!answer.ok) throw new Error(answer.message);
    office.helen.requests = [];
    return office;
  }

  /** The answer's words, or why there's none. */
  async say(question: Question): Promise<string> {
    const answer = await this.desk.ask(question);
    return answer.ok ? answer.value : `${answer.problem}: ${answer.message}`;
  }

  get paths(): string[] {
    return this.helen.requests.map((r) => `${r.method} ${r.url.hostname}${r.url.pathname}`);
  }
}
