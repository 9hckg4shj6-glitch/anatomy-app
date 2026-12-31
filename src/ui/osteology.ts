import { termById } from "../content";
import { db } from "../db";
import { h } from "../dom";
import { catalog, checksOf, isLessonId, lessonMatches, loadLesson, nextEntry, regions, shelfOf, type Shelf } from "../osteology/catalog";
import { boneGuides } from "../osteology/guide";
import { dueInReview, progressKey } from "../osteology/progress";
import {
  bankConfirmed, lastConfusion, lessonState, missedChecks, parseProgress, pickRecheck, pickToday, practiceTitle, recheckChecks, type LessonState, type Progress,
} from "../osteology/session";
import type { CatalogEntry, Lesson } from "../osteology/types";
import type { AppContext } from "./context";
import { restartLesson, runLesson, runPractice, stepWhere, type PracticeKind } from "./osteology-lesson";
import { segmented } from "./settings-kit";

/**
 * 骨学の学習（#/osteology。学ぶの中。docs/骨学の学習.md）。
 * "#/osteology" は入口（今やること・前回迷ったところ）、"#/osteology/lesson/<授業ID>" は授業、
 * "#/osteology/practice/<授業ID>/<all|missed|recheck|try|bank|range>" はもう一度探す練習（range は総まとめの全範囲から復習）。
 * "#/osteology/bones" は骨の説明の一覧、"#/osteology/english" は日英クイズ。
 * 骨学試験（src/exam*.ts・content/exam.json）には頼らない（読み込みも、名前による公開の条件も使わない）
 */
export async function osteologyScreen(ctx: AppContext, arg: string): Promise<void> {
  const [kind = "", lessonId = "", mode = ""] = arg.split("/");
  if (!kind) return top(ctx);
  // 骨の説明の一覧（読むだけ。開いたときに読む）。"bones/<語ID>" はその骨を開いて出す（説明の無い語・形の違う ID は開かない）
  if (kind === "bones") return (await import("./osteology-bones")).bonesScreen(ctx, isLessonId(lessonId) ? lessonId : "");
  // 日英クイズ（結果はクイズの中だけ。開いたときに読む）。"english/<単語帳>" はその単語帳（形の違う ID は入口を出す）
  if (kind === "english") return (await import("./osteology-english")).englishScreen(ctx, isLessonId(lessonId) ? lessonId : "");
  if ((kind !== "lesson" && kind !== "practice") || !isLessonId(lessonId) || (kind === "practice" && !isPractice(mode))) return unavailable(ctx);
  const { lesson } = await loadLesson(lessonId);
  if (ctx.signal.aborted) return;
  if (!lesson) return unavailable(ctx);
  if (kind === "lesson") await runLesson(ctx, lesson);
  else await runPractice(ctx, lesson, mode as PracticeKind);
}

const isPractice = (mode: string): mode is PracticeKind => mode === "all" || mode === "missed" || mode === "recheck" || mode === "try" || mode === "bank" || mode === "range";

/** 知らない授業・消えた授業へのアドレス（入ってきた文字は画面に出さない） */
function unavailable(ctx: AppContext): void {
  ctx.hint("");
  ctx.fold(true);
  ctx.panel.replaceChildren(
    h("h2", {}, "このレッスンは現在開けません"),
    h("p", {}, "レッスンが入れかわったか、アドレスがちがいます。骨学の学習の一覧から開いてください。"),
    h("a", { class: "primary", href: "#/osteology" }, "骨学の学習の一覧へ"),
  );
}

/** 授業ごとの進み具合（記録のある授業だけ本体を読む） */
interface Status {
  entry: CatalogEntry;
  lesson: Lesson | null;
  progress: Progress | null;
}

async function statuses(): Promise<Status[]> {
  const rows = await db.settings.bulkGet(catalog.map((entry) => progressKey(entry.id)));
  return Promise.all(catalog.map(async (entry, i) => {
    if (!rows[i]) return { entry, lesson: null, progress: null };
    const { lesson } = await loadLesson(entry.id);
    return { entry, lesson, progress: lesson ? parseProgress(rows[i]!.value, lesson, new Date()) : null };
  }));
}

/**
 * 入口。①今やること（はじめる／つづきから／次のレッスン／もう一度探す。全身の骨をめぐるレッスンを先に）②前回迷ったところ（記録があるときだけ1件）
 * ③ほかの学び方（骨の説明を読む・日英クイズの2枚の札）④レッスンを選ぶ（切り替えの帯で「はじめの一歩」「全身をめぐる」「理解を深める」「医学へ進む」の1つだけを出す。
 * 探すと両方から絞る）。2026-12-21 の見直し（docs/骨学の学習.md「入口の見せ方」）: 28本を1列に並べていたのを、帯で半分に分けた
 */
