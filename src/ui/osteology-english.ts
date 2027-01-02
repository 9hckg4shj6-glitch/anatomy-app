import { autoSpeak, canSpeak, speak, stopSpeaking } from "../audio";
import { termById } from "../content";
import { db, nowIso } from "../db";
import { h, onKeys, until, type Child } from "../dom";
import {
  addDays, allTerms, askAgain, choicesFor, choosesEnglish, dayKey, deckById, deckOf, decks, dueTerms, ENGLISH_KEY, freshTerms, glossOf, INTERVALS, isBuilt, itemOf,
  KINDS, knownCount, metCount, missedQuestions, parseRecord, pickPairs, pickRound, pieces, planSession, recordAnswer, SESSION_SIZE, shelves, shownName, STAGE_KNOWN,
  stageOf, tilesFor, usable,
  type Can, type EnDeck, type EnItem, type EnKind, type EnMode, type EnQuestion, type EnRecord, type EnSize, type Session,
} from "../osteology/english";
import { guideOf } from "../osteology/guide";
import { osteologyStage, type OsteologyStage, type StageState } from "../osteology/scene";
import type { AppContext } from "./context";
import { etymLine, rubyName } from "./osteology-lesson";
import { canLook, placeOf } from "./osteology-places";
import { segmented } from "./settings-kit";

/**
 * 日英クイズ（#/osteology/english。docs/骨学の学習.md の「日英クイズ」）。
 * 入口（今日の分・単語帳の一覧）、単語帳（#/osteology/english/<単語帳>。続ける・自分で選んで練習・ペア合わせ・語の一覧）、解く画面。
 * 結果はこのクイズの記録（osteology.english.v1。この端末だけ）にだけ残す。レッスンの進み具合・学んだ語・通常の復習には入れない
 */

const KIND_LABELS: Record<EnKind, string> = { en2ja: "英語→日本語", ja2en: "日本語→英語", listen: "聞いて選ぶ", build: "組み立てる", look: "3Dを見て選ぶ" };
const PROMPTS: Record<EnKind, string> = { en2ja: "日本語では？", ja2en: "英語では？", listen: "聞こえた名前は？", build: "英語の名前を組み立てる", look: "光った所の英語は？" };
const STAGE_LABELS = ["まだ", "会った", "覚えはじめ", "覚えはじめ", "覚えた", "覚えた"];
/** 思い出す時間（選択肢を出すまでの秒数） */
const WAIT = 4;
/** 1つの語を、同じ回の中でもう一度問う数の上限 */
const AGAIN_MAX = 2;
const PAIRS = 5;

interface Answer {
  question: EnQuestion;
  correct: boolean;
  /** 選んだ語（わからない・組み立てる問題では null） */
  picked: string | null;
  /** 組み立てた名前 */
  built?: string;
}

/** 画面をまたいで使うもの */
class Quiz {
  readonly stage: OsteologyStage;
  /** 3Dの頼みの番号（読み込みが後から終わった前の語で、上書きしない） */
  private turn = 0;
  /** いまの回で、音が出せないことにした */
  silent = false;

  constructor(readonly ctx: AppContext, public record: EnRecord, readonly listens: boolean) {
    this.stage = osteologyStage(ctx, "vertebral-column", []);
    ctx.signal.addEventListener("abort", () => { stopSpeaking(); this.stage.clear(); });
    ctx.viewer.onPick = null;
  }

  get can(): Can {
    // 背の低い画面では、3Dと4つの選択肢が一緒に入らないので「3Dを見て選ぶ」を出さない
    return { listen: this.listens && !this.silent, look: (id) => !low() && canLook(id) };
  }

  whole(): void {
    this.turn++;
    void this.stage.apply(WHOLE).catch(failed);
  }

  /** その語を光らせる（名前の札は label のときだけ） */
  async light(id: string, label = true): Promise<void> {
    const mine = ++this.turn;
    try {
      const place = await placeOf(id);
      if (mine !== this.turn || this.ctx.signal.aborted) return;
      await this.stage.apply(place ? { ...place.state, label: label ? place.state.label : null } : WHOLE);
    } catch (error) {
      failed(error);
    }
  }

  /** 保存する（失敗しても続けられる。false を返す） */
  async save(record: EnRecord): Promise<boolean> {
    this.record = record;
    try {
      await db.settings.put({ key: ENGLISH_KEY, value: record, updatedAt: nowIso() });
      return true;
    } catch (error) {
      console.warn("日英クイズ: 記録を保存できませんでした", error);
      return false;
    }
  }
}

const WHOLE: StageState = { scope: "whole", view: "front", glow: [], label: null };
const failed = (error: unknown) => console.warn("日英クイズ: 3Dを出せませんでした", error);

/** 3Dと問題を縦に並べると、4つの選択肢が入らない高さ */
const height = (): number => window.visualViewport?.height ?? window.innerHeight;
const low = (): boolean => height() < 620;
/** 3Dを使わない問いで、3Dをたたんで選択肢と札をみな見せる高さ（スマホの縦。横に並ぶ画面では、たたんでも変わらない） */
const phone = (): boolean => height() < 780;

