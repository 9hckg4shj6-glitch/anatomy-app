import type { JourneyId } from "../journeys";

/**
 * 「中から見る」の、区間ごとの見た目と数値（docs/からだの旅.md）。区間の ID は public/journeys/<旅>.json と同じ。
 * 数値（vitals）は安静時の健康な成人の目安で、1人の実測ではない。出どころは docs/からだの旅.md「数値の出どころ」
 */

export type WorldKind = "tube" | "nerve" | "synapse" | "eye" | "retina" | "cortex" | "spindle" | "villi";

/** 管の壁の模様（src/ride/shaders.ts の relief と同じ番号） */
export const WALL = {
  artery: 0, vein: 1, chamber: 2, capillary: 3, esophagus: 4, stomach: 5, duodenum: 6, jejunum: 7, ileum: 8, colon: 9, rectum: 10, airway: 11, throat: 12, duct: 13, glomerulus: 14, sinusoid: 15,
} as const;
export type Wall = keyof typeof WALL;

export type Tissue = "alveoli" | "neuron" | "muscle" | "villus" | "liver" | "glomerulus";
export type ValveName = "tricuspid" | "pulmonary" | "mitral" | "aortic";

/** 壁を出入りする物質 */
export interface Exchange {
  name: string;
  color: string;
  /** in は血液（管）の中へ、out は外へ */
  way: "in" | "out";
}

export interface Look {
  world: WorldKind;
  wall: Wall;
  /** 管の半径（1 が見た目の基準）。end は終わりの太さ */
  radius: number;
  end?: number;
  /** 見せる長さ（管の半径を 1 として） */
  length: number;
  /** 画面で見せる秒数（ふつうの速さ） */
  seconds: number;
  color: string;
  /** 奥の暗がりの色 */
  fog: string;
  /** 壁の透け（1 で透けない） */
  alpha: number;
  /** 終わりにある弁 */
  valve?: ValveName;
  tissue?: Tissue;
  exchange?: readonly Exchange[];
  /** 壁や周りの札: [区間の中の位置 0〜1, 角度（度。0 が上）, 中心からの距離（管の半径の何倍か）, 名前] */
  tags?: readonly (readonly [number, number, number, string])[];
  /** 神経: 髄鞘があるか・束の中のほかの線維の数 */
  myelin?: boolean;
  /** シナプスの種類 */
  synapse?: "central" | "muscle" | "inhibit";
  /** 静的な場面の中での範囲（眼の中の光） */
  range?: [number, number];
  /** 区間の名前と違う所の名前（神経の道の終わりにある皮質など） */
  name?: string;
  /** 中で見られること（一言。今見ている所の説明） */
  see: string;
}

const ART = { world: "tube", wall: "artery", radius: 1, color: "#c9574c", fog: "#3a0a0a", alpha: 1 } as const;
const PULM = { ...ART, color: "#a8525c", fog: "#26091a" } as const;
const VEIN = { world: "tube", wall: "vein", radius: 1, color: "#9a4f5c", fog: "#210a1a", alpha: 1 } as const;
const CHAMBER = { world: "tube", wall: "chamber", radius: 2.5, color: "#a43d3b", fog: "#2b0a10", alpha: 1, tags: [[0.45, 200, 0.95, "肉柱（壁の筋のもり上がり）"]] } as const;
const CAP = { world: "tube", wall: "capillary", radius: 1, color: "#d98a86", fog: "#1c1013", alpha: 0.3, length: 40, seconds: 12 } as const;
const O2_IN: Exchange = { name: "O₂", color: "#8fe3ff", way: "in" };
const O2_OUT: Exchange = { name: "O₂", color: "#8fe3ff", way: "out" };
const CO2_IN: Exchange = { name: "CO₂", color: "#b9a6d8", way: "in" };
const CO2_OUT: Exchange = { name: "CO₂", color: "#b9a6d8", way: "out" };
const FOOD_IN: Exchange = { name: "ブドウ糖・アミノ酸", color: "#ffd257", way: "in" };
const ENDO: [number, number, number, string] = [0.3, 75, 0.98, "内皮細胞（流れの向きに細長い）"];
const WHITE: [number, number, number, string] = [0.62, 120, 0.8, "白血球（壁を転がる）"];

const artery = (length: number, seconds: number, see: string, more: Partial<Look> = {}): Look => ({ ...ART, length, seconds, see, tags: [[0.3, 75, 0.98, ENDO[3]]], ...more });
const vein = (length: number, seconds: number, see: string, more: Partial<Look> = {}): Look => ({ ...VEIN, length, seconds, see, tags: [[WHITE[0], WHITE[1], WHITE[2], WHITE[3]]], ...more });
const organ = (tissue: Tissue, see: string, more: Partial<Look> = {}): Look => ({ ...CAP, tissue, exchange: [O2_OUT, CO2_IN], see, ...more });

