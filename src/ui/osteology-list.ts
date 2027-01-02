import { termById } from "../content";
import { db } from "../db";
import { h } from "../dom";
import { catalog, isShelf, lessonMatches, loadLesson, partsOf, regions, SHELF_IDS, shelfOf, type Region, type Shelf } from "../osteology/catalog";
import { progressKey } from "../osteology/progress";
import { lessonState, parseProgress, pickNow, pickToday, type LessonState, type Progress } from "../osteology/session";
import type { CatalogEntry, Lesson } from "../osteology/types";
import type { AppContext } from "./context";

/**
 * 骨学の学習のレッスンの一覧（docs/骨学の学習.md「画面のまとまり」）。
 * 入口（src/ui/osteology.ts）には4つの段だけを出し、レッスンは段ごとのページ（#/osteology/stage/<段>）に、部位の見出しで開け閉めして並べる。
 * 行・進みの印・探す欄はここの部品だけを使い、どの画面でも同じ見え方にする。
 * 学ぶの一覧 src/ui/study-hub.ts は骨学試験の読み込みにつながるので読まない（tests/osteology-independence.test.ts）
 */

/** 授業ごとの進み具合（記録のある授業だけ本体を読む） */
export interface Status {
  entry: CatalogEntry;
  lesson: Lesson | null;
  progress: Progress | null;
}

export async function statuses(): Promise<Status[]> {
  const rows = await db.settings.bulkGet(catalog.map((entry) => progressKey(entry.id)));
  return Promise.all(catalog.map(async (entry, i) => {
    if (!rows[i]) return { entry, lesson: null, progress: null };
    const { lesson } = await loadLesson(entry.id);
    return { entry, lesson, progress: lesson ? parseProgress(rows[i]!.value, lesson, new Date()) : null };
  }));
}

/**
 * 今やることの1つ。はじめの一歩 → 全身の骨をめぐるレッスンを先に（理解を深めるのレッスンを途中にしていても）。
 * もう全身をめぐるを始めている人には、はじめの一歩を勧めない。まとめて見るレッスン（頭蓋の骨）を始めている人には、その前の「骨に出会う」レッスンも、
 * 先の部位（上肢の骨）を始めている人には、その前の区切りのまとめも勧めない
 */
export const today = (list: Status[]) =>
  pickToday(list, (item) => shelfOf(item.entry), (item) => list.find((other) => other.entry.id === (item.entry.meet ?? item.entry.checkpoint)));

// ───── 段 ─────

export const SHELVES: Record<Shelf, { title: string; sub: string; note: string }> = {
  start: { title: "はじめの一歩", sub: "大きな骨22語を、さわりながら", note: "骨の名前を1つも知らない人は、ここから。自分のからだでさわりながら、1回に3〜4つずつ覚えます。" },
  main: { title: "全身をめぐる", sub: "頭から足まで、日本語と英語で", note: "新しい骨に3〜4つずつ出会ってから、まとめて見ます。番号の順に進みます。" },
  deepen: { title: "理解を深める", sub: "骨の目印・名前の意味・見分け方", note: "全身をひととおりめぐったあとに。気になる見出しからで大丈夫です。" },
  medical: { title: "医学へ進む", sub: "細かい部位・神経と血管・関節", note: "医学の教科書を読める所まで進みます。見たい部位からで大丈夫です。" },
};

export interface Count { done: number; total: number }
export const countOf = (list: Status[]): Count => ({ done: list.filter((item) => lessonState(item.progress) === "done").length, total: list.length });
export const inShelf = (list: Status[], shelf: Shelf): Status[] => list.filter((item) => shelfOf(item.entry) === shelf);

/** 終えた数の細い帯（数は横の文字にあるので、読み上げない） */
export const meter = ({ done, total }: Count): HTMLElement =>
  h("span", { class: "ost-meter", "aria-hidden": "true" }, h("span", { style: `width:${total ? (100 * done) / total : 0}%` }));

