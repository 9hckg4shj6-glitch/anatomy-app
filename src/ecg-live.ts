import { LEADS, type LiveRecord, type Lead } from "./ecg";

/**
 * 心電図モニター（#/ecg、docs/心電図の作り直し.md）の計算。画面は src/ui/ecg-monitor.ts。
 * 見本の実際の 10 秒の記録（PTB-XL）を、平らな所でつないでくり返し流す。拍ごとの P・QRS・T の区切りから、
 * その瞬間に心臓で起きていること（模型の光り方・縮み・今の一言）を決める
 */

/**
 * 心房の動き方: 洞調律・心房細動・心房粗動・心室と関係なく打つ（3度房室ブロック）・ときどき伝わらない（2度房室ブロック）・
 * 房室結節のまわりを回る（発作性上室頻拍。心房は QRS 波と同時に下から逆向きに興奮し、P 波は見えない）・見えない（心室頻拍・心室細動・心静止）
 */
export type AtrialMode = "sinus" | "af" | "flutter" | "dissociated" | "blocked" | "svt" | "none";
/** 心室への伝わり方（模型の光り方）。vt は心室の1か所から速く、vf はばらばらにふるえる、asystole は止まっている */
export type VentricularMode = "normal" | "rbbb" | "lbbb" | "wpw" | "vt" | "vf" | "asystole";
/** 状態のボタンのまとまり（モニターの欄・見分ける練習） */
export type LiveGroup = "rate" | "conduction" | "ischemia" | "lethal";
export const LIVE_GROUPS: { id: LiveGroup; ja: string; note: string }[] = [
  { id: "rate", ja: "速さとリズム", note: "P 波があるか・速さ・間隔がそろっているか" },
  { id: "conduction", ja: "伝わり方", note: "P 波から QRS 波までと、QRS 波の幅" },
  { id: "ischemia", ja: "心筋梗塞・肥大", note: "ST・Q 波・R 波の高さ" },
  { id: "lethal", ja: "命にかかわる（すぐ対応）", note: "心停止のリズム。すぐ人を呼び、胸骨圧迫と AED" },
];
/** 心筋梗塞の傷んだ所（模型の色）。急性は紫、陳旧性は灰色 */
export type Injury = "inferior" | "anterior" | "old-inferior" | "old-anterior";

export interface LiveSpec {
  /** 見本の ID（src/ecg-examples.ts） */
  id: string;
  /** ボタンの言葉（日常の言葉） */
  label: string;
  /** 医学の名前 */
  sub: string;
  /** やさしく でも出す */
  easy: boolean;
  group: LiveGroup;
  /** モニターの誘導（ふつう II。その見本の特徴が見える誘導） */
  lead: Lead;
  /** モニターだけの見本（12誘導の記録が無い）。誘導の名前の代わりに出す字 */
  leadLabel?: string;
  atria: AtrialMode;
  ventricles: VentricularMode;
  /** 形のちがう拍を心室期外収縮とする */
  pvc?: boolean;
  injury?: Injury;
  /** ひとことで（何が起きているか） */
  plain: string;
  /** モニターのここを見る。[語](コマ) の語は押すとモニターのそのコマを拡大する（案 D。watchParts で分ける） */
  watch: string;
  /** 見分ける決め手（1行。見分ける練習でまちがえたときに出す。「〜 → 名前」） */
  rule: string;
}

