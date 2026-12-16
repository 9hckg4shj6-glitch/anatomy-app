import { canSpeak, speak, stopSpeaking } from "../audio";
import { termById, type Term } from "../content";
import { h, onKeys, until } from "../dom";
import { noteText } from "../en-notes";
import type { Vec3 } from "../landmarks";
import { choiceOrder, hintSteps, judgeTap, nameable, wrongText } from "../osteology/answer";
import { boneOfTerm, checkBone, checksOf, nextEntry, stepBone, wordName } from "../osteology/catalog";
import { commitAnswer, dueInReview, loadOrCreate, saveProgress } from "../osteology/progress";
import { judgeBoneTap } from "../osteology/answer";
import { osteologyStage, PAINT, type OsteologyStage, type StageState } from "../osteology/scene";
import {
  answerQuestion, hintsUsed, missedChecks, nextCheck, nextStepId, prevStepId, questionResults, RESULT_LABELS, recheckChecks, resultKind, startCheck,
  stepById, stepNumber, useHint, visit, wrapSummary, type Attempt, type Progress,
} from "../osteology/session";
import type { AltView, Check, CompareSide, CompareStep, Lesson, ObserveStep, OrientStep, QuestionStep, RecallStep, Scope, Step, WordStep, WrapStep } from "../osteology/types";
import { charOf, wordByChar, type BoneWord } from "../osteology/words";
import { SCOPES } from "../osteology/types";
import type { ViewName } from "../point-views";
import type { AppContext } from "./context";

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
const labelOf = (term: Term): { termId: string; text: string } => ({ termId: term.id, text: `${term.ja}  ${term.en}` });

/** 全身をめぐるレッスンの、節・問題を出していないときの見せ方（全身で寄せる）。ほかのレッスンは「この骨だけ」 */
function restState(lesson: Lesson, step: Step, glow: string[] = []): StageState {
  return lesson.kind === "tour"
    ? { bone: stepBone(lesson, step), scope: step.scope, frame: step.frame, view: step.view, glow, side: step.side ?? null, focus: step.focus ?? null, label: null }
    : { bone: stepBone(lesson, step), scope: "single", view: step.view, glow, closeUp: step.closeUp ?? null, label: null };
}

/** 問題で見せる範囲（全身をめぐるレッスンは全身で寄せる。書かなければ「この骨だけ」） */
function checkState(check: Check, view: ViewName, glow: string[]): StageState {
  return {
    bone: checkBone(check), scope: check.scope ?? "single", frame: check.frame, view, glow, side: check.side ?? null,
    focus: check.focus ?? null, closeUp: check.closeUp ?? null, label: null,
  };
}

/** 語源の一行（全身をめぐるレッスン。英語の名前の成り立ち） */
const etymLine = (term: Term): HTMLElement | string => (term.etym ? h("p", { class: "ost-etym" }, h("span", { class: "ost-etym-key" }, "語源"), term.etym) : "");

/** 骨学の学習の画面に共通の道具（3D・保存・向きの言葉） */
class Runner {
  readonly stage: OsteologyStage;
  /** 今の節の表示（「視点を戻す」で戻る向き・範囲のもと） */
  private base: StageState | null = null;
  /** 保存に失敗したまま続けているか */
  private unsaved = false;

  constructor(readonly ctx: AppContext, readonly lesson: Lesson, public progress: Progress) {
    const bones = lesson.contextIds.filter((id) => !termById.get(id)?.of && id !== lesson.boneId);
    this.stage = osteologyStage(ctx, lesson.boneId, bones);
    ctx.signal.addEventListener("abort", () => {
      stopSpeaking();
      this.stage.clear();
    }, { once: true });
  }