const lung = organ("alveoli", "赤血球が1列になって通る。肺胞の空気から O₂ が入り、CO₂ が出ていく。赤血球の色が、暗い赤から明るい赤に変わる。", {
  fog: "#15202b", exchange: [O2_IN, CO2_OUT], tags: [[0.3, 200, 5.5, "肺胞（中は空気）"], [0.6, 0, 1.1, "毛細血管の壁（細胞1枚）"]],
});
const arm = organ("muscle", "細い筋の線維のあいだを、赤血球が形を変えて通る。O₂ を筋に渡し、CO₂ を受け取る。赤血球は暗い赤になっていく。", {
  tags: [[0.35, 200, 3.4, "骨格筋の線維"], [0.62, 0, 1.1, "毛細血管の壁（細胞1枚）"]],
});
const limbArtery = (see: string) => artery(34, 9, see);
const limbVein = (see: string) => vein(34, 9, see, { tags: [[0.28, 90, 0.7, "静脈弁（逆流を防ぐ）"], [0.66, 120, 0.8, "白血球（壁を転がる）"]] });
const kidney = organ("glomerulus", "糸球体の壁には小さな窓がたくさんあり、水と小さな物質だけがこし出されて原尿になる。赤血球とタンパク質は残る。", {
  wall: "glomerulus", exchange: [{ name: "水・小さな物質（原尿へ）", color: "#f2e27a", way: "out" }], tags: [[0.35, 200, 1.5, "足細胞の足突起"], [0.6, 0, 1.05, "内皮の窓"]],
});

