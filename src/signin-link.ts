/**
 * One-time sign-in links, for when a tool needs a person: there's no login
 * for Helen yet, or Helen didn't take it. `/signin?t=…`, HMAC-signed,
 * valid for 15 minutes, used up by the first sign-in it completes (opening it
 * doesn't: link previews and reloads would spend it). Reconnecting the app is
 * never needed.
 */
import type { Sealer } from "./crypto.ts";

export interface LinkVault {
  issueLinkNonce(): Promise<{ nonce: string; exp: number } | null>;
  peekLinkNonce(nonce: string): Promise<boolean>;
}

export async function createSignInLink(
  vault: LinkVault,
  sealer: Sealer,
  origin: string,
): Promise<string | null> {
  const issued = await vault.issueLinkNonce();
  if (!issued) return null;
  const { nonce, exp } = issued;
  // `t` tells it apart from the other value signed with this key (the Settings cookie)
  const token = await sealer.sign(JSON.stringify({ t: "link", n: nonce, exp }));
  return `${origin}/signin?t=${encodeURIComponent(token)}`;
}

/** The link's nonce while the link is valid, unexpired and unused; else null. */
export async function checkSignInLink(
  vault: LinkVault,
  sealer: Sealer,
  token: string,
  now = Date.now(),
): Promise<string | null> {
  const payload = await sealer.verify(token);
  if (!payload) return null;
  let claim: { t?: unknown; n?: unknown; exp?: unknown };
  try {
    claim = JSON.parse(payload) as typeof claim;
  } catch {
    return null;
  }
  if (claim.t !== "link" || typeof claim.n !== "string" || typeof claim.exp !== "number" || claim.exp <= now) {
    return null;
  }
  return (await vault.peekLinkNonce(claim.n)) ? claim.n : null;
}