export async function englishScreen(ctx: AppContext, deckId = ""): Promise<void> {
  ctx.hint("");
  const [row, listens] = await Promise.all([db.settings.get(ENGLISH_KEY), canSpeak({ id: "femur" })]);
  if (ctx.signal.aborted) return;
  const quiz = new Quiz(ctx, parseRecord(row?.value), listens);
  const deck = deckId ? deckById(deckId) : undefined;
  for (;;) {
    quiz.whole();
    // 入口では3Dを使わないのでたたむ。単語帳では語を押すと光る（低い画面では細い帯にして、押すと出す）
    ctx.fold(!deck || (low() && "3Dで見る：一覧で押した語"));
    const run = deck ? await deckScreen(quiz, deck) : await topScreen(quiz);
    await run();
  }
}

function show(ctx: AppContext, body: HTMLElement, foot?: HTMLElement): void {
  ctx.panel.replaceChildren(body, ...(foot ? [h("div", { class: "panel-foot" }, foot)] : []));
  ctx.panel.scrollTop = 0;
  window.scrollTo({ top: 0 });
}

const bar = (value: number, total: number, label: string): HTMLElement =>
  h("span", { class: "ost-en-bar", role: "img", "aria-label": label }, h("span", { style: `width:${total ? (100 * value) / total : 0}%` }));

/** 復習と新しい語の数を言葉に（「復習 8語・新しい語 2語」） */
const sessionText = ({ meet, questions }: Session): string => {
  const review = new Set(questions.map((q) => q.id)).size - meet.length;
  return [review ? `復習 ${review}語` : "", meet.length ? `新しい語 ${meet.length}語` : ""].filter(Boolean).join("・");
};

// ───── 入口 ─────

type Run = () => Promise<void>;

/** 入口。①今日の分 ②まちがえたままの語 ③単語帳（切り替えの帯で1種類ずつ） */
function topScreen(quiz: Quiz): Promise<Run> {
  const { ctx, record } = quiz;
  const all = allTerms();
  const today = dayKey(new Date());
  const due = dueTerms(record, all, today);
  const plan = planAll(quiz);
  const from = plan.meet.length ? deckOf(plan.meet[0]) : undefined;
  const missed = missedQuestions(record, all);
  const started = metCount(record, all) > 0;
  return until(ctx.signal, (resolve) => {
    const start = h("button", { class: "primary", type: "button", onClick: () => resolve(() => learn(quiz, () => planAll(quiz))) }, started ? "はじめる" : "最初の5語をはじめる");
    let shelf = remembered(from?.shelf ?? "bones");
    const note = h("p", { class: "muted ost-shelf-note" });
    const list = h("div", {});
    const render = () => {
      note.textContent = shelves.find((s) => s.id === shelf)!.note;
      const mine = decks.filter((deck) => deck.shelf === shelf);
      const box = (items: EnDeck[]) => h("ul", { class: "home-card home-list ways" }, ...items.map((deck) => deckRow(record, deck, today)));
      const core = mine.filter((deck) => deck.core);
      list.replaceChildren(...(core.length
        ? [h("h3", { class: "list-title" }, "まず覚える"), box(core), moreDecks(mine.filter((deck) => !deck.core))]
        : [box(mine)]));
    };
    /** くわしい単語帳（35冊）はたたんでおく。もう始めているものがあれば開けて出す */
    const moreDecks = (items: EnDeck[]) => h("details", { class: "home-card ost-card ost-folds ost-fold", open: items.some((deck) => metCount(record, deck.terms) > 0) },
      h("summary", {}, h("span", { class: "ost-fold-title" }, "くわしく"), h("span", { class: "ost-fold-count" }, `${items.length}冊`)),
      h("ul", { class: "home-list ways" }, ...items.map((deck) => deckRow(record, deck, today))));
    render();
    show(ctx, h("div", { class: "home ost-top ost-en" },
      h("div", { class: "tab-head" }, h("h2", {}, "日英クイズ")),
      h("p", { class: "muted ost-lead" }, `骨と部位の名前${all.length}語を、日をあけて思い出します。`),
      h("section", { class: "home-card study-next ost-now" },
        h("p", { class: "home-kicker" }, h("span", {}, "今日の分")),
        plan.questions.length
          ? h("p", { class: "ost-now-title" }, sessionText(plan))
          : h("p", { class: "ost-now-title" }, "今日の分は終わりです"),
        from ? h("p", { class: "ost-now-meta" }, `新しい語は「${from.title}」から`) : due.length > SESSION_SIZE ? h("p", { class: "ost-now-meta" }, `復習の日が来た語は、あと${due.length - SESSION_SIZE}語あります`) : "",
        plan.questions.length ? start : h("p", { class: "ost-now-meta" }, nextText(record, all, today))),
      h("div", { class: "ost-en-total" },
        h("span", {}, "覚えた語 ", h("b", {}, String(knownCount(record, all))), ` / ${all.length}`),
        h("span", { class: "muted" }, `会った語 ${metCount(record, all)}`),
        bar(knownCount(record, all), all.length, `覚えた語 ${knownCount(record, all)} / ${all.length}`)),
      missed.length ? h("button", { class: "ghost-button", type: "button", onClick: () => resolve(() => practice(quiz, () => missedQuestions(quiz.record, all).filter((q) => usable(itemOf(q.id)!, q.kind, quiz.can)).slice(0, 20))) },
        `まちがえたままの問題をもう一度（${Math.min(20, missed.length)}問）`) : "",
      h("h3", { class: "list-title ost-pick-title" }, "単語帳を選ぶ"),
      h("div", { class: "ost-shelf" }, segmented("単語帳の種類", shelves.map((s) => ({ value: s.id, label: s.title })), shelf, (value) => { shelf = value; remember(value); render(); })),
      note, list,
      h("details", { class: "ost-en-how" }, h("summary", {}, "覚え方のしくみ"),
        h("p", {}, `新しい語は、まず名前と場所を見てから問います。次の日からは、${INTERVALS.slice(1, 5).join("日・")}日と間をあけて出します。`),
        h("p", {}, "思い出せるたびに、4つから選ぶ → 聞いて選ぶ → 組み立てる → 3Dを見て選ぶ、と手がかりが減ります。まちがえた語は、同じ回の中と次の日にもう一度出ます。"),
        h("p", {}, "会った日のあと、別の日に3回思い出せた語を「覚えた」と数えます。")),
      h("p", { class: "muted ost-device-note" }, "結果は、この端末のこのクイズの中だけに残します。"),
    ));
  });
}