const BLOOD: Record<string, Look> = {
  ra: { ...CHAMBER, length: 6, seconds: 2, see: "右心房。全身から戻った血液がたまっている。" },
  tv: { ...CHAMBER, length: 9, seconds: 3.4, valve: "tricuspid", see: "奥に三尖弁。心室がゆるむと3枚の尖が開き、血液が流れこむ。" },
  rv: { ...CHAMBER, length: 9, seconds: 3, color: "#9a3a40", see: "右心室に入った。壁には筋のもり上がり（肉柱）があり、弁の尖は腱索で引っぱられている。" },
  pv: { ...CHAMBER, length: 11, seconds: 3.4, end: 1.3, color: "#9a3a40", valve: "pulmonary", see: "心室が縮むと圧が上がり、肺動脈弁が開いて押し出される。" },
  pt: { ...PULM, length: 13, seconds: 4, tags: [ENDO], see: "肺動脈幹。動脈だが、流れているのは酸素の少ない血液（暗い赤）。" },
  rpa: { ...PULM, length: 24, seconds: 6.5, tags: [[0.4, 75, 0.98, "肺動脈の枝（だんだん細く）"]], see: "右肺動脈から、枝分かれをくり返して細くなる。" },
  lpa: { ...PULM, length: 22, seconds: 6, tags: [[0.4, 75, 0.98, "肺動脈の枝（だんだん細く）"]], see: "左肺動脈から、枝分かれをくり返して細くなる。" },
  "r-lung-c": lung,
  "l-lung-c": lung,
  rpv: vein(20, 5.5, "肺静脈。静脈だが、流れているのは酸素の多い血液（明るい赤）。弁は無い。", { color: "#b8554f", fog: "#330b0c", end: 2.2 }),
  lpv: vein(20, 5.5, "肺静脈。静脈だが、流れているのは酸素の多い血液（明るい赤）。弁は無い。", { color: "#b8554f", fog: "#330b0c", end: 2.2 }),
  la: { ...CHAMBER, length: 6, seconds: 2, fog: "#380a0c", see: "左心房。肺から戻った血液がたまっている。" },
  mv: { ...CHAMBER, length: 9, seconds: 3.4, fog: "#380a0c", valve: "mitral", tags: [], see: "奥に僧帽弁。尖は2枚。左心室がゆるむと開く。" },
  lv: { ...CHAMBER, length: 9, seconds: 3, fog: "#380a0c", color: "#b0403a", see: "左心室。壁は右心室の約3倍の厚さで、全身へ押し出す力をつくる。" },
  av: { ...CHAMBER, length: 10, seconds: 3.2, end: 1.3, fog: "#380a0c", color: "#b0403a", valve: "aortic", see: "圧が大動脈より高くなると、大動脈弁が開く。" },
  aorta: artery(15, 4.5, "大動脈。拍動のたびに壁がふくらみ、流れが速くなる。上の壁に3つの枝の口が並ぶ。", { radius: 1.3 }),
  desc: artery(24, 6.5, "胸大動脈。背骨の前を下る。壁の弾力で、心臓が休む間も血液を押し出す。", { radius: 1.25 }),
  "aorta-1": artery(16, 5, "腹大動脈。腹の臓器への枝の口が、次々と開いている。", { radius: 1.15 }),
  "aorta-2": artery(6, 2, "腹大動脈。左右の腎動脈の口が、ほぼ同じ高さにある。", { radius: 1.1, tags: [] }),
  "aorta-3": artery(16, 5, "腹大動脈の終わり。第4腰椎の高さで左右に分かれる。", { radius: 1.1 }),
  bct: artery(12, 4, "腕頭動脈。すぐ右鎖骨下動脈と右総頚動脈に分かれる。"),
  lcca: artery(20, 6, "左総頚動脈。首を上り、甲状軟骨の上の縁の高さで内頚動脈と外頚動脈に分かれる。"),
  lsa: artery(14, 4.5, "左鎖骨下動脈。大動脈弓から直に出る。"),
  "head-a": artery(28, 8, "内頚動脈は頚では枝を出さず、頭蓋骨の管を通って脳へ。心臓が休む間も、前へ流れ続ける。"),
  "r-arm-a": limbArtery("腋窩動脈、上腕動脈、橈骨動脈と名前を変えながら細くなる。手首では脈が触れる。"),
  "l-arm-a": limbArtery("腋窩動脈、上腕動脈、橈骨動脈と名前を変えながら細くなる。手首では脈が触れる。"),
  "gut-a": artery(20, 6, "上腸間膜動脈。腸間膜の中を枝分かれしながら、小腸の壁へ。"),
  "r-renal-a": artery(13, 4, "右腎動脈。短くて太い。腎臓には心拍出量の約20%が流れこむ。"),
  "l-renal-a": artery(13, 4, "左腎動脈。短くて太い。腎臓には心拍出量の約20%が流れこむ。"),
  "r-leg-a": limbArtery("総腸骨動脈から大腿動脈、膝窩動脈、後脛骨動脈へ。拍動のたびに一瞬だけ逆流する。"),
  "l-leg-a": limbArtery("総腸骨動脈から大腿動脈、膝窩動脈、後脛骨動脈へ。拍動のたびに一瞬だけ逆流する。"),
  "head-c": organ("neuron", "脳の毛細血管の壁はすき間が無く（血液脳関門）、O₂ とブドウ糖は通すが、多くの物質を通さない。外側は星状膠細胞の足がおおう。", {
    tags: [[0.35, 200, 3.6, "ニューロン"], [0.62, 20, 1.5, "星状膠細胞の足"]],
  }),
  "r-arm-c": arm,
  "l-arm-c": arm,
  "r-leg-c": arm,
  "l-leg-c": arm,
  "gut-c": organ("villus", "絨毛の中の毛細血管。O₂ を渡し、吸収したブドウ糖とアミノ酸を受け取る。脂肪は、となりのリンパ管（中心乳糜管）へ入る。", {
    exchange: [O2_OUT, FOOD_IN], tags: [[0.35, 200, 3.2, "吸収上皮細胞"], [0.62, 0, 1.1, "毛細血管の壁"]],
  }),
  "r-kidney-c": kidney,
  "l-kidney-c": kidney,
  "liver-c": organ("liver", "類洞は太めの毛細血管で、壁にすき間がある。血液は肝細胞のすぐ横を流れ、栄養をわたす。壁のクッパー細胞が異物を食べる。", {
    wall: "sinusoid", radius: 1.35, exchange: [{ name: "栄養（肝細胞へ）", color: "#ffd257", way: "out" }], tags: [[0.35, 200, 2.6, "肝細胞"], [0.62, 130, 0.8, "クッパー細胞"]],
  }),
  "head-v": vein(28, 8, "脳の血液は、硬膜にはさまれた静脈洞に集まり、内頚静脈へ。静脈洞の壁には筋が無い。", { tags: [] }),
  "r-arm-v": limbVein("静脈は圧が低い。まわりの筋が縮むと押され、静脈弁があるので心臓の向きにだけ進む。"),
  "l-arm-v": limbVein("静脈は圧が低い。まわりの筋が縮むと押され、静脈弁があるので心臓の向きにだけ進む。"),
  "r-leg-v": limbVein("足から心臓まで、重力に逆らって上る。ふくらはぎの筋が縮むたびに、静脈弁を1つずつ越えていく。"),
  "l-leg-v": limbVein("足から心臓まで、重力に逆らって上る。ふくらはぎの筋が縮むたびに、静脈弁を1つずつ越えていく。"),
  svc: vein(13, 4, "上大静脈。頭と腕の静脈血が集まり、右心房へ。弁は無い。", { radius: 1.2, end: 2.3, tags: [] }),
  portal: vein(20, 6, "腸の静脈血は、心臓へ戻る前に門脈で肝臓へ。栄養が多い。", { tags: [] }),
  hv: vein(13, 4, "肝静脈。肝臓の後ろで、すぐ下大静脈に入る。", { tags: [] }),
  "r-renal-v": vein(13, 4, "右腎静脈。腎臓は酸素をあまり使わないので、静脈血でも酸素が多め。", { tags: [] }),
  "l-renal-v": vein(16, 5, "左腎静脈。腹大動脈の前を横切る。腎臓は酸素をあまり使わないので、静脈血でも酸素が多め。", { tags: [] }),
  "ivc-3": vein(10, 3, "下大静脈。左右の総腸骨静脈が合わさって始まる。", { radius: 1.2, tags: [] }),
  "ivc-2": vein(13, 4, "下大静脈。腎静脈が合流する。", { radius: 1.2, tags: [] }),
  "ivc-1": vein(13, 4, "下大静脈。横隔膜の大静脈孔を通り、右心房へ。", { radius: 1.25, end: 2.3, tags: [] }),
};

const GUT = { world: "tube", radius: 1, alpha: 1, color: "#d2847a", fog: "#2c0f10" } as const;
const COLON = { ...GUT, wall: "colon", color: "#cf8a78", fog: "#2a120d", radius: 1.15 } as const;

