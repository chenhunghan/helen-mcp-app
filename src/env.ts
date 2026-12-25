import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import type { Send } from "./helen/send.ts";
import type { HelenVault } from "./vault-do.ts";

export interface Env {
  /** The owner's PIN: asked before an app is connected and before Settings opens */
  OWNER_PIN?: string;
  /**
   * Optional: seals the login for Helen at rest (`openssl rand -hex 32`, Worker
   * secret). Without it the Worker generates a key once and keeps it.
   */
  TOKEN_ENCRYPTION_KEY?: string;
  /** Set by the build while this copy has no update workflow (src/updates.ts) */
  UPDATES_OFF?: string;
  VAULT: DurableObjectNamespace<HelenVault>;
  /** Set only by src/local/: the server runs on the owner's own computer, where there's no OAuth */
  LOCAL?: OwnComputer;
  OAUTH_PROVIDER?: OAuthHelpers;
}

export interface OwnComputer {
  /** The command that forgets everything, for when the PIN is lost */
  reset: string;
  /** Node's fetch() may send a request twice, so requests to Helen go another way */
  send: Send;
}

/** On Cloudflare */
export interface WorkerEnv extends Env {
  /** The OAuth provider's clients and grants */
  OAUTH_KV: KVNamespace;
  OAUTH_PROVIDER: OAuthHelpers;
}

/** Stores and runs only inside the EU. Requests to Helen leave from the Worker (src/relay.ts). */
function inEu(vaults: Env["VAULT"]): Env["VAULT"] {
  try {
    return vaults.jurisdiction("eu");
  } catch (err) {
    // Only the local runtime says this. Any other failure has to stay one: carrying on would store the data anywhere.
    if (err instanceof Error && err.message === "Jurisdiction restrictions are not implemented in workerd.") return vaults;
    throw err;
  }
}

/** Never change where these are on a deployed server: the same name elsewhere is a new, empty Durable Object. */
function durable(env: Env, name: string) {
  const vaults = inEu(env.VAULT);
  return vaults.get(vaults.idFromName(name));
}

export const vaultOf = (env: Env) => durable(env, "owner");

/** A PIN of digits only gets a number pad on phones. */
export const pinIsDigits = (env: Env): boolean => /^\d+$/.test(env.OWNER_PIN ?? "");

// The key itself, never a promise of it: Cloudflare doesn't settle one whose request has ended, and every later request would wait on it
let generatedKey: string | undefined;

/** TOKEN_ENCRYPTION_KEY when it's set, else one generated on first use and kept in its own Durable Object. */
export async function encryptionKey(env: Env): Promise<string> {
  return env.TOKEN_ENCRYPTION_KEY?.trim() || (generatedKey ??= await durable(env, "keyring").generatedKey());
}
