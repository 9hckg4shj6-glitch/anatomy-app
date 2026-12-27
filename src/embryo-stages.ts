/**
 * 胚の3D（#/embryo、src/ui/embryo.ts。docs/使えそうな素材とUI.md の⑤）の内容。
 * 段階は Carnegie 段階（形の育ち具合で分けた 1〜23 の段階）。長さは O'Rahilly と Müller（1987）の表 0-1 の標準の最大長で、
 * days は同じ段階の日数の見積もりが資料で違うので幅で書く（1987年の表と、あとで見直された値）。
 * marks の at は GLB（scripts/embryo/build.mjs）の座標。左から見た形の上の点を光線で拾った
 */
export interface EmbryoMark {
  ja: string;
  en: string;
  note: string;
  at: [number, number, number];
}

export interface EmbryoStage {
  stage: number;
  /** 受精からの週（「第5週」） */
  week: string;
  days: string;
  /** 標準の最大長（mm）の幅 */
  length: [number, number];
  title: string;
  lead: string;
  /** 週を当てる問いの、答えの決め手 */
  clue: string;
  marks: EmbryoMark[];
  /** この時期の臓器の図（発生の平面図）: [図のID, 題] */
  plates: [string, string][];
}

export const EMBRYO_STAGES: EmbryoStage[] = [
  {
    stage: 12, week: "第4週の終わり", days: "26〜30日", length: [3, 5], title: "心臓が目立ち、手足はまだ無い",
    lead: "平らだった胚が折りたたまれて筒の形になったところ。体節は21〜29対。神経管のおしりの側の口（後神経孔）が閉じるころで、ここが閉じないと二分脊椎になる。",
    clue: "手足がまだ無く、お腹が卵黄嚢へ大きく開いている。のどの横に咽頭弓が並ぶ。",
    marks: [
      { ja: "咽頭弓", en: "pharyngeal arches", note: "のどの横に3〜4対並ぶ高まり。顔・あご・のどの骨と筋になる。", at: [0.0047, 0.0238, -0.0037] },
      { ja: "心臓のふくらみ", en: "heart prominence", note: "心臓はもう拍動している。体に比べてとても大きい。", at: [0.0057, 0.012, 0.0067] },
      { ja: "耳窩", en: "otic pit", note: "内耳のもとになる表面のくぼみ。閉じて袋（耳胞）になり、中へ沈む。", at: [0.0035, 0.0295, -0.0134] },
      { ja: "卵黄嚢の切り口", en: "yolk sac (cut)", note: "腸のもとと広くつながっている所。標本では切り取ってある。", at: [-0.0004, -0.0134, 0.0025] },
      { ja: "尾", en: "tail", note: "この時期の胚には尾がある。8週までに目立たなくなる。", at: [0.0053, -0.0259, 0.0176] },
    ],
    plates: [["neurulation", "神経管と体節のでき方"], ["embryo-folding", "胚の折りたたみと原始腸管"], ["heart-tube", "原始心筒と心臓ループ"], ["heart-partitioning", "心臓の4つの部屋への分かれ方"]],
  },
  {
    stage: 14, week: "第5週", days: "32〜33日", length: [5, 7], title: "手足の芽が出る",
    lead: "体がCの字に強く曲がり、上肢芽と下肢芽がそろう。頭の中では、眼のもと（水晶体窩と眼杯）ができる。長さは米粒くらい。",
    clue: "手足が、ひれのような丸い芽。背中に体節の並びが見える。",
    marks: [
      { ja: "上肢芽", en: "upper limb bud", note: "腕と手のもと。下肢より先に育つ。", at: [0.0209, 0.0033, -0.0198] },
      { ja: "下肢芽", en: "lower limb bud", note: "脚と足のもと。上肢より数日おくれて育つ。", at: [0.0175, -0.033, 0.0151] },
      { ja: "体節", en: "somites", note: "背中に並ぶ四角いかたまり。椎骨・骨格筋・背中の真皮になる。", at: [0.0104, -0.022, -0.0363] },
      { ja: "咽頭弓", en: "pharyngeal arches", note: "第1咽頭弓は上顎と下顎の高まりに分かれていく。", at: [0.0165, 0.0335, 0.0014] },
      { ja: "心臓のふくらみ", en: "heart prominence", note: "中では、部屋を分ける壁ができ始める。", at: [0.0149, 0.0165, 0] },
      { ja: "臍帯", en: "umbilical cord", note: "胎盤とつながる綱（切ってある）。動脈2本と静脈1本が通る。", at: [0.0051, 0.0069, 0.0398] },
    ],
    plates: [["gut-tube", "原始腸管と憩室（横から）"], ["pancreas-development", "肝臓と膵臓の発生"], ["heart-partitioning", "心臓の4つの部屋への分かれ方"]],
  },
  {
    stage: 16, week: "第6週", days: "37〜39日", length: [8, 11], title: "手が板の形になる",
    lead: "上肢の先が平らな手板に、下肢の先が足板になる。網膜に色がつき、眼が外から分かる。体節は外から見えにくくなる。",
    clue: "手がうちわのような板の形で、指の線はまだ無い。頭が大きく前へ曲がる。",
    marks: [
      { ja: "手板", en: "hand plate", note: "手のもと。このあと指のすじができ、間の組織が死んで指が分かれる。", at: [0.0375, -0.0068, -0.0354] },
      { ja: "足板", en: "foot plate", note: "足のもと。手より数日おくれる。", at: [0.0268, -0.0672, 0.0091] },
      { ja: "眼", en: "eye", note: "網膜に色素がつき、本物では黒い点に見える。まだ顔の横を向く。", at: [0.0263, 0.0263, 0.0241] },
      { ja: "耳介小丘", en: "auricular hillocks", note: "第1・第2咽頭弓のまわりの小さな高まり。集まって耳介になる。", at: [0.0275, 0.0418, -0.01] },
      { ja: "心臓と肝臓のふくらみ", en: "heart and liver prominence", note: "お腹の前が大きくふくらむ。下の方は、急に育つ肝臓。", at: [0.0239, 0.0023, -0.0091] },
      { ja: "臍帯", en: "umbilical cord", note: "このころから、伸びた腸の一部が臍帯の中へ出る（生理的臍帯ヘルニア）。", at: [0.0097, -0.0295, 0.0409] },
    ],
    plates: [["gut-mesentery", "原始腸間膜と腸の動脈（6週）"], ["midgut-rotation", "中腸の回転"], ["atrial-septation", "心房中隔の発生"]],
  },
  {
    stage: 18, week: "第7週", days: "44日ごろ", length: [13, 17], title: "手に指のすじができる",
    lead: "手板に指のすじ（指放線）と切れこみができ、ひじの場所が分かる。鼻の先とまぶたのひだができ始める。軟骨だった骨が、骨に変わり始めることもある。",
    clue: "手に指のすじ・切れこみがあるが、足はまだ板。頭はまだ前に深く曲がる。",
    marks: [
      { ja: "指のすじ（指放線）", en: "digital rays", note: "すじの間の組織がなくなると、指が分かれる。残ると合指症になる。", at: [0.0509, -0.0152, -0.0152] },
      { ja: "ひじ", en: "elbow", note: "上腕と前腕が分かれて見える。", at: [0.0513, -0.0276, -0.0725] },
      { ja: "耳介", en: "auricle", note: "首の高さにあり、あごが育つにつれて頭の横へ上がっていく。", at: [0.035, 0.0304, -0.0435] },
      { ja: "眼", en: "eye", note: "まぶたのひだができ始める。", at: [0.047, 0.0221, 0.0014] },
      { ja: "足板", en: "foot plate", note: "足の指のすじは、手より数日おくれて出る。", at: [0.0226, -0.1139, 0.0124] },
      { ja: "臍帯", en: "umbilical cord", note: "太い根元の中に、腸の一部が入っている。", at: [0.0026, -0.0725, 0.0829] },
    ],
    plates: [["midgut-rotation", "中腸の回転"], ["atrial-septation", "心房中隔の発生"], ["pancreas-development", "肝臓と膵臓の発生"]],
  },
  {
    stage: 20, week: "第7週の終わり", days: "49〜51日", length: [18, 22], title: "ひじが曲がり、手が胸の前へ",
    lead: "腕が伸びてひじで曲がり、両手が胸の前で近づく。首ができ始め、頭が少し起きる。",
    clue: "腕がひじで曲がり、手が顔の前。足の指はまだ分かれきっていない。",
    marks: [
      { ja: "手", en: "hand", note: "指が短く、分かれ始めている。", at: [0.0619, -0.0055, 0.0318] },
      { ja: "ひじ", en: "elbow", note: "上肢は、ひじが後ろを向くように外へ回る。", at: [0.0811, -0.0236, -0.02] },
      { ja: "足", en: "foot", note: "足の指の切れこみができる。下肢は、膝が前を向くように内へ回る。", at: [0.0195, -0.1727, 0.0773] },
      { ja: "眼", en: "eye", note: "左右の眼が、顔の横から前へ寄ってくる。", at: [0.0618, 0.0409, 0.0218] },
      { ja: "耳介", en: "auricle", note: "形がはっきりしてくる。まだ低い所にある。", at: [0.0689, 0.0618, -0.0436] },
      { ja: "臍帯", en: "umbilical cord", note: "腸が臍帯の中で回りながら伸びている。10週ごろお腹に戻る。", at: [0.0347, -0.0954, 0.1091] },
    ],
    plates: [["midgut-rotation", "中腸の回転"], ["heart-partitioning", "心臓の4つの部屋への分かれ方（右の図が8週）"]],
  },
  {
    stage: 23, week: "第8週の終わり", days: "56〜57日", length: [27, 31], title: "ヒトの形になり、胚子期が終わる",
    lead: "手足の指が分かれ、尾が目立たなくなる。おもな器官の形がそろい、ここまでを胚子期、9週から先を胎児期という。胚子期は薬・感染症・放射線などで奇形が起こりやすい。",
    clue: "手足の指が分かれ、まぶたと首があり、顔がヒトらしい。",
    marks: [
      { ja: "手の指", en: "fingers", note: "5本に分かれている。", at: [0.0112, 0.018, 0.0576] },
      { ja: "足の指", en: "toes", note: "足の指も分かれた。", at: [-0.0007, -0.2401, 0.1261] },
      { ja: "まぶた", en: "eyelids", note: "このあと上下がくっつき、26週ごろまた開く。", at: [0.0588, 0.0865, 0.0408] },
      { ja: "耳介", en: "auricle", note: "ほぼ形ができ、眼の高さへ近づく。", at: [0.0833, 0.1057, -0.042] },
      { ja: "ひじ", en: "elbow", note: "関節の形もできている。", at: [0.1027, -0.042, 0.006] },
      { ja: "臍帯の切り口", en: "umbilical cord (cut)", note: "腸の一部はまだ臍帯の中にある。", at: [0.0487, -0.1741, 0.0696] },
    ],
    plates: [["heart-partitioning", "心臓の4つの部屋への分かれ方（右の図が8週）"], ["midgut-rotation", "中腸の回転"]],
  },
];

/** 段階の標準の長さ（幅のまん中、mm。GLB の大きさもこれに合わせてある） */
export const meanLength = (item: EmbryoStage): number => (item.length[0] + item.length[1]) / 2;

/** 発生の平面図（図のID）から、その時期の胚へ。無ければはじめの段階 */
export const embryoHref = (plate: string): string => {
  const found = EMBRYO_STAGES.find((item) => item.plates.some(([id]) => id === plate));
  return found ? `#/embryo/${found.stage}` : "#/embryo";
};

/** 結果の保存の鍵（db.settings。{ best, last, at }） */
export const EMBRYO_QUIZ = "embryo.quiz";
/** 結果の保存の鍵の読み方 */
export interface EmbryoRecord {
  best: number;
  last: number;
  at: string;
}