/** 次の復習の予定（「次の復習は あした、5語」） */
function nextText(record: EnRecord, ids: string[], today: string): string {
  const days = ids.flatMap((id) => (stageOf(record, id) ? record.terms[id].due ?? [] : [])).filter((day) => day > today).sort();
  if (!days.length) return "";
  const count = days.filter((day) => day === days[0]).length;
  const [, m, d] = days[0].split("-").map(Number);
  return `次の復習は${days[0] === addDays(today, 1) ? "あした" : `${m}月${d}日`}、${count}語`;
}

const SHELF_KEY = "osteology.english.shelf";
/** 前に選んだ帯（このタブを開いている間だけ） */
function remembered(fallback: string): string {
  try {
    const value = sessionStorage.getItem(SHELF_KEY);
    return shelves.some((s) => s.id === value) ? value! : fallback;
  } catch { return fallback; }
}
function remember(value: string): void {
  try { sessionStorage.setItem(SHELF_KEY, value); } catch { /* 覚えられなくても選べる */ }
}

function deckRow(record: EnRecord, deck: EnDeck, today: string): HTMLElement {
  const known = knownCount(record, deck.terms);
  const due = dueTerms(record, deck.terms, today).length;
  return h("li", {}, h("a", { class: "home-item ost-en-deck", href: `#/osteology/english/${deck.id}` },
    h("span", { class: "home-item-text" },
      h("span", { class: "home-item-title" }, deck.title),
      h("span", { class: "home-item-sub" }, deck.lead),
      bar(known, deck.terms.length, `覚えた語 ${known} / ${deck.terms.length}`)),
    h("span", { class: "home-item-meta" }, known === deck.terms.length ? "覚えた" : due ? `復習 ${due}` : `${known} / ${deck.terms.length}`)));
}

// ───── 単語帳 ─────

function deckScreen(quiz: Quiz, deck: EnDeck): Promise<Run> {
  const { ctx, record } = quiz;
  const ids = deck.terms;
  const today = dayKey(new Date());
  const plan = planDeck(quiz, ids);
  const middle = metCount(record, ids) - knownCount(record, ids);
  return until(ctx.signal, (resolve) => {
    const lesson = deck.shelf === "lesson";
    const go = h("button", { class: "primary", type: "button", onClick: () => resolve(async () => {
      if (!lesson) await quiz.save({ ...quiz.record, deck: deck.id });
      await learn(quiz, () => planDeck(quiz, ids));
    }) }, `${metCount(record, ids) ? "続ける" : "はじめる"}（${sessionText(plan)}）`);

    // 自分で選んで練習
    let mode: EnMode = record.last?.mode ?? "mix";
    let size: EnSize = record.last?.size ?? 10;
    const modes: EnMode[] = ["mix", ...KINDS.filter((kind) => ids.some((id) => usable(itemOf(id)!, kind, quiz.can)))];
    if (!modes.includes(mode)) mode = "mix";
    const free = h("button", { class: "ghost-button", type: "button", onClick: () => resolve(async () => {
      await quiz.save({ ...quiz.record, last: { mode, size } });
      await practice(quiz, () => pickRound(quiz.record, ids, mode, size, quiz.can));
    }) });
    const refresh = () => {
      for (const [value, chip] of modeChips) press(chip, value === mode);
      for (const [value, chip] of sizeChips) press(chip, value === size);
      free.textContent = `練習する（${pickRound(record, ids, mode, size, quiz.can).length}問）`;
    };
    const chip = (text: string, set: () => void) => h("button", { class: "chip", type: "button", onClick: () => { set(); refresh(); } }, text);
    const modeChips = modes.map((value) => [value, chip(value === "mix" ? "まぜる" : KIND_LABELS[value], () => { mode = value; })] as const);
    const sizeChips = ([10, "all"] as EnSize[]).map((value) => [value, chip(value === "all" ? "すべて" : "10問", () => { size = value; })] as const);
    const field = (label: string, chips: HTMLElement[]) => h("div", { class: "ost-en-field", role: "group", "aria-label": label }, h("p", { class: "ost-en-label" }, label), h("div", { class: "chip-list" }, ...chips));
    refresh();
    const wait = h("input", { type: "checkbox", checked: !record.quick, onChange: () => void quiz.save({ ...quiz.record, quick: !wait.checked || undefined }) }) as HTMLInputElement;

    show(ctx, h("div", { class: "home ost-top ost-en" },
      h("div", { class: "tab-head" }, h("h2", {}, deck.title)),
      h("p", { class: "muted" }, `${deck.lead}・${ids.length}語`),
      h("div", { class: "ost-en-total" },
        h("span", {}, "覚えた ", h("b", {}, String(knownCount(record, ids))), ` / ${ids.length}`),
        h("span", { class: "muted" }, `覚えはじめ ${middle}・まだ ${ids.length - metCount(record, ids)}`),
        bar(knownCount(record, ids), ids.length, "")),
      plan.questions.length ? "" : h("p", { class: "muted" }, `この単語帳の今日の分は終わりです。${nextText(record, ids, today)}`),
      h("details", { class: "ost-en-free" }, h("summary", {}, "自分で選んで練習"),
        field("問い方", modeChips.map(([, el]) => el)),
        field("問題の数", sizeChips.map(([, el]) => el)),
        h("label", { class: "ost-en-wait" }, wait, `思い出してから選ぶ（選択肢を${WAIT}秒あとに出す）`),
        free),
      ids.length >= PAIRS ? h("button", { class: "ghost-button", type: "button", onClick: () => resolve(() => pairs(quiz, ids)) }, "ペア合わせ（日本語と英語を結ぶ）") : "",
      wordList(quiz, ids),
      lesson ? h("a", { class: "text-button", href: `#/osteology/lesson/${deck.id.slice("lesson-".length)}` }, "このレッスンへ戻る") : "",
      h("a", { class: "text-button", href: "#/osteology/english" }, "日英クイズの入口へ"),
    ), plan.questions.length ? go : undefined);
  });
}