const FOOD: Record<string, Look> = {
  mouth: { ...GUT, wall: "throat", radius: 1.5, end: 1, length: 9, seconds: 4.5, color: "#cf7772", tags: [[0.35, 180, 0.7, "舌"], [0.4, 48, 0.85, "歯"], [0.8, 0, 0.85, "軟口蓋"]], see: "歯でかみくだかれ、唾液と混ざって1つのかたまり（食塊）になる。" },
  pharynx: { ...GUT, wall: "throat", radius: 1, length: 9, seconds: 3.2, tags: [[0.75, 0, 0.9, "喉頭蓋（気管の入口にふたをする）"]], see: "飲み込む瞬間。軟口蓋が鼻への道を、喉頭蓋が気管への道をふさぐ。" },
  esophagus: { ...GUT, wall: "esophagus", length: 26, seconds: 8, color: "#dc9c90", tags: [[0.45, 60, 0.6, "縦のひだ（ふだんは閉じている）"]], see: "ふだんは閉じていて、食塊の所だけ開く。後ろの筋が輪のように縮んで押し進める（蠕動）。" },
  trachea: { ...GUT, wall: "airway", length: 20, seconds: 5, color: "#dba9a0", fog: "#20141a", tags: [[0.4, 50, 0.95, "気管軟骨（C字形）"]], see: "気管。前と横をC字形の軟骨が支え、後ろは筋だけ。壁の線毛が、ごみを上へ運び出す。" },
  nasal: { ...GUT, wall: "throat", length: 12, seconds: 4, tags: [], see: "鼻腔へ上がってしまった。" },
  stomach: { ...GUT, wall: "stomach", radius: 2.7, end: 0.9, length: 22, seconds: 9, color: "#cf7a63", fog: "#2f1009", tags: [[0.35, 140, 0.9, "胃のひだ（ふくらむと伸びる）"], [0.9, 0, 0.9, "幽門（胃の出口）"]], see: "胃液（強い酸）が食べ物をとかす。胃の壁が波打って混ぜ、どろどろの粥状にする。" },
  duodenum: { ...GUT, wall: "duodenum", length: 15, seconds: 5.5, color: "#d98f6c", tags: [[0.3, 40, 0.8, "輪状ひだ"]], see: "壁の小さなもり上がり（大十二指腸乳頭）から、胆汁と膵液が流れこみ、酸を中和する。" },
  "duodenum-2": { ...GUT, wall: "duodenum", length: 14, seconds: 4.5, color: "#d98f6c", tags: [[0.3, 40, 0.8, "輪状ひだ"]], see: "胆汁が脂肪を細かなつぶにし、膵液の酵素が分解する。" },
  bile: { ...GUT, wall: "duct", length: 16, seconds: 4, color: "#a79a52", fog: "#171a08", tags: [], see: "総胆管。胆汁の通り道で、ふだん食べ物は入らない。" },
  "pancreatic-duct": { ...GUT, wall: "duct", length: 16, seconds: 4, color: "#dcb585", fog: "#241708", tags: [], see: "膵管。膵液の通り道で、ふだん食べ物は入らない。" },
  jejunum: { ...GUT, wall: "jejunum", length: 30, seconds: 9, color: "#dd8a78", tags: [[0.3, 60, 0.75, "輪状ひだ（高くて密）"], [0.62, 200, 0.95, "表面はびっしりの絨毛"]], see: "輪状ひだと絨毛で、壁の面積が広い。栄養のほとんどを、ここまでで吸収する。" },
  ileum: { ...GUT, wall: "ileum", length: 28, seconds: 8, color: "#d99585", tags: [[0.3, 60, 0.85, "輪状ひだ（低くてまばら）"], [0.6, 180, 0.95, "パイエル板（リンパ小節の集まり）"]], see: "ひだが低くまばらになる。ビタミンB₁₂と胆汁酸を吸収する。" },
  cecum: { ...COLON, length: 9, seconds: 4, tags: [[0.2, 0, 0.9, "回盲弁を通りぬけた"]], see: "大腸に入った。腸内細菌が、消化されなかった食物繊維を分解する。" },
  appendix: { ...GUT, wall: "duct", length: 14, seconds: 4, color: "#c98a72", end: 0.6, tags: [], see: "虫垂。先は閉じている。壁にリンパ組織が多い。" },
  ascending: { ...COLON, length: 17, seconds: 5.5, tags: [[0.45, 60, 0.7, "半月ひだ"]], see: "絨毛は無く、半月ひだの間がふくらむ（結腸膨起）。水を吸収し、液がどろどろになる。" },
  transverse: { ...COLON, length: 18, seconds: 5.5, tags: [[0.45, 60, 0.7, "半月ひだ"]], see: "水がさらに吸われ、かたまり始める。三角形に見えるのは、3本の結腸ひもが壁を引くから。" },
  descending: { ...COLON, length: 17, seconds: 5, tags: [[0.45, 60, 0.7, "半月ひだ"]], see: "ほとんど固まった便になる。" },
  sigmoid: { ...COLON, length: 16, seconds: 5, tags: [], see: "S字に曲がる。便をためておく。" },
  rectum: { ...COLON, wall: "rectum", radius: 1.35, length: 15, seconds: 5, color: "#c77a72", tags: [[0.4, 90, 0.6, "直腸横ひだ"]], see: "直腸横ひだが便の重さを支える。便がたまって壁が伸びると、便意が起こる。" },
  anal: { ...GUT, wall: "esophagus", radius: 0.95, length: 8, seconds: 3, color: "#c98078", tags: [[0.5, 60, 0.6, "肛門柱"]], see: "内肛門括約筋は自然にゆるみ、外肛門括約筋は自分の意志で開く。" },
};

