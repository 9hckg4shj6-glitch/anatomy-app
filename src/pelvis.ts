import type { Vec3 } from "./landmarks";
import { PELVIS_MEASURE, type PelvisMeasure } from "./pelvis-file";

/**
 * 男女の骨盤（#/pelvis、docs/使えそうな素材とUI.md の④）の見くらべる所。
 * 形は男性1人・女性1人の CT から。測った値はその2人のもので、男女の平均ではない（scripts/pelvis/measure.py）
 */
export type Sex = "m" | "f";
export const SEXES: Record<Sex, { ja: string; color: string }> = {
  m: { ja: "男性", color: "#7fb2e6" },
  f: { ja: "女性", color: "#f09a86" },
};

export type PelvisView = "front" | "inlet" | "left" | "back" | "below";
/** 骨盤上口は立つと約60度傾くので、まっすぐのぞく向きは「真上」ではなく「前の少し上」になる */
export const PELVIS_VIEWS: Record<PelvisView, { ja: string; from: Vec3 }> = {
  front: { ja: "前から", from: [0, 0.03, 1] },
  inlet: { ja: "入口をのぞく", from: [0, 0.42, 0.91] },
  left: { ja: "左から", from: [1, 0.03, 0] },
  back: { ja: "後ろから", from: [0, 0.03, -1] },
  below: { ja: "下から", from: [0, -0.97, 0.24] },
};

export type PelvisLine = "subpubic" | "inlet" | "spines" | "sacrum" | "notch";
export interface PelvisPoint {
  id: PelvisLine;
  ja: string;
  en: string;
  /** 図鑑の語 */
  term: string;
  view: PelvisView;
  /** いちばん短い言い方（男性・女性） */
  short: Record<Sex, string>;
  note: string;
  /** なぜ違うか・どこで使うか */
  why: string;
  rows: { ja: string; of: (m: PelvisMeasure) => string; book?: string }[];
  /** 線に添える値 */
  value: (m: PelvisMeasure) => string;
}

const cm = (mm: number) => `${(mm / 10).toFixed(1)}cm`;
export const PELVIS_POINTS: PelvisPoint[] = [
  {
    id: "subpubic", ja: "恥骨下角", en: "subpubic angle", term: "subpubic-angle", view: "front",
    short: { m: "せまい（V字）", f: "広い（U字）" },
    note: "恥骨結合の下で、左右の骨の枝がつくる角です。男女の差がいちばん分かりやすい所なので、骨盤を見たらまずここを見ます。",
    why: "この角の下を、出産のとき胎児の頭が通ります。広いほど前へ抜けやすくなります。",
    rows: [{ ja: "角の大きさ", of: (m) => `${m.subpubic}°`, book: "男性 約60°・女性 約80°" }],
    value: (m) => `${m.subpubic}°`,
  },
  {
    id: "inlet", ja: "骨盤上口の形", en: "pelvic inlet", term: "pelvic-inlet", view: "inlet",
    short: { m: "ハート形", f: "横に長い楕円形" },
    note: "分界線で囲まれた、小骨盤の入口です。男性は岬角が前へ出て、ハートのくぼみのようになります。女性はなめらかな楕円形です。",
    why: "胎児の頭はここから骨盤に入ります。前後の径（岬角から恥骨結合まで）が短いと入れません。",
    rows: [
      { ja: "横の径", of: (m) => cm(m.transverse) },
      { ja: "前後の径", of: (m) => cm(m.conjugate), book: "日本人女性の真結合線 約11cm" },
    ],
    value: (m) => `横 ${cm(m.transverse)}`,
  },
  {
    id: "spines", ja: "坐骨棘の間", en: "interspinous distance", term: "ischial-spine", view: "below",
    short: { m: "せまい", f: "広い" },
    note: "小骨盤の中で、左右がいちばんせまくなる所です。男性の骨盤は下へいくほどせまい漏斗形、女性は筒形に近くなります。",
    why: "お産の進みぐあいは、胎児の頭が坐骨棘の高さまで下りたかどうかで表します。",
    rows: [{ ja: "間の長さ", of: (m) => cm(m.spinous) }],
    value: (m) => cm(m.spinous),
  },
  {
    id: "sacrum", ja: "仙骨", en: "sacrum", term: "sacrum", view: "front",
    short: { m: "細長い", f: "短く、幅が広め" },
    note: "この2人では幅はほとんど同じで、長さが大きく違います。そのため、女性の仙骨は幅広の三角形に見えます。",
    why: "短い仙骨は、後ろから産道をふさぎにくくなります。",
    rows: [
      { ja: "幅", of: (m) => cm(m.sacrum) },
      { ja: "長さ（岬角から尾骨の先）", of: (m) => cm(m.sacrumLength) },
    ],
    value: (m) => cm(m.sacrumLength),
  },
  {
    id: "notch", ja: "大坐骨切痕", en: "greater sciatic notch", term: "greater-sciatic-notch", view: "left",
    short: { m: "せまく、かぎ形", f: "広く、開く" },
    note: "寛骨の後ろの縁の大きな切れこみです。男性は上の縁が下へかぶさり、女性は後ろへ開きます。この2人では角の差は小さいので、縁の曲がり方で見くらべてください。",
    why: "骨盤の前が壊れていても残りやすいので、骨から性別を推定するときによく使います。",
    rows: [{ ja: "切れこみの角", of: (m) => `${m.notch}°` }],
    value: (m) => `${m.notch}°`,
  },
];
export const pelvisPointById = new Map(PELVIS_POINTS.map((item) => [item.id, item]));
export const measureOf = (sex: Sex): PelvisMeasure => PELVIS_MEASURE[sex];

/** 「男性？ 女性？」の問い: 見る所と性別の組 */
export const PELVIS_QUIZ_POINTS: PelvisLine[] = ["subpubic", "inlet", "notch", "sacrum"];
export const PELVIS_QUIZ = "pelvis.quiz";
export interface PelvisRecord { best: number; last: number; total: number; at: string }
/** この画面へのリンクを出す語 → 開く所 */
export const PELVIS_TERMS = new Map<string, PelvisLine | "">([
  ["pelvis", ""], ["lesser-pelvis", ""], ["subpubic-angle", "subpubic"], ["pelvic-inlet", "inlet"], ["linea-terminalis", "inlet"],
  ["pelvic-outlet", "spines"], ["ischial-spine", "spines"], ["sacrum", "sacrum"], ["greater-sciatic-notch", "notch"],
]);
