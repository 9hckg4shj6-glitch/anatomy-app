import { termById } from "../content";
import { h } from "../dom";
import { catalog, checksOf, isLessonId, isShelf, loadLesson, nextEntry, SHELF_IDS, shelfOf, type Shelf } from "../osteology/catalog";
import { boneGuides } from "../osteology/guide";
import { dueInReview } from "../osteology/progress";
import {
  bankConfirmed, lastConfusion, missedChecks, pickRecheck, practiceTitle, recheckChecks, type LessonState,
} from "../osteology/session";
import type { CatalogEntry, Lesson } from "../osteology/types";
import type { AppContext } from "./context";
import { restartLesson, runLesson, runPractice, stepWhere, type PracticeKind } from "./osteology-lesson";
import { countOf, inShelf, lessonSearch, meter, rememberList, SHELVES, stageHref, stageScreen, statuses, termName, today, type Status } from "./osteology-list";

/**
 * 骨学の学習（#/osteology。学ぶの中。docs/骨学の学習.md）。
 * "#/osteology" は入口（今やること・4つの段・いつでも使う）、"#/osteology/stage/<段>" はその段のレッスンの一覧（src/ui/osteology-list.ts）、
 * "#/osteology/lesson/<授業ID>" は授業、
 * "#/osteology/practice/<授業ID>/<all|missed|recheck|try|bank|range>" はもう一度探す練習（range は総まとめの全範囲から復習）。
 * "#/osteology/bones" は骨の説明の一覧、"#/osteology/english" は日英クイズ。
 * 骨学試験（src/exam*.ts・content/exam.json）には頼らない（読み込みも、名前による公開の条件も使わない）
 */