const NERVE = { world: "nerve", wall: "capillary", radius: 1, length: 34, seconds: 8, color: "#e9dcae", fog: "#0f1420", alpha: 1, myelin: true } as const;
const SYN = { world: "synapse", wall: "capillary", radius: 1, length: 10, seconds: 9, color: "#8fb7e8", fog: "#0b1020", alpha: 1, synapse: "central" } as const;
const CORTEX = { world: "cortex", wall: "capillary", radius: 1, length: 10, seconds: 7, color: "#b9a5e0", fog: "#0c0f1c", alpha: 1 } as const;
const SHEATH: [number, number, number, string] = [0.3, 30, 0.7, "髄鞘（絶縁体）"];
const NODE: [number, number, number, string] = [0.55, 30, 0.5, "ランヴィエの絞輪"];
const nerve = (see: string, more: Partial<Look> = {}): Look => ({ ...NERVE, tags: [SHEATH, NODE], see, ...more });
const synapse = (see: string, more: Partial<Look> = {}): Look => ({ ...SYN, see, ...more });

const PAIN: Record<string, Look> = {
  skin: nerve("皮膚の中の神経の終わり（自由神経終末）で、刺激が電気の信号に変わった。", { length: 10, seconds: 3, tags: [] }),
  median: nerve("信号は、髄鞘の切れ目（ランヴィエの絞輪）から次の切れ目へとぶように伝わる（跳躍伝導）。", { length: 46, seconds: 11 }),
  "posterior-root": nerve("細胞体は途中の脊髄神経節にある。後根を通って脊髄の後ろから入る。", { length: 22, seconds: 5 }),
  horn: synapse("神経の終わりから伝達物質（グルタミン酸）が出て、次のニューロンの受容体に結合する。"),
  stt: nerve("2番目のニューロン。前白交連で反対側へわたり、脊髄を上る。", { length: 34, seconds: 7 }),
  "stt-thal": nerve("脳幹を通って視床へ。", { length: 24, seconds: 5 }),
  "stt-cb": nerve("小脳へ向かう束。", { length: 20, seconds: 4 }),
  dc: nerve("触った感じの線維は太く、髄鞘も厚いので速い。同じ側の後索を上る。", { length: 34, seconds: 6 }),
  nucleus: synapse("延髄の楔状束核で、次のニューロンに伝わる。"),
  ml: nerve("内弓状線維となって反対側へわたり、内側毛帯に入る。", { length: 24, seconds: 5 }),
  "ml-thal": nerve("内側毛帯を上って視床へ。", { length: 26, seconds: 5 }),
  "ml-cb": nerve("小脳へ向かう束。", { length: 20, seconds: 4 }),
  thalamus: synapse("視床で3番目のニューロンに伝わる。大脳へ行く感覚（嗅覚を除く）の中継所。"),
  cortex: { ...CORTEX, name: "中心後回（大脳皮質）", see: "中心後回の大脳皮質。層になったニューロンが次々に興奮し、「どこが」「どのように」痛いかが分かる。", tags: [] },
  motor: { ...CORTEX, name: "中心前回（大脳皮質）", see: "中心前回の大脳皮質。", tags: [] },
  cerebellum: { ...CORTEX, seconds: 4, see: "小脳。体の動きとつり合いを、細かく合わせる。", tags: [] },
  reflex: nerve("介在ニューロンから前角の運動ニューロン、前根を通って筋へ。", { length: 40, seconds: 8 }),
};

const EYE = { world: "eye", wall: "capillary", radius: 1, length: 10, color: "#e89a5b", fog: "#0b0d14", alpha: 1, tags: [] } as const;
const layer: Look = { world: "retina", wall: "capillary", radius: 1, length: 12, seconds: 10, color: "#8fb7e8", fog: "#0b0a16", alpha: 1, tags: [], see: "光は網膜の奥の視細胞まで届き、そこで電気の信号になる。信号は、光の来た向きと逆に、双極細胞、神経節細胞へ伝わる。" };
const fromEye = (see: string, length = 28, seconds = 5): Look => nerve(see, { length, seconds });
const relay: Look = synapse("外側膝状体で、次のニューロンに伝わる。眼から来た信号の中継所。");

