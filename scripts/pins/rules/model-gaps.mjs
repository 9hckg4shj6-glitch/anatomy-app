// 模型とピンの欠けの解消（docs/模型とピンの欠け.md）で、平面図だけだった語を3Dのピンにした分の規則（scripts/pins/compute.mjs）。
// 点は確認画像（inspect.mjs view diaphragm。SIDE=all）と、形の点の高さ・幅を調べて当てた3Dの点（near で表面に吸い付ける）。
// 横隔膜（BodyParts3D FJ3131）: 右のドームが高い（頂 y 1.193）、右脚は x −0.011 で y 0.986 まで下りる（左脚は x 0.017 で y 1.026 まで）。
// 後ろの下の縁は正中から外へ、x −0.03〜−0.06 で大腰筋を越える弓（内側弓状靱帯）、その外で腰方形筋を越える弓（外側弓状靱帯）になる。
const dia = { side: "all", one: true };
export const RULES = {
  // ドームの頂の真ん中（心臓がのる所）から、右と左の葉へ。大静脈孔（x −0.009・z 0.106）を囲む
  "central-tendon-of-diaphragm": { ...dia, near: [[-0.004, 1.184, 0.138], [-0.038, 1.19, 0.118], [0.034, 1.176, 0.124], [-0.002, 1.18, 0.165]], r: 0.017, n: "sup" },
  // 右脚は長く第3腰椎の高さまで、左脚は短く第2腰椎まで。どちらも上で大動脈裂孔（y 1.10）の両わきへ
  "right-crus-of-diaphragm": { ...dia, near: [[-0.011, 0.99, 0.11], [-0.013, 1.012, 0.108], [-0.018, 1.036, 0.104], [-0.016, 1.065, 0.1]], r: 0.008, n: "post" },
  "left-crus-of-diaphragm": { ...dia, near: [[0.016, 1.03, 0.104], [0.019, 1.05, 0.1], [0.016, 1.072, 0.098]], r: 0.007, n: "post" },
  // 左右の両方にある（右で決めて左へ折り返す）。後ろの下の縁の、大腰筋を越える弓
  "medial-arcuate-ligament": { side: "right", near: [[-0.026, 1.05, 0.082], [-0.035, 1.06, 0.06], [-0.044, 1.062, 0.043], [-0.053, 1.052, 0.038]], r: 0.006, n: "post+inf" },
};

export const CHECKS = [
  { name: "gaps-diaphragm", mesh: "diaphragm", side: "all", views: ["post", "sup", "inf"], ids: ["central-tendon-of-diaphragm", "right-crus-of-diaphragm", "left-crus-of-diaphragm", "medial-arcuate-ligament", "caval-opening", "esophageal-hiatus", "aortic-hiatus"] },
];