export const LIVE_SPECS: LiveSpec[] = [
  {
    id: "normal", label: "ふつう", sub: "正常洞調律", easy: true, group: "rate", lead: "II", atria: "sinus", ventricles: "normal",
    plain: "洞房結節から出た合図が、心房 → 房室結節 → 心室と正しい順に伝わる。1分に 60〜100 回。",
    watch: "[P 波](p)・[QRS 波](qrs)・[T 波](t)が、同じ形・[同じ間隔](rr)でくり返す。P 波のあとに、必ず QRS 波が1つ来る。",
    rule: "P 波のあとに必ず細い QRS 波・間隔が一定・1分に 60〜100 回 → 正常洞調律",
  },
  {
    id: "sinus-tachycardia", label: "速い", sub: "洞性頻脈", easy: true, group: "rate", lead: "II", atria: "sinus", ventricles: "normal",
    plain: "順番は正しいまま、合図が速く出る（1分に 100 回より多い）。運動・発熱・緊張などで起こる。",
    watch: "波の形はふつうと同じで、[間隔が詰まっている](rr)。[T 波](t)のすぐあとに次の [P 波](p)が来る。",
    rule: "形はふつう・P 波がある・1分に 100 回より速い → 洞性頻脈",
  },
  {
    id: "sinus-bradycardia", label: "遅い", sub: "洞性徐脈", easy: true, group: "rate", lead: "II", atria: "sinus", ventricles: "normal",
    plain: "順番は正しいまま、合図がゆっくり出る（1分に 60 回より少ない）。よく鍛えた人や、眠っている間にも見られる。",
    watch: "波の形はふつうと同じで、[T 波と次の P 波の間の平らな所（休み）が長い](rr)。",
    rule: "形はふつう・P 波がある・1分に 60 回より遅い → 洞性徐脈",
  },
  {
    id: "atrial-fibrillation", label: "ばらばら", sub: "心房細動", easy: true, group: "rate", lead: "II", atria: "af", ventricles: "normal",
    plain: "心房のあちこちで電気がばらばらに起こり、心房は細かくふるえるだけ。そのうちのいくつかが、不規則に心室へ伝わる。",
    watch: "[P 波が無く、平らな所が細かくゆれる（f 波）](f)。[QRS 波の間隔がばらばら](rr)で、心拍数の数字も拍ごとに変わる。",
    rule: "P 波が無く基線が細かくゆれる・QRS 波の間隔がばらばら → 心房細動",
  },
  {
    id: "atrial-flutter", label: "のこぎり", sub: "心房粗動", easy: true, group: "rate", lead: "II", atria: "flutter", ventricles: "normal",
    plain: "右心房の中を電気がぐるぐる回り、心房が 1分に 250〜350 回ほど（この記録では約 260 回）興奮する。房室結節は、そのうち何回かに1回だけ心室へ通す。",
    watch: "平らな所が、[のこぎりの歯のようなぎざぎざ（F 波）](f)になる。この記録では F 波 4 つに [QRS 波](qrs) 1 つ。",
    rule: "基線がのこぎりの歯（F 波）・QRS 波は F 波いくつかに1つ → 心房粗動",
  },
  {
    id: "pvc", label: "ときどき別の拍", sub: "心室期外収縮", easy: true, group: "rate", lead: "II", atria: "sinus", ventricles: "normal", pvc: true,
    plain: "心室の筋の1か所が、予定より早く勝手に興奮する。刺激伝導系を通らないので、筋から筋へゆっくり広がる。",
    watch: "[P 波の無い、幅の広い QRS 波（PVC）](pvc)が早めに来る。この記録では1拍おき（2段脈）。[そのあと少し長く休む](pause)。心拍数の数字は拍と拍の間から出すので、早く来た拍で大きく、休みのあとで小さくなる。",
    rule: "ふつうの拍の間に、P 波の無い幅の広い QRS 波が早めに来て、そのあと長く休む → 心室期外収縮",
  },
  {
    id: "psvt", label: "とても速い", sub: "発作性上室頻拍", easy: true, group: "rate", lead: "II", atria: "svt", ventricles: "normal",
    plain: "房室結節のまわりなどで電気がぐるぐる回り（リエントリー）、心室が1分に 150〜250 回の速さで規則正しく打つ。急に始まり、急に止まる。",
    watch: "[幅の細い QRS 波](qrs)が、[とても速く・同じ間隔で](rr)並ぶ（この記録は約 200/分）。[P 波が見えない](nop)（QRS 波に重なって隠れる）。",
    rule: "幅の細い QRS 波・とても速い（1分に 150 回以上）・間隔が一定・P 波が見えない → 発作性上室頻拍",
  },
  {
    id: "first-degree-av-block", label: "伝わるのが遅い", sub: "1度房室ブロック", easy: true, group: "conduction", lead: "II", atria: "sinus", ventricles: "normal",
    plain: "房室結節で、合図が心室へ伝わるのに時間がかかりすぎる。遅れるが、抜けはしない。",
    watch: "[P 波から QRS 波まで](pq)が長い（ふつうは 0.12〜0.20 秒、この記録は約 0.35 秒）。どの P 波のあとにも QRS 波は来る。",
    rule: "P 波から QRS 波までが 0.20 秒より長いが、どの P 波のあとにも QRS 波が来る → 1度房室ブロック",
  },
  {
    id: "wenckebach", label: "ときどき抜ける", sub: "2度房室ブロック（ウェンケバッハ型）", easy: true, group: "conduction", lead: "V1", atria: "blocked", ventricles: "normal",
    plain: "房室結節の伝わり方が拍ごとに少しずつ遅れ、とうとう1回伝わらなくなる。抜けたあとは元に戻り、またくり返す。",
    watch: "[P 波から QRS 波まで](pq)が [拍ごとに長くなり](prolong)、[P 波のあとの QRS 波が1つ抜ける](drop)。この記録は P 波 5 つに QRS 波 4 つ（5:4）。P 波がはっきり見える胸の右の V1 誘導。",
    rule: "P 波は規則正しく、P 波から QRS 波までがだんだん延びて、QRS 波が1つ抜ける → 2度房室ブロック（ウェンケバッハ型）",
  },
  {
    id: "complete-av-block", label: "伝わらない", sub: "3度（完全）房室ブロック", easy: true, group: "conduction", lead: "II", atria: "dissociated", ventricles: "normal",
    plain: "心房の合図が、心室へまったく伝わらない。心室は自分で遅い拍を出して動いている（補充調律）。",
    watch: "[P 波](p)は P 波どうし、QRS 波は QRS 波どうしで、それぞれ一定の間隔。[P 波から QRS 波までの長さがばらばら](dissociation)で、関係が無い。[QRS 波](qrs)は遅く、幅が広い。",
    rule: "P 波と QRS 波がそれぞれ一定の間隔で、P 波から QRS 波までがばらばら（関係が無い）・QRS 波は遅い → 3度房室ブロック",
  },
  {
    id: "anterior-stemi", label: "心筋梗塞", sub: "急性前壁中隔心筋梗塞", easy: true, group: "ischemia", lead: "V3", atria: "sinus", ventricles: "normal", injury: "anterior",
    plain: "心臓に血液を送る冠動脈が詰まり、心筋が今まさに傷ついている。傷んだ所から電気がもれて、ST が上がる。この記録は左冠動脈の前下行枝で、心室中隔と左心室の前の壁が傷ついている。",
    watch: "胸の前の V3 誘導で、QRS 波のあとの平らなはずの所（[ST](st)）が、基線より大きく持ち上がっている。",
    rule: "QRS 波のあとの ST が基線より持ち上がる → 急性心筋梗塞（ST 上昇）",
  },
  {
    id: "vt", label: "心室が速く打つ", sub: "心室頻拍（VT）", easy: true, group: "lethal", lead: "II", leadLabel: "モニター", atria: "none", ventricles: "vt",
    plain: "心室の中で電気が回り、心室が自分で速く打つ（1分に 100 回以上・この記録は約 140 回）。刺激伝導系を通らないので QRS 波の幅が広い。脈が触れなければ心停止として、すぐ胸骨圧迫と電気ショック。",
    watch: "[幅の広い QRS 波](qrs)が、[速く・同じ間隔で](rr)続く。どの拍も同じ形（単形性）。[P 波は見えない](nop)。",
    rule: "幅の広い QRS 波・速い（1分に 100 回以上）・同じ形が規則正しく続く → 心室頻拍",
  },
  {
    id: "vf", label: "心室がふるえる", sub: "心室細動（VF）", easy: true, group: "lethal", lead: "II", leadLabel: "モニター", atria: "none", ventricles: "vf",
    plain: "心室のあちこちで電気がばらばらに起こり、心室はふるえるだけで血液を送れない（心停止）。すぐ胸骨圧迫と電気ショック（AED）が要る。",
    watch: "[QRS 波も T 波も無く、形も高さも間隔もばらばらの波だけ](vf)。[心拍数は数えられない](count)。",
    rule: "QRS 波が無く、形も高さも間隔もばらばらの波だけ → 心室細動",
  },
  {
    id: "asystole", label: "電気が止まる", sub: "心静止", easy: true, group: "lethal", lead: "II", leadLabel: "モニター", atria: "none", ventricles: "asystole",
    plain: "心臓の電気が止まっている（心停止）。電気ショックは効かないので、胸骨圧迫を続け、薬（アドレナリン）を使う。",
    watch: "[ほぼ平らな線](flat)。本当に心静止かは、[電極が外れていないか・感度・別の誘導を確かめる](check)（細かい心室細動を見落とさない）。",
    rule: "ほぼ平らな線（電極・感度・別の誘導も確かめる） → 心静止",
  },
  {
    id: "rbbb", label: "右脚ブロック", sub: "完全右脚ブロック", easy: false, group: "conduction", lead: "V1", atria: "sinus", ventricles: "rbbb",
    plain: "右脚が伝えないので、右心室は左心室から中隔を越えて伝わる興奮で、遅れてゆっくり興奮する。",
    watch: "胸の右の V1 誘導で、[QRS 波が2つの山（rsR′）](qrs)になり、幅が広い（0.12 秒以上）。",
    rule: "V1 で QRS 波が2つの山（rsR′）・幅 0.12 秒以上 → 完全右脚ブロック",
  },
  {
    id: "lbbb", label: "左脚ブロック", sub: "完全左脚ブロック", easy: false, group: "conduction", lead: "V1", atria: "sinus", ventricles: "lbbb",
    plain: "左脚が伝えないので、興奮は右脚から中隔を右から左へ渡り、厚い左心室が遅れてゆっくり興奮する。",
    watch: "胸の右の V1 誘導で、[幅の広い深い下向きの波](qrs)。QRS 波の幅は 0.12 秒以上。",
    rule: "V1 で幅の広い深い下向きの QRS 波・幅 0.12 秒以上 → 完全左脚ブロック",
  },
  {
    id: "lafb", label: "左脚前枝ブロック", sub: "左脚前枝ブロック", easy: false, group: "conduction", lead: "II", atria: "sinus", ventricles: "normal",
    plain: "左脚の前の枝が伝えないので、左心室の前・上の方が最後に興奮し、電気軸が左（上）へかたよる。",
    watch: "II 誘導の [QRS 波](qrs)が、小さな上向きと深い下向き（rS）。1つの誘導だけでは決めにくく、12誘導の電気軸で見る。",
    rule: "II・III・aVF の QRS 波が rS（電気軸が左へ） → 左脚前枝ブロック",
  },
  {
    id: "wpw", label: "WPW 症候群", sub: "WPW 症候群", easy: false, group: "conduction", lead: "II", atria: "sinus", ventricles: "wpw",
    plain: "心房と心室の間に、房室結節を通らない近道（副伝導路）があり、心室の一部が早く興奮しはじめる。",
    watch: "[P 波から QRS 波まで](pq)が短く、[QRS 波の立ち上がりがなだらか（デルタ波）](qrs)。",
    rule: "P 波から QRS 波までが短く、QRS 波の立ち上がりがなだらか（デルタ波） → WPW 症候群",
  },
  {
    id: "lvh", label: "左室肥大", sub: "左室肥大", easy: false, group: "ischemia", lead: "V5", atria: "sinus", ventricles: "normal",
    plain: "左心室の壁が厚くなり、左へ向かう電気が大きくなる。",
    watch: "左のわき寄りの V5 誘導で、[R 波がとても高い](qrs)（V1 の S 波と足して 3.5 mV より大きい）。",
    rule: "V5 の R 波がとても高い（V1 の S 波と足して 3.5 mV より大きい） → 左室肥大",
  },
  {
    id: "inferior-stemi", label: "下壁の心筋梗塞", sub: "急性下壁心筋梗塞", easy: false, group: "ischemia", lead: "III", atria: "sinus", ventricles: "normal", injury: "inferior",
    plain: "冠動脈（多くは右冠動脈）が詰まり、左心室の下の壁（横隔膜に面した壁）が今まさに傷ついている。",
    watch: "III 誘導で、QRS 波のあとの [ST が持ち上がっている](st)（II・aVF も。aVL では逆に下がる＝鏡像）。",
    rule: "III・II・aVF の ST が上がる（aVL は下がる） → 急性下壁心筋梗塞",
  },
  {
    id: "old-anterior-mi", label: "前壁中隔の古い梗塞", sub: "陳旧性前壁中隔梗塞", easy: false, group: "ischemia", lead: "V3", atria: "sinus", ventricles: "normal", injury: "old-anterior",
    plain: "以前の心筋梗塞の跡。前壁中隔の筋が、電気を起こさない組織（瘢痕）に置きかわっている。",
    watch: "胸の前の V3 誘導で、[R 波が無く、深い下向きの波（QS）](qrs)だけになっている。",
    rule: "V1〜V3 で R 波が無く、深い下向きの波だけ（QS 型） → 陳旧性前壁中隔梗塞",
  },
  {
    id: "old-inferior-mi", label: "下壁の古い梗塞", sub: "陳旧性下壁梗塞", easy: false, group: "ischemia", lead: "III", atria: "sinus", ventricles: "normal", injury: "old-inferior",
    plain: "以前の下壁の心筋梗塞の跡。下壁の筋が瘢痕に置きかわっている。",
    watch: "III 誘導で、[QRS 波の初めに幅の広い深い下向きの波（異常 Q 波）](qrs)がある。",
    rule: "III・aVF の QRS 波の初めに幅の広い深い Q 波（異常 Q 波） → 陳旧性下壁梗塞",
  },
];

export const liveSpecById = new Map(LIVE_SPECS.map((spec) => [spec.id, spec]));

/** 拍の種類: 洞調律（P 波から伝わる）・心房細動と粗動から伝わる（P 波なし）・心室期外収縮・補充調律（3度房室ブロック） */
export type BeatKind = "sinus" | "conducted" | "ectopic" | "escape";

/** 1拍（秒。くり返しの初めから）。p は伝わった P 波 */
export interface LiveBeat {
  r: number;
  kind: BeatKind;
  p: [number, number] | null;
  qrs: [number, number];
  t: [number, number];
}

/** 心房の興奮（P 波）。conducted は心室へ伝わるか、visible は波が見えるか（QRS・T 波に重ならないか） */
export interface LiveP {
  on: number;
  off: number;
  conducted: boolean;
  visible: boolean;
}

export interface Live {
  spec: LiveSpec;
  lead: Lead;
  fs: number;
  /** その誘導の 10 秒（mV） */
  values: Float32Array;
  /** くり返す所（記録の秒）: start から length 秒 */
  start: number;
  length: number;
  beats: LiveBeat[];
  ps: LiveP[];
  /** 心房の拍数（/分。心房粗動の回る速さ） */
  atrialRate: number;
  /** 心房粗動: くり返しの初めから、初めの F 波（II 誘導の急な下り）までの秒。ほかは 0 */
  flutterPhase: number;
  /** 波の高さの範囲（mV。モニターの縦の目盛り） */
  range: [number, number];
}

/** 期外収縮の拍は区切りの計測が無いので目安（R からの秒） */
const ECTOPIC = { qrs: [-0.07, 0.09] as [number, number], t: [0.2, 0.42] as [number, number] };
/** 3度房室ブロックの P 波: 山の時刻の前後 */
const P_HALF = 0.05;
/** つなぎ目でまぜる長さ（秒） */
const BLEND = 0.04;

function beatKind(spec: LiveSpec, odd: 0 | 1): BeatKind {
  if (spec.atria === "dissociated") return "escape";
  if (spec.ventricles === "vt") return "ectopic";
  if (spec.pvc && odd === 1) return "ectopic";
  if (spec.atria === "af" || spec.atria === "flutter" || spec.atria === "svt" || spec.atria === "none") return "conducted";
  return "sinus";
}

