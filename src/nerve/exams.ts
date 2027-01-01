import type { KineticProp } from "../kinetic-props";
import type { Vec3 } from "../landmarks";
import { cutById, fingerPose, type CutSite, type NerveCut } from "../nerve-cut";
import { nerveModel, siteModel } from "../nerve-model";
import type { KineticPosture } from "../viewer";

/**
 * 手足の診察（神経を切るの「動かす」と「患者を診る」）。同じ声かけで、左（切っていない側）と右（切った側）を一緒に動かして比べる。
 * どこまで動くかは3通り:
 *   reach  … 筋骨格モデル。ふだんと同じ力の入れ方で、1つの関節がどこまで動くか（content/nerve-model.json の reaches・sites[].reach）
 *   task   … 筋骨格モデル。手首と指・足首が、残った筋と重力でどこに落ち着くか（tasks）
 *   sketch … 手で決めた模式の形（母指の対立・翼状肩甲など、筋骨格モデルに筋や動きが無いもの）
 * 画面は src/nerve/compare.ts、確かめは tests/nerve-exam.test.ts
 */
/**
 * OKサイン・対立・フロマンの角度は、母指の腹と相手の指の骨の先が触れ合う（骨の間が約1cm＝指の腹の厚みになる）ように、
 * 関節の角度を数値で解いて決めた値（2026-12-31）
 */
type Pose = Record<string, number>;

export interface LimbExam {
  id: string;
  limb: "upper" | "lower";
  /** 短い名前（ボタン） */
  ja: string;
  /** 診察の声かけ */
  call: string;
  kind: "reach" | "task" | "sketch";
  /** 止めておく関節（左右とも） */
  base: Pose;
  /** reach: 角度の範囲と、模型の答え（content/nerve-model.json の reaches の名前） */
  reach?: string;
  /** task: 始めの形と、模型の答え（tasks の名前） */
  task?: string;
  /** 始めの形（base に重ねる） */
  start: Pose;
  /** reach: 動きに合わせて一緒に曲げる関節（見せ方だけ。ふつうの行き着く角度のときの値） */
  along?: Pose;
  /** sketch: ふつうの形と、切ったときの形 */
  normal?: Pose;
  cut?: Pose;
  /** sketch: この形になる神経の切り方（"神経/切る所"） */
  sites?: string[];
  /** 見せる筋: [動きの図鑑の筋の語（頭ごと）, 切る所の lost・weak にある語] */
  muscles: [string, string][];
  from: Vec3;
  zoom?: number;
  posture?: KineticPosture;
  props?: KineticProp[];
  /** 立ったまま片足ずつ動かす（左 → 右の順） */
  alternate?: boolean;
  /** 動く範囲の広い関節（映す所を決める） */
  focus: string[];
  /** この関節で動く骨だけに寄って映す（手の形） */
  near?: string[];
}

const HANDS = { "wrist-flex": -10, ...fingerPose({ 2: [15, 15, 5], 3: [15, 15, 5], 4: [15, 15, 5], 5: [15, 15, 5] }) };
const STRAIGHT = fingerPose({});
const SEATED = { "hip-flex": 90, knee: 80 };
const STOOL: KineticProp[] = [{ kind: "stool" }];
const DELTOID: [string, string][] = ["acromial-part-of-deltoid", "clavicular-part-of-deltoid", "spinal-part-of-deltoid"].map((id) => [id, "deltoid"]);
const BICEPS: [string, string][] = [["long-head-of-biceps-brachii", "biceps-brachii"], ["short-head-of-biceps-brachii", "biceps-brachii"]];
const TRICEPS: [string, string][] = ["long", "lateral", "medial"].map((head) => [`${head}-head-of-triceps-brachii`, "triceps-brachii"]);
const QUADS: [string, string][] = ["rectus-femoris", "vastus-lateralis", "vastus-medialis"].map((id) => [id, "quadriceps-femoris"]);
const HAMS: [string, string][] = ["long-head-of-biceps-femoris", "semitendinosus", "semimembranosus"].map((id) => [id, "hamstrings"]);
const CALF: [string, string][] = ["lateral-head-of-gastrocnemius", "medial-head-of-gastrocnemius", "soleus"].map((id) => [id, "triceps-surae"]);
const same = (...ids: string[]): [string, string][] => ids.map((id) => [id, id]);
const BACK: Vec3 = [-0.15, 0.15, -1];
/** 前から、少し上から（前に出した両手を見る） */
const HANDS_VIEW: Vec3 = [-0.55, 0.62, 1];
/** 両手を顔の前に上げ、手のひらを見る人へ向ける（指の形がいちばんよく見える） */
const PALMS_UP = { "shoulder-flex": 48, "shoulder-rot": -14, elbow: 125, forearm: 165, "wrist-flex": 0 };
const PALMS_VIEW: Vec3 = [-0.12, 0.05, 1];
const FOREARMS_OUT = { "shoulder-flex": 80, forearm: 170, "shoulder-abd": 0 };