async function top(ctx: AppContext): Promise<void> {
  ctx.hint("");
  const list = await statuses();
  if (ctx.signal.aborted) return;
  // はじめの一歩 → 全身の骨をめぐるレッスンを先に（理解を深めるのレッスンを途中にしていても）。
  // もう全身をめぐるを始めている人には、はじめの一歩を勧めない
  // まとめて見るレッスン（頭蓋の骨）を始めている人には、その前の「骨に出会う」レッスンも、
  // 先の部位（上肢の骨）を始めている人には、その前の区切りのまとめも勧めない
  const picked = pickToday(list, (item) => shelfOf(item.entry), (item) => list.find((other) => other.entry.id === (item.entry.meet ?? item.entry.checkpoint)));
  const now = picked && { status: picked.item, state: picked.state };
  if (!now) {
    ctx.panel.replaceChildren(h("h2", {}, "骨学の学習"), h("p", {}, "いま開けるレッスンがありません。"));
    return;
  }
  // 3Dには今やることの骨を（肩甲骨は背中側から。スマホは3Dをたたみ、押すと出す）
  const bone = termById.get(now.status.entry.boneId);
  const primer = !!now.status.entry.primer;
  ctx.fold(`3Dで見る：${primer ? "全身の骨" : bone?.ja ?? "骨"}`);
  void ctx.viewer.show({ systems: ["skeletal"], body: true }).then(() => {
    const info = ctx.index.terms[now.status.entry.boneId];
    if (ctx.signal.aborted || !info) return;
    // 初めての骨学・全身の地図は全身を前から（例の骨は光らせない）
    if (primer || info.radius > 0.3) {
      ctx.viewer.highlight([]);
      ctx.viewer.overview(false);
      return;
    }
    ctx.viewer.highlight([now.status.entry.boneId]);
    ctx.viewer.closeIn(info.center, Math.max(0.3, info.radius * 1.2), false, now.status.entry.boneId === "scapula" ? [0, 0.1, -1] : [0, 0.1, 1]);
  });
  const today = new Date();
  const again = await againCard(list, today);
  if (ctx.signal.aborted) return;
  const started = list.some((item) => item.progress?.visitedStepIds.length);
  ctx.panel.replaceChildren(h("div", { class: "home ost-top" },
    h("div", { class: "tab-head" }, h("h2", {}, "骨学の学習")),
    h("p", { class: "muted ost-lead" }, "骨の名前を、ゼロから1つずつ。大きな骨から始めて、全身の骨を日本語と英語で。その先は、医学で学ぶ細かい所まで進めます。1レッスン3〜8分。"),
    nowCard(now.status, now.state, started),
    again,
    otherWays(),
    ...lessonPicker(list, shelfOf(now.status.entry)),
    h("p", { class: "muted ost-device-note" }, "レッスンの続きと練習の結果は、この端末に保存します。自分で答えた語は、設定のコースと問い方に合わせて通常の復習にも入ります。"),
  ));
}

/** ほかの学び方（骨の説明を読む・日英クイズ）と、骨の続き（骨の部位まで覚えるレッスン・覚えた骨が並ぶ標本）。2枚ずつの札で */
function otherWays(): HTMLElement {
  const tile = (href: string, mark: string, title: string, sub: string) => h("a", { class: "ost-way", href },
    h("span", { class: "ost-way-mark", "aria-hidden": "true" }, mark),
    h("span", { class: "ost-way-text" }, h("span", { class: "ost-way-title" }, title), h("span", { class: "ost-way-sub" }, sub)));
  return h("section", { class: "ost-ways", "aria-label": "ほかの学び方" },
    tile("#/osteology/bones", "説", "骨の説明", `${Object.keys(boneGuides).length}語を読む`),
    // 骨の名前・部位・関節を、日本語と英語で結んで覚える
    tile("#/osteology/english", "英", "日英クイズ", "骨と部位を英語で"),
    // 骨の部位（目印）まで覚える続きと、覚えた骨の進み具合
    tile("#/lessons/skeletal", "部", "骨の部位まで", "骨格系のレッスン"),
    tile("#/specimen", "標", "わたしの標本", "覚えた骨が並ぶ"));
}