/** P 波を QRS とは別に探した見本か（3度・2度房室ブロック） */
export const freeAtria = (spec: LiveSpec): boolean => spec.atria === "dissociated" || spec.atria === "blocked";

function windows(record: LiveRecord, spec: LiveSpec, kind: BeatKind, r: number): Omit<LiveBeat, "r" | "kind"> {
  const f = record.fid;
  // 心室期外収縮は区切りの計測が無いので目安。心室頻拍は記録の区切り
  if (kind === "ectopic" && spec.ventricles !== "vt") return { p: null, qrs: [r + ECTOPIC.qrs[0], r + ECTOPIC.qrs[1]], t: [r + ECTOPIC.t[0], r + ECTOPIC.t[1]] };
  let p: [number, number] | null = kind === "sinus" && f.pOn !== null && f.pOff !== null ? [r + f.pOn, r + f.pOff] : null;
  if (spec.atria === "blocked") {
    // 2度房室ブロック: その拍を起こした（伝わった）P 波。PQ は拍ごとに変わる
    const at = (record.p ?? []).filter(([t, , c]) => c === 1 && r - t >= 0.1 && r - t <= 0.6).pop();
    p = at ? [at[0] - P_HALF, at[0] + P_HALF] : null;
  }
  return { p, qrs: [r + (f.qrsOn ?? -0.05), r + (f.qrsOff ?? 0.05)], t: [r + (f.tOn ?? 0.15), r + (f.tOff ?? 0.35)] };
}

/**
 * つなぎ目: 拍 a の T 波の終わりと、次の拍 b の初め（P 波、無ければ QRS）の真ん中（平らな所）。
 * avoid（3度房室ブロックの P 波）があれば、その間でいちばん P 波から離れた所
 */
function seamBetween(a: LiveBeat, b: LiveBeat, avoid: [number, number][]): number {
  const from = a.t[1];
  const to = b.p ? b.p[0] : b.qrs[0];
  if (from >= to) return (a.qrs[1] + b.qrs[0]) / 2;
  if (!avoid.length) return (from + to) / 2;
  let best = (from + to) / 2;
  let bestGap = -1;
  for (let t = from + 0.02; t <= to - 0.02; t += 0.01) {
    const gap = Math.min(...avoid.map(([on, off]) => (t < on ? on - t : t > off ? t - off : 0)));
    if (gap > bestGap + 1e-9) {
      bestGap = gap;
      best = t;
    }
  }
  return best;
}

export function buildLive(record: LiveRecord, spec: LiveSpec, lead: Lead = spec.lead): Live {
  // モニターだけの見本は誘導が1つ
  const raw = record.monitor ? record.leads[0] : record.leads[LEADS.indexOf(lead)];
  const values = Float32Array.from(raw, (v) => v * record.unit);
  const all: LiveBeat[] = record.beats.map(([r, odd]) => {
    const kind = beatKind(spec, odd);
    return { r, kind, ...windows(record, spec, kind, r) };
  });
  if (record.loop) return loopLive(record, spec, lead, values, all, record.loop);
  const freeP: [number, number][] = spec.atria === "dissociated" && record.p ? record.p.map(([t]) => [t - P_HALF, t + P_HALF]) : [];
  // 初めの拍の前と終わりの拍の後は記録が欠けていることがあるので、端の拍は使わない。
  // つなぎ目は T 波の終わりと次の拍の初めの間が空いている所で、終わりのつなぎ目は初めと同じ並び（期外収縮 → 洞調律など）の所にする
  // （端の拍の種類は、となりの拍から決めているので当てにならない。2段脈がつなぎ目でくずれないように）
  const open = (i: number) => all[i].t[1] < (all[i + 1].p ? all[i + 1].p![0] : all[i + 1].qrs[0]);
  let first = 0;
  while (first < all.length - 3 && !open(first)) first++;
  let last = all.length - 2;
  while (last > first + 1 && !(open(last) && all[last].kind === all[first].kind && all[last + 1].kind === all[first + 1].kind)) last--;
  if (last <= first + 1) last = all.length - 2;
  const start = seamBetween(all[first], all[first + 1], freeP);
  const end = seamBetween(all[last], all[last + 1], freeP);
  const shift = (w: [number, number]): [number, number] => [w[0] - start, w[1] - start];
  const beats = all.slice(first + 1, last + 1).map((b) => ({ r: b.r - start, kind: b.kind, p: b.p ? shift(b.p) : null, qrs: shift(b.qrs), t: shift(b.t) }));
  const ps: LiveP[] = spec.atria === "dissociated" && record.p
    ? record.p.filter(([t]) => t - P_HALF >= start && t + P_HALF < end).map(([t, visible]) => ({ on: t - P_HALF - start, off: t + P_HALF - start, conducted: false, visible: visible === 1 }))
    : beats.flatMap((b) => (b.p ? [{ on: b.p[0], off: b.p[1], conducted: true, visible: true }] : []));
  let lo = 0;
  let hi = 0;
  for (let i = Math.floor(start * record.fs); i < Math.min(values.length, end * record.fs); i++) {
    lo = Math.min(lo, values[i]);
    hi = Math.max(hi, values[i]);
  }
  const atrialRate = record.measures.atrial ?? 260;
  const flutterPhase = spec.atria === "flutter" ? findFlutterPhase(record, start, end - start, beats, 60 / atrialRate) : 0;
  return { spec, lead, fs: record.fs, values, start, length: end - start, beats, ps: spec.atria === "svt" ? retrograde(beats) : ps, atrialRate, flutterPhase, range: [lo, hi] };
}

/**
 * 発作性上室頻拍: 心房は、房室結節のまわりを回る電気で QRS 波とほぼ同時に下から逆向きに興奮する（逆行性の P 波。QRS 波に重なって見えない）。
 * 3Dで心房を光らせるために、見えない P 波として持つ（模式）
 */
function retrograde(beats: LiveBeat[]): LiveP[] {
  return beats.map((b) => ({ on: b.qrs[0] + 0.01, off: b.qrs[0] + 0.08, conducted: false, visible: false }));
}

/** くり返す所を目で決めた見本（2度房室ブロック・心室頻拍・心室細動・心静止）: loop の始めから終わりまで */
function loopLive(record: LiveRecord, spec: LiveSpec, lead: Lead, values: Float32Array, all: LiveBeat[], loop: [number, number]): Live {
  const [start, end] = loop;
  const shift = (w: [number, number]): [number, number] => [w[0] - start, w[1] - start];
  const beats = all.filter((b) => b.r >= start && b.r < end).map((b) => ({ r: b.r - start, kind: b.kind, p: b.p ? shift(b.p) : null, qrs: shift(b.qrs), t: shift(b.t) }));
  const ps: LiveP[] = freeAtria(spec) && record.p
    ? record.p.filter(([t]) => t - P_HALF >= start && t + P_HALF < end).map(([t, visible, conducted]) => ({ on: t - P_HALF - start, off: t + P_HALF - start, conducted: conducted === 1, visible: visible === 1 }))
    : [];
  let lo = 0;
  let hi = 0;
  for (let i = Math.floor(start * record.fs); i < Math.min(values.length, end * record.fs); i++) {
    lo = Math.min(lo, values[i]);
    hi = Math.max(hi, values[i]);
  }
  return { spec, lead, fs: record.fs, values, start, length: end - start, beats, ps, atrialRate: record.measures.atrial ?? 60, flutterPhase: 0, range: [lo, hi] };
}

/**
 * 心房粗動の F 波の時刻を記録に合わせる: II 誘導で、F 波の間隔ごとに並べた時刻の下りの傾きの合計がいちばん急になるずれ
 * （QRS 波の所は除く）。F 波は II 誘導で下向きののこぎりの歯なので、急な下りの初めを心房の興奮の初めとする
 */
function findFlutterPhase(record: LiveRecord, start: number, length: number, beats: LiveBeat[], period: number): number {
  const lead = record.leads[LEADS.indexOf("II")];
  const v = (t: number) => {
    const x = Math.max(0, Math.min(lead.length - 1, Math.round((start + t) * record.fs)));
    return lead[x] * record.unit;
  };
  const inQrs = (t: number) => beats.some((b) => t > b.qrs[0] - 0.03 && t < b.qrs[1] + 0.03);
  let best = 0;
  let bestScore = Infinity;
  for (let phase = 0; phase < period; phase += 0.004) {
    let score = 0;
    for (let t = phase; t < length - 0.03; t += period) if (!inQrs(t)) score += v(t + 0.03) - v(t);
    if (score < bestScore) {
      bestScore = score;
      best = phase;
    }
  }
  return best;
}

/** 心房粗動の F 波の時刻（モニターの時刻。くり返しごとに記録に合わせる） */
export function flutterAround(live: Live, from: number, to: number): number[] {
  const out: number[] = [];
  const L = live.length;
  const period = 60 / live.atrialRate;
  for (let k = Math.floor(from / L) - 1; k <= Math.floor(to / L) + 1; k++) {
    for (let t = live.flutterPhase; t < L; t += period) {
      const at = t + k * L;
      if (at >= from && at <= to) out.push(at);
    }
  }
  return out;
}

const mod = (t: number, length: number) => ((t % length) + length) % length;

function sampleAt(values: Float32Array, fs: number, t: number): number {
  const x = Math.max(0, Math.min(values.length - 1.001, t * fs));
  const i = Math.floor(x);
  return values[i] + (values[i + 1] - values[i]) * (x - i);
}

/** 3次（Catmull-Rom）の補間。モニターを大きくして 1 秒あたりの画素が記録の点より多くなっても、波が折れ線に見えないように */
function sampleCubic(values: Float32Array, fs: number, t: number): number {
  const x = Math.max(1, Math.min(values.length - 2.001, t * fs));
  const i = Math.floor(x);
  const u = x - i;
  const p0 = values[i - 1];
  const p1 = values[i];
  const p2 = values[i + 1];
  const p3 = values[i + 2];
  return p1 + 0.5 * u * (p2 - p0 + u * (2 * p0 - 5 * p1 + 4 * p2 - p3 + u * (3 * (p1 - p2) + p3 - p0)));
}