export const LIMB_EXAMS: LimbExam[] = [
  { id: "abduct", limb: "upper", ja: "腕を横に上げる", call: "両腕を横に上げてください", kind: "reach", reach: "shoulder-abd", base: { forearm: 80, elbow: 5 }, start: {}, muscles: [...DELTOID, ...same("supraspinatus", "infraspinatus")], from: BACK, focus: ["shoulder-abd"] },
  { id: "rotate-out", limb: "upper", ja: "腕を外へ開く（外旋）", call: "肘を体につけたまま、両手を外へ開いてください", kind: "reach", reach: "shoulder-er", base: { elbow: 90, forearm: 80, "shoulder-abd": 8 }, start: {}, muscles: [...same("infraspinatus", "teres-minor", "supraspinatus"), DELTOID[2]], from: [-0.2, 0.75, 1], focus: ["shoulder-rot", "elbow"] },
  { id: "elbow-flex", limb: "upper", ja: "肘を曲げる", call: "手のひらを前に向けて、両肘を曲げてください", kind: "reach", reach: "elbow-flex", base: { "shoulder-abd": 6 }, start: {}, muscles: [...BICEPS, ...same("brachialis", "brachioradialis")], from: [-0.55, 0.12, 1], focus: ["elbow"] },
  { id: "elbow-ext", limb: "upper", ja: "肘を伸ばす", call: "両腕を頭の上へ上げて、曲げた肘を伸ばしてください", kind: "reach", reach: "elbow-ext", base: { "shoulder-flex": 150, forearm: 80 }, start: {}, muscles: [...TRICEPS, ...same("anconeus")], from: [-0.9, 0.1, -0.75], focus: ["elbow"] },
  { id: "supinate", limb: "upper", ja: "手のひらを上へ返す", call: "肘を曲げたまま、両方の手のひらを上へ向けてください", kind: "reach", reach: "supination", base: { elbow: 90, "shoulder-abd": 6 }, start: {}, muscles: [...BICEPS, ...same("supinator")], from: [-0.25, 0.55, 1], focus: ["elbow", "forearm"] },
  { id: "pronate", limb: "upper", ja: "手のひらを下へ返す", call: "肘を曲げたまま、両方の手のひらを下へ向けてください", kind: "reach", reach: "pronation", base: { elbow: 90, "shoulder-abd": 6 }, start: {}, muscles: same("pronator-teres", "flexor-carpi-radialis"), from: [-0.25, 0.55, 1], focus: ["elbow", "forearm"] },
  { id: "wrist-ext", limb: "upper", ja: "手首と指をそらす", call: "両腕を前に出して、手首と指をそらしてください", kind: "task", task: "extend", base: FOREARMS_OUT, start: { "wrist-flex": 35, ...fingerPose({ 2: [30, 25, 10], 3: [30, 25, 10], 4: [30, 25, 10], 5: [30, 25, 10] }) }, muscles: same("extensor-carpi-radialis-longus", "extensor-carpi-radialis-brevis", "extensor-digitorum", "extensor-carpi-ulnaris", "extensor-indicis"), from: [-1, 0.42, 0.75], focus: ["wrist-flex", "elbow"] },
  { id: "fist", limb: "upper", ja: "こぶしを握る", call: "両腕を前に出して、こぶしを握ってください", kind: "task", task: "fist", base: FOREARMS_OUT, start: { "wrist-flex": 0, ...STRAIGHT }, muscles: same("flexor-digitorum-superficialis", "flexor-digitorum-profundus", "flexor-carpi-radialis", "flexor-carpi-ulnaris"), from: HANDS_VIEW, focus: ["wrist-flex"], zoom: 0.84, near: ["wrist-flex"] },
  {
    id: "spread", limb: "upper", ja: "指を広げる", call: "手のひらをこちらへ向けて、指を思いきり広げてください", kind: "sketch", base: { ...PALMS_UP, ...STRAIGHT }, start: {},
    normal: { "mcp2-abd": 16, "mcp4-abd": -13, "mcp5-abd": -20, "thumb-abd": 5 }, muscles: same("dorsal-interossei-of-hand", "abductor-digiti-minimi-of-hand", "extensor-digitorum"), from: PALMS_VIEW, focus: ["wrist-flex"], zoom: 0.92, near: ["wrist-flex"],
  },
  {
    id: "straight-fingers", limb: "upper", ja: "指をまっすぐ伸ばす", call: "手のひらをこちらへ向けて、指をまっすぐ伸ばしてください", kind: "sketch", base: { ...PALMS_UP }, start: fingerPose({ 2: [35, 45, 20], 3: [35, 45, 20], 4: [35, 45, 20], 5: [35, 45, 20] }), normal: STRAIGHT,
    muscles: same("lumbricals-of-hand", "dorsal-interossei-of-hand", "palmar-interossei", "extensor-digitorum"), from: [-0.6, 0.1, 1], focus: ["wrist-flex"], zoom: 0.92, near: ["wrist-flex"],
  },
  {
    id: "ok", limb: "upper", ja: "OKサイン", call: "母指と示指で丸を作ってください", kind: "sketch", base: PALMS_UP, start: { ...HANDS, "thumb-abd": 10 },
    normal: { ...fingerPose({ 2: [74, 59, 32], 3: [20, 20, 8], 4: [12, 14, 6], 5: [6, 10, 5] }), "thumb-abd": 15, "thumb-flex": -22, "thumb-mp": 0, "thumb-ip": 32 },
    cut: { ...fingerPose({ 2: [78, 57, -8], 3: [20, 20, 8], 4: [12, 14, 6], 5: [6, 10, 5] }), "thumb-abd": 21, "thumb-flex": -15, "thumb-mp": 0, "thumb-ip": -12 },
    sites: ["median-nerve/forearm", "median-nerve/elbow"], muscles: same("flexor-pollicis-longus", "flexor-digitorum-profundus"), from: PALMS_VIEW, focus: ["wrist-flex"], zoom: 0.92, near: ["wrist-flex"],
  },
  {
    id: "oppose", limb: "upper", ja: "母指と小指をつける", call: "母指と小指の先をつけてください", kind: "sketch", base: PALMS_UP, start: { ...HANDS, "thumb-abd": 0 },
    normal: { ...fingerPose({ 2: [15, 15, 5], 3: [18, 18, 6], 4: [30, 28, 12], 5: [63, 46, 18] }), "thumb-abd": 47, "thumb-flex": 18, "thumb-mp": 15, "thumb-ip": 11 },
    cut: { ...fingerPose({ 2: [15, 15, 5], 3: [18, 18, 6], 4: [30, 28, 12], 5: [63, 46, 18] }), "thumb-abd": 0, "thumb-flex": 12, "thumb-mp": 10, "thumb-ip": 28 },
    sites: ["median-nerve/wrist", "median-nerve/elbow", "inferior-trunk-of-brachial-plexus/neck"], muscles: same("opponens-pollicis", "abductor-pollicis-brevis", "opponens-digiti-minimi-of-hand"), from: PALMS_VIEW, focus: ["wrist-flex"], zoom: 0.92, near: ["wrist-flex"],
  },
  {
    id: "pinch", limb: "upper", ja: "紙をはさむ（フロマン徴候）", call: "母指と示指で紙をはさんで、引っぱられないように押さえてください", kind: "sketch", base: { "shoulder-flex": 25, "shoulder-rot": -27, elbow: 95, forearm: 95, "wrist-flex": -10 }, start: { ...fingerPose({ 2: [25, 30, 10], 3: [30, 35, 15], 4: [32, 38, 15], 5: [35, 40, 18] }), "thumb-abd": 12 },
    normal: { ...fingerPose({ 2: [85, 71, 25], 3: [85, 75, 30], 4: [85, 78, 30], 5: [85, 78, 30] }), "thumb-abd": 10, "thumb-flex": -12, "thumb-mp": 0, "thumb-ip": -3 },
    cut: { ...fingerPose({ 2: [88, 92, 25], 3: [85, 85, 30], 4: [85, 85, 30], 5: [85, 85, 30] }), "thumb-abd": 7, "thumb-flex": -14, "thumb-mp": -18, "thumb-ip": 50 },
    sites: ["ulnar-nerve/elbow", "ulnar-nerve/wrist", "inferior-trunk-of-brachial-plexus/neck"], muscles: same("adductor-pollicis", "dorsal-interossei-of-hand", "flexor-pollicis-longus"), from: [-0.1, 0.4, 1], focus: ["wrist-flex"], zoom: 0.92, near: ["wrist-flex"],
  },
  {
    id: "hang", limb: "upper", ja: "腕を垂らす", call: "力を抜いて、両腕を体の横に垂らしてください", kind: "sketch", base: {}, start: { forearm: 80, elbow: 5, "shoulder-abd": 4 },
    cut: { "shoulder-abd": 0, "shoulder-rot": -45, "shoulder-flex": -8, elbow: 0, forearm: 150, "wrist-flex": 35, fingers: 25 },
    sites: ["superior-trunk-of-brachial-plexus/neck"], muscles: [...same("infraspinatus", "brachialis", "supinator"), DELTOID[0]], from: [-0.4, 0.1, 1], focus: ["shoulder-abd", "elbow"],
  },
  {
    id: "wall", limb: "upper", ja: "壁を押す", call: "両手で壁を押してください", kind: "sketch", base: { "shoulder-flex": 80, elbow: 12, forearm: 165, "wrist-flex": -72 }, start: { elbow: 40, "shoulder-flex": 70 },
    normal: { "girdle-protract": 8 }, cut: { "scap-unretract": 24, "scap-r1": -9, "girdle-protract": -4 },
    sites: ["long-thoracic-nerve/chest"], muscles: same("serratus-anterior"), from: [-0.3, 0.3, -1], focus: ["girdle-protract", "shoulder-flex"],
  },
  {
    id: "shrug", limb: "upper", ja: "肩をすくめる", call: "両肩をすくめてください", kind: "sketch", base: { forearm: 80, "shoulder-abd": 5 }, start: {},
    normal: { girdle: 12 }, cut: { girdle: 1.5 },
    sites: ["accessory-nerve/neck"], muscles: [["descending-part-of-trapezius", "trapezius"], ["transverse-part-of-trapezius", "trapezius"], ...same("levator-scapulae", "sternocleidomastoid")], from: [-0.15, 0.2, -1], focus: ["girdle"],
  },
  { id: "knee-up", limb: "lower", alternate: true, ja: "膝を上げる", call: "片足ずつ、膝を高く上げてください", kind: "reach", reach: "hip-flex", base: { knee: 5 }, start: {}, along: { knee: 85 }, muscles: same("iliacus", "psoas-major", "sartorius", "tensor-fasciae-latae"), from: [-1, 0.12, 0.8], focus: ["hip-flex", "knee"] },
  { id: "leg-out", limb: "lower", alternate: true, ja: "脚を横へ開く", call: "片足ずつ、脚を横へ開いてください", kind: "reach", reach: "hip-abd", base: { knee: 3 }, start: {}, muscles: same("gluteus-medius", "gluteus-minimus", "tensor-fasciae-latae"), from: BACK, focus: ["hip-abd", "knee"] },
  { id: "leg-in", limb: "lower", ja: "脚を閉じる", call: "あおむけで、開いた脚を閉じてください", kind: "reach", reach: "hip-add", base: { knee: 3 }, start: {}, muscles: same("adductor-longus", "adductor-magnus", "gracilis"), from: [0.1, 1.1, 1], posture: "supine", focus: ["hip-abd", "knee"] },
  { id: "leg-back", limb: "lower", alternate: true, ja: "脚を後ろへ上げる", call: "うつぶせで、膝を伸ばしたまま脚を持ち上げてください", kind: "reach", reach: "hip-ext", base: { knee: 3, ankle: -45 }, start: {}, muscles: [...same("gluteus-maximus"), ...HAMS], from: [-1, 0.35, -0.5], posture: "prone", focus: ["hip-flex", "knee"] },
  { id: "knee-ext", limb: "lower", ja: "膝を伸ばす", call: "腰かけて、両膝を伸ばしてください", kind: "reach", reach: "knee-ext", base: { "hip-flex": 90 }, start: {}, muscles: QUADS, from: [-1, 0.3, 0.9], props: STOOL, focus: ["knee"] },
  { id: "knee-flex", limb: "lower", alternate: true, ja: "膝を曲げる", call: "立って、かかとをお尻へ近づけるように膝を曲げてください", kind: "reach", reach: "knee-flex", base: {}, start: {}, muscles: [...HAMS, ["short-head-of-biceps-femoris", "short-head-of-biceps-femoris"]], from: [-1, 0.15, -0.6], focus: ["knee"] },
  { id: "toes-up", limb: "lower", ja: "つま先を上げる", call: "かかとをつけたまま、両方のつま先を上げてください", kind: "reach", reach: "ankle-df", base: SEATED, start: {}, muscles: same("tibialis-anterior", "extensor-digitorum-longus", "extensor-hallucis-longus"), from: [-0.9, 0.35, 1], props: STOOL, focus: ["ankle"] },
  { id: "toes-down", limb: "lower", ja: "つま先を下へ伸ばす", call: "両方のつま先を下へ伸ばしてください", kind: "reach", reach: "ankle-pf", base: SEATED, start: {}, muscles: CALF, from: [-1, 0.3, -0.35], props: STOOL, focus: ["ankle", "knee"] },
  { id: "sole-in", limb: "lower", ja: "足の裏を内へ向ける", call: "足の裏を向かい合わせるように、内へ向けてください", kind: "reach", reach: "inversion", base: { ...SEATED, ankle: -10 }, start: {}, muscles: same("tibialis-posterior", "tibialis-anterior"), from: [-0.2, 0.25, 1], props: STOOL, focus: ["ankle"] },
  { id: "sole-out", limb: "lower", ja: "足の裏を外へ向ける", call: "足の裏を外へ向けてください", kind: "reach", reach: "eversion", base: { ...SEATED, ankle: -10 }, start: {}, muscles: same("fibularis-longus", "fibularis-brevis"), from: [-0.35, 0.25, 1], props: STOOL, focus: ["ankle"] },
  { id: "toe-curl", limb: "lower", ja: "足の指を曲げる", call: "足の指を曲げてください", kind: "reach", reach: "toe-flex", base: { ...SEATED, ankle: -10 }, start: {}, muscles: same("flexor-digitorum-longus", "flexor-hallucis-longus"), from: [-0.7, 0.45, 1], props: STOOL, focus: ["ankle"] },
  { id: "toe-lift", limb: "lower", ja: "足の指をそらす", call: "足の指をそらしてください", kind: "reach", reach: "toe-ext", base: { ...SEATED, ankle: -10 }, start: {}, muscles: same("extensor-digitorum-longus", "extensor-hallucis-longus"), from: [-0.7, 0.45, 1], props: STOOL, focus: ["ankle"] },
];
export const limbExam = (id: string): LimbExam | undefined => LIMB_EXAMS.find((exam) => exam.id === id);

