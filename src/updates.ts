/**
 * Automatic updates of a copy made by the Deploy button. The button leaves the
 * update workflow out, so the build says so in UPDATES_OFF ("owner/repo#branch",
 * or "unknown"). Until it's there, the server's instructions and Settings have
 * `/updates/<token>`, which opens GitHub's editor with the workflow filled in.
 * The token keeps the copy's name from anyone who only guesses the path.
 */
import { TEMPLATE_PATH, WORKFLOW_PATH, prefilledUrl } from "../scripts/update-link.mjs";
import { Sealer, constantTimeEqual } from "./crypto.ts";
import { encryptionKey, type Env } from "./env.ts";
import { page } from "./html.ts";
import { pageLanguage, wordsIn } from "./words.ts";

const PREFIX = "/updates/";

async function token(env: Env): Promise<string> {
  const signed = await new Sealer(() => encryptionKey(env)).sign("updates-link");
  return (signed.split(".")[1] ?? "").slice(0, 16);
}

/** Null while updates are on, and on the owner's own computer. */
export async function updatesLink(env: Env, origin: string): Promise<string | null> {
  return env.UPDATES_OFF ? `${origin}${PREFIX}${await token(env)}` : null;
}

export async function handleUpdates(request: Request, env: Env, workflow: string): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (!env.UPDATES_OFF || !pathname.startsWith(PREFIX) || !(await constantTimeEqual(pathname.slice(PREFIX.length), await token(env)))) {
    return new Response("Not found", { status: 404 });
  }
  // Repository names can't hold "#"; branch names can
  const [repo = "", ...branch] = env.UPDATES_OFF.split("#");
  const url = prefilledUrl(repo, branch.join("#") || "main", workflow);
  if (url) return new Response(null, { status: 302, headers: { Location: url, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
  const language = pageLanguage(request);
  const w = wordsIn(language);
  return page({ language, title: w.turnOnUpdates, body: `<ol>${w.updateSteps(TEMPLATE_PATH, WORKFLOW_PATH)}</ol><p>${w.updatesWhy}</p>` });
}
