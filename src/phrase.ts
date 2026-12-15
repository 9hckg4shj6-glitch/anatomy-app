/**
 * 日本語の見出し・ボタン・短い文を文節で改行する（google/budoux。2026-12-15、docs/デザインの土台.md）。
 *
 * 日本語は字の間のどこででも改行するので、狭い画面では「演／習」「臓器の図・演」のように語の途中で行が変わる。
 * BudouX（日本語のモデル約 23KB）で文節の切れ目を求め、そこに <wbr> を入れて、要素に .phrase（word-break: keep-all）を付ける。
 * Chrome の word-break: auto-phrase と同じことを、iPhone の Safari でもする。
 *
 * - 当てるのは短い字（要素の字が MAX_CHARS 字まで）だけ。長い説明の文はこれまでどおり字の間で折る（日本語の本文の組み方）
 * - 3Dの中（.stage）・SVG・ルビ・入力欄は触らない。3Dの札は毎コマ字を書き換え、字の節（Text）を直接つかんでいる（schematic-scene.ts）
 * - <wbr> は textContent を変えないので、字を読む・比べる所には影響しない
 * - 画面の組み立てのあとに MutationObserver で拾う。自分で入れた <wbr> の変化は takeRecords で捨てる
 * - BudouX は初めの表示のあとに読む（初めの読み込みを重くしない）
 */
import type { Parser } from "budoux-parser";

const MAX_CHARS = 80;
const HOSTS = "h1, h2, h3, h4, p, li, dt, dd, button, summary, legend, label, a, small, span, div, .chip, [data-phrase]";
const SKIP = ".stage, svg, ruby, input, textarea, select, script, style, code, pre, [contenteditable], .no-phrase";
const JAPANESE = /[぀-ヿ㐀-鿿]/;

let parser: Parser | undefined;
const done = new WeakSet<Text>();

/** 字の節を文節に分け、間に <wbr> を入れる。分けたら true */
function breakText(node: Text): boolean {
  if (!parser || done.has(node)) return false;
  const text = node.data;
  if (text.length < 4 || !JAPANESE.test(text)) return false;
  const parent = node.parentElement;
  if (!parent || parent.closest(SKIP)) return false;
  const host = parent.closest<HTMLElement>(HOSTS);
  if (!host || (host.textContent?.length ?? 0) > MAX_CHARS) return false;
  const cuts = parser.parseBoundaries(text);
  done.add(node);
  if (!cuts.length) return false;
  const pieces: Node[] = [];
  let from = 0;
  for (const cut of cuts) {
    pieces.push(document.createTextNode(text.slice(from, cut)), document.createElement("wbr"));
    from = cut;
  }
  pieces.push(document.createTextNode(text.slice(from)));
  for (const piece of pieces) if (piece instanceof Text) done.add(piece);
  node.replaceWith(...pieces);
  host.classList.add("phrase");
  return true;
}

function walk(root: Node): void {
  if (root instanceof Text) {
    breakText(root);
    return;
  }
  if (!(root instanceof Element) || root.closest(SKIP)) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) texts.push(node as Text);
  for (const text of texts) breakText(text);
}

/** 起動のときに1回。BudouX を読んでから、今の画面と、あとで足される画面を文節で折る */
export function startPhraseBreaks(): void {
  if (typeof MutationObserver !== "function") return;
  const begin = async () => {
    const { createParser } = await import("./phrase-parser");
    parser = createParser();
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === "characterData") walk(record.target);
        else for (const node of record.addedNodes) walk(node);
      }
      // 自分で入れた <wbr> と分けた字の変化は拾い直さない
      observer.takeRecords();
    });
    walk(document.body);
    observer.observe(document.body, { childList: true, characterData: true, subtree: true });
  };
  const idle = (window as Window & { requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => void }).requestIdleCallback;
  if (idle) idle(() => void begin(), { timeout: 1500 });
  else window.setTimeout(() => void begin(), 300);
}
