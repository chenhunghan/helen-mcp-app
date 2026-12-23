/** What the host in this folder runs: this project's vault, pages and tools, the same as on Cloudflare. */
import pkg from "../../package.json" with { type: "json" };
import { Sealer } from "../crypto.ts";
import { encryptionKey, vaultOf, type Env } from "../env.ts";
import { escapeHtml, page } from "../html.ts";
import { createServer } from "../server.ts";
import { checkSignInLink, createSignInLink } from "../signin-link.ts";
import { setUp, viewFor } from "../signin.ts";
import { site } from "../site.ts";
import { HelenVault } from "../vault-do.ts";
import { LIMITS } from "../vault.ts";
import { choosePinPage, isPinForm } from "./choose-pin.ts";
import { sendOnce } from "./send-once.ts";

/** The server while it runs: its bindings and the address of its pages. */
export interface Running {
  env: Env;
  origin: string;
}

const script = process.argv[1] ?? "";
// A copy that someone built is named by its file: its name on npm could be another's program
const command = (what: string) => (script.endsWith(".js") && !script.includes("node_modules") ? `node "${script}" ${what}` : `npx ${pkg.name} ${what}`);
const sealer = (env: Env) => new Sealer(() => encryptionKey(env));

export const app = {
  name: pkg.name,
  version: pkg.version,
  /** Moves the data folder, for tests */
  dirVariable: "HELEN_MCP_APP_DIR",
  /** How long to stay after the last assistant or page: a sign-in page works this long */
  lingerMs: LIMITS.signInMs,
  classes: { HelenVault },

  env: (namespace: (className: string) => unknown) =>
    ({
      VAULT: namespace("HelenVault"),
      LOCAL: { reset: command("reset"), send: sendOnce },
      // Without OAUTH_KV and OAUTH_PROVIDER: only this computer's user can start the command, so there's no OAuth
    }) as unknown as Env,

  /** The chosen PIN as it's kept: not readable at a glance, though its key is in the same file */
  sealPin: (env: Env, pin: string) => sealer(env).seal("pin", pin),
  openPin: (env: Env, sealed: string) => sealer(env).open<string>("pin", sealed),

  /** Where the owner logs in to Helen; null when too many links were made in the last hour. */
  setupUrl: ({ env, origin }: Running) => createSignInLink(vaultOf(env), sealer(env), origin),

  pages:
    ({ env }: Running, choosePin: (pin: string) => Promise<boolean>) =>
    async (request: Request): Promise<Response> => {
      const { pathname, searchParams } = new URL(request.url);
      if (pathname === "/") return (env.OWNER_PIN && (await setUp(request, env))) || new Response(null, { status: 302, headers: { Location: "/settings" } });
      // The PIN form also when it comes second, to say that there is a PIN already
      if (env.OWNER_PIN && !(pathname === "/signin" && (await isPinForm(request)))) return site(request, env);
      if (pathname !== "/signin") return notSetUp(request, env);
      // Other users of this computer reach 127.0.0.1 too: only who has a sign-in link chooses the PIN
      const link = await checkSignInLink(vaultOf(env), sealer(env), searchParams.get("t") ?? "");
      return link ? choosePinPage(request, env, choosePin) : site(request, env);
    },

  server: ({ env, origin }: Running) => createServer(env, origin),
};

function notSetUp(request: Request, env: Env): Response {
  const { language, w } = viewFor(request, env);
  return page({ language, title: w.notSetUp, status: 404, body: `<p>${w.notSetUpWhy}</p><p>${w.orRun}</p><p class="say">${escapeHtml(command("setup"))}</p>` });
}
