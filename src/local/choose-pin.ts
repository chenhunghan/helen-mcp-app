/** The page where the owner chooses this server's PIN; on Cloudflare it's the OWNER_PIN entered when deploying. */
import type { Env } from "../env.ts";
import { WHOSE_PIN, escapeHtml, field, page, whose } from "../html.ts";
import { sameOrigin } from "../settings.ts";
import { viewFor } from "../signin.ts";
import { LIMITS } from "../vault.ts";

/** The field that tells this form from the steps of a sign-in */
const PIN = "new-pin";

export async function isPinForm(request: Request): Promise<boolean> {
  return request.method === "POST" && !!(await request.clone().formData().catch(() => null))?.has(PIN);
}

/** `save` answers false when there's a PIN already: another tab or an earlier click chose it. */
export async function choosePinPage(request: Request, env: Env, save: (pin: string) => Promise<boolean>): Promise<Response> {
  const { language, w } = viewFor(request, env);
  const form = (error?: string) => {
    const pin = (name: string, label: string, wrong: boolean) => field({ name, label, type: "password", autocomplete: "new-password", wrong, attributes: `minlength="${LIMITS.minPinLength}"` });
    return page({
      language,
      title: w.choosePin,
      // The Origin check needs it: with the default, browsers send "null"
      referrerPolicy: "same-origin",
      ...(error && { error, status: 400 }),
      body: `<p>${w.choosePinWhy(LIMITS.minPinLength)}</p>
<form method="post">${whose(WHOSE_PIN)}<div class="fields">${pin(PIN, w.newPin, error !== undefined)}${pin("again", w.samePin, false)}</div>
<div class="end"><button class="go">${w.next}</button></div></form>`,
    });
  };
  if (request.method !== "POST") return form();
  if (!sameOrigin(request)) return form(w.tryAgain);
  const data = await request.formData().catch(() => null);
  const pin = String(data?.get(PIN) ?? "");
  if (pin.length < LIMITS.minPinLength) return form(w.pinShort(LIMITS.minPinLength));
  if (pin !== data?.get("again")) return form(w.pinsDiffer);
  // Back to the same sign-in link, which now goes on to Helen
  const url = new URL(request.url);
  const next = url.pathname + url.search;
  if (await save(pin)) return new Response(null, { status: 303, headers: { Location: next } });
  return page({ language, title: w.havePin, status: 409, body: `<p>${w.havePinWhy}</p><div class="end"><a class="go" href="${escapeHtml(next)}">${w.next}</a></div>` });
}