  /** 3Dを見せる。読み込めない・骨が無いときは欄の上に知らせ、読み直しを出す（文は読めるように残す） */
  async show(state: StageState, viewLabel = true): Promise<boolean> {
    this.base = state;
    this.watchView(viewLabel ? state.view : null);
    try {
      const result = await this.stage.apply(state);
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
  watchView(view: ViewName | null): void {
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
        h("a", { class: "ghost-button", href: "#/osteology" }, "一覧に戻る")),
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
function rubyName(term: Term, className: string): HTMLElement {
  const [, base, qualifier] = /^(.*?)(（[^）]*）)?$/.exec(term.ja) ?? [term.ja, term.ja, ""];
  return h("span", { class: className }, h("ruby", {}, base, h("rt", {}, term.yomi)), qualifier ? h("span", { class: "ost-qualifier" }, qualifier) : "");
}

/**
 * 語の名前の行（ふりがな・英語・発音）。名前の終わりが形を表す字（窩・切痕など。content/osteology/words.json）なら、
 * 「「窩」とは」を押すとその場で字の意味を開く（授業の節を離れない）
 */
function termHead(term: Term): HTMLElement {
  const word = charOf(term);
  const row = h("div", { class: "ost-term" },
    rubyName(term, "ost-term-ja"),
    h("span", { class: "ost-term-en", lang: "en" }, term.en),
    speakButton(term),
  );
  if (!word) return row;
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
function waitNav(signal: AbortSignal, back: HTMLButtonElement | null, next: HTMLButtonElement | null): Promise<Nav> {
  return until<Nav>(signal, (resolve) => {
    const stop = onKeys(signal, (key) => {
      if (key === "ArrowRight" && next) next.click();
      else if (key === "ArrowLeft" && back && !back.disabled) back.click();
      else return false;
      return true;
    });
    back?.addEventListener("click", () => { stop(); resolve({ to: "prev" }); }, { once: true });
    next?.addEventListener("click", () => { stop(); resolve({ to: "next" }); }, { once: true });
  });
}

function moreBox(texts: string[], term?: Term): HTMLElement | string {
  const notes = [...texts, ...(term ? [noteText(term.note)] : [])];
  if (!notes.length) return "";
  return h("details", { class: "ost-more" }, h("summary", {}, "くわしく"), ...notes.map((text) => h("p", {}, text)));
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

/**
 * 見る節（導入・形・目印）。別の向き・範囲・重ねる骨は切りかえるだけで、次へ進む条件にはしない。
 * ことばのレッスンでは、別の向き（alt）で別の骨の実例へ切りかえ、名前の行もその語に替える
 */
async function observeStep(runner: Runner, step: ObserveStep): Promise<Nav> {
  const { ctx, lesson } = runner;
  const term = step.targetId ? termById.get(step.targetId) : undefined;
  let state: StageState = {
    bone: stepBone(lesson, step), scope: step.scope, frame: step.frame, view: step.view, glow: step.glow ?? [], side: step.side ?? null, closeUp: step.closeUp ?? null,
    label: term ? labelOf(term) : null, focus: step.focus ?? null,
  };
  const altCue = h("p", { class: "ost-alt-cue", "aria-live": "polite" });
  // 名前の行（実例へ切りかえたら、その語の名前に替える）
  const head = h("div", { class: "ost-head" }, term ? termHead(term) : "");
  // 初めての骨学の全身の節・全身をめぐるレッスンでは、見る範囲（この骨だけ＝例の骨）を出さない
  const scopes = !(lesson.primer && step.scope === "whole") && lesson.kind !== "tour";
  // 色分けと凡例（全身をめぐるレッスン）。名前か3Dの骨を押すと、その骨だけを強調の色にして名前の行と語源を出す
  const names = (step.names ?? []).flatMap((id) => termById.get(id) ?? []);
  const paint = names.map((name, i): [string, string] => [name.id, PAINT[i % PAINT.length]]);
  if (paint.length) state.paint = paint;
  let picked: string | null = null;
  const etym = h("div", { class: "ost-name-etym", "aria-live": "polite" });
  const rows = names.map((name, i) => h("button", {
    class: "ost-name", type: "button", "aria-pressed": "false",
    onClick: () => pick(picked === name.id ? null : name.id),
  },
  h("span", { class: "ost-name-dot", style: `--dot:${PAINT[i % PAINT.length]}`, "aria-hidden": "true" }),
  rubyName(name, "ost-name-ja"),
  h("span", { class: "ost-name-en", lang: "en" }, name.en)));
  const pick = (id: string | null, redraw = true) => {
    picked = id;
    const name = id ? termById.get(id) : undefined;
    for (const [i, row] of rows.entries()) row.setAttribute("aria-pressed", String(names[i].id === id));
    head.replaceChildren(name ? termHead(name) : term ? termHead(term) : "");
    etym.replaceChildren(name ? etymLine(name) : "");
    if (redraw) show({ ...state, paint, glow: id ? [id] : step.glow ?? [], label: name ? labelOf(name) : term ? labelOf(term) : null }, name ? "" : altCue.textContent ?? "");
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
      // 色分けの節で光らせる語を替える切りかえ（浮遊肋だけ・色分けに戻す）は、凡例で選んだ骨を外してから
      const reset = !!alt.glow && names.length > 0;
      if (reset) pick(null, false);
      if (example) head.replaceChildren(termHead(example));
      else if (alt.bone) head.replaceChildren();
      const next = switchTo(state, alt);
      // 光らせる語のある切りかえは色分けをやめ、光らせる語の無い切りかえ（向き）は色分けのまま
      const painted = alt.glow?.length ? null : paint.length ? paint : next.paint;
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
  showPanel(ctx,
    stepHead(lesson, step),
    h("h2", { class: "ost-title" }, step.title),
    word ? charCard(word) : "",
    head,
    wordHeads(step.words),
    h("p", { class: "ost-cue" }, step.cue),
    altCue,
    names.length ? h("div", { class: "ost-names", role: "group", "aria-label": "骨の名前（日本語と英語）。押すとその骨が光ります" }, ...rows) : "",
    names.length ? h("p", { class: "muted ost-names-note" }, "名前を押すか3Dの骨をタップすると、その骨が光り、英語の発音と語源が出ます。") : "",
    etym,
    altButtons.length || overlayButton ? h("div", { class: "ost-actions" }, ...altButtons, overlayButton ?? "") : "",
    moreBox(step.more ?? [], term),
    h("div", { class: "nav-row" }, back, next),
  );
  next.focus({ preventScroll: true });
  const nav = await waitNav(ctx.signal, back, next);
  ctx.viewer.onPick = null;
  runner.clearTools();
  return nav;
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
  let view: ViewName = answer.view;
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
  return terms.length ? h("div", { class: "ost-words" }, ...terms.map(termHead)) : "";
}

/** 別の向き・範囲・光らせる語へ切りかえる（見る節の alt・問いの節の compare） */
function switchTo(state: StageState, alt: AltView): StageState {
  return {
    ...state, view: alt.view ?? state.view, scope: alt.scope ?? state.scope, frame: alt.frame ?? state.frame, overlay: null,
    closeUp: alt.closeUp !== undefined ? alt.closeUp : state.closeUp, glow: alt.glow ?? state.glow,
    focus: alt.focus !== undefined ? alt.focus : state.focus,
    // 光らせる語を替えたら色分けをやめる（浮遊肋を光らせるときなど）
    paint: alt.glow ? null : state.paint,
  };
}

/**
 * 問いの節（初めての骨学）。問う間は向きの目印を隠し、名前の札も出さない。答えは初めの1回だけ講座の中に残す（通常の復習には入れない）。
 * タップの問いは、1回目のタップで選び（青い点）、もう一度か「これで答える」で決める。反対側の同じ骨はまちがい、ほかの骨・背景は答えにしない。
 * 答えたあと・戻ってきたときは、結果と根拠と見くらべる向きを出す
 */
async function questionStep(runner: Runner, step: QuestionStep): Promise<Nav> {
  const { ctx, lesson } = runner;
  const tapTerm = step.tap ? termById.get(step.tap.termId) : undefined;
  const ask: StageState = { bone: stepBone(lesson, step), scope: step.scope, frame: step.frame, view: step.view, glow: step.glow ?? [], side: step.side ?? null, closeUp: step.closeUp ?? null, focus: step.focus ?? null, label: null, hideCompass: true };
  let tapped: { element: string; point: Vec3 } | null = null;
  if (!runner.progress.answers[step.id]) {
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
            class: "choice direction", type: "button", onClick: () => resolve({ outcome: option.id === step.answer ? "correct" : "wrong", tap: null }),
          }, option.label))),
          sample,
          h("div", { class: "nav-row" }, back));
        return;
      }
      const elements = ctx.index.terms[step.tap!.termId]?.elements ?? [];
      const name = tapTerm?.ja ?? "骨";
      const status = h("p", { class: "tap-status", "aria-live": "polite" }, `${name}の上をタップしてください（回す・拡大もできます）`);
      const confirm = h("button", { class: "primary", type: "button", disabled: true }, "これで答える");
      let selected: { element: string; point: Vec3 } | null = null;
      let armed = false;
      document.addEventListener("pointerdown", (event) => {
        if ((event.target as Element | null)?.closest?.("#stage canvas")) armed = true;
      }, { capture: true, signal: local.signal });
      const finish = (tap: { element: string; point: Vec3 }) => resolve({ outcome: ctx.viewer.sideOf(tap.element) === -1 ? "correct" : "wrong", tap });
      confirm.addEventListener("click", () => selected && finish(selected));
      onKeys(local.signal, (key) => {
        if (key !== "Enter" || !selected) return false;
        finish(selected);
        return true;
      });
      ctx.viewer.onPick = (element, point) => {
        if (!armed) return;
        if (!element || !point || !elements.includes(element)) {
          status.textContent = `${name}の上をタップしてください`;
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
    await runner.save(answerQuestion(runner.progress, step.id, decided.outcome, new Date()));
    tapped = decided.outcome === "wrong" ? decided.tap : null;
  }
  const outcome = runner.progress.answers[step.id]?.outcome ?? "sample";
  // 答えのあと: タップの問いは本人の右の骨を光らせて札を付け、まちがえてタップした所に青い点。選ぶ問いは問うときの光のまま
  let state: StageState = step.tap
    ? { ...ask, glow: [step.tap.termId], side: "right", hideCompass: false, label: tapTerm ? { termId: tapTerm.id, text: `本人の右の${tapTerm.ja}` } : null }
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
  showPanel(ctx,
    stepHead(lesson, step),
    h("h2", { class: "ost-title" }, step.title),
    banner,
    h("p", { class: "prompt" }, step.question),
    outcome === "wrong" ? h("p", { class: "ost-cue" }, step.wrong) : "",
    h("p", { class: "ost-cue" }, step.why),
    altCue,
    step.compare?.length ? h("div", { class: "ost-actions" }, ...step.compare.map((alt) => h("button", { class: "ghost-button", type: "button", onClick: () => show(switchTo(state, alt), alt.cue) }, alt.label))) : "",
    h("div", { class: "nav-row" }, back, next),
  );
  next.focus({ preventScroll: true });
  return waitNav(ctx.signal, back, next);
}

/** 思い出す節: 3つの確認を順に。答えた問題は結果を見せるだけで、もう一度記録しない */
async function recallStep(runner: Runner, step: RecallStep): Promise<Nav> {
  const { ctx, lesson } = runner;
  const checks = checksOf(lesson);
  const count = (check: Check) => `${lesson.kind === "tour" ? "確かめよう" : "探してみよう"} ${checks.indexOf(check) + 1} / ${checks.length}`;
  // 答えを決めたあと、説明を見る前に離れた問題は、説明から（記録はし直さない）
  const open = runner.progress.currentCheckId ? checks.find((check) => check.id === runner.progress.currentCheckId) : undefined;
  if (open && runner.progress.firstResults[open.id]) {
    await feedback(runner, open, runner.progress.firstResults[open.id], { header: stepHead(lesson, step, count(open)), first: true, registered: runner.progress.firstResults[open.id].registered, tap: null });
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
    const result = await askCheck(runner, check, check.view, stepHead(lesson, step, count(check)), "recall");
    const nav = await feedback(runner, check, result.attempt, { header: stepHead(lesson, step, count(check)), first: result.first, registered: result.registered, tap: result.tap });
    await runner.save({ ...runner.progress, currentCheckId: null });
    if (nav === "prev") return { to: "prev" };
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
    h("div", { class: "ost-actions" }, h("a", { class: "ghost-button", href: `#/osteology/practice/${lesson.id}/all` }, "違う角度から探す（練習）")),
    h("div", { class: "nav-row" }, back, next),
  );
  next.focus({ preventScroll: true });
  return waitNav(ctx.signal, back, next);
}

/**
 * 1問出して答えを決め、保存する（first の答えなら通常の復習へも。src/osteology/progress.ts の commitAnswer）。
 * ヒントを見たら補助あり（読み直しても戻さない）、「見本を見る」は答えを見たもの
 */
async function askCheck(runner: Runner, check: Check, view: ViewName, header: HTMLElement, mode: "recall" | "practice"): Promise<{ attempt: Attempt; first: boolean; registered: boolean; tap: { element: string; point: Vec3 } | null }> {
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
  ctx.hint(check.kind === "point" ? `${boneName}の上をタップして答える` : check.kind === "locate" ? "オレンジ色の所の名前は？" : "");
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
    await runner.save(useHint(runner.progress, check.id, new Date()));
  });
  const sample = h("button", { class: "text-button", type: "button" }, "見本を見る（答えを見る）");