/** 肩甲骨の動きに合わせた関節のほかは、模型の関節の角度をそのままアプリの関節へ */
const angleOf = (exam: LimbExam, value: number): Pose => {
  const { joint } = nerveModel.reaches[exam.reach!];
  // 足の指は母趾も一緒に
  return joint === "toes" ? { toes: value, hallux: value } : { [joint]: value };
};

export interface ExamResult {
  exam: LimbExam;
  /** 始めの形・ふつう（左）・切った側（右）。どれも右の関節の名前で書く */
  start: Pose;
  normal: Pose;
  cut: Pose;
  /** 左右の違いが出るか */
  differs: boolean;
  how: "model" | "sketch";
  /** reach: どこまで動くか（°。始め・ふつう・切った側） */
  angle?: { start: number; normal: number; cut: number };
}

const key = (cut: NerveCut, site: CutSite) => `${cut.id}/${site.id}`;

/** 指を広げる: 広がる角度は残った骨間筋の力に比例（筋骨格モデルの「指を開く・閉じる」。指の側の靱帯の弾性とつり合う） */
function spreadLeft(cut: NerveCut, site: CutSite): number {
  return siteModel(cut.id, site.id)?.strength.find((row) => row.move === "spread")?.left ?? 1;
}
const scaled = (pose: Pose, k: number): Pose => Object.fromEntries(Object.entries(pose).map(([id, v]) => [id, v * k]));