const press = (chip: HTMLElement, on: boolean) => {
  chip.classList.toggle("on", on);
  chip.setAttribute("aria-pressed", String(on));
};

/** 語の一覧。どちらかの言葉をかくすと、行を押したときに出る（赤いシートで隠して覚えるのと同じ） */
function wordList(quiz: Quiz, ids: string[]): HTMLElement {
  const list = h("ul", { class: "home-card ost-en-list" });
  list.append(...ids.flatMap((id) => {
    const item = itemOf(id);
    if (!item) return [];
    const stage = stageOf(quiz.record, id);
    const row = h("button", { class: "ost-en-row", type: "button", onClick: () => { row.classList.toggle("is-open"); void quiz.light(id); } },
      rubyName(item, "ost-en-ja"), h("span", { class: "ost-en-en", lang: "en" }, item.en),
      h("span", { class: `ost-en-stage is-${stage >= STAGE_KNOWN ? "known" : stage ? "met" : "new"}` }, STAGE_LABELS[stage]));
    return [h("li", {}, row, sayButton(item))];
  }));
  type Cover = "none" | "ja" | "en";
  const cover = segmented<Cover>("隠す言葉", [{ value: "none", label: "両方見る" }, { value: "ja", label: "日本語を隠す" }, { value: "en", label: "英語を隠す" }], "none", (value) => {
    list.dataset.cover = value;
    list.querySelectorAll(".is-open").forEach((row) => row.classList.remove("is-open"));
  });
  return h("section", {}, h("h3", { class: "list-title" }, "語の一覧"), cover, h("p", { class: "muted ost-device-note" }, "押すと3Dで光ります。隠した言葉も、押すと出ます。"), list);
}

// ───── 名前の部品 ─────

/** 英語の発音を聞くボタン（聞けない端末・語では隠す） */
function sayButton(item: EnItem): HTMLElement {
  const button = h("button", { class: "speak", type: "button", "aria-label": `${item.en}の発音を聞く`, hidden: true, onClick: () => { stopSpeaking(); void speak(item); } }, h("span", { "aria-hidden": "true" }, "🔊"));
  void canSpeak(item).then((ok) => { button.hidden = !ok; });
  return button;
}

/** 日本語と英語の名前の組（ふりがな・英語・発音） */
const pairLine = (item: EnItem, className = ""): HTMLElement => h("div", { class: `ost-en-pair ${className}` },
  rubyName(item, "ost-en-ja"), h("span", { class: "ost-en-eq", "aria-hidden": "true" }, "＝"), h("span", { class: "ost-en-en", lang: "en" }, item.en), sayButton(item));

/** 名前の読み解き（英語の単語ごとの意味。部品なら意味と例）と語源 */
function explain(item: EnItem): Child[] {
  const term = termById.get(item.id);
  const gloss = glossOf(item);
  const example = (id: string) => { const other = itemOf(id)!; return h("li", {}, other.ja, " ", h("span", { lang: "en" }, other.en)); };
  return [
    item.part ? h("p", { class: "ost-en-meaning" }, item.part.meaning) : "",
    gloss.length ? h("ul", { class: "ost-en-gloss", "aria-label": "英語の名前の部品" }, ...gloss.map(({ word, meaning }) => h("li", {}, h("span", { lang: "en" }, word), h("span", {}, meaning)))) : "",
    item.part ? h("ul", { class: "ost-en-examples", "aria-label": "この部品の入った名前" }, ...item.part.instances.map(example)) : "",
    item.part?.note ? h("p", { class: "muted" }, item.part.note) : "",
    term ? etymLine(term) : "",
  ];
}

// ───── 解く ─────

/** 今日の分（全部の単語帳から。新しい語は今の単語帳から順に） */
const planAll = ({ record, can }: Quiz): Session => planSession(record, dueTerms(record, allTerms(), dayKey(new Date())), freshTerms(record), can);
/** 1つの単語帳の今日の分 */
const planDeck = ({ record, can }: Quiz, ids: string[]): Session =>
  planSession(record, dueTerms(record, ids, dayKey(new Date())), ids.filter((id) => !stageOf(record, id)), can);

