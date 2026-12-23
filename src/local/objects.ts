/**
 * Runs Durable Object classes in this process, with what they rely on:
 * - one instance per name, and one process for all of them;
 * - a call starts only when no other is between two storage steps. Storage
 *   answers at once here, so it's enough that each call starts in a turn of its own;
 * - arguments and answers are copies, and what a call stored is on the disk
 *   before its answer is heard.
 */
import type { Store } from "./storage.ts";

type Instance = Record<string, (...args: unknown[]) => unknown>;
type ObjectClass<Env> = new (ctx: DurableObjectState, env: Env) => object;

const ownTurn = () => new Promise<void>((resolve) => setImmediate(resolve));

export class Objects<Env> {
  /** The bindings each object gets; set before the first call, since they lead back here. */
  env!: Env;
  /** Calls at work. One may be waiting for Helen, so the server never ends before it's done. */
  working = 0;
  private instances = new Map<string, Instance>();

  /** `classes` by name: the names are part of what's stored, so never change them. */
  constructor(
    private store: Pick<Store, "get" | "put" | "delete" | "list" | "commit">,
    private classes: Record<string, ObjectClass<Env>>,
  ) {}

  /** Forgets what the objects have in memory, like a new deployment: they read `env` again. */
  restart(): void {
    this.instances.clear();
  }

  /** What `env` holds for a Durable Object binding. */
  namespace(className: string): unknown {
    const ns = {
      // Everything is on this computer
      jurisdiction: () => ns,
      idFromName: (name: string) => name,
      get: (name: string) => this.stub(`${className}/${name}`),
    };
    return ns;
  }

  private stub(object: string): unknown {
    return new Proxy(
      {},
      {
        get: (_, method) =>
          // Not a promise, though it has a method for every name
          method === "then" || typeof method === "symbol"
            ? undefined
            : async (...args: unknown[]) => {
                const copies = structuredClone(args);
                this.working++;
                try {
                  await ownTurn();
                  return structuredClone(await this.instance(object)[method]!(...copies));
                } finally {
                  this.working--;
                  this.store.commit();
                }
              },
      },
    );
  }

  private instance(object: string): Instance {
    let o = this.instances.get(object);
    if (!o) {
      const Class = this.classes[object.slice(0, object.indexOf("/"))]!;
      o = new Class({ storage: this.storage(object) } as unknown as DurableObjectState, this.env) as Instance;
      this.instances.set(object, o);
    }
    return o;
  }

  private storage(object: string) {
    const { store } = this;
    return {
      get: async (key: string) => store.get(object, key),
      put: async (key: string, value: unknown) => store.put(object, key, value),
      delete: async (key: string) => store.delete(object, key),
      list: async ({ prefix = "", ...other }: { prefix?: string } = {}) => {
        // Better than an answer that quietly isn't what was asked for
        if (Object.keys(other).length) throw new Error(`list() doesn't know ${Object.keys(other).join(", ")} here`);
        return store.list(object, prefix);
      },
    };
  }
}
