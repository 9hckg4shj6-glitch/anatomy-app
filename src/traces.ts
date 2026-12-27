import art from "../content/trace-art.json";
import { organs, type PlateIndex } from "./content";

/**
 * なぞって描く（#/trace、src/ui/trace.ts。docs/使えそうな素材とUI.md の⑦）の手本。
 * 手本は 3D から描いた頭蓋の2枚（content/trace.json → node scripts/plates.mjs --trace）と、臓器の図の平面図。
 * どの平面図も手本にできるが、描く試験が多いものだけ、描く順とくらべる所を書いておく
 */
export interface TraceGuide {
  id: string;
  title: string;
  sub: string;
  /** 平面図の ID（無ければ content/trace-art.json の手本） */
  plate?: string;
  /** 描く順（大きい形から細かい所へ） */
  steps: string[];
  /** くらべるときに自分で確かめる所 */
  checks: string[];
}

export const TRACES: TraceGuide[] = [
  {
    id: "skull-front", title: "頭蓋（前から）", sub: "眼窩・鼻の穴・下顎のつり合い",
    steps: [
      "頭の丸みと、下顎へすぼまる輪郭を描く。",
      "頭のてっぺんとあごの先のまん中あたりの高さに、眼窩を2つ。角の丸い四角で、外側が少し下がる。",
      "左右の眼窩の間から鼻骨、その下に逆さのハート形の梨状口。",
      "眼窩の外の下に頬骨。上顎骨・歯の並び・下顎骨の下の縁。",
      "境の線（前頭骨と頬骨・鼻骨・上顎骨）と、眼窩の下の眼窩下孔・下顎のオトガイ孔。",
    ],
    checks: [
      "眼窩が、頭の高さのまん中あたりにある", "眼窩の外側が内側より少し低い", "梨状口が逆さのハート形で、眼窩より下にある", "頬骨が眼窩の外と下の縁をつくっている",
      "眼窩下孔とオトガイ孔が、ほぼ同じ縦の線の上にある", "前頭骨・頬骨・鼻骨・上顎骨・下顎骨の境が描けている",
    ],
  },
  {
    id: "skull-side", title: "頭蓋（左から）", sub: "縫合・頬骨弓・外耳孔の位置",
    steps: [
      "後ろに長い卵の形の脳頭蓋と、前の下に小さい顔。",
      "頬骨から後ろへ、頬骨弓をほぼ水平に。後ろの端のすぐ後ろが外耳孔。",
      "外耳孔のすぐ後ろの下に乳様突起。頬骨弓の下から下顎枝が下り、下顎角で前へ曲がる。",
      "縫合: 前に冠状縫合、後ろにラムダ縫合、頬骨弓の上に弓形の鱗状縫合。",
      "前頭骨・頭頂骨・側頭骨・蝶形骨大翼が集まる所（プテリオン）に印を付ける。",
    ],
    checks: [
      "脳の入る部分が、顔よりずっと大きい", "頬骨弓・外耳孔・乳様突起の並びが合っている", "冠状縫合・鱗状縫合・ラムダ縫合の3本がある", "プテリオンが、頬骨弓のまん中の少し上にある",
      "下顎角が、外耳孔より下で少し前にある", "前頭骨・頭頂骨・側頭骨・後頭骨・蝶形骨・頬骨・上顎骨・下顎骨を言える",
    ],
  },
  {
    id: "heart-anterior", plate: "heart-anterior", title: "心臓（前から）", sub: "右心室が前・大血管の並び",
    steps: [
      "心尖を左下に向けた、かたむいた円すいの輪郭（図の右が、体の左）。",
      "冠状溝で右心房と右心室を、前室間溝で右心室と左心室を分ける。前から見ると、ほとんどが右心室。",
      "上から出る大血管: 前に肺動脈幹、その右後ろに上行大動脈、さらに右に上大静脈。",
      "大動脈弓から上へ、3本の枝（腕頭動脈・左総頚動脈・左鎖骨下動脈）。",
      "左右の心耳と、溝の中を走る右冠状動脈・前室間枝。",
    ],
    checks: [
      "心尖が左下を向いている", "前の面の大部分が右心室で、左心室は左の縁だけ", "前から、肺動脈幹 → 上行大動脈の順に重なっている", "上大静脈が、上行大動脈の右（図では左）にある",
      "大動脈弓の枝が3本ある", "前室間枝が前室間溝を、右冠状動脈が冠状溝を通っている",
    ],
  },
  {
    id: "brachial-plexus", plate: "brachial-plexus", title: "腕神経叢", sub: "5本 → 3本 → 6本 → 3本 → 5本",
    steps: [
      "根を5本（C5・C6・C7・C8・T1）、上から並べる。",
      "幹を3本: C5とC6が合わさって上神経幹、C7はそのまま中神経幹、C8とT1で下神経幹。",
      "どの幹も、前と後ろの2本に分かれる（6本）。",
      "束を3本: 後ろの3本が全部集まって後神経束、上と中の前で外側神経束、下の前はそのまま内側神経束。",
      "終わりの枝を5本: 外側から筋皮神経、外側と内側が合わさって正中神経、内側から尺骨神経、後ろから腋窩神経と橈骨神経。正中神経のまわりが M の形になる。",
    ],
    checks: [
      "根が C5〜T1 の5本", "C7 だけが、ひとりで幹になる", "後ろへの枝が3本とも後神経束に集まる", "正中神経が、外側神経束と内側神経束の2本から来る",
      "筋皮神経・正中神経・尺骨神経で M の形", "腋窩神経と橈骨神経が、後神経束から出る",
    ],
  },
];

const GENERIC_STEPS = ["いちばん外の大きな輪郭を、一気に。", "中を大きく分ける線を2〜3本。", "それぞれの部分の形と、つながり。", "細かい所と名前。"];

export interface TraceModel extends TraceGuide {
  url: string;
  w: number;
  h: number;
}

/** 手本（ID は TRACES の id か、平面図の ID）。絵が無ければ null */
export function traceModel(id: string, index: PlateIndex | null): TraceModel | null {
  const guide = TRACES.find((item) => item.id === id);
  const own = (art as Record<string, { url: string; w: number; h: number }>)[id];
  if (guide && own) return { ...guide, ...own };
  const plateId = guide?.plate ?? id;
  const entry = index?.plates[plateId];
  if (!entry) return null;
  const size = { url: entry.url, w: entry.w, h: entry.h };
  if (guide) return { ...guide, ...size };
  const plate = organs.flatMap((organ) => organ.plates).find((item) => item.id === id);
  return plate ? { id, plate: id, title: plate.title, sub: "", steps: GENERIC_STEPS, checks: ["大きな輪郭の形", "部分どうしの位置と大きさのつり合い", "つながりと重なりの順", "名前を全部書ける"], ...size } : null;
}

/** 記録の鍵（db.settings。{ times, right, total, at }） */
export const traceKey = (id: string): string => `trace.${id}`;
export interface TraceRecord {
  times: number;
  right: number;
  total: number;
  at: string;
}