/** 今日の分を続ける（終わりの画面で「続ける」を選ぶ間くり返す） */
async function learn(quiz: Quiz, plan: () => Session): Promise<void> {
  for (;;) {
    const before = quiz.record;
    const session = plan();
    if (!session.questions.length) return;
    const answers = await playing(quiz, async () => {
      for (const [i, id] of session.meet.entries()) if (!(await meetCard(quiz, id, i, session.meet.length))) return null;
      return round(quiz, session.questions, true, new Set(session.meet));
    });
    if (!answers || !(await summary(quiz, answers, before, plan()))) return;
  }
}

/** 自分で選んだ練習・まちがえたままの問題（同じ回の中でのもう一度は無い。予定の前に正解しても段は上がらない） */
async function practice(quiz: Quiz, pick: () => EnQuestion[]): Promise<void> {
  let questions = pick();
  while (questions.length) {
    const before = quiz.record;
    const answers = await playing(quiz, () => round(quiz, questions, false, new Set()));
    const next = answers && await summary(quiz, answers, before, null);
    if (!next) return;
    questions = next === "missed" ? answers.filter((answer) => !answer.correct).map((answer) => answer.question) : pick();
  }
}

/** 解いている間は、下のタブを隠す */
async function playing<T>({ ctx }: Quiz, run: () => Promise<T>): Promise<T> {
  document.body.classList.add("no-tabs");
  const off = () => document.body.classList.remove("no-tabs");
  ctx.signal.addEventListener("abort", off, { once: true });
  try {
    return await run();
  } finally {
    off();
    stopSpeaking();
    if (!ctx.signal.aborted) ctx.fold(false);
  }
}

function head(where: string, done: number, total: number, onQuit: () => void): HTMLElement {
  return h("div", { class: "ost-en-head" },
    h("span", { class: "ost-en-where" }, where), bar(done, total, `${total}のうち${done}まで進んだ`),
    h("button", { class: "text-button ost-en-quit", type: "button", onClick: onQuit }, "やめる"));
}

/** 新しい語を見る（名前・部品の意味・場所）。やめたら false */
function meetCard(quiz: Quiz, id: string, i: number, total: number): Promise<boolean> {
  const { ctx } = quiz;
  const item = itemOf(id)!;
  const term = termById.get(id);
  void quiz.light(id);
  autoSpeak(item);
  return until(ctx.signal, (resolve) => {
    const local = new AbortController();
    const done = (value: boolean) => { local.abort(); resolve(value); };
    const next = h("button", { class: "primary", type: "button", onClick: () => done(true) }, i === total - 1 ? "問題へ" : "次の語へ");
    onKeys(local.signal, (key) => (key === "Enter" || key === " ") && (done(true), true));
    ctx.signal.addEventListener("abort", () => local.abort(), { once: true, signal: local.signal });
    show(ctx, h("div", { class: "ost-en ost-en-ask" },
      head(`新しい語 ${i + 1} / ${total}`, i, total, () => done(false)),
      rubyName(item, "prompt-ja"),
      h("p", { class: "prompt-en", lang: "en" }, item.en, " ", sayButton(item)),
      ...explain(item),
      guideOf(id) ? h("p", { class: "muted" }, guideOf(id)!.where) : term?.kanji ? h("p", { class: "muted" }, `漢字の意味：${term.kanji}`) : "",
    ), next);
    next.focus({ preventScroll: true });
  });
}

/**
 * 1回分を解く。答えた結果の並びを返す（途中でやめたら null）。1問ごとに保存する（やめても、それまでの答えは残る）。
 * learning なら、まちがえた語を同じ回の中でもう一度問う
 */
async function round(quiz: Quiz, questions: EnQuestion[], learning: boolean, fresh: Set<string>): Promise<Answer[] | null> {
  const { ctx } = quiz;
  const answers: Answer[] = [];
  const repeats = new Map<string, number>();
  let rest = [...questions];
  while (rest.length) {
    let question = rest[0];
    rest = rest.slice(1);
    const item = itemOf(question.id)!;
    if (question.kind === "look" && !(await placeOf(item.id).catch(() => null))?.exact) question = { ...question, kind: "ja2en" };
    if (!usable(item, question.kind, quiz.can)) question = { ...question, kind: question.kind === "listen" ? "en2ja" : "ja2en" };
    if (ctx.signal.aborted) return null;
    if (question.kind === "look") {
      ctx.fold(false);
      void quiz.light(item.id, false);
    } else {
      quiz.whole();
      // 3Dを使わない問いでは、スマホで3Dをたたんで選択肢をみな見せ、答えたら開いて光らせる
      if (phone()) ctx.fold(true);
    }
    const total = answers.length + 1 + rest.length;
    const where = `${answers.length + 1} / ${total}`;
    const quick = !!quiz.record.quick || fresh.has(item.id);
    let got = await (question.kind === "build" ? askBuild(quiz, question, where, answers.length, total) : askChoice(quiz, question, where, answers.length, total, quick));
    if (got === "silent") {
      // 電車の中などで聞けないとき。この回の残りも、聞く問題を読む問題に替える
      quiz.silent = true;
      got = await askChoice(quiz, { ...question, kind: "en2ja" }, where, answers.length, total, quick);
    }
    ctx.fold(false);
    if (!got || got === "silent") return null;
    const answer: Answer = got;
    answers.push(answer);
    void quiz.light(item.id);
    const saved = await quiz.save(recordAnswer(quiz.record, answer.question, answer.correct, new Date()));
    const count = repeats.get(item.id) ?? 0;
    const again = learning && !answer.correct && count < AGAIN_MAX;
    if (again) {
      repeats.set(item.id, count + 1);
      rest = askAgain(rest, answer.question);
    }
    if (!(await showAnswer(quiz, answer, saved, !rest.length, again))) return null;
  }
  return answers;
}

