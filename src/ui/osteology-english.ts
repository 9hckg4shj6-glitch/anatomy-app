import { canSpeak, speak, stopSpeaking } from "../audio";
import { termById, type Term } from "../content";
import { db, nowIso } from "../db";
import { h, onKeys, until } from "../dom";
import {
  ALL_RANGE, choicesFor, DIRS, ENGLISH_KEY, knownCount, missedQuestions, parseRecord, pickRound, quizBones, recordAnswer, shownName, SIZE_DEFAULT,
  type EnDir, type EnMode, type EnQuestion, type EnRecord, type EnSize,
} from "../osteology/english";
import { guideGroups, guidePlaces } from "../osteology/guide";
import { osteologyStage, type StageState } from "../osteology/scene";
import type { AppContext } from "./context";
import { boneState, loadTours, seeThroughBones } from "./osteology-bones";
import { etymLine, rubyName } from "./osteology-lesson";

/**
 * 骨の名前の日英クイズ（#/osteology/english。docs/骨学の学習.md の「骨の名前の日英クイズ」）。
 * 骨の説明の一覧と同じ骨を、範囲（全部か地域）・向き（日本語→英語・英語→日本語・まぜる）・数を選んで4択で答える。
 * 問題の間は3Dの骨を光らせず、答えたらその骨を光らせて日本語と英語の名前を並べ、英語の発音を聞ける。
 * 結果はこのクイズの記録（osteology.english.v1。この端末だけ）にだけ残す。レッスンの進み具合・学んだ語・通常の復習には入れない
 */

const MODE_LABELS: Record<EnMode, string> = { ja2en: "日本語→英語", en2ja: "英語→日本語", mix: "まぜる" };
const DIR_SHORT: Record<EnDir, string> = { ja2en: "日→英", en2ja: "英→日" };

interface Answer {
  question: EnQuestion;
  correct: boolean;
  picked: string;
}

type Choice = { range: string; mode: EnMode; size: EnSize };

async function loadRecord(): Promise<EnRecord> {
  return parseRecord((await db.settings.get(ENGLISH_KEY))?.value);
}

/** 保存する（失敗しても続けられる。false を返す） */
async function saveRecord(record: EnRecord): Promise<boolean> {
  try {
    await db.settings.put({ key: ENGLISH_KEY, value: record, updatedAt: nowIso() });
    return true;
  } catch (error) {
    console.warn("骨の名前の日英クイズ: 記録を保存できませんでした", error);
    return false;
  }
}

const rangeTitle = (range: string): string => (range === ALL_RANGE ? "すべて" : guideGroups.find((group) => group.id === range)?.title ?? "");

export async function englishScreen(ctx: AppContext): Promise<void> {
  ctx.hint("");
  const [tours, loaded] = await Promise.all([loadTours(), loadRecord()]);
  if (ctx.signal.aborted) return;
  let record = loaded;
  const hidden = seeThroughBones(tours);
  const stage = osteologyStage(ctx, "vertebral-column", []);
  ctx.signal.addEventListener("abort", () => stage.clear());
  const whole: StageState = { scope: "whole", view: "front", glow: [], label: null };
  /** その骨を光らせる（骨の説明の一覧と同じ向き・寄せ方） */
  const light = (id: string) => void stage.apply(boneState(id, guidePlaces(tours, id), hidden.has(id)));
  // 3Dの骨をタップしたら、その骨の名前（日英）を3Dの札に出すだけ（答えにはしない）
  ctx.viewer.onPick = null;

  let choice: Choice = record.last ?? { range: ALL_RANGE, mode: "ja2en", size: SIZE_DEFAULT };
  /** 答えた結果を記録に足して保存する（保存の失敗は画面に一言だけ） */
  const commit = async (question: EnQuestion, correct: boolean): Promise<boolean> => {
    record = recordAnswer(record, question, correct, new Date());
    return saveRecord(record);
  };

  for (;;) {
    void stage.apply(whole);
    const started = await setupScreen(ctx, record, choice);
    choice = started.choice;
    record = { ...record, last: choice };
    void saveRecord(record);
    let questions = started.questions;
    for (;;) {
      const answers = await playRound(ctx, questions, choice, light, () => void stage.apply(whole), commit);
      if (!answers) break;
      const next = await summaryScreen(ctx, answers, choice, light);
      if (next === "setup") break;
      questions = next === "missed"
        ? answers.filter((answer) => !answer.correct).map((answer) => answer.question)
        : pickRound(record, quizBones(choice.range), choice.mode, choice.size);
      void stage.apply(whole);
    }
  }
}

