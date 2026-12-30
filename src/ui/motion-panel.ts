import { h, type Child } from "../dom";
import type { AppContext } from "./context";
import type { MotionCaption } from "./motion-caption";
import { modeSwitch, type MotionItem } from "./motions";
import { segmented } from "./settings-kit";

/**
 * 動きの図鑑の臓器の模型（心臓の拍動・刺激伝導系・呼吸・肺循環と体循環・骨格筋の収縮・胎児循環・嚥下）の欄の形
 * （docs/動きの図鑑.md「見やすく・操作しやすく」）。
 *
 * - 操作は3Dの下の字幕の1か所（▶ ‹ › と区分の帯・1つずつ／続けて・速さ）。欄には再生のボタンを置かない
 * - 欄は3つのタブ: 見る（今の時期のカード・グラフ）／覚える（学ぶこと・流れ・覚えること・確かめる）／見方・資料
 * - 字幕は「時期の名前＋ここを見る」、欄のカードは「何が起きる」、「なぜ」は押すと開く（同じ説明を2か所に出さない）
 * - 3Dの札は、ふだんは大事な所だけ（今の時期で光らせる札・部屋・弁・番号・1滴など）
 */

/** 3Dの名前の札の出し方。key: 大事な所だけ（ふだん）・all: すべて・none: 出さない */
export type NamesMode = "key" | "all" | "none";

/** 札の出し方・開いているタブは、アプリを開いている間だけ覚える（速さ・1つずつと同じ） */
const remembered: { names: NamesMode } = { names: "key" };

const NAMES: { value: NamesMode; label: string }[] = [
  { value: "key", label: "大事な所だけ" },
  { value: "all", label: "すべて" },
  { value: "none", label: "出さない" },
];

type Tab = "see" | "learn" | "more";
/** 最後に開いていた欄 */
let lastTab: Tab = "see";
const TABS: { value: Tab; label: string }[] = [
  { value: "see", label: "見る" },
  { value: "learn", label: "覚える" },
  { value: "more", label: "見方・資料" },
];

/** 「なぜ」（押すと開く）。開いたかどうかは時期が変わっても残す */
export function whyBox(): { element: HTMLElement; set: (text: string | undefined) => void } {
  const body = h("p", {});
  const element = h("details", { class: "motion-why-box" }, h("summary", {}, "なぜ？"), body);
  return {
    element,
    set: (text) => {
      body.textContent = text ?? "";
      element.hidden = !text;
    },
  };
}

export interface OrganPanelSpec {
  title: string;
  en: string;
  /** 「わかりやすい模型／実際の形」を選べる動き（心臓の拍動・刺激伝導系・呼吸・肺循環と体循環） */
  item?: MotionItem;
  /** 今の時期のカードの中（名前・何が起きる・なぜ・弁の開閉など） */
  now: Child[];
  /** 見る: カードの下（番号つきの動きの一覧・見せ方の選択・グラフなど） */
  see: Child[];
  goals: string[];
  /** 覚える: 流れ（区分の一覧。押すとそこへ） */
  flowTitle: string;
  flow: HTMLElement;
  points: string[];
  check: HTMLElement;
  /** 見方・資料: 見る向き（ボタンの並び） */
  views: HTMLElement;
  /** 見方・資料: 札のほかの出す・出さない（血液の粒・心音・肋骨など） */
  toggles?: Child[];
  /** 1周の長さの呼び名（「1拍」）。字幕の速さの言葉に、今の速さでの長さを添える */
  period: () => number;
  unit?: string;
  /** この模型について（何の模型か・色の意味） */
  about: string;
  /** 見方・資料: 数値・関係する語・リンク・出典など */
  more: Child[];
}

/** 見る のタブに置く選択（見せ方を変える）。何を選ぶかの小さな見出しをつける */
export function choice<T>(label: string, options: { value: T; label: string }[], current: T, onPick: (value: T) => void): HTMLElement {
  return h("div", { class: "motion-switch motion-choice" }, h("span", { class: "motion-choice-label" }, label), segmented(label, options, current, onPick));
}

