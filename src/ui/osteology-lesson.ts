import { canSpeak, speak, stopSpeaking } from "../audio";
import { systemById, termById, type Term } from "../content";
import { h, onKeys, until } from "../dom";
import { noteText } from "../en-notes";
import type { Vec3 } from "../landmarks";
import { choiceOrder, hintSteps, japaneseCheck, judgeTap, nameable, wrongText } from "../osteology/answer";
import { lessonDeckId, lessonTerms } from "../osteology/english";
import { boneOfTerm, catalog, checkBone, checksOf, loadLesson, nextEntry, stepBone, targetBone, wordName } from "../osteology/catalog";
import { commitAnswer, commitBankAnswer, dueInReview, loadOrCreate, loadProgress, saveProgress } from "../osteology/progress";
import { judgeBoneTap } from "../osteology/answer";
import { checkState, osteologyStage, switchTo, PAINT, rightParts, zoomNeeded, type OsteologyStage, type StageState } from "../osteology/scene";
import {
  allSamples, answerNote, answerQuestion, bankConfirmed, bankRecord, bankView, finishBank, hintsUsed, pickBankChecks, pickRangeChecks, rangeAnswered, rangeKey, startBank, startRange, missedChecks, nextCheck, nextStepId, practiceTitle, prevStepId, questionResults, RESULT_LABELS, recheckChecks,
  resultKind, startCheck, stepById, stepNumber, useHint, visit, wrapCounts, wrapSummary, type Attempt, type Progress,
} from "../osteology/session";
import type { Check, CompareSide, StepView, CompareStep, Lesson, ObserveStep, OrientStep, QuestionStep, RecallStep, Scope, Step, WordStep, WrapStep } from "../osteology/types";
import { charOf, wordByChar, type BoneWord } from "../osteology/words";
import { GUIDE_LABELS, guideOf } from "../osteology/guide";
import { SCOPES } from "../osteology/types";
import type { AppContext } from "./context";
import { listHref } from "./osteology-list";

/**
 * パネルを替える（src/ui/quiz.ts の showPanel と同じ形: 最後の主ボタンは下に留める帯へ）。
 * 出題の画面（quiz.ts）は語のカード・骨学試験の読み込みにつながるので、骨学の学習からは読まない（tests/osteology-independence.test.ts）
 */
function showPanel(ctx: AppContext, ...nodes: (Node | string)[]): void {
  while (nodes.at(-1) === "") nodes.pop();
  const last = nodes.at(-1);
  if (last instanceof HTMLElement && last.classList.contains("primary")) nodes[nodes.length - 1] = h("div", { class: "panel-foot" }, last);
  ctx.panel.replaceChildren(...nodes);
  ctx.panel.scrollTop = 0;
  window.scrollTo({ top: 0 });
}

/**
 * 骨学の学習の授業（#/osteology/lesson/<授業ID>）と、もう一度探す練習（#/osteology/practice/<授業ID>/<all|missed|recheck>）。
 * 節ごとにアドレスを変えない（ブラウザの「戻る」は入口へ）。節を開けたときと答えを決めたときに保存し、読み直すと同じ所から。
 * docs/骨学の学習.md
 */

const SCOPE_LABELS: Record<Scope, string> = { whole: "全身", around: "周囲の骨", single: "この骨だけ" };

type Nav = { to: "next" } | { to: "prev" } | { to: "step"; id: string };

/**
 * 3Dの名前の札（日本語と英語。骨学の学習は、骨の名前を日本語と英語で結んで覚える講座なので、英語をいつも添える）
 */
export const labelOf = (term: Term): { termId: string; text: string } => ({ termId: term.id, text: `${term.ja}  ${term.en}` });

/** 新しい骨に会うレッスン（はじめの一歩・骨に出会う）。まだ教えていない部位の言葉が入るくわしい説明を出さず、説明は「どこ」だけ */
const isFirstMeeting = (lesson: Lesson): boolean => !!lesson.starter || !!lesson.meet;

/** 全身をめぐるレッスンの、節・問題を出していないときの見せ方（全身で寄せる）。ほかのレッスンは「この骨だけ」 */
function restState(lesson: Lesson, step: Step, glow: string[] = []): StageState {
  return lesson.kind === "tour"
    ? { bone: stepBone(lesson, step), scope: step.scope, frame: step.frame, view: step.view, glow, side: step.side ?? null, focus: step.focus ?? null, zoom: step.zoom ?? null, label: null }
    : { bone: stepBone(lesson, step), scope: "single", view: step.view, glow, closeUp: step.closeUp ?? null, label: null };
}

/** 語源の一行（全身をめぐるレッスン。英語の名前の成り立ち） */
export const etymLine = (term: Term): HTMLElement | string => (term.etym ? h("p", { class: "ost-etym" }, h("span", { class: "ost-etym-key" }, "語源"), term.etym) : "");

/**
 * 骨の説明（content/osteology/bone-guide.json）。どこ・形と目印・はたらきの3行。only で1行だけ（まちがえたときの「形と目印」）。
 * 説明の無い語（部位など）では何も出さない
 */
export function guideBox(term: Term, only?: "look" | "where"): HTMLElement | string {
  const guide = guideOf(term.id);
  if (!guide) return "";
  const rows = GUIDE_LABELS.filter(([key]) => !only || key === only);
  return h("dl", { class: "ost-guide", "aria-label": `${term.ja}の説明` },
    ...rows.flatMap(([key, label]) => [h("dt", {}, label), h("dd", {}, guide[key])]));
}

/** そのレッスンで出た語の日英クイズへの入口（英語を問わないはじめの一歩・単語帳に語の無いレッスンでは出さない） */
function englishLink(lesson: Lesson): HTMLElement | string {
  const count = lesson.starter ? 0 : lessonTerms(lesson.id).length;
  return count ? h("a", { class: "ghost-button", href: `#/osteology/english/${lessonDeckId(lesson.id)}` }, `日英クイズで覚える（${count}語）`) : "";
}

/** 骨学の学習の画面に共通の道具（3D・保存・向きの言葉） */
class Runner {
  readonly stage: OsteologyStage;
  /** 今の節の表示（「視点を戻す」で戻る向き・範囲のもと） */
  private base: StageState | null = null;
  /** 保存に失敗したまま続けているか */
  private unsaved = false;

  constructor(readonly ctx: AppContext, readonly lesson: Lesson, public progress: Progress) {
    const bones = lesson.contextIds.filter((id) => !termById.get(id)?.of && id !== lesson.boneId);
    this.stage = osteologyStage(ctx, lesson.boneId, bones, lesson.look ?? null, lesson.together ?? []);
    ctx.signal.addEventListener("abort", () => {
      stopSpeaking();
      this.stage.clear();
    }, { once: true });
  }

  /** 3Dを見せる。読み込めない・骨が無いときは欄の上に知らせ、読み直しを出す（文は読めるように残す） */
  async show(state: StageState, viewLabel = true, moveCamera = true): Promise<boolean> {
    this.base = state;
    this.watchView(viewLabel ? state.view : null);
    try {
      const result = await this.stage.apply(state, moveCamera);
      if (result === "missing") this.trouble("この骨の3Dの形が見つかりませんでした。");
      return result === "ok";
    } catch (error) {
      if (this.ctx.signal.aborted) return false;
      console.warn("骨学の学習: 3Dを読み込めませんでした", error);
      this.trouble("3Dの模型を読み込めませんでした。回線を確かめて、模型を読み込み直してください。");
      return false;
    }
  }

  /**
   * 自分で回したときの一言（3Dの上）。今の向きは右上の向きの目印（「後ろから見ている」）が出すので、ふだんは何も重ねない
   * （小さい画面で、向きの言葉の札が光らせた骨にかぶるため）。「視点を戻す」で戻ったら消す
   */
  watchView(view: StepView | null): void {
    this.ctx.hint("");
    this.ctx.viewer.onViewMoved = view
      ? (manual) => this.ctx.hint(manual ? "自分で回しています（「視点を戻す」で元の向きへ）" : "")
      : null;
  }

  private trouble(text: string): void {
    this.ctx.panel.querySelector(".ost-trouble")?.remove();
    const box = h("div", { class: "ost-trouble", role: "alert" },
      h("p", {}, text),
      h("div", { class: "nav-row" },
        h("button", { class: "ghost-button", type: "button", onClick: () => { box.remove(); if (this.base) void this.show(this.base); } }, "模型を読み込み直す"),
        h("a", { class: "ghost-button", href: listHref() }, "一覧に戻る")),
    );
    this.ctx.panel.prepend(box);
  }

  /** 進み具合を保存する。失敗したら「再試行」「保存せずに続ける」（保存できていないのに保存したとは言わない） */
  async save(progress: Progress): Promise<void> {
    this.progress = progress;
    for (;;) {
      try {
        await saveProgress(progress);
        this.unsaved = false;
        this.ctx.panel.querySelector(".ost-unsaved")?.remove();
        return;
      } catch (error) {
        console.warn("骨学の学習: 保存できませんでした", error);
        if (this.unsaved) return;
        const retry = await this.askRetry();
        if (!retry) {
          this.unsaved = true;
          this.ctx.panel.prepend(h("p", { class: "ost-unsaved", role: "status" }, "この端末に保存できていません。続きは、この画面を閉じると失われます。"));
          return;
        }
      }
    }
  }

  askRetry(): Promise<boolean> {
    return until<boolean>(this.ctx.signal, (resolve) => {
      const box = h("div", { class: "ost-trouble", role: "alert" },
        h("p", {}, "保存できませんでした。"),
        h("div", { class: "nav-row" },
          h("button", { class: "ghost-button", type: "button", onClick: () => { box.remove(); resolve(false); } }, "保存せずに続ける"),
          h("button", { class: "primary", type: "button", onClick: () => { box.remove(); resolve(true); } }, "再試行")),
      );
      this.ctx.panel.prepend(box);
    });
  }

  /** 3Dの右下の「全身 ｜ 周囲の骨 ｜ この骨だけ」（見る節だけ。答える間は出さない） */
  scopeTools(state: StageState, onChange: (scope: Scope) => void): void {
    const chips = SCOPES.map((scope) => h("button", {
      class: scope === state.scope ? "chip on" : "chip", type: "button", "aria-pressed": String(scope === state.scope),
      onClick: () => onChange(scope),
    }, SCOPE_LABELS[scope]));
    this.ctx.tools.replaceChildren(h("div", { class: "ost-scopes", role: "group", "aria-label": "見る範囲" }, ...chips));
    // ボタンが3Dの下を覆う高さだけ、骨を上に映す（小さい画面で下角などがボタンの陰に入らないように）
    const stage = (document.getElementById("stage") ?? this.ctx.tools).getBoundingClientRect();
    const tools = this.ctx.tools.getBoundingClientRect();
    this.ctx.viewer.setFrameInset(tools.height > 0 && tools.top < stage.bottom ? stage.bottom - tools.top : 0);
  }

  clearTools(): void {
    this.ctx.tools.replaceChildren();
    this.ctx.viewer.setFrameInset(0);
  }
}

/**
 * 名前にふりがなを付ける。「外側顆（大腿骨）」のような区別の括弧は読みに入っていないので、ふりがなは括弧の前だけに付け、括弧は後ろに添える
 */
export function rubyName(term: Pick<Term, "ja" | "yomi">, className: string): HTMLElement {
  const [, base, qualifier] = /^(.*?)(（[^）]*）)?$/.exec(term.ja) ?? [term.ja, term.ja, ""];
  return h("span", { class: className }, h("ruby", {}, base, h("rt", {}, term.yomi)), qualifier ? h("span", { class: "ost-qualifier" }, qualifier) : "");
}

/**
 * 語の名前の行（ふりがな・英語・発音）。名前の終わりが形を表す字（窩・切痕など。content/osteology/words.json）なら、
 * 「「窩」とは」を押すとその場で字の意味を開く（授業の節を離れない）。carded はその節で字の札（charCard）を出している字で、
 * 同じ字なら「「窩」とは」は出さない（同じ説明が2つ並び、本文が画面の下へ押し出される）
 */
export function termHead(term: Term, carded?: string): HTMLElement {
  const word = charOf(term);
  const row = h("div", { class: "ost-term" },
    rubyName(term, "ost-term-ja"),
    h("span", { class: "ost-term-en", lang: "en" }, term.en),
    speakButton(term),
  );
  if (!word || word.char === carded) return row;
  const box = h("p", { class: "ost-char-note", hidden: true });
  box.append(...charText(word, term.id));
  const toggle = h("button", { class: "text-button ost-char-toggle", type: "button", "aria-expanded": "false" }, `「${word.char}」とは`);
  toggle.addEventListener("click", () => {
    box.hidden = !box.hidden;
    toggle.setAttribute("aria-expanded", String(!box.hidden));
  });
  return h("div", { class: "ost-term-wrap" }, row, toggle, box);
}

