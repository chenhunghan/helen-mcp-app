/** Builds the command that runs the server on the owner's own computer (src/local): one file, and its libraries' licences. */
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { build } from "esbuild";

const root = join(import.meta.dirname, "..");
/** Another folder for tests */
const out = resolve(process.argv[2] ?? join(root, "dist/local"));
process.chdir(root);
const { metafile } = await build({
  entryPoints: ["src/local/index.ts"],
  outfile: join(out, "index.js"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  alias: { "cloudflare:workers": "./src/local/cloudflare.ts" },
  banner: { js: "#!/usr/bin/env node" },
  legalComments: "none",
  metafile: true,
  logLevel: "warning",
});

// Their licences ask for a copy wherever the code goes
const folders = Object.entries(Object.values(metafile.outputs)[0]!.inputs)
  .filter(([, { bytesInOutput }]) => bytesInOutput > 0)
  .flatMap(([file]) => /^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(file)?.[1] ?? []);
const licences = [...new Set(folders)].sort().map((folder) => {
  const pkg = JSON.parse(readFileSync(`${folder}/package.json`, "utf8")) as { name: string; version: string; license?: string };
  const texts = readdirSync(folder)
    .filter((f) => /^(licen[cs]e|notice)/i.test(f))
    .map((f) => readFileSync(`${folder}/${f}`, "utf8").trim());
  if (!texts.length && !pkg.license) throw new Error(`${folder} doesn't say its licence`);
  return [`${pkg.name} ${pkg.version}`, ...(texts.length ? texts : [`${pkg.license}. The package comes without the text.`])].join("\n\n");
});
if (!existsSync(join(out, "index.js"))) throw new Error("Nothing was built");
writeFileSync(join(out, "LICENSES.txt"), `index.js contains these libraries.\n\n${licences.join(`\n\n${"-".repeat(72)}\n\n`)}\n`);