const LIGHT: Record<string, Look> = {
  "air-right": { ...EYE, seconds: 2.6, range: [0, 0.22], see: "右の視野から来た光が、眼に向かう。" },
  "air-left": { ...EYE, seconds: 2.6, range: [0, 0.22], see: "左の視野から来た光が、眼に向かう。" },
  cornea: { ...EYE, seconds: 1.6, range: [0.22, 0.34], see: "角膜で光が大きく曲がる。" },
  pupil: { ...EYE, seconds: 2, range: [0.34, 0.5], see: "虹彩のまん中の穴が瞳孔。明るいと小さく、暗いと大きくなる。" },
  lens: { ...EYE, seconds: 2, range: [0.5, 0.64], see: "水晶体が厚みを変えて、ピントを合わせる。" },
  "retina-n": { ...EYE, seconds: 3, range: [0.64, 1], see: "硝子体を通って、眼球の後ろの網膜へ。" },
  "retina-t": { ...EYE, seconds: 3, range: [0.64, 1], see: "硝子体を通って、眼球の後ろの網膜へ。" },
  "layer-n": layer,
  "layer-t": layer,
  nerve: fromEye("神経節細胞の軸索 約100万本の束。髄鞘は、眼球を出た所から始まる。"),
  chiasm: fromEye("鼻側の網膜から来た線維だけが、反対側へわたる。", 12, 3),
  "tract-l": fromEye("左の視索。両眼の、右の視野の信号が集まっている。"),
  "tract-r": fromEye("右の視索。両眼の、左の視野の信号が集まっている。"),
  "sc-l": fromEye("上丘へ。眼や首を向ける反射に使われる。", 18, 4),
  "sc-r": fromEye("上丘へ。眼や首を向ける反射に使われる。", 18, 4),
  "lgn-l": relay,
  "lgn-r": relay,
  "radiation-l": fromEye("視放線。側脳室の外側を回って後頭葉へ。"),
  "radiation-r": fromEye("視放線。側脳室の外側を回って後頭葉へ。"),
  "cortex-l": { ...CORTEX, name: "左の一次視覚野", seconds: 7, tags: [], see: "一次視覚野。線の向きや動きに反応するニューロンが並び、ここで初めて「見えた」になる。" },
  "cortex-r": { ...CORTEX, name: "右の一次視覚野", seconds: 7, tags: [], see: "一次視覚野。線の向きや動きに反応するニューロンが並び、ここで初めて「見えた」になる。" },
};

const REFLEX: Record<string, Look> = {
  spindle: { world: "spindle", wall: "capillary", radius: 1, length: 10, seconds: 7, color: "#c4655a", fog: "#1a0c10", alpha: 1, tags: [], see: "筋の中の筋紡錘。引き伸ばされると、らせんに巻いたIa群線維の終わりが興奮する。" },
  afferent: nerve("Ia群線維は太くて髄鞘も厚い。体の中でいちばん速い線維のなかま。", { length: 46, seconds: 8 }),
  "posterior-root": nerve("後根を通って脊髄へ。", { length: 24, seconds: 5 }),
  horn: synapse("Ia群線維から前角の運動ニューロンへ、直に伝わる。シナプスは1つだけ。", { seconds: 8 }),
  inter: synapse("介在ニューロンは抑える伝達物質（グリシン）を出す。ハムストリングの運動ニューロンは、興奮しにくくなる。", { synapse: "inhibit", color: "#7fd0b0" }),
  up: nerve("同じ信号は、後索を上って脳へも行く。", { length: 30, seconds: 6 }),
  "anterior-root": nerve("運動ニューロンの軸索（α線維）。前根から脊髄を出る。", { length: 24, seconds: 5 }),
  efferent: nerve("大腿神経を下って、大腿四頭筋へ。", { length: 40, seconds: 7 }),
};

/** 終わりの近くで場面が変わる区間（運動神経の終わり＝神経筋接合部、空腸の絨毛） */
const PARTS: Record<string, { at: [number, number]; look: Look }[]> = {
  "reflex/efferent": [{ at: [0.94, 1], look: synapse("神経筋接合部。アセチルコリンが筋の受容体に結合し、筋が縮む。", { name: "神経筋接合部", synapse: "muscle", color: "#e08a7a", seconds: 8 }) }],
  "food/jejunum": [{ at: [0.45, 0.62], look: { name: "空腸の絨毛", world: "villi", wall: "capillary", radius: 1, length: 10, seconds: 9, color: "#e58d7c", fog: "#240d10", alpha: 1, tags: [], see: "壁に近づくと、高さ 約1 mm の絨毛が並ぶ。栄養は上皮細胞を通って、中の毛細血管へ。脂肪はリンパ管へ入る。" } }],
};

const LOOKS: Record<JourneyId, Record<string, Look>> = { blood: BLOOD, food: FOOD, pain: PAIN, light: LIGHT, reflex: REFLEX };

/** 区間を、見せ方ごとの部分に分ける。中から見る場面が無い区間（ハンマーでたたく、など）は null */
export function looksOf(journey: JourneyId, segment: string): { from: number; to: number; look: Look }[] | null {
  const look = LOOKS[journey][segment];
  if (!look) return null;
  const out: { from: number; to: number; look: Look }[] = [];
  let at = 0;
  for (const part of PARTS[`${journey}/${segment}`] ?? []) {
    const [a, b] = part.at;
    if (a > at) out.push({ from: at, to: a, look: { ...look, length: look.length * (a - at), seconds: look.seconds * (a - at) } });
    out.push({ from: a, to: b, look: part.look });
    at = b;
  }
  if (at < 1) out.push({ from: at, to: 1, look: at ? { ...look, length: look.length * (1 - at), seconds: look.seconds * (1 - at) } : look });
  return out;
}