/** 英語の発音を聞くボタン（発音できない語では隠す） */
function speakButton(term: Term): HTMLElement {
  const button = h("button", { class: "speak", type: "button", "aria-label": "英語の発音を聞く", hidden: true, onClick: () => { stopSpeaking(); void speak(term); } }, "🔊");
  void canSpeak(term).then((ok) => { button.hidden = !ok; });
  return button;
}

/** 字の説明の文（意味・英語・実例。except の語は実例から除く） */
function charText(word: BoneWord, except = ""): (string | HTMLElement)[] {
  const examples = word.instances.filter((id) => id !== except).flatMap((id) => termById.get(id)?.ja ?? []).slice(0, 3);
  return [
    h("b", {}, h("ruby", {}, word.char, h("rt", {}, word.yomi))), `＝${word.meaning}。`,
    h("span", { lang: "en" }, `英語では ${word.en}。`),
    examples.length ? `例：${examples.join("・")}。` : "",
    word.note ?? "",
  ];
}

/** ことばのレッスンの字の札（大きな字・読み・意味・英語・注意） */
function charCard(word: BoneWord): HTMLElement {
  return h("div", { class: "ost-char" },
    h("span", { class: "ost-char-big", "aria-hidden": "true" }, h("ruby", {}, word.char, h("rt", {}, word.yomi))),
    h("div", { class: "ost-char-body" },
      h("p", { class: "ost-char-meaning" }, h("span", { class: "visually-hidden" }, `${word.char}（${word.yomi}）：`), word.meaning),
      h("p", { class: "ost-char-en", lang: "en" }, word.en),
      word.note ? h("p", { class: "muted" }, word.note) : ""));
}

/** 節の見出し（授業の名前と「3 / 8」。節の番号は問題の数で変えない） */
function stepHead(lesson: Lesson, step: Step, sub = ""): HTMLElement {
  return h("div", { class: "quiz-head" },
    h("span", { class: "facet" }, sub || lesson.title),
    h("span", { class: "count" }, `${stepNumber(lesson, step.id)} / ${lesson.steps.length}`));
}

/** 「前へ」「次へ」を待つ（← → キーでも）。節の中のほかのボタンは切りかえるだけで進まない。next が無ければ「前へ」だけ */
function waitNav(signal: AbortSignal, back: HTMLButtonElement | null, next: HTMLButtonElement | null, skip: { button: HTMLButtonElement; to: string } | null = null): Promise<Nav> {
  return until<Nav>(signal, (resolve) => {
    const stop = onKeys(signal, (key) => {
      if (key === "ArrowRight" && next) next.click();
      else if (key === "ArrowLeft" && back && !back.disabled) back.click();
      else return false;
      return true;
    });
    back?.addEventListener("click", () => { stop(); resolve({ to: "prev" }); }, { once: true });
    next?.addEventListener("click", () => { stop(); resolve({ to: "next" }); }, { once: true });
    skip?.button.addEventListener("click", () => { stop(); resolve({ to: "step", id: skip.to }); }, { once: true });
  });
}

function moreBox(texts: string[], term?: Term): HTMLElement | string {
  const notes = [...texts, ...(term ? [noteText(term.note)] : [])];
  if (!notes.length) return "";
  return h("details", { class: "ost-more" }, h("summary", {}, "くわしく"), ...notes.map((text) => h("p", {}, text)));
}

/** 自分のからだでさわること・覚え方（見る節の両方と、名前を分ける節・見くらべる節の「さわる」） */
function tipsBox(step: Pick<ObserveStep, "touch" | "memo">): HTMLElement | string {
  const rows = ([["さわる", step.touch], ["覚え方", step.memo]] as const).filter(([, text]) => !!text);
  return rows.length ? h("dl", { class: "ost-guide ost-tips" }, ...rows.flatMap(([key, text]) => [h("dt", {}, key), h("dd", {}, text!)])) : "";
}

/**
 * 押した部品の骨の語（部位は除く。関節のレッスンで一緒に見せる靱帯・半月も）。この問題・レッスンの語（own）を先に（「第7肋骨」より「肋骨」）、無ければ細かいもの
 */
function bonesAt(ctx: AppContext, element: string, own: Set<string>): string[] {
  const list = ctx.viewer.partTerms(element).filter((id) => { const other = termById.get(id); return (other?.system === "skeletal" || other?.system === "joints") && !other.of; });
  return [...list.filter((id) => own.has(id)), ...list.filter((id) => !own.has(id))];
}

/** 授業を最初から最後まで進める（節を移るたびに保存） */
export async function runLesson(ctx: AppContext, lesson: Lesson): Promise<void> {
  const runner = new Runner(ctx, lesson, await loadOrCreate(lesson));
  let stepId = runner.progress.currentStepId;
  for (;;) {
    const step = stepById(lesson, stepId) ?? lesson.steps[0];
    stopSpeaking();
    ctx.viewer.select(null);
    await runner.save(visit(lesson, runner.progress, step.id, new Date()));
    const nav = step.kind === "orient" ? await orientStep(runner, step)
      : step.kind === "question" ? await questionStep(runner, step)
      : step.kind === "word" ? await wordStep(runner, step)
      : step.kind === "compare" ? await compareStep(runner, step)
      : step.kind === "recall" ? await recallStep(runner, step)
        : step.kind === "wrap" ? await wrapStep(runner, step)
          : await observeStep(runner, step);
    const target = nav.to === "next" ? nextStepId(lesson, step.id) : nav.to === "prev" ? prevStepId(lesson, step.id) : nav.id;
    if (!target) return;
    stepId = target;
  }
}

type ZoomMode = "around" | "fade" | "single" | "base";

/**
 * 選んだ骨の見え方（C1。全身をめぐるレッスンの名前・3Dの骨を押したとき、まとめの名前を押したとき）。
 * base は節の見せ方（カメラの基準。何語続けて選んでも上書きしない）。初めは、今の映す範囲で小さすぎれば「周囲と見る」で骨へ寄り、
 * 十分大きければカメラを動かさずに光らせるだけ。ボタンで「周囲と見る」「周りを薄く」「この骨だけ（骨の集まりは「このグループだけ」）」「元の範囲に戻す」。
 * 元の範囲に戻しても、選んだ骨は光らせたまま（どこにあるかを追える）。返すのはボタンの行（呼ぶ側が置く）
 */
function zoomTo(runner: Runner, base: StageState, id: string, extra: Partial<StageState>): HTMLElement {
  const { ctx } = runner;
  const info = ctx.index.terms[id];
  const term = termById.get(id)!;
  const group = rightParts(ctx, id).length > 1;
  const [target] = ctx.viewer.view;
  const needed = !!info && zoomNeeded({ target, radius: ctx.viewer.viewRadius() }, info);
  const state = (mode: ZoomMode): StageState => {
    const common = { ...base, ...extra, glow: [id], label: labelOf(term) };
    if (mode === "single") return { ...common, scope: "single", bone: id, paint: null, focus: null, side: null, near: null, closeUp: null, overlay: null };
    if (mode === "base") return { ...common, near: null };
    // 周りを薄くするときは色分けもやめる（色を塗った骨は強調の扱いで薄くならず、篩骨の前の前頭骨が隠したままになる）
    if (mode === "fade") return { ...common, paint: null, near: { id, fade: true } };
    return { ...common, near: { id, fade: false } };
  };
  const labels: [ZoomMode, string][] = [["around", "周囲と見る"], ["fade", "周りを薄く"], ["single", group ? "このグループだけ" : "この骨だけ"], ["base", "元の範囲に戻す"]];
  const chips = labels.map(([mode, text]) => h("button", { class: "chip", type: "button", "aria-pressed": "false", onClick: () => set(mode) }, text));
  const set = (mode: ZoomMode, move = true) => {
    for (const [i, chip] of chips.entries()) chip.setAttribute("aria-pressed", String(labels[i][0] === mode));
    void runner.show(state(mode), true, move);
  };
  // 初めの見え方: 寄る必要があれば周囲と見る。無ければ今の範囲のまま光らせる（カメラを動かさない）
  if (needed && info) set("around");
  else {
    for (const chip of chips) chip.setAttribute("aria-pressed", "false");
    void runner.show(state("base"), true, false);
  }
  return h("div", { class: "ost-zoom", role: "group", "aria-label": `${term.ja}の見え方` }, ...chips);
}

/**
 * 見る節（導入・形・目印）。別の向き・範囲・重ねる骨は切りかえるだけで、次へ進む条件にはしない。
 * ことばのレッスンでは、別の向き（alt）で別の骨の実例へ切りかえ、名前の行もその語に替える
 */
