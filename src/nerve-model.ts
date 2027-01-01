import modelJson from "../content/nerve-model.json";

/**
 * 神経を切るの筋骨格モデルの結果（content/nerve-model.json。scripts/nerve-model/analyze.py が上肢の模型〈scripts/upper-limb/arm.py〉と MyoSuite の MyoLeg から作る）。
 * 画面は src/ui/nerve-cut.ts（神経を切る画面だけが読むので、ほかの画面の読み込みは重くならない）。
 * strength は運動ごとの残る力（切る前を 1。その向きに回す筋が全力で出すトルクの合計の比）、tasks は「動かしてみる」の形（ふつう → 切ったあと）
 */
export interface ModelStrength {
  move: string;
  /** 残る力（0〜1） */
  left: number;
  /** 切る前の力（N·m。運動ごとに3つの姿勢の平均） */
  normal: number;
  /** 力を失った筋（失った力の大きい順。筋の語ID） */
  lost: string[];
}

export interface ModelTask {
  id: string;
  ja: string;
  /** その切る所の徴候（src/nerve-cut.ts の signs の ja）の形 */
  sign?: string;
  from: Record<string, number>;
  to: Record<string, number>;
}

export interface SiteModel {
  strength: ModelStrength[];
  tasks: ModelTask[];
  /** 左右を比べて動かす: ふだんと同じ力の入れ方で、どこまで動くか（アプリの関節の角度°。変わらない運動は書かない） */
  reach: Record<string, number>;
  /** 切った神経の筋のうち、モデルに無い筋（その力は入っていない） */
  missing: string[];
}

interface NerveModelFile {
  /** 計算に使った模型（上肢と下肢で別） */
  source: Record<"upper" | "lower", { name: string; version: string; license: string }>;
  handRest: Record<string, [number, number, number]>;
  moves: Record<string, { ja: string; limb: "upper" | "lower" }>;
  /** 「動かしてみる」のふつうの形 */
  tasks: Record<string, Record<string, number>>;
  /** 左右を比べて動かす運動の、アプリの関節と、始め・ふだん行き着く角度（°） */
  reaches: Record<string, { joint: string; start: number; goal: number }>;
  sites: Record<string, SiteModel>;
}

export const nerveModel = modelJson as unknown as NerveModelFile;

/** 運動の名前 */
export const moveJa = (id: string): string => nerveModel.moves[id]?.ja ?? id;

/** 神経と切る所の結果（モデルの無い頭と首の神経は null） */
export function siteModel(nerve: string, site: string): SiteModel | null {
  return nerveModel.sites[`${nerve}/${site}`] ?? null;
}
