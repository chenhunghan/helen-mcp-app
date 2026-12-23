/** What the access token says about itself. It isn't checked: only Helen can do that. */
export function claimsOf(token: string): Record<string, unknown> | undefined {
  try {
    const part = (token.split(".")[1] ?? "").replaceAll("-", "+").replaceAll("_", "/");
    const claims: unknown = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(part), (c) => c.charCodeAt(0))));
    return typeof claims === "object" && claims !== null ? (claims as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

/** When it ends, in milliseconds */
export function endOf(token: string): number | undefined {
  const end = claimsOf(token)?.["exp"];
  return typeof end === "number" ? end * 1000 : undefined;
}