  // この問題の間だけの受け口（タップ・キー）。答えが決まったら外す
  const local = new AbortController();
  ctx.signal.addEventListener("abort", () => local.abort(), { once: true, signal: local.signal });
  const decided = await until<{ outcome: Attempt["outcome"]; picked: string | null; tap: { element: string; point: Vec3 } | null }>(ctx.signal, (settle) => {
    const resolve = (value: { outcome: Attempt["outcome"]; picked: string | null; tap: { element: string; point: Vec3 } | null }) => {
      local.abort();
      ctx.viewer.onPick = null;
      ctx.viewer.select(null);
      settle(value);
    };
    sample.addEventListener("click", () => resolve({ outcome: "sample", picked: null, tap: null }), { once: true });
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
      const prompt = check.prompt ?? (check.kind === "ja2en" ? "英語では？" : check.kind === "en2ja" ? "日本語では？" : english ? "光ったところの名前は？（英語で）" : "光ったところの名前は？");
      showPanel(ctx, header, ...shown, h("p", { class: "prompt" }, prompt), h("div", { class: "choices" }, ...choices), hintBox, h("div", { class: "ost-actions" }, hintButton), sample);
      return;
    }
    // 名前→位置: 1回目のタップは選ぶだけ（青い点）。同じ所をもう一度タップするか「これで答える」で決める。
    // 回そうとして触れただけ・背景・問題を出す前に触れていた指は答えにしない
    const status = h("p", { class: "tap-status", "aria-live": "polite" }, "骨の上をタップしてください（回す・拡大もできます）");
    const confirm = h("button", { class: "primary", type: "button", disabled: true }, "これで答える");
    const bone = ctx.index.terms[boneId]?.elements ?? [];
    // 骨1本の問題は、骨格のどの部品でも選べる。押した骨の名前は、部品を含む骨の語のうち、この問題・レッスンの語を先に（「第7肋骨」より「肋骨」）、
    // 無ければ細かいもの
    const own = new Set([...Object.keys(check.confusions ?? {}), ...lesson.targetIds, ...lesson.contextIds]);
    const bonesOf = (element: string) => {
      const list = ctx.viewer.partTerms(element).filter((id) => { const other = termById.get(id); return other?.system === "skeletal" && !other.of; });
      return [...list.filter((id) => own.has(id)), ...list.filter((id) => !own.has(id))];
    };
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
      h("div", { class: "ost-actions" }, hintButton), sample,
      confirm,
    );
  });
  const attempt: Attempt = { outcome: decided.outcome, assisted: hints > 0, picked: decided.picked, view: shownView, at: new Date().toISOString() };
  for (;;) {
    try {
      const saved = await commitAnswer(lesson, check, attempt, Math.round(performance.now() - started), mode);
      runner.progress = saved.progress;
      return { attempt, first: saved.first, registered: saved.registered, tap: decided.tap };
    } catch (error) {
      console.warn("骨学の学習: 答えを保存できませんでした", error);
      if (!(await runner.askRetry())) return { attempt, first: false, registered: false, tap: decided.tap };
    }
  }
}