/** 4つから選ぶ（英語→日本語・日本語→英語・聞いて選ぶ・3Dを見て選ぶ）。まず思い出す時間をとってから選択肢を出す */
function askChoice(quiz: Quiz, question: EnQuestion, where: string, done: number, total: number, quick: boolean): Promise<Answer | "silent" | null> {
  const { ctx } = quiz;
  const { kind } = question;
  const item = itemOf(question.id)!;
  const english = choosesEnglish(kind);
  return until(ctx.signal, (resolve) => {
    const local = new AbortController();
    const finish = (value: Answer | "silent" | null) => { local.abort(); clearTimeout(timer); stopSpeaking(); resolve(value); };
    const pick = (id: string | null) => finish({ question, correct: id === question.id, picked: id });
    const buttons = choicesFor(question).map((id) => h("button", {
      class: "choice", type: "button", lang: english ? "en" : undefined, "data-id": id, onClick: () => pick(id),
    }, shownName(itemOf(id)!, kind)));
    const choices = h("div", { class: "choices" }, ...buttons);
    const open = () => { choices.classList.remove("is-waiting"); cover.remove(); clearTimeout(timer); };
    const cover = h("button", { class: "ost-en-cover", type: "button", onClick: open }, h("b", {}, "先に思い出してみる"), h("span", {}, "押すと選択肢が出ます"));
    const waiting = !quick;
    if (waiting) choices.classList.add("is-waiting");
    const timer = waiting ? window.setTimeout(open, WAIT * 1000) : 0;
    onKeys(local.signal, (key) => {
      if (choices.classList.contains("is-waiting")) {
        if (key !== "Enter" && key !== " ") return false;
        open();
        return true;
      }
      const n = Number(key);
      if (!Number.isInteger(n) || n < 1 || n > buttons.length) return false;
      buttons[n - 1].click();
      return true;
    });
    ctx.signal.addEventListener("abort", () => { local.abort(); clearTimeout(timer); }, { once: true, signal: local.signal });
    const prompt: Child[] = kind === "ja2en" ? [rubyName(item, "prompt-ja")]
      : kind === "en2ja" ? [h("p", { class: "prompt-en", lang: "en" }, item.en, " ", sayButton(item))]
        : kind === "listen" ? [h("button", { class: "ghost-button ost-en-listen", type: "button", onClick: () => { stopSpeaking(); void speak(item); } }, h("span", { "aria-hidden": "true" }, "🔊"), " もう一度聞く")] : [];
    show(ctx, h("div", { class: "ost-en ost-en-ask" },
      head(where, done, total, () => finish(null)),
      ...prompt,
      h("p", { class: "prompt" }, PROMPTS[kind]),
      h("div", { class: "ost-en-choices" }, choices, waiting ? cover : ""),
      h("div", { class: "ost-en-side" },
        h("button", { class: "text-button", type: "button", onClick: () => pick(null) }, "わからない"),
        kind === "listen" ? h("button", { class: "text-button", type: "button", onClick: () => finish("silent") }, "いまは聞けない") : ""),
    ));
    if (kind === "listen") void speak(item);
  });
}

/** 英語の名前を、札を順に押して組み立てる（打ちこまない。置いた札は押すと戻る） */
function askBuild({ ctx }: Quiz, question: EnQuestion, where: string, done: number, total: number): Promise<Answer | null> {
  const item = itemOf(question.id)!;
  const need = pieces(item)!.length;
  const spaced = item.en.includes(" ");
  return until(ctx.signal, (resolve) => {
    const picked: number[] = [];
    const tiles = tilesFor(item);
    const slots = h("div", { class: "ost-en-slots", "aria-live": "polite", lang: "en" });
    const text = () => picked.map((i) => tiles[i]).join(spaced ? " " : "");
    const finish = (known: boolean) => resolve({ question, correct: known && isBuilt(item, picked.map((i) => tiles[i])), picked: null, ...(known ? { built: text() } : {}) });
    const check = h("button", { class: "primary", type: "button", onClick: () => finish(true) }, "答え合わせ");
    const buttons = tiles.map((tile, i) => h("button", { class: "ost-en-tile", type: "button", lang: "en", onClick: () => { picked.push(i); render(); } }, tile));
    const render = () => {
      slots.replaceChildren(...(picked.length ? picked.map((i, at) => h("button", { class: "ost-en-tile", type: "button", "aria-label": `${tiles[i]}を戻す`, onClick: () => { picked.splice(at, 1); render(); } }, tiles[i]))
        : [h("span", { class: "muted", lang: "ja" }, `${need}枚を順に押す`)]));
      buttons.forEach((button, i) => { button.disabled = picked.includes(i); });
      check.disabled = !picked.length;
    };
    render();
    show(ctx, h("div", { class: "ost-en ost-en-ask" },
      head(where, done, total, () => resolve(null)),
      rubyName(item, "prompt-ja"),
      h("p", { class: "prompt" }, PROMPTS.build),
      slots,
      h("div", { class: "ost-en-tiles" }, ...buttons),
      h("div", { class: "ost-en-side" }, h("button", { class: "text-button", type: "button", onClick: () => finish(false) }, "わからない")),
    ), check);
  });
}

/**
 * 答えの欄を見える所まで送る。スマホでは3Dが上に留まり下に「次へ」の帯があるので、その間に置く。
 * 入り切らないときは欄の頭（正解／ちがいます）を3Dのすぐ下にそろえる
 */