async function observeStep(runner: Runner, step: ObserveStep): Promise<Nav> {
  const { ctx, lesson } = runner;
  const term = step.targetId ? termById.get(step.targetId) : undefined;
  let state: StageState = {
    bone: stepBone(lesson, step), scope: step.scope, frame: step.frame, view: step.view, glow: step.glow ?? [], side: step.side ?? null, closeUp: step.closeUp ?? null,
    label: term ? labelOf(term) : null, focus: step.focus ?? null, zoom: step.zoom ?? null, cut: step.cut ?? null,
    ...(step.look !== undefined ? { look: step.look } : {}), ...(step.together ? { together: step.together } : {}),
  };
  const altCue = h("p", { class: "ost-alt-cue", "aria-live": "polite" });
  // 名前の行（実例へ切りかえたら、その語の名前に替える）
  const head = h("div", { class: "ost-head" }, term ? termHead(term, step.char) : "");
  // 初めての骨学の全身の節・全身をめぐるレッスンでは、見る範囲（この骨だけ＝例の骨）を出さない
  const scopes = !(lesson.primer && step.scope === "whole") && lesson.kind !== "tour" && !lesson.together && !step.together;
  // 色分けと凡例（全身をめぐるレッスン）。名前か3Dの骨を押すと、その骨だけを強調の色にして名前の行と語源を出す
  const names = (step.names ?? []).flatMap((id) => termById.get(id) ?? []);
  // 骨を切って中を見せる節（長骨の中）は、色分けせず語のもとの色（緻密質の白・海綿質の赤み・骨髄腔の黄）のまま。凡例の点もその色に
  const cutLegend = !!step.cut;
  const paint = cutLegend ? [] : names.map((name, i): [string, string] => [name.id, PAINT[i % PAINT.length]]);
  if (paint.length) state.paint = paint;
  const dotColor = (name: Term, i: number) => (cutLegend ? name.color ?? systemById.get(name.system)?.color ?? "#e9dfc9" : PAINT[i % PAINT.length]);
  let picked: string | null = null;
  const etym = h("div", { class: "ost-name-etym", "aria-live": "polite" });
  // 凡例の順に1つずつ説明を読む（選んだ骨の次の名前へ。最後の骨では出さない）
  const nextName = (id: string): HTMLElement | string => {
    const at = names.findIndex((name) => name.id === id);
    const following = names[at + 1];
    return following ? h("button", { class: "ghost-button ost-guide-next", type: "button", onClick: () => pick(following.id) }, `次の骨：${following.ja} ›`) : "";
  };
  const rows = names.map((name, i) => h("button", {
    class: "ost-name", type: "button", "aria-pressed": "false",
    onClick: () => pick(picked === name.id ? null : name.id),
  },
  h("span", { class: "ost-name-dot", style: `--dot:${dotColor(name, i)}`, "aria-hidden": "true" }),
  rubyName(name, "ost-name-ja"),
  h("span", { class: "ost-name-en", lang: "en" }, name.en)));
  const namesBox = names.length ? h("div", { class: "ost-names", role: "group", "aria-label": "骨の名前（日本語と英語）。押すとその骨が光ります" }, ...rows) : null;
  // 選んだ骨の見え方のボタン（選んでいるときだけ）
  const zoomBox = h("div", { class: "ost-zoom-box" });
  const namesMore = h("p", { class: "ost-names-more", hidden: true });
  const pick = (id: string | null, redraw = true) => {
    picked = id;
    const name = id ? termById.get(id) : undefined;
    for (const [i, row] of rows.entries()) row.setAttribute("aria-pressed", String(names[i].id === id));
    head.replaceChildren(name ? termHead(name) : term ? termHead(term) : "");
    etym.replaceChildren(...(name ? isFirstMeeting(lesson) ? [guideBox(name, "where"), nextName(name.id)] : [guideBox(name), nextName(name.id), etymLine(name)] : []));
    if (name) revealBelow(etym);
    if (!redraw) {
      zoomBox.replaceChildren();
      return;
    }
    // 骨の中の語（切り口）は、切ったまま光らせるだけ（寄る・この骨だけの切りかえは骨の外の形のためのもの）
    if (name && cutLegend) {
      altCue.textContent = "";
      zoomBox.replaceChildren();
      void runner.show({ ...state, glow: [name.id], label: labelOf(name) }, true, false);
      return;
    }
    // 節の見せ方（state）は上書きしない。選んだ骨へ寄るのは zoomTo（何語続けて選んでも、戻す先は節の見せ方）
    if (name) {
      altCue.textContent = "";
      zoomBox.replaceChildren(zoomTo(runner, state, name.id, { paint }));
    } else {
      zoomBox.replaceChildren();
      show({ ...state, paint, glow: step.glow ?? [], label: term ? labelOf(term) : null }, altCue.textContent ?? "");
    }
  };
  if (names.length) {
    ctx.viewer.onPick = (element) => {
      if (!element) return;
      const hit = names.find((name) => ctx.index.terms[name.id]?.elements.includes(element));
      if (hit) pick(hit.id);
    };
  }
  const show = (next: StageState, cue = "") => {
    state = next;
    altCue.textContent = cue;
    if (scopes) runner.scopeTools(state, (scope) => show({ ...state, scope, overlay: scope === "single" ? state.overlay : null }));
    void runner.show(state);
  };
  show(state);
  const altButtons = (step.alt ?? []).map((alt) => h("button", {
    class: "ghost-button", type: "button",
    onClick: () => {
      const example = alt.termId ? termById.get(alt.termId) : undefined;
      // 切りかえるときは、凡例で選んだ骨を外してから（選んだ骨へ寄ったカメラ・薄くした骨を残さない）
      const reset = names.length > 0;
      if (reset) pick(null, false);
      if (example) head.replaceChildren(termHead(example, step.char));
      else if (alt.bone) head.replaceChildren();
      // 全身をめぐるレッスンで凡例に無い骨（胸郭・骨盤・肋骨弓など）を光らせたら、その骨の説明と語源も出す
      if (example && lesson.kind === "tour" && guideOf(example.id)) {
        etym.replaceChildren(guideBox(example), etymLine(example));
        revealBelow(etym);
      }
      const next = switchTo(state, alt);
      // 色分けの節で、光らせる語の無い切りかえ（向き）は節の光らせ方に戻す（胸郭をまとめて光らせたあとに向きを変えたら色分けだけに）
      if (lesson.kind === "tour" && names.length && !alt.glow && !alt.plain) next.glow = step.glow ?? [];
      // 光らせる語のある切りかえ・色を消す切りかえ（plain）は色分けをやめ、光らせる語の無い切りかえ（向き）は色分けのまま。
      // 色を消している間は凡例の色の点も隠す（色ではなく場所で思い出す）
      const painted = alt.plain || alt.glow?.length ? null : paint.length ? paint : next.paint;
      namesBox?.classList.toggle("is-plain", !!alt.plain);
      show({ ...next, paint: painted, label: example ? labelOf(example) : alt.bone || reset ? null : next.label }, alt.cue);
    },
  }, alt.label));
  let overlayOn = false;
  const overlayButton = step.overlay ? h("button", {
    class: "ghost-button", type: "button", "aria-pressed": "false",
    onClick: () => {
      overlayOn = !overlayOn;
      overlayButton!.setAttribute("aria-pressed", String(overlayOn));
      show({ ...state, scope: "single", overlay: overlayOn ? step.overlay!.termId : null }, overlayOn ? step.overlay!.cue : "");
    },
  }, step.overlay.label) : null;
  const word = step.char ? wordByChar(step.char) : undefined;
  const back = h("button", { class: "ghost-button", type: "button", disabled: !prevStepId(lesson, step.id) }, "前へ");
  const next = h("button", { class: "primary", type: "button" }, step.next ?? "次へ");
  // 先の節へとぶ（総まとめの「まず思い出す」）。「次へ」と並べて、どちらも選べる
  const skip = step.skipTo ? h("button", { class: "primary", type: "button" }, step.skipTo.label) : null;
  // 骨を重ねる節・骨の形の節は、本文が「下のボタンで」と言うので、札はボタンの下（スマホでボタンが画面の下へ押し出されないように）
  const tipsLast = !names.length && (!!step.overlay || (step.kind === "shape" && lesson.kind !== "tour"));
  showPanel(ctx,
    stepHead(lesson, step),
    h("h2", { class: "ost-title" }, step.title),
    word ? charCard(word) : "",
    head,
    // 目印の節で一緒に教える言葉（小結節に付く肩甲下筋など）は、本文のあとに並べる（名前の行が本文を画面の下へ押し出さないように）
    term ? "" : wordHeads(step.words),
    h("p", { class: "ost-cue" }, step.cue),
    // 色分けの凡例がある節は凡例を先に（札が凡例を画面の下へ押し出さないように）、骨に会う節は札を本文のすぐ下に
    names.length || tipsLast ? "" : tipsBox(step),
    term ? wordHeads(step.words) : "",
    altCue,
    namesMore,
    namesBox ?? "",
    names.length ? tipsBox(step) : "",
    names.length ? h("p", { class: "muted ost-names-note" }, isFirstMeeting(lesson) ? "名前か3Dの骨を押すと、光って場所が出ます。" : names.some((name) => guideOf(name.id))
      ? "名前か3Dの骨を押すと、光って説明（どこ・形・はたらき・発音・語源）が出ます。"
      : "名前か3Dの骨を押すと、光って英語の発音と語源が出ます。") : "",
    etym,
    zoomBox,
    altButtons.length || overlayButton ? h("div", { class: "ost-actions" }, ...altButtons, overlayButton ?? "") : "",
    tipsLast ? tipsBox(step) : "",
    moreBox(step.more ?? [], isFirstMeeting(lesson) ? undefined : term),
    step.links?.length ? h("div", { class: "ost-actions ost-links" }, ...step.links.map((link) => h("a", { class: "ghost-button", href: link.href }, link.label))) : "",
    step.links?.length ? h("p", { class: "muted" }, "開いた画面から戻ると、この節から続きます。") : "",
    skip ? h("div", { class: "ost-actions ost-skip" }, skip) : "",
    h("div", { class: "nav-row" }, back, next),
  );
  next.focus({ preventScroll: true });
  const stopCount = names.length ? countHidden(rows, namesMore, ctx.panel) : () => {};
  const nav = await waitNav(ctx.signal, back, next, skip && step.skipTo ? { button: skip, to: step.skipTo.to } : null);
  stopCount();
  ctx.viewer.onPick = null;
  runner.clearTools();
  return nav;
}

/**
 * 凡例の下に出した骨の説明を見える所まで送る。スマホでは3Dが上に留まり、下に「前へ・次へ」の帯があるので、
 * その間に説明の頭（約260px）が入るだけページを送る（3Dはなるべく残す。src/ui/model.ts の reveal と同じ考え）。
 * 欄だけが流れる画面（PC など）では欄を送る
 */
function revealBelow(box: HTMLElement, again = true): void {
  requestAnimationFrame(() => {
    const rect = box.getBoundingClientRect();
    if (!box.isConnected || !rect.height) return;
    const panel = box.closest<HTMLElement>(".panel");
    const footRect = panel?.querySelector(".nav-row:last-child")?.getBoundingClientRect();
    const foot = footRect?.top ?? innerHeight;
    // ［次の骨］は、説明が下の帯にかかる間、帯のすぐ上に留める（.ost-guide-next の sticky。375×548 では説明と一緒に収まらない）
    box.style.setProperty("--ost-foot", `${Math.round(footRect?.height ?? 0)}px`);
    const stage = document.getElementById("stage")?.getBoundingClientRect();
    // 3Dの下の境目の帯（つまみ）も3Dの側に数える（説明の頭が帯に隠れないように）
    const splitter = document.querySelector(".splitter")?.getBoundingClientRect();
    const stageBottom = stage && splitter && splitter.height > 0 && Math.abs(splitter.top - stage.bottom) < 4 ? splitter.bottom : stage?.bottom ?? 0;
    const top = stage && stage.bottom < innerHeight / 2 + 100 ? stageBottom : 0;
    const below = rect.top + Math.min(rect.height, 260) - Math.min(foot, innerHeight);
    const above = top + 8 - rect.top;
    const need = below > 0 ? Math.min(below, -above) : above > 0 ? -above : 0;
    if (!need) return;
    const scroller = panel && panel.scrollHeight > panel.clientHeight && getComputedStyle(panel).overflowY !== "visible" ? panel : window;
    const still = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
    scroller.scrollBy({ top: need, behavior: still ? "auto" : "smooth" });
    // 送ると凡例の上の「下にあと○語」が消えて中身が上へずれる（countHidden）。送り終えたころにもう一度だけ確かめる
    if (again) setTimeout(() => revealBelow(box, false), still ? 150 : 500);
  });
}

/**
 * 凡例の名前のうち、画面の下に隠れている数（C2）。「全6語・下にあと2語」を凡例の上に出す。下に留めた「前へ・次へ」の帯に隠れる行も数える。
 * 実際に見えている範囲で数える（IntersectionObserver。スクロール・文字の大きさの設定・画面の向きが変わっても数え直す）。返すのは止める関数
 */
function countHidden(rows: HTMLElement[], note: HTMLElement, panel: HTMLElement): () => void {
  if (typeof IntersectionObserver === "undefined") return () => {};
  const below = new Set<Element>();
  const render = () => {
    note.hidden = below.size === 0;
    note.textContent = `全${rows.length}語・下にあと${below.size}語（下へスクロール）`;
  };
  const foot = panel.querySelector(".nav-row:last-child, .panel-foot:last-child")?.getBoundingClientRect().height ?? 0;
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      // 半分以上見えている行は見えているとする（下の帯に少しかかった行まで「下にある」と数えない）
      const hidden = entry.intersectionRatio < 0.5 && !!entry.rootBounds && entry.boundingClientRect.bottom > entry.rootBounds.bottom;
      if (hidden) below.add(entry.target);
      else below.delete(entry.target);
    }
    render();
  }, { rootMargin: `0px 0px -${Math.round(foot)}px 0px`, threshold: [0, 0.5, 1] });
  for (const row of rows) observer.observe(row);
  return () => observer.disconnect();
}

/**
 * 名前を字に分けて読む節（骨のことば）。字を押すとその字が指す所が光り、意味を出す（初めは1つめの字）。
 * 入れかえられる字（上↔下・前↔後）は、下の小さなボタンで替えると、できた名前の語が光り、名前の行も替わる。
 * 主ボタンは、まだ見ていない字があれば「次の字」（押すと次の字へ）、最後の字で「次へ」
 */
async function wordStep(runner: Runner, step: WordStep): Promise<Nav> {
  const { ctx, lesson } = runner;
  const picks = step.parts.map(() => 0);
  let at = 0;
  const head = h("div", { class: "ost-head" });
  const meaning = h("p", { class: "ost-word-meaning", "aria-live": "polite" });
  const enLine = h("p", { class: "ost-word-en", lang: "en" });
  const charButtons = step.parts.map((_, i) => h("button", {
    class: "ost-word-char", type: "button", "aria-pressed": "false",
    onClick: () => { at = i; render(); },
  }));
  const swaps = step.parts.map((part, i) => (part.choices.length > 1
    ? h("div", { class: "ost-word-swap", role: "group", "aria-label": `${part.choices.map((c) => c.text).join("・")}を入れかえる` },
      ...part.choices.map((choice, k) => h("button", {
        class: "chip", type: "button", "aria-pressed": "false",
        onClick: () => { picks[i] = k; at = i; render(); },
      }, choice.text)))
    : h("div", { class: "ost-word-swap" })));
  const next = h("button", { class: "primary", type: "button" });
  const back = h("button", { class: "ghost-button", type: "button", disabled: !prevStepId(lesson, step.id) }, "前へ");
  let lastName = "";
  const render = () => {
    const name = wordName(step, picks);
    const form = step.forms[name];
    const term = termById.get(form.termId)!;
    const choice = step.parts[at].choices[picks[at]];
    for (const [i, button] of charButtons.entries()) {
      button.textContent = step.parts[i].choices[picks[i]].text;
      button.setAttribute("aria-pressed", String(i === at));
      for (const [k, chip] of [...swaps[i].children].entries()) {
        chip.classList.toggle("on", k === picks[i]);
        chip.setAttribute("aria-pressed", String(k === picks[i]));
      }
    }
    if (name !== lastName) head.replaceChildren(termHead(term));
    lastName = name;
    meaning.replaceChildren(h("b", {}, choice.text), `＝${choice.meaning}`);
    // 英語の語順と字を結ぶ（選んだ字の英語を強める）
    {
      enLine.replaceChildren(...term.en.split(" ").flatMap((token, i) => {
        const at = choice.en ? token.indexOf(choice.en) : -1;
        const parts: (string | HTMLElement)[] = at < 0 ? [token]
          : [token.slice(0, at), h("span", { class: "ost-word-en-on" }, choice.en!), token.slice(at + choice.en!.length)];
        return [i ? " " : "", ...parts];
      }));
    }
    const glow = choice.glow ?? [term.id];
    const label = glow.length === 1 ? termById.get(glow[0]) : undefined;
    void runner.show({ bone: stepBone(lesson, step), scope: step.scope, frame: step.frame, view: form.view ?? step.view, glow, closeUp: step.closeUp ?? null, label: label ? labelOf(label) : null }, true);
    next.textContent = at < step.parts.length - 1 ? "次の字" : step.next ?? "次へ";
  };
  showPanel(ctx,
    stepHead(lesson, step),
    h("h2", { class: "ost-title" }, step.title),
    h("div", { class: "ost-word", role: "group", "aria-label": "字を押すと、その字が指す所が光ります" },
      ...step.parts.map((_, i) => h("div", { class: "ost-word-col" }, charButtons[i], swaps[i]))),
    meaning,
    enLine,
    head,
    h("p", { class: "ost-cue" }, step.cue),
    tipsBox(step),
    moreBox(step.more ?? []),
    h("div", { class: "nav-row" }, back, next),
  );
  render();
  next.focus({ preventScroll: true });
  return until<Nav>(ctx.signal, (resolve) => {
    const stop = onKeys(ctx.signal, (key) => {
      if (key === "ArrowRight") next.click();
      else if (key === "ArrowLeft" && !back.disabled) back.click();
      else return false;
      return true;
    });
    next.addEventListener("click", () => {
      if (at < step.parts.length - 1) {
        at++;
        render();
        return;
      }
      stop();
      resolve({ to: "next" });
    });
    back.addEventListener("click", () => { stop(); resolve({ to: "prev" }); }, { once: true });
  });
}

