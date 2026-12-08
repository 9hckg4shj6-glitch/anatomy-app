// 模型とピンの欠けの台帳（docs/模型とピンの欠け.md）。語ごとに3Dでの示し方を数え、平面図だけの語（plate）を
// content/model-gaps.json の種類（顕微鏡・発生・考え方＝平面図のまま、parts・pin・path・shape・inner・female＝3Dを作る）に分ける。
// 使い方: node scripts/model-gaps.mjs [--list] [--md]
//   ふだん     系統ごとの数と、種類ごとの数
//   --list    3Dを作る語を種類ごとに一覧（語ID・名前・レベル・単元）
//   --md      docs に貼る表（系統×種類）
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (file) => JSON.parse(fs.readFileSync(path.join(ROOT, file), "utf8"));

/** 語をすべて読む（系統・単元を付けて） */
export function allTerms() {
  const out = [];
  for (const system of read("content/systems.json")) {
    const file = path.join(ROOT, `content/terms/${system.id}.json`);
    if (!fs.existsSync(file)) continue;
    for (const unit of JSON.parse(fs.readFileSync(file, "utf8")).units) for (const term of unit.terms) out.push({ ...term, system: system.id, systemJa: system.ja, unit: unit.id });
  }
  return out;
}

/** 3Dでの示し方: parts（自分の形）・pin（骨・器官の上のピン）・region（局所解剖）・figure（基本の用語の図）・plate（平面図だけ） */
export function showing(term) {
  if (term.figure) return "figure";
  if (term.region) return "region";
  if (term.plate) return "plate";
  if (term.of) return "pin";
  if (term.parts) return "parts";
  return "none";
}

/** 平面図だけの語の種類と、台帳の誤り（種類の無い語・平面図でなくなったのに残っている語・知らない種類） */
export function gapReport() {
  const gaps = read("content/model-gaps.json");
  const terms = allTerms();
  const byId = new Map(terms.map((t) => [t.id, t]));
  const errors = [];
  const plate = [];
  for (const term of terms) {
    if (showing(term) !== "plate") continue;
    const kind = gaps.terms[term.id] ?? gaps.units[term.unit];
    if (!kind) errors.push(`${term.id}（${term.ja}）: 種類がありません（content/model-gaps.json の units か terms に書く）`);
    else if (!gaps.kinds[kind]) errors.push(`${term.id}: 知らない種類 ${kind}`);
    plate.push({ ...term, kind });
  }
  for (const id of Object.keys(gaps.terms)) {
    const term = byId.get(id);
    if (!term) errors.push(`${id}: 語がありません`);
    else if (showing(term) !== "plate") errors.push(`${id}（${term.ja}）: もう平面図だけの語ではないので terms から消す`);
  }
  const plateUnits = new Set(plate.map((t) => t.unit));
  for (const unit of Object.keys(gaps.units)) if (!plateUnits.has(unit)) errors.push(`${unit}: 平面図だけの語の無い単元なので units から消す`);
  return { kinds: gaps.kinds, terms, plate, errors };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { kinds, terms, plate, errors } = gapReport();
  const args = process.argv.slice(2);
  const count = (list, key) => list.reduce((m, t) => m.set(key(t), (m.get(key(t)) ?? 0) + 1), new Map());
  const shows = count(terms, showing);
  console.log(`語 ${terms.length}: 自分の形 ${shows.get("parts") ?? 0}・ピン ${shows.get("pin") ?? 0}・局所解剖 ${shows.get("region") ?? 0}・基本の図 ${shows.get("figure") ?? 0}・平面図だけ ${shows.get("plate") ?? 0}・何も無い ${shows.get("none") ?? 0}`);
  const byKind = count(plate, (t) => t.kind);
  const todo = plate.filter((t) => kinds[t.kind] && !kinds[t.kind].keep);
  console.log(`平面図だけ ${plate.length}: 平面図のまま ${plate.length - todo.length}・3Dを作る ${todo.length}`);
  for (const [kind, info] of Object.entries(kinds)) console.log(`  ${kind.padEnd(8)} ${String(byKind.get(kind) ?? 0).padStart(3)}  ${info.ja}${info.keep ? "（平面図のまま）" : ""}`);
  if (args.includes("--md")) {
    const systems = [...new Set(plate.map((t) => t.systemJa))];
    const cols = Object.keys(kinds);
    console.log(`\n| 系統 | ${cols.map((k) => kinds[k].ja).join(" | ")} |`);
    console.log(`|---|${cols.map(() => "---:").join("|")}|`);
    for (const s of systems) console.log(`| ${s} | ${cols.map((k) => plate.filter((t) => t.systemJa === s && t.kind === k).length || "").join(" | ")} |`);
  }
  if (args.includes("--list")) {
    for (const [kind, info] of Object.entries(kinds)) {
      if (info.keep) continue;
      const list = todo.filter((t) => t.kind === kind);
      if (!list.length) continue;
      console.log(`\n== ${kind}（${info.ja}）${list.length}語: ${info.how}`);
      for (const t of list) console.log(`  L${t.level} ${t.ja}（${t.id}）  ${t.unit}`);
    }
  }
  if (errors.length) {
    console.log(`\n台帳の誤り ${errors.length}:`);
    for (const e of errors) console.log(`  ${e}`);
    process.exitCode = 1;
  }
}