/** 今やること（1つ）。題（太字）と、その下に何をするかと大きさ */
function nowCard({ entry, lesson, progress }: Status, state: LessonState, started: boolean): HTMLElement {
  const href = `#/osteology/lesson/${entry.id}`;
  const card = (kicker: string, title: string, meta: string, link: string, label: string, extra: HTMLElement | string = "") =>
    h("section", { class: "home-card study-next ost-now" },
      h("p", { class: "home-kicker" }, h("span", {}, kicker)),
      h("p", { class: "ost-now-title" }, title),
      meta ? h("p", { class: "ost-now-meta" }, meta) : "",
      h("a", { class: "home-primary", href: link }, h("span", { class: "home-primary-text" }, h("span", { class: "home-primary-title" }, label))),
      extra,
    );
  const size = sizeText(entry);
  if (state === "new" && entry.primer) {
    // 初めての骨学: 骨を見る前の短い導入。とばして骨のレッスンから始めてもよい
    const skip = nextEntry(entry.id);
    return card(started ? "次のレッスン" : "今やること", entry.title, `${entry.summary}・${size}`, href, "はじめる",
      skip ? h("a", { class: "text-button", href: `#/osteology/lesson/${skip.id}` }, `とばして「${skip.title}」から始める`) : "");
  }
  if (state === "new" && entry.starter && !started) {
    // はじめての人の1本目。もう大きな骨の名前を知っている人は、全身をめぐるから
    const tour = catalog.find((other) => shelfOf(other) === "main");
    return card("今やること", entry.title, `${entry.summary}・${size}`, href, "はじめる",
      tour ? h("a", { class: "text-button", href: `#/osteology/lesson/${tour.id}` }, `大きな骨の名前を知っている人は「${tour.title}」から`) : "");
  }
  if (state === "new") return card(started ? "次のレッスン" : "今やること", entry.title, `${entry.summary}・${size}`, href, "はじめる");
  if (state === "doing" && lesson && progress) {
    return card("つづきから", entry.title, `${stepWhere(lesson, progress)}から・約${entry.minutes}分`, href, "つづきから",
      h("button", { class: "text-button", type: "button", onClick: () => void restartLesson(lesson) }, "最初から見る（答えた結果は残ります）"));
  }
  if (entry.primer) return card("もう一度", entry.title, "終えました", href, "もう一度見る");
  // 練習の名前は練習の画面・まとめと同じ（問題がみなタップなら「違う角度から探す」、名前を選ぶ・日英が混じれば「5問をもう一度」）
  const count = lesson ? checksOf(lesson).length : entry.targetIds.length;
  const label = lesson ? practiceTitle(lesson, "all") : `${count}問をもう一度`;
  const meta = entry.starter ? `終えました・${count}問の確認をもう一度` : entry.kind === "tour" ? `終えました・日本語と英語の名前を${count}問確かめる` : `終えました・${count}問の確認をもう一度`;
  // 追加練習のある授業は、まだ自分で指していない語があれば練習を先に（「手根骨を3つ探す」）
  const bank = lesson?.practiceBank;
  if (lesson && progress && bank && bankConfirmed(lesson, progress).length < bank.terms.length) {
    return card("もう一度", entry.title, `終えました・${bank.goal} ${bankConfirmed(lesson, progress).length} / ${bank.terms.length}`, `#/osteology/practice/${entry.id}/bank`, bank.title,
      h("a", { class: "text-button", href: `#/osteology/practice/${entry.id}/all` }, label));
  }
  // 全範囲から復習のある授業（総まとめ）は、学び終えたレッスンから3問を先に
  if (lesson?.range) {
    return card("もう一度", entry.title, "終えました・学び終えたレッスンから、迷った問題・まだ出していない問題・別の向きを1問ずつ", `#/osteology/practice/${entry.id}/range`, practiceTitle(lesson, "range"),
      h("a", { class: "text-button", href: `#/osteology/practice/${entry.id}/all` }, label));
  }
  return card("もう一度", entry.title, meta, `#/osteology/practice/${entry.id}/all`, label,
    lesson ? h("button", { class: "text-button", type: "button", onClick: () => void restartLesson(lesson) }, "レッスンを最初から見直す") : "");
}

/**
 * 前回迷ったところ（1件だけ）。日をまたいだ見直しがある授業があれば、目次の順で最初の授業の見直し（最大3つ）を。
 * 無ければ、終えた授業のうち、最後の答えが自力の正解でない目印のいちばん新しいものの「迷ったところだけ」を
 */