/** タップした所の名前（図鑑へ）。何もタップしていない間は出さない */
export function pickedBox(): HTMLElement {
  return h("p", { class: "motion-picked" });
}

/**
 * 欄を組み立てる。picked はタップした所の名前の欄（タブの上。タップするまで空）
 */
export function organPanel(ctx: AppContext, caption: MotionCaption, spec: OrganPanelSpec, picked: HTMLElement): void {
  // 字幕は名前と「ここを見る」だけ（何が起きるかは欄のカードに）
  caption.element.classList.add("compact");
  // 1つずつ／続けてと速さは ▶ のすぐ近く（字幕の下の行）に
  caption.addModes(spec.period, spec.unit);
  setNames(remembered.names);
  ctx.signal.addEventListener("abort", () => setNames(null), { once: true });

  const panes: Record<Tab, HTMLElement> = {
    see: h("div", { class: "motion-pane" },
      h("div", { class: "motion-now" }, ...spec.now),
      ...spec.see,
      h("p", { class: "motion-pane-next muted" }, "時期の順と覚えることは「覚える」に。"),
    ),
    learn: h("div", { class: "motion-pane" },
      h("section", { class: "motion-goals", "aria-label": "この動きで学ぶこと" }, h("h3", {}, "この動きで学ぶこと"), h("ol", {}, ...spec.goals.map((goal) => h("li", {}, goal)))),
      h("h3", { class: "list-title" }, spec.flowTitle),
      spec.flow,
      h("h3", { class: "list-title" }, "覚えること"),
      h("ul", { class: "motion-points" }, ...spec.points.map((point) => h("li", {}, point))),
      h("h3", { class: "list-title" }, "確かめる"),
      spec.check,
    ),
    more: h("div", { class: "motion-pane" },
      h("h3", { class: "list-title" }, "見る向き"),
      spec.views,
      h("h3", { class: "list-title" }, "名前の札"),
      h("div", { class: "motion-switch" }, segmented("名前の札", NAMES, remembered.names, (value) => {
        remembered.names = value;
        setNames(value);
      })),
      h("p", { class: "home-note" }, "大事な所だけ: 今の時期で見る所（黄色の縁）と、部屋・弁などの目印だけ。ほかの所は、模型をタップすると名前が出ます。"),
      ...(spec.toggles ?? []),
      spec.item ? h("h3", { class: "list-title" }, "形") : "",
      spec.item ? modeSwitch(spec.item, false) : "",
      h("h3", { class: "list-title" }, "この模型について"),
      h("p", { class: "motion-lead" }, spec.about),
      ...spec.more,
    ),
  };
  // 「5問に挑戦」を押したら、問題が見える所まで送る（覚えることの下にあるので）
  let quizBefore = false;
  spec.check.addEventListener("click", () => {
    quizBefore = document.body.classList.contains("motion-quiz");
  }, true);
  spec.check.addEventListener("click", () => requestAnimationFrame(() => {
    if (!quizBefore && document.body.classList.contains("motion-quiz")) spec.check.scrollIntoView({ block: "start", behavior: "smooth" });
  }));
  // 語を見に行って戻ったときは、開いていた欄のまま
  let tab: Tab = ctx.kept ? lastTab : "see";
  const show = (value: Tab) => {
    tab = lastTab = value;
    for (const [key, pane] of Object.entries(panes)) pane.hidden = key !== tab;
  };
  show(tab);
  ctx.panel.replaceChildren(
    h("div", { class: "motion-head" }, h("h2", {}, spec.title), h("span", { class: "muted", lang: "en" }, spec.en)),
    picked,
    h("div", { class: "motion-tabs" }, segmented("欄の切り替え", TABS, tab, (value) => show(value))),
    panes.see,
    panes.learn,
    panes.more,
  );
}

/** 札の出し方を body の class に（CSS が札を隠す。隠した札は viewer が置かない） */
function setNames(mode: NamesMode | null): void {
  document.body.classList.toggle("motion-names-key", mode === "key");
  document.body.classList.toggle("motion-names-none", mode === "none");
}