/** はじめの画面（範囲・向き・数を選ぶ）。はじめる問題と、選んだ内容を返す */
function setupScreen(ctx: AppContext, record: EnRecord, initial: Choice): Promise<{ questions: EnQuestion[]; choice: Choice }> {
  return until(ctx.signal, (resolve) => {
    let choice = { ...initial };
    const all = quizBones(ALL_RANGE);
    const known = h("p", { class: "ost-en-known" });
    const start = h("button", { class: "primary", type: "button" });
    const missedButton = h("button", { class: "ghost-button", type: "button" });
    const chipRow = <T extends string | number>(label: string, items: [T, string, string?][], current: () => T, set: (value: T) => void) => {
      const buttons = items.map(([value, text, count]) => {
        const button = h("button", { class: "chip", type: "button", "aria-pressed": "false", onClick: () => { set(value); refresh(); } },
          text, count ? h("span", { class: "chip-count" }, count) : "");
        return { value, button };
      });
      const update = () => buttons.forEach(({ value, button }) => {
        button.classList.toggle("on", value === current());
        button.setAttribute("aria-pressed", String(value === current()));
      });
      return { update, el: h("div", { class: "ost-en-field", role: "group", "aria-label": label }, h("p", { class: "ost-en-label" }, label), h("div", { class: "chip-list" }, ...buttons.map((item) => item.button))) };
    };
    const ranges = chipRow<string>("範囲", [[ALL_RANGE, "すべて", String(all.length)], ...guideGroups.map((group) => [group.id, group.title, String(quizBones(group.id).length)] as [string, string, string])],
      () => choice.range, (value) => { choice.range = value; });
    const modes = chipRow<EnMode>("向き", (Object.keys(MODE_LABELS) as EnMode[]).map((mode) => [mode, MODE_LABELS[mode]]), () => choice.mode, (value) => { choice.mode = value; });
    const sizeText = () => `すべて（${quizBones(choice.range).length}問）`;
    const sizes = chipRow<string>("問題の数", [["10", "10問"], ["all", "すべて"]], () => String(choice.size), (value) => { choice.size = value === "all" ? "all" : SIZE_DEFAULT; });
    const sizeAll = sizes.el.querySelectorAll<HTMLButtonElement>(".chip")[1];

    const refresh = () => {
      ranges.update();
      modes.update();
      sizes.update();
      const ids = quizBones(choice.range);
      sizeAll.textContent = sizeText();
      const count = choice.size === "all" ? ids.length : Math.min(choice.size, ids.length);
      start.textContent = `はじめる（${count}問）`;
      known.replaceChildren(
        h("span", {}, `いま正解できる骨（${rangeTitle(choice.range)}）`),
        ...DIRS.map((dir) => h("span", { class: "ost-en-known-item" }, `${DIR_SHORT[dir]} `, h("b", {}, String(knownCount(record, ids, dir))), ` / ${ids.length}`)),
      );
      const missed = missedQuestions(record, ids, choice.mode);
      missedButton.hidden = !missed.length;
      missedButton.textContent = `まちがえたままの骨をもう一度（${missed.length}問）`;
    };
    start.addEventListener("click", () => resolve({ questions: pickRound(record, quizBones(choice.range), choice.mode, choice.size), choice }));
    missedButton.addEventListener("click", () => resolve({ questions: missedQuestions(record, quizBones(choice.range), choice.mode), choice }));
    refresh();

    ctx.panel.replaceChildren(h("div", { class: "home ost-top ost-en" },
      h("div", { class: "tab-head" }, h("h2", {}, "骨の名前 日英クイズ")),
      h("p", { class: "muted" }, "骨の名前の日本語と英語を結ぶ4択です。答えると3Dでその骨が光り、日本語と英語を並べて見られます。英語の発音も聞けます。"),
      known,
      ranges.el, modes.el, sizes.el,
      missedButton,
      h("p", { class: "muted ost-device-note" }, "結果はこのクイズの中だけに、この端末に残します。レッスンの進み具合や通常の復習には入りません。"),
      h("a", { class: "text-button", href: "#/osteology" }, "骨学の学習へ戻る"),
    ), h("div", { class: "panel-foot" }, start));
    ctx.panel.scrollTop = 0;
    window.scrollTo({ top: 0 });
  });
}

/** 英語の発音を聞くボタン（聞けない端末・語では隠す） */
function sayButton(term: Term, text = ""): HTMLElement {
  const button = h("button", { class: text ? "ghost-button ost-en-say" : "speak", type: "button", "aria-label": "英語の発音を聞く", hidden: true, onClick: () => { stopSpeaking(); void speak(term); } },
    h("span", { "aria-hidden": "true" }, "🔊"), text ? ` ${text}` : "");
  void canSpeak(term).then((ok) => { button.hidden = !ok; });
  return button;
}