/** その切り方で声かけに応じたときの、左右の形。切る所が null なら、どちらもふつう */
export function examResult(exam: LimbExam, cut: NerveCut | null, site: CutSite | null): ExamResult {
  const model = cut && site ? siteModel(cut.id, site.id) : null;
  if (exam.kind === "reach") {
    const reach = nerveModel.reaches[exam.reach!];
    const end = model?.reach[exam.reach!] ?? reach.goal;
    const still = { ...exam.base, ...exam.start };
    const pose = (v: number) => {
      const k = (v - reach.start) / (reach.goal - reach.start);
      const along = Object.fromEntries(Object.entries(exam.along ?? {}).map(([id, end]) => [id, (still[id] ?? 0) + (end - (still[id] ?? 0)) * k]));
      return { ...still, ...along, ...angleOf(exam, v) };
    };
    return { exam, start: pose(reach.start), normal: pose(reach.goal), cut: pose(end), differs: end !== reach.goal, how: "model", angle: { start: reach.start, normal: reach.goal, cut: end } };
  }
  const start = { ...exam.base, ...exam.start };
  if (exam.kind === "task") {
    const normal = { ...exam.base, ...nerveModel.tasks[exam.task!] };
    const found = model?.tasks.find((task) => task.id === exam.task);
    return { exam, start, normal, cut: found ? { ...exam.base, ...found.to } : normal, differs: !!found, how: "model" };
  }
  const normal = { ...start, ...exam.normal };
  let after = normal;
  let how: ExamResult["how"] = "sketch";
  if (cut && site) {
    if (exam.id === "spread") {
      const left = spreadLeft(cut, site);
      if (left < 0.8) after = { ...start, ...scaled(exam.normal!, left) };
      how = "model";
    } else if (exam.id === "straight-fingers") {
      const claw = site.signs.find((sign) => /鷲手/.test(sign.ja))?.pose;
      if (claw) after = { ...normal, ...claw.to };
    } else if (exam.sites?.includes(key(cut, site))) after = { ...start, ...exam.cut };
  }
  return { exam, start, normal, cut: after, differs: after !== normal, how };
}

