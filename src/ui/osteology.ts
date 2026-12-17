import { termById } from "../content";
import { db } from "../db";
import { h } from "../dom";
import { catalog, checksOf, isLessonId, isMainEntry, lessonMatches, loadLesson, nextEntry, regions } from "../osteology/catalog";
import { boneGuides } from "../osteology/guide";
import { dueInReview, progressKey } from "../osteology/progress";
import {
  bankConfirmed, lastConfusion, lessonState, missedChecks, parseProgress, pickNow, pickRecheck, practiceTitle, recheckChecks, type LessonState, type Progress,
} from "../osteology/session";
import type { CatalogEntry, Lesson } from "../osteology/types";
import type { AppContext } from "./context";
import { restartLesson, runLesson, runPractice, stepWhere, type PracticeKind } from "./osteology-lesson";

/**
 * 骨学の学習（#/osteology。学ぶの中。docs/骨学の学習.md）。
 * "#/osteology" は入口（今やること・前回迷ったところ）、"#/osteology/lesson/<授業ID>" は授業、
 * "#/osteology/practice/<授業ID>/<all|missed|recheck|try|bank|range>" はもう一度探す練習（range は総まとめの全範囲から復習）。
 * "#/osteology/bones" は骨の説明の一覧、"#/osteology/english" は骨の名前の日英クイズ。
 * 骨学試験（src/exam*.ts・content/exam.json）には頼らない（読み込みも、名前による公開の条件も使わない）
 */
export async function osteologyScreen(ctx: AppContext, arg: string): Promise<void> {
  const [kind = "", lessonId = "", mode = ""] = arg.split("/");
  if (!kind) return top(ctx);
  // 骨の説明の一覧（読むだけ。開いたときに読む）。"bones/<語ID>" はその骨を開いて出す（説明の無い語・形の違う ID は開かない）
  if (kind === "bones") return (await import("./osteology-bones")).bonesScreen(ctx, isLessonId(lessonId) ? lessonId : "");
  // 骨の名前の日英クイズ（結果はクイズの中だけ。開いたときに読む）
  if (kind === "english" && !lessonId) return (await import("./osteology-english")).englishScreen(ctx);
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
 * ③レッスンを選ぶ（はじめに・全身の骨をめぐるの一覧と検索）④理解を深める（骨ごとの目印・骨のことば・骨を見分ける。検索は③④の両方を絞る）
 */
async function top(ctx: AppContext): Promise<void> {
  ctx.hint("");
  const list = await statuses();
  if (ctx.signal.aborted) return;
  // 全身の骨をめぐるレッスンを先に（理解を深めるのレッスンを途中にしていても）
  const picked = pickNow(list, (item) => isMainEntry(item.entry));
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
    h("p", { class: "muted" }, "全身の骨を、頭から足まで地域ごとにめぐり、骨の名前を日本語と英語で結びつけよう。1つのレッスンは約5分。"),
    nowCard(now.status, now.state, started),
    again,
    // 骨の説明の一覧（地域ごと・名前で探す。読むだけ）
    h("div", { class: "ost-top-links" },
      h("a", { class: "ghost-button ost-bones-link", href: "#/osteology/bones" }, `骨の説明を一覧で読む（${Object.keys(boneGuides).length}語）`),
      // 骨の名前の日本語と英語を結ぶ4択（骨の説明の一覧と同じ骨）
      h("a", { class: "ghost-button ost-bones-link", href: "#/osteology/english" }, "骨の名前 日英クイズ（4択）")),
    ...boneList(list),
    h("p", { class: "muted ost-device-note" }, "レッスンの続きと練習の結果は、この端末に保存します。自分で答えた語は、設定のコースと問い方に合わせて通常の復習にも入ります。"),
  ));
}

