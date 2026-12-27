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

// 段階1 その2（2026-12-08）。確認画像 data-raw/pin-check/gaps-*.png を見て当てた。
// 鼻腔は NasalSeg の空気の形（scripts/nasal/）なので、鼻道・陥凹・鼻前庭は空気の形の面に打つ。上鼻甲介のピン（y 1.516・z 0.133）の下の外側の壁が上鼻道、
// その後ろ上の隅（蝶形骨体の前）が蝶篩陥凹。外鼻孔は前の下の端（鼻翼軟骨の高さ）、鼻前庭はそのすぐ上の前の広がり
export const RULES2 = {
  "naris": { ext: "inf+0.6ant", box: { a: [0.75, 1] }, r: 0.005 },
  "nasal-vestibule": { near: [-0.008, 1.483, 0.185], r: 0.007, n: "lat" },
  "superior-nasal-meatus": { near: [[-0.015, 1.511, 0.13], [-0.015, 1.513, 0.137]], r: 0.004, n: "lat" },
  "sphenoethmoidal-recess": { near: [-0.005, 1.518, 0.125], r: 0.004, n: "post+sup" },
  // 鼻中隔の前下部（外鼻孔から約1cm 奥・鼻腔の底の少し上）
  "kiesselbach-area": { near: [-0.006, 1.486, 0.182], r: 0.006, n: "lat" },
  // 口の側の切歯窩と、鼻腔の底の左右の口（鼻稜のわき）。管は骨の中なので、両端の口を示す
  "incisive-canal": { side: "all", near: [[-0.0016, 1.4728, 0.1642]], rays: [["sup", 0.465, 0.62], ["sup", 0.535, 0.62]], r: 0.003, n: "inf", ring: true, one: true },
  // Z-Anatomy の耳管の内側の端が咽頭鼻部の壁に入る所
  "pharyngeal-opening-of-auditory-tube": { near: [-0.0105, 1.5065, 0.1015], r: 0.005, n: "med", ring: true },
  // 甲状軟骨の下角の先が輪状軟骨の側面に当たる所
  "cricothyroid-joint": { near: [-0.0114, 1.3914, 0.0958], r: 0.004, n: "lat" },
  // 結腸膨起は横行結腸と上行結腸のふくらみ、腹膜垂は下行結腸とS状結腸（いちばん多い）の前の結腸ひもに沿う列
  "haustra-of-colon": { side: "all", near: [[-0.05, 1.03, 0.19], [0, 1.02, 0.2], [0.05, 1.03, 0.19], [-0.1, 0.95, 0.145]], r: 0.012, n: "ant", one: true },
  "omental-appendices": { side: "all", near: [[0.095, 1.0, 0.14], [0.092, 0.95, 0.14], [0.09, 0.9, 0.14], [0.075, 0.86, 0.13], [0.045, 0.85, 0.13], [0.015, 0.85, 0.13]], r: 0.005, n: "ant", one: true },
  // 外肛門括約筋（BodyParts3D）は左右の「（」「）」の形の2つで、前が低く後ろが高い向きに傾いた輪（肛門管の軸は後ろ下へ）。
  // 肛門は輪の真ん中の口なので、輪の内側の面をぐるりと示す。会陰腱中心は輪の前の切れ目（左右の前の端が付く所）
  // （前と後ろの切れ目の向きは除く。前の端は会陰腱中心のピン）
  "anus": { side: "all", near: [0, 45, 135, 180, 225, 315].map((deg) => { const t = (deg * Math.PI) / 180, c = 0.011 * Math.cos(t), d = 0.011 * Math.sin(t); return [c, 0.764 - 0.6 * d, 0.028 + 0.8 * d]; }), r: 0.0055, n: "inf", ring: true, one: true },
  "perineal-body": { side: "all", near: [[-0.004, 0.754, 0.0387], [0.004, 0.754, 0.0387]], r: 0.005, n: "inf+0.6ant", ring: true, one: true },
  // 第1大臼歯（上下）で示す。下の歯頚は y 約1.452、上は約1.465。歯冠は頬側と舌側、歯根は根の中ほど
  "crown-of-tooth": { near: [[-0.0295, 1.4555, 0.147], [-0.0185, 1.4555, 0.147], [-0.024, 1.4555, 0.1535], [-0.024, 1.4555, 0.1395], [-0.0305, 1.4615, 0.148], [-0.0205, 1.4615, 0.148], [-0.025, 1.4615, 0.1535], [-0.025, 1.4615, 0.1435]], r: 0.0045, n: "lat", ring: true },
  "root-of-tooth": { near: [[-0.027, 1.445, 0.143], [-0.022, 1.445, 0.151], [-0.028, 1.4735, 0.145], [-0.028, 1.4735, 0.152], [-0.022, 1.4735, 0.148]], r: 0.0045, n: "lat", ring: true },
  // 上唇と下唇の合わさる線（scripts/mouth/lip.py の口裂のみぞの底）を口角から口角まで
  "oral-fissure": { side: "all", near: [[-0.0186, 1.4566, 0.1812], [-0.0126, 1.4557, 0.1850], [-0.0066, 1.4551, 0.1872], [-0.0006, 1.4539, 0.1879], [0.0054, 1.4551, 0.1871], [0.0114, 1.4557, 0.1850], [0.0174, 1.4566, 0.1812]], r: 0.0035, n: "ant", one: true },
  // 口峡を囲む輪: 口蓋垂の先・軟口蓋の下の縁の左右（口蓋舌弓の始まり）・舌の外側縁の分界溝の後ろ（口蓋舌弓の終わり）。前からは硬口蓋が隠すので、咽頭の側（後ろ）から映す
  "fauces": { side: "all", near: [[-0.0010, 1.4543, 0.1079], [-0.0085, 1.4672, 0.1085], [0.0065, 1.4672, 0.1085], [-0.0130, 1.4690, 0.1130], [0.0110, 1.4690, 0.1130], [-0.0175, 1.4530, 0.1230], [0.0155, 1.4530, 0.1230]], r: 0.0045, n: "post", ring: true, one: true },
  // 上の涙小管は涙点から上へ、下の涙小管は下へ出てから内側へ曲がる。その外側の先。横からは眼球が隠すので前から映す
  "lacrimal-punctum": { union: [{ ext: "lat+0.5inf", box: { s: [0.6, 1] } }, { ext: "lat+0.5sup", box: { s: [0, 0.4] } }], r: 0.002, n: "ant", ring: true },
  // 内頚静脈と鎖骨下静脈が合わさる角（左右。左に胸管、右に右リンパ本幹が注ぐ）
  "venous-angle": { side: "all", near: [[-0.026, 1.345, 0.125], [0.024, 1.344, 0.125]], r: 0.006, n: "ant", one: true },
  // 舌乳頭: 有郭乳頭は分界溝のすぐ前の V の列（scripts/mouth/tongue.py で彫った9つのうち5つ）、葉状乳頭は舌の外側縁の後ろ、茸状乳頭は舌尖と前の縁、糸状乳頭は舌背の前2/3
  "vallate-papillae": { near: [[-0.0140, 1.4629, 0.1372], [-0.0075, 1.4664, 0.1325], [-0.0010, 1.4651, 0.1278], [0.0055, 1.4667, 0.1325], [0.0120, 1.4636, 0.1372]], r: 0.0025, n: "sup", one: true },
  "foliate-papillae": { near: [-0.0187, 1.4550, 0.1350], r: 0.004, n: "lat" },
  "fungiform-papillae": { near: [[0.003, 1.457, 0.168], [-0.013, 1.462, 0.158], [0.013, 1.462, 0.158]], r: 0.005, n: "sup", one: true },
  "filiform-papillae": { near: [[0, 1.467, 0.148], [-0.008, 1.466, 0.155], [0.008, 1.466, 0.155], [-0.008, 1.466, 0.142], [0.008, 1.466, 0.142]], r: 0.006, n: "sup", one: true },
};