/** 副神経は「頭と首」の一覧にあるが、診察は肩で見る */
export const limbOf = (cut: NerveCut): "upper" | "lower" | null => (cut.region === "head" ? (cut.id === "accessory-nerve" ? "upper" : null) : cut.region);

/** 左右の違いが出る声かけ。その切り方で止まる筋・弱まる筋が主役のものだけ（わずかに手伝う筋の違いは出さない） */
export function examsFor(cut: NerveCut, site: CutSite): ExamResult[] {
  const limb = limbOf(cut);
  if (!limb) return [];
  const affected = new Set([...site.lost, ...(site.weak ?? [])]);
  return LIMB_EXAMS.filter((exam) => exam.limb === limb && (exam.sites?.includes(key(cut, site)) || exam.muscles.some(([, term]) => affected.has(term))))
    .map((exam) => examResult(exam, cut, site)).filter((result) => result.differs && !HIDDEN.has(`${key(cut, site)}/${result.exam.id}`));
}
/** 模型では違いが出るが、教科書の徴候と結びつかないので出さない組 */
const HIDDEN = new Set([
  "superior-gluteal-nerve/notch/leg-back", // 中殿筋の後ろの部分は股関節の伸展も少し手伝う
  "sciatic-nerve/buttock/leg-in", // 大内転筋の坐骨結節から来る部分
  "median-nerve/elbow/straight-fingers",
]);

