/**
 * 3Dで見た場所を断面図で探す（docs/追加・改訂案.md の⑥）。
 * 局所解剖の語（region に section のある語）の3Dの切り口で場所を見てから、同じ高さの平面図（断面図）で同じ所を指す。
 * 答えたあとは、3Dと断面図の両方で同じ所を示す。手根管（図譜の断面図）と、大腿の中央（人体の写真の断面。docs/使えそうな素材とUI.md の③）
 */

export interface SectionTarget {
  /** 探す語（平面図のラベルの語で、3Dにも形のある語） */
  term: string;
  /** 答えたあとに出す一言（どこにあるか・なぜ大事か） */
  where: string;
}

export interface SectionFind {
  id: string;
  title: string;
  /** 3Dで切って見せる局所解剖の語（region.section がある） */
  region: string;
  /** 臓器の図と平面図 */
  organ: string;
  plate: string;
  lead: string;
  /** 3Dと断面図の向き（同じであることを言う） */
  orient: string;
  /** 断面図の上の札（短く。向き） */
  caption: string;
  /** 断面図のうち大きく見せる所（図の 0〜1 の [左, 上, 右, 下]。スマホで番号が重ならないように） */
  view: [number, number, number, number];
  targets: SectionTarget[];
  /** 3Dで淡い色を付ける語（無ければ region の contents） */
  contents?: string[];
  /** region の色（淡い黄）が示すもの（「の壁と屋根」など。無ければ「の壁と屋根」） */
  boundLabel?: string;
  /** 答えたあとに断面図の絵を切り替えて出すとき（平面図の layers の id）。写真だけでは境が分かりにくい図のため */
  answerLayer?: string;
}

export const SECTION_FINDS: SectionFind[] = [
  {
    id: "carpal-tunnel",
    title: "手根管",
    region: "carpal-tunnel",
    organ: "passages",
    plate: "carpal-tunnel-section",
    lead: "手首を手根骨の高さで輪切りにした3Dで場所を見てから、教科書の断面図で同じ所を探します。",
    orient: "3Dも断面図も、上が手のひらの側・左が親指の側（右手を指先の側から見た向き）。",
    caption: "上が手のひら側・左が親指側",
    view: [0.2, 0.06, 0.8, 0.76],
    targets: [
      { term: "median-nerve", where: "手根管の中で、屈筋支帯のすぐ下（いちばん浅い所）。硬い屈筋支帯と腱にはさまれるので圧迫されやすい（手根管症候群：母指〜環指の母指側のしびれ・母指球のやせ）。" },
      { term: "flexor-retinaculum-of-wrist", where: "手根管の屋根。手根骨がつくる溝に、橋のように張る。手根管症候群の手術ではこれを切って圧迫をとる。" },
      { term: "flexor-pollicis-longus", where: "手根管の中で、いちばん母指側（橈側）を通る腱。手根管を通る9本の腱の1本。" },
      { term: "ulnar-nerve", where: "屈筋支帯の前（浅い所）で、手根管の外。尺骨動脈と並んで尺骨神経管（ギヨン管）を通るので、手根管症候群ではしびれない（小指側は残る）。" },
      { term: "hamate", where: "手根管の床と小指側の壁をつくる手根骨（遠位列）。有鈎骨鈎に屈筋支帯が付く。" },
    ],
  },
  {
    id: "mid-thigh",
    title: "大腿の中央",
    region: "anterior-compartment-of-thigh",
    organ: "passages",
    plate: "thigh-midsection",
    lead: "太ももを中ほどで輪切りにした3Dで場所を見てから、人体の写真の断面で同じ所を探します。",
    orient: "3Dも写真も、上が前・左が外側（右の太ももを足の側から見た向き）。3Dと写真は別の人なので、筋の太さや位置は少し違います。",
    caption: "上が前・左が外側（右の太もも）",
    view: [0, 0, 1, 1],
    contents: ["rectus-femoris", "vastus-lateralis", "vastus-intermedius", "vastus-medialis", "adductor-longus", "adductor-magnus", "gracilis", "sartorius", "long-head-of-biceps-femoris", "short-head-of-biceps-femoris", "semitendinosus", "semimembranosus"],
    boundLabel: "区画を分ける仕切り（筋間中隔）",
    answerLayer: "map",
    targets: [
      { term: "vastus-intermedius", where: "大腿骨の前と外側にじかに付く筋。大腿直筋のすぐ深くにあり、前から触れない。" },
      { term: "sartorius", where: "前内側の浅い所の、細長い三角の筋。そのすぐ深くに内転筋管（大腿動脈・大腿静脈）がある。" },
      { term: "gracilis", where: "いちばん内側の浅い所の、薄い筋。閉鎖神経が支配する内側区画の筋。" },
      { term: "sciatic-nerve", where: "大内転筋の後ろ、大腿二頭筋長頭の深く。写真では、つぶつぶの束に見える。" },
      { term: "semimembranosus", where: "後ろの内側。半腱様筋の深く・内側にある。後ろの3つの筋は、外側から大腿二頭筋・半腱様筋・半膜様筋の順。" },
    ],
  },
];

export const sectionFindByPlate = new Map(SECTION_FINDS.map((find) => [find.plate, find]));

/** 始めるアドレス（臓器の図の平面図の画面で始める） */
export function sectionFindHref(find: SectionFind): string {
  return `#/organs/${find.organ}/${find.plate}/@find`;
}

/** 結果の保存の鍵（db.settings。{ best, last, at }） */
export const sectionFindKey = (id: string): string => `sectionFind.${id}`;