// ---------------------------------------------------------------- 数値

export interface Gauge {
  label: string;
  /** 位置 f（0〜1）での値の文 */
  text: string;
  /** 0〜1 の目盛り（棒の長さ。無ければ棒を出さない） */
  level?: number;
  color?: string;
}

/** 血液: [酸素飽和度の初めと終わり（%）, 血圧（mmHg）, 血圧の目盛り（平均）, 内径（mm）] */
const BLOOD_VITALS: Record<string, [[number, number], string, number, string]> = {
  ra: [[75, 75], "2〜6", 4, "—"], tv: [[75, 75], "2〜6", 4, "—"], rv: [[75, 75], "25 / 0〜5", 12, "—"], pv: [[75, 75], "25 / 0〜5", 15, "—"],
  pt: [[75, 75], "25 / 10", 15, "約 25 mm"], rpa: [[75, 75], "25 / 10", 14, "20 mm → 0.1 mm"], lpa: [[75, 75], "25 / 10", 14, "20 mm → 0.1 mm"],
  "r-lung-c": [[75, 98], "約 10", 10, "約 0.008 mm"], "l-lung-c": [[75, 98], "約 10", 10, "約 0.008 mm"],
  rpv: [[98, 98], "約 8", 8, "約 10 mm"], lpv: [[98, 98], "約 8", 8, "約 10 mm"], la: [[98, 98], "約 8", 8, "—"], mv: [[98, 98], "約 8", 8, "—"],
  lv: [[98, 98], "120 / 0〜10", 60, "—"], av: [[98, 98], "120 / 0〜10", 100, "—"],
  aorta: [[98, 98], "120 / 80", 95, "約 30 mm"], desc: [[98, 98], "120 / 80", 94, "約 25 mm"], "aorta-1": [[98, 98], "120 / 80", 93, "約 20 mm"], "aorta-2": [[98, 98], "120 / 80", 93, "約 20 mm"], "aorta-3": [[98, 98], "120 / 80", 93, "約 18 mm"],
  bct: [[98, 98], "120 / 80", 93, "約 12 mm"], lcca: [[98, 98], "120 / 80", 92, "約 7 mm"], lsa: [[98, 98], "120 / 80", 93, "約 9 mm"], "head-a": [[98, 98], "平均 約 90", 88, "5 mm → 3 mm"],
  "r-arm-a": [[98, 98], "平均 約 90", 88, "8 mm → 2.5 mm"], "l-arm-a": [[98, 98], "平均 約 90", 88, "8 mm → 2.5 mm"], "gut-a": [[98, 98], "平均 約 90", 88, "約 7 mm"],
  "r-renal-a": [[98, 98], "平均 約 90", 90, "約 5 mm"], "l-renal-a": [[98, 98], "平均 約 90", 90, "約 5 mm"], "r-leg-a": [[98, 98], "平均 約 90", 86, "9 mm → 2.5 mm"], "l-leg-a": [[98, 98], "平均 約 90", 86, "9 mm → 2.5 mm"],
  "head-c": [[98, 65], "35 → 15", 25, "約 0.008 mm"], "r-arm-c": [[98, 70], "35 → 15", 25, "約 0.008 mm"], "l-arm-c": [[98, 70], "35 → 15", 25, "約 0.008 mm"], "r-leg-c": [[98, 70], "35 → 15", 25, "約 0.008 mm"], "l-leg-c": [[98, 70], "35 → 15", 25, "約 0.008 mm"],
  "gut-c": [[98, 80], "35 → 15", 25, "約 0.008 mm"], "r-kidney-c": [[98, 90], "約 55（糸球体）", 55, "約 0.008 mm"], "l-kidney-c": [[98, 90], "約 55（糸球体）", 55, "約 0.008 mm"], "liver-c": [[80, 68], "2〜5", 4, "約 0.01 mm"],
  "head-v": [[65, 65], "5〜10", 7, "約 10 mm"], "r-arm-v": [[70, 70], "15 → 5", 9, "2 mm → 10 mm"], "l-arm-v": [[70, 70], "15 → 5", 9, "2 mm → 10 mm"], svc: [[70, 72], "2〜6", 4, "約 20 mm"],
  portal: [[80, 80], "5〜10", 8, "約 12 mm"], hv: [[68, 68], "2〜5", 4, "約 8 mm"], "r-renal-v": [[90, 90], "5〜10", 7, "約 10 mm"], "l-renal-v": [[90, 90], "5〜10", 7, "約 10 mm"],
  "r-leg-v": [[70, 70], "15 → 5", 9, "4 mm → 12 mm"], "l-leg-v": [[70, 70], "15 → 5", 9, "4 mm → 12 mm"], "ivc-3": [[70, 72], "2〜8", 5, "約 20 mm"], "ivc-2": [[72, 75], "2〜8", 5, "約 20 mm"], "ivc-1": [[75, 75], "2〜6", 4, "約 25 mm"],
};

