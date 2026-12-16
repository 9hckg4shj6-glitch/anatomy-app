import type { ViewName } from "../point-views";

/**
 * 骨学の学習（#/osteology。docs/骨学の学習.md）の教材の形。教材は content/osteology/ の JSON。
 * 語の名前・読み・英語・発音・親の骨・ピンは共通の語ID（content/terms）から引き、教材には観察のこつと説明だけを書く
 */

/** 3Dで見せる範囲。whole＝全身（皮膚を薄く添える）、around＝周囲の骨（肩甲骨・鎖骨・上腕骨のほかは薄く）、single＝この骨だけ（右側の1本） */
export type Scope = "whole" | "around" | "single";
export const SCOPES: Scope[] = ["whole", "around", "single"];

/** 全身で映す広さ。body＝頭から足まで、upper＝上半身 */
export type Frame = "body" | "upper";

/** 節の中で切りかえて見る別の向き・範囲（「斜めから見る」「全体を見る」） */
export interface AltView {
  id: string;
  label: string;
  view?: ViewName;
  scope?: Scope;
  frame?: Frame;
  /** 寄せて映す語（null で寄せをやめ、骨全体へ戻す。書かなければ節のまま） */
  closeUp?: string[] | null;
  /** 光らせる語（見くらべるとき。書かなければ節のまま） */
  glow?: string[];
  /** 切りかえたあとに出す一言（「盛り上がりが見えますか？」） */
  cue: string;
}

interface StepBase {
  /** 進み具合の保存に使う ID（変えない） */
  id: string;
  title: string;
  /** 最初に読む1〜2文（1つの発見） */
  cue: string;
  /** 開いて読む続き */
  more?: string[];
  scope: Scope;
  frame?: Frame;
  view: ViewName;
  /** 光らせる語 */
  glow?: string[];
  /**
   * 寄せて映す語（この骨だけ・周囲の骨のとき）。そのピンがみな入るように寄る（上腕骨や大腿骨の端など、骨全体では目印が小さすぎるとき）。
   * 書かなければ骨全体を映す
   */
  closeUp?: string[];
  /** 「次へ」の代わりの言葉（「肩甲骨だけを見る」） */
  next?: string;
}

/** 見る節（導入・形・目印） */
export interface ObserveStep extends StepBase {
  kind: "intro" | "shape" | "landmark";
  /** 目印の節で教える語 */
  targetId?: string;
  alt?: AltView[];
  /** 重ねて見る骨（関節窩に上腕骨を重ねる）。実際の位置のまま薄く見せる */
  overlay?: { termId: string; label: string; cue: string };
}

/** 向きを確かめる節（講座の中だけ。通常の復習には入れない） */
export interface OrientStep extends StepBase {
  kind: "orient";
  question: string;
  /** 問う間に見せる向き（答えにならない向き） */
  askView: ViewName;
  options: { id: string; label: string; view: ViewName }[];
  answer: string;
  why: string;
  /** 答えのあとに見くらべを勧める一言（正解のとき・まちがえたとき）。書かなければ「両方の向きを見くらべてみましょう。」 */
  after?: { correct: string; wrong: string };
}

/** 思い出す節（checks を順に出す） */
export interface RecallStep extends StepBase {
  kind: "recall";
  checks: string[];
}

/** まとめの節 */
export interface WrapStep extends StepBase {
  kind: "wrap";
}

export type Step = ObserveStep | OrientStep | RecallStep | WrapStep;

/**
 * 確認の問題。point＝名前を見て3Dをタップ、locate＝光った所の名前を選ぶ（通常の問い方と同じ「名前→位置」「位置→名前」）。
 * view は初めに映す向き、practiceViews は「もう一度探す」で使う、見えることを確かめた別の向き
 */
export interface Check {
  id: string;
  kind: "point" | "locate";
  targetId: string;
  view: ViewName;
  practiceViews: ViewName[];
  /** 寄せて映す語（節の closeUp と同じ。答えが分からないよう、授業の目印をまとめて入れる） */
  closeUp?: string[];
  /**
   * 正解に面の向きも求める（押した面の向きがピンの向きと逆でない）。うすい板の表と裏のように、
   * ピンの範囲が両面にかかる部位（棘下窩と肩甲下窩）で、裏の面を押して正解にならないように
   */
  facing?: boolean;
  prompt?: string;
  /** 形のヒント（押すと補助ありの答えになる） */
  hint: string;
  /** 正解の根拠の1文 */
  feedback: string;
  /** locate の選択肢（語ID。正解がちょうど1つ） */
  choices?: string[];
  /** まちがえた所（語ID）ごとの説明。「そこは肩峰です。…」 */
  confusions?: Record<string, string>;
  /** どこか決められないときの説明 */
  generic: string;
}

export interface Lesson {
  id: string;
  /** 正解や学習目標を変えたら上げる（文言の直しでは上げない） */
  revision: number;
  boneId: string;
  title: string;
  minutes: number;
  summary: string;
  goal: string;
  /** この授業で覚える目印（確認の問題の対象） */
  targetIds: string[];
  /** 位置の手がかりに使う語（覚える語には数えない） */
  contextIds: string[];
  steps: Step[];
  checks: Check[];
}

/** 目次の1行（content/osteology/index.json） */
export interface CatalogEntry {
  id: string;
  file: string;
  /** 部位（REGIONS のキー。骨から選ぶ一覧の見出し） */
  region: string;
  boneId: string;
  title: string;
  minutes: number;
  summary: string;
  /** 目印（本体の targetIds と同じ。一覧の数と検索に使い、本体を読まずにすむように） */
  targetIds: string[];
}