/** 見くらべる側の3D（この骨だけなら、その語の骨を見せる。周囲の骨・全身なら節の骨のまま光らせる所だけ替える） */
function sideState(lesson: Lesson, step: CompareStep, side: CompareSide): StageState {
  const term = termById.get(side.termId);
  return {
    bone: step.scope === "single" ? side.bone ?? boneOfTerm(side.termId) : stepBone(lesson, step),
    scope: step.scope, frame: step.frame, view: side.view ?? step.view, glow: side.glow ?? [side.termId], side: step.side ?? null,
    closeUp: side.closeUp ?? step.closeUp ?? null, label: term ? labelOf(term) : null, focus: step.focus ?? null,
  };
}

/**
 * 見くらべる節（骨を見分ける）。A・B を押して切りかえる（同じ向き・同じ範囲のまま、光らせる所を替える）。
 * この骨だけの範囲で骨が違うときは、どちらも画面に合わせて映すので「表示倍率を調整しています」と言う。
 * 共通点1つと見分ける手がかり1〜2つは、いつも見える所に出す
 */
async function compareStep(runner: Runner, step: CompareStep): Promise<Nav> {
  const { ctx, lesson } = runner;
  let current = 0;
  const head = h("div", { class: "ost-head" });
  const cue = h("p", { class: "ost-alt-cue", "aria-live": "polite" });
  const scaled = step.scope === "single" && sideState(lesson, step, step.pair[0]).bone !== sideState(lesson, step, step.pair[1]).bone;
  const tabs = step.pair.map((side, i) => h("button", {
    class: "chip", type: "button", "aria-pressed": "false",
    onClick: () => { current = i; render(); },
  }, `${"AB"[i]}　${termById.get(side.termId)?.ja ?? side.termId}`));
  const render = () => {
    const side = step.pair[current];
    for (const [i, tab] of tabs.entries()) {
      tab.classList.toggle("on", i === current);
      tab.setAttribute("aria-pressed", String(i === current));
    }
    const term = termById.get(side.termId);
    head.replaceChildren(term ? termHead(term) : "");
    cue.textContent = side.cue;
    void runner.show(sideState(lesson, step, side));
  };
  const back = h("button", { class: "ghost-button", type: "button", disabled: !prevStepId(lesson, step.id) }, "前へ");
  const next = h("button", { class: "primary", type: "button" }, step.next ?? "次へ");
  showPanel(ctx,
    stepHead(lesson, step),
    h("h2", { class: "ost-title" }, step.title),
    h("p", { class: "ost-cue" }, step.cue),
    h("div", { class: "ost-ab", role: "group", "aria-label": "見くらべる2つを切りかえる" }, ...tabs),
    head,
    cue,
    scaled ? h("p", { class: "muted ost-scale" }, "2つの骨は、どちらも画面に合わせた大きさで映しています（表示倍率を調整）。") : "",
    h("div", { class: "ost-compare" },
      h("p", {}, h("b", {}, "共通点　"), step.common),
      h("p", {}, h("b", {}, "見分ける手がかり")),
      h("ul", { class: "ost-summary" }, ...step.clues.map((clue) => h("li", {}, clue)))),
    tipsBox(step),
    moreBox(step.more ?? []),
    h("div", { class: "nav-row" }, back, next),
  );
  render();
  next.focus({ preventScroll: true });
  return waitNav(ctx.signal, back, next);
}

/** 向きを確かめる節。問う間は向きの目印と向きの言葉を隠し、答えたら理由と両面を見せる（講座の中だけに残す） */
async function orientStep(runner: Runner, step: OrientStep): Promise<Nav> {
  const { ctx, lesson } = runner;
  const answered = runner.progress.orient;
  if (!answered) {
    void runner.show({ bone: stepBone(lesson, step), scope: "single", view: step.askView, glow: [], closeUp: step.closeUp ?? null, hideCompass: true }, false);
    const picked = await until<string>(ctx.signal, (resolve) => {
      showPanel(ctx,
        stepHead(lesson, step),
        h("h2", { class: "ost-title" }, step.title),
        h("p", { class: "ost-cue" }, step.cue),
        h("p", { class: "prompt" }, step.question),
        h("div", { class: "choices ost-two" }, ...step.options.map((option) => h("button", { class: "choice direction", type: "button", onClick: () => resolve(option.id) }, option.label))),
      );
    });
    await runner.save({ ...runner.progress, orient: { correct: picked === step.answer, at: new Date().toISOString() }, updatedAt: new Date().toISOString() });
  }
  const correct = runner.progress.orient!.correct;
  const answer = step.options.find((option) => option.id === step.answer)!;
  let view: StepView = answer.view;
  const show = () => void runner.show({ bone: stepBone(lesson, step), scope: "single", view, glow: step.glow ?? [], closeUp: step.closeUp ?? null, label: null });
  show();
  const compare = step.options.map((option) => h("button", { class: "ghost-button", type: "button", onClick: () => { view = option.view; show(); } }, `${option.label.replace(/（.*）/, "")}から見る`));
  const back = h("button", { class: "ghost-button", type: "button" }, "前へ");
  const next = h("button", { class: "primary", type: "button" }, "次へ");
  showPanel(ctx,
    stepHead(lesson, step),
    h("h2", { class: "ost-title" }, step.title),
    correct ? h("div", { class: "result ok", role: "status" }, "正解") : h("div", { class: "result ng", role: "status" }, `答えは「${answer.label}」`),
    h("p", { class: "prompt" }, step.question),
    h("p", { class: "ost-cue" }, step.why),
    h("p", { class: "muted" }, (correct ? step.after?.correct : step.after?.wrong) ?? "両方の向きを見くらべてみましょう。"),
    h("div", { class: "ost-actions" }, ...compare),
    h("div", { class: "nav-row" }, back, next),
  );
  next.focus({ preventScroll: true });
  return waitNav(ctx.signal, back, next);
}

/** 節で教える言葉の行（初めての骨学の「右」「左」など。語が無ければ出さない） */
function wordHeads(ids: string[] | undefined): HTMLElement | string {
  const terms = (ids ?? []).flatMap((id) => termById.get(id) ?? []);
  return terms.length ? h("div", { class: "ost-words" }, ...terms.map((term) => termHead(term))) : "";
}

/**
 * 問いの節（初めての骨学）。問う間は向きの目印を隠し、名前の札も出さない。答えは初めの1回だけ講座の中に残す（通常の復習には入れない）。
 * タップの問いは、1回目のタップで選び（青い点）、もう一度か「これで答える」で決める。本人の右を問う（tap.side）なら、反対側の同じ骨はまちがい、
 * ほかの骨・背景は答えにしない。side が無ければ、ほかの骨はまちがい（押した骨の名前を言う）で、そのあと「もう一度さがす」で指し直せる。
 * 答えたあと・戻ってきたときは、結果と根拠と見くらべる向きを出す
 */
async function questionStep(runner: Runner, step: QuestionStep): Promise<Nav> {
  const { ctx, lesson } = runner;
  const tapTerm = step.tap ? termById.get(step.tap.termId) : undefined;
  const ask: StageState = { bone: stepBone(lesson, step), scope: step.scope, frame: step.frame, view: step.view, glow: step.glow ?? [], side: step.side ?? null, closeUp: step.closeUp ?? null, focus: step.focus ?? null, zoom: step.zoom ?? null, label: null, hideCompass: true, cut: step.cut ?? null, ...(step.look !== undefined ? { look: step.look } : {}), ...(step.together ? { together: step.together } : {}) };
  let tapped: { element: string; point: Vec3 } | null = null;
  // どちら側でもよいタップの問い（side が無い）。again は「もう一度さがす」の答え（初めの答えは書きかえず、ここで見せるだけ）
  const anySide = !!step.tap && !step.tap.side;
  const targetElements = step.tap ? ctx.index.terms[step.tap.termId]?.elements ?? [] : [];
  let again: "correct" | "wrong" | "sample" | null = null;
  let asking = !runner.progress.answers[step.id];
  for (;;) {
    if (asking) {
      void runner.show(ask, false);
      const local = new AbortController();
      ctx.signal.addEventListener("abort", () => local.abort(), { once: true, signal: local.signal });
      const decided = await until<{ outcome: "correct" | "wrong" | "sample"; tap: { element: string; point: Vec3 } | null } | "prev">(ctx.signal, (settle) => {
        const resolve = (value: { outcome: "correct" | "wrong" | "sample"; tap: { element: string; point: Vec3 } | null } | "prev") => {
          local.abort();
          ctx.viewer.onPick = null;
          ctx.viewer.select(null);
          settle(value);
        };
        const back = h("button", { class: "ghost-button", type: "button", onClick: () => resolve("prev") }, "前へ");
        const sample = h("button", { class: "text-button", type: "button", onClick: () => resolve({ outcome: "sample", tap: null }) }, "答えを見る");
        const head = [stepHead(lesson, step), h("h2", { class: "ost-title" }, step.title), h("p", { class: "ost-cue" }, step.cue), h("p", { class: "prompt" }, step.question)];
        if (step.options) {
          showPanel(ctx, ...head,
            h("div", { class: step.options.length === 2 ? "choices ost-two" : "choices" }, ...step.options.map((option) => h("button", {
              class: /^[^（]{8,}$/.test(option.label) ? "choice direction tight" : "choice direction", type: "button", onClick: () => resolve({ outcome: option.id === step.answer ? "correct" : "wrong", tap: null }),
            }, option.label))),
            sample,
            h("div", { class: "nav-row ost-ask-nav" }, back));
          return;
        }
        const pickable = (element: string) => (anySide ? bonesAt(ctx, element, new Set()).length > 0 : targetElements.includes(element));
        // 名前が答えになる問い（「短骨を1つ」）は、案内に骨の名前を出さない
        const name = step.tap!.hideName ? "骨" : tapTerm?.ja ?? "骨";
        const where = anySide ? (lesson.together ? "模型" : "骨") : name;
        const status = h("p", { class: "tap-status", "aria-live": "polite" }, `${where}の上をタップしてください（回す・拡大もできます）`);
        const confirm = h("button", { class: "primary", type: "button", disabled: true }, "これで答える");
        let selected: { element: string; point: Vec3 } | null = null;
        let armed = false;
        document.addEventListener("pointerdown", (event) => {
          if ((event.target as Element | null)?.closest?.("#stage canvas")) armed = true;
        }, { capture: true, signal: local.signal });
        const finish = (tap: { element: string; point: Vec3 }) => resolve({ outcome: (anySide ? targetElements.includes(tap.element) : ctx.viewer.sideOf(tap.element) === -1) ? "correct" : "wrong", tap });
        confirm.addEventListener("click", () => selected && finish(selected));
        onKeys(local.signal, (key) => {
          if (key !== "Enter" || !selected) return false;
          finish(selected);
          return true;
        });
        ctx.viewer.onPick = (element, point) => {
          if (!armed) return;
          if (!element || !point || !pickable(element)) {
            status.textContent = `${where}の上をタップしてください`;
            return;
          }
          if (selected && selected.element === element && Math.hypot(...point.map((v, k) => v - selected!.point[k])) <= 0.012) {
            finish(selected);
            return;
          }
          selected = { element, point };
          ctx.viewer.select(selected);
          confirm.disabled = false;
          status.textContent = "青い点でよければ、もう一度タップするか「これで答える」。ちがえば別の所をタップ";
        };
        ctx.hint(`${name}の上をタップして答える`);
        showPanel(ctx, ...head, status, sample, h("div", { class: "nav-row" }, back, confirm));
      });
      ctx.hint("");
      if (decided === "prev") return { to: "prev" };
      if (runner.progress.answers[step.id]) again = decided.outcome;
      else await runner.save(answerQuestion(runner.progress, step.id, decided.outcome, new Date()));
      tapped = decided.outcome === "wrong" ? decided.tap : null;
    }
    const outcome = again ?? runner.progress.answers[step.id]?.outcome ?? "sample";
    // まちがえて押した骨の名前（どちら側でもよい問い）
    const pickedId = anySide && tapped ? bonesAt(ctx, tapped.element, new Set([...lesson.targetIds, ...lesson.contextIds]))[0] : undefined;
    const pickedTerm = pickedId ? termById.get(pickedId) : undefined;
    // 答えのあと: タップの問いは本人の右の骨を光らせて札を付け、まちがえてタップした所に青い点。選ぶ問いは問うときの光のまま
    let state: StageState = step.tap
      ? { ...ask, glow: [step.tap.termId], side: anySide ? ask.side : "right", hideCompass: false, label: tapTerm ? (anySide ? labelOf(tapTerm) : { termId: tapTerm.id, text: `本人の右の${tapTerm.ja}` }) : null }
      : { ...ask, hideCompass: false };
    const altCue = h("p", { class: "ost-alt-cue", "aria-live": "polite" });
    const show = (next: StageState, cue = "") => {
      state = next;
      altCue.textContent = cue;
      void runner.show(state).then((ok) => { if (ok && tapped && next === first) ctx.viewer.select(tapped); });
    };
    const first = state;
    show(state);
    const answerLabel = step.options?.find((option) => option.id === step.answer)?.label;
    const banner = outcome === "correct" ? h("div", { class: "result ok", role: "status" }, "正解")
      : outcome === "wrong" ? h("div", { class: "result ng", role: "status" }, answerLabel ? `答えは「${answerLabel}」` : "ちがいます")
        : h("div", { class: "result close", role: "status" }, answerLabel ? `答えは「${answerLabel}」` : "答え");
    const back = h("button", { class: "ghost-button", type: "button" }, "前へ");
    const next = h("button", { class: "primary", type: "button" }, "次へ");
    const retry = anySide && outcome !== "correct" ? h("button", { class: "ghost-button", type: "button" }, "もう一度さがす") : null;
    showPanel(ctx,
      stepHead(lesson, step),
      h("h2", { class: "ost-title" }, step.title),
      banner,
      h("p", { class: "prompt" }, step.question),
      outcome === "wrong" ? h("p", { class: "ost-cue" }, pickedTerm ? `そこは「${pickedTerm.ja}」です。` : "", step.wrong) : "",
      h("p", { class: "ost-cue" }, step.why),
      altCue,
      step.compare?.length ? h("div", { class: "ost-actions" }, ...step.compare.map((alt) => h("button", { class: "ghost-button", type: "button", onClick: () => show(switchTo(state, alt), alt.cue) }, alt.label))) : "",
      retry ? h("div", { class: "ost-actions" }, retry) : "",
      h("div", { class: "nav-row" }, back, next),
    );
    next.focus({ preventScroll: true });
    const nav = await waitNav(ctx.signal, back, next, retry ? { button: retry, to: step.id } : null);
    // もう一度さがす: 同じ問いを、色と札を消して出し直す
    if (nav.to !== "step" || nav.id !== step.id) return nav;
    ctx.viewer.select(null);
    asking = true;
  }
}

