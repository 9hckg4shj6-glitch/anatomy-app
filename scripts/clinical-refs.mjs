/**
 * 臨床項目の根拠の論文（docs/臨床項目の根拠.md）。
 *   npm run build:clinical-refs … PubMed から書誌を取り直して content/clinical-refs.json と content/clinical-index.json を作る
 *   node scripts/clinical-refs.mjs --check … 通信せずに、2つのファイルが元のデータと合っているかを確かめる（validate-content から）
 *
 * 元のデータは content/clinical-advances.json（新しい医療）と content/clinical-sources.json（臨床項目の語 → PMID）。
 * 題・雑誌・年は手で書かず、PMID から PubMed の記録をそのまま使う。次のものがあれば、ファイルを作らずに止まる:
 * PubMed に無い番号・撤回された論文・懸念が表明された論文。訂正のある論文は名前を出す（中身を読んで、使った数字が変わっていないかを人が確かめる）
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const file = (name) => path.join(ROOT, "content", name);
const read = (name) => JSON.parse(fs.readFileSync(file(name), "utf8"));

const advances = read("clinical-advances.json");
const sources = read("clinical-sources.json");
const pmids = [...new Set([...advances.flatMap((item) => item.refs), ...Object.values(sources).flat()])].sort((a, b) => a - b);

/** 語ID → その語のカードに出す「新しい医療」の id。カードを開く前に要るので、本文とは別の小さな表に */
const index = {};
for (const item of advances) for (const term of item.terms) (index[term] ??= []).push(item.id);
const lines = (object) => `{\n${Object.entries(object).map(([key, value]) => `  ${JSON.stringify(key)}: ${JSON.stringify(value)}`).join(",\n")}\n}\n`;

if (process.argv.includes("--check")) {
  const refs = read("clinical-refs.json");
  const missing = pmids.filter((id) => !refs[id]);
  const extra = Object.keys(refs).filter((id) => !pmids.includes(id));
  const stale = lines(index) !== fs.readFileSync(file("clinical-index.json"), "utf8");
  if (missing.length || extra.length || stale) {
    console.error([missing.length ? `書誌が無い: ${missing.join(" ")}` : "", extra.length ? `使っていない書誌: ${extra.join(" ")}` : "", stale ? "clinical-index.json が古い" : ""].filter(Boolean).join(" / "));
    process.exit(1);
  }
  process.exit(0);
}

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const plain = (xml = "") => xml.replace(/<[^>]+>/g, "")
  .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16))).replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&(amp|lt|gt|quot|apos);/g, (_, name) => ENTITIES[name]).replace(/\s+/g, " ").trim();
const first = (xml, pattern) => pattern.exec(xml)?.[1];

/** PubMed の論文の種類（無ければ題の中の言葉）→ 画面に出す短い名前（上から当たったもの）。どれでもなければ「論文」 */
const TYPES = [
  [/Guideline|Consensus/, "指針"], [/Meta-Analysis/, "メタ解析"], [/Systematic Review/, "系統的レビュー"],
  [/Randomi[sz]ed (Controlled|Clinical) Trial/, "ランダム化比較試験"], [/Clinical Trial/, "臨床試験"], [/Review/, "総説"], [/Case Reports/, "症例報告"],
];

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const refs = {};
const errors = [];
const corrected = [];
for (let i = 0; i < pmids.length; i += 100) {
  if (i) await wait(500); // PubMed の決まり（1秒に3回まで）を守る
  const response = await fetch("https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi", {
    method: "POST", body: new URLSearchParams({ db: "pubmed", retmode: "xml", id: pmids.slice(i, i + 100).join(",") }), signal: AbortSignal.timeout(40_000),
  });
  if (!response.ok) throw new Error(`PubMed ${response.status}`);
  const xml = await response.text();
  for (const article of xml.match(/<PubmedArticle>[\s\S]*?<\/PubmedArticle>/g) ?? []) {
    const pmid = first(article, /<PMID[^>]*>(\d+)<\/PMID>/);
    const types = [...article.matchAll(/<PublicationType[^>]*>([^<]+)</g)].map((match) => match[1]);
    const notes = [...article.matchAll(/<CommentsCorrections RefType="([^"]+)"/g)].map((match) => match[1]);
    const title = plain(first(article, /<ArticleTitle[^>]*>([\s\S]*?)<\/ArticleTitle>/)).replace(/\.$/, "");
    if (types.includes("Retracted Publication") || notes.includes("RetractionIn")) errors.push(`撤回: ${pmid} ${title}`);
    if (notes.includes("ExpressionOfConcernIn")) errors.push(`懸念の表明: ${pmid} ${title}`);
    if (notes.includes("ErratumIn")) corrected.push(`${pmid} ${title}`);
    const year = first(article, /<JournalIssue[\s\S]*?<PubDate>[\s\S]*?(\d{4})[\s\S]*?<\/PubDate>/);
    const doi = first(article.split("<ReferenceList>")[0], /<ArticleId IdType="doi">([^<]+)</);
    refs[pmid] = {
      title, journal: plain(first(article, /<ISOAbbreviation>([\s\S]*?)<\/ISOAbbreviation>/) ?? first(article, /<Title>([\s\S]*?)<\/Title>/)), year: Number(year),
      type: TYPES.find(([pattern]) => types.some((type) => pattern.test(type)))?.[1] ?? TYPES.find(([pattern]) => pattern.test(title))?.[1] ?? "論文", ...(doi ? { doi: plain(doi) } : {}),
    };
  }
}
for (const id of pmids) if (!refs[id]) errors.push(`PubMed に無い: ${id}`);
for (const [id, ref] of Object.entries(refs)) if (!ref.title || !ref.journal || !ref.year) errors.push(`書誌が欠けている: ${id} ${JSON.stringify(ref)}`);
if (errors.length) {
  console.error(errors.join("\n"));
  process.exit(1);
}
fs.writeFileSync(file("clinical-refs.json"), lines(refs));
fs.writeFileSync(file("clinical-index.json"), lines(index));
console.log(`論文 ${pmids.length}件（撤回・懸念の表明 0件）/ 新しい医療 ${advances.length}件 / 語 ${Object.keys(index).length}`);
if (corrected.length) console.log(`訂正のある論文（使った数字を確かめる）:\n${corrected.join("\n")}`);
