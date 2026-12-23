/**
 * `/authorize`, on Cloudflare only: who's asking to connect, then the sign-in
 * steps (signin.ts). On the owner's own computer there's no OAuth, so nothing
 * src/local uses may import this.
 */
import { AuthorizationError, type AuthRequest } from "@cloudflare/workers-oauth-provider";
import { assistantAt, trustedRedirect } from "./assistants.ts";
import type { WorkerEnv } from "./env.ts";
import { beginAgain, continueSignIn, limitStarts, startSignIn, textPage, viewFor } from "./signin.ts";

export async function handleAuthorize(request: Request, env: WorkerEnv): Promise<Response> {
  if (request.method === "POST") return continueSignIn(request, env);
  // Before parsing: a client metadata URL makes the provider fetch it
  const limited = await limitStarts(request, env);
  if (limited) return limited;
  const v = viewFor(request, env);
  let authRequest: AuthRequest;
  try {
    authRequest = await env.OAUTH_PROVIDER.parseAuthRequest(request);
  } catch (err) {
    // Errors go back to a chat app we know or to the user's own computer; any
    // other registered address would make this server an open redirect
    if (err instanceof AuthorizationError && err.redirectTo && trustedRedirect(err.redirectUri ?? "")) return Response.redirect(err.redirectTo, 302);
    return beginAgain(v, v.w.missing);
  }
  const consent = await env.OAUTH_PROVIDER.describeConsent(authRequest);
  const assistant = assistantAt(authRequest.redirectUri);
  return startSignIn(v, {
    kind: "authorize",
    authRequest,
    client: {
      // A registered client's name is whatever it said: only a CIMD domain is verified
      name: consent.clientDomain ?? consent.clientName,
      host: consent.redirectHost,
      ...(assistant && { assistant }),
      ownComputer: consent.redirectIsLoopback,
    },
    stage: "pin",
  });
}

/** "No" on the connect page: a link, so it changes nothing. The sign-in runs out by itself, and needs the PIN. */
export function declined(request: Request, env: WorkerEnv): Response {
  const v = viewFor(request, env);
  return textPage(v, v.w.notConnected, v.w.closePage, 200);
}
