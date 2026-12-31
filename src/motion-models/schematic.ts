import type * as THREE from "three";
import type { Vec3 } from "../landmarks";
import type { DotStyle, Dots } from "../viewer";

/**
 * 動きの図鑑の新しい模型（骨格筋の収縮・嚥下・胎児循環。docs/動きの図鑑.md「動きを増やす」）の共通の形。
 * 模型は cm で作り（src/ui/motion-models.ts の stageModel が 0.01 倍して置く）、1周の位置 u（0〜1）で動かす。
 * 画面は src/ui/schematic-scene.ts（字幕・学ぶ流れ・確かめる・札・粒は共通）、内容は src/schematic-motions.ts
 */

/** 3Dの上の名前の札。at・text は update の中で書き換えてよい（札はそれを追う）。key は内容の focus（光らせる札）と結ぶ */
export interface SchematicTagSpec {
  key: string;
  text: string;
  kind: string;
  at: Vec3;
  note?: string;
  /** 見せる見せ方（options の値）。無ければいつも */
  only?: string;
  /** スマホ（3Dが低い）では出さない札（CSS の .stage-tag.minor） */
  minor?: boolean;
}

export interface SchematicFrame {
  /** 使った粒の数（dots の capacity まで） */
  count?: number;
  /** グラフ・欄に出す今の値（模型ごと） */
  values?: Record<string, number>;
}

export interface SchematicModel {
  root: THREE.Object3D;
  tags: SchematicTagSpec[];
  /** 見る向き（名前・体の座標の向き）。3つめがあればその部品を、4つめの倍率で大きく映す */
  views: [string, Vec3, THREE.Object3D?, number?][];
  /** 「おまかせ」の向き: 内容の区分ごとに映す views の番号。あれば、自分で向きを変えるまで、区分に合わせて寄る（スマホで全体を映すと大事な所が小さいので） */
  follow?: number[];
  zoom?: number;
  /** 粒（Ca²⁺・食べ物・血液など）。位置は m（模型の cm × 0.01） */
  dots?: { capacity: number; radius: number; style: DotStyle };
  /** タップした部品（userData.pick）の名前と図鑑の語 */
  picks: Record<string, [string, string?]>;
  /**
   * 札を置かない所（動いて見せたい所を囲む見えない箱）。あれば札はその外へ出して引き出し線で結び、
   * 再生している間は札の説明の小さい字（note）を出さない（字幕に同じことがある）。docs/動きの図鑑.md「動く所に札を置かない」
   */
  clear?: THREE.Object3D[];
  /** 見せ方を選ぶ（生まれる前・後、誤嚥 など） */
  options?: { label: string; values: { value: string; label: string }[]; initial: string };
  update(u: number, dt: number, ctx: { dots: Dots | null; option: string; quiz: boolean }): SchematicFrame | void;
}