/** 答え合わせ（どこを選んだか → 正解とのちがい → 次に何を見るか）。「次へ」と「もう一度見る」はいつも選べる */
async function feedback(
  runner: Runner,
  check: Check,
  attempt: Attempt,
  { header, first, registered, tap }: { header: HTMLElement; first: boolean; registered: boolean; tap: { element: string; point: Vec3 } | null },
): Promise<"next" | "prev"> {
  const { ctx } = runner;
  const term = termById.get(check.targetId)!;
  const kind = resultKind(attempt);
  const picked = attempt.picked ? termById.get(attempt.picked) : undefined;
  const reveal = { correct: check.targetId, wrong: picked?.id ?? null, tap: picked ? null : tap };
  const label = labelOf(term);
  void runner.show({ ...checkState(check, attempt.view ?? check.view, []), reveal, label });
  // 選んだ名前は、選んだときの言葉で言う
  const inEnglish = check.kind === "ja2en" || (check.kind === "locate" && check.lang === "en");
  const pickedName = picked ? (inEnglish ? picked.en : picked.ja) : "";
  const banner = attempt.outcome === "sample" ? h("div", { class: "result close", role: "status" }, "見本")
    : attempt.outcome === "correct" ? h("div", { class: "result ok", role: "status" }, attempt.assisted ? "正解（ヒントあり）" : "正解")
      : h("div", { class: "result ng", role: "status" }, "ちがいます");
  const legend = attempt.outcome === "wrong" ? h("ul", { class: "ost-legend" },
    h("li", {}, h("span", { class: "ost-dot is-target", "aria-hidden": "true" }), "探す所（橙）：", term.ja),
    check.kind === "point"
      ? h("li", {}, h("span", { class: "ost-dot is-picked", "aria-hidden": "true" }), picked ? `タップした${term.of ? "場所" : "骨"}（青）：${picked.ja}　${picked.en}` : "タップした場所（青い点）")
      : h("li", {}, h("span", { class: "ost-dot is-picked", "aria-hidden": "true" }), `選んだ名前：${pickedName}`, picked ? "（青）" : "")) : "";
  const record = !first ? h("p", { class: "muted" }, "練習として残しました（初めの答えはそのまま）。")
    : registered ? h("p", { class: "muted" }, "通常の復習に入れました。明日から「今日」の復習にも出ます。")
      : kind === "self" || kind === "unsure" ? h("p", { class: "muted" }, "この講座の中に残しました。あとで「迷ったところだけ」で見直せます。") : "";
  const again = h("button", { class: "ghost-button", type: "button" }, "もう一度見る");
  again.addEventListener("click", () => void runner.show({ ...checkState(check, check.view, [check.targetId]), label }));
  const next = h("button", { class: "primary", type: "button" }, "次へ");
  showPanel(ctx, header,
    banner,
    termHead(term),
    runner.lesson.kind === "tour" ? etymLine(term) : "",
    attempt.outcome === "wrong" ? h("p", { class: "ost-cue" }, wrongText(check, attempt.picked ?? null)) : "",
    legend,
    h("p", { class: "ost-cue" }, check.feedback),
    record,
    h("div", { class: "ost-actions" }, again),
    next,
  );
  next.focus({ preventScroll: true });
  ctx.hint("");
  return until<"next" | "prev">(ctx.signal, (resolve) => {
    const stop = onKeys(ctx.signal, (key) => {
      if (key !== "Enter" && key !== "ArrowRight") return false;
      next.click();
      return true;
    });
    next.addEventListener("click", () => { stop(); resolve("next"); }, { once: true });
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

/** まとめの節。見た・自力で見つけた・もう一度見たいを分けて、通常の復習に入れた語と講座で見直せる語を実際の結果から */
async function wrapStep(runner: Runner, step: WrapStep): Promise<Nav> {
  const { ctx, lesson } = runner;
  if (lesson.primer) return primerWrap(runner, step);
  const summary = wrapSummary(lesson, runner.progress);
  const names = (ids: string[]) => ids.map((id) => termById.get(id)?.ja ?? id).join("・");
  const detail = h("p", { class: "ost-alt-cue", "aria-live": "polite" });
  const wrapBone = stepBone(lesson, step);
  const tour = lesson.kind === "tour";
  // 全身をめぐるレッスンは、目印の骨を全身の中でまとめて光らせる
  void runner.show(restState(lesson, step, step.glow ?? (tour ? lesson.targetIds : lesson.targetIds.filter((id) => boneOfTerm(id) === wrapBone))));
  // 目印の名前（3Dの部位をタップしても）で、その目印を教えた節の向きでもう一度見る
  const focusTerm = (id: string) => {
    const term = termById.get(id)!;
    const taught = teachState(lesson, id);
    detail.textContent = `${term.ja}（${term.en}）：${taught.cue}`;
    void runner.show({ ...taught.state, glow: [id], paint: null, label: labelOf(term) });
  };
  const bone = ctx.index.terms[wrapBone]?.elements ?? [];
  const tappable = lesson.targetIds.filter((id) => termById.get(id)?.of === wrapBone);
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
  const missed = missedChecks(lesson, runner.progress);
  const back = h("button", { class: "ghost-button", type: "button" }, "前へ");
  // 次の授業が公開されていれば「次の骨へ」（主ボタン）。無ければ「終了」
  const following = nextEntry(lesson.id);
  const done = following
    ? h("a", { class: "primary", href: `#/osteology/lesson/${following.id}` }, `次へ：${following.title}`)
    : h("a", { class: "primary", href: "#/osteology" }, "終了");
  showPanel(ctx,
    stepHead(lesson, step),
    h("h2", { class: "ost-title" }, step.title),
    h("p", { class: "ost-cue" }, step.cue),
    h("ul", { class: "ost-summary" },
      h("li", {}, `見た${noun} ${summary.seen.length}つ`, summary.seen.length ? `（${names(summary.seen)}）` : ""),
      h("li", {}, `${tour ? "自力で答えた" : "自力で見つけた"} ${summary.self.length}つ`, summary.self.length ? `（${names(summary.self)}）` : ""),
      summary.again.length ? h("li", {}, `もう一度見たい ${summary.again.length}つ（${names(summary.again)}）`) : "",
    ),
    summary.registered.length ? h("p", { class: "muted" }, `通常の復習に入れた語：${names(summary.registered)}（明日から「今日」の復習にも出ます）`) : "",
    summary.lessonOnly.length ? h("p", { class: "muted" }, `この講座で見直せる語：${names(summary.lessonOnly)}（あした以降、この講座の入口で見直せます）`) : "",
    questions.length ? h("ul", { class: "ost-summary" }, ...questions.map(({ step: question, result }) => h("li", {}, `${question.label}：${RESULT_LABELS[result]}`))) : "",
    h("div", { class: "ost-chips", role: "group", "aria-label": `${noun}をもう一度見る` },
      ...lesson.targetIds.map((id) => h("button", { class: "chip", type: "button", onClick: () => focusTerm(id) }, termById.get(id)!.ja, h("span", { class: "ost-chip-en", lang: "en" }, termById.get(id)!.en)))),
    detail,
    ...(step.more ?? []).map((text) => h("p", { class: "muted" }, text)),
    h("div", { class: "ost-actions" },
      missed.length ? h("a", { class: "ghost-button", href: `#/osteology/practice/${lesson.id}/missed` }, `迷ったところだけ（${missed.length}つ）`) : "",
      h("a", { class: "ghost-button", href: `#/osteology/practice/${lesson.id}/all` }, missed.length ? `${checksOf(lesson).length}つとも違う角度から探す` : "違う角度から探す"),
      following ? h("a", { class: "ghost-button", href: "#/osteology" }, "終了（一覧へ）") : ""),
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
  void runner.show({ scope: step.scope, frame: step.frame, view: step.view, glow: step.glow ?? [], closeUp: null, label: null });
  const results = questionResults(lesson, runner.progress);
  const self = results.filter(({ result }) => result === "self").length;
  // 言葉を教えた節（初めの「全身の骨」は除く）
  const words = lesson.steps.filter((other, i): other is ObserveStep => i > 0 && (other.kind === "intro" || other.kind === "shape"));
  const following = nextEntry(lesson.id);
  const back = h("button", { class: "ghost-button", type: "button" }, "前へ");
  const done = following
    ? h("a", { class: "primary", href: `#/osteology/lesson/${following.id}` }, `次へ：${following.title}`)
    : h("a", { class: "primary", href: "#/osteology" }, "終了");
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
      h("div", { class: "ost-actions" }, following ? h("a", { class: "ghost-button", href: "#/osteology" }, "終了（一覧へ）") : ""),
      h("div", { class: "nav-row" }, back, done),
    );
    back.addEventListener("click", () => resolve({ to: "prev" }), { once: true });
  });
  return jump;
}

export type PracticeKind = "all" | "missed" | "recheck";

/**
 * もう一度探す（練習）。all＝3つとも、missed＝最後が自力の正解でない問題、recheck＝日をまたいだ見直し（最大3つ。今日の通常の復習に出る語は除く）。
 * 授業とちがう、見えることを確かめた向き（practiceViews）から出す。初めの答えは書きかえず、通常の復習の予定も変えない
 */
export async function runPractice(ctx: AppContext, lesson: Lesson, kind: PracticeKind): Promise<void> {
  const runner = new Runner(ctx, lesson, await loadOrCreate(lesson));
  const now = new Date();
  const checks = kind === "all" ? checksOf(lesson)
    : kind === "missed" ? missedChecks(lesson, runner.progress)
      : recheckChecks(lesson, runner.progress, now, await dueInReview(lesson.targetIds, now));
  const title = kind === "recheck" ? "前回の見直し" : kind === "missed" ? "迷ったところだけ" : "違う角度から探す";
  if (!checks.length) {
    const wrap = lesson.steps.find((step) => step.kind === "wrap") ?? lesson.steps[0];
    void runner.show(restState(lesson, wrap));
    showPanel(ctx,
      h("h2", { class: "ost-title" }, title),
      h("p", {}, kind === "recheck" ? "今日見直す目印はありません。" : "見直す目印はありません。"),
      h("a", { class: "primary", href: "#/osteology" }, "骨学の学習へ"));
    return;
  }
  const results: { check: Check; attempt: Attempt }[] = [];
  for (const [i, check] of checks.entries()) {
    const header = h("div", { class: "quiz-head" }, h("span", { class: "facet" }, `${lesson.title}・${title}`), h("span", { class: "count" }, `${i + 1} / ${checks.length}`));
    // 練習の向き: 授業とちがう、見えることを確かめた向き（2回目からは順に回す）
    const views = check.practiceViews.length ? check.practiceViews : [check.view];
    const tries = Object.keys(runner.progress.practiceResults).includes(check.id) ? 1 : 0;
    const view = views[tries % views.length];
    const result = await askCheck(runner, check, view, header, "practice");
    results.push({ check, attempt: result.attempt });
    await feedback(runner, check, result.attempt, { header, first: result.first, registered: result.registered, tap: result.tap });
  }
  const self = results.filter(({ attempt }) => resultKind(attempt) === "self").length;
  const wrap = lesson.steps.find((step) => step.kind === "wrap") ?? lesson.steps[0];
  void runner.show(restState(lesson, wrap, lesson.kind === "tour" ? lesson.targetIds : lesson.targetIds.filter((id) => boneOfTerm(id) === stepBone(lesson, wrap))));
  ctx.hint("");
  const missed = missedChecks(lesson, runner.progress);
  showPanel(ctx,
    h("h2", { class: "ost-title" }, `${title}　おわり`),
    h("p", { class: "today-count" }, `今回 自力で正解 ${self} / ${results.length}`),
    h("ul", { class: "ost-summary" }, ...results.map(({ check, attempt }) => h("li", {}, `${termById.get(check.targetId)!.ja}（${termById.get(check.targetId)!.en}）：${RESULT_LABELS[resultKind(attempt)]}`))),
    h("p", { class: "muted" }, "練習の結果は、初めの答えとは別に残します。通常の復習の予定は変えません。"),
    h("div", { class: "ost-actions" },
      missed.length ? h("a", { class: "ghost-button", href: `#/osteology/practice/${lesson.id}/missed` }, `迷ったところだけ（${missed.length}つ）`) : ""),
    h("div", { class: "nav-row" },
      h("button", { class: "ghost-button", type: "button", onClick: () => void restartLesson(lesson) }, "レッスンを見直す"),
      h("a", { class: "primary", href: "#/osteology" }, "終了")),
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