/** 思い出す節: 3つの確認を順に。答えた問題は結果を見せるだけで、もう一度記録しない */
async function recallStep(runner: Runner, step: RecallStep): Promise<Nav> {
  const { ctx, lesson } = runner;
  const checks = checksOf(lesson);
  const count = (check: Check) => `${lesson.kind === "tour" ? "確かめよう" : "探してみよう"} ${checks.indexOf(check) + 1} / ${checks.length}`;
  // 答えを決めたあと、説明を見る前に離れた問題は、説明から（記録はし直さない）
  const open = runner.progress.currentCheckId ? checks.find((check) => check.id === runner.progress.currentCheckId) : undefined;
  const head = (check: Check) => (sub?: string) => stepHead(lesson, step, sub ? `${count(check)}・${sub}` : count(check));
  if (open && runner.progress.firstResults[open.id]) {
    const first = runner.progress.firstResults[open.id];
    await answerFlow(runner, open, { attempt: first, first: true, registered: first.registered, inReview: false, saved: true }, head(open), "recall");
    await runner.save({ ...runner.progress, currentCheckId: null });
  } else if (checks.every((check) => runner.progress.firstResults[check.id])) {
    // みな答えたあとに戻ってきたとき（まとめの「前へ」など）: 結果を見せるだけ
    return recallDone(runner, step, checks);
  }
  if (!checks.some((check) => runner.progress.firstResults[check.id]) && !runner.progress.currentCheckId) {
    void runner.show(restState(lesson, step));
    const back = h("button", { class: "ghost-button", type: "button" }, "前へ");
    const start = h("button", { class: "primary", type: "button" }, "はじめる");
    showPanel(ctx,
      stepHead(lesson, step),
      h("h2", { class: "ost-title" }, step.title),
      h("p", { class: "ost-cue" }, step.cue),
      ...(step.more ?? []).map((text) => h("p", { class: "muted" }, text)),
      h("div", { class: "nav-row" }, back, start),
    );
    start.focus({ preventScroll: true });
    const nav = await waitNav(ctx.signal, back, start);
    if (nav.to === "prev") return nav;
  }
  for (let check = nextCheck(lesson, runner.progress); check; check = nextCheck(lesson, runner.progress)) {
    await runner.save(startCheck(runner.progress, check.id, new Date()));
    const result = await askCheck(runner, check, check.view, head(check)(), "recall");
    if (!result) continue;
    await answerFlow(runner, check, result, head(check), "recall");
    await runner.save({ ...runner.progress, currentCheckId: null });
  }
  return { to: "next" };
}

/** 思い出す節の結果（答えた問題は記録し直さない。もう一度は練習で） */
async function recallDone(runner: Runner, step: RecallStep, checks: Check[]): Promise<Nav> {
  const { ctx, lesson } = runner;
  void runner.show(restState(lesson, step));
  const back = h("button", { class: "ghost-button", type: "button" }, "前へ");
  const next = h("button", { class: "primary", type: "button" }, "次へ");
  showPanel(ctx,
    stepHead(lesson, step),
    h("h2", { class: "ost-title" }, step.title),
    h("p", {}, `${checks.length}つとも答えました。初めの答えはこのまま残ります。`),
    h("ul", { class: "ost-summary" }, ...checks.map((check) => h("li", {}, `${termById.get(check.targetId)!.ja}：${RESULT_LABELS[resultKind(runner.progress.firstResults[check.id])]}`))),
    h("div", { class: "ost-actions" }, h("a", { class: "ghost-button", href: `#/osteology/practice/${lesson.id}/all` }, `${practiceTitle(lesson, "all")}（練習）`)),
    h("div", { class: "nav-row" }, back, next),
  );
  next.focus({ preventScroll: true });
  return waitNav(ctx.signal, back, next);
}

/** 答えを決めて保存した結果（saved が false なら保存できずに続けた。assist の問題は保存しない） */
interface Answered {
  attempt: Attempt;
  first: boolean;
  registered: boolean;
  inReview: boolean;
  saved: boolean;
  tap: { element: string; point: Vec3 } | null;
}

/**
 * 問題の出し方。recall＝思い出す節、practice＝練習・指し直し（講座の中だけ）、assist＝日本語で確かめる補助の問題（どこにも残さない）、
 * bank＝追加練習（問題集の記録だけ。初回の答え・目印の記録・通常の復習に触れない）
 */
type AskMode = "recall" | "practice" | "assist" | "bank";

/**
 * 1問出して答えを決め、保存する（first の答えなら通常の復習へも。src/osteology/progress.ts の commitAnswer）。
 * ヒントを見たら補助あり（読み直しても戻さない）、「見本を見る」は答えを見たもの。
 * retry は答え合わせの直後の指し直し（答えに retry の印を付ける）、skippable なら「やめて説明に戻る」で null を返す
 */
async function askCheck(
  runner: Runner, check: Check, view: StepView, header: HTMLElement, mode: AskMode,
  { retry = false, skippable = false }: { retry?: boolean; skippable?: boolean } = {},
): Promise<Answered | null> {
  const { ctx, lesson } = runner;
  const started = performance.now();
  const term = termById.get(check.targetId)!;
  let shownView = view;
  const steps = hintSteps(check, view);
  let hints = hintsUsed(runner.progress, check.id);
  const hintBox = h("p", { class: "ost-hint", "aria-live": "polite" });
  const showHints = () => {
    const texts = steps.slice(0, hints).map((kind) => (kind === "shape" ? check.hint : "レッスンで見た向きにしました。"));
    hintBox.textContent = texts.join(" ");
  };
  showHints();
  const boneId = checkBone(check);
  // 骨1本・骨の集まりをタップする問題（全身をめぐるレッスン）。どの骨をタップしてもよく、押した骨の名前を言う
  const wholeBone = check.kind === "point" && !term.of;
  const boneName = wholeBone ? "骨" : termById.get(boneId)?.ja ?? "骨";
  const english = check.lang === "en";
  const baseState = (): StageState => checkState(check, shownView, check.kind === "locate" ? [check.targetId] : []);
  if (hints >= 2 && steps[1] === "view") shownView = check.view;
  void runner.show(baseState(), false);
  ctx.hint(check.kind === "point" ? `${boneName}の上をタップして答える` : check.specimen ? "この骨はどれ？（回して見られます）" : check.kind === "locate" ? "オレンジ色の所の名前は？" : "");
  const hintButton = h("button", { class: "ghost-button", type: "button", disabled: hints >= steps.length }, "ヒント");
  hintButton.addEventListener("click", async () => {
    if (hints >= steps.length) return;
    hints++;
    hintButton.disabled = hints >= steps.length;
    showHints();
    if (steps[hints - 1] === "view") {
      shownView = check.view;
      void runner.show(baseState(), false);
    }
    // 補助の問題のヒントは残さない（元の問題の答えを補助ありにしない）
    if (mode !== "assist") await runner.save(useHint(runner.progress, check.id, new Date()));
  });
  const sample = h("button", { class: "text-button", type: "button" }, "見本を見る（答えを見る）");
  const skip = skippable ? h("button", { class: "text-button", type: "button" }, "やめて説明に戻る") : "";

  // この問題の間だけの受け口（タップ・キー）。答えが決まったら外す
  const local = new AbortController();
  ctx.signal.addEventListener("abort", () => local.abort(), { once: true, signal: local.signal });
  const decided = await until<{ outcome: Attempt["outcome"] | "skip"; picked: string | null; tap: { element: string; point: Vec3 } | null }>(ctx.signal, (settle) => {
    const resolve = (value: { outcome: Attempt["outcome"] | "skip"; picked: string | null; tap: { element: string; point: Vec3 } | null }) => {
      local.abort();
      ctx.viewer.onPick = null;
      ctx.viewer.select(null);
      settle(value);
    };
    sample.addEventListener("click", () => resolve({ outcome: "sample", picked: null, tap: null }), { once: true });
    if (skip) skip.addEventListener("click", () => resolve({ outcome: "skip", picked: null, tap: null }), { once: true });
    if (check.kind !== "point") {
      // 選ぶ名前の言葉（英語の名前で選ぶ・日→英は英語、英→日・ふだんは日本語）
      const inEnglish = check.kind === "ja2en" || (check.kind === "locate" && english);
      const choices = choiceOrder(check).map((id) => {
        const name = termById.get(id)!;
        return h("button", {
          class: "choice", type: "button", lang: inEnglish ? "en" : undefined,
          onClick: () => resolve({ outcome: id === check.targetId ? "correct" : "wrong", picked: id === check.targetId ? null : id, tap: null }),
        }, inEnglish ? name.en : name.ja);
      });
      // 日→英・英→日は、名前を大きく出して、もう一方の言葉を選ぶ（3Dは光らせない）
      const shown = check.kind === "ja2en" ? [rubyName(term, "prompt-ja")]
        : check.kind === "en2ja" ? [h("p", { class: "prompt-en", lang: "en" }, term.en), speakButton(term)] : [];
      const prompt = check.prompt ?? (check.kind === "ja2en" ? "英語では？" : check.kind === "en2ja" ? "日本語では？" : check.specimen ? "この骨はどれ？" : english ? "光ったところの名前は？（英語で）" : "光ったところの名前は？");
      showPanel(ctx, header, ...shown, h("p", { class: "prompt" }, prompt), h("div", { class: "choices" }, ...choices), hintBox, h("div", { class: "ost-actions" }, hintButton), sample, skip);
      return;
    }
    // 名前→位置: 1回目のタップは選ぶだけ（青い点）。同じ所をもう一度タップするか「これで答える」で決める。
    // 回そうとして触れただけ・背景・問題を出す前に触れていた指は答えにしない
    const status = h("p", { class: "tap-status", "aria-live": "polite" }, "骨の上をタップしてください（回す・拡大もできます）");
    const confirm = h("button", { class: "primary", type: "button", disabled: true }, "これで答える");
    const bone = ctx.index.terms[boneId]?.elements ?? [];
    // 骨1本の問題は、骨格のどの部品でも選べる
    const own = new Set([...Object.keys(check.confusions ?? {}), ...lesson.targetIds, ...lesson.contextIds]);
    const bonesOf = (element: string) => bonesAt(ctx, element, own);
    const pickable = (element: string) => (wholeBone ? !!ctx.viewer.partTerms(element).some((id) => termById.get(id)?.system === "skeletal") : bone.includes(element));
    let selected: { element: string; point: Vec3; normal: Vec3 | null } | null = null;
    let armed = false;
    document.addEventListener("pointerdown", (event) => {
      if ((event.target as Element | null)?.closest?.("#stage canvas")) armed = true;
    }, { capture: true, signal: local.signal });
    const finish = (tap: { element: string; point: Vec3; normal: Vec3 | null }) => {
      const judged = wholeBone
        ? judgeBoneTap(tap.element, bone, bonesOf(tap.element))
        : judgeTap(tap, check.targetId, bone, nameable(check, lesson.targetIds), check.facing);
      if (judged.kind === "none") return;
      resolve({ outcome: judged.kind, picked: judged.kind === "wrong" ? judged.picked : null, tap: { element: tap.element, point: tap.point } });
    };
    confirm.addEventListener("click", () => selected && finish(selected));
    onKeys(local.signal, (key) => {
      if (key !== "Enter" || !selected) return false;
      finish(selected);
      return true;
    });
    ctx.viewer.onPick = (element, point, normal) => {
      if (!armed) return;
      if (!element || !point || !pickable(element)) {
        status.textContent = `${boneName}の上をタップしてください`;
        return;
      }
      if (selected && selected.element === element && Math.hypot(...point.map((v, k) => v - selected!.point[k])) <= 0.012) {
        finish(selected);
        return;
      }
      selected = { element, point, normal };
      ctx.viewer.select({ element, point });
      confirm.disabled = false;
      status.textContent = "青い点でよければ、もう一度タップするか「これで答える」。ちがえば別の所をタップ";
    };
    showPanel(ctx, header,
      h("p", { class: "prompt" }, "どこ？"),
      ...(english ? [h("p", { class: "prompt-en", lang: "en" }, term.en), speakButton(term)] : [rubyName(term, "prompt-ja")]),
      status, hintBox,
      h("div", { class: "ost-actions" }, hintButton), sample, skip,
      confirm,
    );
  });
  if (decided.outcome === "skip") return null;
  const attempt: Attempt = { outcome: decided.outcome, assisted: hints > 0, picked: decided.picked, view: shownView, at: new Date().toISOString(), ...(retry ? { retry: true } : {}) };
  if (mode === "assist") return { attempt, first: false, registered: false, inReview: false, saved: true, tap: decided.tap };
  return { ...(await saveAttempt(runner, check, attempt, Math.round(performance.now() - started), mode)), tap: decided.tap };
}