/** 残った筋・止まった筋の役（右の筋の色） */
export function muscleRole(site: CutSite | null, term: string): "lost" | "weak" | "works" {
  if (!site) return "works";
  return site.lost.includes(term) ? "lost" : site.weak?.includes(term) ? "weak" : "works";
}

// ---------------------------------------------------------------- 歩き方

export interface GaitChange {
  id: "drop" | "medius" | "maximus";
  ja: string;
  text: string;
  how: string;
  sites: string[];
  from: Vec3;
}
export const GAITS: GaitChange[] = [
  {
    id: "drop", ja: "鶏歩", text: "右足が床を離れると、つま先が垂れる。床に引っかからないように、股関節と膝をいつもより大きく曲げて足を持ち上げる。着くときは踵からではなく、つま先からぱたんと落ちる。",
    how: "ふつうの歩行の実測（24人の平均）の右足首を 25° 垂らし、つま先が床から離れるのに要るだけ股関節と膝を曲げた形（コマごとに計算）。",
    sites: ["common-fibular-nerve/neck", "common-fibular-nerve/deep", "sciatic-nerve/buttock"], from: [-1, 0.1, 0.35],
  },
  {
    id: "medius", ja: "中殿筋歩行（トレンデレンブルグ徴候）", text: "右脚で立つたびに、左の骨盤が下がる。落ちないように体を右へ倒すので、歩くたびに体が横に揺れる。",
    how: "ふつうの歩行の実測に、骨盤の傾き 7° と体の横倒し 9° を足した模式の形。",
    sites: ["superior-gluteal-nerve/notch"], from: [0.1, 0.12, -1],
  },
  {
    id: "maximus", ja: "大殿筋歩行", text: "右の踵が着くたびに、体を後ろへ反らして股関節が前へ折れるのを防ぐ。",
    how: "ふつうの歩行の実測に、踵が着くときの体の後ろ反り 13° を足した模式の形。",
    sites: ["inferior-gluteal-nerve/notch"], from: [-1, 0.1, 0.25],
  },
];
export const gaitFor = (cut: NerveCut, site: CutSite): GaitChange | undefined => GAITS.find((gait) => gait.sites.includes(key(cut, site)));

// ---------------------------------------------------------------- 患者を診る

/** 部位ごとに、左右の違いが出る切り方のある声かけ（患者を診るで選べる検査） */
export function patientExams(limb: "upper" | "lower"): LimbExam[] {
  return LIMB_EXAMS.filter((exam) => exam.limb === limb && exam.id !== "shrug");
}
export const siteOf = (id: string): { cut: NerveCut; site: CutSite } | null => {
  const [nerve, name] = id.split("/");
  const cut = cutById.get(nerve);
  const site = cut?.sites.find((item) => item.id === name);
  return cut && site ? { cut, site } : null;
};