/** 食べ物: [pH の文, pH（目盛り）, 形, 固さなど 0〜1（食べ物の見た目: 0 水 → 1 かたまり）, 色] */
const FOOD_VITALS: Record<string, [string, number, string, number, string]> = {
  mouth: ["6〜7", 6.8, "かみくだいたかたまり", 0.9, "#e2b877"], pharynx: ["6〜7", 6.8, "かたまり（食塊）", 0.95, "#dcae70"], esophagus: ["6〜7", 6.8, "かたまり（食塊）", 0.95, "#dcae70"],
  trachea: ["—", 7, "かたまり（食塊）", 0.95, "#dcae70"], nasal: ["—", 7, "かたまり（食塊）", 0.95, "#dcae70"],
  stomach: ["1〜3", 2, "どろどろの粥状", 0.45, "#d6a768"], duodenum: ["約 6", 6, "うすい粥状", 0.25, "#c9a84a"], "duodenum-2": ["6〜6.5", 6.3, "うすい粥状", 0.22, "#c3a142"], bile: ["—", 7, "うすい粥状", 0.25, "#c9a84a"], "pancreatic-duct": ["—", 7, "うすい粥状", 0.25, "#c9a84a"],
  jejunum: ["約 6.6", 6.6, "液体", 0.12, "#c9a552"], ileum: ["約 7.5", 7.5, "液体", 0.12, "#b8924a"], cecum: ["5.7〜6.4", 6, "液体", 0.2, "#9c763c"], appendix: ["—", 7, "液体", 0.2, "#9c763c"],
  ascending: ["約 6", 6.1, "どろどろ", 0.35, "#926c38"], transverse: ["6〜7", 6.5, "半分固まる", 0.55, "#876134"], descending: ["約 7", 7, "固まった便", 0.8, "#7c5830"], sigmoid: ["約 7", 7, "便", 0.9, "#765430"], rectum: ["6.6〜7", 6.8, "便", 0.92, "#72512e"], anal: ["6.6〜7", 6.8, "便", 0.92, "#72512e"],
};

const ORDER: Record<string, string> = {
  skin: "1番目のニューロン", median: "1番目のニューロン", "posterior-root": "1番目のニューロン", horn: "1番目 → 2番目", stt: "2番目のニューロン", "stt-thal": "2番目のニューロン", dc: "1番目のニューロン", nucleus: "1番目 → 2番目", ml: "2番目のニューロン", "ml-thal": "2番目のニューロン",
  thalamus: "2番目 → 3番目", cortex: "3番目のニューロン", motor: "3番目のニューロン",
};
const REFLEX_ORDER: Record<string, string> = { spindle: "感覚（Ia群線維）", afferent: "感覚（Ia群線維）", "posterior-root": "感覚（Ia群線維）", up: "感覚（Ia群線維）", horn: "感覚 → 運動", inter: "感覚 → 介在", "anterior-root": "運動（α線維）", efferent: "運動（α線維）" };
const LIGHT_ORDER = (id: string, f: number) => (/^layer/.test(id) && f < 0.34 ? "光" : /^(air|cornea|pupil|lens|retina)/.test(id) && !/^cortex/.test(id) ? "光" : /^(lgn)/.test(id) ? "電気 → 次のニューロン" : "電気の信号");

/** 酸素飽和度（%）。血の色に使う */
export function saturationAt(segment: string, f: number): number {
  const v = BLOOD_VITALS[segment]?.[0];
  return v ? v[0] + (v[1] - v[0]) * f : 75;
}

/** 食べ物の見た目（固さ 0〜1・色） */
export function bolusAt(segment: string): { firm: number; color: string } {
  const v = FOOD_VITALS[segment];
  return { firm: v?.[3] ?? 0.9, color: v?.[4] ?? "#dcae70" };
}

/** 3Dの上に出す数値 */
export function gaugesOf(journey: JourneyId, segment: string, f: number, mission: string): Gauge[] {
  if (journey === "blood") {
    const v = BLOOD_VITALS[segment];
    if (!v) return [];
    const sat = Math.round(saturationAt(segment, f));
    return [
      { label: "酸素飽和度", text: `約 ${sat}%`, level: sat / 100, color: sat > 88 ? "#ff6a5a" : "#a884d8" },
      { label: "血圧 mmHg", text: v[1], level: Math.min(1, v[2] / 110), color: "#ffc94d" },
      { label: "管の内径", text: v[3] },
    ];
  }
  if (journey === "food") {
    const v = FOOD_VITALS[segment];
    if (!v) return [];
    return [{ label: "pH", text: v[0], level: (v[1] - 1) / 7.5, color: v[1] < 4 ? "#ff8a4d" : "#8fd28a" }, { label: "食べ物の形", text: v[2] }];
  }
  if (journey === "pain") return [{ label: "線維", text: mission === "touch" ? "Aβ（太い・速い）" : /^(stt|horn|cortex|thalamus)/.test(segment) ? "中枢の線維" : "Aδ（細い・髄鞘あり）" }, { label: "今のニューロン", text: ORDER[segment] ?? "—" }];
  if (journey === "light") return [{ label: "伝わる形", text: LIGHT_ORDER(segment, f) }];
  return [{ label: "今の道", text: REFLEX_ORDER[segment] ?? "筋が伸びる" }];
}
