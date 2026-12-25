/** The one frame of every page, src/html.ts, and what it lets a page run. */
import { expect, it, vi } from "vitest";
import { page, sha256Base64 } from "../src/html.ts";

const FORM = `<form method="post"><button>Next</button></form>`;
const scriptsOf = (html: string) => [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(([, source]) => source!);

it("allows exactly the scripts a page has, by their hashes, and none on a page without a form", async () => {
  const own = { source: "void 0", sha256: await sha256Base64("void 0") };
  for (const [body, script, count] of [["<p>Hello</p>", undefined, 0], [FORM, undefined, 1], ["", own, 1], [FORM, own, 2]] as const) {
    const res = page({ language: "en", title: "Title", body, ...(script && { script }) });
    const scripts = scriptsOf(await res.text());
    expect(scripts).toHaveLength(count);
    const hashes = await Promise.all(scripts.map(async (s) => `'sha256-${await sha256Base64(s)}'`));
    // When this fails after a change to BUSY_SCRIPT, its new hash is the one that's expected here
    expect(res.headers.get("Content-Security-Policy")).toBe(
      ["default-src 'none'", "style-src 'unsafe-inline'", "form-action 'self'", "frame-ancestors 'none'", "base-uri 'none'", ...(count ? [`script-src ${hashes.join(" ")}`] : [])].join("; "),
    );
  }
});

it("a page with a copy button reaches the next visitor when the first one left early", async () => {
  // Cloudflare never settles what a request waited for once it has ended
  vi.resetModules();
  const { copyScript } = await import("../src/html.ts");
  const digest = vi.spyOn(crypto.subtle, "digest").mockImplementationOnce(() => new Promise<never>(() => {}));
  void copyScript();
  expect((await copyScript()).sha256).toMatch(/^[\w+/]{43}=$/);
  digest.mockRestore();
});
