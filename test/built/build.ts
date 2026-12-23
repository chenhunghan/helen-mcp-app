import { execFileSync } from "node:child_process";
import { join } from "node:path";

export const ROOT = join(import.meta.dirname, "../..");
export const WORKER = join(ROOT, ".wrangler/test-bundle");
export const COMMAND = join(ROOT, ".wrangler/test-command");

/** Both ways it ships, once for all the tests here. Uploads nothing. */
export default function setup(): void {
  const run = (...args: string[]) => execFileSync(process.execPath, args, { cwd: ROOT, stdio: ["ignore", "ignore", "inherit"], env: { ...process.env, WRANGLER_HIDE_BANNER: "true" } });
  run("node_modules/wrangler/bin/wrangler.js", "deploy", "--dry-run", "--outdir", WORKER);
  run("scripts/build-local.mts", COMMAND);
}