const LIST_KEY = "osteology.shelf";

/** いま見ている一覧を覚える（レッスンを終えたら、来た一覧へ戻すため。入口なら null。タブを開いている間だけ） */
export function rememberList(shelf: Shelf | null): void {
  try {
    if (shelf) sessionStorage.setItem(LIST_KEY, shelf);
    else sessionStorage.removeItem(LIST_KEY);
  } catch { /* 覚えられなければ入口へ戻す */ }
}

export const stageHref = (shelf: Shelf): string => `#/osteology/stage/${shelf}`;

/** レッスンや練習を終えたあとの戻り先（段のページから開いたならそのページ、ほかは入口） */
export function listHref(): string {
  try {
    const shelf = sessionStorage.getItem(LIST_KEY);
    return shelf && isShelf(shelf) ? stageHref(shelf) : "#/osteology";
  } catch {
    return "#/osteology";
  }
}

// ───── 行 ─────

const STATE_LABELS: Record<LessonState, string> = { new: "まだ", doing: "途中", done: "終えた" };

/** 番号の順に進む段（はじめの一歩・全身をめぐる）の番号。どちらも1から */
const ORDER = new Map((["start", "main"] as Shelf[]).flatMap((shelf) =>
  catalog.filter((entry) => shelfOf(entry) === shelf).map((entry, i): [string, number] => [entry.id, i + 1])));

/** レッスンの1行。左は進みの印（終えたら ✓、途中は半分の輪、まだなら番号か空の輪）、右は時間（途中・次の1つはその言葉） */
function lessonRow({ entry, progress }: Status, next = false): HTMLElement {
  const state = lessonState(progress);
  const order = ORDER.get(entry.id);
  return h("li", {}, h("a", { class: `home-item ost-row is-${state}${next ? " is-next" : ""}`, href: `#/osteology/lesson/${entry.id}` },
    h("span", { class: "ost-tick", "aria-hidden": "true" }, state === "done" ? "✓" : order ? String(order) : ""),
    h("span", { class: "home-item-text" },
      h("span", { class: "home-item-title" }, entry.title, h("span", { class: "visually-hidden" }, `（${STATE_LABELS[state]}）`)),
      h("span", { class: "home-item-sub" }, entry.summary)),
    h("span", { class: "home-item-meta" }, state === "doing" ? "途中" : next ? "次はここ" : `${entry.minutes}分`),
  ));
}

const lessonList = (items: Status[], next?: string): HTMLElement =>
  h("ul", { class: "home-list ways ost-rows" }, ...items.map((item) => lessonRow(item, item.entry.id === next)));

// ───── 探す ─────

/**
 * レッスンを探す欄。打つと、rest（ふだんの一覧）の代わりに、すべての段から当たるレッスンを段ごとに出す。
 * レッスンを開いて戻ったときも、打った言葉を残す（ctx.keep）
 */
export function lessonSearch(ctx: AppContext, list: Status[], rest: HTMLElement[]): HTMLElement[] {
  const kept = ctx.kept as { query?: string } | undefined;
  const results = h("div", { class: "ost-results", role: "region", "aria-label": "見つかったレッスン" });
  const input = h("input", {
    class: "search", type: "search", value: kept?.query ?? "", placeholder: "骨の名前でレッスンを探す", "aria-label": "骨学の学習のレッスンを探す（読み・英語でも）", enterkeyhint: "search",
  }) as HTMLInputElement;
  const render = () => {
    const query = input.value.trim();
    for (const element of rest) element.hidden = !!query;
    results.hidden = !query;
    if (!query) return results.replaceChildren();
    const hits = list.filter((item) => lessonMatches(item.entry, query));
    results.replaceChildren(
      h("p", { class: "muted ost-found", role: "status" }, hits.length ? `${hits.length}本のレッスン` : "見つかりませんでした。読み（ひらがな）や英語でも探せます。"),
      ...SHELF_IDS.flatMap((shelf) => {
        const mine = inShelf(hits, shelf);
        return mine.length ? [h("h3", { class: "list-title" }, SHELVES[shelf].title), h("div", { class: "home-card ost-card" }, lessonList(mine))] : [];
      }),
    );
  };
  input.addEventListener("input", render);
  ctx.keep(() => (input.value.trim() ? { query: input.value } : undefined));
  render();
  return [input, results];
}