function showBox(box: HTMLElement): void {
  const panel = box.closest<HTMLElement>(".panel");
  if (!box.isConnected || !panel) return;
  const inPanel = panel.scrollHeight > panel.clientHeight && getComputedStyle(panel).overflowY !== "visible";
  const frame = panel.getBoundingClientRect();
  const foot = panel.querySelector(".panel-foot")?.getBoundingClientRect();
  const covers = [document.getElementById("stage"), document.querySelector(".splitter")].map((e) => e?.getBoundingClientRect().bottom ?? 0);
  const top = 8 + (inPanel ? 0 : Math.max(...covers));
  const bottom = 8 + (foot?.height ?? 0);
  box.style.scrollMargin = `${top}px 0 ${bottom}px`;
  const room = (inPanel ? frame.height : innerHeight) - top - bottom;
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  box.scrollIntoView({ block: box.offsetHeight > room ? "start" : "nearest", behavior: still ? "auto" : "smooth" });
}

/** 答え合わせ（印・日英の組・選んだ名前・名前の読み解き）。次へ進むなら true、やめたら false */
function showAnswer({ ctx }: Quiz, answer: Answer, saved: boolean, last: boolean, again: boolean): Promise<boolean> {
  const item = itemOf(answer.question.id)!;
  const picked = answer.picked && !answer.correct ? itemOf(answer.picked) : undefined;
  autoSpeak(item);
  return until(ctx.signal, (resolve) => {
    const local = new AbortController();
    const done = (value: boolean) => { local.abort(); stopSpeaking(); resolve(value); };
    const panel = ctx.panel.querySelector<HTMLElement>(".ost-en-ask")!;
    // 選択肢は残して、正解と選んだ名前に印を付ける（押せないようにする）
    panel.querySelector(".ost-en-cover")?.remove();
    panel.querySelector(".is-waiting")?.classList.remove("is-waiting");
    for (const button of panel.querySelectorAll<HTMLButtonElement>(".choice, .ost-en-tile")) button.disabled = true;
    for (const button of panel.querySelectorAll<HTMLButtonElement>(".choice")) {
      if (button.dataset.id === item.id) button.classList.add("right");
      else if (button.dataset.id === answer.picked) button.classList.add("wrong");
    }
    panel.querySelector(".ost-en-side")?.remove();
    panel.querySelector(".ost-en-tiles")?.remove();
    const next = h("button", { class: "primary", type: "button", onClick: () => done(true) }, last ? "結果を見る" : "次へ");
    onKeys(local.signal, (key) => (key === "Enter" || key === " ") && (done(true), true));
    ctx.signal.addEventListener("abort", () => local.abort(), { once: true, signal: local.signal });
    const box = h("div", { class: "ost-en-answer" },
      h("div", { class: `result ${answer.correct ? "ok" : "ng"}`, role: "status" }, answer.correct ? "正解" : answer.picked || answer.built ? "ちがいます" : "答えを見て覚えましょう"),
      pairLine(item, "is-right"),
      // まちがえたら、選んだ名前が何の名前かも日英で（別の名前を、その場所と結んで覚え直せる）
      picked ? h("p", { class: "ost-en-picked-note" }, "選んだのは、この名前：") : "",
      picked ? pairLine(picked, "is-picked") : "",
      ...explain(item),
      again ? h("p", { class: "muted" }, "この語は、このあともう一度出ます。") : "",
      saved ? "" : h("p", { class: "muted" }, "この答えは保存できませんでした（続けて解けます）。"),
    );
    panel.querySelector(".ost-en-quit")?.addEventListener("click", () => done(false), { once: true });
    panel.append(box);
    ctx.panel.querySelector(".panel-foot")?.remove();
    ctx.panel.append(h("div", { class: "panel-foot" }, next));
    requestAnimationFrame(() => showBox(box));
    next.focus({ preventScroll: true });
  });
}