/** 答えを保存する（失敗したら「再試行」「保存せずに続ける」。保存できなかったら saved が false） */
async function saveAttempt(runner: Runner, check: Check, attempt: Attempt, durationMs: number | null, mode: "recall" | "practice" | "bank"): Promise<Omit<Answered, "tap">> {
  for (;;) {
    try {
      if (mode === "bank") {
        runner.progress = await commitBankAnswer(runner.lesson, check, attempt);
        return { attempt, first: false, registered: false, inReview: false, saved: true };
      }
      const saved = await commitAnswer(runner.lesson, check, attempt, durationMs, mode);
      runner.progress = saved.progress;
      return { attempt, first: saved.first, registered: saved.registered, inReview: saved.inReview, saved: true };
    } catch (error) {
      console.warn("骨学の学習: 答えを保存できませんでした", error);
      if (!(await runner.askRetry())) return { attempt, first: false, registered: false, inReview: false, saved: false };
    }
  }
}

type FeedbackAction = "next" | "retry" | "assist" | "resave";

/**
 * 答え合わせのあと（指し直し・日本語で確かめる・保存の再試行を、「次へ」を押すまで何度でも）。
 * 指し直しは練習として講座の中だけに残し（同じ問題で自力で正解すれば「迷った問題」から外れる）、日本語で確かめる問題はどこにも残さない。
 * 「やめて説明に戻る」なら前の説明に戻る（自動で次の問題へは進まない）
 */
async function answerFlow(runner: Runner, check: Check, answered: Omit<Answered, "tap"> & { tap?: Answered["tap"] }, head: (sub?: string) => HTMLElement, mode: "recall" | "practice" | "bank"): Promise<void> {
  let shown: { check: Check; result: Omit<Answered, "tap"> & { tap?: Answered["tap"] }; mode: AskMode } = { check, result: answered, mode };
  for (;;) {
    const action = await feedback(runner, shown.check, shown.result, { header: head(shown.mode === "assist" ? "日本語で確かめる" : shown.result.attempt.retry ? "指し直す" : undefined), mode: shown.mode, original: check });
    if (action === "next") return;
    if (action === "resave" && shown.mode !== "assist") {
      shown = { ...shown, result: { ...(await saveAttempt(runner, check, shown.result.attempt, null, shown.mode)), tap: shown.result.tap } };
      continue;
    }
    const ask = action === "assist" ? japaneseCheck(check) : check;
    if (!ask) continue;
    const askMode: AskMode = action === "assist" ? "assist" : mode === "bank" ? "bank" : "practice";
    // 指し直すときは、正解の所が見える、授業で見た向きから（色・名前・語源は出さない）
    const result = await askCheck(runner, ask, check.view, head(action === "assist" ? "日本語で確かめる" : "指し直す"), askMode, { retry: action === "retry", skippable: true });
    if (result) shown = { check: ask, result, mode: askMode };
  }
}

/**
 * 答え合わせ。まちがいなら先頭に「選んだ骨 → 正解 → 見分ける手がかり（選んだ相手ごとの一文）」、語源・全体の並び・正解の根拠は「くわしく」へ、
 * 記録した所はその下に。正解なら名前と根拠。何をどこに残したか・選べる操作は answerNote（src/osteology/session.ts）で決める
 */
async function feedback(
  runner: Runner,
  check: Check,
  { attempt, first, registered, inReview, saved, tap = null }: Omit<Answered, "tap"> & { tap?: Answered["tap"] },
  { header, mode, original }: { header: HTMLElement; mode: AskMode; original: Check },
): Promise<FeedbackAction> {
  const { ctx, lesson } = runner;
  const term = termById.get(check.targetId)!;
  const picked = attempt.picked ? termById.get(attempt.picked) : undefined;
  const tour = lesson.kind === "tour";
  // はじめの一歩・骨に出会うレッスンでは、語源と骨のくわしい説明を出さない（まだ教えていない部位の言葉が入るので）
  const full = tour && !isFirstMeeting(lesson);
  const reveal = { correct: check.targetId, wrong: picked?.id ?? null, tap: picked ? null : tap };
  const label = labelOf(term);
  void runner.show({ ...checkState(check, attempt.view ?? check.view, []), reveal, label });
  const note = answerNote(attempt, { mode: mode === "bank" ? "practice" : mode, first, registered, saved, inReview });
  const wrong = attempt.outcome === "wrong";
  const banner = attempt.outcome === "sample" ? h("div", { class: "result close", role: "status" }, "見本")
    : attempt.outcome === "correct" ? h("div", { class: "result ok", role: "status" }, attempt.assisted ? "正解（ヒントあり）" : "正解")
      : h("div", { class: "result ng", role: "status" }, "ちがいます");
  // 選んだ所と正解（色だけで分けず、「選んだ骨」「正解」の言葉と、日本語・英語の名前で）
  const pickedWord = check.kind === "point" ? (term.of ? "タップした場所" : "タップした骨") : tour ? "選んだ骨" : "選んだ名前";
  const nameOf = (other: Term) => [rubyName(other, "ost-pair-ja"), h("span", { class: "ost-pair-en", lang: "en" }, other.en)];
  const pair = wrong ? h("dl", { class: "ost-pair" },
    h("div", { class: "ost-pair-row is-picked" },
      h("dt", {}, h("span", { class: "ost-dot is-picked", "aria-hidden": "true" }), pickedWord),
      h("dd", {}, ...(picked ? nameOf(picked) : [check.kind === "point" ? "青い点の所（名前を決められない場所）" : "—"]))),
    h("div", { class: "ost-pair-row is-target" },
      h("dt", {}, h("span", { class: "ost-dot is-target", "aria-hidden": "true" }), "正解"),
      h("dd", {}, ...nameOf(term)), speakButton(term))) : "";
  const clue = wrong ? wrongText(check, attempt.picked ?? null) : "";
  // 見くらべる（2つを光らせて、まわりを薄く。名前の札はどちらかを選んで出す）
  const compareBox = h("div", { class: "ost-compare-labels", hidden: true, role: "group", "aria-label": "名前の札を出す骨" });
  // 骨1本を見せて種類を選ぶ問題（specimen）は、全身の中で2つの集まりを見せる（頚椎と胸椎がどこからどこまでか）
  const compareState = (labelTerm: Term): StageState => ({
    ...checkState(check, check.view, []),
    ...(check.specimen ? { bone: checkBone(check), scope: "whole" as const, view: "right" as const } : {}),
    ...(tour && picked ? { focus: [check.targetId, picked.id] } : {}),
    reveal: { ...reveal, tap: null, isolate: tour },
    label: labelOf(labelTerm),
  });
  const compare = wrong && picked ? h("button", { class: "ghost-button", type: "button", "aria-expanded": "false" }, "2つを見比べる") : null;
  if (compare && picked) {
    const chips = ([["正解", term], [pickedWord, picked]] as [string, Term][]).map(([word, other]) => h("button", {
      class: "chip", type: "button", "aria-pressed": "false",
      onClick: () => {
        for (const chip of chips) chip.setAttribute("aria-pressed", String(chip === (other === term ? chips[0] : chips[1])));
        void runner.show(compareState(other));
      },
    }, `${word}：${other.ja}`));
    compareBox.append(...chips);
    compare.addEventListener("click", () => {
      compareBox.hidden = false;
      compare.setAttribute("aria-expanded", "true");
      chips[0].setAttribute("aria-pressed", "true");
      void runner.show(compareState(term));
    });
  }
  const review = h("button", { class: "ghost-button", type: "button" }, tour ? "この骨を見直す" : "この目印を見直す");
  review.addEventListener("click", () => void runner.show({ ...checkState(check, check.view, [check.targetId]), label }));
  const next = h("button", { class: "primary", type: "button" }, "次へ");
  return until<FeedbackAction>(ctx.signal, (resolve) => {
    const stop = onKeys(ctx.signal, (key) => {
      if (key !== "Enter" && key !== "ArrowRight") return false;
      next.click();
      return true;
    });
    const done = (action: FeedbackAction) => { stop(); resolve(action); };
    const button = (text: string, action: FeedbackAction) => h("button", { class: "ghost-button", type: "button", onClick: () => done(action) }, text);
    const buttons = note.actions.map((action) => (action === "review" ? review
      : action === "resave" ? button("保存を再試行", "resave")
        : button(note.retryLabel, "retry")));
    // 英語の問題をまちがえたら「日本語で確かめる」（補助の問題。どこにも記録しない）
    const assist = wrong && mode !== "assist" && japaneseCheck(original) ? button("日本語で確かめる", "assist") : "";
    const extra = [
      // まちがえたときは、語源・全体の並び・正解の根拠を後ろに（説明の重なりは除く）
      ...(wrong ? [termHead(term), full ? guideBox(term, "look") : "", full ? etymLine(term) : "", clue !== check.generic ? h("p", {}, check.generic) : "", h("p", {}, check.feedback)] : []),
    ];
    showPanel(ctx, header,
      banner,
      pair,
      wrong ? h("p", { class: "ost-cue ost-clue" }, clue) : "",
      wrong ? "" : termHead(term),
      !wrong && full ? etymLine(term) : "",
      !wrong ? h("p", { class: "ost-cue" }, check.feedback) : "",
      // まちがいの一言（「もう一度、違いを確かめましょう。」）は、選んだ相手の説明と操作で足りるので出さない（小さい画面で操作を上に）
      note.lead && !(wrong && mode !== "assist") ? h("p", { class: "ost-note-lead" }, note.lead) : "",
      h("div", { class: "ost-actions" }, ...(compare ? [compare] : []), ...buttons, assist),
      compareBox,
      wrong ? h("details", { class: "ost-more" }, h("summary", {}, "くわしく"), ...extra) : "",
      h("p", { class: "muted ost-record", role: "status" }, note.record),
      next,
    );
    next.focus({ preventScroll: true });
    ctx.hint("");
    next.addEventListener("click", () => done("next"), { once: true });
  });
}

/**
 * 目印を教えた節の映し方（まとめで名前を押したとき）。目印の節・実例への切りかえ・名前を分ける節・見くらべる節の順に探し、
 * 無ければその目印の問題の向き
 */