export const CHECKS = [
  { name: "gaps-nose", mesh: "nasal-cavity", views: ["lat", "med", "ant", "post"], ids: ["naris", "nasal-vestibule", "superior-nasal-meatus", "sphenoethmoidal-recess"] },
  { name: "gaps-septum", mesh: "nasal-septum", views: ["lat"], ids: ["kiesselbach-area"] },
  { name: "gaps-maxilla", mesh: "maxilla", side: "all", views: ["inf", "sup"], ids: ["incisive-canal", "incisive-fossa"] },
  { name: "gaps-tube", mesh: ["nasopharynx", "auditory-tube"], side: "all", views: ["ant", "sup", "lat"], ids: ["pharyngeal-opening-of-auditory-tube"] },
  { name: "gaps-larynx", mesh: ["thyroid-cartilage", "cricoid-cartilage"], views: ["lat", "post"], ids: ["cricothyroid-joint", "inferior-horn-of-thyroid-cartilage"] },
  { name: "gaps-colon", mesh: "colon", side: "all", views: ["ant"], ids: ["haustra-of-colon", "omental-appendices", "right-colic-flexure", "left-colic-flexure"] },
  { name: "gaps-anus", mesh: "external-anal-sphincter", side: "all", views: ["inf", "lat", "antinf"], ids: ["anus", "perineal-body"] },
  { name: "gaps-molar", mesh: "first-molar", views: ["lat", "ant"], ids: ["crown-of-tooth", "root-of-tooth"] },
  { name: "gaps-lip", mesh: "lip", side: "all", views: ["ant", "lat"], ids: ["oral-fissure"] },
  { name: "gaps-fauces", mesh: ["soft-palate", "uvula", "tongue"], side: "all", views: ["post", "lat", "inf"], ids: ["fauces", "root-of-tongue"] },
  { name: "gaps-lacrimal", mesh: "lacrimal-canaliculus", views: ["ant", "sup"], ids: ["lacrimal-punctum"] },
  { name: "gaps-venous-angle", mesh: ["brachiocephalic-vein", "internal-jugular-vein", "subclavian-vein"], side: "all", views: ["ant"], ids: ["venous-angle"] },
  { name: "gaps-tongue", mesh: "tongue", side: "all", views: ["sup", "lat"], ids: ["vallate-papillae", "foliate-papillae", "fungiform-papillae", "filiform-papillae", "terminal-sulcus-of-tongue"] },
  { name: "gaps-diaphragm", mesh: "diaphragm", side: "all", views: ["post", "sup", "inf"], ids: ["central-tendon-of-diaphragm", "right-crus-of-diaphragm", "left-crus-of-diaphragm", "medial-arcuate-ligament", "caval-opening", "esophageal-hiatus", "aortic-hiatus"] },
];