/** 1回分のまとめ（はじめの答えの正解数・覚えた語・まちがえた語・今回の語の一覧）。続けるなら more、終えるなら null。more は今日の分の続き（自分で選んだ練習では null） */
function summary(quiz: Quiz, answers: Answer[], before: EnRecord, more: Session | null): Promise<"more" | "missed" | null> {
  const { ctx, record } = quiz;
  const first = answers.filter((answer) => !answer.question.again);
  const right = first.filter((answer) => answer.correct).length;
  const seen = [...new Set(answers.map((answer) => answer.question.id))];
  const wrong = seen.filter((id) => first.some((answer) => answer.question.id === id && !answer.correct));
  const known = seen.filter((id) => stageOf(record, id) >= STAGE_KNOWN && stageOf(before, id) < STAGE_KNOWN);
  const met = seen.filter((id) => !stageOf(before, id));
  return until(ctx.signal, (resolve) => {
    const row = (id: string) => {
      const item = itemOf(id)!;
      return h("li", { class: wrong.includes(id) ? "is-missed" : "" },
        h("button", { class: "ost-en-row", type: "button", onClick: () => void quiz.light(id), "aria-label": `${item.ja}を3Dで光らせる` },
          rubyName(item, "ost-en-ja"), h("span", { class: "ost-en-en", lang: "en" }, item.en)),
        sayButton(item));
    };
    const back = h("button", { class: "ghost-button", type: "button", onClick: () => resolve(null) }, "ここで終える");
    const go = more ? (more.questions.length ? h("button", { class: "primary", type: "button", onClick: () => resolve("more") }, `続ける（${sessionText(more)}）`) : null)
      : h("button", { class: "primary", type: "button", onClick: () => resolve("more") }, "続けて練習する");
    show(ctx, h("div", { class: "home ost-top ost-en ost-en-summary" },
      h("div", { class: "tab-head" }, h("h2", {}, "結果")),
      h("p", { class: "ost-en-score" }, h("b", {}, String(right)), ` / ${first.length}問 正解`),
      known.length ? h("p", { class: "ost-en-gain" }, `新しく「覚えた」になった語：${known.map((id) => itemOf(id)!.ja).join("・")}`) : "",
      met.length ? h("p", { class: "muted" }, `はじめて会った語 ${met.length}語。あした、もう一度出ます。`) : "",
      wrong.length ? h("h3", { class: "list-title" }, "まちがえた語") : h("p", { class: "muted" }, "全部正解でした。"),
      wrong.length ? h("ul", { class: "home-card ost-en-list" }, ...wrong.map(row)) : "",
      wrong.length && !more ? h("button", { class: "ghost-button", type: "button", onClick: () => resolve("missed") }, `まちがえた問題をもう一度（${first.length - right}問）`) : "",
      h("details", { class: "ost-en-all", open: !wrong.length },
        h("summary", {}, `今回の語の日本語と英語（${seen.length}語）`),
        h("ul", { class: "home-card ost-en-list" }, ...seen.map(row))),
      h("p", { class: "muted ost-device-note" }, "名前を押すと3Dで光ります。"),
      go ? back : "",
    ), go ?? h("button", { class: "primary", type: "button", onClick: () => resolve(null) }, "終わる"));
  });
}

// ───── ペア合わせ ─────

/** 日本語と英語を結ぶ（5組ずつ2面）。時間は計らず、記録にも入れない */
async function pairs(quiz: Quiz, ids: string[]): Promise<void> {
  for (;;) {
    const chosen = pickPairs(ids, PAIRS * 2);
    const boards = [chosen.slice(0, PAIRS), chosen.slice(PAIRS)].filter((board) => board.length > 1);
    let misses = 0;
    const finished = await playing(quiz, async () => {
      if (phone()) quiz.ctx.fold(true);
      for (const [i, board] of boards.entries()) {
        const got = await pairBoard(quiz, board, i, boards.length);
        if (got === null) return false;
        misses += got;
      }
      return true;
    });
    if (!finished) return;
    const again = await until<boolean>(quiz.ctx.signal, (resolve) => show(quiz.ctx, h("div", { class: "home ost-top ost-en" },
      h("div", { class: "tab-head" }, h("h2", {}, "ペア合わせ")),
      h("p", { class: "ost-en-score" }, h("b", {}, String(boards.flat().length)), "組 できました"),
      h("p", { class: "muted" }, misses ? `まちがえた数 ${misses}` : "1度もまちがえませんでした。"),
      h("ul", { class: "home-card ost-en-list" }, ...boards.flat().map((id) => { const item = itemOf(id)!; return h("li", {}, h("button", { class: "ost-en-row", type: "button", onClick: () => void quiz.light(id) }, rubyName(item, "ost-en-ja"), h("span", { class: "ost-en-en", lang: "en" }, item.en)), sayButton(item)); })),
      h("button", { class: "ghost-button", type: "button", onClick: () => resolve(false) }, "単語帳へ戻る"),
    ), h("button", { class: "primary", type: "button", onClick: () => resolve(true) }, "もう一度")));
    if (!again) return;
  }
}

/** 1面。まちがえた数を返す（やめたら null） */
function pairBoard(quiz: Quiz, board: string[], i: number, total: number): Promise<number | null> {
  const { ctx } = quiz;
  return until(ctx.signal, (resolve) => {
    let chosen: HTMLButtonElement | null = null;
    let left = board.length;
    let misses = 0;
    const tap = (button: HTMLButtonElement) => {
      const { id, side } = button.dataset as { id: string; side: string };
      if (side === "en") { stopSpeaking(); autoSpeak(itemOf(id)!); }
      if (!chosen || chosen.dataset.side === side) {
        chosen?.setAttribute("aria-pressed", "false");
        chosen = chosen === button ? null : button;
        chosen?.setAttribute("aria-pressed", "true");
        return;
      }
      const other = chosen;
      chosen = null;
      other.setAttribute("aria-pressed", "false");
      if (other.dataset.id === id) {
        for (const done of [button, other]) { done.disabled = true; done.classList.add("is-done"); }
        void quiz.light(id);
        if (!--left) window.setTimeout(() => resolve(misses), 700);
        return;
      }
      misses++;
      for (const bad of [button, other]) {
        bad.classList.add("is-bad");
        window.setTimeout(() => bad.classList.remove("is-bad"), 500);
      }
    };
    const column = (side: "ja" | "en") => h("div", { class: "ost-en-column" }, ...pickPairs(board, board.length).map((id) => {
      const button = h("button", { class: "ost-en-card", type: "button", lang: side === "en" ? "en" : undefined, "aria-pressed": "false", "data-id": id, "data-side": side, onClick: () => tap(button) }, itemOf(id)![side]);
      return button;
    }));
    show(ctx, h("div", { class: "ost-en ost-en-ask" },
      head(`ペア合わせ ${i + 1} / ${total}`, i, total, () => resolve(null)),
      h("p", { class: "prompt" }, "同じ名前どうしを結ぶ"),
      h("div", { class: "ost-en-board" }, column("ja"), column("en"))));
  });
}