export async function osteologyScreen(ctx: AppContext, arg: string): Promise<void> {
  const [kind = "", lessonId = "", mode = ""] = arg.split("/");
  if (!kind) return top(ctx);
  if (kind === "stage") return isShelf(lessonId) ? stageScreen(ctx, lessonId) : unavailable(ctx);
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

/**
 * 入口。役目の違うものを3つだけ、上から（docs/骨学の学習.md「画面のまとまり」）:
 * ①今やること（1つ。前回迷ったところがあれば、その下に1行）②レッスン（探す欄と、4つの段。段を押すと、その段の一覧 #/osteology/stage/<段>）
 * ③いつでも使う（骨の説明・日英クイズ・わたしの標本）
 */
async function top(ctx: AppContext): Promise<void> {
  ctx.hint("");
  const list = await statuses();
  if (ctx.signal.aborted) return;
  rememberList(null);
  const picked = today(list);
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
  const again = await againRow(list, new Date());
  if (ctx.signal.aborted) return;
  const started = list.some((item) => item.progress?.visitedStepIds.length);
  const path = stagePath(list, shelfOf(now.status.entry));
  ctx.panel.replaceChildren(h("div", { class: "home ost-top" },
    // 名前は上の帯に出ているので、欄には重ねない
    h("h2", { class: "visually-hidden" }, "骨学の学習"),
    started ? "" : h("p", { class: "muted ost-lead" }, "骨の名前を、ゼロから1つずつ。1レッスン3〜8分。"),
    nowCard(now.status, now.state, started),
    again,
    h("h3", { class: "list-title" }, "レッスン"),
    ...lessonSearch(ctx, list, [path]),
    path,
    h("h3", { class: "list-title" }, "いつでも使う"),
    tools(),
    h("p", { class: "muted ost-device-note" }, "続きと結果は、この端末に保存します。自分で答えた語は、設定のコースと問い方に合わせて通常の復習にも入ります。"),
  ));
}

/** 学ぶ道すじ（4つの段）。終えた数と、今やることのある段の印。段を押すと、その段のレッスンの一覧へ */
function stagePath(list: Status[], here: Shelf): HTMLElement {
  return h("ol", { class: "home-card home-list ost-path" }, ...SHELF_IDS.map((shelf, i) => {
    const count = countOf(inShelf(list, shelf));
    const done = count.done === count.total;
    return h("li", {}, h("a", { class: `home-item ost-stage${done ? " is-done" : ""}${shelf === here ? " is-here" : ""}`, href: stageHref(shelf) },
      h("span", { class: "ost-tick", "aria-hidden": "true" }, done ? "✓" : String(i + 1)),
      h("span", { class: "home-item-text" },
        h("span", { class: "home-item-title" }, SHELVES[shelf].title, shelf === here && !done ? h("span", { class: "ost-here" }, "今ここ") : ""),
        h("span", { class: "home-item-sub" }, SHELVES[shelf].sub),
        count.done && !done ? meter(count) : ""),
      h("span", { class: "home-item-meta" }, count.done ? `${count.done} / ${count.total}` : `${count.total}本`)));
  }));
}

/** 道具の絵（線で描く。色は CSS の currentColor） */
const TOOL_ICONS = {
  book: `<path d="M12 6.5C10 5 7.3 4.5 4 4.8v13.4c3.3-.3 6 .2 8 1.7 2-1.5 4.7-2 8-1.7V4.8c-3.3-.3-6 .2-8 1.7Z"/><path d="M12 6.5v13.4"/>`,
  quiz: `<path d="M4 5h9v8H8l-4 3Z"/><path d="M16 9h4v10l-3-2.5h-6V16"/>`,
  shelf: `<path d="M4 20V4h16v16M4 12h16M4 20h16"/><path d="M8 12V8M12 12V7M16 12V9M9 20v-4M15 20v-5"/>`,
};

/** いつでも使う（順番に関係なく開くもの） */
function tools(): HTMLElement {
  const row = (href: string, icon: keyof typeof TOOL_ICONS, title: string, sub: string) => {
    const mark = h("span", { class: "home-item-icon", style: "--item:#8a6d3b", "aria-hidden": "true" });
    mark.innerHTML = `<svg viewBox="0 0 24 24">${TOOL_ICONS[icon]}</svg>`;
    return h("li", {}, h("a", { class: "home-item", href }, mark,
      h("span", { class: "home-item-text" }, h("span", { class: "home-item-title" }, title), h("span", { class: "home-item-sub" }, sub))));
  };
  return h("ul", { class: "home-card home-list" },
    row("#/osteology/bones", "book", "骨の説明", `${Object.keys(boneGuides).length}語の場所・形・はたらき`),
    row("#/osteology/english", "quiz", "日英クイズ", "骨と部位の名前を、英語で"),
    row("#/specimen", "shelf", "わたしの標本", "覚えた骨が並ぶ"));
}

/** 今やること（1つ）。題（太字）と、その下に何をするかと大きさ */
function nowCard({ entry, lesson, progress }: Status, state: LessonState, started: boolean): HTMLElement {
  const href = `#/osteology/lesson/${entry.id}`;
  const card = (kicker: string, title: string, meta: string, link: string, label: string, extra: HTMLElement | string = "") =>
    h("section", { class: "home-card study-next ost-now" },
      h("p", { class: "home-kicker" }, h("span", {}, `${kicker}・${SHELVES[shelfOf(entry)].title}`)),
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
    return card("つづきから", entry.title, `${stepWhere(lesson, progress)}から・約${entry.minutes}分`, href, "続ける",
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
async function againRow(list: Status[], now: Date): Promise<HTMLElement | string> {
  // 全授業の見直しの候補を集めてから、迷ったままのもの・前に答えた日の古いものを先に（目次の近さでは決めない）
  const candidates = [];
  for (const { lesson, progress } of list) {
    if (!lesson || !progress) continue;
    candidates.push({ lesson, progress, checks: recheckChecks(lesson, progress, now, await dueInReview(lesson.targetIds, now)) });
  }
  const chosen = pickRecheck(candidates);
  if (chosen) {
    const { lesson, checks: recheck } = chosen;
    return againLink(`#/osteology/practice/${lesson.id}/recheck`, "前回の見直し", recheck.map((check) => termName(check.targetId)), recheck.length);
  }
  let best: { lesson: Lesson; names: string[]; at: string } | null = null;
  for (const { lesson, progress } of list) {
    if (!lesson || !progress?.completedAt) continue;
    const missed = missedChecks(lesson, progress);
    const confusion = lastConfusion(lesson, progress);
    if (!missed.length || !confusion) continue;
    const at = progress.practiceResults[confusion.check.id]?.at ?? progress.firstResults[confusion.check.id]?.at ?? "";
    if (best && best.at >= at) continue;
    best = { lesson, names: missed.map((check) => termName(check.targetId)), at };
  }
  return best ? againLink(`#/osteology/practice/${best.lesson.id}/missed`, "前回迷ったところ", best.names, best.names.length) : "";
}

/** 思い出す1行（押すとその問題だけを練習する）。今やることより目立たせない */
function againLink(href: string, kicker: string, names: string[], count: number): HTMLElement {
  return h("a", { class: "home-row-card ost-again", href },
    h("span", { class: "ost-again-text" }, h("span", { class: "home-row-label" }, kicker), h("span", { class: "home-row-title" }, names.join("・"))),
    h("span", { class: "home-row-meta" }, `${count}問`));
}

/** 授業の大きさ（今やることの札。初めての骨学は目印を持たないので時間だけ。全身をめぐるレッスンは見せる骨の名前の数） */
const sizeText = (entry: CatalogEntry): string => (entry.primer ? `約${entry.minutes}分`
  : (entry.starter || entry.meet) && entry.names?.length === entry.targetIds.length ? `約${entry.minutes}分・新しい骨${entry.targetIds.length}つ`
  : entry.kind === "tour" ? `約${entry.minutes}分・${entry.names?.length ?? entry.targetIds.length}語`
    : `約${entry.minutes}分・目印${entry.targetIds.length}つ`);