/** 今やること（1つ） */
function nowCard({ entry, lesson, progress }: Status, state: LessonState, started: boolean): HTMLElement {
  const href = `#/osteology/lesson/${entry.id}`;
  const card = (kicker: string, title: string, meta: string, link: string, label: string, extra: HTMLElement | string = "") =>
    h("section", { class: "home-card study-next" },
      h("p", { class: "home-kicker" }, h("span", {}, kicker)),
      h("div", { class: "study-next-title" }, h("b", {}, title), h("span", {}, meta)),
      h("a", { class: "home-primary", href: link }, h("span", { class: "home-primary-text" }, h("span", { class: "home-primary-title" }, label))),
      extra,
    );
  const size = sizeText(entry);
  if (state === "new" && entry.primer) {
    // 初めての骨学: 骨を見る前の短い導入。とばして骨のレッスンから始めてもよい
    const skip = nextEntry(entry.id);
    return card(started ? "次のレッスン" : "今やること", `${entry.title}　${entry.summary}`, size, href, "はじめる",
      skip ? h("a", { class: "text-button", href: `#/osteology/lesson/${skip.id}` }, `とばして「${skip.title}」から始める`) : "");
  }
  if (state === "new") return started ? card("次のレッスン", entry.title, size, href, "はじめる") : card("今やること", entry.summary, size, href, "はじめる");
  if (state === "doing" && lesson && progress) {
    return card("つづきから", `${entry.title}　${stepWhere(lesson, progress)}から`, `約${entry.minutes}分`, href, "つづきから",
      h("button", { class: "text-button", type: "button", onClick: () => void restartLesson(lesson) }, "最初から見る（答えた結果は残ります）"));
  }
  if (entry.primer) return card("もう一度", `${entry.title}を終えました`, size, href, "もう一度見る");
  // 練習の名前は練習の画面・まとめと同じ（問題がみなタップなら「違う角度から探す」、名前を選ぶ・日英が混じれば「5問をもう一度」）
  const count = lesson ? checksOf(lesson).length : entry.targetIds.length;
  const label = lesson ? practiceTitle(lesson, "all") : `${count}問をもう一度`;
  const meta = entry.kind === "tour" ? `日本語と英語の名前を${count}問確かめる` : `${count}問の確認をもう一度`;
  // 追加練習のある授業は、まだ自分で指していない語があれば練習を先に（「手根骨を3つ探す」）
  const bank = lesson?.practiceBank;
  if (lesson && progress && bank && bankConfirmed(lesson, progress).length < bank.terms.length) {
    return card("もう一度", `${entry.title}を終えました`, `${bank.goal} ${bankConfirmed(lesson, progress).length} / ${bank.terms.length}`, `#/osteology/practice/${entry.id}/bank`, bank.title,
      h("a", { class: "text-button", href: `#/osteology/practice/${entry.id}/all` }, label));
  }
  // 全範囲から復習のある授業（総まとめ）は、学び終えたレッスンから3問を先に
  if (lesson?.range) {
    return card("もう一度", `${entry.title}を終えました`, "学び終えたレッスンから、迷った問題・まだ出していない問題・別の向きを1問ずつ", `#/osteology/practice/${entry.id}/range`, practiceTitle(lesson, "range"),
      h("a", { class: "text-button", href: `#/osteology/practice/${entry.id}/all` }, label));
  }
  return card("もう一度", `${entry.title}を終えました`, meta, `#/osteology/practice/${entry.id}/all`, label,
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

/** 授業の大きさ（初めての骨学は目印を持たないので時間だけ。全身をめぐるレッスンは見せる骨の名前の数） */
const sizeText = (entry: CatalogEntry): string => (entry.primer ? `約${entry.minutes}分`
  : entry.kind === "tour" ? `約${entry.minutes}分・${entry.names?.length ?? entry.targetIds.length}語`
    : `約${entry.minutes}分・目印${entry.targetIds.length}つ`);

/**
 * 一覧の1行（学ぶの一覧 src/ui/study-hub.ts の itemRow と同じ見た目）。study-hub は骨学試験の読み込みにつながるので読まない
 * （tests/osteology-independence.test.ts）。左の印は骨の頭文字、右に途中・終えた
 */
function lessonRow(entry: CatalogEntry, state: LessonState): HTMLElement {
  const bone = termById.get(entry.boneId)?.ja ?? "";
  return h("li", {}, h("a", { class: "home-item", href: `#/osteology/lesson/${entry.id}` },
    h("span", { class: "home-item-icon ost-mark", style: "--item:#8a6d3b", "aria-hidden": "true" }, entry.mark ?? bone.slice(0, 1)),
    h("span", { class: "home-item-text" },
      h("span", { class: "home-item-title" }, entry.title),
      h("span", { class: "home-item-sub" }, `${entry.summary}・${sizeText(entry)}`)),
    STATE_LABELS[state] ? h("span", { class: `home-item-meta ost-state is-${state}` }, STATE_LABELS[state]) : "",
  ));
}

/**
 * 骨から選ぶ（部位の見出しごとの一覧と、名前で探す欄）と、理解を深める（骨のことば・骨を見分ける）。授業が1つなら出さない。
 * 名前で探すと両方を絞る（見出しの下に当たる授業が無ければ見出しごと隠す）
 */
function boneList(list: Status[]): HTMLElement[] {
  if (list.length < 2) return [];
  const rows = list.map(({ entry, progress }) => ({ entry, row: lessonRow(entry, lessonState(progress)) }));
  const groups = regions.map((region) => {
    const mine = rows.filter((item) => item.entry.region === region.id);
    const title = h("h3", { class: "list-title" }, region.title);
    const ul = h("ul", { class: "home-card home-list ways" }, ...mine.map((item) => item.row));
    return { region, title, ul, mine };
  }).filter((group) => group.mine.length);
  const deepen = groups.filter((group) => group.region.section === "deepen");
  const bones = groups.filter((group) => group.region.section !== "deepen");
  const deepenTitle = h("h3", { class: "list-title ost-section" }, "理解を深める");
  const deepenNote = h("p", { class: "muted" }, "1つの骨の目印、名前の字の意味、まちがえやすい2つの見分け方。全身の骨をひととおりめぐったあとにどうぞ。");
  const empty = h("p", { class: "muted", hidden: true, role: "status" }, "見つかりませんでした。骨や目印の名前（ひらがな・英語でも）で探せます。");
  const input = h("input", {
    class: "search", type: "search", placeholder: "骨の名前で探す（読み・英語でも）", "aria-label": "骨学の学習のレッスンを探す", enterkeyhint: "search",
  }) as HTMLInputElement;
  input.addEventListener("input", () => {
    let shown = 0;
    for (const group of groups) {
      let any = false;
      for (const item of group.mine) {
        const hit = lessonMatches(item.entry, input.value);
        item.row.hidden = !hit;
        any ||= hit;
        if (hit) shown++;
      }
      group.title.hidden = !any;
      group.ul.hidden = !any;
    }
    const deepenShown = deepen.some((group) => !group.ul.hidden);
    deepenTitle.hidden = !deepenShown;
    deepenNote.hidden = !deepenShown || !!input.value.trim();
    empty.hidden = shown > 0;
  });
  return [
    h("h3", { class: "list-title" }, "レッスンを選ぶ"),
    input,
    empty,
    ...bones.flatMap((group) => [group.title, group.ul]),
    ...(deepen.length ? [deepenTitle, deepenNote, ...deepen.flatMap((group) => [group.title, group.ul])] : []),
  ];
}