async function againCard(list: Status[], now: Date): Promise<HTMLElement | string> {
  const name = (id: string) => termById.get(id)?.ja ?? id;
  // 全授業の見直しの候補を集めてから、迷ったままのもの・前に答えた日の古いものを先に（目次の近さでは決めない）
  const candidates = [];
  for (const { lesson, progress } of list) {
    if (!lesson || !progress) continue;
    candidates.push({ lesson, progress, checks: recheckChecks(lesson, progress, now, await dueInReview(lesson.targetIds, now)) });
  }
  const chosen = pickRecheck(candidates);
  if (chosen) {
    const { lesson, checks: recheck } = chosen;
    return h("section", { class: "home-card ost-again" },
      h("p", { class: "home-kicker" }, h("span", {}, `前回の見直し・${lesson.title}`)),
      h("p", { class: "ost-again-title" }, `${recheck.map((check) => name(check.targetId)).join("・")}を思い出す`),
      h("a", { class: "ghost-button", href: `#/osteology/practice/${lesson.id}/recheck` }, `見直す（${recheck.length}問・約1分）`));
  }
  let best: { lesson: Lesson; title: string; count: number; at: string } | null = null;
  for (const { lesson, progress } of list) {
    if (!lesson || !progress?.completedAt) continue;
    const missed = missedChecks(lesson, progress);
    const confusion = lastConfusion(lesson, progress);
    if (!missed.length || !confusion) continue;
    const at = progress.practiceResults[confusion.check.id]?.at ?? progress.firstResults[confusion.check.id]?.at ?? "";
    if (best && best.at >= at) continue;
    // 練習は迷った問題を順に出すだけなので、「見比べる」とは言わない。出す問題の名前をそのまま
    const title = `${missed.map((check) => name(check.targetId)).join("・")}`;
    best = { lesson, title, count: missed.length, at };
  }
  if (!best) return "";
  return h("section", { class: "home-card ost-again" },
    h("p", { class: "home-kicker" }, h("span", {}, `前回迷ったところ・${best.lesson.title}`)),
    h("p", { class: "ost-again-title" }, best.title),
    h("a", { class: "ghost-button", href: `#/osteology/practice/${best.lesson.id}/missed` }, `${practiceTitle(best.lesson, "missed")}（${best.count}問）`));
}

const STATE_LABELS: Record<LessonState, string> = { new: "", doing: "途中", done: "終えた" };

/** 授業の大きさ（今やることの札。初めての骨学は目印を持たないので時間だけ。全身をめぐるレッスンは見せる骨の名前の数） */
const sizeText = (entry: CatalogEntry): string => (entry.primer ? `約${entry.minutes}分`
  : (entry.starter || entry.meet) && entry.names?.length === entry.targetIds.length ? `約${entry.minutes}分・新しい骨${entry.targetIds.length}つ`
  : entry.kind === "tour" ? `約${entry.minutes}分・${entry.names?.length ?? entry.targetIds.length}語`
    : `約${entry.minutes}分・目印${entry.targetIds.length}つ`);

/**
 * 一覧の1行（学ぶの一覧 src/ui/study-hub.ts の itemRow と同じ見た目）。study-hub は骨学試験の読み込みにつながるので読まない
 * （tests/osteology-independence.test.ts）。左の印は、全身をめぐるレッスンは道すじの番号、ほかは目次の mark か骨の頭文字。
 * 下の行は何を学ぶかだけ（1行に収める）。右は 途中・終えた、まだなら時間
 */
function lessonRow(entry: CatalogEntry, state: LessonState, order: number | null): HTMLElement {
  const bone = termById.get(entry.boneId)?.ja ?? "";
  const mark = order !== null ? String(order) : entry.mark ?? bone.slice(0, 1);
  return h("li", {}, h("a", { class: `home-item ost-row is-${state}`, href: `#/osteology/lesson/${entry.id}` },
    h("span", { class: `home-item-icon ost-mark${order !== null ? " is-step" : ""}`, style: "--item:#8a6d3b", "aria-hidden": "true" }, mark),
    h("span", { class: "home-item-text" },
      h("span", { class: "home-item-title" }, entry.title),
      h("span", { class: "home-item-sub" }, entry.summary)),
    h("span", { class: `home-item-meta ost-state is-${state}` }, STATE_LABELS[state] || `${entry.minutes}分`),
  ));
}