/** 日本語と英語の名前の組（ふりがな・英語・発音） */
function pairLine(term: Term, className = ""): HTMLElement {
  return h("div", { class: `ost-en-pair ${className}` },
    rubyName(term, "ost-en-ja"),
    h("span", { class: "ost-en-eq", "aria-hidden": "true" }, "＝"),
    h("span", { class: "ost-en-en", lang: "en" }, term.en),
    sayButton(term));
}

/**
 * 1回分を解く。答えた結果の並びを返す（途中でやめたら null）。
 * 1問ごとに記録へ保存する（やめても、それまでの答えは残る）
 */
async function playRound(
  ctx: AppContext, questions: EnQuestion[], choice: Choice, light: (id: string) => void, reset: () => void,
  commit: (question: EnQuestion, correct: boolean) => Promise<boolean>,
): Promise<Answer[] | null> {
  const answers: Answer[] = [];
  document.body.classList.add("no-tabs");
  ctx.signal.addEventListener("abort", () => document.body.classList.remove("no-tabs"), { once: true });
  try {
    for (const [i, question] of questions.entries()) {
      reset();
      // 問題の間は3Dを使わないので、低い画面（375×548 など）では3Dをたたんで4つの選択肢を見せ、答えたら開いてその骨を光らせる
      if (low()) ctx.fold(true);
      const answer = await askOne(ctx, question, `${rangeTitle(choice.range)}・${i + 1} / ${questions.length}`);
      ctx.fold(false);
      if (!answer) return null;
      answers.push(answer);
      light(question.id);
      const saved = await commit(question, answer.correct);
      const go = await showAnswer(ctx, answer, saved, i === questions.length - 1);
      if (!go) return null;
    }
    return answers;
  } finally {
    document.body.classList.remove("no-tabs");
    ctx.fold(false);
  }
}

/** 3Dと問題を縦に並べると、4つの選択肢が入らない高さ */
const low = (): boolean => (window.visualViewport?.height ?? window.innerHeight) < 620;

function head(where: string, onQuit: () => void): HTMLElement {
  return h("div", { class: "ost-en-head" },
    h("span", {}, `日英クイズ・${where}`),
    h("button", { class: "text-button ost-en-quit", type: "button", onClick: onQuit }, "やめる"));
}

/** 1問（日→英は日本語の名前を大きく出して英語を選ぶ、英→日は英語の名前と発音を出して日本語を選ぶ） */
function askOne(ctx: AppContext, question: EnQuestion, where: string): Promise<Answer | null> {
  const term = termById.get(question.id)!;
  const ids = choicesFor(question);
  return until(ctx.signal, (resolve) => {
    const local = new AbortController();
    const done = (value: Answer | null) => { local.abort(); resolve(value); };
    const english = question.dir === "ja2en";
    const buttons = ids.map((id) => h("button", {
      class: "choice", type: "button", lang: english ? "en" : undefined, "data-id": id,
      onClick: () => done({ question, correct: id === question.id, picked: id }),
    }, shownName(termById.get(id)!, question.dir)));
    onKeys(local.signal, (key) => {
      const n = Number(key);
      if (!Number.isInteger(n) || n < 1 || n > buttons.length) return false;
      buttons[n - 1].click();
      return true;
    });
    ctx.signal.addEventListener("abort", () => local.abort(), { once: true, signal: local.signal });
    ctx.panel.replaceChildren(h("div", { class: "ost-en ost-en-ask" },
      head(where, () => done(null)),
      ...(english
        ? [rubyName(term, "prompt-ja"), h("p", { class: "prompt" }, "英語では？")]
        : [h("p", { class: "prompt-en", lang: "en" }, term.en, " ", sayButton(term)), h("p", { class: "prompt" }, "日本語では？")]),
      h("div", { class: "choices" }, ...buttons),
    ));
    ctx.panel.scrollTop = 0;
    window.scrollTo({ top: 0 });
  });
}

