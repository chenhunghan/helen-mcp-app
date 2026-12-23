/**
 * helen-mcp-app as a self-hosted Cloudflare Worker (remote MCP server). `/mcp`
 * (Streamable HTTP) sits behind OAuth (workers-oauth-provider: dynamic client
 * registration, client metadata documents, PKCE); `/authorize` asks for the
 * owner's PIN and the login for Helen. `/` shows how to add it to an assistant,
 * `/signin` is a one-time sign-in page, `/settings` the owner's page,
 * `/updates/…` turns on updates. Never logs requests, tool arguments or results.
 */
import { OAuthProvider } from "@cloudflare/workers-oauth-provider";
import { createMcpHandler } from "@modelcontextprotocol/server";
import updateWorkflow from "../docs/update-helen-mcp-app.yml";
import pkg from "../package.json" with { type: "json" };
import { declined, handleAuthorize } from "./authorize.ts";
import { vaultOf, type WorkerEnv } from "./env.ts";
import { grantOf, refreshTokenOf } from "./grants.ts";
import { landing } from "./landing.ts";
import { museGuide } from "./muse.ts";
import { createServer } from "./server.ts";
import { clientKey } from "./signin.ts";
import { site } from "./site.ts";
import { handleUpdates, updatesLink } from "./updates.ts";

export { HelenVault } from "./vault-do.ts";

/** Grants live while they're used: each refresh extends them by this much. */
const GRANT_IDLE_TTL = 60 * 86_400;

/**
 * Client registrations each write to KV (free plan: 1,000 writes a day, which
 * token refreshes need too). A person connects a few apps; a script could
 * use up the day's writes. The shared bucket is hourly, so filling it keeps
 * the owner from adding an app for an hour at most.
 */
const REGISTRATIONS = {
  perIp: { limit: 5, windowMs: 3_600_000 },
  all: { limit: 10, windowMs: 3_600_000 },
};

/** The SDK's default logger writes warnings about requests to the console */
const QUIET = { debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined };

async function limitRegistration(request: Request, env: WorkerEnv): Promise<Response | null> {
  const vault = vaultOf(env);
  const key = await clientKey(request);
  // Per-address bucket before the global one, so a refused address doesn't use up everyone's
  for (const [bucket, { limit, windowMs }] of [
    [`register:${key}`, REGISTRATIONS.perIp],
    ["register", REGISTRATIONS.all],
  ] as const) {
    const r = await vault.rateLimit(bucket, limit, windowMs);
    if (!r.ok) {
      return Response.json(
        { error: "too_many_requests", error_description: "Too many client registrations" },
        { status: 429, headers: { "Retry-After": String(Math.ceil(r.retryAfterMs / 1000)) } },
      );
    }
  }
  return null;
}

/**
 * Disconnected apps (Settings): their grant ids are refused here and at
 * /token, even if a token refresh that raced the revoke wrote the grant
 * back into the OAuth library's store.
 */
async function revokedGrant(env: WorkerEnv, grant: string | null): Promise<boolean> {
  return grant !== null && (await vaultOf(env).grantRevoked(grant));
}

const mcp: ExportedHandler<WorkerEnv> & { fetch: NonNullable<ExportedHandler<WorkerEnv>["fetch"]> } = {
  async fetch(request, env, ctx) {
    const token = (ctx as ExecutionContext & { auth?: { token?: string } }).auth?.token;
    if (await revokedGrant(env, grantOf(token))) {
      return Response.json({ error: "invalid_token", error_description: "This app was disconnected" }, { status: 401, headers: { "WWW-Authenticate": 'Bearer error="invalid_token"' } });
    }
    const { origin } = new URL(request.url);
    const updates = await updatesLink(env, origin);
    return createMcpHandler(() => createServer(env, origin, { updates }), { logger: QUIET }).fetch(request);
  },
};

/** Connecting an app and the first page, then the owner's pages. */
const pages: ExportedHandler<WorkerEnv> = {
  async fetch(request, env) {
    const { pathname, host } = new URL(request.url);
    if (pathname === "/authorize") return handleAuthorize(request, env);
    if (request.method === "GET") {
      if (pathname === "/no") return declined(request, env);
      if (pathname === "/") return landing(request, env, pkg.version);
      if (pathname === "/muse.md") return new Response(museGuide(host), { headers: { "Content-Type": "text/markdown; charset=utf-8", "Cache-Control": "no-store" } });
      if (pathname.startsWith("/updates/")) return handleUpdates(request, env, updateWorkflow);
    }
    return site(request, env);
  },
};

/** `npm run dev`: the only place without HTTPS */
const LOCALHOST = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Tokens are bound to the URL clients connect to, which is the deployer's
 * own (*.workers.dev or a custom domain): one provider per origin.
 */
const providers = new Map<string, OAuthProvider<WorkerEnv>>();

function providerFor(origin: string): OAuthProvider<WorkerEnv> {
  let provider = providers.get(origin);
  if (!provider) {
    provider = new OAuthProvider<WorkerEnv>({
      apiRoute: "/mcp",
      apiHandler: mcp,
      defaultHandler: pages,
      authorizeEndpoint: "/authorize",
      tokenEndpoint: "/token",
      clientRegistrationEndpoint: "/register",
      clientIdMetadataDocumentEnabled: true,
      // A kept copy is a KV write per document URL, which anyone can vary
      clientIdMetadataDocumentFallback: false,
      resourceMetadata: { resource: `${origin}/mcp`, authorization_servers: [origin] },
      refreshTokenTTL: GRANT_IDLE_TTL,
      refreshTokenIdleTTL: GRANT_IDLE_TTL,
    });
    if (providers.size > 8) providers.clear();
    providers.set(origin, provider);
  }
  return provider;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    // workers.dev answers plain HTTP too, which would carry the PINs readable
    if (url.protocol === "http:" && !LOCALHOST.has(url.hostname)) {
      url.protocol = "https:";
      return Response.redirect(url.href, 308);
    }
    if (url.pathname === "/register" && request.method === "POST") {
      const limited = await limitRegistration(request, env);
      if (limited) return limited;
    }
    if (url.pathname === "/token" && request.method === "POST" && (await revokedGrant(env, grantOf(await refreshTokenOf(request))))) {
      return Response.json({ error: "invalid_grant", error_description: "This app was disconnected" }, { status: 400 });
    }
    return providerFor(url.origin).fetch(request, env, ctx);
  },
} satisfies ExportedHandler<WorkerEnv>;