// ───── 段のページ ─────

/** 探す欄を出す本数（これより少ない段は、見れば分かる） */
const SEARCH_FROM = 30;

/** 段のページ（#/osteology/stage/<段>）。見出しごとに開け閉めし、初めは次のレッスンのある見出しだけを開く */
export async function stageScreen(ctx: AppContext, shelf: Shelf): Promise<void> {
  ctx.hint("");
  ctx.fold(true);
  const list = await statuses();
  if (ctx.signal.aborted) return;
  rememberList(shelf);
  // 3Dが横に並ぶ画面（PC・iPad の横）では、全身の骨格を（スマホではたたんだまま）
  void ctx.viewer.show({ systems: ["skeletal"], body: true }).then(() => {
    if (ctx.signal.aborted) return;
    ctx.viewer.highlight([]);
    ctx.viewer.overview(false);
  });
  const mine = inShelf(list, shelf);
  const count = countOf(mine);
  const now = today(list);
  // 次の1つは、入口の「今やること」がこの段ならそれと同じ。ほかの段では、この段の中の途中か次
  const picked = now && shelfOf(now.item.entry) === shelf ? now : pickNow(mine);
  const next = picked && picked.state !== "done" ? picked.item.entry.id : undefined;
  const { title, note } = SHELVES[shelf];
  const groups = regions.filter((region) => (region.section ?? "main") === shelf && mine.some((item) => item.entry.region === region.id));
  const body = groups.length === 1
    ? h("div", { class: "home-card ost-card" }, lessonList(mine, next))
    : h("div", { class: "home-card ost-card ost-folds" }, ...groups.map((region) => regionFold(region, mine.filter((item) => item.entry.region === region.id), next)));
  const more = shelf === "deepen" || shelf === "medical"
    ? h("p", { class: "muted ost-device-note" }, "骨の部位は、ふだんのレッスンの", h("a", { href: "#/lessons/skeletal" }, "骨格系"), "でも学べます。")
    : "";
  ctx.panel.replaceChildren(h("div", { class: "home ost-top" },
    h("div", { class: "tab-head" }, h("h2", {}, title), h("span", { class: "ost-count" }, `終えた ${count.done} / ${count.total}`)),
    meter(count),
    h("p", { class: "muted ost-lead" }, note),
    ...(mine.length > SEARCH_FROM ? lessonSearch(ctx, list, [body]) : []),
    body,
    more,
  ));
}

function regionFold(region: Region, items: Status[], next?: string): HTMLElement {
  const count = countOf(items);
  const here = items.some((item) => item.entry.id === next);
  const byId = new Map(items.map((item) => [item.entry.id, item]));
  const parts = partsOf(region);
  return h("details", { class: "ost-fold", open: here },
    h("summary", {},
      h("span", { class: "ost-fold-title" }, region.title),
      h("span", { class: `ost-fold-count${count.done === count.total ? " is-done" : ""}` }, count.done === count.total ? "✓ 終えた" : `${count.done} / ${count.total}`)),
    ...parts.flatMap((part) => [
      part.title ? h("h4", { class: "ost-part" }, part.title) : "",
      lessonList(part.entries.flatMap((entry) => byId.get(entry.id) ?? []), next),
    ]));
}

/** 骨の名前（語が無ければ ID） */
export const termName = (id: string): string => termById.get(id)?.ja ?? id;