/** モニターの時刻 time（秒。0 からどこまでも進む）の波の高さ（mV）。smooth は3次の補間（描く用） */
export function liveValue(live: Live, time: number, smooth = false): number {
  const sample = smooth ? sampleCubic : sampleAt;
  const tau = mod(time, live.length);
  const x = sample(live.values, live.fs, live.start + tau);
  if (tau <= live.length - BLEND) return x;
  // つなぎ目の手前は、くり返しの初めの直前の記録へまぜていく（初めにつながる）
  const w = (tau - (live.length - BLEND)) / BLEND;
  return x * (1 - w) + sample(live.values, live.fs, live.start - (live.length - tau)) * w;
}

/** time の前後の拍（モニターの時刻。くり返しをほどいて並べる） */
export function beatsAround(live: Live, from: number, to: number): LiveBeat[] {
  const out: LiveBeat[] = [];
  const L = live.length;
  for (let k = Math.floor(from / L) - 1; k <= Math.floor(to / L) + 1; k++) {
    const o = k * L;
    for (const b of live.beats) {
      if (b.t[1] + o < from - 1 || b.qrs[0] + o > to + 1) continue;
      out.push({ r: b.r + o, kind: b.kind, p: b.p ? [b.p[0] + o, b.p[1] + o] : null, qrs: [b.qrs[0] + o, b.qrs[1] + o], t: [b.t[0] + o, b.t[1] + o] });
    }
  }
  return out;
}

export function psAround(live: Live, from: number, to: number): LiveP[] {
  const out: LiveP[] = [];
  const L = live.length;
  for (let k = Math.floor(from / L) - 1; k <= Math.floor(to / L) + 1; k++) {
    const o = k * L;
    for (const p of live.ps) if (p.off + o >= from - 1 && p.on + o <= to + 1) out.push({ ...p, on: p.on + o, off: p.off + o });
  }
  return out;
}

export type LiveWave = "p" | "pq" | "qrs" | "st" | "t" | "rest";

/** 波の名前を書く所（モニターの時刻） */
export interface LiveMark {
  kind: "p" | "qrs" | "t" | "pvc";
  from: number;
  to: number;
}

export function liveMarks(live: Live, from: number, to: number): LiveMark[] {
  const marks: LiveMark[] = [];
  const inside = (a: number, b: number) => b >= from && a <= to;
  const free = freeAtria(live.spec);
  if (free) {
    for (const p of psAround(live, from, to)) if (p.visible && inside(p.on, p.off)) marks.push({ kind: "p", from: p.on, to: p.off });
  }
  for (const b of beatsAround(live, from, to)) {
    if (b.p && !free && inside(b.p[0], b.p[1])) marks.push({ kind: "p", from: b.p[0], to: b.p[1] });
    if (inside(b.qrs[0], b.qrs[1])) marks.push({ kind: b.kind === "ectopic" && live.spec.ventricles !== "vt" ? "pvc" : "qrs", from: b.qrs[0], to: b.qrs[1] });
    if (inside(b.t[0], b.t[1])) marks.push({ kind: "t", from: b.t[0], to: b.t[1] });
  }
  return marks.sort((a, b) => a.from - b.from);
}

