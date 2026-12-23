/**
 * `/`, the only address a person needs: as long as there's no login for Helen
 * it asks for the PIN and that login (signin.ts), and then it shows how to add
 * this server to an assistant, one step at a time. Public: it shows nothing
 * more about the account. Each step is its own address, so the back button works.
 */
import { keyBytes } from "./crypto.ts";
import type { Env } from "./env.ts";
import { ask, copyLink, copyScript, escapeHtml, page, pick } from "./html.ts";
import { musePrompt } from "./muse.ts";
import { setUp, viewFor } from "./signin.ts";
import { LIMITS } from "./vault.ts";

const ASSISTANTS = {
  chatgpt: { name: "ChatGPT", open: "https://chatgpt.com/plugins" },
  claude: { name: "Claude", open: "https://claude.ai/customize/connectors" },
  muse: { name: "Muse" },
  other: {},
} as const;
type Key = keyof typeof ASSISTANTS;

export async function landing(request: Request, env: Env, version: string): Promise<Response> {
  const v = viewFor(request, env);
  const { language, w } = v;
  const first = (await missing(v)) ?? (await setUp(request, env));
  if (first) return first;
  const { origin, searchParams } = new URL(request.url);
  const key = searchParams.get("for") ?? "";
  if (!Object.hasOwn(ASSISTANTS, key)) {
    return page({
      language,
      title: w.whichAssistant,
      body: `<div class="fields">${Object.entries(ASSISTANTS)
        .map(([id, a]) => pick("name" in a ? a.name : w.another, undefined, { href: `/?for=${id}` }))
        .join("")}</div>
<div class="end"><a class="quiet" href="/settings">${w.settings}</a>${ask(w.whoMade, `${w.disclaimer} ${escapeHtml(w.version(version))}`)}</div>`,
    });
  }
  const assistant: { name?: string; open?: string } = ASSISTANTS[key as Key];
  const text = key === "muse" ? musePrompt(origin) : `${origin}/mcp`;
  if (searchParams.get("then") !== "add") {
    return page({
      language,
      title: key === "muse" ? w.copyMessage : w.copyAddress,
      body: `<p>${w.needsNext(assistant.name ?? w.yourAssistant)}</p><p class="say">${escapeHtml(text)}</p><div class="end">${copyLink(w, text, `/?for=${key}&then=add`)}</div>`,
      script: await copyScript(),
    });
  }
  const again = `<a class="quiet" href="/?for=${key}">${w.copyAgain}</a>`;
  if (key === "claude" || key === "chatgpt") {
    const { name, open } = ASSISTANTS[key];
    return page({
      language,
      title: w.addIn(name),
      body: `<ol>${w.steps[key].map((s) => `<li>${s}</li>`).join("")}</ol>
<div class="end"><a class="go" href="${open}" target="_blank" rel="noopener">${w.open(name)}</a>${again}</div>`,
    });
  }
  return page({ language, title: w.pasteIn(assistant.name), body: `<p>${key === "muse" ? w.sendIt : w.lookFor}</p><div class="end">${again}</div>` });
}

/** What the person who deployed this still has to do before anyone can connect. */
async function missing({ env, language, w }: ReturnType<typeof viewFor>): Promise<Response | null> {
  const steps = (title: string, last: string) =>
    page({ language, title, body: `<ol>${w.toSecrets}<li>${last}</li></ol><div class="end"><a class="go" href="/">${w.didIt}</a></div>` });
  if (!env.OWNER_PIN || env.OWNER_PIN.length < LIMITS.minPinLength) return steps(env.OWNER_PIN ? w.pinTooShort : w.pinFirst, w.setPin(LIMITS.minPinLength));
  const key = env.TOKEN_ENCRYPTION_KEY?.trim();
  const badKey =
    !!key &&
    (await keyBytes(key).then(
      () => false,
      () => true,
    ));
  return badKey ? steps(w.badKey, w.fixKey) : null;
}