/** 答え合わせ（正解とまちがいの選択肢に印・日英の組・選んだ名前の意味・語源）。次へ進むなら true、やめたら false */
function showAnswer(ctx: AppContext, answer: Answer, saved: boolean, last: boolean): Promise<boolean> {
  const term = termById.get(answer.question.id)!;
  const picked = termById.get(answer.picked)!;
  return until(ctx.signal, (resolve) => {
    const local = new AbortController();
    const done = (value: boolean) => { local.abort(); resolve(value); };
    // 選択肢は残して、正解と選んだ名前に印を付ける（押せないようにする）
    for (const button of ctx.panel.querySelectorAll<HTMLButtonElement>(".choice")) {
      button.disabled = true;
      if (button.dataset.id === term.id) button.classList.add("right");
      else if (button.dataset.id === picked.id) button.classList.add("wrong");
    }
    const next = h("button", { class: "primary", type: "button", onClick: () => done(true) }, last ? "結果を見る" : "次へ");
    onKeys(local.signal, (key) => {
      if (key !== "Enter" && key !== " ") return false;
      done(true);
      return true;
    });
    ctx.signal.addEventListener("abort", () => local.abort(), { once: true, signal: local.signal });
    const box = h("div", { class: "ost-en-answer" },
      answer.correct ? h("div", { class: "result ok", role: "status" }, "正解") : h("div", { class: "result ng", role: "status" }, "ちがいます"),
      pairLine(term, "is-right"),
      // まちがえたら、選んだ名前が何の骨かも日英で（別の骨の名前を、その骨と結んで覚え直せる）
      answer.correct ? "" : h("p", { class: "ost-en-picked-note" }, "選んだのはこの骨の名前："),
      answer.correct ? "" : pairLine(picked, "is-picked"),
      etymLine(term),
      saved ? "" : h("p", { class: "muted" }, "この答えは保存できませんでした（続けて解けます）。"),
    );
    const panel = ctx.panel.querySelector(".ost-en-ask");
    panel?.querySelector(".ost-en-quit")?.addEventListener("click", () => done(false), { once: true });
    panel?.append(box);
    ctx.panel.append(h("div", { class: "panel-foot" }, next));
    // 答えの欄が下に隠れていれば見えるまで送る
    requestAnimationFrame(() => box.scrollIntoView({ block: "nearest", behavior: "smooth" }));
    next.focus({ preventScroll: true });
  });
}

/** 1回分のまとめ（何問正解か・まちがえた骨・今回の骨の日英の一覧）。次にすること */
function summaryScreen(ctx: AppContext, answers: Answer[], choice: Choice, light: (id: string) => void): Promise<"missed" | "more" | "setup"> {
  return until(ctx.signal, (resolve) => {
    const right = answers.filter((answer) => answer.correct).length;
    const wrong = answers.filter((answer) => !answer.correct);
    const row = (answer: Answer) => {
      const term = termById.get(answer.question.id)!;
      return h("li", { class: answer.correct ? "" : "is-missed" },
        h("button", { class: "ost-en-row", type: "button", onClick: () => light(term.id), "aria-label": `${term.ja}を3Dで光らせる` },
          rubyName(term, "ost-en-ja"), h("span", { class: "ost-en-en", lang: "en" }, term.en),
          h("span", { class: "ost-en-dir" }, `${DIR_SHORT[answer.question.dir]}${answer.correct ? "" : "・×"}`)),
        sayButton(term));
    };
    const more = h("button", { class: "primary", type: "button", onClick: () => resolve("more") }, `続けて${choice.size === "all" ? "すべて" : `${choice.size}問`}`);
    ctx.panel.replaceChildren(h("div", { class: "home ost-top ost-en ost-en-summary" },
      h("div", { class: "tab-head" }, h("h2", {}, "結果")),
      h("p", { class: "ost-en-score" }, h("b", {}, String(right)), ` / ${answers.length}問 正解`),
      wrong.length ? h("h3", { class: "list-title" }, "まちがえた骨") : h("p", { class: "muted" }, "全部正解でした。"),
      wrong.length ? h("ul", { class: "home-card ost-en-list" }, ...wrong.map(row)) : "",
      wrong.length ? h("button", { class: "ghost-button", type: "button", onClick: () => resolve("missed") }, `まちがえた骨をもう一度（${wrong.length}問）`) : "",
      h("details", { class: "ost-en-all", open: !wrong.length },
        h("summary", {}, `今回の骨の日本語と英語（${answers.length}語）`),
        h("ul", { class: "home-card ost-en-list" }, ...answers.map(row))),
      h("p", { class: "muted ost-device-note" }, "名前を押すと3Dでその骨が光ります。"),
      h("button", { class: "text-button", type: "button", onClick: () => resolve("setup") }, "範囲・向きを選び直す"),
    ), h("div", { class: "panel-foot" }, more));
    ctx.panel.scrollTop = 0;
    window.scrollTo({ top: 0 });
  });
}