/** その瞬間に心臓で起きていること */
export interface LiveState {
  wave: LiveWave;
  /** 今の拍（QRS が始まった最後の拍）。T 波が終わって少したったら null */
  beat: LiveBeat | null;
  /** 次の拍（PQ のとき、伝わっていく先） */
  next: LiveBeat | null;
  /** 今の P 波（心房の興奮。始まりから 0.3 秒まで） */
  p: LiveP | null;
  /** 房室結節: 通している（PQ）・止めている（3度房室ブロックで P 波のあと） */
  avn: "pass" | "block" | null;
  /** 心室・心房の縮み（0〜1） */
  ventricle: number;
  atrium: number;
  /** 心拍数（/分。今の拍とその前の拍の RR から） */
  hr: number | null;
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export function liveState(live: Live, time: number): LiveState {
  const beats = beatsAround(live, time - 2, time + 2);
  const ps = psAround(live, time - 2, time + 2);
  let beat: LiveBeat | null = null;
  let next: LiveBeat | null = null;
  for (const b of beats) {
    if (b.qrs[0] <= time) {
      if (!beat || b.qrs[0] > beat.qrs[0]) beat = b;
    } else if (!next || b.qrs[0] < next.qrs[0]) next = b;
  }
  // 心拍数は、time までの最後の2つの R の間隔から
  const rs = beats.map((b) => b.r).filter((r) => r <= time).sort((a, b) => a - b);
  const hr = rs.length >= 2 ? 60 / (rs[rs.length - 1] - rs[rs.length - 2]) : null;
  const p = ps.filter((x) => x.on <= time && time < x.on + 0.3).sort((a, b) => b.on - a.on)[0] ?? null;

  let wave: LiveWave = "rest";
  let avn: LiveState["avn"] = null;
  if (beat && time < beat.qrs[1]) wave = "qrs";
  else if (beat && time < beat.t[0]) wave = "st";
  else if (beat && time < beat.t[1]) wave = "t";
  if (freeAtria(live.spec)) {
    const inP = ps.find((x) => x.on <= time && time < x.off);
    if (inP && (wave === "rest" || (inP.visible && wave !== "qrs"))) wave = "p";
    // 伝わらない P 波のあと、房室結節で止まる
    if (ps.some((x) => !x.conducted && x.off <= time && time < x.off + 0.12)) avn = "block";
  }
  if (live.spec.atria !== "dissociated" && wave === "rest" && next?.p && time >= next.p[0]) {
    wave = time < next.p[1] ? "p" : "pq";
    if (wave === "pq") avn = "pass";
  }
  // 発作性上室頻拍: 電気が房室結節のまわりを回り続ける
  if (live.spec.atria === "svt" && wave !== "qrs") avn = "pass";

  let ventricle = 0;
  for (const b of beats) {
    if (b.qrs[0] > time) continue;
    const c = smooth(b.qrs[0] + 0.03, b.qrs[0] + 0.16, time) * (1 - smooth(b.t[0] + 0.02, b.t[1] + 0.06, time));
    ventricle = Math.max(ventricle, c);
  }
  let atrium = 0;
  for (const x of ps) {
    if (x.on > time) continue;
    atrium = Math.max(atrium, smooth(x.on + 0.05, x.on + 0.13, time) * (1 - smooth(x.on + 0.15, x.on + 0.3, time)));
  }
  const active = beat && time < beat.t[1] + 0.12 ? beat : null;
  return { wave, beat: active, next, p, avn, ventricle, atrium, hr };
}

/**
 * 伝わる所でスロー（docs/心電図の見せ方.md ⑥）。興奮が広がる間は 0.1 秒ほどしかなく、そのままでは光が一瞬で全体に回って見えるので、
 * その間だけ時計を遅くする。spread は P 波（洞房結節から心房へ）とヒス束から QRS 波の終わりまで、wait は房室結節で待つ間
 */
export const SPREAD_RATE = { spread: 0.14, wait: 0.4, fast: 0.45 } as const;
/** ヒス束を通るのは QRS 波の始まりの何秒前からか（src/ecg-heart.ts の房室束と同じ） */
const HIS_LEAD = 0.05;

/** 今の時計の進み方（1 はそのまま、小さいほどゆっくり）。端は 0.02 秒かけてなめらかに */
export function spreadRate(live: Live, time: number): number {
  const edge = 0.02;
  const inside = (a: number, b: number) => (b <= a ? 0 : smooth(a - edge, a, time) * (1 - smooth(b, b + edge, time)));
  let spread = 0;
  let wait = 0;
  if (live.spec.atria === "sinus" || freeAtria(live.spec)) {
    for (const p of psAround(live, time - 1, time + 1)) spread = Math.max(spread, inside(p.on - 0.01, p.off));
  }
  for (const b of beatsAround(live, time - 1, time + 1)) {
    const through = b.kind !== "ectopic" && b.kind !== "escape";
    spread = Math.max(spread, inside(b.qrs[0] - (through ? HIS_LEAD : 0.01), b.qrs[1] + 0.01));
    if (through && b.p) wait = Math.max(wait, inside(b.p[1], b.qrs[0] - HIS_LEAD));
  }
  // 速いこと自体が大事な見本（発作性上室頻拍・心室頻拍）は、スローを弱く
  const k = live.spec.atria === "svt" || live.spec.ventricles === "vt" ? SPREAD_RATE.fast : SPREAD_RATE.spread;
  return Math.min(1 - (1 - k) * spread, 1 - (1 - SPREAD_RATE.wait) * wait);
}

/**
 * 今、合図がある所（3Dの札を光らせる。null はどこも伝わっていない間）。順に 洞房結節 → 心房 → 房室結節 → ヒス束 → 脚と心室。
 * 脚ブロックは、先に興奮する側から遅れる側へ移る
 */
export function signalAt(live: Live, time: number): HeartFocus[] | null {
  const s = live.spec;
  if (s.atria === "sinus" || s.atria === "dissociated") {
    for (const p of psAround(live, time - 1, time + 1)) {
      if (time >= p.on && time < p.on + 0.03) return ["san", "ra"];
      if (time >= p.on + 0.03 && time < p.off) return ["ra", "la"];
      // 3度房室ブロック・2度房室ブロックの抜ける P 波: 房室結節で止まる
      if (freeAtria(s) && !p.conducted && time >= p.off && time < p.off + 0.12) return ["avn"];
    }
  }
  if (s.ventricles === "vf") return ["rv", "lv"];
  for (const b of beatsAround(live, time - 1, time + 1)) {
    const [q0, q1] = b.qrs;
    if (time >= q0 && time < q1) {
      const half = time < (q0 + q1) / 2;
      if (b.kind === "ectopic") return ["ectopic", "lv", "rv"];
      if (b.kind === "escape") return ["escape", "rv", "lv"];
      if (s.ventricles === "wpw") return half ? ["kent", "rv"] : ["his", "rv", "lv"];
      if (s.ventricles === "rbbb") return half ? ["lbb", "lv"] : ["rv"];
      if (s.ventricles === "lbbb") return half ? ["rbb", "rv"] : ["lv"];
      return half ? ["rbb", "lbb", "rv", "lv"] : ["purkinje", "rv", "lv"];
    }
    if (b.kind === "ectopic" || b.kind === "escape") continue;
    if (time >= q0 - HIS_LEAD && time < q0) return ["his", "avn"];
    if (b.p && time >= b.p[1] && time < q0 - HIS_LEAD) return ["avn"];
  }
  if (s.atria === "svt") return ["avn"];
  return null;
}

/** 今の一言（モニターの上）。title は波の名前、note は日常の言葉で */
export function liveCaption(spec: LiveSpec, state: LiveState): { title: string; note: string } {
  const kind = state.beat?.kind;
  switch (state.wave) {
    case "p":
      if (spec.atria === "blocked" && state.p && !state.p.conducted) return { title: "P 波（ここで抜ける）", note: "房室結節で止まり、この P 波のあとには QRS 波が来ない" };
      return spec.atria === "dissociated"
        ? { title: "P 波（伝わらない）", note: "心房は興奮したが、房室結節で止まって心室へ伝わらない" }
        : { title: "P 波", note: "心房にスイッチが入る（洞房結節から心房へ広がる）" };
    case "pq":
      if (spec.id === "first-degree-av-block") return { title: "PQ（長い）", note: "房室結節で、いつもより長く待っている" };
      if (spec.atria === "blocked") return { title: "PQ（だんだん長く）", note: "房室結節での待ち時間が、拍ごとに長くなっていく" };
      if (spec.ventricles === "wpw") return { title: "PQ（短い）", note: "近道（副伝導路）から、心室へ早く伝わりはじめる" };
      return { title: "PQ", note: "房室結節で少し待つ（心電図は平ら）" };
    case "qrs":
      if (spec.ventricles === "vt") return { title: "幅の広い QRS 波（心室頻拍）", note: "心室の1か所から速く打つ。刺激伝導系を通らないので幅が広い" };
      if (spec.atria === "svt") return { title: "QRS 波（とても速い）", note: "房室結節のまわりを回る電気が、1周ごとに心室へ伝わる" };
      if (kind === "ectopic") return { title: "形のちがう拍（期外収縮）", note: "心室の1か所が勝手に興奮。刺激伝導系を通らないので幅が広い" };
      if (kind === "escape") return { title: "QRS 波（補充調律）", note: "心室が自分で出した拍。遅く、幅が広い" };
      if (spec.ventricles === "rbbb") return { title: "QRS 波（右脚ブロック）", note: "右心室が遅れて興奮するので、幅が広い" };
      if (spec.ventricles === "lbbb") return { title: "QRS 波（左脚ブロック）", note: "左心室が遅れて興奮するので、幅が広い" };
      if (spec.ventricles === "wpw") return { title: "デルタ波と QRS 波", note: "近道から心室の一部が早く興奮しはじめ、立ち上がりがなだらかになる" };
      return { title: "QRS 波", note: "心室が一気に興奮する（このすぐあとに縮む）" };
    case "st":
      if (spec.injury === "inferior" || spec.injury === "anterior") return { title: "ST（上がっている）", note: "傷んだ心筋から電気がもれて、平らなはずの所が持ち上がる" };
      return { title: "ST", note: "心室がみな興奮して縮んでいる（平ら）" };
    case "t":
      if (spec.ventricles === "vt") return { title: "T 波（QRS 波と逆向き）", note: "戻る順も乱れるので、QRS 波と逆を向く" };
      return { title: "T 波", note: "心室が元に戻る（再分極）" };
    default:
      if (spec.ventricles === "vf") return { title: "心室細動", note: "心室がばらばらにふるえるだけ。QRS 波が無く、血液を送れない" };
      if (spec.ventricles === "asystole") return { title: "心静止（平ら）", note: "電気が出ていない。電極・感度・別の誘導も確かめる" };
      if (spec.ventricles === "vt") return { title: "すぐ次の拍", note: "心室が自分で速く打ち続けている（P 波は見えない）" };
      if (spec.atria === "svt") return { title: "P 波が見えない", note: "電気が房室結節のまわりを回り続けている" };
      if (spec.atria === "af") return { title: "f 波（心房細動）", note: "心房はばらばらに細かくふるえている（P 波が無い）" };
      if (spec.atria === "flutter") return { title: "F 波（心房粗動）", note: "右心房の中を、電気がぐるぐる回っている" };
      if (spec.atria === "dissociated") return { title: "休み", note: "心房と心室が、それぞれ自分の速さで打っている" };
      return { title: "休み", note: "次の合図を待つ" };
  }
}

/** 波の一言（モニターの欄の「波の名前」。日常の言葉を先に） */
export const WAVE_WORDS: { name: string; color: string; note: string }[] = [
  { name: "P 波", color: "#ffd23f", note: "心房にスイッチが入る（洞房結節から心房へ広がる）" },
  { name: "PQ", color: "#9aa39d", note: "房室結節で少し待つ（心房から心室へ血液を送り切る間）" },
  { name: "QRS 波", color: "#ff6b6b", note: "心室が一気に興奮する（このすぐあとに縮む）" },
  { name: "ST", color: "#9aa39d", note: "心室がみな興奮して縮んでいる（平ら）" },
  { name: "T 波", color: "#6fb3ff", note: "心室が元に戻る（再分極）" },
];

// ---------------------------------------------------------------- 1拍ずつ説明（docs/心電図の見せ方.md の案 A）

/** 波の色（モニターの名前の色と同じ） */
export const STEP_COLOR = { p: "#ffd23f", flat: "#e8fff0", qrs: "#ff6b6b", t: "#6fb3ff", pvc: "#ff9f43" } as const;

/** 3Dで「ここ」の印を付ける所（src/ecg-heart.ts の HeartSpot と、模式図の札） */
export type HeartFocus = "san" | "ra" | "la" | "avn" | "his" | "rbb" | "lbb" | "purkinje" | "rv" | "lv" | "kent" | "ectopic" | "escape";

/** 1コマ。spans は明るくする所、brackets は長さを測って見せる所（モニターの時刻） */
export interface BeatStep {
  key: "p" | "f" | "pq" | "qrs" | "st" | "t" | "rr" | "pvc" | "pause" | "dissociation" | "nop" | "prolong" | "drop" | "vf" | "count" | "flat" | "check";
  /** 波の名前（吹き出しの1行目） */
  title: string;
  /** 何が起きているか（2行まで） */
  note: string;
  /** なぜ（くわしく だけ。1〜2行） */
  why: string;
  spans: { from: number; to: number; color: string }[];
  brackets: { from: number; to: number; label: string }[];
  /** 吹き出しの矢印の向く時刻（null は矢印なし） */
  anchor: number | null;
  /** 心臓をゆっくり動かして見せる時刻の範囲 */
  play: [number, number];
  focus: HeartFocus[];
}

export interface BeatTour {
  beat: LiveBeat;
  /** モニターに映す範囲（止めた画面） */
  view: [number, number];
  steps: BeatStep[];
}

const sec = (x: number) => `${x.toFixed(2)} 秒`;
const perMin = (x: number) => Math.round(60 / x);

/** 3度房室ブロックの見本で、拍 b の前の平らな所（前の拍の T 波のあと）に、まるごと見える P 波 */
function freeP(live: Live, prev: LiveBeat, b: LiveBeat): LiveP | null {
  return psAround(live, prev.t[1], b.qrs[0])
    .filter((p) => p.visible && p.on > prev.t[1] + 0.02 && p.off < b.qrs[0] - 0.02)
    .sort((x, y) => y.on - x.on)[0] ?? null;
}

/**
 * 1拍を P → PQ → QRS → ST → T のコマに分ける（near に近い拍。見本によって f 波・RR・期外収縮・休み・房室解離のコマを足す）。
 * 期外収縮の見本は、期外収縮の直前のふつうの拍を選ぶ
 */
export function beatTour(live: Live, near: number): BeatTour {
  const s = live.spec;
  if (s.ventricles === "vf" || s.ventricles === "asystole") return rhythmlessTour(live, near);
  const list = beatsAround(live, near - live.length, near + live.length).sort((a, b) => a.r - b.r);
  const ok = (i: number) => {
    const b = list[i];
    if (s.ventricles === "vt") return true;
    if (b.kind === "ectopic") return false;
    // 2度房室ブロック: 抜けた P 波のすぐあとの拍（PQ がいちばん短い。そこから延びていく）
    if (s.atria === "blocked") return !!b.p && psAround(live, list[i - 1].qrs[1], b.qrs[0]).some((p) => !p.conducted && p.on > list[i - 1].qrs[1] && p.off < b.qrs[0]);
    if (s.pvc) return list[i + 1].kind === "ectopic" && i + 2 < list.length && !!b.p;
    if (s.atria === "sinus") return !!b.p;
    if (s.atria === "dissociated") return !!freeP(live, list[i - 1], b);
    // 心房細動: 前後の RR がはっきりちがう拍（ばらばらが見える）
    if (s.atria === "af") return Math.abs(list[i + 1].r - 2 * b.r + list[i - 1].r) > 0.15;
    return true;
  };
  let i = -1;
  for (let k = 1; k < list.length - 2; k++) if (ok(k) && (i < 0 || Math.abs(list[k].r - near) < Math.abs(list[i].r - near))) i = k;
  if (i < 0) i = list.findIndex((b, k) => k > 0 && k < list.length - 2 && b.kind !== "ectopic");
  const prev = list[i - 1];
  const b = list[i];
  const next = list[i + 1];
  const C = STEP_COLOR;
  const steps: BeatStep[] = [];
  const mid = (w: [number, number]) => (w[0] + w[1]) / 2;
  const w = b.qrs[1] - b.qrs[0];

  // 心房
  if ((s.atria === "sinus" || s.atria === "blocked") && b.p) {
    const p = b.p;
    steps.push({
      key: "p", title: "P 波", note: "洞房結節から出た合図が、左右の心房に広がる（心房が興奮する）",
      why: `心房の筋はうすいので、小さく丸い波になる。この拍の幅は ${sec(p[1] - p[0])}`,
      spans: [{ from: p[0], to: p[1], color: C.p }], brackets: [], anchor: mid(p), play: [p[0] - 0.02, p[1] + 0.03], focus: ["san", "ra", "la"],
    });
    const pr = b.qrs[0] - p[0];
    const pq = s.atria === "blocked"
      ? { title: "PQ（いちばん短い）", note: `抜けた直後のこの拍は、房室結節で待つ時間が短い（${sec(pr)}）`, why: "このあと拍ごとに延びていき、とうとう抜ける" }
      : s.id === "first-degree-av-block"
      ? { title: "PQ（長い）", note: `房室結節で、いつもより長く待たされている。P の初めから QRS まで ${sec(pr)}`, why: "ふつうは 0.12〜0.20 秒。遅れるが、どの P 波のあとにも QRS 波は来る" }
      : s.ventricles === "wpw"
        ? { title: "PQ（短い）", note: "近道（副伝導路）を通り、房室結節で待たずに心室へ伝わりはじめる", why: `P の初めから QRS まで ${sec(pr)}。ふつうの 0.12 秒より短い` }
        : { title: "PQ（平ら）", note: "合図が房室結節で少し待たされる。その間に心房が血液を心室へ送り切る", why: `房室結節は小さく、体の表面からは見えないので平ら。PQ 時間は ${sec(pr)}（ふつう 0.12〜0.20 秒）` };
    const flat: [number, number] = [Math.min(p[1], b.qrs[0] - 0.01), b.qrs[0]];
    steps.push({
      key: "pq", ...pq, spans: [{ from: flat[0], to: flat[1], color: C.flat }], brackets: [{ from: p[0], to: b.qrs[0], label: sec(pr) }],
      anchor: mid([p[0], b.qrs[0]]), play: [p[1] - 0.01, b.qrs[0] + 0.01], focus: s.ventricles === "wpw" ? ["avn", "kent"] : ["avn", "his"],
    });
  } else if (s.atria === "af" || s.atria === "flutter") {
    const f: [number, number] = [prev.t[1] + 0.02, b.qrs[0] - 0.01];
    steps.push(s.atria === "af"
      ? {
        key: "f", title: "f 波（P 波が無い）", note: "基線が細かくゆれるだけ。心房のあちこちが、ばらばらに興奮している",
        why: "1分に 350〜600 回の小さな興奮。まとまらないので、心房は縮まずふるえるだけ",
        spans: [{ from: f[0], to: f[1], color: C.p }], brackets: [], anchor: mid(f), play: f, focus: ["ra", "la"],
      }
      : {
        key: "f", title: "F 波（のこぎりの歯）", note: "同じ形のぎざぎざが並ぶ。右心房の中を、電気がぐるぐる回っている",
        why: `この記録では1分に約 ${Math.round(live.atrialRate)} 回。房室結節は、そのうち何回かに1回だけ心室へ通す`,
        spans: [{ from: f[0], to: f[1], color: C.p }], brackets: [], anchor: mid(f), play: f, focus: ["ra", "avn"],
      });
  } else if (s.atria === "dissociated") {
    const p = freeP(live, prev, b);
    if (p) steps.push({
      key: "p", title: "P 波（伝わらない）", note: "心房は興奮するが、房室結節で止まり、心室へは伝わらない",
      why: "心房は洞房結節の速さで、心室とは関係なく打っている",
      spans: [{ from: p.on, to: p.off, color: C.p }], brackets: [], anchor: (p.on + p.off) / 2, play: [p.on - 0.02, p.off + 0.15], focus: ["san", "avn"],
    });
  }

  // 心室
  const qrsText = (): Pick<BeatStep, "title" | "note" | "why"> => {
    const width = `この拍の幅は ${sec(w)}`;
    if (s.ventricles === "vt") return { title: "幅の広い QRS 波", note: "心室の1か所から出た興奮が、刺激伝導系を通らず筋から筋へゆっくり広がる", why: `幅は約 ${sec(w)}（ふつうは 0.10 秒以内）。どの拍も同じ所から出るので同じ形（単形性）` };
    if (s.atria === "svt") return { title: "QRS 波（幅は細い）", note: "回っている電気が1周ごとに刺激伝導系を通り、心室が速く興奮する", why: `心室へはふつうの道を通るので、幅は細いまま（${sec(w)}）。心室で起きる心室頻拍との見分け目` };
    if (b.kind === "escape") return { title: "QRS 波（補充調律）", note: "心室が自分で出した拍。刺激伝導系を通らないので、幅が広くゆっくり", why: `上からの合図が来ないと、下の場所が代わりに拍を出す。この記録では1分に約 ${perMin(next.r - b.r)} 回` };
    switch (s.ventricles) {
      case "rbbb": return { title: "QRS 波（右脚ブロック）", note: "右脚が伝えないので、右心室が左から中隔を越えて遅れて興奮する", why: `筋から筋へ伝わるのは遅いので、幅が 0.12 秒以上になる。${width}` };
      case "lbbb": return { title: "QRS 波（左脚ブロック）", note: "左脚が伝えないので、厚い左心室が右から中隔を渡って遅れて興奮する", why: `筋から筋へ伝わるのは遅いので、幅が 0.12 秒以上になる。${width}` };
      case "wpw": return { title: "デルタ波と QRS 波", note: "近道から心室の一部が早く興奮しはじめ、立ち上がりがなだらかになる", why: `少し遅れて刺激伝導系からも伝わる。早く始まる分、幅が少し広い。${width}` };
      default: break;
    }
    if (s.injury === "old-anterior") return { title: "QRS 波（QS 型）", note: "傷あと（瘢痕）は電気を起こさないので、R 波が無く深い下向きだけになる", why: "瘢痕は電気の窓になり、奥の心室が遠ざかる電気だけが見える" };
    if (s.injury === "old-inferior") return { title: "QRS 波（異常 Q 波）", note: "初めに幅の広い深い下向きの波。下の壁が瘢痕に置きかわっている", why: "幅 0.04 秒以上、または深さが R 波の 1/4 以上の Q 波を異常とする" };
    if (s.id === "lvh") return { title: "QRS 波（とても高い）", note: "厚くなった左心室の電気が大きいので、左へ向かう R 波がとても高い", why: "V5 の R 波と V1 の S 波を足して 3.5 mV より大きい（Sokolow-Lyon の基準）" };
    if (s.id === "lafb") return { title: "QRS 波（左脚前枝ブロック）", note: "左脚の前の枝が伝えず、左心室の前・上が最後に興奮する", why: `電気の向きが左上へかたよる（左軸偏位）。幅はあまり広がらない。${width}` };
    return { title: "QRS 波", note: "合図がヒス束・右脚・左脚・プルキンエ線維と速く伝わり、心室が一気に興奮する", why: `心室の筋は厚く、速い道を通るので、大きくとがった波になる（ふつう 0.10 秒以内）。${width}` };
  };
  const qrsFocus: HeartFocus[] = b.kind === "ectopic" ? ["ectopic", "rv", "lv"] : b.kind === "escape" ? ["escape", "rv", "lv"]
    : s.ventricles === "wpw" ? ["kent", "rv", "lv"]
      : s.ventricles === "rbbb" ? ["rbb", "rv"] : s.ventricles === "lbbb" ? ["lbb", "lv"] : ["his", "rbb", "lbb", "purkinje", "rv", "lv"];
  steps.push({ key: "qrs", ...qrsText(), spans: [{ from: b.qrs[0], to: b.qrs[1], color: C.qrs }], brackets: [], anchor: mid(b.qrs), play: [b.qrs[0] - 0.01, b.qrs[1] + 0.04], focus: qrsFocus });
  const st: [number, number] = [b.qrs[1], Math.max(b.qrs[1] + 0.02, b.t[0])];
  const acute = s.injury === "inferior" || s.injury === "anterior";
  // 心室頻拍は QRS 波から T 波へそのままつながり、平らな ST が無い
  if (s.ventricles !== "vt") steps.push({
    key: "st",
    ...(acute
      ? { title: "ST（上がっている）", note: "傷んだ心筋から電気がもれて、平らなはずの所が基線より持ち上がる", why: "傷の電流（障害電流）。詰まった冠動脈の場所で、上がる誘導が決まる" }
      : s.ventricles === "rbbb" || s.ventricles === "lbbb"
        ? { title: "ST", note: "心室がみな興奮し終わって、縮んでいる間", why: "脚ブロックでは、ST・T 波が QRS 波と逆向きになりやすい（二次性の変化）" }
        : { title: "ST（平ら）", note: "心室がみな興奮し終わって、縮んでいる間。どこも同じ状態なので平ら", why: "心室のどこも同じ電位なので、電気の差が無く基線と同じ高さになる" }),
    spans: [{ from: st[0], to: st[1], color: C.flat }], brackets: [], anchor: mid(st), play: st, focus: ["rv", "lv"],
  });
  steps.push({
    key: "t", title: "T 波", note: "心室が元に戻る（再分極）。次の拍の準備",
    why: s.ventricles === "vt" ? "興奮の順が乱れているので、戻る順も乱れ、QRS 波と逆向きになる" : "戻る順は興奮と逆（外側から内側）なので、ふつうは QRS 波と同じ向きになる",
    spans: [{ from: b.t[0], to: b.t[1], color: C.t }], brackets: [], anchor: mid(b.t), play: [b.t[0], b.t[1] + 0.05], focus: ["rv", "lv"],
  });

  // 見本ごとに足すコマ
  const qrsSpan = (x: LiveBeat, color: string = C.qrs) => ({ from: x.qrs[0], to: x.qrs[1], color });
  if (s.atria === "svt" || s.ventricles === "vt") {
    const rr = next.r - b.r;
    steps.push({
      key: "rr", title: "速く・同じ間隔", note: `R から次の R まで ${sec(rr)}。60 ÷ ${rr.toFixed(2)} ＝ 1分に約 ${perMin(rr)} 回`,
      why: s.ventricles === "vt" ? "1分に 100 回以上で、幅の広い同じ形の拍が3つ以上続くと心室頻拍" : "1分に 150 回以上で間隔がきっちり一定。急に始まり、急に止まる（洞性頻脈はだんだん速くなる）",
      spans: [qrsSpan(b), qrsSpan(next)], brackets: [{ from: b.r, to: next.r, label: sec(rr) }], anchor: (b.r + next.r) / 2, play: [b.qrs[0], next.qrs[1] + 0.04],
      focus: s.ventricles === "vt" ? ["ectopic"] : ["avn"],
    });
    steps.push(s.ventricles === "vt"
      ? {
        key: "nop", title: "P 波は見えない", note: "心房は心室と関係なく打っていることが多いが、幅の広い波にかくれて見えない",
        why: "P 波と関係なく幅の広い QRS 波が続くこと（房室解離）は、心室頻拍のしるし",
        spans: [{ from: b.qrs[0], to: next.qrs[0], color: C.p }], brackets: [], anchor: null, play: [b.qrs[0], next.qrs[0]], focus: ["ra", "la"],
      }
      : {
        key: "nop", title: "P 波が見えない", note: "心房も毎回興奮しているが、QRS 波とほぼ同時なので重なって見えない",
        why: "房室結節のまわりを回る電気が、心室と同時に心房へも逆向きに伝わる（逆行性の P 波）",
        spans: [{ from: b.qrs[0], to: b.qrs[1] + 0.06, color: C.p }], brackets: [], anchor: mid(b.qrs), play: [b.qrs[0] - 0.02, b.qrs[1] + 0.08], focus: ["avn", "ra", "la"],
      });
  } else if (s.atria === "blocked") {
    // 抜けた P 波の次の拍から、次に抜ける P 波まで
    const drop = psAround(live, b.qrs[0], b.qrs[0] + live.length + 1).filter((p) => !p.conducted && p.on > b.qrs[0]).sort((x, y) => x.on - y.on)[0];
    const group = list.filter((x) => x.p && x.r >= b.r && (!drop || x.r < drop.on));
    if (group.length >= 2) steps.push({
      key: "prolong", title: "PQ がだんだん長く", note: `PQ が ${group.map((x) => (x.qrs[0] - x.p![0]).toFixed(2)).join(" → ")} 秒と、拍ごとに延びる`,
      why: "房室結節は、伝えるたびに次を伝えるのが遅れていく（疲れるように）。延び方は初めがいちばん大きい",
      spans: group.map((x) => ({ from: x.p![0], to: x.qrs[0], color: C.flat })), brackets: group.map((x) => ({ from: x.p![0], to: x.qrs[0], label: sec(x.qrs[0] - x.p![0]) })),
      anchor: null, play: [group[0].p![0], group[group.length - 1].qrs[1]], focus: ["avn"],
    });
    if (drop) steps.push({
      key: "drop", title: "QRS 波が抜ける", note: "この P 波は房室結節で止まり、心室へ伝わらない。休んだあとは、また短い PQ からやり直す",
      why: "モビッツⅡ型は PQ が延びずに突然抜ける（ヒス束より下の障害で、完全房室ブロックになりやすく危ない）",
      spans: [{ from: drop.on, to: drop.off, color: C.p }], brackets: [], anchor: (drop.on + drop.off) / 2, play: [drop.on - 0.02, drop.off + 0.2], focus: ["avn"],
    });
  } else if (["normal", "sinus-tachycardia", "sinus-bradycardia"].includes(s.id)) {
    const rr = next.r - b.r;
    const word = s.id === "sinus-tachycardia" ? "速い" : s.id === "sinus-bradycardia" ? "遅い" : "ふつう";
    steps.push({
      key: "rr", title: `拍と拍の間（RR・${word}）`, note: `R から次の R まで ${sec(rr)}。60 ÷ ${rr.toFixed(2)} ＝ 1分に約 ${perMin(rr)} 回`,
      why: "ふつうは 0.6〜1.0 秒（1分に 60〜100 回）。間が短いほど速い",
      spans: [qrsSpan(b), qrsSpan(next)], brackets: [{ from: b.r, to: next.r, label: sec(rr) }], anchor: (b.r + next.r) / 2, play: [b.t[1], next.qrs[1] + 0.04], focus: ["san"],
    });
  } else if (s.atria === "af") {
    const a = b.r - prev.r;
    const c = next.r - b.r;
    steps.push({
      key: "rr", title: "拍の間がばらばら", note: `R と R の間が ${sec(a)}、${sec(c)} と決まりが無く、拍ごとにちがう`,
      why: "心房からの合図が不規則に房室結節を通るので、心室の拍もばらばら（絶対性不整脈）",
      spans: [qrsSpan(prev), qrsSpan(b), qrsSpan(next)], brackets: [{ from: prev.r, to: b.r, label: sec(a) }, { from: b.r, to: next.r, label: sec(c) }],
      anchor: b.r, play: [b.t[1], next.qrs[1] + 0.04], focus: ["avn"],
    });
  } else if (s.pvc) {
    const after = list[i + 2];
    steps.push({
      key: "pvc", title: "形のちがう拍（PVC）", note: "P 波の無い、幅の広い QRS 波が早めに来る。心室の1か所が勝手に興奮した",
      why: `刺激伝導系を通らず筋から筋へ伝わるので遅く、幅が広い（この拍は ${sec(next.qrs[1] - next.qrs[0])}）`,
      spans: [qrsSpan(next, C.pvc), { from: next.t[0], to: next.t[1], color: C.t }], brackets: [], anchor: mid(next.qrs),
      play: [next.qrs[0] - 0.02, next.t[1]], focus: ["ectopic", "rv", "lv"],
    });
    steps.push({
      key: "pause", title: "そのあとの長い休み", note: `早く来た拍（${sec(next.r - b.r)}）のあと、次のふつうの拍まで長く休む（${sec(after.r - next.r)}）`,
      why: "洞房結節は同じ速さで合図を出し続けるが、期外収縮の直後の合図は心室が受けつけない",
      spans: [qrsSpan(next, C.pvc), qrsSpan(after)], brackets: [{ from: b.r, to: next.r, label: sec(next.r - b.r) }, { from: next.r, to: after.r, label: sec(after.r - next.r) }],
      anchor: (next.r + after.r) / 2, play: [next.t[1], after.qrs[1] + 0.04], focus: ["san"],
    });
  } else if (s.atria === "dissociated") {
    const from = prev.qrs[0] - 0.1;
    const to = next.t[1] + 0.1;
    const ps = psAround(live, from, to).filter((p) => p.visible && p.on >= from && p.off <= to).sort((x, y) => x.on - y.on);
    const all = psAround(live, from - 3, to + 3).sort((x, y) => x.on - y.on);
    const gaps = all.slice(1).map((p, k) => p.on - all[k].on).sort((x, y) => x - y);
    const pp = gaps.length ? gaps[Math.floor(gaps.length / 2)] : 0.8;
    const brackets = [prev, b, next].flatMap((x) => {
      const before = all.filter((p) => p.on < x.qrs[0] - 0.02).pop();
      return before && before.visible && before.on >= from ? [{ from: before.on, to: x.qrs[0], label: sec(x.qrs[0] - before.on) }] : [];
    });
    steps.push({
      key: "dissociation", title: "P 波と QRS 波は関係が無い", note: "P 波どうし、QRS 波どうしは一定の間隔。P から QRS までの長さはばらばら",
      why: `心房は1分に約 ${perMin(pp)} 回、心室は約 ${perMin(next.r - b.r)} 回と、別々の速さで打つ（房室解離）`,
      spans: [...ps.map((p) => ({ from: p.on, to: p.off, color: C.p })), qrsSpan(prev), qrsSpan(b), qrsSpan(next)], brackets,
      anchor: null, play: [prev.qrs[0], next.t[1]], focus: ["avn"],
    });
  }

  // 映す範囲: どのコマの所も入るように（狭すぎるときは広げる）
  let lo = Infinity;
  let hi = -Infinity;
  for (const step of steps) {
    for (const x of [...step.spans, ...step.brackets]) {
      lo = Math.min(lo, x.from);
      hi = Math.max(hi, x.to);
    }
  }
  lo -= 0.15;
  hi += 0.15;
  const MIN = 1.4;
  if (hi - lo < MIN) {
    const c = (lo + hi) / 2;
    lo = c - MIN / 2;
    hi = c + MIN / 2;
  }
  return { beat: b, view: [lo, hi], steps };
}

/** 心室細動・心静止: 拍が無いので、モニターの見え方と、まず何をするかのコマ */
function rhythmlessTour(live: Live, near: number): BeatTour {
  const a = near - 1.3;
  const b = near + 1.3;
  const C = STEP_COLOR;
  const beat: LiveBeat = { r: near, kind: "ectopic", p: null, qrs: [near, near], t: [near, near] };
  const all = { from: a + 0.05, to: b - 0.05 };
  const steps: BeatStep[] = live.spec.ventricles === "vf"
    ? [
      {
        key: "vf", title: "形の無い波", note: "QRS 波も T 波も無く、形・高さ・間隔がばらばらの波だけが続く",
        why: "心室のあちこちで小さな興奮がばらばらに起こり（1分に 300 回以上）、まとまって縮めない",
        spans: [{ ...all, color: C.qrs }], brackets: [], anchor: null, play: [a, b], focus: ["rv", "lv"],
      },
      {
        key: "count", title: "心拍数は数えられない", note: "R 波が無いので、拍と拍の間も心拍数も決まらない（モニターの数字は --）",
        why: "脈も触れない心停止。すぐ人を呼び、胸骨圧迫と電気ショック（AED）。電気ショックで心室全体を一度にそろえて止める",
        spans: [{ ...all, color: C.flat }], brackets: [], anchor: null, play: [a, b], focus: ["rv", "lv"],
      },
    ]
    : [
      {
        key: "flat", title: "ほぼ平らな線", note: "心房も心室も電気を出していない。心臓は動いていない",
        why: "P 波だけが残ることもある（心室静止）。電気ショックは効かないので、胸骨圧迫と薬（アドレナリン）",
        spans: [{ ...all, color: C.flat }], brackets: [], anchor: null, play: [a, b], focus: ["san", "avn"],
      },
      {
        key: "check", title: "まず確かめる", note: "電極が外れていないか・感度（波の大きさ）・別の誘導でも平らか",
        why: "細かい心室細動が平らに見えることがある（それなら電気ショックが効く）",
        spans: [{ ...all, color: C.p }], brackets: [], anchor: null, play: [a, b], focus: ["rv", "lv"],
      },
    ];
  return { beat, view: [a, b], steps };
}

/** time を含むコマ（いちばん短い所を優先）。無ければ -1 */
export function stepAt(tour: BeatTour, time: number): number {
  let best = -1;
  let size = Infinity;
  tour.steps.forEach((step, k) => {
    for (const x of step.spans) {
      if (time >= x.from && time <= x.to && x.to - x.from < size) {
        best = k;
        size = x.to - x.from;
      }
    }
  });
  return best;
}

/**
 * 拡大して見せる範囲（案 D）: そのコマの明るくする所と長さを測る所に、両はしの余白を足す。
 * 短い波（P 波など）でも min 秒は映す。1拍全体（tour.view）より広くはしない
 */
export function stepView(tour: BeatTour, index: number, min = 0.6): [number, number] {
  const step = tour.steps[index];
  let lo = Infinity;
  let hi = -Infinity;
  for (const x of [...step.spans, ...step.brackets]) {
    lo = Math.min(lo, x.from);
    hi = Math.max(hi, x.to);
  }
  const pad = Math.max(0.06, (hi - lo) * 0.25);
  lo -= pad;
  hi += pad;
  if (hi - lo < min) {
    const c = (lo + hi) / 2;
    lo = c - min / 2;
    hi = c + min / 2;
  }
  return hi - lo >= tour.view[1] - tour.view[0] ? tour.view : [lo, hi];
}

/** 「モニターのここを見る」の文を、ふつうの字と押せる語（key は 1拍ずつ説明のコマ）に分ける（案 D） */
export function watchParts(text: string): { text: string; key?: BeatStep["key"] }[] {
  const parts: { text: string; key?: BeatStep["key"] }[] = [];
  const re = /\[([^\]]+)\]\(([a-z]+)\)/g;
  let at = 0;
  for (const m of text.matchAll(re)) {
    if (m.index! > at) parts.push({ text: text.slice(at, m.index) });
    parts.push({ text: m[1], key: m[2] as BeatStep["key"] });
    at = m.index! + m[0].length;
  }
  if (at < text.length) parts.push({ text: text.slice(at) });
  return parts;
}

