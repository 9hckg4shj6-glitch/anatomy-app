import { termById } from "../content";
import { h } from "../dom";
import { catalog, isLessonId, loadLesson } from "../osteology/catalog";
import { dueInReview, loadProgress } from "../osteology/progress";
import { lastConfusion, lessonState, missedChecks, recheckChecks, type Progress } from "../osteology/session";
import type { Lesson } from "../osteology/types";
import type { AppContext } from "./context";
import { restartLesson, runLesson, runPractice, stepWhere, type PracticeKind } from "./osteology-lesson";

/**
 * 骨学の学習（#/osteology。学ぶの中。docs/骨学の学習.md）。
 * "#/osteology" は入口（今やること・前回迷ったところ）、"#/osteology/lesson/<授業ID>" は授業、
 * "#/osteology/practice/<授業ID>/<all|missed|recheck>" はもう一度探す練習。
 * 骨学試験（src/exam*.ts・content/exam.json）には頼らない（読み込みも、名前による公開の条件も使わない）
 */
export async function osteologyScreen(ctx: AppContext, arg: string): Promise<void> {
  const [kind = "", lessonId = "", mode = ""] = arg.split("/");
  if (!kind) return top(ctx);
  if ((kind !== "lesson" && kind !== "practice") || !isLessonId(lessonId) || (kind === "practice" && !isPractice(mode))) return unavailable(ctx);
  const { lesson } = await loadLesson(lessonId);
  if (ctx.signal.aborted) return;
  if (!lesson) return unavailable(ctx);
  if (kind === "lesson") await runLesson(ctx, lesson);
  else await runPractice(ctx, lesson, mode as PracticeKind);
}

const isPractice = (mode: string): mode is PracticeKind => mode === "all" || mode === "missed" || mode === "recheck";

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
 * 入口。①今やること（はじめる／つづきから／もう一度探す）②前回迷ったところ（記録があるときだけ1件）。
 * 公開している授業が1つだけの今は、骨から選ぶ一覧と検索・理解を深めるは出さない（中身の無い項目を並べない）
 */
async function top(ctx: AppContext): Promise<void> {
  ctx.hint("");
  const entry = catalog[0];
  const { lesson } = entry ? await loadLesson(entry.id) : { lesson: null };
  if (ctx.signal.aborted) return;
  if (!lesson) {
    ctx.panel.replaceChildren(h("h2", {}, "骨学の学習"), h("p", {}, "いま開けるレッスンがありません。"));
    return;
  }
  const progress = await loadProgress(lesson);
  if (ctx.signal.aborted) return;
  // 3Dには肩甲骨を背中側から（スマホは3Dをたたみ、押すと出す）
  ctx.fold("3Dで見る：肩甲骨");
  void ctx.viewer.show({ systems: ["skeletal"], body: true }).then(() => {
    if (ctx.signal.aborted) return;
    ctx.viewer.highlight([lesson.boneId]);
    ctx.viewer.closeIn([0, 1.22, 0], 0.4, false, [0, 0.1, -1]);
  });
  const now = new Date();
  const recheck = progress ? recheckChecks(lesson, progress, now, await dueInReview(lesson.targetIds, now)) : [];
  if (ctx.signal.aborted) return;
  ctx.panel.replaceChildren(h("div", { class: "home ost-top" },
    h("div", { class: "tab-head" }, h("h2", {}, "骨学の学習")),
    h("p", { class: "muted" }, "骨を回して、形と名前を覚えよう。1つの骨を約5分で、目印を自分で見つけるところまで。"),
    nowCard(lesson, progress),
    againCard(lesson, progress, recheck),
    h("p", { class: "muted ost-device-note" }, "レッスンの続きと練習の結果は、この端末に保存します。自分で答えた語は、設定のコースと問い方に合わせて通常の復習にも入ります。"),
  ));
}

/** 今やること（1つ） */
function nowCard(lesson: Lesson, progress: Progress | null): HTMLElement {
  const state = lessonState(progress);
  const href = `#/osteology/lesson/${lesson.id}`;
  const card = (kicker: string, title: string, meta: string, link: string, label: string, extra: HTMLElement | string = "") =>
    h("section", { class: "home-card study-next" },
      h("p", { class: "home-kicker" }, h("span", {}, kicker)),
      h("div", { class: "study-next-title" }, h("b", {}, title), h("span", {}, meta)),
      h("a", { class: "home-primary", href: link }, h("span", { class: "home-primary-text" }, h("span", { class: "home-primary-title" }, label))),
      extra,
    );
  if (state === "new") return card("今やること", "肩甲骨の形を見てみよう", `約${lesson.minutes}分・目印${lesson.targetIds.length}つ`, href, "はじめる");
  if (state === "doing") {
    return card("つづきから", `${lesson.title}　${stepWhere(lesson, progress!)}から`, `約${lesson.minutes}分`, href, "つづきから",
      h("button", { class: "text-button", type: "button", onClick: () => void restartLesson(lesson) }, "最初から見る（答えた結果は残ります）"));
  }
  return card("もう一度", `${lesson.title}を終えました`, "違う角度から3つを探す", `#/osteology/practice/${lesson.id}/all`, "もう一度探す",
    h("button", { class: "text-button", type: "button", onClick: () => void restartLesson(lesson) }, "レッスンを最初から見直す"));
}

/**
 * 前回迷ったところ（1件だけ）。日をまたいだ見直しがあればそれを（最大3つ）、
 * 無くて最後の答えが自力の正解でない目印があれば「迷ったところだけ」を
 */
function againCard(lesson: Lesson, progress: Progress | null, recheck: ReturnType<typeof recheckChecks>): HTMLElement | string {
  if (!progress) return "";
  const missed = missedChecks(lesson, progress);
  const confusion = lastConfusion(lesson, progress);
  const name = (id: string) => termById.get(id)?.ja ?? id;
  const title = confusion
    ? confusion.picked ? `${name(confusion.check.targetId)}と${name(confusion.picked)}を見比べる` : `${name(confusion.check.targetId)}をもう一度探す`
    : recheck.length ? `${recheck.map((check) => name(check.targetId)).join("・")}を思い出す` : "";
  if (recheck.length) {
    return h("section", { class: "home-card ost-again" },
      h("p", { class: "home-kicker" }, h("span", {}, "前回迷ったところ・見直し")),
      h("p", { class: "ost-again-title" }, title),
      h("a", { class: "ghost-button", href: `#/osteology/practice/${lesson.id}/recheck` }, `見直す（${recheck.length}つ・約1分）`));
  }
  if (!missed.length || !confusion || !progress.completedAt) return "";
  return h("section", { class: "home-card ost-again" },
    h("p", { class: "home-kicker" }, h("span", {}, "前回迷ったところ")),
    h("p", { class: "ost-again-title" }, title),
    h("a", { class: "ghost-button", href: `#/osteology/practice/${lesson.id}/missed` }, `迷ったところだけ（${missed.length}つ）`));
}