function teachState(lesson: Lesson, id: string): { state: StageState; cue: string } {
  for (const step of lesson.steps) {
    const base = { bone: stepBone(lesson, step), scope: "single" as Scope, view: step.view, glow: [id], closeUp: step.closeUp ?? null, label: null };
    if ("targetId" in step && step.targetId === id) return { state: base, cue: step.cue };
    // 全身をめぐるレッスンの色分けの節（全身で寄せたまま、その骨だけを光らせる）
    if ("names" in step && step.names?.includes(id)) return { state: restState(lesson, step, [id]), cue: step.cue };
    if (step.kind === "word" && Object.values(step.forms).some((form) => form.termId === id)) {
      const form = Object.values(step.forms).find((f) => f.termId === id)!;
      return { state: { ...base, scope: step.scope, view: form.view ?? step.view }, cue: step.cue };
    }
    if (step.kind === "compare") {
      const side = step.pair.find((other) => other.termId === id);
      if (side) return { state: sideState(lesson, step, side), cue: side.cue };
    }
    const alt = "alt" in step ? step.alt?.find((other) => other.termId === id) : undefined;
    if (alt) return { state: { ...base, bone: alt.bone ?? base.bone, view: alt.view ?? step.view, closeUp: alt.closeUp !== undefined ? alt.closeUp : base.closeUp }, cue: alt.cue };
  }
  const check = lesson.checks.find((other) => other.targetId === id);
  if (check) return { state: checkState(check, check.view, [id]), cue: check.feedback };
  return { state: { bone: boneOfTerm(id), scope: "single", view: "front", glow: [id], label: null }, cue: "" };
}

/**
 * まとめの節。紹介する名前・今回の確認・初回に自力で正解・今見直したい問題を分けて（wrapCounts）、
 * 通常の復習に入れた語と講座で見直せる語を実際の結果から
 */
async function wrapStep(runner: Runner, step: WrapStep): Promise<Nav> {
  const { ctx, lesson } = runner;
  if (lesson.primer) return primerWrap(runner, step);
  const summary = wrapSummary(lesson, runner.progress);
  const counts = wrapCounts(lesson, runner.progress);
  const names = (ids: string[]) => ids.map((id) => termById.get(id)?.ja ?? id).join("・");
  const detail = h("p", { class: "ost-alt-cue", "aria-live": "polite" });
  const wrapBone = stepBone(lesson, step);
  const tour = lesson.kind === "tour";
  // 全身をめぐるレッスンは、目印の骨を全身の中でまとめて光らせる
  void runner.show(restState(lesson, step, step.glow ?? (tour ? lesson.targetIds : lesson.targetIds.filter((id) => targetBone(lesson, id) === wrapBone))));
  // 目印の名前（3Dの部位をタップしても）で、その目印を教えた節の向きでもう一度見る
  const zoomBox = h("div", { class: "ost-zoom-box" });
  // 全身めぐりは、骨の説明（どこ・形と目印・はたらき）も
  const guide = h("div", { class: "ost-name-etym" });
  const focusTerm = (id: string) => {
    const term = termById.get(id)!;
    const taught = teachState(lesson, id);
    detail.textContent = `${term.ja}（${term.en}）：${taught.cue}`;
    if (tour) guide.replaceChildren(guideBox(term, isFirstMeeting(lesson) ? "where" : undefined));
    // 全身めぐりは、その骨へ寄って周囲と見る（C1。教えた節の見せ方を基準に）
    if (tour) zoomBox.replaceChildren(zoomTo(runner, taught.state, id, { paint: null }));
    else void runner.show({ ...taught.state, glow: [id], paint: null, label: labelOf(term) });
  };
  const bone = ctx.index.terms[wrapBone]?.elements ?? [];
  const tappable = lesson.targetIds.filter((id) => !!termById.get(id)?.of && targetBone(lesson, id) === wrapBone);
  ctx.viewer.onPick = (element, point) => {
    if (!element || !point) return;
    if (tour) {
      const hit = lesson.targetIds.find((id) => ctx.index.terms[id]?.elements.includes(element));
      if (hit) focusTerm(hit);
      return;
    }
    for (const id of tappable) if (judgeTap({ element, point }, id, bone, []).kind === "correct") return focusTerm(id);
  };
  // 全身をめぐるレッスンの目印は骨（「見た骨」）
  const noun = tour ? "骨" : "目印";
  // 字・見くらべの問い（講座の中だけ）の結果
  const questions = questionResults(lesson, runner.progress);
  const missed = counts.missed;
  const checkNames = (checks: Check[]) => names(checks.map((check) => check.targetId));
  const back = h("button", { class: "ghost-button", type: "button" }, "前へ");
  // 次の授業が公開されていれば「次の骨へ」（主ボタン）。無ければ「終了」
  const following = nextEntry(lesson.id);
  const done = following
    ? h("a", { class: "primary", href: `#/osteology/lesson/${following.id}` }, `次へ：${following.title}`)
    : h("a", { class: "primary", href: listHref() }, "終了");
  // まとめの more は、名前の押し方（「下の名前を押すと…」）を名前の上に、ほか（追加の練習の説明）を練習の欄に
  const nameNotes = (step.more ?? []).filter((text) => text.startsWith("下の名前"));
  const practiceNotes = (step.more ?? []).filter((text) => !text.startsWith("下の名前"));
  // 練習は、迷った問題があればそれを先に（いちばん上を勧める）
  const practice = [
    missed.length ? h("a", { class: "ghost-button", href: `#/osteology/practice/${lesson.id}/missed` }, `${practiceTitle(lesson, "missed")}（${missed.length}問）`) : "",
    // 全部「見本を見る」で進んだ人には、まず1問だけ自分で（次の授業へも進める）
    allSamples(lesson, runner.progress) ? h("a", { class: "ghost-button", href: `#/osteology/practice/${lesson.id}/try` }, practiceTitle(lesson, "try")) : "",
    // 追加練習（初回の確認とは別。手根骨8個を自分で指す）
    lesson.practiceBank ? h("a", { class: "ghost-button", href: `#/osteology/practice/${lesson.id}/bank` }, practiceTitle(lesson, "bank")) : "",
    lesson.range ? h("a", { class: "ghost-button", href: `#/osteology/practice/${lesson.id}/range` }, `${practiceTitle(lesson, "range")}（学び終えたレッスンから）`) : "",
    checksOf(lesson).length ? h("a", { class: "ghost-button", href: `#/osteology/practice/${lesson.id}/all` }, practiceTitle(lesson, "all")) : "",
    englishLink(lesson),
  ].filter(Boolean);
  // 記録の決まり（数え方・通常の復習に入れた語）は、閉じた「記録について」に
  const record = [
    `このレッスンで紹介した名前 ${counts.introduced.length}語。`,
    counts.checks ? "初回の成績は初めの答えから、見直したい問題は最新の結果（練習・指し直しを含む）から数えます。" : "",
    summary.registered.length ? `通常の復習に入れた語：${names(summary.registered)}（通常の復習の予定に沿って出ます）` : "",
    summary.lessonOnly.length ? `このレッスンで見直せる語：${names(summary.lessonOnly)}（あした以降、骨学の学習の入口で見直せます）` : "",
  ].filter(Boolean);
  showPanel(ctx,
    stepHead(lesson, step),
    h("h2", { class: "ost-title" }, step.title),
    h("p", { class: "ost-cue" }, step.cue),
    // ① 結果（確認の正解数・見直したい問題・追加練習の進み・字や見くらべの問いの結果）
    h("section", { class: "ost-result", "aria-label": "結果" },
      counts.checks ? h("p", { class: "ost-result-score" },
        h("span", { class: "ost-result-label" }, "確認"),
        h("b", {}, `${counts.firstSelf.length}`), ` / ${counts.checks}問 自力で正解`,
        counts.answered < counts.checks ? h("span", { class: "ost-result-sub" }, `（回答 ${counts.answered} / ${counts.checks}）`) : "") : "",
      counts.firstSelf.length ? h("p", { class: "ost-result-line" }, h("span", { class: "ost-result-key is-ok" }, "正解"), checkNames(counts.firstSelf)) : "",
      missed.length ? h("p", { class: "ost-result-line" }, h("span", { class: "ost-result-key is-ng" }, "見直す"), checkNames(missed)) : "",
      lesson.practiceBank ? h("p", { class: "ost-result-line" }, h("span", { class: "ost-result-key" }, "練習"), `${lesson.practiceBank.goal} ${bankConfirmed(lesson, runner.progress).length} / ${lesson.practiceBank.terms.length}`) : "",
      questions.length ? h("ul", { class: "ost-summary" }, ...questions.map(({ step: question, result }) => h("li", {}, `${question.label}：${RESULT_LABELS[result]}`))) : "",
      h("details", { class: "ost-record-more" }, h("summary", {}, "記録について"), ...record.map((text) => h("p", {}, text))),
    ),
    // ② もう一度見る（名前を押すと、教えた節の向きで光らせる）
    h("h3", { class: "ost-sub-title" }, `${noun}をもう一度見る`),
    ...nameNotes.map((text) => h("p", { class: "muted ost-sub-note" }, text)),
    h("div", { class: "ost-chips", role: "group", "aria-label": `${noun}をもう一度見る` },
      ...lesson.targetIds.map((id) => h("button", { class: "chip", type: "button", onClick: () => focusTerm(id) }, termById.get(id)!.ja, h("span", { class: "ost-chip-en", lang: "en" }, termById.get(id)!.en)))),
    detail,
    guide,
    zoomBox,
    // ③ 練習する（いちばん上が勧める練習）
    practice.length ? h("h3", { class: "ost-sub-title" }, "練習する") : "",
    ...practiceNotes.map((text) => h("p", { class: "muted ost-sub-note" }, text)),
    practice.length ? h("div", { class: "ost-actions ost-practice" }, ...practice) : "",
    following ? h("a", { class: "text-button ost-exit", href: listHref() }, "ここで終えて一覧へ戻る") : "",
    h("div", { class: "nav-row" }, back, done),
  );
  const nav = await waitNav(ctx.signal, back, null);
  ctx.viewer.onPick = null;
  return nav;
}

/**
 * 初めての骨学のまとめ。問いの結果（講座の中だけ）と、言葉ごとにその節へ戻るボタン。主ボタンは次のレッスン（肩甲骨の基本）へ
 */
async function primerWrap(runner: Runner, step: WrapStep): Promise<Nav> {
  const { ctx, lesson } = runner;
  void runner.show({ scope: step.scope, frame: step.frame, view: step.view, glow: step.glow ?? [], closeUp: null, focus: step.focus ?? null, zoom: step.zoom ?? null, label: null, ...(step.together ? { together: step.together } : {}) });
  const results = questionResults(lesson, runner.progress);
  const self = results.filter(({ result }) => result === "self").length;
  // 言葉を教えた節（初めの「全身の骨」は除く）
  const words = lesson.steps.filter((other, i): other is ObserveStep => i > 0 && (other.kind === "intro" || other.kind === "shape" || other.kind === "landmark"));
  const following = nextEntry(lesson.id);
  const back = h("button", { class: "ghost-button", type: "button" }, "前へ");
  const done = following
    ? h("a", { class: "primary", href: `#/osteology/lesson/${following.id}` }, `次へ：${following.title}`)
    : h("a", { class: "primary", href: listHref() }, "終了");
  const jump = until<Nav>(ctx.signal, (settle) => {
    const resolve = (nav: Nav) => { stop(); settle(nav); };
    const stop = onKeys(ctx.signal, (key) => {
      if (key !== "ArrowLeft") return false;
      back.click();
      return true;
    });
    showPanel(ctx,
      stepHead(lesson, step),
      h("h2", { class: "ost-title" }, step.title),
      h("p", { class: "ost-cue" }, step.cue),
      h("p", { class: "ost-score" }, `自分で答えて正解 ${self} / ${results.length}`),
      h("ul", { class: "ost-summary" }, ...results.map(({ step: question, result }) => h("li", {}, `${question.label}：${RESULT_LABELS[result]}`))),
      h("p", { class: "muted" }, "問いの答えは、この講座の中だけに残します（通常の復習には入りません）。"),
      h("p", { class: "muted" }, "言葉を押すと、その説明に戻れます。"),
      h("div", { class: "ost-chips", role: "group", "aria-label": "言葉をもう一度見る" },
        ...words.map((other) => h("button", { class: "chip", type: "button", onClick: () => resolve({ to: "step", id: other.id }) }, other.title))),
      englishLink(lesson),
      following ? h("a", { class: "text-button ost-exit", href: listHref() }, "ここで終えて一覧へ戻る") : "",
      h("div", { class: "nav-row" }, back, done),
    );
    back.addEventListener("click", () => resolve({ to: "prev" }), { once: true });
  });
  return jump;
}

/** 練習の終わりの結果の札（今回の自力の正解数・問題ごとの結果・閉じた「記録について」）。まとめの節の結果の札と同じ見た目 */
function resultBox(self: number, total: number, lines: string[], record: string[], extra: HTMLElement | string = ""): HTMLElement {
  return h("section", { class: "ost-result", "aria-label": "結果" },
    h("p", { class: "ost-result-score" }, h("span", { class: "ost-result-label" }, "今回"), h("b", {}, String(self)), ` / ${total}問 自力で正解`),
    extra,
    lines.length ? h("ul", { class: "ost-summary" }, ...lines.map((line) => h("li", {}, line))) : "",
    h("details", { class: "ost-record-more" }, h("summary", {}, "記録について"), ...record.map((text) => h("p", {}, text))));
}