/** 「モニターのここを見る」の印を外した文 */
export const watchText = (text: string): string => watchParts(text).map((p) => p.text).join("");

// ---------------------------------------------------------------- はしご図（案 B）

/**
 * はしご図の線。y は段の目盛り: 0〜1 が心房、1〜2 が房室結節（つなぎ目）、2〜3 が心室。
 * node は房室結節を通る線、accessory は副伝導路（WPW）、slow は脚ブロックで遅れる側、ectopic は期外収縮・補充調律
 */
export interface LadderLine {
  t0: number;
  y0: number;
  t1: number;
  y1: number;
  kind: "atrial" | "node" | "ventricle" | "slow" | "accessory" | "ectopic";
}

/** block は止まった所（赤い棒）、origin は興奮の出た所（期外収縮・補充調律） */
export interface LadderMark {
  t: number;
  y: number;
  kind: "block" | "origin";
}

const hash = (k: number) => {
  const x = Math.sin(k * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

export function ladder(live: Live, from: number, to: number): { lines: LadderLine[]; marks: LadderMark[] } {
  const s = live.spec;
  const lines: LadderLine[] = [];
  const marks: LadderMark[] = [];
  // 心房の線: P 波の初めから、P 波の幅の半分ほどで心房の段を下りきる
  const atrial = (on: number, off: number) => {
    const d = Math.min(0.06, Math.max(0.03, (off - on) * 0.55));
    lines.push({ t0: on, y0: 0, t1: on + d, y1: 1, kind: "atrial" });
    return on + d;
  };
  const beats = beatsAround(live, from - 1, to + 1);

  if (s.ventricles === "vf") {
    // 心室細動: 心室の段に短い線がばらばらに（模式。時刻から決めるので、描き直しても同じ形）
    const step = 0.03;
    for (let k = Math.floor((from - 1) / step); k * step <= to + 1; k++) {
      const t = k * step + hash(k) * 0.02;
      const y = 2.06 + hash(k + 0.37) * 0.5;
      lines.push({ t0: t, y0: y, t1: t + 0.02 + hash(k + 0.71) * 0.02, y1: Math.min(2.97, y + 0.3 + hash(k + 0.13) * 0.15), kind: "ectopic" });
    }
    return { lines: lines.filter((l) => Math.max(l.t0, l.t1) >= from && Math.min(l.t0, l.t1) <= to), marks };
  }
  if (s.atria === "dissociated" || s.atria === "blocked") {
    // 3度房室ブロック: どの P 波も房室結節の途中で止まる。2度房室ブロック: 伝わらない P 波だけ（伝わる P 波は下の拍ごとに）
    for (const p of psAround(live, from - 1, to + 1)) {
      if (p.conducted) continue;
      const a = atrial(p.on, p.off);
      lines.push({ t0: a, y0: 1, t1: a + 0.07, y1: 1.5, kind: "node" });
      marks.push({ t: a + 0.07, y: 1.5, kind: "block" });
    }
  } else if (s.atria === "af") {
    // 心房細動: 心房の段に短い線がばらばらに（時刻から決めるので、描き直しても同じ形）
    const step = 0.035;
    for (let k = Math.floor((from - 1) / step); k * step <= to + 1; k++) {
      const t = k * step + hash(k) * 0.02;
      const y = 0.06 + hash(k + 0.37) * 0.5;
      lines.push({ t0: t, y0: y, t1: t + 0.02 + hash(k + 0.71) * 0.015, y1: Math.min(0.97, y + 0.3 + hash(k + 0.13) * 0.15), kind: "atrial" });
    }
    for (const b of beats) lines.push({ t0: b.qrs[0] - 0.09, y0: 1, t1: b.qrs[0], y1: 2, kind: "node" });
  } else if (s.atria === "flutter") {
    // 心房粗動: のこぎりの歯の1つずつが房室結節へ入り、心室の拍の直前のものだけが通る（ほかは途中で止まる）
    const reach = (60 / live.atrialRate) * 0.85;
    const entries: number[] = [];
    for (const t of flutterAround(live, from - 1, to + 1)) {
      lines.push({ t0: t, y0: 0, t1: t + reach, y1: 1, kind: "atrial" });
      entries.push(t + reach);
    }
    const passed = new Set<number>();
    for (const b of beats) {
      const e = entries.filter((x) => x <= b.qrs[0] - 0.1).pop();
      if (e === undefined) continue;
      passed.add(e);
      lines.push({ t0: e, y0: 1, t1: b.qrs[0], y1: 2, kind: "node" });
    }
    for (const e of entries) {
      if (passed.has(e)) continue;
      lines.push({ t0: e, y0: 1, t1: e + 0.05, y1: 1.45, kind: "node" });
      marks.push({ t: e + 0.05, y: 1.45, kind: "block" });
    }
  }

  for (const b of beats) {
    const [q0, q1] = b.qrs;
    const w = q1 - q0;
    if (s.atria === "svt") {
      // 房室結節のまわりを回る: ゆっくり下りて心室へ、すぐ上へ戻って心房を逆向きに興奮させ、また下りる（模式）
      const rr = Math.max(0.24, ...beats.filter((x) => x.r > b.r).slice(0, 1).map((x) => x.r - b.r));
      lines.push({ t0: q0 - rr * 0.55, y0: 1, t1: q0, y1: 2, kind: "node" });
      lines.push({ t0: q0, y0: 2, t1: q0 + 0.03, y1: 1, kind: "node" });
      lines.push({ t0: q0 + 0.03, y0: 1, t1: q0 + 0.08, y1: 0, kind: "atrial" });
    }
    if (b.kind === "sinus" && b.p) {
      const a = atrial(b.p[0], b.p[1]);
      if (s.ventricles === "wpw") {
        // 近道はすぐ心室へ、房室結節は少し遅れて
        lines.push({ t0: a, y0: 1, t1: q0, y1: 2, kind: "accessory" });
        lines.push({ t0: a, y0: 1, t1: Math.max(q0 + 0.035, a + 0.09), y1: 2, kind: "node" });
      } else lines.push({ t0: a, y0: 1, t1: q0, y1: 2, kind: "node" });
    }
    if (b.kind === "ectopic" || b.kind === "escape") {
      // 心室の1か所から、上下へゆっくり広がる
      const y = b.kind === "ectopic" ? 2.55 : 2.3;
      marks.push({ t: q0, y, kind: "origin" });
      lines.push({ t0: q0, y0: y, t1: q0 + w * 0.85, y1: 3, kind: "ectopic" });
      lines.push({ t0: q0, y0: y, t1: q0 + w * 0.6 * (y - 2), y1: 2, kind: "ectopic" });
    } else if (s.ventricles === "rbbb" || s.ventricles === "lbbb") {
      lines.push({ t0: q0, y0: 2, t1: q0 + 0.05, y1: 3, kind: "ventricle" });
      lines.push({ t0: q0 + 0.02, y0: 2, t1: q1, y1: 3, kind: "slow" });
    } else if (s.ventricles === "wpw") {
      lines.push({ t0: q0, y0: 2, t1: q1, y1: 3, kind: "slow" });
      lines.push({ t0: q0 + 0.035, y0: 2, t1: q0 + 0.085, y1: 3, kind: "ventricle" });
    } else lines.push({ t0: q0, y0: 2, t1: q0 + Math.min(0.07, w * 0.7), y1: 3, kind: "ventricle" });
  }
  return {
    lines: lines.filter((l) => Math.max(l.t0, l.t1) >= from && Math.min(l.t0, l.t1) <= to),
    marks: marks.filter((m) => m.t >= from - 0.02 && m.t <= to + 0.02),
  };
}
