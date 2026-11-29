// 神経を切るの切る所（src/nerve-cut.ts の NERVE_CUTS）を data-raw/nerve-model/sites.json に書き出す（scripts/nerve-model/analyze.py が読む）。
// 筋の語の神経（content/terms の nerve）も添える。使い方: node scripts/nerve-model/sites.mjs
import fs from "node:fs";
import path from "node:path";
import { build } from "esbuild";

const ROOT = path.resolve(import.meta.dirname, "../..");
const out = path.join(ROOT, "data-raw/nerve-model");
fs.mkdirSync(out, { recursive: true });
const bundle = path.join(out, "nerve-cut.mjs");
await build({ entryPoints: [path.join(ROOT, "src/nerve-cut.ts")], bundle: true, format: "esm", platform: "node", outfile: bundle, logLevel: "error" });
const { NERVE_CUTS } = await import(bundle);
const terms = {};
for (const file of fs.readdirSync(path.join(ROOT, "content/terms"))) {
  const { system, units } = JSON.parse(fs.readFileSync(path.join(ROOT, "content/terms", file), "utf8"));
  for (const unit of units) for (const term of unit.terms) terms[term.id] = { ja: term.ja, nerve: term.nerve ?? null, system };
}
const sites = NERVE_CUTS.flatMap((cut) => cut.sites.map((site) => ({ nerve: cut.id, region: cut.region, site: site.id, ja: site.ja, lost: site.lost, weak: site.weak ?? [] })));
fs.writeFileSync(path.join(out, "sites.json"), `${JSON.stringify({ sites, terms }, null, 1)}\n`);
fs.rmSync(bundle);
console.log(`data-raw/nerve-model/sites.json: ${sites.length} か所`);