export type PracticeKind = "all" | "missed" | "recheck" | "try" | "bank" | "range";

/**
 * もう一度探す（練習）。all＝初回の問題をみな、missed＝最後が自力の正解でない問題、recheck＝日をまたいだ見直し（最大3つ。今日の通常の復習に出る語は除く）、
 * try＝迷った問題の初めの1問（全部見本で進んだ人の「1問だけ自分で試す」）。
 * 授業とちがう、見えることを確かめた向き（practiceViews）から出す。初めの答えは書きかえず、通常の復習の予定も変えない
 */
export async function runPractice(ctx: AppContext, lesson: Lesson, kind: PracticeKind): Promise<void> {
  if (kind === "bank") return runBank(ctx, lesson);
  if (kind === "range") return runRange(ctx, lesson);
  const runner = new Runner(ctx, lesson, await loadOrCreate(lesson));
  const now = new Date();
  const checks = kind === "all" ? checksOf(lesson)
    : kind === "missed" ? missedChecks(lesson, runner.progress)
      : kind === "try" ? missedChecks(lesson, runner.progress).slice(0, 1)
        : recheckChecks(lesson, runner.progress, now, await dueInReview(lesson.targetIds, now));
  const title = practiceTitle(lesson, kind);
  if (!checks.length) {
    const wrap = lesson.steps.find((step) => step.kind === "wrap") ?? lesson.steps[0];
    void runner.show(restState(lesson, wrap));
    showPanel(ctx,
      h("h2", { class: "ost-title" }, title),
      h("p", {}, kind === "recheck" ? "今日見直す問題はありません。" : "見直す問題はありません。"),
      h("a", { class: "primary", href: listHref() }, "一覧へ"));
    return;
  }
  const results: { check: Check; attempt: Attempt }[] = [];
  for (const [i, check] of checks.entries()) {
    const head = (sub?: string) => h("div", { class: "quiz-head" }, h("span", { class: "facet" }, `${lesson.title}・${sub ?? title}`), h("span", { class: "count" }, `${i + 1} / ${checks.length}`));
    // 練習の向き: 授業とちがう、見えることを確かめた向き（2回目からは順に回す）
    const views = check.practiceViews.length ? check.practiceViews : [check.view];
    const tries = Object.keys(runner.progress.practiceResults).includes(check.id) ? 1 : 0;
    const view = views[tries % views.length];
    const result = await askCheck(runner, check, view, head(), "practice");
    if (!result) continue;
    results.push({ check, attempt: result.attempt });
    await answerFlow(runner, check, result, head, "practice");
  }
  const self = results.filter(({ attempt }) => resultKind(attempt) === "self").length;
  const wrap = lesson.steps.find((step) => step.kind === "wrap") ?? lesson.steps[0];
  void runner.show(restState(lesson, wrap, lesson.kind === "tour" ? lesson.targetIds : lesson.targetIds.filter((id) => targetBone(lesson, id) === stepBone(lesson, wrap))));
  ctx.hint("");
  const missed = missedChecks(lesson, runner.progress);
  showPanel(ctx,
    h("h2", { class: "ost-title" }, `${title}　おわり`),
    resultBox(self, results.length,
      results.map(({ check, attempt }) => `${termById.get(check.targetId)!.ja}（${termById.get(check.targetId)!.en}）：${RESULT_LABELS[resultKind(attempt)]}`),
      ["練習の結果は、初めの答えとは別に残します。通常の復習の予定は変えません。"]),
    h("div", { class: "ost-actions ost-practice" },
      missed.length ? h("a", { class: "ghost-button", href: `#/osteology/practice/${lesson.id}/missed` }, `${practiceTitle(lesson, "missed")}（${missed.length}問）`) : ""),
    h("div", { class: "nav-row" },
      h("button", { class: "ghost-button", type: "button", onClick: () => void restartLesson(lesson) }, "レッスンを見直す"),
      h("a", { class: "primary", href: listHref() }, "終了")),
  );
}

/**
 * 追加練習（D。#/osteology/practice/<授業ID>/bank。「手根骨を3つ探す」）。問題は session.ts の startBank（未解決・未出題・別の向きの枠）で選び、
 * 選んだ並びは記録に残す（読み直しても同じ問題から続ける）。向きは答えた回数で回す（bankView）。答えは問題集の記録だけ
 */
async function runBank(ctx: AppContext, lesson: Lesson): Promise<void> {
  const runner = new Runner(ctx, lesson, await loadOrCreate(lesson));
  const bank = lesson.practiceBank;
  const wrap = lesson.steps.find((step) => step.kind === "wrap") ?? lesson.steps[0];
  if (!bank) {
    void runner.show(restState(lesson, wrap));
    showPanel(ctx, h("h2", { class: "ost-title" }, "練習"), h("p", {}, "このレッスンには追加の練習がありません。"), h("a", { class: "primary", href: listHref() }, "一覧へ"));
    return;
  }
  const started = startBank(lesson, runner.progress, new Date());
  await runner.save(started.progress);
  const title = started.done ? `${bank.title}（自由に練習）` : bank.title;
  const checks = started.checks;
  for (const [i, check] of checks.entries()) {
    // 読み直したときは、答えた問題をとばして続きから
    if (bankRecord(lesson, runner.progress).current?.done.includes(check.id)) continue;
    const head = (sub?: string) => h("div", { class: "quiz-head" }, h("span", { class: "facet" }, `${lesson.title}・${sub ?? title}`), h("span", { class: "count" }, `${i + 1} / ${checks.length}`));
    const view = bankView(check, bankRecord(lesson, runner.progress).results[check.id]);
    const result = await askCheck(runner, check, view, head(), "bank");
    if (!result) continue;
    await answerFlow(runner, check, result, head, "bank");
  }
  const record = bankRecord(lesson, runner.progress);
  await runner.save(finishBank(lesson, runner.progress, new Date()));
  const confirmed = bankConfirmed(lesson, runner.progress);
  const after = pickBankChecks(lesson, runner.progress);
  void runner.show({ ...restState(lesson, wrap, bank.terms), paint: null });
  ctx.hint("");
  const again = h("button", { class: "ghost-button", type: "button", onClick: () => void runBank(ctx, lesson) }, after.done ? "自由に練習（3問）" : `もう一度（${after.checks.length}問）`);
  const shown = checks.filter((check) => record.results[check.id]);
  showPanel(ctx,
    h("h2", { class: "ost-title" }, `${title}　おわり`),
    resultBox(shown.filter((check) => resultKind(record.results[check.id]) === "self").length, shown.length,
      shown.map((check) => `${termById.get(check.targetId)!.ja}（${check.kind === "point" ? "名前→模型" : "模型→名前"}）：${RESULT_LABELS[resultKind(record.results[check.id])]}`),
      ["練習の結果は、この講座の中だけに残します。初めの答えと通常の復習の予定は変えません。"],
      h("p", { class: "ost-result-line" }, h("span", { class: "ost-result-key" }, "練習"), `${bank.goal} ${confirmed.length} / ${bank.terms.length}`)),
    after.done ? h("p", {}, `${bank.terms.length}個を確認しました。ここからは自由に練習できます。`) : "",
    h("div", { class: "ost-actions ost-practice" }, again),
    h("div", { class: "nav-row" },
      h("a", { class: "ghost-button", href: `#/osteology/lesson/${lesson.id}` }, "レッスンに戻る"),
      h("a", { class: "primary", href: listHref() }, "終了")),
  );
}

/**
 * 全範囲から復習（総まとめ。#/osteology/practice/<授業ID>/range）。学び終えた全身めぐりの授業から session.ts の pickRangeChecks で選び、
 * 選んだ並びは総まとめの記録に残す（読み直しても同じ問題から続ける）。答えは元の授業の練習の記録だけ（初回の問題は練習の答え、
 * 追加の練習の問題は問題集の記録）。初めの答えと通常の復習の予定は変えない
 */
async function runRange(ctx: AppContext, lesson: Lesson): Promise<void> {
  const own = new Runner(ctx, lesson, await loadOrCreate(lesson));
  const wrap = lesson.steps.find((step) => step.kind === "wrap") ?? lesson.steps[0];
  const now = new Date();
  // 学び終えた全身めぐりの授業（この授業を除く。未学習の授業の語は混ぜない）
  const items: { lesson: Lesson; progress: Progress | null }[] = [];
  for (const entry of catalog.filter((other) => other.kind === "tour" && other.id !== lesson.id)) {
    const loaded = (await loadLesson(entry.id)).lesson;
    if (loaded) items.push({ lesson: loaded, progress: await loadProgress(loaded, now) });
  }
  if (ctx.signal.aborted) return;
  const terms = [...new Set(items.flatMap((item) => [...checksOf(item.lesson), ...(item.lesson.practiceBank?.checks ?? [])].map((check) => check.targetId)))];
  const exclude = new Set([...lesson.targetIds, ...(await dueInReview(terms, now))]);
  const size = lesson.range?.size ?? 3;
  const started = startRange(own.progress, () => pickRangeChecks(items, exclude, size), now);
  await own.save(started.progress);
  // 授業・問題が入れかわって見つからない問題はとばす
  const asked = started.picks.flatMap((pick) => {
    const item = items.find((other) => other.lesson.id === pick.lessonId);
    const check = item && (pick.bank ? item.lesson.practiceBank?.checks : checksOf(item.lesson))?.find((other) => other.id === pick.checkId);
    return item && check ? [{ pick, item, check }] : [];
  });
  const title = practiceTitle(lesson, "range");
  if (!asked.length) {
    void own.show(restState(lesson, wrap));
    showPanel(ctx,
      h("h2", { class: "ost-title" }, title),
      h("p", {}, "出せる問題がまだありません。全身の骨をめぐるレッスンを1つ学び終えると、ここから復習できます。"),
      h("a", { class: "primary", href: listHref() }, "一覧へ"));
    return;
  }
  const results: { check: Check; source: Lesson; attempt: Attempt }[] = [];
  for (const [i, { pick, item, check }] of asked.entries()) {
    if (own.progress.range?.done.includes(rangeKey(pick))) continue;
    const runner = new Runner(ctx, item.lesson, await loadOrCreate(item.lesson));
    const head = (sub?: string) => h("div", { class: "quiz-head" }, h("span", { class: "facet" }, `${title}・${sub ?? item.lesson.title}`), h("span", { class: "count" }, `${i + 1} / ${asked.length}`));
    // 向き: 追加の練習の問題は答えた回数で回す（bankView）。初回の問題は「もう一度探す」と同じく、確かめた練習の向きから
    const practiceViews = check.practiceViews.length ? check.practiceViews : [check.view];
    const view = pick.bank ? bankView(check, bankRecord(item.lesson, runner.progress).results[check.id])
      : practiceViews[(runner.progress.practiceResults[check.id] ? 1 : 0) % practiceViews.length];
    const mode = pick.bank ? "bank" : "practice";
    const result = await askCheck(runner, check, view, head(), mode);
    if (!result) continue;
    results.push({ check, source: item.lesson, attempt: result.attempt });
    await answerFlow(runner, check, result, head, mode);
    await own.save(rangeAnswered(own.progress, pick, new Date()));
  }
  void own.show(restState(lesson, wrap));
  ctx.hint("");
  showPanel(ctx,
    h("h2", { class: "ost-title" }, `${title}　おわり`),
    resultBox(results.filter(({ attempt }) => resultKind(attempt) === "self").length, results.length,
      results.map(({ check, source, attempt }) => `${termById.get(check.targetId)!.ja}（${source.title}・${check.kind === "point" ? "名前→模型" : "模型→名前"}）：${RESULT_LABELS[resultKind(attempt)]}`),
      ["答えは元のレッスンの練習の記録に残します。初めの答えと通常の復習の予定は変えません。"]),
    h("div", { class: "ost-actions ost-practice" }, h("button", { class: "ghost-button", type: "button", onClick: () => void runRange(ctx, lesson) }, `もう一度（${size}問）`)),
    h("div", { class: "nav-row" },
      h("a", { class: "ghost-button", href: `#/osteology/lesson/${lesson.id}` }, "レッスンに戻る"),
      h("a", { class: "primary", href: listHref() }, "終了")),
  );
}

/** 授業を最初の節から開く（位置だけ戻す。答え・練習・通常の記録は消さない） */
export async function restartLesson(lesson: Lesson): Promise<void> {
  const progress = await loadOrCreate(lesson);
  await saveProgress({ ...progress, currentStepId: lesson.steps[0].id, currentCheckId: null, updatedAt: new Date().toISOString() });
  location.hash = `#/osteology/lesson/${lesson.id}`;
}

/** 今やることに出す「どこから」の言葉（目印の節なら目印の名前） */
export function stepWhere(lesson: Lesson, progress: Progress): string {
  const step = stepById(lesson, progress.currentStepId);
  if (!step) return "";
  const id = "targetId" in step ? step.targetId : undefined;
  return id ? termById.get(id)?.ja ?? step.title : step.title;
}