const SHELF_KEY = "osteology.shelf";
const SHELVES: { value: Shelf; label: string }[] = [{ value: "start", label: "はじめの一歩" }, { value: "main", label: "全身をめぐる" }, { value: "deepen", label: "理解を深める" }, { value: "medical", label: "医学へ進む" }];
const SHELF_NOTES: Record<Shelf, string> = {
  start: "骨の名前を1つも知らない人は、ここから。1回に3〜4つずつ、自分のからだでさわりながら大きな骨22語を覚えます。",
  main: "全身の骨を、頭から足まで日本語と英語で。新しい骨に3〜4つずつ出会ってから、まとめて見ます。部位の区切りごとに、前の骨を思い出します。",
  deepen: "骨のつくり、名前の字の意味、1つの骨の目印、まちがえやすい2つの見分け方。全身をひととおりめぐったあとに。",
  medical: "骨の部位の名前、孔を通る神経と血管、筋や靱帯が付く所、折れやすい所まで。医学の教科書を読める所まで進みます。興味のある骨からで大丈夫です。",
};

/** 前に選んだ帯（このタブを開いている間だけ覚える。無ければ今やることのある側） */
function rememberedShelf(fallback: Shelf): Shelf {
  try {
    const value = sessionStorage.getItem(SHELF_KEY);
    return SHELVES.some((option) => option.value === value) ? value as Shelf : fallback;
  } catch {
    return fallback;
  }
}

/**
 * レッスンを選ぶ。切り替えの帯で「はじめの一歩」「全身をめぐる」「理解を深める」（regions の section が start・無し・deepen・medical）の1つを出す。
 * はじめの一歩（骨を1つも知らない人の段）は section が start。見出しの右にその見出しの終えた数。名前で探すと帯をはずして両方から絞る（見出しの下に当たる授業が無ければ見出しごと隠す）。授業が1つなら出さない
 */
function lessonPicker(list: Status[], fallback: Shelf): HTMLElement[] {
  if (list.length < 2) return [];
  // 全身をめぐるレッスンの道すじの番号（目次の順）
  // （はじめの一歩と全身をめぐるは、それぞれ1から）
  const tourOrder = new Map((["start", "main"] as Shelf[]).flatMap((which) => list.filter(({ entry }) => shelfOf(entry) === which).map(({ entry }, i): [string, number] => [entry.id, i + 1])));
  const rows = list.map(({ entry, progress }) => {
    const state = lessonState(progress);
    return { entry, state, row: lessonRow(entry, state, tourOrder.get(entry.id) ?? null) };
  });
  const groups = regions.map((region) => {
    const mine = rows.filter((item) => item.entry.region === region.id);
    const done = mine.filter((item) => item.state === "done").length;
    const title = h("h3", { class: "list-title ost-group-title" },
      h("span", {}, region.title),
      mine.length > 1 ? h("span", { class: "ost-group-count" }, `終えた ${done} / ${mine.length}`) : "");
    const ul = h("ul", { class: "home-card home-list ways" }, ...mine.map((item) => item.row));
    const box = h("div", { class: "ost-group" }, title, ul);
    return { region, box, mine, shelf: region.section ?? ("main" as Shelf) };
  }).filter((group) => group.mine.length);
  let shelf = rememberedShelf(fallback);
  const note = h("p", { class: "muted ost-shelf-note" });
  const empty = h("p", { class: "muted", hidden: true, role: "status" }, "見つかりませんでした。骨や目印の名前（ひらがな・英語でも）で探せます。");
  const input = h("input", {
    class: "search", type: "search", placeholder: "骨の名前で探す（読み・英語でも）", "aria-label": "骨学の学習のレッスンを探す", enterkeyhint: "search",
  }) as HTMLInputElement;
  const counts = (which: Shelf) => {
    const mine = rows.filter((item) => shelfOf(item.entry) === which);
    return `${mine.filter((item) => item.state === "done").length}/${mine.length}`;
  };
  const band = h("div", { class: "ost-shelf" }, segmented<Shelf>("レッスンの種類", SHELVES.map((option) => ({ ...option, label: `${option.label}\n${counts(option.value)}` })), shelf, (value) => {
    shelf = value;
    try { sessionStorage.setItem(SHELF_KEY, value); } catch { /* 覚えられなくても選べる */ }
    render();
  }));
  const render = () => {
    const query = input.value.trim();
    band.hidden = !!query;
    note.hidden = !!query;
    note.textContent = SHELF_NOTES[shelf];
    let shown = 0;
    for (const group of groups) {
      let any = false;
      for (const item of group.mine) {
        const hit = query ? lessonMatches(item.entry, query) : group.shelf === shelf;
        item.row.hidden = !hit;
        any ||= hit;
        if (hit) shown++;
      }
      group.box.hidden = !any;
    }
    empty.hidden = shown > 0;
  };
  input.addEventListener("input", render);
  render();
  return [
    h("h3", { class: "list-title ost-pick-title" }, "レッスンを選ぶ"),
    input,
    band,
    note,
    empty,
    ...groups.map((group) => group.box),
  ];
}
