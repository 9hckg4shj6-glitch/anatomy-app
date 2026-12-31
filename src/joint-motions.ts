/**
 * 動きの図鑑の「関節と筋の動き」（#/motions/<ID>。docs/動きの図鑑.md「関節と筋の動き」）。
 * ダンベルを持ち上げる・腕を横に上げる・しゃがんで立ち上がる など、ふだんの動きで「どの筋が・どれだけ・どう働くか」を、
 * 筋骨格モデル（上肢は Seth 2019・Holzbaur 2005・Lee 2015 の模型、下肢は MyoSuite の MyoLeg。体幹・首・股関節の回旋も公開の模型、あごと眼はアプリの形から作った簡単な模型）で計算した値（scripts/joint-motions/solve.py・head.mjs → public/motions/joints/<ID>.json）で見せる。
 * ここは3Dに依らない内容と計算だけ（画面は src/ui/joint-motions.ts、確かめは tests/joint-motions.test.ts）
 */
import { GRIP, sceneOf, type JointScene } from "./joint-scenes";
import type { Vec3 } from "./landmarks";
import { catmullRom, type CycleSpan } from "./motions";
import type { MotionQuestion, Rng } from "./motion-quiz";

/** 動かす所（計算に使った模型と、頁の下の出典が変わる） */
export type Limb = "upper" | "lower" | "trunk" | "neck" | "head";

/** 計算したデータ（1周を frames 点。angles はアプリの関節 content/joints.json の角度°） */
export interface JointMotionData {
  id: string;
  source: string;
  limb: Limb;
  /** 1周の長さ（秒） */
  period: number;
  frames: number;
  spans: CycleSpan[];
  pose: Record<string, number[]>;
  /** 動く関節 */
  moving: string[];
  lean: number[] | null;
  /** 筋の語ごと（左の筋は語のあとに @l）の活動（0〜1）と、筋の長さの変わる速さ（m/s。負＝縮む） */
  muscles: { term: string; act: number[]; speed: number[] }[];
  /** 体全体の動き（歩行の骨盤の左右の傾き・回旋・前傾 °。1周を frames 点） */
  body?: { roll: number[]; yaw: number[]; pitch: number[] };
  /** どちらかの足がいつも床に着くよう、体を上下させる（歩行） */
  ground?: boolean;
  /** 歩く速さ（m/s）・つま先が離れる時（1周の割合）・平均した人の数（歩行） */
  speed?: number;
  toeOff?: number;
  subjects?: number;
  /** 右脚にかかる体重の割合（片脚立ち。0.5＝両脚に半分ずつ） */
  share?: number[];
  /** 筋の長さの変わる速さがこれより小さければ「長さを変えずに」（m/s。無ければ STILL。モーメントアームの小さい手首の横の動き） */
  still?: number;
}

/** 筋の働き方: 縮みながら（求心性）・伸ばされながら（遠心性）・長さを変えずに（等尺性）・休み */
export type Contraction = "concentric" | "eccentric" | "isometric" | "rest";

/** 活動がこれより小さければ「休み」（最大の 3%） */
export const ACTIVE = 0.03;
/** 筋の長さの変わる速さがこれより小さければ「長さを変えずに」（m/s） */
export const STILL = 0.004;

export const CONTRACTION: Record<Contraction, { ja: string; short: string; color: string }> = {
  concentric: { ja: "縮みながら働く（求心性収縮）", short: "縮みながら", color: "#d9483b" },
  eccentric: { ja: "伸ばされながら働く（遠心性収縮）", short: "伸ばされながら", color: "#3b6fd9" },
  isometric: { ja: "長さを変えずに働く（等尺性収縮）", short: "長さを変えずに", color: "#d99a14" },
  rest: { ja: "ほとんど働いていない", short: "休み", color: "#a8a196" },
};

export function contractionOf(act: number, speed: number, still = STILL): Contraction {
  if (act < ACTIVE) return "rest";
  if (speed < -still) return "concentric";
  if (speed > still) return "eccentric";
  return "isometric";
}

/** 1周の中の位置 u（0〜1）の点の番号と、次の点との間の割合 */
export function frameAt(data: JointMotionData, u: number): { k: number; next: number; t: number } {
  const x = ((((u % 1) + 1) % 1) * data.frames);
  const k = Math.floor(x) % data.frames;
  return { k, next: (k + 1) % data.frames, t: x - Math.floor(x) };
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/**
 * 動きの並び（1周を frames 点）の u の所の値。点と点の間は曲線（Catmull-Rom）でつなぐ（直線では点ごとに速さが折れ、
 * ¼ の速さでは 1点が 0.2 秒ほどになって動きがかくついて見える）。くり返す動きなので両端はつながっている
 */
function curveAt(values: number[], k: number, next: number, t: number): number {
  const n = values.length;
  return catmullRom(values[(k - 1 + n) % n], values[k], values[next], values[(next + 1) % n], t);
}

/** u の時点のアプリの関節の角度 */
export function poseAt(data: JointMotionData, u: number): Record<string, number> {
  const { k, next, t } = frameAt(data, u);
  const out: Record<string, number> = {};
  for (const [joint, values] of Object.entries(data.pose)) out[joint] = curveAt(values, k, next, t);
  return out;
}

/** u の時点の体の前傾（°。両脚で立つ動きだけ。ほかは 0） */
export function leanAt(data: JointMotionData, u: number): number {
  if (!data.lean) return 0;
  const { k, next, t } = frameAt(data, u);
  return curveAt(data.lean, k, next, t);
}

/** u の時点の体全体の動き（歩行の骨盤。°）。無い動きは null */
export function bodyAt(data: JointMotionData, u: number): { roll: number; yaw: number; pitch: number } | null {
  if (!data.body) return null;
  const { k, next, t } = frameAt(data, u);
  const { roll, yaw, pitch } = data.body;
  return { roll: curveAt(roll, k, next, t), yaw: curveAt(yaw, k, next, t), pitch: curveAt(pitch, k, next, t) };
}

/** u の時点で右脚にかかる体重の割合（片脚立ち。無い動きは null） */
export function shareAt(data: JointMotionData, u: number): number | null {
  if (!data.share) return null;
  const { k, next, t } = frameAt(data, u);
  return Math.min(1, Math.max(0, curveAt(data.share, k, next, t)));
}

/** 左の手足も動かす動き（歩行・片脚立ち。アプリの左の関節 <ID>-l を使う。左の眼は手足ではない） */
export const movesLeft = (data: JointMotionData): boolean => Object.keys(data.pose).some((joint) => joint.endsWith("-l") && !joint.startsWith("eye-"));

/** 左右の筋を別々に見せる動き（体幹・首・頭） */
export const isAxial = (limb: Limb): boolean => limb === "trunk" || limb === "neck" || limb === "head";

/** 左の筋の語（<語>@l）と、もとの語 */
export const LEFT = "@l";
export const baseTerm = (term: string): string => (term.endsWith(LEFT) ? term.slice(0, -LEFT.length) : term);

/**
 * u の時点の、画面の骨の姿勢: 計算した角度に、止めておく関節（いすに座った脚・握った指など）を足し、
 * 両手・両足の動き（both）では左の手足も同じ角度にする（左の関節は右を折り返したもの <ID>-l）
 */
export function scenePose(data: JointMotionData, scene: JointScene, u: number): Record<string, number> {
  const pose: Record<string, number> = { ...poseAt(data, u), ...(scene.grip ? GRIP : {}) };
  for (const [joint, [from, k]] of Object.entries(scene.follow ?? {})) pose[joint] = (pose[from] ?? 0) * k;
  if (scene.both) for (const [joint, value] of Object.entries(pose)) if (!/^(trunk|neck|jaw)/.test(joint)) pose[`${joint}-l`] = value;
  return { ...pose, ...scene.hold };
}

/** 画面に出す筋（帯と筋の形を作る語）: 計算で働いた筋と、働きが小さくても主な筋・拮抗筋（休みの色で）。左右とも見せる動きでは左の筋も */
export function sceneMuscles(data: JointMotionData, info: JointMotionInfo): string[] {
  const right = new Set([...data.muscles.map((m) => m.term), ...info.main, ...info.antagonists]);
  const both = sceneOf(info.id).both || !!data.toeOff || isAxial(info.limb);
  if (both) for (const term of [...right]) right.add(term.endsWith(LEFT) ? baseTerm(term) : `${term}${LEFT}`);
  const omit = new Set(sceneOf(info.id).omit);
  return [...right].filter((term) => !omit.has(term));
}

/** 働き方がこれより短く（点の数）切り替わるときは、となりの働き方にまとめる（境目の近くで色がちらつかないように） */
export const MIN_KIND_RUN = 3;

const kindCache = new WeakMap<object, Contraction[]>();

/**
 * 筋の1周の点ごとの働き方。活動・速さが境目（休みの 3%・長さを変えない ±4 mm/秒）のあたりを行き来すると、
 * 1〜2点だけ働き方が変わって帯の色・縞・札が点滅するので、MIN_KIND_RUN より短い続きは長い方のとなりにまとめる（くり返す動きなので両端もつなぐ）
 */
export function kindsOf(data: JointMotionData, muscle: JointMotionData["muscles"][number]): Contraction[] {
  const hit = kindCache.get(muscle);
  if (hit) return hit;
  const n = muscle.act.length;
  const kinds = muscle.act.map((act, k) => contractionOf(act, muscle.speed[k], data.still));
  for (let guard = 0; guard < n; guard++) {
    // 続き（同じ働き方の並び）を、1周をつないで数える
    const starts: number[] = [];
    for (let k = 0; k < n; k++) if (kinds[k] !== kinds[(k - 1 + n) % n]) starts.push(k);
    if (starts.length < 2) break;
    const runs = starts.map((from, i) => ({ from, length: ((starts[(i + 1) % starts.length] - from + n - 1) % n) + 1 }));
    let shortest = 0;
    for (let i = 1; i < runs.length; i++) if (runs[i].length < runs[shortest].length) shortest = i;
    const run = runs[shortest];
    if (run.length >= MIN_KIND_RUN) break;
    const before = runs[(shortest - 1 + runs.length) % runs.length];
    const after = runs[(shortest + 1) % runs.length];
    const into = after.length > before.length ? kinds[after.from] : kinds[before.from];
    for (let j = 0; j < run.length; j++) kinds[(run.from + j) % n] = into;
  }
  kindCache.set(muscle, kinds);
  return kinds;
}

/** u の時点の筋ごとの活動・速さ・働き方（働き方は近い点の kindsOf） */
export function musclesAt(data: JointMotionData, u: number): { term: string; act: number; speed: number; kind: Contraction }[] {
  const { k, next, t } = frameAt(data, u);
  return data.muscles.map((m) => {
    const act = lerp(m.act[k], m.act[next], t);
    const speed = lerp(m.speed[k], m.speed[next], t);
    return { term: m.term, act, speed, kind: kindsOf(data, m)[t < 0.5 ? k : next] };
  });
}

/** 区分の中で、その筋のいちばん多い働き方と、平均の活動 */
export function spanSummary(data: JointMotionData, span: CycleSpan, term: string): { kind: Contraction; act: number } {
  const m = data.muscles.find((x) => x.term === term);
  if (!m) return { kind: "rest", act: 0 };
  const kinds = kindsOf(data, m);
  const count: Record<Contraction, number> = { concentric: 0, eccentric: 0, isometric: 0, rest: 0 };
  let sum = 0;
  let n = 0;
  for (let k = 0; k < data.frames; k++) {
    const u = (k + 0.5) / data.frames;
    if (u < span.from || u >= span.to) continue;
    count[kinds[k]]++;
    sum += m.act[k];
    n++;
  }
  const kind = (Object.keys(count) as Contraction[]).reduce((a, b) => (count[b] > count[a] ? b : a), "rest");
  return { kind, act: n ? sum / n : 0 };
}

// ---------------------------------------------------------------- 内容

export interface JointSpanText {
  /** 区分の名前（字幕・学ぶ流れ） */
  ja: string;
  /** 何が起きるか（一言） */
  note: string;
  /** ここを見る */
  look?: string;
  /** なぜ */
  why?: string;
}

export interface JointMotionInfo {
  id: string;
  ja: string;
  en: string;
  /** 一覧の一言 */
  lead: string;
  /** どんな姿勢で・何を持って・どれくらいの速さで（計算の条件） */
  setup: string;
  /** 関節と運動の名前 */
  joint: string;
  /** 主に動かす筋（主動作筋）。教科書の筋で、モデルでも働くもの */
  main: string[];
  /** 反対の向きに動かす筋（拮抗筋） */
  antagonists: string[];
  spans: Record<string, JointSpanText>;
  goals: string[];
  points: string[];
  /** 見る向き（体の座標。x は本人の左・y は上・z は前） */
  view: Vec3;
  /** 両脚で立つ動きで床に固定する関節（足首＝しゃがむ、足の指の付け根＝つま先立ち）。体全体を計算の前傾で傾ける */
  plant?: string;
  color: string;
  limb: Limb;
  icon: string;
}

const SIDE: Vec3 = [-1, 0.18, 0.45];
const FRONT: Vec3 = [-0.35, 0.18, 1];
const ARM_ICON = `<path d="M7 3v8a3 3 0 0 0 3 3h7"/><path d="M17 11v6"/><circle cx="7" cy="3" r="0.6"/>`;
const TRUNK_ICON = `<path d="M12 3v18"/><path d="M8 6h8M7 10h10M8 14h8M9 18h6"/>`;
const NECK_ICON = `<circle cx="12" cy="7" r="4"/><path d="M12 11v6"/><path d="M6 20c1-2 3-3 6-3s5 1 6 3"/>`;
const HEAD_ICON = `<path d="M8 20v-3H6v-4l-2-1 2-4a7 7 0 1 1 11 6v6"/><path d="M8 13h4"/>`;
const EYE_ICON = `<path d="M2 12s4-6 10-6 10 6 10 6-4 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>`;
const LEG_ICON = `<path d="M10 3v8l-2 9h4"/><path d="M10 11l5 4"/>`;

export const JOINT_MOTIONS: JointMotionInfo[] = [
  {
    id: "elbow-flex", ja: "肘を曲げる（物を持ち上げる）", en: "elbow flexion", joint: "肘関節の屈曲",
    lead: "ダンベルを持ち上げて下ろす。持ち上げる・止める・下ろすで、同じ屈筋の働き方が変わる。",
    setup: "肘を脇につけ（上腕は体で支える）、手のひらを上にして 2 kg のダンベルを持ち上げ（1.6 秒）、止め、ゆっくり下ろす（2.0 秒）。",
    main: ["brachialis", "long-head-of-biceps-brachii", "short-head-of-biceps-brachii", "brachioradialis"],
    antagonists: ["long-head-of-triceps-brachii", "lateral-head-of-triceps-brachii", "medial-head-of-triceps-brachii"],
    spans: {
      lift: { ja: "持ち上げる", note: "上腕筋・上腕二頭筋・腕橈骨筋が縮みながら前腕を引き上げる（求心性収縮）。", look: "肘の前を通る筋が赤く太くなり、短くなっていく。後ろの上腕三頭筋は灰色。", why: "筋は停止（前腕の骨）を起始へ引き寄せる。肘の前を通る筋なので、縮むと肘が曲がる。" },
      hold: { ja: "止めて支える", note: "肘を曲げたまま重さを支える。長さを変えずに力を出す（等尺性収縮）。", look: "前の筋が黄色。活動はこの間がいちばん大きい。", why: "筋が短くなりきった所では、同じ力を出すのにより大きな活動が要る（長さ‐張力の関係）。" },
      lower: { ja: "ゆっくり下ろす", note: "同じ屈筋が、伸ばされながら力を出してブレーキをかける（遠心性収縮）。上腕三頭筋はほとんど働かない。", look: "前の筋が青に変わる。後ろの上腕三頭筋は灰色のまま。", why: "下ろす向きには重力が働くので、伸筋は要らない。屈筋がゆるめ具合で速さを決める。伸ばされながらの方が、同じ重さを少ない活動で支えられる。" },
      rest: { ja: "下ろしきる", note: "肘が伸びると重さはほぼ骨と靱帯にかかり、筋は休む。" },
    },
    goals: [
      "肘を曲げる主な筋（主動作筋）を3つ言える",
      "持ち上げる・止める・下ろすで、筋の働き方（求心性・等尺性・遠心性）が変わることが分かる",
      "下ろすときに働くのは屈筋で、伸筋ではないわけを説明できる",
    ],
    points: [
      "肘関節の屈曲: 上腕筋（筋皮神経）・上腕二頭筋（筋皮神経）・腕橈骨筋（橈骨神経）",
      "上腕二頭筋は前腕の回外の位置で強く曲げる（前腕の回外筋でもある）",
      "持ち上げる＝求心性収縮、止める＝等尺性収縮、下ろす＝遠心性収縮（どれも同じ屈筋）",
      "肘関節の伸展は上腕三頭筋・肘筋（橈骨神経）",
    ],
    view: SIDE, color: "#c8573b", limb: "upper", icon: ARM_ICON,
  },
  {
    id: "elbow-ext", ja: "肘を伸ばす（あおむけで押し上げる）", en: "elbow extension", joint: "肘関節の伸展",
    lead: "あおむけで、おもりを天井へ押し上げて下ろす。曲げるときも働くのは伸筋。",
    setup: "あおむけに寝て上腕を天井へ立て（もう一方の手で支える）、2 kg のおもりを持った肘を伸ばし（1.6 秒）、ゆっくり曲げて下ろす（2.0 秒）。",
    main: ["long-head-of-triceps-brachii", "lateral-head-of-triceps-brachii", "medial-head-of-triceps-brachii"],
    antagonists: ["brachialis", "long-head-of-biceps-brachii", "brachioradialis"],
    spans: {
      lift: { ja: "押し上げる", note: "上腕三頭筋（長頭・外側頭・内側頭）が縮みながら肘を伸ばし、おもりを上げる。", look: "上腕の後ろの3本の筋が赤くなる。", why: "上腕三頭筋は肘の後ろを通って尺骨の肘頭に付くので、縮むと肘が伸びる。" },
      hold: { ja: "伸ばして支える", note: "肘が伸びると、おもりの重さは骨を通って肩へかかり、筋の力は少しでよい。", look: "筋は黄色で細め。" },
      lower: { ja: "曲げて下ろす", note: "上腕三頭筋が伸ばされながら働き、おもりが頭へ落ちないようブレーキをかける（遠心性収縮）。肘を曲げる筋は働かない。", look: "後ろの筋が青になり、前の上腕筋・上腕二頭筋は灰色のまま。", why: "あおむけでは重力が肘を曲げる向きに働く。働く筋は、動く向きではなく、重力にさからう向きで決まる。" },
      rest: { ja: "曲げきって止める", note: "肘を曲げきって、おもりを頭の上で止めた所。上腕三頭筋が長さを変えずに支える。" },
    },
    goals: [
      "肘を伸ばす筋（上腕三頭筋の3つの頭）を言える",
      "あおむけでは、肘を曲げるときに働くのが伸筋（遠心性収縮）になるわけが分かる",
      "上腕三頭筋の長頭だけが肩関節もまたぐことが分かる",
    ],
    points: [
      "肘関節の伸展: 上腕三頭筋（長頭・外側頭・内側頭。橈骨神経）・肘筋（橈骨神経）",
      "長頭は肩甲骨の関節下結節から起こり、肩関節の伸展と内転も助ける",
      "働く筋は重さ（重力）にさからう向きで決まる。同じ「曲げる」でも、姿勢が変われば働く筋が変わる",
    ],
    view: SIDE, color: "#b5653d", limb: "upper", icon: ARM_ICON,
  },
  {
    id: "shoulder-abd", ja: "腕を横に上げる（肩の外転）", en: "shoulder abduction", joint: "肩関節の外転と肩甲骨の上方回旋",
    lead: "腕を横に 150° まで上げる。三角筋に、肩甲骨を回す前鋸筋・僧帽筋が加わる（肩甲上腕リズム）。",
    setup: "手首に 1 kg のおもりを付け、肘を伸ばしたまま腕を横に 150° まで上げ（2.0 秒）、ゆっくり下ろす（2.4 秒）。",
    main: ["acromial-part-of-deltoid", "serratus-anterior", "descending-part-of-trapezius"],
    antagonists: ["latissimus-dorsi", "teres-major", "sternocostal-part-of-pectoralis-major"],
    spans: {
      raise: { ja: "上げる", note: "三角筋（肩峰部）が上腕骨を持ち上げ、前鋸筋と僧帽筋が肩甲骨を上へ回す（肩甲上腕リズム）。", look: "肩の外の三角筋と、肩甲骨に付く前鋸筋・僧帽筋が赤くなる。肩甲骨も回っていく。", why: "腕を上げる角度の約 2/3 は肩関節、約 1/3 は肩甲骨の上方回旋。肩甲骨が回らないと、腕は約 120° までしか上がらない。棘上筋は外転の初めを助け、僧帽筋の下部（上行部）も肩甲骨を上へ回すとされるが、このモデルの計算ではどちらも小さい。" },
      hold: { ja: "上げたまま支える", note: "腕を上げたまま重さを支える（等尺性収縮）。三角筋の活動がいちばん大きい。", look: "筋が黄色になる。", why: "三角筋が短くなりきった所なので、同じ力を出すのに大きな活動が要る。" },
      lower: { ja: "ゆっくり下ろす", note: "同じ三角筋・前鋸筋・僧帽筋が、伸ばされながらブレーキをかける（遠心性収縮）。", look: "筋が青に変わる。広背筋・大円筋は下ろすのに使われない。", why: "下ろす向きには重力が働くので、内転筋は要らない。" },
      rest: { ja: "下ろしきる", note: "腕が体の横に下りると、重さは関節包と靱帯にもかかり、肩の筋は少しだけ働く。" },
    },
    goals: [
      "腕を横に上げる筋（三角筋の肩峰部・棘上筋）と、肩甲骨を上へ回す筋（前鋸筋・僧帽筋）を言える",
      "肩甲上腕リズム（肩関節 2：肩甲骨 1）が分かる",
      "上げるときと下ろすときで、同じ筋の働き方が変わることが分かる",
    ],
    points: [
      "肩関節の外転: 三角筋（腋窩神経）・棘上筋（肩甲上神経。外転の初めの約 15°）",
      "肩甲骨の上方回旋: 前鋸筋（長胸神経）・僧帽筋の上部と下部（副神経）。前鋸筋が麻痺すると腕が上がらず翼状肩甲になる",
      "腕を上げる角度の約 2/3 は肩関節、約 1/3 は肩甲骨（肩甲上腕リズム）",
      "棘上筋・棘下筋・小円筋・肩甲下筋（回旋筋腱板）は、上腕骨頭を関節窩に押しつけて支える",
    ],
    view: FRONT, color: "#c27a2c", limb: "upper", icon: ARM_ICON,
  },
  {
    id: "shoulder-flex", ja: "腕を前に上げる（肩の屈曲）", en: "shoulder flexion", joint: "肩関節の屈曲と肩甲骨の上方回旋",
    lead: "腕を前に 120° まで上げる。三角筋の前と中に、90° を超えると前鋸筋・僧帽筋が加わる。",
    setup: "肘を伸ばし親指を上にしたまま、腕を前へ 120° まで上げ（2.0 秒）、ゆっくり下ろす（2.4 秒）。",
    main: ["clavicular-part-of-deltoid", "acromial-part-of-deltoid", "serratus-anterior", "ascending-part-of-trapezius"],
    antagonists: ["latissimus-dorsi", "teres-major", "spinal-part-of-deltoid"],
    spans: {
      raise: { ja: "上げる", note: "三角筋（鎖骨部・肩峰部）が上腕骨を前へ上げ、前鋸筋・僧帽筋が肩甲骨を上へ回す。", look: "肩の前の三角筋と、肩甲骨の内側から胸へ回る前鋸筋が赤くなる。", why: "腕を前に上げる主な筋は三角筋の鎖骨部（前部）。大胸筋の鎖骨部・烏口腕筋・上腕二頭筋も助ける（このモデルではわずか）。" },
      hold: { ja: "上げたまま支える", note: "腕を上げたまま重さを支える（等尺性収縮）。肩甲骨を回す前鋸筋・僧帽筋の活動が大きい。", look: "筋が黄色になる。", why: "腕を頭の方へ上げるほど、肩甲骨を回して関節窩を上へ向ける必要が増える。" },
      lower: { ja: "ゆっくり下ろす", note: "同じ筋が伸ばされながらブレーキをかける（遠心性収縮）。", look: "筋が青に変わる。" },
      rest: { ja: "下ろしきる", note: "腕が体の横に下りて、肩の筋はほとんど休む。" },
    },
    goals: [
      "腕を前に上げる筋（三角筋の鎖骨部など）を言える",
      "腕を高く上げるには肩甲骨を回す筋（前鋸筋・僧帽筋）も要ることが分かる",
      "横に上げる（外転）と前に上げる（屈曲）で、三角筋のどの部分が主になるかが分かる",
    ],
    points: [
      "肩関節の屈曲: 三角筋の鎖骨部（腋窩神経）・大胸筋の鎖骨部（胸筋神経）・烏口腕筋（筋皮神経）・上腕二頭筋",
      "三角筋は鎖骨部＝屈曲、肩峰部＝外転、肩甲棘部＝伸展",
      "腕を 90° より高く上げるには、肩甲骨の上方回旋（前鋸筋・僧帽筋）が要る",
    ],
    view: SIDE, color: "#c99a2e", limb: "upper", icon: ARM_ICON,
  },
  {
    id: "shoulder-ext", ja: "腕を引き下ろす（肩の伸展）", en: "shoulder extension", joint: "肩関節の伸展と肩甲骨の下方回旋",
    lead: "上のロープを、腕を伸ばしたまま体の横まで引き下ろす。広背筋・大円筋・上腕三頭筋の長頭。",
    setup: "腕を伸ばしたまま、前上から引かれるロープ（約 6 kg の重さ）を体の横まで引き下ろし（1.8 秒）、ゆっくり戻す（2.2 秒）。ストレートアーム・プルダウン。",
    main: ["latissimus-dorsi", "teres-major", "long-head-of-triceps-brachii", "rhomboid-major", "pectoralis-minor"],
    antagonists: ["clavicular-part-of-deltoid", "serratus-anterior"],
    spans: {
      pull: { ja: "引き下ろす", note: "広背筋・大円筋・上腕三頭筋の長頭が縮みながら腕を下へ引き、大菱形筋・小胸筋が肩甲骨を下へ回す。", look: "背中から上腕へ向かう広背筋・大円筋と、肩甲骨の内側の大菱形筋が赤くなる。", why: "広背筋は胸腰筋膜・腸骨稜から上腕骨の小結節稜に付くので、腕を後ろ下へ引く（伸展・内転・内旋）。" },
      hold: { ja: "下で止める", note: "ロープの力にさからって、腕を体の横で止める（等尺性収縮）。", look: "筋が黄色になる。" },
      return: { ja: "ゆっくり戻す", note: "同じ筋が伸ばされながら、ロープに引かれる腕にブレーキをかける（遠心性収縮）。三角筋の前部は働かない。", look: "筋が青になる。", why: "腕を上へ戻す力はロープが出すので、上げる筋は要らない。" },
      rest: { ja: "上で休む", note: "腕を上げた所で、ロープの力がゆるんでいる間。" },
    },
    goals: [
      "腕を後ろ下へ引く筋（広背筋・大円筋・上腕三頭筋の長頭）を言える",
      "肩甲骨を下へ回す筋（菱形筋・小胸筋）も一緒に働くことが分かる",
      "ロープに引かれて戻すときも、引く筋が伸ばされながら働くことが分かる",
    ],
    points: [
      "肩関節の伸展: 広背筋（胸背神経）・大円筋（肩甲下神経）・三角筋の肩甲棘部（腋窩神経）・上腕三頭筋の長頭（橈骨神経）",
      "広背筋は懸垂・松葉杖をつく・泳ぐときに体を引き上げる",
      "肩甲骨の下方回旋: 菱形筋（肩甲背神経）・小胸筋（胸筋神経）・肩甲挙筋",
    ],
    view: SIDE, color: "#8f6a3a", limb: "upper", icon: ARM_ICON,
  },
  {
    id: "shoulder-rot", ja: "腕を外へ・内へひねる（肩の外旋・内旋）", en: "shoulder rotation", joint: "肩関節の外旋・内旋",
    lead: "肘を脇につけてゴムバンドを外へ・内へ引く。棘下筋・小円筋と肩甲下筋。",
    setup: "肘を 90° に曲げて脇につけ、ゴムバンド（約 4 N·m）を外へ引き（外旋）、戻す。次に反対からかけたバンドを内へ引き（内旋）、戻す。",
    main: ["infraspinatus", "subscapularis", "sternocostal-part-of-pectoralis-major"],
    antagonists: [],
    spans: {
      er: { ja: "外へ引く（外旋）", note: "棘下筋・小円筋が縮みながら上腕骨を外へ回す。", look: "肩甲骨の後ろから上腕骨の大結節へ向かう棘下筋が赤くなる。手は外へ開く。", why: "棘下筋・小円筋は上腕骨頭の後ろを回って大結節に付くので、縮むと上腕骨を外へ回す。小円筋は、このモデルでは肘を脇につけた姿勢のてこが小さく、計算では棘下筋が受け持つ。" },
      "er-back": { ja: "外から戻す", note: "棘下筋が伸ばされながら、バンドに引かれる腕にブレーキをかける（遠心性収縮）。", look: "棘下筋が青になる。" },
      switch: { ja: "バンドをかけかえる", note: "前に向けて止めたまま、バンドを反対へかけかえる。" },
      ir: { ja: "内へ引く（内旋）", note: "肩甲下筋が縮みながら上腕骨を内へ回し、大胸筋も少し助ける。", look: "肩甲骨の前（肋骨の側）から小結節へ向かう肩甲下筋が赤くなる。手はおなかへ近づく。", why: "肩甲下筋は上腕骨頭の前を回って小結節に付く。大胸筋・広背筋・大円筋は小結節稜・大結節稜に付くので、どれも内へ回す。このくらいの軽いバンドでは、計算では肩甲下筋が主で、広背筋・大円筋はほとんど要らない。" },
      "ir-back": { ja: "内から戻す", note: "肩甲下筋が伸ばされながらブレーキをかける（遠心性収縮）。", look: "肩甲下筋が青になる。" },
      rest: { ja: "休む", note: "前に向けて止めた所。" },
    },
    goals: [
      "肩の外旋の筋（棘下筋・小円筋）と内旋の筋（肩甲下筋・大胸筋・広背筋・大円筋）を言える",
      "回旋筋腱板の4つの筋の付く所（大結節・小結節）と回す向きを結びつけられる",
    ],
    points: [
      "外旋: 棘下筋（肩甲上神経）・小円筋（腋窩神経）・三角筋の肩甲棘部",
      "内旋: 肩甲下筋（肩甲下神経）・大胸筋・広背筋・大円筋・三角筋の鎖骨部",
      "回旋筋腱板（ローテーターカフ）: 棘上筋・棘下筋・小円筋（大結節）と肩甲下筋（小結節）。腱板断裂は棘上筋に多い",
    ],
    view: [-0.35, 0.95, 0.55], color: "#6f8a3a", limb: "upper", icon: ARM_ICON,
  },
  {
    id: "forearm-rot", ja: "前腕を回す（回外・回内）", en: "supination and pronation", joint: "上・下橈尺関節の回外・回内",
    lead: "固いドアノブを、手のひらを上へ返して回し、下へ返して回す。上腕二頭筋と回内筋。",
    setup: "肘を 90° に曲げ、固いドアノブ（回外 1.0 N·m・回内 0.5 N·m の抵抗）を手のひらを上へ返して回し（回外。1.6 秒）、次に下へ返して回す（回内。1.6 秒）。",
    main: ["long-head-of-biceps-brachii", "short-head-of-biceps-brachii", "supinator", "pronator-teres"],
    antagonists: [],
    spans: {
      supinate: { ja: "上へ返す（回外）", note: "上腕二頭筋が縮みながら橈骨を外へ回す。回外筋も助ける。", look: "上腕の前から橈骨粗面へ向かう上腕二頭筋が赤くなる。橈骨が尺骨のまわりを回る。", why: "上腕二頭筋は橈骨粗面に付き、回内した前腕では橈骨に巻きついているので、縮むと巻きを戻すように回外する。肘を曲げて力を入れるときは上腕二頭筋が主で、軽い回外は回外筋。" },
      switch: { ja: "持ちかえる", note: "手のひらを上に向けたまま止める。" },
      pronate: { ja: "下へ返す（回内）", note: "円回内筋が縮みながら橈骨を内へ回す。方形回内筋も回内の筋。", look: "肘から前腕の中ほどへ斜めに走る円回内筋が赤くなる。", why: "円回内筋は上腕骨の内側上顆から橈骨の中ほどへ斜めに走り、方形回内筋は尺骨と橈骨の下の端を結ぶので、縮むと橈骨を尺骨の前へ回す。方形回内筋はどの回内でもまず働くとされるが、このモデルでは方形回内筋の力が小さく見積もられていて、計算では円回内筋が受け持つ。" },
      rest: { ja: "休む", note: "手のひらを下に向けて止めた所。肘を 90° に保つ上腕筋は、ずっと働いている。" },
    },
    goals: [
      "回外の筋（上腕二頭筋・回外筋）と回内の筋（円回内筋・方形回内筋）を言える",
      "回外・回内は、橈骨が尺骨のまわりを回る動きであることが分かる",
      "上腕二頭筋は肘の屈曲と前腕の回外の両方の筋であることが分かる",
    ],
    points: [
      "回外: 上腕二頭筋（筋皮神経）・回外筋（橈骨神経の深枝）",
      "回内: 円回内筋・方形回内筋（どちらも正中神経）",
      "ねじを締める（右ねじを右へ回す）のは右手の回外。上腕二頭筋が強いので、右ねじは回外で締める向きにできている",
    ],
    view: [-0.3, 0.3, 1], color: "#4f8a6e", limb: "upper", icon: ARM_ICON,
  },
  {
    id: "wrist-ext", ja: "手首をそらす（手関節の背屈）", en: "wrist extension", joint: "手関節の伸展（背屈）",
    lead: "台にのせた前腕から、おもりを持った手首をそらして下ろす。下ろすときも伸筋が働く。",
    setup: "前腕を台にのせて手のひらを下にし、1 kg のおもりを持った手首をそらし（1.4 秒）、ゆっくり下ろす（1.8 秒）。",
    main: ["extensor-carpi-radialis-brevis", "extensor-carpi-radialis-longus", "extensor-carpi-ulnaris"],
    antagonists: ["flexor-carpi-radialis", "flexor-carpi-ulnaris", "palmaris-longus"],
    spans: {
      lift: { ja: "そらす", note: "長・短橈側手根伸筋と尺側手根伸筋が縮みながら手をそらす（求心性収縮）。", look: "前腕の後ろ（手の甲の側）の筋が赤くなる。", why: "手根伸筋は上腕骨の外側上顆から起こり、手首の後ろを通って中手骨に付く。" },
      hold: { ja: "そらして止める", note: "手をそらしたまま重さを支える（等尺性収縮）。", look: "筋が黄色になる。" },
      lower: { ja: "ゆっくり下ろす", note: "同じ伸筋が伸ばされながらブレーキをかける（遠心性収縮）。手首を曲げる屈筋は働かない。", look: "後ろの筋が青になり、前の屈筋は灰色のまま。", why: "下ろす向きには重さが働くので、屈筋は要らない。" },
      rest: { ja: "下げて支える", note: "手を下げた所でも、おもりが手を引っぱるので伸筋が少し働く。" },
    },
    goals: [
      "手首をそらす筋（長・短橈側手根伸筋・尺側手根伸筋）を言える",
      "手のひらを下にして下ろすときに働くのは伸筋であることが分かる",
    ],
    points: [
      "手関節の背屈: 長・短橈側手根伸筋・尺側手根伸筋（橈骨神経）。指伸筋も助ける",
      "手関節の掌屈: 橈側手根屈筋・長掌筋（正中神経）・尺側手根屈筋（尺骨神経）",
      "テニス肘（上腕骨外側上顆炎）は、短橈側手根伸筋の起始の傷み",
      "橈骨神経の麻痺で手首をそらせなくなる（下垂手）",
    ],
    view: SIDE, color: "#3d7d8f", limb: "upper", icon: ARM_ICON,
  },
  {
    id: "grip", ja: "こぶしを握る（指の屈曲）", en: "grip", joint: "指の屈曲（中手指節関節・指節間関節）",
    lead: "ボールを握る。指を曲げる屈筋と同時に、手首をそらす伸筋も働く。",
    setup: "肘を台について、やわらかいボールを握り（1.4 秒）、握りしめ（1.0 秒）、開く（1.4 秒）。手首は軽くそらしたまま動かさない。",
    main: ["flexor-digitorum-profundus", "flexor-digitorum-superficialis", "flexor-pollicis-longus", "extensor-carpi-radialis-brevis", "extensor-carpi-ulnaris"],
    antagonists: ["extensor-digitorum"],
    spans: {
      close: { ja: "握る", note: "深指屈筋・浅指屈筋・長母指屈筋が縮みながら指を曲げる。同時に手首の伸筋（短橈側手根伸筋・尺側手根伸筋）が働く。", look: "前腕の前の屈筋が赤くなり、後ろの手根伸筋は黄色（長さを変えずに）になる。", why: "指の屈筋は手首の前も通るので、そのままでは手首まで曲がってしまう。伸筋が手首を止めておくと、屈筋は指だけを曲げられる（共同筋）。" },
      squeeze: { ja: "握りしめる", note: "指を曲げたまま、ボールを押し返す力にさからう（等尺性収縮）。骨間筋・虫様筋も指の付け根を曲げる。", look: "前と後ろの筋がどちらも黄色。", why: "手首を軽くそらしておくと、指の屈筋は長さに余裕があって強い力を出せる。手首を曲げると握力が落ちる。" },
      open: { ja: "開く", note: "指を開く。ボールの力が無いので、指伸筋はわずかに働くだけで、屈筋は休む。", look: "前の筋が灰色にもどる。" },
      rest: { ja: "休む", note: "指を軽く伸ばして休む。" },
    },
    goals: [
      "指を曲げる筋（深指屈筋・浅指屈筋・長母指屈筋）を言える",
      "握るときに手首の伸筋も働くわけ（共同筋・手首の固定）が分かる",
    ],
    points: [
      "深指屈筋は DIP 関節（指の先）まで曲げる（示指・中指は正中神経、環指・小指は尺骨神経）。浅指屈筋は PIP 関節まで（正中神経）",
      "長母指屈筋（正中神経の前骨間神経）は母指の IP 関節を曲げる",
      "握るときは手根伸筋が手首を軽くそらして止める。橈骨神経の麻痺では手首が垂れて握る力も落ちる",
      "骨間筋・虫様筋は MP 関節を曲げ、IP 関節を伸ばす",
    ],
    view: [-1, 0.35, 0.6], color: "#2f6f9a", limb: "upper", icon: `<path d="M8 13V7a1.5 1.5 0 0 1 3 0v5"/><path d="M11 11V6a1.5 1.5 0 0 1 3 0v6"/><path d="M14 11.5V8a1.5 1.5 0 0 1 3 0v6a6 6 0 0 1-6 6h-1a5 5 0 0 1-4-2l-2.5-3.5a1.5 1.5 0 0 1 2.4-1.8L8 15"/>`,
  },
  {
    id: "hip-flex", ja: "腿を前へ上げる（股関節の屈曲）", en: "hip flexion", joint: "股関節の屈曲",
    lead: "片脚で立って腿を 90° まで上げる。腸腰筋・大腿直筋・縫工筋。",
    setup: "左脚で立ち、右の腿を前へ 90° まで上げ（膝も 90° に曲げる。1.4 秒）、ゆっくり下ろす（1.6 秒）。",
    main: ["psoas-major", "iliacus", "rectus-femoris", "sartorius", "tensor-fasciae-latae"],
    antagonists: ["gluteus-maximus", "long-head-of-biceps-femoris", "semimembranosus"],
    spans: {
      raise: { ja: "上げる", note: "大腰筋・腸骨筋（腸腰筋）・大腿直筋・縫工筋が縮みながら大腿骨を前へ上げる。", look: "腰椎から大腿骨の小転子へ向かう大腰筋と、骨盤の前から膝へ向かう大腿直筋・縫工筋が赤くなる。", why: "腸腰筋は股関節の前を通って小転子に付くので、縮むと股関節が曲がる。いちばん強い股関節の屈筋。" },
      hold: { ja: "上げたまま止める", note: "腿を上げたまま、脚の重さを支える（等尺性収縮）。", look: "筋が黄色になる。腿が水平に近いほど脚の重さのてこが長く、活動が大きい。" },
      lower: { ja: "ゆっくり下ろす", note: "同じ屈筋が伸ばされながらブレーキをかける（遠心性収縮）。大殿筋は下ろすのに使われない。", look: "筋が青になる。" },
      rest: { ja: "下ろしきる", note: "脚を下ろした所。" },
    },
    goals: [
      "股関節を曲げる筋（腸腰筋・大腿直筋・縫工筋・大腿筋膜張筋）を言える",
      "大腿直筋は股関節と膝関節の両方をまたぐ筋（二関節筋）であることが分かる",
    ],
    points: [
      "股関節の屈曲: 腸腰筋（大腰筋＝腰神経叢、腸骨筋＝大腿神経）・大腿直筋・縫工筋（大腿神経）・大腿筋膜張筋（上殿神経）",
      "大腿直筋は股関節を曲げ、膝関節を伸ばす（二関節筋）",
      "股関節の伸展: 大殿筋（下殿神経）・ハムストリング（坐骨神経）",
      "このモデルでは腸骨筋の働きは小さく、大腰筋・大腿直筋・縫工筋が大きく出る。小内転筋も少し働く",
    ],
    view: SIDE, color: "#8a5a9a", limb: "lower", icon: LEG_ICON,
  },
  {
    id: "hip-abd", ja: "脚を横へ上げる（股関節の外転）", en: "hip abduction", joint: "股関節の外転",
    lead: "片脚で立って、もう一方の脚を横へ上げる。中殿筋・小殿筋・大腿筋膜張筋。",
    setup: "左脚で立ち、右脚を伸ばしたまま横へ 40° 上げ（1.4 秒）、ゆっくり下ろす（1.8 秒）。",
    main: ["gluteus-medius", "gluteus-minimus", "tensor-fasciae-latae"],
    antagonists: ["adductor-longus", "adductor-magnus", "gracilis"],
    spans: {
      raise: { ja: "上げる", note: "中殿筋・小殿筋・大腿筋膜張筋が縮みながら脚を横へ上げる。", look: "腸骨の外から大転子へ向かう中殿筋・小殿筋が赤くなる。", why: "中殿筋・小殿筋は股関節の外（上）を通って大転子に付くので、縮むと脚が横へ開く。" },
      hold: { ja: "上げたまま止める", note: "脚を上げたまま、脚の重さを支える（等尺性収縮）。", look: "筋が黄色になる。" },
      lower: { ja: "ゆっくり下ろす", note: "同じ外転筋が伸ばされながらブレーキをかける（遠心性収縮）。内転筋は働かない。", look: "筋が青になり、内側の内転筋は灰色のまま。" },
      rest: { ja: "下ろしきる", note: "脚を下ろした所。" },
    },
    goals: [
      "股関節の外転の筋（中殿筋・小殿筋・大腿筋膜張筋）を言える",
      "片脚で立つとき、立っている側の中殿筋が骨盤を水平に保つことが分かる（トレンデレンブルグ徴候）",
    ],
    points: [
      "股関節の外転: 中殿筋・小殿筋・大腿筋膜張筋（上殿神経）",
      "片脚で立つと、立っている脚の中殿筋が骨盤を支える。上殿神経の麻痺では反対側の骨盤が下がる（トレンデレンブルグ徴候）",
      "股関節の内転: 長内転筋・短内転筋・大内転筋・薄筋（閉鎖神経）",
      "このモデルの計算では、脚の向きを保つために大腿直筋・腸骨筋も一緒に働く",
    ],
    view: FRONT, color: "#6a5aa8", limb: "lower", icon: LEG_ICON,
  },
  {
    id: "squat", ja: "しゃがんで立ち上がる（スクワット）", en: "squat", joint: "股関節・膝関節・足関節（体重を支えて）",
    lead: "体重を支えながらしゃがみ、立ち上がる。大腿四頭筋と大殿筋は、しゃがむときも働く。",
    setup: "両脚で立ち、腰を後ろへ引きながら膝を 65° までしゃがみ（ハーフスクワット。2.0 秒）、止まり、立ち上がる（1.6 秒）。体重 70 kg の半分が右脚にかかる。足の裏は床に平らなまま、重心が足の真上に来るよう上体が前へ傾く（いちばん深い所で約 30°）。左脚も右脚と同じに働くとした。",
    main: ["vastus-lateralis", "vastus-medialis", "vastus-intermedius", "gluteus-maximus", "long-head-of-biceps-femoris", "semimembranosus"],
    antagonists: [],
    spans: {
      down: { ja: "しゃがむ", note: "大腿四頭筋（広筋）と大殿筋・ハムストリングが、伸ばされながら体重を支えて沈む（遠心性収縮）。", look: "太ももの前の広筋と、おしりの大殿筋が青になる。曲げているのに、働くのは伸ばす筋。", why: "体重は膝と股関節を曲げる向きに働く。そのまま崩れないように、伸筋がゆるめ具合で沈む速さを決める。" },
      bottom: { ja: "しゃがんで止める", note: "いちばん深い所で止まる（等尺性収縮）。膝を伸ばす力がいちばん要る。", look: "筋が黄色で太い。", why: "膝が前へ出るほど、体重の線と膝の距離（てこ）が長くなり、大腿四頭筋の力が要る。" },
      up: { ja: "立ち上がる", note: "大腿四頭筋・大殿筋・ハムストリング・ヒラメ筋が縮みながら体を押し上げる（求心性収縮）。", look: "同じ筋が赤に変わる。", why: "膝・股関節・足首を同時に伸ばして、床を押す（閉じた運動連鎖）。大腿直筋は膝を伸ばすが股関節を曲げてしまうので、ここでは働きが小さく、主に広筋が膝を伸ばす。" },
      rest: { ja: "立つ", note: "まっすぐ立つと、体重の線が関節の近くを通り、筋はほとんど休む。" },
    },
    goals: [
      "しゃがむ・立ち上がるで働く筋（大腿四頭筋・大殿筋・ハムストリング）を言える",
      "しゃがむ（曲げる）ときに働くのは伸筋で、伸ばされながら働く（遠心性収縮）ことが分かる",
    ],
    points: [
      "膝関節の伸展: 大腿四頭筋（大腿直筋・外側広筋・内側広筋・中間広筋。大腿神経）",
      "股関節の伸展: 大殿筋（下殿神経）・ハムストリング（坐骨神経）。いすから立ち上がる・階段を上るときに働く",
      "しゃがむ＝伸筋の遠心性収縮、立ち上がる＝伸筋の求心性収縮",
      "足が床についたまま動く（閉じた運動連鎖）では、1つの筋がいくつもの関節の動きに関わる",
    ],
    view: SIDE, plant: "ankle", color: "#5a6fa8", limb: "lower", icon: LEG_ICON,
  },
  {
    id: "knee-ext", ja: "腰かけて膝を伸ばす", en: "knee extension", joint: "膝関節の伸展",
    lead: "足首におもりを付けて膝を伸ばす。大腿四頭筋。",
    setup: "いすに腰かけ、足首に 2 kg のおもりを付けて膝を伸ばし（1.6 秒）、止め、ゆっくり曲げて下ろす（2.0 秒）。",
    main: ["vastus-lateralis", "vastus-medialis", "vastus-intermedius"],
    antagonists: ["long-head-of-biceps-femoris", "semitendinosus", "semimembranosus"],
    spans: {
      lift: { ja: "伸ばす", note: "大腿四頭筋が縮みながら、膝蓋骨と膝蓋靱帯を通して脛骨を前へ引き上げる（求心性収縮）。", look: "太ももの前の筋が赤くなる。膝蓋骨も上へ動く。", why: "大腿四頭筋は膝蓋骨を包んで膝蓋靱帯から脛骨粗面に付く。膝蓋骨は滑車のように、筋の引く線を膝の前へ離して、てこを長くする。" },
      hold: { ja: "伸ばして止める", note: "膝を伸ばしたまま重さを支える（等尺性収縮）。下腿が水平なので、てこがいちばん長い。", look: "筋が黄色で太い。大腿直筋にはほとんど色が付かない。", why: "腰かけて股関節が曲がっていると、大腿直筋は起始と停止が近づいて短くなり、強い力を出せない（自動不全）。膝を伸ばすのは主に3つの広筋。" },
      lower: { ja: "ゆっくり下ろす", note: "同じ大腿四頭筋が伸ばされながらブレーキをかける（遠心性収縮）。ハムストリングは働かない。", look: "筋が青になり、後ろのハムストリングは灰色のまま。" },
      rest: { ja: "下ろしきる", note: "下腿が下に垂れると、重さのてこが短くなり、筋は休む。" },
    },
    goals: [
      "膝を伸ばす筋（大腿四頭筋の4つ）を言える",
      "膝蓋骨が大腿四頭筋のてこを長くする役目と、腰かけると大腿直筋が働きにくいわけ（二関節筋の自動不全）が分かる",
    ],
    points: [
      "膝関節の伸展: 大腿四頭筋（大腿神経）。大腿直筋だけが股関節もまたぐ",
      "膝蓋腱反射（L2〜4）: 膝蓋靱帯をたたくと大腿四頭筋が縮む",
      "大腿神経の麻痺では膝が伸ばせず、膝くずれが起こる",
    ],
    view: SIDE, color: "#3f7fbf", limb: "lower", icon: LEG_ICON,
  },
  {
    id: "knee-flex", ja: "うつぶせで膝を曲げる", en: "knee flexion", joint: "膝関節の屈曲",
    lead: "うつぶせで、かかとをおしりへ近づける。ハムストリング。90° を過ぎると休む。",
    setup: "うつぶせに寝て、足首に 2 kg のおもりを付け、かかとをおしりへ近づけ（120° まで。1.8 秒）、ゆっくり戻す（2.0 秒）。",
    main: ["semimembranosus", "long-head-of-biceps-femoris", "semitendinosus"],
    antagonists: ["vastus-lateralis", "vastus-medialis", "rectus-femoris"],
    spans: {
      lift: { ja: "曲げる", note: "半膜様筋・半腱様筋・大腿二頭筋（ハムストリング）が縮みながら下腿を引き上げる（求心性収縮）。", look: "太ももの後ろの筋が赤くなる。下腿が立つ（90°）に近づくと、活動は小さくなる。", why: "ハムストリングは膝の後ろを通って脛骨・腓骨に付く。下腿が立つほど、重さのてこが短くなる。" },
      hold: { ja: "曲げきって止める", note: "90° を過ぎると、重さはかかとをおしりへ倒す向きに働くので、ハムストリングは休む。", look: "筋が灰色にもどる。", why: "働く筋は重さにさからう向きで決まる。90° を過ぎると、さからう向きが逆になる（伸ばされた大腿四頭筋の弾性が支える）。" },
      lower: { ja: "ゆっくり戻す", note: "90° より伸ばすと、ふたたびハムストリングが伸ばされながらブレーキをかける（遠心性収縮）。", look: "筋が青になる。" },
      rest: { ja: "伸ばして休む", note: "脚が台の上に伸びた所。" },
    },
    goals: [
      "膝を曲げる筋（ハムストリング）を言える",
      "下腿の向きで重さのかかり方が変わり、働く筋の活動が変わることが分かる",
    ],
    points: [
      "膝関節の屈曲: ハムストリング（半腱様筋・半膜様筋・大腿二頭筋。坐骨神経）・腓腹筋・薄筋・縫工筋・膝窩筋",
      "大腿二頭筋の短頭は総腓骨神経、ほかのハムストリングは脛骨神経の部分",
      "ハムストリングは股関節の伸展もする（二関節筋）。肉ばなれが起こりやすい",
    ],
    view: SIDE, color: "#3f9a8a", limb: "lower", icon: LEG_ICON,
  },
  {
    id: "heel-raise", ja: "つま先立ち（足関節の底屈）", en: "heel raise", joint: "足関節（距腿関節）の底屈",
    lead: "体重を母趾球にのせてかかとを上げる。ヒラメ筋と腓腹筋（下腿三頭筋）。",
    setup: "両脚で立ち、かかとを上げてつま先立ちになり（1.4 秒）、止め、ゆっくり下ろす（1.8 秒）。体重の半分が右足の母趾球にかかる。左脚も右脚と同じに働くとした。",
    main: ["soleus", "medial-head-of-gastrocnemius", "lateral-head-of-gastrocnemius", "tibialis-posterior"],
    antagonists: ["tibialis-anterior"],
    spans: {
      rise: { ja: "かかとを上げる", note: "ヒラメ筋と腓腹筋（下腿三頭筋）が縮みながら、アキレス腱を通して踵骨を引き上げる（求心性収縮）。", look: "ふくらはぎから踵骨へ向かう筋が赤くなる。", why: "母趾球を支点に、踵骨を後ろから引き上げると、体全体が持ち上がる（第2のてこ）。" },
      hold: { ja: "つま先立ちで止める", note: "体重を支えたまま止める（等尺性収縮）。後脛骨筋・長母趾屈筋も足のアーチを支える。", look: "筋が黄色になる。" },
      lower: { ja: "ゆっくり下ろす", note: "同じ下腿三頭筋が伸ばされながらブレーキをかける（遠心性収縮）。前脛骨筋は働かない。", look: "筋が青になる。" },
      rest: { ja: "立つ", note: "かかとが床につくと、体重の線が足首の近くを通り、ヒラメ筋が少しだけ働いて体の前への倒れを止める。" },
    },
    goals: [
      "足首を伸ばす（底屈する）筋（ヒラメ筋・腓腹筋）を言える",
      "腓腹筋は膝関節もまたぐが、ヒラメ筋はまたがないことが分かる",
    ],
    points: [
      "足関節の底屈: 下腿三頭筋（腓腹筋・ヒラメ筋。脛骨神経）・後脛骨筋・長趾屈筋・長母趾屈筋・長腓骨筋・短腓骨筋",
      "アキレス腱反射（S1）: アキレス腱をたたくと下腿三頭筋が縮む",
      "立っているときは、ヒラメ筋が少し働き続けて体が前へ倒れるのを防ぐ（抗重力筋）",
      "脛骨神経の麻痺ではつま先立ちができない",
    ],
    view: [-1, 0.12, -0.35], plant: "toes", color: "#2f8a5a", limb: "lower", icon: LEG_ICON,
  },
  {
    id: "ankle-df", ja: "つま先を上げる（足関節の背屈）", en: "ankle dorsiflexion", joint: "足関節（距腿関節）の背屈",
    lead: "腰かけたまま、つま先を上げて下ろす。前脛骨筋。",
    setup: "いすに腰かけて足を浮かせ、つま先に 1 kg の重さをかけたまま上げ（1.2 秒）、止め、ゆっくり下ろす（1.6 秒）。",
    main: ["tibialis-anterior", "extensor-digitorum-longus"],
    antagonists: ["soleus", "medial-head-of-gastrocnemius", "lateral-head-of-gastrocnemius"],
    spans: {
      lift: { ja: "上げる", note: "前脛骨筋・長趾伸筋・長母趾伸筋が縮みながら足の甲を引き上げる（求心性収縮）。", look: "すねの前から足の甲へ向かう筋が赤くなる。足が水平に近づくほど活動が大きくなる。", why: "前脛骨筋は足首の前を通って内側楔状骨と第1中足骨に付くので、縮むとつま先が上がり、足の裏が内へ向く（内反）。" },
      hold: { ja: "上げて止める", note: "つま先を上げたまま重さを支える（等尺性収縮）。", look: "筋が黄色で太い。" },
      lower: { ja: "ゆっくり下ろす", note: "同じ前脛骨筋が伸ばされながらブレーキをかける（遠心性収縮）。下腿三頭筋は働かない。", look: "筋が青になり、ふくらはぎの筋は灰色のまま。", why: "歩くときも、かかとがついたあと足の裏をゆっくり床へ下ろすのは前脛骨筋の遠心性収縮。" },
      rest: { ja: "下ろしきる", note: "つま先が下がると重さのてこが短くなり、筋は休む。" },
    },
    goals: [
      "足首をそらす（背屈する）筋（前脛骨筋・長趾伸筋・長母趾伸筋）を言える",
      "総腓骨神経の麻痺で下垂足になるわけが分かる",
    ],
    points: [
      "足関節の背屈: 前脛骨筋・長趾伸筋・長母趾伸筋（深腓骨神経）",
      "総腓骨神経（腓骨頭の近くで傷みやすい）の麻痺では、つま先が上がらず下垂足になり、歩くとつま先をひきずる（鶏歩）",
      "足の内反: 前脛骨筋・後脛骨筋、外反: 長腓骨筋・短腓骨筋（浅腓骨神経）",
    ],
    view: [-1, 0.15, 0.45], color: "#2f9a7a", limb: "lower", icon: LEG_ICON,
  },  // ---------------------------------------------------------------- 2026-12-04 に足した動き（docs/動きの図鑑.md「動きを増やす」）
  {
    id: "bench-press", ja: "腕を前へ押し出す（ベンチプレス）", en: "bench press", joint: "肩関節の水平内転と肘関節の伸展",
    lead: "あおむけでバーベルを胸から押し上げる。大胸筋・三角筋の前部・上腕三頭筋が一緒に働く「押す」動き。",
    setup: "あおむけに寝て、片手 8 kg のバーベルを、腕を天井へ伸ばした所から胸の横まで下ろし（2.0 秒）、止め、押し上げる（1.6 秒）。いちばん下で肘は体から約 75° 開く。前腕の向きと手首はバーで決まるとした。",
    main: ["clavicular-part-of-deltoid", "sternocostal-part-of-pectoralis-major", "lateral-head-of-triceps-brachii", "medial-head-of-triceps-brachii", "long-head-of-triceps-brachii"],
    antagonists: ["spinal-part-of-deltoid", "infraspinatus", "brachialis"],
    spans: {
      lower: { ja: "下ろす", note: "三角筋の前部・上腕三頭筋が、伸ばされながらバーベルを胸の横まで下ろす（遠心性収縮）。大胸筋も重さを支え続ける。", look: "肩の前の三角筋と上腕の後ろの上腕三頭筋が青になり、胸の大胸筋も色づく。", why: "下ろす向きには重さが働くので、押す筋がゆるめ具合で下ろす速さを決める。" },
      bottom: { ja: "胸の横で止める", note: "いちばん下で止める（等尺性収縮）。肩の筋の働きがいちばん大きい。", look: "筋が黄色になる。", why: "上腕が床と平らになり、バーの重さの線と肩関節の距離（てこ）がいちばん長くなる。" },
      press: { ja: "押し上げる", note: "大胸筋と三角筋の前部が上腕を前へ寄せ（肩の水平内転）、上腕三頭筋が肘を伸ばして押し上げる（求心性収縮）。", look: "同じ筋が赤に変わる。肩と肘が同時に動く。", why: "押す動きは、肩の水平内転（大胸筋・三角筋の前部・烏口腕筋）と肘の伸展（上腕三頭筋）の組み合わせ。腕立て伏せも同じ筋を使う。" },
      top: { ja: "伸ばしきる", note: "腕が天井へ伸びると、重さは骨を通って肩へかかり、筋の力は少しでよい。" },
    },
    goals: [
      "押す動きで働く筋（大胸筋・三角筋の前部・上腕三頭筋）を言える",
      "下ろす（遠心性）と押し上げる（求心性）で、同じ筋が働くことが分かる",
      "ベンチプレス・腕立て伏せが、肩の水平内転と肘の伸展の組み合わせだと分かる",
    ],
    points: [
      "肩関節の水平内転: 大胸筋（内側・外側胸筋神経）・三角筋の鎖骨部（腋窩神経）・烏口腕筋（筋皮神経）",
      "大胸筋は鎖骨部・胸肋部・腹部の3つから起こり、上腕骨の大結節稜に付く。腕を前へ寄せ、内旋する",
      "肘関節の伸展: 上腕三頭筋（橈骨神経）",
      "腕立て伏せでは、前鋸筋が肩甲骨を胸郭に押しつけて前へ出す（このモデルには肩甲骨を前へ出す筋が無い）",
    ],
    view: [-0.75, 0.5, 0.55], color: "#b0503a", limb: "upper", icon: ARM_ICON,
  },
  {
    id: "row", ja: "腕を引く（ロウイング）", en: "seated row", joint: "肩関節の伸展と肘関節の屈曲",
    lead: "前から引くケーブルを体へ引き寄せる。大円筋・三角筋の後部と、肘を曲げる上腕筋・腕橈骨筋。",
    setup: "腰かけて、前から引く 80 N（約 8 kg の重さ）のケーブルを、前に伸ばした腕から、肘を曲げながら体の横まで引き寄せ（1.6 秒）、止め、ゆっくり戻す（2.0 秒）。",
    main: ["teres-major", "spinal-part-of-deltoid", "brachialis", "brachioradialis"],
    antagonists: ["clavicular-part-of-deltoid", "clavicular-part-of-pectoralis-major", "lateral-head-of-triceps-brachii"],
    spans: {
      pull: { ja: "引き寄せる", note: "大円筋・三角筋の後部が上腕を後ろへ引き（肩の伸展）、上腕筋・腕橈骨筋・上腕二頭筋が肘を曲げる（求心性収縮）。", look: "肩甲骨の下の角から上腕へ向かう大円筋と、肘の前の上腕筋が赤くなる。", why: "ケーブルは手を前へ引くので、肩を伸ばす筋と肘を曲げる筋の両方が要る。懸垂・ボート漕ぎと同じ「引く」動き。広背筋も肩を伸ばす筋だが、このモデルでは腕を体の前で引くときの広背筋のてこが小さく、計算では大円筋が受け持つ。" },
      hold: { ja: "引いて止める", note: "肘を曲げ、腕を体の横に引きつけたまま止める（等尺性収縮）。肘を曲げる上腕筋の働きがいちばん大きく、大円筋・三角筋の後部が肩を支える。", look: "筋が黄色になる。", why: "手が肩より下にあるので、前へ引く力は腕を前へ振る（肩を曲げる）向きに働く。それを大円筋・三角筋の後部が止める。" },
      return: { ja: "ゆっくり戻す", note: "同じ筋が伸ばされながら、ケーブルに引かれる腕にブレーキをかける（遠心性収縮）。", look: "筋が青になる。", why: "腕を前へ戻す力はケーブルが出すので、肩を曲げる筋・肘を伸ばす筋は要らない。" },
      rest: { ja: "腕を伸ばす", note: "腕が前に伸びると、ケーブルは腕の向きに引くので、肘を曲げる筋が少し働くだけ。" },
    },
    goals: [
      "引く動きで働く筋（広背筋・大円筋・三角筋の後部・上腕筋）を言える",
      "押す動き（ベンチプレス）と引く動きで、働く筋が入れかわる（拮抗筋）ことが分かる",
    ],
    points: [
      "肩関節の伸展: 広背筋（胸背神経）・大円筋（肩甲下神経）・三角筋の肩甲棘部（腋窩神経）・上腕三頭筋の長頭（橈骨神経）",
      "肘関節の屈曲: 上腕筋・上腕二頭筋（筋皮神経）・腕橈骨筋（橈骨神経）",
      "肩甲骨を背骨へ寄せる（内転）: 僧帽筋の横部（中部）・菱形筋（肩甲背神経）",
      "押す筋（大胸筋・三角筋の前部・上腕三頭筋）と引く筋は、互いに拮抗筋になる",
    ],
    view: SIDE, color: "#7d5a3a", limb: "upper", icon: ARM_ICON,
  },
  // ---- 肩甲骨そのものの動き（2026-12-19。上肢の模型〈Seth 2019〉に肩甲骨を動かす筋がそろったので足せた）
  {
    id: "shrug", ja: "肩をすくめる（肩甲骨の挙上）", en: "shoulder shrug", joint: "胸鎖関節・肩甲胸郭の挙上",
    lead: "両手にダンベルを下げて肩をすくめ、下ろす。肩甲挙筋と僧帽筋の上部（下行部）。",
    setup: "両手に 10 kg のダンベルを下げ、肘を伸ばしきったまま、肩をすくめて肩甲骨を引き上げ（鎖骨の挙上 12°。1.4 秒）、止め、ゆっくり下ろす（1.8 秒）。",
    main: ["levator-scapulae", "descending-part-of-trapezius"],
    antagonists: ["pectoralis-minor", "ascending-part-of-trapezius"],
    spans: {
      lift: { ja: "すくめる", note: "肩甲挙筋と僧帽筋の下行部が縮みながら、肩甲骨と鎖骨を引き上げる（求心性収縮）。", look: "首の横から肩甲骨の上角へ向かう肩甲挙筋と、首の後ろから鎖骨の外側へ向かう僧帽筋の上部が赤くなる。肩全体が上がる。", why: "肩甲挙筋は頚椎の横突起から肩甲骨の上角へ、僧帽筋の下行部は後頭骨・項靱帯から鎖骨の外側 1/3 へ走るので、縮むと肩甲骨と鎖骨を上へ引く。腕とダンベルの重さは鎖骨と肩甲骨を通ってこの2つの筋にかかる。" },
      hold: { ja: "すくめて止める", note: "肩甲骨を上げたまま重さを支える（等尺性収縮）。肩甲挙筋の活動がいちばん大きい。", look: "筋が黄色になる。", why: "前鋸筋も肩甲骨を胸郭に押しつけて、肩甲骨が上へずれながら回りすぎないよう支える。" },
      lower: { ja: "ゆっくり下ろす", note: "同じ肩甲挙筋・僧帽筋が、伸ばされながらブレーキをかける（遠心性収縮）。肩甲骨を下げる筋（小胸筋・僧帽筋の上行部）は働かない。", look: "筋が青に変わる。", why: "下ろす向きには重さ（重力）が働くので、下げる筋は要らない。" },
      rest: { ja: "下ろしきる", note: "肩を下ろしても、ダンベルの重さで肩甲骨が下へ引かれるので、肩甲挙筋・僧帽筋が少し働き続ける。" },
    },
    goals: [
      "肩甲骨を上げる筋（肩甲挙筋・僧帽筋の上部）と、その神経を言える",
      "腕の重さは鎖骨と肩甲骨を通って体幹へ伝わり、肩甲骨を吊る筋が支えていることが分かる",
    ],
    points: [
      "肩甲骨の挙上: 僧帽筋の上部（下行部。副神経）・肩甲挙筋（肩甲背神経）・菱形筋も助ける",
      "副神経が傷つくと（頚部のリンパ節の手術など）僧帽筋が働かず、肩が下がって肩をすくめにくくなる",
      "肩甲骨は鎖骨の外側端（肩鎖関節）にぶら下がり、胸郭の上を滑って動く（肩甲胸郭関節。骨どうしの関節ではない）",
    ],
    view: [-0.55, 0.25, -1], color: "#8a6a4a", limb: "upper", icon: ARM_ICON,
  },
  {
    id: "depress", ja: "体を持ち上げる（肩甲骨の下制）", en: "scapular depression (seated push-up)", joint: "胸鎖関節・肩甲胸郭の下制",
    lead: "いすの座面に手をつき、肩を下げてお尻を浮かせる。小胸筋・広背筋・僧帽筋の下部（上行部）。",
    setup: "いすに腰かけ、体の横の座面に手をついて肘を伸ばしきり、肩を下げて体を持ち上げ（鎖骨の下制 8°。1.4 秒）、止め、ゆっくり下ろす（1.6 秒）。片腕に体重の約 4 割（280 N）が座面から上向きにかかる。",
    main: ["pectoralis-minor", "latissimus-dorsi", "ascending-part-of-trapezius"],
    antagonists: ["descending-part-of-trapezius"],
    spans: {
      push: { ja: "肩を下げて持ち上げる", note: "小胸筋・広背筋・僧帽筋の上行部が縮みながら肩甲骨を下げ、そのぶん体が持ち上がる（求心性収縮）。大胸筋の胸肋部・大円筋も上腕を下へ押さえる。", look: "胸の奥の小胸筋と、背中から上腕へ向かう広背筋、肩甲骨の内側から下へ向かう僧帽筋の下部が赤くなる。", why: "手は座面で止まっているので、肩甲骨を下げる筋が縮むと、肩甲骨ではなく体のほうが上がる。小胸筋は肋骨から烏口突起へ、広背筋は骨盤・腰の骨から上腕骨へ、僧帽筋の上行部は胸椎から肩甲棘へ走り、どれも肩を下へ引く。" },
      hold: { ja: "浮かせて止める", note: "肩を下げたまま体重を支える（等尺性収縮）。", look: "筋が黄色になる。", why: "菱形筋も、肩甲骨が上へ回ってしまわないよう支える。" },
      lower: { ja: "ゆっくり下ろす", note: "同じ筋が伸ばされながら、体が座面へ落ちないようブレーキをかける（遠心性収縮）。肩をすくめる筋（肩甲挙筋・僧帽筋の上部）はほとんど働かない。", look: "筋が青に変わる。" },
      rest: { ja: "座面の上", note: "お尻が座面に着く手前で止めた所。体重はまだ手にかかっている。" },
    },
    goals: [
      "肩甲骨を下げる筋（小胸筋・広背筋・僧帽筋の下部）を言える",
      "手が止まっているとき、筋が縮むと体のほうが動く（逆の起始と停止）ことが分かる",
    ],
    points: [
      "肩甲骨の下制: 小胸筋（内側・外側胸筋神経）・僧帽筋の下部（上行部。副神経）・広背筋（胸背神経）が上腕を通して",
      "車いすで座り直す・松葉杖で体を支える動き。頚髄損傷では、広背筋が働けば体を持ち上げられるかが大事な目安になる",
      "肩甲骨を上げる筋（肩をすくめる）と下げる筋は、互いに拮抗筋",
    ],
    view: [-1, 0.2, -0.3], color: "#5a6e8a", limb: "upper", icon: ARM_ICON,
  },
  {
    id: "protract", ja: "腕を前へ突き出す（肩甲骨の外転）", en: "scapular protraction (punch)", joint: "胸鎖関節・肩甲胸郭の外転（前方突出）",
    lead: "前に伸ばした腕で押し返してくる力に逆らい、肩ごと前へ突き出す。前鋸筋。",
    setup: "腕を前に水平に上げて肘を伸ばしきり、手のひらを押し返してくる 60 N に逆らって、肩甲骨ごと腕を前へ突き出し（鎖骨の前方突出 12°。1.2 秒）、止め、ゆっくり戻す（1.6 秒）。",
    main: ["serratus-anterior"],
    antagonists: ["rhomboid-major", "transverse-part-of-trapezius"],
    spans: {
      punch: { ja: "突き出す", note: "前鋸筋が縮みながら、肩甲骨を胸郭に沿って前へ引き出す（求心性収縮）。三角筋の前部は腕を前に保つ。", look: "わきの下の肋骨から肩甲骨の内側縁へ向かう前鋸筋が赤くなる。肩甲骨が胸郭の上を前へ滑る。", why: "前鋸筋は第1〜第9肋骨から起こり、肩甲骨の裏を回って内側縁に付くので、縮むと肩甲骨を前（外側）へ引き、胸郭に押しつける。パンチやボクシングで最後にひと押しする筋（ボクサー筋）。小胸筋も肩甲骨を前へ引くとされるが、このモデルの計算では小さい。" },
      hold: { ja: "突き出して止める", note: "前へ出したまま押し返す力にさからう（等尺性収縮）。", look: "前鋸筋が黄色になる。" },
      return: { ja: "ゆっくり戻す", note: "前鋸筋が伸ばされながら、押し返される肩甲骨にブレーキをかける（遠心性収縮）。肩甲骨を寄せる筋（菱形筋・僧帽筋の横部）は働かない。", look: "前鋸筋が青になる。", why: "戻す向きの力は押し返してくる手が出すので、寄せる筋は要らない。" },
      rest: { ja: "戻した所", note: "腕を前に上げたまま。前鋸筋は肩甲骨を胸郭に押しつけて、腕の重さと押す力を支え続ける。" },
    },
    goals: [
      "肩甲骨を前へ出す筋（前鋸筋）と、その神経（長胸神経）を言える",
      "前鋸筋が働かないと肩甲骨の内側縁が浮く（翼状肩甲）ことが分かる",
    ],
    points: [
      "肩甲骨の外転（前方突出）: 前鋸筋（長胸神経）・小胸筋（胸筋神経）",
      "長胸神経が傷つくと、壁を押したときに肩甲骨の内側縁が後ろへ浮き上がる（翼状肩甲）",
      "前鋸筋は腕を上げるときにも、僧帽筋と組んで肩甲骨を上へ回す",
    ],
    view: [-1, 0.25, 0.2], color: "#a0644a", limb: "upper", icon: ARM_ICON,
  },
  {
    id: "retract", ja: "肩甲骨を寄せる（肩甲骨の内転）", en: "scapular retraction", joint: "胸鎖関節・肩甲胸郭の内転（後退）",
    lead: "前に伸ばした腕を前から引くゴムバンドに逆らい、肩甲骨を背骨へ寄せる。僧帽筋の横部と下部。",
    setup: "腕を前に水平に上げて肘を伸ばしきり、前から引くゴムバンド（60 N）に逆らって、肩甲骨を背骨へ寄せ（鎖骨の後退 12°。1.4 秒）、止め、ゆっくり戻す（1.6 秒）。",
    main: ["transverse-part-of-trapezius", "ascending-part-of-trapezius"],
    antagonists: ["pectoralis-minor"],
    spans: {
      squeeze: { ja: "寄せる", note: "僧帽筋の横部（中部）と上行部（下部）が縮みながら、肩甲骨を背骨へ引き寄せる（求心性収縮）。", look: "背中の真ん中で、背骨から肩甲棘へ横に走る僧帽筋の横部と、下から斜めに上がる上行部が赤くなる。", why: "僧帽筋の横部は上部の胸椎の棘突起から肩峰・肩甲棘へほぼ水平に走るので、縮むと肩甲骨を背骨へ引く。菱形筋も肩甲骨を寄せる筋だが、肩甲骨を下へ回す働きもあるので、腕を前に上げて肩甲骨を上へ回しておく必要があるこの姿勢では、このモデルの計算では小さい（腕を下げて寄せるときによく働く）。" },
      hold: { ja: "寄せて止める", note: "肩甲骨を寄せたまま、バンドの力にさからう（等尺性収縮）。", look: "筋が黄色になる。" },
      return: { ja: "ゆっくり戻す", note: "同じ僧帽筋が伸ばされながら、前へ引かれる肩甲骨にブレーキをかける（遠心性収縮）。", look: "筋が青になる。", why: "前へ戻す力はバンドが出すので、肩甲骨を前へ出す筋は要らない。前鋸筋は肩甲骨を胸郭に押しつけて支えるだけ。" },
      rest: { ja: "戻した所", note: "腕を前に上げたまま、バンドに引かれて肩甲骨が前へ出た所。" },
    },
    goals: [
      "肩甲骨を寄せる筋（僧帽筋の横部・菱形筋）と、その神経を言える",
      "肩甲骨を前へ出す動き（前鋸筋）と寄せる動きが、互いに拮抗することが分かる",
    ],
    points: [
      "肩甲骨の内転（後退）: 僧帽筋の横部（中部。副神経）・菱形筋（肩甲背神経）",
      "猫背で肩が前へ出た姿勢は、肩甲骨を寄せる筋が弱く、前の筋（小胸筋・大胸筋）が縮んでいることが多い",
      "ロウ（腕を引く）の最後に肩甲骨を寄せるのも、この筋",
    ],
    view: [-0.45, 0.3, -1], color: "#6a7a4a", limb: "upper", icon: ARM_ICON,
  },
  {
    id: "wrist-flex", ja: "手首を曲げる（手関節の掌屈）", en: "wrist flexion", joint: "手関節の屈曲（掌屈）",
    lead: "手のひらを上にして、おもりを持った手首を曲げる（リストカール）。橈側手根屈筋・尺側手根屈筋・長掌筋。",
    setup: "前腕を台にのせ、手のひらを上にして 1.5 kg のおもりを持ち、手首をそらした所から曲げ（1.4 秒）、止め、ゆっくり下ろす（1.8 秒）。指は軽く曲げたまま。",
    main: ["flexor-carpi-radialis", "flexor-carpi-ulnaris", "palmaris-longus"],
    antagonists: ["extensor-carpi-radialis-longus", "extensor-carpi-radialis-brevis", "extensor-carpi-ulnaris"],
    spans: {
      lift: { ja: "曲げる", note: "橈側手根屈筋・尺側手根屈筋・長掌筋が縮みながら、手を手のひらの側へ曲げる（求心性収縮）。", look: "前腕の手のひらの側の筋が赤くなる。", why: "手根屈筋は上腕骨の内側上顆（屈筋の共通の起始）から起こり、手首の前（手のひらの側）を通るので、縮むと手首が曲がる。" },
      hold: { ja: "曲げて止める", note: "曲げたまま重さを支える（等尺性収縮）。", look: "筋が黄色になる。" },
      lower: { ja: "ゆっくり下ろす", note: "同じ屈筋が、伸ばされながらブレーキをかける（遠心性収縮）。伸筋はほとんど働かない。", look: "筋が青になる。", why: "下ろす向きには重さが働くので、伸筋は要らない。" },
      rest: { ja: "そらして止める", note: "手首をそらした所で、屈筋が長さを変えずに重さを支える。" },
    },
    goals: [
      "手首を曲げる筋（橈側手根屈筋・尺側手根屈筋・長掌筋）とその神経を言える",
      "前腕の屈筋は内側上顆、伸筋は外側上顆から起こることが分かる",
    ],
    points: [
      "手関節の屈曲（掌屈）: 橈側手根屈筋・長掌筋（正中神経）・尺側手根屈筋（尺骨神経）",
      "前腕の屈筋群は上腕骨の内側上顆から、伸筋群は外側上顆から起こる（ゴルフ肘＝内側上顆炎、テニス肘＝外側上顆炎）",
      "長掌筋は欠けている人もいる（腱は移植に使われる）",
      "浅指屈筋・深指屈筋も手首を曲げるのを助ける（この計算では指を動かさないので出さない）",
    ],
    view: SIDE, color: "#3d8f7a", limb: "upper", icon: ARM_ICON,
  },
  {
    id: "wrist-dev", ja: "手首を横へ倒す（橈屈・尺屈）", en: "radial and ulnar deviation", joint: "手関節の橈屈・尺屈",
    lead: "手首を親指の側（橈屈）と小指の側（尺屈）へ倒す。曲げる筋と伸ばす筋が、同じ側どうしで組んで働く。",
    setup: "肘を 90° に曲げ、親指を上にして前腕を台にのせ、ゴムバンド（約 1.5 N·m）に逆らって手首を親指の側へ倒し（1.4 秒）戻し、次に小指の側へ倒して（1.4 秒）戻す。",
    main: ["extensor-carpi-radialis-longus", "flexor-carpi-radialis", "extensor-carpi-ulnaris", "flexor-carpi-ulnaris"],
    antagonists: [],
    spans: {
      radial: { ja: "親指の側へ倒す（橈屈）", note: "長橈側手根伸筋と橈側手根屈筋が一緒に働き、手を親指の側へ倒す。", look: "前腕の親指の側の伸筋と屈筋が、同時に色づく。小指の側の筋は灰色。", why: "伸筋は手首を手の甲の側へ、屈筋は手のひらの側へ引くので、2つが一緒に働くと前後の力が打ち消し合い、横（親指の側）へ倒す力だけが残る。短橈側手根伸筋も橈屈を助けるとされるが、このモデルでは横へ倒すてこが小さく、計算では長橈側手根伸筋と長母指外転筋が受け持つ。" },
      "radial-back": { ja: "戻す", note: "同じ橈側の筋が伸ばされながら、バンドに引かれる手をまっすぐに戻す（遠心性収縮）。" },
      switch: { ja: "持ちかえる", note: "バンドの向きを変える間。筋は休む。" },
      ulnar: { ja: "小指の側へ倒す（尺屈）", note: "尺側手根伸筋と尺側手根屈筋が一緒に縮み、手を小指の側へ倒す。", look: "前腕の小指の側の筋が色づき、親指の側の筋は灰色になる。", why: "尺側の伸筋と屈筋の組み合わせ。橈屈とは反対の側の筋が働く。" },
      "ulnar-back": { ja: "戻す", note: "尺側の筋が伸ばされながら、手をまっすぐに戻す（遠心性収縮）。" },
      rest: { ja: "まっすぐ", note: "手首をまっすぐに戻して休む。" },
    },
    goals: [
      "橈屈・尺屈で働く筋を言える",
      "屈筋と伸筋が同じ側どうしで組むと、手首を横へ倒せることが分かる（協同筋）",
    ],
    points: [
      "橈屈: 長・短橈側手根伸筋（橈骨神経）・橈側手根屈筋（正中神経）・長母指外転筋",
      "尺屈: 尺側手根伸筋（橈骨神経の深枝）・尺側手根屈筋（尺骨神経）",
      "金づちを振る・ダーツを投げる動きは、手首の伸展＋橈屈と、屈曲＋尺屈の組み合わせ",
      "手首を動かす筋の腱は、手根骨には付かず中手骨の底に付くもの（橈側手根伸筋・尺側手根伸筋・橈側手根屈筋）が多い（尺側手根屈筋は豆状骨）",
    ],
    view: [-0.35, 0.25, 1], color: "#2f7f9f", limb: "upper", icon: ARM_ICON,
  },
  {
    id: "hip-add", ja: "脚を内へ寄せる（股関節の内転）", en: "hip adduction", joint: "股関節の内転",
    lead: "横へ開いた脚を、外へ引くケーブルに逆らって内へ寄せる。長内転筋・短内転筋・大内転筋・薄筋。",
    setup: "左脚で立ち、右脚を横へ 25° 開いた所から、外へ引くケーブル（股関節で約 32 N·m）に逆らって、左脚の前を交差するまで内へ寄せ（1.4 秒）、止め、ゆっくり戻す（1.8 秒）。股関節は 8° 曲げておく。",
    main: ["adductor-longus", "adductor-brevis", "adductor-magnus", "gracilis"],
    antagonists: ["gluteus-medius", "gluteus-minimus", "tensor-fasciae-latae"],
    spans: {
      pull: { ja: "内へ寄せる", note: "長内転筋・短内転筋・大内転筋・薄筋が縮みながら、脚を内へ寄せる（求心性収縮）。", look: "太ももの内側の筋が赤くなる。", why: "内転筋群は恥骨・坐骨から大腿骨の後ろの粗線（薄筋は脛骨）に付くので、縮むと大腿骨を内へ引き寄せる。" },
      hold: { ja: "交差して止める", note: "脚を左脚の前で交差させたまま止める（等尺性収縮）。内転筋の働きがいちばん大きい。", look: "筋が黄色になる。" },
      return: { ja: "ゆっくり戻す", note: "同じ内転筋が、伸ばされながら外へ引かれる脚にブレーキをかける（遠心性収縮）。中殿筋は働かない。", look: "筋が青になる。", why: "外へ戻す力はケーブルが出すので、外転筋は要らない。" },
      rest: { ja: "開いて止める", note: "脚を開いた所で、ケーブルに逆らって内転筋が長さを変えずに支える。" },
    },
    goals: [
      "股関節を内へ寄せる筋（内転筋群）を言える",
      "内転筋群の多くは閉鎖神経が支配することを覚える",
    ],
    points: [
      "股関節の内転: 長内転筋・短内転筋・大内転筋・薄筋（閉鎖神経）・恥骨筋（大腿神経）",
      "大内転筋は2つの部分からなる（内転筋の部分は閉鎖神経、ハムストリングの部分は坐骨神経で、股関節を伸ばす働きもある）",
      "内転筋群は、歩くときに脚の向きを整え、ボールを蹴るときに脚を内へ振る。鼡径部の肉ばなれを起こしやすい",
    ],
    view: [-0.25, 0.15, 1], color: "#7a5ab0", limb: "lower", icon: LEG_ICON,
  },
  {
    id: "foot-inv", ja: "足の裏を内・外へ向ける（内がえし・外がえし）", en: "inversion and eversion", joint: "距骨下関節の内がえし・外がえし",
    lead: "足の裏を内へ向ける（内がえし）のは後脛骨筋と前脛骨筋、外へ向ける（外がえし）のは長腓骨筋・短腓骨筋。",
    setup: "いすに腰かけて足を少し浮かせ、ゴムバンド（約 4 N·m）に逆らって足の裏を内へ向け（1.3 秒）戻し、次に外へ向けて（1.3 秒）戻す。",
    main: ["tibialis-posterior", "tibialis-anterior", "fibularis-longus", "fibularis-brevis"],
    antagonists: [],
    spans: {
      invert: { ja: "内へ向ける（内がえし）", note: "後脛骨筋と前脛骨筋が縮み、足の裏を内へ向ける。", look: "すねの奥の後脛骨筋と、前の前脛骨筋が色づく。腓骨筋は灰色。", why: "後脛骨筋は足首を下へ（底屈）、前脛骨筋は上へ（背屈）も引くが、2つが一緒に働くと上下は打ち消し合い、内がえしだけが残る。" },
      "invert-back": { ja: "戻す", note: "同じ筋が伸ばされながら、足をまっすぐに戻す（遠心性収縮）。" },
      switch: { ja: "持ちかえる", note: "バンドの向きを変える間。筋は休む。" },
      evert: { ja: "外へ向ける（外がえし）", note: "長腓骨筋・短腓骨筋が縮み、足の裏を外へ向ける。長趾伸筋も助ける。", look: "すねの外側（腓骨の横）の筋が赤くなる。", why: "腓骨筋の腱は外果の後ろを回って足の外側へ向かうので、縮むと足の外側の縁を引き上げる。" },
      "evert-back": { ja: "戻す", note: "腓骨筋が伸ばされながら、足をまっすぐに戻す（遠心性収縮）。" },
      rest: { ja: "まっすぐ", note: "足をまっすぐに戻して休む。" },
    },
    goals: [
      "内がえし（後脛骨筋・前脛骨筋）と外がえし（長・短腓骨筋）の筋と神経を言える",
      "足首の捻挫が内がえしで起こりやすいわけが分かる",
    ],
    points: [
      "内がえし: 後脛骨筋（脛骨神経）・前脛骨筋（深腓骨神経）",
      "外がえし: 長腓骨筋・短腓骨筋（浅腓骨神経）",
      "足首の捻挫の多くは内がえしで起こり、外側の靱帯（前距腓靱帯）を傷める",
      "長腓骨筋の腱は足の裏を横切って内側楔状骨と第1中足骨の底に付き、後脛骨筋とともに足のアーチを支える",
    ],
    view: [-0.35, 0.2, 1], color: "#3f8f5a", limb: "lower", icon: LEG_ICON,
  },
  {
    id: "single-leg", ja: "片脚で立つ（中殿筋）", en: "single-leg stance", joint: "股関節の外転筋による骨盤の支え",
    lead: "体重を右脚へ移し、左脚を上げて片脚で立つ。中殿筋・小殿筋が骨盤を水平に保つ（弱いとトレンデレンブルグ徴候）。",
    setup: "両脚で立ち、体重を右脚へ移し（1.6 秒）、左脚を上げて（1.4 秒）片脚で立ち、戻す。体重 70 kg。骨盤は水平のまま体全体が右へ寄り、重心が右足の真上に来る（右の股関節はわずかに内転する）。",
    main: ["gluteus-medius", "gluteus-minimus", "tensor-fasciae-latae"],
    antagonists: [],
    spans: {
      shift: { ja: "体重を右へ移す", note: "体を右へ寄せて、体重を右脚へ移す。右の中殿筋が、体重を受けて少しずつ強く働く。", look: "右のおしりの横（中殿筋）がだんだん濃くなる。", why: "左右の脚に半分ずつかかっていた体重が、右脚1本にかかっていく。" },
      lift: { ja: "左脚を上げる", note: "右脚1本で立つ。右の中殿筋・小殿筋・大腿筋膜張筋が、骨盤の左側が下がらないよう支える（等尺性収縮）。", look: "右の中殿筋が黄色で太くなる。", why: "体重の線は体の真ん中（重心）を通るので、右の股関節より内側にある。体重は骨盤を左へ傾けようとし、それを右の外転筋が止める（てこ）。" },
      hold: { ja: "片脚で立つ", note: "外転筋の力は体重の約 2 倍、股関節には体重の約 3 倍の力がかかる。", look: "中殿筋がいちばん濃い。ふくらはぎ（腓腹筋）も前後のふらつきを止めている。", why: "股関節から重心までの距離は、股関節から中殿筋の付く所（大転子）までの距離の約 2〜3 倍。てこのつり合いで、外転筋はそのぶん大きな力を出す。" },
      lower: { ja: "左脚を下ろす", note: "左足を床へ戻す。右の外転筋はまだ骨盤を支えている。" },
      back: { ja: "両脚に戻る", note: "体重を両脚に戻すと、中殿筋の働きは小さくなる。" },
    },
    goals: [
      "片脚で立つとき骨盤を支える筋（中殿筋・小殿筋）と神経（上殿神経）を言える",
      "トレンデレンブルグ徴候が、立っている側の中殿筋の弱さで起こることが分かる",
      "体重の線と股関節の位置（てこ）で、外転筋に大きな力が要るわけを説明できる",
    ],
    points: [
      "股関節の外転: 中殿筋・小殿筋・大腿筋膜張筋（上殿神経）",
      "トレンデレンブルグ徴候: 立っている側の中殿筋が弱い（上殿神経の麻痺・股関節の病気）と、上げた側の骨盤が下がる",
      "それを補うため、立っている脚の側へ上体を傾けて歩く（デュシェンヌ歩行）",
      "杖は悪い股関節と反対の手で持つ（外転筋の負担が減る）",
    ],
    view: [-0.2, 0.15, -1], plant: "ankle", color: "#a85a7a", limb: "lower", icon: LEG_ICON,
  },
  {
    id: "gait", ja: "歩く（歩行周期）", en: "gait cycle", joint: "股関節・膝関節・足関節（歩行）",
    lead: "健康な若い成人 24 人の実際の歩き方（関節の角度とトルクの実測）で、立脚期と遊脚期に筋が働く順を見る。",
    setup: "ふつうの速さ（平均 1.26 m/s、1歩行周期 約 1.1 秒）で歩く。右脚の踵が着いてから、次に右脚の踵が着くまでが1周期。関節の角度と関節にかかるトルクは Fukuchi ら（2018）の実測の平均で、そのトルクを出す筋の働きをモデルで求めた。左脚は右脚と同じ動き・同じ筋の働きを半周期ずらしたもの、腕の振りは目安。3Dはトレッドミルの上を歩くように見せる。",
    main: ["gluteus-maximus", "gluteus-medius", "vastus-lateralis", "tibialis-anterior", "soleus", "medial-head-of-gastrocnemius", "iliacus", "semimembranosus"],
    antagonists: [],
    spans: {
      loading: { ja: "荷重応答期（踵が着く）", note: "踵が着き、体重を受け止める。前脛骨筋が足の裏をゆっくり下ろし（遠心性）、大腿四頭筋が膝の曲がりを受け止め、大殿筋・ハムストリングが股関節を支える。", look: "すねの前の前脛骨筋が青。太ももの前（広筋）とおしりも働く。", why: "踵を支点に足が床へ倒れる（ヒールロッカー）。前脛骨筋がブレーキをかけないと、足の裏が床をたたく。" },
      midstance: { ja: "立脚中期", note: "片脚で体重を支え、体がその脚の上を越えていく。中殿筋が骨盤を水平に保ち、ヒラメ筋が下腿の前への倒れを抑え始める。", look: "おしりの横の中殿筋が濃くなる。", why: "反対の脚が浮いているので、片脚で立つのと同じく外転筋が骨盤を支える。足首を支点に下腿が前へ倒れていく（アンクルロッカー）。" },
      "terminal-stance": { ja: "立脚終期（踵が上がる）", note: "踵が上がり、足の指の付け根を支点に体が前へ。下腿三頭筋（ヒラメ筋・腓腹筋）が強く働く。", look: "ふくらはぎが青く濃くなる（伸ばされながら）。", why: "体が足より前へ出ると、体重は足首を背屈させる向きに働く。下腿三頭筋がそれを止め、蹴り出す力をためる（フォアフットロッカー）。" },
      preswing: { ja: "前遊脚期（蹴り出し）", note: "反対の踵が着き、体重が移る。下腿三頭筋が縮んで蹴り出し、腸腰筋（腸骨筋・大腰筋）が脚を前へ振り出し始める。", look: "ふくらはぎが赤に変わる。太ももの付け根の腸骨筋は、伸ばされながら（青）から縮みながら（赤）へ変わっていく。", why: "足首の底屈の力（蹴り出し）は、前へ進む力のいちばん大きな出どころ。伸ばされていた腸腰筋は、ばねのように脚を前へ振り出す。" },
      "initial-swing": { ja: "遊脚初期", note: "つま先が離れ、腸腰筋が股関節を曲げて脚を前へ振る。膝は約 60° まで曲がり、つま先が床をすらない。", look: "腸骨筋が赤。膝が大きく曲がる。", why: "膝が曲がるのは主に振り出す勢いによる。膝を曲げ、足首を上げることで脚が短くなり、床をすらない。" },
      midswing: { ja: "遊脚中期", note: "振り出した脚が、立っている脚を追い越す。前脛骨筋がつま先を上げたまま保つ。", look: "筋の働きは全体に小さい。脚は振り子のように進む。", why: "遊脚期は、脚の重さと勢いでほとんど進むので、筋の働きは小さくてすむ。" },
      "terminal-swing": { ja: "遊脚終期（踵を着く準備）", note: "ハムストリングが、前へ振られた下腿にブレーキをかけ、膝を伸ばして踵を着く準備をする。前脛骨筋が足首を上げる。", look: "太ももの後ろのハムストリングとすねの前が働く。", why: "勢いのついた下腿を止めないと、膝が強く伸びきってしまう。" },
    },
    goals: [
      "歩行周期を立脚期（約 60%）と遊脚期（約 40%）に分け、それぞれの時期の名前を言える",
      "時期ごとに主に働く筋（前脛骨筋・大腿四頭筋・中殿筋・下腿三頭筋・腸腰筋・ハムストリング）を言える",
      "下垂足・トレンデレンブルグ歩行などの異常な歩き方が、どの筋の弱さで起こるか分かる",
    ],
    points: [
      "歩行周期: 立脚期 約 60%（荷重応答期・立脚中期・立脚終期・前遊脚期）と遊脚期 約 40%（遊脚初期・中期・終期）。両脚で支える時期（両脚支持期）が1周期に2回ある",
      "踵が着く: 前脛骨筋（遠心性。深腓骨神経）・大腿四頭筋（大腿神経）・大殿筋（下殿神経）",
      "立脚中期: 中殿筋（上殿神経。弱いとトレンデレンブルグ歩行）",
      "蹴り出し: 下腿三頭筋（脛骨神経）、振り出し: 腸腰筋（大腿神経・腰神経叢）、遊脚終期: ハムストリング（坐骨神経）",
      "総腓骨神経の麻痺では前脛骨筋が働かず、つま先が下がる（下垂足）ので、膝を高く上げて歩く（鶏歩）",
    ],
    view: [-1, 0.12, 0.3], color: "#4a7fb0", limb: "lower", icon: LEG_ICON,
  },
  {
    id: "overhead-press", ja: "頭の上へ押し上げる（ショルダープレス）", en: "overhead press", joint: "肩関節の屈曲・外転と肘関節の伸展",
    lead: "肩の高さのダンベルを頭の上へ。肩を上げる筋・肘を伸ばす筋・肩甲骨を回す筋が一緒に働く。",
    setup: "いすに腰かけ、両手に 6 kg のダンベルを肩の高さで持ち、頭の上へ押し上げ（1.8 秒）、止め、ゆっくり下ろす（2.0 秒）。前腕の向きと手首は変えない。",
    main: ["clavicular-part-of-deltoid", "acromial-part-of-deltoid", "lateral-head-of-triceps-brachii", "medial-head-of-triceps-brachii", "serratus-anterior", "descending-part-of-trapezius"],
    antagonists: ["latissimus-dorsi", "brachialis"],
    spans: {
      press: { ja: "押し上げる", note: "三角筋の前（鎖骨部）と中ほど（肩峰部）が腕を上げ、上腕三頭筋が肘を伸ばす。前鋸筋と僧帽筋が肩甲骨を上へ回す。", look: "肩の前と、上腕の後ろが同時に赤くなる。わきの前鋸筋も赤い。", why: "腕は肩関節だけでは頭の上まで上がらない。肩甲骨が一緒に回って、受け皿の関節窩を上へ向ける（肩甲上腕リズム）。" },
      hold: { ja: "上で支える", note: "肘が伸びきると、重さは腕の骨を通って肩へかかる。上腕三頭筋は休みに近づき、肩甲骨を支える前鋸筋がいちばん働く。", look: "上腕三頭筋の色がうすくなり、前鋸筋が黄色く残る。" },
      lower: { ja: "ゆっくり下ろす", note: "同じ筋が伸ばされながら働いて、ダンベルが落ちないようにブレーキをかける（遠心性収縮）。", look: "赤かった筋が青に変わる。広背筋は灰色のまま。", why: "下ろす向きには重力が働くので、腕を下げる筋（広背筋）は要らない。" },
      rest: { ja: "肩の高さで支える", note: "肘を曲げ、ダンベルを肩の高さで支える。三角筋と僧帽筋が長さを変えずに働き続ける。" },
    },
    goals: [
      "腕を頭の上へ上げる筋を、肩・肘・肩甲骨に分けて言える",
      "前鋸筋と僧帽筋が肩甲骨を上へ回すことが分かる",
      "下ろすときも同じ筋がブレーキとして働くことが分かる",
    ],
    points: [
      "腕を上げる: 三角筋の鎖骨部・肩峰部（腋窩神経）、棘上筋（肩甲上神経）",
      "肘を伸ばす: 上腕三頭筋（橈骨神経）",
      "肩甲骨の上方回旋: 前鋸筋（長胸神経）と僧帽筋（副神経）。どちらかが麻痺すると腕を頭の上まで上げにくい",
    ],
    view: FRONT, color: "#7a5a9e", limb: "upper", icon: ARM_ICON,
  },
  {
    id: "pulldown", ja: "頭の上から引き下ろす（ラットプルダウン）", en: "lat pulldown", joint: "肩関節の伸展・内転と肘関節の屈曲",
    lead: "頭の上のバーを胸の前へ。広背筋・大円筋が腕を下げ、菱形筋が肩甲骨を下へ回す。",
    setup: "いすに腰かけ、頭の上のバーを両手で握り、上へ引く力（片手 約 180 N＝18 kg の重さ）に逆らって胸の前まで引き下ろし（1.8 秒）、止め、ゆっくり戻す（2.2 秒）。",
    main: ["latissimus-dorsi", "teres-major", "rhomboid-major", "brachialis", "short-head-of-biceps-brachii"],
    antagonists: ["clavicular-part-of-deltoid", "serratus-anterior"],
    spans: {
      pull: { ja: "引き下ろす", note: "広背筋・大円筋が腕を体の横へ引き寄せ、上腕筋・上腕二頭筋が肘を曲げる。菱形筋と肩甲挙筋が肩甲骨を下へ回す。", look: "後ろから見ると、背中の下から上腕へ伸びる広背筋が赤く短くなる。", why: "広背筋は背骨と骨盤から起こって上腕骨の前に付く。縮むと、上げた腕を下・後ろ・内へ引く。" },
      hold: { ja: "胸の前で止める", note: "広背筋・大円筋・菱形筋が、長さを変えずに引く力に耐える。肩甲骨は背骨の側へ寄っている。", look: "菱形筋（背骨と肩甲骨の間）が黄色く濃くなる。" },
      return: { ja: "ゆっくり戻す", note: "同じ筋が伸ばされながら働き、バーが急に上がらないようにブレーキをかける（遠心性収縮）。", look: "広背筋と菱形筋が青になる。三角筋の前の部分は灰色のまま。", why: "腕を上へ引いているのは重りなので、腕を上げる筋は要らない。" },
      rest: { ja: "腕を上げて支える", note: "バーに引かれて腕が上がった所。広背筋が伸ばされたまま支えている。" },
    },
    goals: [
      "上げた腕を下へ引く筋（広背筋・大円筋）を言える",
      "広背筋が背骨・骨盤から上腕骨へ付くことを、動きと結べる",
      "引き下ろすとき、肩甲骨が下へ回って背骨の側へ寄ることが分かる",
    ],
    points: [
      "広背筋（胸背神経）: 肩関節の伸展・内転・内旋。大円筋も同じ向きに働く",
      "菱形筋・肩甲挙筋（肩甲背神経）: 肩甲骨の下方回旋と、背骨の側へ寄せる動き",
      "懸垂も同じ筋の働き。手が動かずに体が上がるところが違う",
      "この計算では肩甲挙筋が大きめに出る（上へ引かれる肩甲骨を下へ回す役目を受け持つため）。実際は僧帽筋の上行部も肩を下げるのを助ける",
    ],
    view: [-0.75, 0.2, -1], color: "#3f7a8c", limb: "upper", icon: ARM_ICON,
  },
  {
    id: "hip-rot", ja: "腿を外へ・内へひねる（股関節の外旋・内旋）", en: "hip rotation", joint: "股関節の外旋・内旋",
    lead: "お尻の奥の小さな筋が主役。うつぶせで膝を曲げ、すねを内へ倒すと外旋になる。",
    setup: "うつぶせに寝て右の膝を直角に曲げ、足首にかけたゴムバンド（約 8 N·m）に逆らって、すねを内へ倒し（股関節の外旋 35°。1.4 秒）戻す。次に反対からかけたバンドに逆らって、外へ倒し（内旋 30°。1.4 秒）戻す。",
    main: ["quadratus-femoris", "piriformis", "superior-gemellus", "inferior-gemellus", "gluteus-medius"],
    antagonists: ["gluteus-minimus", "adductor-brevis"],
    spans: {
      er: { ja: "外へひねる（すねは内へ）", note: "大腿方形筋・梨状筋・双子筋が縮みながら、大腿骨を外へ回す。", look: "お尻の奥で、骨盤から大転子の後ろへ横に走る筋が赤くなる。", why: "これらの筋は大転子の後ろの側に付く。縮むと大転子を後ろへ引くので、腿の前が外を向く。" },
      "er-back": { ja: "戻す", note: "同じ外旋筋が伸ばされながら、バンドに引き戻される速さをおさえる（遠心性収縮）。", look: "奥の筋が青に変わる。" },
      switch: { ja: "バンドをかけ直す", note: "バンドを反対の側からかける。筋は休む。" },
      ir: { ja: "内へひねる（すねは外へ）", note: "中殿筋の前の部分・小殿筋と、内転筋が大腿骨を内へ回す。", look: "外旋筋は灰色になり、骨盤の横の中殿筋と、内ももの筋に色が移る。", why: "中殿筋の前の方の線維は大転子の前の側を通るので、縮むと大転子を前へ引く。" },
      "ir-back": { ja: "戻す", note: "内旋の筋が伸ばされながらブレーキをかける。" },
      rest: { ja: "休む", note: "すねを立てて休む。" },
    },
    goals: [
      "股関節の外旋筋（梨状筋・双子筋・大腿方形筋・閉鎖筋）の場所が分かる",
      "すねが内へ倒れるのが外旋、外へ倒れるのが内旋だと言える",
      "中殿筋・小殿筋の前の部分が内旋に働くことが分かる",
    ],
    points: [
      "深層外旋六筋: 梨状筋・上双子筋・内閉鎖筋・下双子筋・外閉鎖筋・大腿方形筋。計算の模型には閉鎖筋が無いので、3Dには出していない",
      "梨状筋の下（梨状筋下孔）を坐骨神経が通る",
      "内旋だけを受け持つ筋は無く、中殿筋・小殿筋の前の部分、大腿筋膜張筋、内転筋が助け合う",
      "股関節を曲げると、殿筋の回す向きが変わる（伸ばした姿勢の外旋が弱まり、内旋が強くなる）",
    ],
    view: [-0.5, 0.15, -1], color: "#a0584f", limb: "lower", icon: LEG_ICON,
  },
  {
    id: "bridge", ja: "お尻を持ち上げる（ヒップリフト）", en: "hip lift (bridge)", joint: "股関節の伸展（足を床につけて）",
    lead: "あおむけで膝を立ててお尻を上げる。大殿筋とハムストリングスが股関節を伸ばす。",
    setup: "あおむけで膝を立て、足の裏と肩を床につけたまま、骨盤の上にのせた 40 kg のバーベルごとお尻を 21 cm 持ち上げ（1.6 秒）、止め、ゆっくり下ろす（1.8 秒）。両足で支え、足の裏で床をまっすぐ下へ押すとした。",
    main: ["gluteus-maximus", "semitendinosus", "semimembranosus", "long-head-of-biceps-femoris", "adductor-magnus"],
    antagonists: ["iliacus", "psoas-major", "rectus-femoris"],
    spans: {
      lift: { ja: "お尻を上げる", note: "大殿筋とハムストリングス（半腱様筋・半膜様筋・大腿二頭筋の長頭）が縮みながら股関節を伸ばす。", look: "お尻と腿の裏が赤くなる。", why: "足が床で止まっているので、股関節を伸ばすと腿ではなく骨盤が動く（骨盤が持ち上がる）。" },
      hold: { ja: "上で支える", note: "腿と体がまっすぐになった所で止める。長さを変えずに支える（等尺性収縮）。中殿筋・大内転筋も骨盤を支える。", look: "お尻のまわりと腿の裏が黄色になる。" },
      lower: { ja: "ゆっくり下ろす", note: "同じ筋が伸ばされながら、骨盤が落ちる速さをおさえる（遠心性収縮）。", look: "赤かった筋が青に変わる。股関節を曲げる腸腰筋は灰色のまま。" },
      rest: { ja: "床に休む", note: "骨盤が床につくと、重さは床が受けて筋は休む。" },
    },
    goals: [
      "股関節を伸ばす筋（大殿筋・ハムストリングス・大内転筋の後ろの部分）を言える",
      "足が床で止まっていると、股関節の伸展で骨盤が持ち上がることが分かる",
      "ハムストリングスが股関節と膝関節の両方をまたぐことが分かる",
    ],
    points: [
      "大殿筋（下殿神経）: 立ち上がる・階段を上がるときに強く働く股関節の伸筋",
      "ハムストリングス（坐骨神経の脛骨神経の部分）: 股関節の伸展と膝関節の屈曲",
      "膝を深く曲げるとハムストリングスは短くなって力が出にくくなり、大殿筋の受け持ちが増える",
      "この計算では、バーベルの重さをハムストリングス・大内転筋・大殿筋・中殿筋が分け合う。実際の人では大殿筋がもっと強く働くことが多い",
    ],
    view: [-0.85, -0.5, 0.35], color: "#b8604a", limb: "lower", icon: LEG_ICON, plant: "ankle",
  },
  {
    id: "trunk-curl", ja: "上体を起こす（腹筋運動）", en: "trunk curl (sit-up)", joint: "脊柱（腰椎）の屈曲",
    lead: "あおむけから頭と肩を起こす。腹直筋が胸郭と骨盤を近づける。",
    setup: "あおむけで膝を立て、骨盤を床につけたまま、腰から上を約 33° 起こし（2.0 秒）、止め、ゆっくり下ろす（2.0 秒）。腕は体の横。背中は上から順に床を離れるとした。",
    main: ["rectus-abdominis", "external-oblique"],
    antagonists: ["iliocostalis-lumborum", "longissimus-thoracis", "multifidus"],
    spans: {
      curl: { ja: "起こす", note: "腹直筋が縮みながら、胸郭の前を恥骨の方へ引き寄せる。外腹斜筋も助ける。", look: "お腹の真ん中を縦に走る腹直筋が赤く短くなる。", why: "腹直筋は背骨の前を通って胸郭と恥骨を結ぶ。縮むと、背骨が前へ曲がる。" },
      hold: { ja: "止めて支える", note: "起こした所で止める。腹直筋が長さを変えずに上半身の重さを支える（等尺性収縮）。", look: "腹直筋が黄色になる。背中の筋は灰色のまま。" },
      lower: { ja: "ゆっくり下ろす", note: "腹直筋が伸ばされながら、背中が床へ落ちないようにブレーキをかける（遠心性収縮）。", look: "腹直筋が青に変わる。", why: "下ろす向きには重力が働くので、背中の筋は要らない。" },
      rest: { ja: "床に休む", note: "背中が床につくと筋は休む。" },
    },
    goals: [
      "背骨を前へ曲げる筋（腹直筋・外腹斜筋・内腹斜筋）を言える",
      "腹直筋の起始（恥骨）と停止（肋軟骨・剣状突起）を、動きと結べる",
      "寝た姿勢で体を起こす・下ろすのどちらでも、働くのは腹の筋だと分かる",
    ],
    points: [
      "腹直筋: 恥骨から第5〜第7肋軟骨・剣状突起へ。腱画で区切られる（肋間神経）",
      "外腹斜筋・内腹斜筋の両側が一緒に縮むと、背骨を前へ曲げる",
      "骨盤ごと起き上がる所からは、腸腰筋（股関節の屈曲）が主になる",
      "腹の筋は、お腹の圧（腹圧）を高めて腰を支える・せき・排便にも働く",
    ],
    view: [-1, 0.2, 0.55], color: "#b0503c", limb: "trunk", icon: TRUNK_ICON,
  },
  {
    id: "trunk-ext", ja: "背中を反らす（バックエクステンション）", en: "trunk extension", joint: "脊柱（腰椎）の伸展",
    lead: "うつぶせから胸を持ち上げる。背骨の両わきの脊柱起立筋が主役。",
    setup: "うつぶせで骨盤と脚を床につけたまま、胸を床から持ち上げて背骨を約 22° 反らし（1.6 秒）、止め、ゆっくり下ろす（2.0 秒）。腕は体の横。",
    main: ["iliocostalis-lumborum", "longissimus-thoracis", "multifidus"],
    antagonists: ["rectus-abdominis", "external-oblique"],
    spans: {
      lift: { ja: "胸を上げる", note: "腸肋筋・最長筋（脊柱起立筋）と、奥の多裂筋が縮みながら背骨を反らす。", look: "背骨の両わきを縦に走る筋が赤くなる。", why: "脊柱起立筋は背骨の後ろを通る。縮むと、椎骨の後ろどうしが近づいて背骨が反る。" },
      hold: { ja: "反らして止める", note: "上半身の重さを、背中の筋が長さを変えずに支える（等尺性収縮）。", look: "背中の筋が黄色になる。お腹の腹直筋は灰色のまま。" },
      lower: { ja: "ゆっくり下ろす", note: "背中の筋が伸ばされながら、胸が落ちる速さをおさえる（遠心性収縮）。", look: "背中の筋が青に変わる。" },
      rest: { ja: "床に休む", note: "胸が床につくと筋は休む。" },
    },
    goals: [
      "脊柱起立筋の3つ（腸肋筋・最長筋・棘筋）の並びが分かる",
      "多裂筋が、脊柱起立筋の奥で椎骨どうしを結ぶことが分かる",
      "立って前へかがむときも、同じ背中の筋がブレーキとして働くと言える",
    ],
    points: [
      "脊柱起立筋: 外側から腸肋筋・最長筋・棘筋（脊髄神経の後枝）",
      "多裂筋: 横突起から、2〜4つ上の棘突起へ。腰でいちばんよく発達し、腰椎を1つずつ支える",
      "立ってお辞儀をするとき、体を倒す間も脊柱起立筋が伸ばされながら働く",
    ],
    view: [-0.75, 0.2, -1], color: "#8a6a3a", limb: "trunk", icon: TRUNK_ICON,
  },
  {
    id: "trunk-side", ja: "体を横に倒す（脊柱の側屈）", en: "lateral bending of the trunk", joint: "脊柱（腰椎）の側屈",
    lead: "右手におもりを持って右へ倒す。働くのは反対側、左の腰の筋。",
    setup: "立って右手に 10 kg のダンベルを下げ、体を右へ約 26° 倒し（1.8 秒）、止め、まっすぐに起こす（1.6 秒）。骨盤は動かさない。",
    main: ["iliocostalis-lumborum@l", "external-oblique@l", "internal-oblique@l"],
    antagonists: ["iliocostalis-lumborum", "external-oblique", "quadratus-lumborum"],
    spans: {
      bend: { ja: "右へ倒す", note: "左の腸肋筋・外腹斜筋・内腹斜筋が伸ばされながら、体が右へ倒れる速さをおさえる（遠心性収縮）。", look: "倒れていくのは右なのに、青く働くのは左の筋。", why: "右へ倒す力は、ダンベルと体の重さがもう出している。筋の仕事はブレーキをかけること。" },
      hold: { ja: "倒して止める", note: "左の筋が長さを変えずに、上半身とダンベルの重さを支える（等尺性収縮）。", look: "左の筋が黄色になり、いちばん濃い。" },
      raise: { ja: "起こす", note: "左の筋が縮みながら、体をまっすぐに引き戻す（求心性収縮）。", look: "左の筋が赤くなって短くなる。" },
      rest: { ja: "まっすぐ立つ", note: "右手のダンベルとつり合うように、まっすぐ立っている間も左の筋が少し働き続ける。" },
    },
    goals: [
      "体を横に倒す筋（同じ側の腹斜筋・腸肋筋・腰方形筋）を言える",
      "おもりを片手に持つと、反対側の筋が働くわけが分かる",
      "倒す・起こすで同じ筋の働き方（遠心性・求心性）が入れかわることが分かる",
    ],
    points: [
      "側屈は、縮む筋と同じ側へ倒れる: 腸肋筋・腰方形筋・外腹斜筋・内腹斜筋",
      "かばんを片手に持って歩くときも、反対側の腰の筋が体を支えている",
      "腰方形筋（腸骨稜から第12肋骨・腰椎の横突起へ）も側屈を助ける。この計算では小さく出る",
    ],
    view: [0.35, 0.12, 1], color: "#5e7a46", limb: "trunk", icon: TRUNK_ICON,
  },
  {
    id: "trunk-rot", ja: "体をひねる（脊柱の回旋）", en: "trunk rotation", joint: "胸椎・腰椎の回旋",
    lead: "左へひねるのは、右の外腹斜筋と左の内腹斜筋の組。",
    setup: "いすに腰かけ、両手で持った短い棒を右から引くケーブル（体の軸のまわりに約 32 N·m）に逆らって、体を左へ約 34° ひねり（1.6 秒）、止め、ゆっくり戻す（1.8 秒）。回るのは主に胸椎の下の方で、腰椎は 1 つの高さで 1〜2° しか回らない。",
    main: ["internal-oblique@l", "external-oblique"],
    antagonists: ["internal-oblique", "external-oblique@l", "rectus-abdominis"],
    spans: {
      turn: { ja: "左へひねる", note: "左の内腹斜筋が縮みながら、胸郭を左へ回す。右の外腹斜筋が助ける。", look: "左右のお腹で、働く筋が違う（左は内腹斜筋、右は外腹斜筋）。", why: "右の外腹斜筋と左の内腹斜筋は、お腹の前の腱膜でつながって1本の斜めの帯になる。縮むと右の肋骨を左の骨盤へ引く。" },
      hold: { ja: "ひねって止める", note: "左の内腹斜筋・右の外腹斜筋が長さを変えずに、ケーブルの引く力に耐える。前へ曲がらないよう、背中の筋も一緒に働く。", look: "ひねりを増やすほど、右の外腹斜筋の色が濃くなる。" },
      return: { ja: "ゆっくり戻す", note: "同じ組が伸ばされながら、引き戻される速さをおさえる（遠心性収縮）。", look: "左の内腹斜筋が青に変わる。" },
      rest: { ja: "正面で支える", note: "正面を向いたまま、右へ引かれないように左の内腹斜筋が支える。" },
    },
    goals: [
      "左へひねる筋の組（右の外腹斜筋と左の内腹斜筋）を言える",
      "外腹斜筋と内腹斜筋の線維の向きが、直角に交わることが分かる",
      "背骨のひねりは、腰椎より胸椎で大きいことが分かる",
    ],
    points: [
      "外腹斜筋は反対側へ、内腹斜筋は同じ側へ胸郭を回す（3Dでは、左の外腹斜筋をはがして奥の内腹斜筋を見せている）",
      "外腹斜筋の線維は上外側から下内側へ（ポケットに手を入れる向き）、内腹斜筋はそれと直角に交わる",
      "腰椎の椎間関節の面は前後の向きに近いので、回旋はほとんどできない",
      "脊柱起立筋・多裂筋・大腰筋にも色が付くのは、ひねるときに体が前や横へ曲がらないように支えるため",
    ],
    view: [0.25, 0.15, 1], color: "#4a7a78", limb: "trunk", icon: TRUNK_ICON,
  },
  {
    id: "neck-flex", ja: "頭を持ち上げる（首の屈曲）", en: "neck flexion", joint: "頚椎と環椎後頭関節の屈曲",
    lead: "あおむけで頭を起こす。胸鎖乳突筋と、首の奥の頭長筋・頚長筋が働く。",
    setup: "あおむけで、頭（約 4 kg）を床から持ち上げて首を約 38° 曲げ（1.4 秒）、止め、ゆっくり下ろす（1.6 秒）。",
    main: ["sternocleidomastoid", "longus-capitis", "longus-colli", "anterior-scalene"],
    antagonists: ["semispinalis-capitis", "splenius-capitis"],
    spans: {
      lift: { ja: "頭を上げる", note: "左右の胸鎖乳突筋が首を前へ曲げ、奥の頭長筋・頚長筋があごを引く。", look: "首の横を斜めに走る胸鎖乳突筋が赤くなる。頚椎のすぐ前の頭長筋は、長さがほとんど変わらないので黄色。", why: "胸鎖乳突筋だけでは、上の頚椎が反ってあごが上がる。奥の頭長筋が頭の付け根を曲げて、あごを引いたまま上げる。" },
      hold: { ja: "止めて支える", note: "頭の重さを、首の前の筋が長さを変えずに支える（等尺性収縮）。", look: "首の前の筋が黄色になる。後ろの筋は灰色のまま。" },
      lower: { ja: "ゆっくり下ろす", note: "胸鎖乳突筋が伸ばされながら、頭が落ちる速さをおさえる（遠心性収縮）。頭長筋は短いまま頭の付け根を支える。", look: "胸鎖乳突筋が青に変わる。" },
      rest: { ja: "床に休む", note: "頭が床につくと筋は休む。" },
    },
    goals: [
      "首を前へ曲げる筋を、浅い筋（胸鎖乳突筋）と深い筋（頭長筋・頚長筋）に分けて言える",
      "胸鎖乳突筋の起始（胸骨・鎖骨）と停止（乳様突起）が分かる",
      "頭を起こす・下ろすのどちらでも、働くのは首の前の筋だと分かる",
    ],
    points: [
      "胸鎖乳突筋（副神経・頚神経叢）: 両側が縮むと首を前へ曲げる。片側なら顔を反対へ向ける",
      "頭長筋・頚長筋（頚神経の前枝）: 頚椎の前の面にある深い筋。あごを引く・首の並びを保つ",
      "斜角筋: 首を曲げるほか、第1・第2肋骨を引き上げて吸気を助ける",
    ],
    view: [-1, 0.1, 0.6], color: "#a85468", limb: "neck", icon: NECK_ICON,
  },
  {
    id: "neck-ext", ja: "頭を反らす（首の伸展）", en: "neck extension", joint: "頚椎と環椎後頭関節の伸展",
    lead: "うつぶせで垂らした頭を持ち上げる。首の後ろの板状筋・半棘筋が頭を支える。",
    setup: "うつぶせで台の端から頭を出し、前へ 30° 垂らした頭（約 4 kg）を、後ろへ 25° 反るまで持ち上げ（1.6 秒）、止め、ゆっくり下ろす（1.8 秒）。",
    main: ["semispinalis-capitis", "semispinalis-cervicis", "splenius-capitis", "splenius-cervicis", "levator-scapulae"],
    antagonists: ["sternocleidomastoid", "longus-colli"],
    spans: {
      lift: { ja: "頭を上げる", note: "頭半棘筋・頚半棘筋と、頭板状筋・頚板状筋が縮みながら頭を起こす。", look: "首の後ろで、背骨のわきの筋が赤く短くなる。", why: "頭の重心は環椎後頭関節より前にある。うつぶせでも立っていても、頭は前へ倒れようとするので、後ろの筋が引いて支える。" },
      hold: { ja: "反らして止める", note: "首の後ろの筋が、長さを変えずに頭の重さを支える（等尺性収縮）。", look: "首の後ろの筋が黄色になる。前の頚長筋は灰色のまま。" },
      lower: { ja: "ゆっくり下ろす", note: "同じ筋が伸ばされながら、頭が垂れる速さをおさえる（遠心性収縮）。", look: "首の後ろの筋が青に変わる。" },
      rest: { ja: "垂らして支える", note: "頭を垂らした所でも、筋は伸ばされたまま支えている。うつむいて画面を見続けると首が疲れるのはこのため。" },
    },
    goals: [
      "首を反らす筋（板状筋・半棘筋・最長筋）を言える",
      "頭の重心が前にあるので、首の後ろの筋がいつも働くことが分かる",
      "浅い順に僧帽筋・板状筋・半棘筋と重なることが分かる",
    ],
    points: [
      "頭半棘筋: 首の後ろでいちばん太い筋。後頭骨の上項線と下項線の間に付く",
      "頭板状筋・頚板状筋: 両側で伸展、片側では同じ側へ顔を向ける",
      "立っているときも、頭が前へ倒れないように首の後ろの筋が働き続ける",
    ],
    view: [-1, 0.15, -0.55], color: "#7c6440", limb: "neck", icon: NECK_ICON,
  },
  {
    id: "neck-rot", ja: "横を向く（首の回旋）", en: "neck rotation", joint: "環軸関節と頚椎の回旋",
    lead: "左を向くのは、左の下頭斜筋・板状筋と、右の僧帽筋・胸鎖乳突筋。",
    setup: "いすに腰かけ、頭を手で軽く押さえた抵抗（約 1.5 N·m）に逆らって顔を左へ 45° 向け（1.4 秒）、止め、ゆっくり戻す（1.6 秒）。回る分の約半分は環軸関節、残りは第2頚椎より下で少しずつ。",
    main: ["obliquus-capitis-inferior@l", "splenius-cervicis@l", "descending-part-of-trapezius", "sternocleidomastoid"],
    antagonists: ["obliquus-capitis-inferior", "splenius-capitis"],
    spans: {
      turn: { ja: "左を向く", note: "左の下頭斜筋が環椎ごと頭を左へ回し、左の頚板状筋と右の僧帽筋（下行部）が首全体を回す。", look: "左の首の後ろの奥と、右の僧帽筋が赤くなる。左右で働く筋が違う。", why: "下頭斜筋は軸椎の棘突起から環椎の横突起へ張る。縮むと、環椎が歯突起のまわりを同じ側へ回る。" },
      hold: { ja: "横を向いて止める", note: "同じ筋が、長さを変えずに抵抗に耐える（等尺性収縮）。短くなった下頭斜筋は、活動がいちばん大きい。", look: "左の下頭斜筋が濃い黄色になる。" },
      return: { ja: "ゆっくり戻す", note: "同じ筋が伸ばされながら、押し戻される速さをおさえる（遠心性収縮）。", look: "左の下頭斜筋が青に変わる。" },
      rest: { ja: "正面で休む", note: "正面を向いて休む。頭の重さをのせておくだけなら、筋の力はごくわずか。" },
    },
    goals: [
      "顔を左へ向ける筋を、左の筋と右の筋に分けて言える",
      "環軸関節が首の回旋の約半分を受け持つことが分かる",
      "胸鎖乳突筋は、顔を反対側へ向ける筋だと言える",
    ],
    points: [
      "同じ側へ向ける: 下頭斜筋・頭板状筋・頚板状筋",
      "反対側へ向ける: 胸鎖乳突筋・僧帽筋の下行部",
      "環軸関節: 環椎が軸椎の歯突起を軸に回る車軸関節",
      "この計算では胸鎖乳突筋の活動が小さい（首を曲げる・倒す力も出てしまい、打ち消す筋が余分に要るため）。実際は顔を強く横へ向けるときによく働き、首に浮き出て見える",
    ],
    view: [0.55, 0.3, -1], color: "#6a5f9a", limb: "neck", icon: NECK_ICON,
  },
  {
    id: "neck-side", ja: "首を横に倒す（首の側屈）", en: "lateral flexion of the neck", joint: "頚椎の側屈",
    lead: "横向きに寝て頭を持ち上げる。上になった側の斜角筋・肩甲挙筋・胸鎖乳突筋が働く。",
    setup: "左を下にして横向きに寝て、床へ少し垂れた頭（約 4 kg）を、右へ 25° 倒れるまで持ち上げ（1.4 秒）、止め、ゆっくり下ろす（1.6 秒）。",
    main: ["anterior-scalene", "middle-scalene", "levator-scapulae", "sternocleidomastoid", "splenius-cervicis"],
    antagonists: ["anterior-scalene@l", "middle-scalene@l", "levator-scapulae@l"],
    spans: {
      lift: { ja: "頭を上げる", note: "上になった右の前斜角筋・中斜角筋・肩甲挙筋・胸鎖乳突筋が縮みながら、頭を右へ倒す。", look: "首の右側が赤くなる。下になった左の斜角筋は灰色。", why: "首の横を通る筋は、前にある筋も後ろにある筋も、一緒に縮めば前後の向きが打ち消し合って真横へ倒れる。" },
      hold: { ja: "止めて支える", note: "右の筋が、長さを変えずに頭の重さを支える（等尺性収縮）。", look: "右の筋が黄色になる。" },
      lower: { ja: "ゆっくり下ろす", note: "右の筋が伸ばされながら、頭が落ちる速さをおさえる（遠心性収縮）。", look: "右の筋が青に変わる。" },
      rest: { ja: "床に休む", note: "頭が床につくと筋は休む。" },
    },
    goals: [
      "首を横に倒す筋（斜角筋・肩甲挙筋・胸鎖乳突筋・板状筋）を言える",
      "首の横で、前から前斜角筋・中斜角筋・後斜角筋と並ぶことが分かる",
      "横向きに寝ると、上の側の筋が頭を持ち上げると分かる",
    ],
    points: [
      "斜角筋: 頚椎の横突起から第1・第2肋骨へ。前斜角筋と中斜角筋の間（斜角筋隙）を腕神経叢と鎖骨下動脈が通る",
      "胸鎖乳突筋の片側だけが縮むと、同じ側へ倒れて、顔は反対側を向く（斜頚の姿勢）",
      "肩甲挙筋: 肩甲骨が止まっているときは、首を同じ側へ倒す",
    ],
    view: [-0.5, 0.1, 1], color: "#4c7f9a", limb: "neck", icon: NECK_ICON,
  },
  // ---- 2026-12-25 に足した動き（docs/動きの図鑑.md「動きの種類を広げる」）
  {
    id: "sit-stand", ja: "いすから立ち上がる・座る", en: "sit to stand", joint: "股関節・膝関節の伸展",
    lead: "体を前へ倒してから、おしりと太ももの前の筋で立ち上がる。座るときは同じ筋がブレーキをかける。",
    setup: "いすに浅く腰かけて足を少し引き、体を前へ約 50° 倒して重心を足の上へ移し（1.2 秒）、立ち上がる（1.9 秒）。同じ道すじをゆっくり戻って座る（2.5 秒）。体重 70 kg を両脚で半分ずつ、手は使わない。",
    main: ["gluteus-maximus", "vastus-lateralis", "vastus-medialis", "long-head-of-biceps-femoris", "iliocostalis-lumborum"],
    antagonists: ["iliacus", "rectus-femoris"],
    spans: {
      lean: { ja: "体を前へ倒す", note: "おじぎをするように股関節から体を倒し、重心をいすの上から足の上へ移す。背中の脊柱起立筋が、上体が前へ落ちないように支える。", look: "背中の筋が先に色づく。まだおしりは座面にある。", why: "重心が足の上に来ないうちは、立とうとしても後ろへ戻ってしまう。いすに深く座って背もたれに寄りかかったままでは立てないのはこのため。" },
      off: { ja: "おしりが浮く", note: "体重がすべて両足にのる。大殿筋と広筋の働きがいちばん大きくなる瞬間。", look: "おしりの大殿筋と、太ももの前の広筋が濃い赤になる。", why: "股関節も膝も深く曲がっていて、体重が関節から遠い所にかかる。立ち上がりでいちばん力が要るのはここで、いすが低いほど大変になる。" },
      rise: { ja: "立ち上がる", note: "大殿筋が股関節を、広筋が膝を、縮みながら伸ばす（求心性収縮）。", look: "体が起きるにつれて、赤い色がうすくなっていく。" },
      stand: { ja: "立つ", note: "骨がまっすぐ積み重なり、体重はほとんど骨で支えられる。筋の働きはごくわずか。" },
      sit: { ja: "ゆっくり座る", note: "同じ大殿筋と広筋が、伸ばされながら体重を支えて下ろす（遠心性収縮）。", look: "赤かった筋が青に変わる。股関節や膝を曲げる筋は、使われない。", why: "座る向きには重力が働く。曲げる筋で座るのではなく、伸ばす筋を少しずつゆるめて座る。" },
      land: { ja: "座面につく", note: "おしりが座面について、体重がいすへ移っていく。" },
      back: { ja: "体を起こす", note: "前へ倒した体を起こす。大殿筋とハムストリングが、骨盤を後ろへ回して起こす。" },
    },
    goals: [
      "立ち上がる前に体を前へ倒すわけ（重心を足の上へ移す）を説明できる",
      "立ち上がりの主な筋（大殿筋・大腿四頭筋）と、その神経を言える",
      "座るときも同じ筋が、伸ばされながら働くことが分かる",
    ],
    points: [
      "股関節の伸展: 大殿筋（下殿神経）・ハムストリング（坐骨神経）",
      "膝関節の伸展: 大腿四頭筋（大腿神経）",
      "おしりが浮く瞬間に、いちばん大きな力が要る。足腰の力が落ちると、手すりや高いいすが要るようになる",
      "立ち上がれず、手で太ももを押しながら起き上がるのは登はん性起立（ガワーズ徴候）。骨盤のまわりの筋の力が弱い筋ジストロフィーなどで見られる",
    ],
    view: [-1, 0.12, 0.35], plant: "ankle", color: "#4f8a63", limb: "lower", icon: LEG_ICON,
  },
  {
    id: "step-up", ja: "段を上がる・下りる", en: "stepping up and down", joint: "股関節・膝関節の伸展と、片脚での支え",
    lead: "段にのせた右脚1本で体を持ち上げ、そのまま支え、ゆっくり下ろす。",
    setup: "右足を高さ 16 cm の段にのせ、体重を右脚へ移してから、右脚で体を持ち上げて左足を段の上へ（1.6 秒）。次に左足を後ろの床へゆっくり下ろす（2.0 秒）。体重 70 kg。",
    main: ["gluteus-maximus", "vastus-lateralis", "gluteus-medius", "vastus-medialis"],
    antagonists: ["iliacus", "adductor-longus"],
    spans: {
      shift: { ja: "体重を右脚へ", note: "体を前へ倒し、段にのせた右足へ体重を移す。左足が床から離れる準備。", look: "下の欄の「右脚にかかる体重」が 100% に近づく。" },
      up: { ja: "上がる", note: "右脚の大殿筋と広筋が縮みながら、体を 16 cm 持ち上げる。中殿筋は骨盤が左へ傾かないように支える。", look: "右のおしりと太ももの前が赤くなる。おしりの横の中殿筋も濃い。", why: "体重のほぼ全部を片脚で持ち上げるので、両脚で立ち上がるときのおよそ2倍の働きが要る。" },
      top: { ja: "右脚で立つ", note: "膝が伸びると広筋は楽になる。片脚で立っている間は、中殿筋が働き続ける（等尺性収縮）。", look: "太ももの前の色が消え、おしりの横の中殿筋だけが黄色く残る。", why: "浮いた左脚の側へ骨盤が落ちようとする。それを、立っている右脚の外転筋が引き止める。" },
      down: { ja: "ゆっくり下りる", note: "右脚の大殿筋と広筋が伸ばされながら、左足が床に着くまで体を下ろす（遠心性収縮）。", look: "右脚の筋が青に変わる。働いているのは、下ろしている左脚ではなく段の上の右脚。", why: "階段を下りた翌日の筋肉痛は、この伸ばされながらの働きで起こりやすい。" },
      back: { ja: "両足にもどる", note: "左足が床に着き、体重が両脚に分かれる。" },
    },
    goals: [
      "段を上がるときに働く筋（大殿筋・大腿四頭筋・中殿筋）を言える",
      "下りるときに働くのは、先に下ろす脚ではなく、段に残した脚だと分かる",
      "片脚で支える間、中殿筋が骨盤を水平に保つことが分かる",
    ],
    points: [
      "段を上がる: 大殿筋（下殿神経）・大腿四頭筋（大腿神経）が縮みながら働く",
      "段を下りる: 段に残した脚の同じ筋が、伸ばされながら働く",
      "中殿筋・小殿筋（上殿神経）が弱いと、浮いた側へ骨盤が下がる（トレンデレンブルグ徴候）",
      "膝が痛い人は「上りは良い脚から、下りは痛い脚から」。力の要る脚を、いつも良い方にする",
    ],
    view: [-1, 0.14, 0.4], plant: "ankle", color: "#5b7fb5", limb: "lower", icon: LEG_ICON,
  },
  {
    id: "lift", ja: "かがんで物を持ち上げる", en: "lifting a load", joint: "股関節の伸展と、脊柱の固定",
    lead: "背中をまっすぐ保ち、股関節から体を倒して起こす。背中の筋は長さを変えず、おしりと太ももの後ろの筋が動かす。",
    setup: "両手に 15 kg のバーベルを下げ、膝を軽く曲げながら股関節から体を前へ約 45° 倒し（1.8 秒）、バーを膝の高さで止め、体を起こす（1.6 秒）。背骨の曲がりは変えない。",
    main: ["iliocostalis-lumborum", "longissimus-thoracis", "multifidus", "gluteus-maximus", "semimembranosus", "long-head-of-biceps-femoris"],
    antagonists: ["rectus-abdominis", "iliacus"],
    spans: {
      lower: { ja: "体を倒す", note: "大殿筋とハムストリングが伸ばされながら、上体が前へ倒れる速さをおさえる。背中の脊柱起立筋と多裂筋は、長さを変えずに背骨を支える。", look: "太ももの後ろは青、背中は黄色。同じ「支える」でも働き方が違う。", why: "背骨の形が変わらないので、背骨に沿う筋の長さは変わらない。動いているのは股関節。" },
      bottom: { ja: "いちばん低い所", note: "体が前へ傾くほど、上体とバーベルの重さは腰から遠くなり、背中の筋の働きが大きくなる。", look: "腰の筋がいちばん濃い黄色になる。", why: "腰から重さまでの水平の距離が、てこの長さになる。物を体に近づけて持つと、同じ重さでも腰の負担が小さくなる。" },
      lift: { ja: "持ち上げる", note: "大殿筋とハムストリングが縮みながら骨盤を起こし、広筋が膝を伸ばす。背中は長さを変えずに支え続ける。", look: "おしりと太ももの後ろが赤に変わり、背中は黄色のまま。" },
      stand: { ja: "立って支える", note: "まっすぐ立つと、上体の重さは背骨にのり、背中の筋はほとんど休む。" },
    },
    goals: [
      "体を倒して起こす動きの主役が、股関節を伸ばす筋（大殿筋・ハムストリング）だと言える",
      "背骨の形を保つ筋（脊柱起立筋・多裂筋）は、長さを変えずに働くことが分かる",
      "物を体に近づけると腰の負担が減るわけを、てこで説明できる",
    ],
    points: [
      "脊柱起立筋（腸肋筋・最長筋・棘筋）と多裂筋: 脊髄神経の後枝",
      "股関節の伸展: 大殿筋（下殿神経）・ハムストリング（坐骨神経）",
      "腰の負担 ＝ 重さ × 腰からの水平の距離。物に近づき、体に寄せて持つ",
      "背中を丸めて持つと、背中の筋より椎間板や靱帯に力がかかりやすくなる",
    ],
    view: [-1, 0.12, -0.25], plant: "ankle", color: "#9a6b3f", limb: "lower", icon: LEG_ICON,
  },
  {
    id: "seated-calf", ja: "腰かけて踵を上げる（ヒラメ筋）", en: "seated heel raise", joint: "足関節（距腿関節）の底屈",
    lead: "膝を曲げて踵を上げると、腓腹筋は休みがちになり、奥のヒラメ筋が主役になる。立ってのつま先立ちと比べる。",
    setup: "いすに腰かけて膝を直角に曲げ、太ももの先におもりをのせて、右の踵を上げ（1.4 秒）、止め、ゆっくり下ろす（1.8 秒）。",
    main: ["soleus", "medial-head-of-gastrocnemius"],
    antagonists: ["tibialis-anterior", "extensor-digitorum-longus"],
    spans: {
      rise: { ja: "踵を上げる", note: "ヒラメ筋が縮みながら踵を引き上げる。同じアキレス腱に付く腓腹筋は、あまり働かない。", look: "下の棒で比べると、奥のヒラメ筋は手前の腓腹筋の約3倍。", why: "腓腹筋は膝の上（大腿骨）から起こる二関節筋。膝を曲げると起始と停止が近づいてゆるみ、力を出しにくい。ヒラメ筋は膝をまたがないので影響を受けない。" },
      hold: { ja: "止めて支える", note: "ヒラメ筋が長さを変えずに支える（等尺性収縮）。活動はこの間がいちばん大きい。", look: "ヒラメ筋が黄色になる。" },
      lower: { ja: "ゆっくり下ろす", note: "ヒラメ筋が伸ばされながら、踵が落ちる速さをおさえる（遠心性収縮）。", look: "ヒラメ筋が青に変わる。" },
      rest: { ja: "踵をつけて休む", note: "踵が床につくと、おもりは下腿の骨を通って床へかかり、筋は休む。" },
    },
    goals: [
      "腓腹筋が二関節筋（膝と足首をまたぐ）、ヒラメ筋が単関節筋だと言える",
      "膝を曲げると腓腹筋の力が落ち、ヒラメ筋が主になるわけを説明できる",
    ],
    points: [
      "腓腹筋: 大腿骨の内側顆・外側顆の後ろ → アキレス腱 → 踵骨隆起",
      "ヒラメ筋: 腓骨頭・脛骨のヒラメ筋線 → アキレス腱 → 踵骨隆起。どちらも脛骨神経",
      "診察でも、膝を伸ばした背屈と曲げた背屈を比べて、硬いのが腓腹筋かヒラメ筋かを見分ける",
      "ヒラメ筋は赤筋の線維が多く、立っている間じゅう体を支える。ふくらはぎの深い静脈の血を押し上げる（筋ポンプ）",
    ],
    view: [-1, 0.05, -0.35], color: "#6b8f4e", limb: "lower", icon: LEG_ICON,
  },
  {
    id: "leg-raise", ja: "あおむけで脚をまっすぐ上げる", en: "straight leg raise", joint: "股関節の屈曲（膝を伸ばしたまま）",
    lead: "膝を伸ばしたまま脚を上げる。腸腰筋と大腿直筋が働き、太ももの後ろのハムストリングが伸ばされる。",
    setup: "あおむけに寝て、右の膝を伸ばしたまま脚を 55° まで上げ（1.6 秒）、止め、ゆっくり下ろす（2.0 秒）。おもりは脚の重さだけ。",
    main: ["psoas-major", "iliacus", "rectus-femoris", "sartorius", "tensor-fasciae-latae"],
    antagonists: ["gluteus-maximus", "semimembranosus", "long-head-of-biceps-femoris"],
    spans: {
      raise: { ja: "脚を上げる", note: "大腰筋・腸骨筋・大腿直筋・縫工筋が縮みながら、脚を上げる（求心性収縮）。", look: "股関節の前の筋が赤くなる。床に近い初めほど、脚の重さのてこが長い。", why: "膝を曲げた「もも上げ」より、脚の重心が股関節から遠い。同じ脚でも、伸ばしたまま上げる方がずっと重い。" },
      hold: { ja: "上げたまま止める", note: "同じ筋が、長さを変えずに脚の重さを支える（等尺性収縮）。", look: "股関節の前の筋が黄色。短くなった大腰筋の活動がいちばん大きい。" },
      lower: { ja: "ゆっくり下ろす", note: "同じ筋が伸ばされながら、脚が落ちる速さをおさえる（遠心性収縮）。ハムストリングは使われない。", look: "赤かった筋が青に変わる。" },
      rest: { ja: "床に休む", note: "脚が床につくと、筋は休む。" },
    },
    goals: [
      "股関節を曲げる筋（腸腰筋・大腿直筋・縫工筋・大腿筋膜張筋）を言える",
      "膝を伸ばしたまま上げると、ハムストリングと坐骨神経が引っぱられることが分かる",
    ],
    points: [
      "腸腰筋（大腰筋＋腸骨筋）: 小転子に付く、いちばん強い股関節の屈筋。腰神経叢の枝と大腿神経",
      "大腿直筋は股関節と膝関節をまたぐ二関節筋。股関節を曲げながら膝を伸ばす（大腿神経）",
      "上がる高さを止めるのは、太ももの後ろのハムストリング。伸びの硬さで人によって違う",
      "検者が脚を持ち上げて、30〜70° で太ももの後ろから足へ響く痛みが出るのがラセーグ徴候（下肢伸展挙上テスト）。腰椎椎間板ヘルニアで坐骨神経の根が引かれて起こる",
    ],
    view: [-1, 0.2, 0.35], color: "#7a6fb0", limb: "lower", icon: LEG_ICON,
  },
  {
    id: "toes", ja: "足の指を曲げる・反らす", en: "toe flexion and extension", joint: "足の指の中足趾節関節の屈曲・伸展",
    lead: "足の指を動かす筋は、すねの奥と前にある。長い腱が、内くるぶしの後ろと足の甲を通って指先へ届く。",
    setup: "いすに腰かけて足を床から少し浮かせ、足の指にかけたゴムバンドに逆らって指を曲げ（1.2 秒）、ゆっくり戻す。次にバンドを反対からかけて、指を反らす（1.2 秒）。",
    main: ["flexor-hallucis-longus", "flexor-digitorum-longus", "extensor-digitorum-longus", "extensor-hallucis-longus"],
    antagonists: [],
    spans: {
      curl: { ja: "指を曲げる", note: "長母趾屈筋と長趾屈筋が縮みながら、指を足の裏の側へ曲げる。", look: "ふくらはぎの奥の2本が赤い。腱は内くるぶしの後ろを回って足の裏へ入る。", why: "筋の本体は下腿にあり、足には細い腱だけが入る。だから足首は細く、指は強く動かせる。" },
      "curl-back": { ja: "ゆっくり戻す", note: "同じ屈筋が、伸ばされながらバンドの引く力をおさえる（遠心性収縮）。", look: "奥の2本が青に変わる。" },
      switch: { ja: "かけ直す", note: "バンドを反対の側からかけ直す。筋は休む。" },
      extend: { ja: "指を反らす", note: "長趾伸筋と長母趾伸筋が縮みながら、指を甲の側へ反らす。", look: "すねの前の外よりの長趾伸筋と、その奥の長母趾伸筋が赤い。" },
      "extend-back": { ja: "ゆっくり戻す", note: "同じ伸筋が、伸ばされながらバンドの引く力をおさえる（遠心性収縮）。", look: "すねの前の筋が青に変わる。" },
      rest: { ja: "休む", note: "指をまっすぐにもどして休む。" },
    },
    goals: [
      "足の指を曲げる長い筋と反らす長い筋を、2つずつ言える",
      "屈筋の腱が内くるぶしの後ろ、伸筋の腱が足首の前を通ることが分かる",
    ],
    points: [
      "曲げる: 長母趾屈筋・長趾屈筋（脛骨神経）。後脛骨筋と一緒に、内くるぶしの後ろ（足根管）を通る",
      "反らす: 長母趾伸筋・長趾伸筋（深腓骨神経）",
      "母趾を反らす力（長母趾伸筋）は L5 の神経根の目安。腰椎椎間板ヘルニアで弱くなりやすい",
      "名前と並びが逆に感じる所: 長母趾屈筋は外側の腓骨から起こり、足の裏で長趾屈筋の腱と交わって母趾へ向かう",
      "足の裏の短い筋（短趾屈筋・虫様筋など）も指を曲げるが、この計算の模型には入っていない",
    ],
    view: [-0.9, 0.25, 0.75], color: "#3f8f8a", limb: "lower", icon: LEG_ICON,
  },
  {
    id: "finger-ext", ja: "指を伸ばして手を開く", en: "finger extension", joint: "中手指節関節・指節間関節の伸展",
    lead: "ゴムの輪に逆らって指を伸ばす。前腕の後ろの伸筋が指を伸ばし、前の屈筋が手首を止める。握る動きの反対。",
    setup: "前腕を台にのせ、指の先にゴムの輪をかけて、曲げた指を伸ばして手を開き（1.4 秒）、止め、ゆっくり戻す（1.6 秒）。手首はまっすぐのまま動かさない。",
    main: ["extensor-digitorum", "extensor-indicis", "extensor-digiti-minimi"],
    antagonists: ["flexor-digitorum-profundus", "flexor-digitorum-superficialis"],
    spans: {
      open: { ja: "手を開く", note: "指伸筋・示指伸筋・小指伸筋が縮みながら、指を伸ばす。前腕の前の橈側手根屈筋なども一緒に働き、手首が反るのを止める。", look: "前腕の後ろの伸筋が赤い。反対の前の側では、手根屈筋が黄色く支えている。", why: "指伸筋は手首もまたぐので、そのままでは手首まで反ってしまう。手首の屈筋が押さえるから、力が指に届く。" },
      hold: { ja: "開いて支える", note: "伸筋と手首の屈筋が、長さを変えずにつり合う（等尺性収縮）。", look: "前と後ろの筋が、どちらも黄色になる。" },
      back: { ja: "ゆっくり戻す", note: "指の伸筋が伸ばされながら、輪が指を閉じようとする力をおさえる（遠心性収縮）。", look: "前腕の後ろの伸筋が青に変わる。" },
      rest: { ja: "軽く曲げて休む", note: "指を軽く曲げた形で休む。" },
    },
    goals: [
      "指を伸ばす筋（指伸筋・示指伸筋・小指伸筋）と神経（橈骨神経の枝）を言える",
      "指を伸ばすとき手首の屈筋が、握るとき手首の伸筋が働くわけを説明できる",
    ],
    points: [
      "指伸筋・示指伸筋・小指伸筋: 後骨間神経（橈骨神経の深枝）",
      "示指と小指は自分だけの伸筋をもつので、1本だけでも伸ばしやすい。環指だけを伸ばすのは難しい",
      "橈骨神経が麻痺すると、手首と指が伸ばせず垂れる（下垂手）。後骨間神経だけの麻痺では、手首は反らせるが指が伸びない（下垂指）",
      "指節間関節を伸ばすのは、指伸筋だけでなく、指背腱膜に付く骨間筋・虫様筋も受け持つ",
    ],
    view: [-1, 0.25, -0.15], color: "#a5713a", limb: "upper", icon: ARM_ICON,
  },
  {
    id: "finger-spread", ja: "指を開く・閉じる", en: "finger abduction and adduction", joint: "中手指節関節の外転・内転",
    lead: "指を扇のように開くのが背側骨間筋、閉じるのが掌側骨間筋。どちらも尺骨神経。",
    setup: "手のひらを下に向けて指を伸ばし、指にかけたゴムの輪に逆らって開き（1.3 秒）、ゆっくり戻す。次に、指の間にはさんだスポンジを押しつぶして閉じる（1.3 秒）。",
    main: ["dorsal-interossei-of-hand", "abductor-digiti-minimi-of-hand", "palmar-interossei"],
    antagonists: [],
    spans: {
      spread: { ja: "指を開く", note: "背側骨間筋が示指と環指を中指から離し、小指外転筋が小指を外へ開く。", look: "中手骨の間をうめる背側骨間筋と、小指の付け根の小指外転筋が赤い。", why: "開く・閉じるの向きは、中指を通る線が基準。中指は両側に背側骨間筋が付くので、左右どちらへ動いても「外転」という。" },
      "spread-hold": { ja: "開いて支える", note: "同じ筋が、長さを変えずに輪の力に耐える（等尺性収縮）。指を伸ばす筋も、指が曲がらないように支えている。", look: "骨間筋と小指外転筋が黄色になる。" },
      "spread-back": { ja: "ゆっくり戻す", note: "同じ筋が伸ばされながら、輪が指を閉じる力をおさえる（遠心性収縮）。" },
      switch: { ja: "スポンジをはさむ", note: "輪を外し、指を少し開いてスポンジをはさむ。" },
      close: { ja: "指を閉じる", note: "掌側骨間筋が縮みながら、示指・環指・小指を中指へ寄せる。", look: "手のひらの側の掌側骨間筋が赤い。背側骨間筋は灰色になる。", why: "掌側骨間筋は3つ（示指・環指・小指）。中指は基準なので、寄せる筋が要らない。" },
      "close-hold": { ja: "はさんで支える", note: "掌側骨間筋が長さを変えずに、スポンジをはさみ続ける（等尺性収縮）。", look: "掌側骨間筋が黄色になる。" },
      rest: { ja: "ゆるめる", note: "力をぬいて、指をもとに戻す。" },
    },
    goals: [
      "背側骨間筋が開く（外転）、掌側骨間筋が閉じる（内転）と言える",
      "開く・閉じるの基準が中指だと分かる",
      "指を開く・閉じる力で、尺骨神経の働きを確かめられることが分かる",
    ],
    points: [
      "背側骨間筋（4つ）＝開く、掌側骨間筋（3つ）＝閉じる。どちらも尺骨神経の深枝（C8・T1）",
      "小指には背側骨間筋が付かず、小指外転筋（尺骨神経）が開く。母指を開くのは別の筋",
      "指の間に紙をはさんで引き抜けるかを見るのが、尺骨神経の診察。はさむ力は掌側骨間筋",
      "尺骨神経の麻痺では骨間筋がやせて、手の甲の中手骨の間がへこむ（とくに母指と示指の間の第1背側骨間筋）",
    ],
    view: [-0.45, 1, 0.3], color: "#b0623f", limb: "upper", icon: ARM_ICON,
  },
  {
    id: "jaw-open", ja: "口を開ける・かみしめる", en: "opening and closing the jaw", joint: "顎関節の回転と滑走",
    lead: "下顎頭は回るだけでなく、前へ滑る。開ける筋はあごの下に、閉じる強い筋はほおとこめかみに。",
    setup: "あごの先を下から軽く押されながら（4 N）口を開け（1.4 秒）、止める。奥歯で物をはさんで閉じ（1.4 秒）、120 N でかみしめる。左右同じ働きとして計算。",
    main: ["masseter", "temporalis", "medial-pterygoid", "lateral-pterygoid", "geniohyoid", "mylohyoid", "anterior-belly-of-digastric"],
    antagonists: [],
    spans: {
      open: { ja: "口を開ける", note: "舌骨の上の筋（オトガイ舌骨筋・顎舌骨筋・顎二腹筋の前腹）があごを引き下げ、外側翼突筋の下頭が下顎頭を前へ引き出す。", look: "耳の前の下顎頭が、回りながら前下へ滑り出る。働くのはあごの下の細い筋。", why: "下顎頭が前へ滑ると、あごの角が後ろの組織を押さずに大きく開ける。耳のすぐ前に指を当てて口を開けると、下顎頭の動きが触れる。" },
      hold: { ja: "開けたまま", note: "同じ筋が長さを変えずに、押し上げる力に耐える（等尺性収縮）。咬筋と側頭筋は休む。", look: "ほおの咬筋は灰色のまま。" },
      close: { ja: "かんで閉じる", note: "咬筋・側頭筋・内側翼突筋が縮みながら、下顎を引き上げる。", look: "ほおの咬筋、こめかみの側頭筋、あごの内側の内側翼突筋が赤くなる。下顎頭は後ろへ戻る。" },
      clench: { ja: "かみしめる", note: "閉じる3つの筋が、長さを変えずに強い力を出す（等尺性収縮）。中でも咬筋の働きが大きい。", look: "咬筋が濃い黄色。ほおに手を当ててかみしめると、固くなるのが分かる。", why: "咬筋は太くて短く、奥歯の近くで下顎を引き上げる。前歯より奥歯の方が強くかめるのは、奥歯が関節と筋に近いから（てこ）。" },
      rest: { ja: "力をぬく", note: "力をぬくと、上と下の歯の間は少し開く（安静位）。" },
    },
    goals: [
      "口を閉じる3つの筋（咬筋・側頭筋・内側翼突筋）を言える",
      "口を開けるとき、下顎頭が回りながら前へ滑ることが分かる",
      "外側翼突筋だけが、咀嚼筋の中で口を開ける側に働くと言える",
    ],
    points: [
      "咀嚼筋は4つ: 咬筋・側頭筋・内側翼突筋・外側翼突筋。すべて下顎神経（三叉神経の第3枝）",
      "閉じる＝咬筋・側頭筋・内側翼突筋、開ける＝外側翼突筋と舌骨上筋群",
      "舌骨上筋群の神経: 顎二腹筋の前腹と顎舌骨筋は下顎神経の枝、オトガイ舌骨筋は舌下神経に沿う C1",
      "あくびなどで下顎頭が関節結節を越えて戻らなくなるのが、顎関節の前方脱臼",
      "計算では舌骨に付く筋の働きが大きく、外側翼突筋は小さめに出る（下顎頭が滑る量を口の開きに合わせて決めてあるため）",
    ],
    view: [-1, -0.18, 0.5], color: "#a8574f", limb: "head", icon: HEAD_ICON,
  },
  {
    id: "jaw-side", ja: "あごを横へ動かす", en: "lateral movement of the jaw", joint: "顎関節の側方運動",
    lead: "あごを左へ動かすのは、右の外側翼突筋。反対側の下顎頭が前へ引き出されて、あごが横を向く。",
    setup: "口を少し開け、あごの先を手で横から軽く押さえられながら（3 N）、あごを左へ（1.1 秒）、ゆっくり戻す。次に右へ。",
    main: ["lateral-pterygoid", "lateral-pterygoid@l"],
    antagonists: ["masseter", "temporalis", "medial-pterygoid"],
    spans: {
      left: { ja: "左へ動かす", note: "右の外側翼突筋が縮み、右の下顎頭を前へ引き出す。左の下顎頭はほぼその場で回る。", look: "働いているのは、動く向きと反対の右の筋。右の下顎頭だけが前へ出る。", why: "片側だけを前へ出すと、反対側を軸にあごが回る。ボートの右の櫂だけをこぐと左へ曲がるのと同じ。" },
      "left-hold": { ja: "左で止める", note: "右の外側翼突筋が、長さを変えずに支える（等尺性収縮）。", look: "右の外側翼突筋が黄色になる。" },
      "left-back": { ja: "もどす", note: "右の外側翼突筋が伸ばされながら、押しもどされる速さをおさえる（遠心性収縮）。" },
      middle: { ja: "真ん中", note: "真ん中へもどり、押さえる手を反対の側に替える。" },
      right: { ja: "右へ動かす", note: "今度は左の外側翼突筋が縮み、左の下顎頭を前へ引き出す。", look: "左右の役割が入れかわる。" },
      "right-hold": { ja: "右で止める", note: "左の外側翼突筋が、長さを変えずに支える。" },
      "right-back": { ja: "もどす", note: "左の外側翼突筋が伸ばされながら、もどる速さをおさえる。" },
      rest: { ja: "休む", note: "真ん中で休む。" },
    },
    goals: [
      "あごを左へ動かすのが、右の外側翼突筋だと言える",
      "片側の麻痺で、口を開けるとあごがどちらへずれるかを説明できる",
    ],
    points: [
      "外側翼突筋: 蝶形骨の翼状突起と大翼 → 下顎頸の翼突筋窩と関節円板。下顎神経",
      "左右が一緒に働くと、あごが前へ出る。片方だけなら、あごは反対側へ動く",
      "食べ物をすりつぶす動き（臼磨運動）は、左右の外側翼突筋が交代で働いてできる",
      "三叉神経の片側の麻痺では、口を開けるとあごが麻痺した側へずれる（働く側の外側翼突筋だけが前へ押し出すため）",
    ],
    view: [0, 0.02, 1], color: "#8a5f8f", limb: "head", icon: HEAD_ICON,
  },
  {
    id: "gaze-side", ja: "左右を見る（眼の外転・内転）", en: "horizontal gaze", joint: "眼球の外転・内転",
    lead: "右を見るとき、右眼は外側直筋、左眼は内側直筋。違う神経の筋が、いつも組になって働く。",
    setup: "頭を動かさずに、両目で右へ 28°（0.8 秒）、左へ 28° を見て、正面へもどる。上から見ている（眼の上の骨は外してある）。",
    main: ["lateral-rectus", "medial-rectus@l", "lateral-rectus@l", "medial-rectus"],
    antagonists: [],
    spans: {
      right: { ja: "右を見る", note: "右眼では外側直筋、左眼では内側直筋が縮む。反対に引く筋（右の内側直筋・左の外側直筋）はゆるむ。", look: "右眼の外側と、左眼の鼻の側が赤くなる。水色の線が見ている向き。", why: "両目を同じ向きへ動かす（共同視線）ために、脳幹の中で外転神経核と反対側の動眼神経核が線維（内側縦束）でつながっている。" },
      "right-hold": { ja: "右を見続ける", note: "同じ2つの筋が、眼を正面へもどそうとする組織の力につり合って、長さを変えずに支える。", look: "右の外側直筋と左の内側直筋が黄色。相手の筋は灰色まで休む。", why: "引く筋が強まる分だけ、反対の筋がゆるむ（シェリントンの法則）。" },
      left: { ja: "左を見る", note: "組が入れかわる。左眼の外側直筋と、右眼の内側直筋が縮む。", look: "色のつく筋が左右で入れかわる。" },
      "left-hold": { ja: "左を見続ける", note: "左の外側直筋と右の内側直筋が、長さを変えずに支える。" },
      back: { ja: "正面へもどす", note: "左を見ていた力をぬき、正面へもどる。" },
      rest: { ja: "正面を見る", note: "正面を見ている間も、6つの筋がそれぞれ少しずつ働いて、眼をまっすぐ保っている。" },
    },
    goals: [
      "右を見るときに働く、右眼と左眼の筋を言える",
      "外側直筋が外転神経、内側直筋が動眼神経だと言える",
      "片方の筋が縮むとき、反対の筋がゆるむことが分かる",
    ],
    points: [
      "外側直筋＝外転神経（VI）、上斜筋＝滑車神経（IV）、ほかの4つ＝動眼神経（III）",
      "外転神経の麻痺: その眼が外を向けず、内へ寄る（内斜視）。横を見ると物が左右に2つに見える",
      "内側縦束が傷つくと、横を見るときに内側へ寄るはずの眼が動かない（核間性眼筋麻痺）",
      "近くを見る寄り目（輻輳）では、両方の内側直筋が一緒に働く",
      "働きの大きさ（%）は目安。アプリの形から作った簡単な模型なので、どの筋が増え、どの筋が減るかを見る",
    ],
    view: [-0.25, 1, 0.55], color: "#3f7f9f", limb: "head", icon: EYE_ICON,
  },
  {
    id: "gaze-updown", ja: "上下を見る（眼の上転・下転）", en: "vertical gaze", joint: "眼球の上転・下転",
    lead: "上を見るのは上直筋と下斜筋、下を見るのは下直筋と上斜筋。名前と向きが逆になる斜筋がかぎ。",
    setup: "頭を動かさずに、両目で上へ 24°（0.8 秒）、下へ 28° を見て、正面へもどる。右の眼を外側から見ている（頬骨は外してある）。",
    main: ["superior-rectus", "inferior-oblique", "inferior-rectus", "superior-oblique"],
    antagonists: [],
    spans: {
      up: { ja: "上を見る", note: "上直筋と下斜筋が縮んで、眼を上へ向ける。下直筋と上斜筋はゆるむ。", look: "眼球の上の上直筋と、眼球の下を回る下斜筋が赤くなる。", why: "下斜筋は眼球の下を後ろ外側へ回り、眼球の後ろ半分に付く。後ろを引き下げるので、前（黒目）は上を向く。" },
      "up-hold": { ja: "上を見続ける", note: "上直筋と下斜筋が、長さを変えずに支える。", look: "2つの筋が黄色。下の2つは灰色。" },
      down: { ja: "下を見る", note: "下直筋と上斜筋が縮んで、眼を下へ向ける。", look: "眼球の下の下直筋と、上の奥の上斜筋が赤い。", why: "上斜筋の腱は、眼窩の前内側の滑車で折り返して、眼球の後ろ半分の上に付く。後ろを引き上げるので、前は下を向く。" },
      "down-hold": { ja: "下を見続ける", note: "下直筋と上斜筋が、長さを変えずに支える。階段を下りる・手元を読むときの向き。", look: "下の筋の組が黄色になる。" },
      back: { ja: "正面へもどす", note: "下を見ていた力をぬき、正面へもどる。" },
      rest: { ja: "正面を見る", note: "6つの筋が少しずつ働いて、眼をまっすぐ保つ。" },
    },
    goals: [
      "上を見る2つの筋と、下を見る2つの筋を言える",
      "斜筋が名前と逆の向き（上斜筋＝下を見る）に働くわけを、付く所から説明できる",
      "滑車神経の麻痺で、階段を下りるときに困るわけが分かる",
    ],
    points: [
      "上直筋・下直筋・下斜筋＝動眼神経（III）、上斜筋＝滑車神経（IV）",
      "上直筋と下斜筋は、眼をひねる向きが反対（上直筋＝内旋、下斜筋＝外旋）。一緒に働くと打ち消し合い、まっすぐ上を向く",
      "診察では、眼を内へ寄せて下を見せると上斜筋、外へ向けて下を見せると下直筋の作用がはっきりする",
      "滑車神経の麻痺: 下を見ると物が上下に2つに見え、階段を下りにくい。首をかしげて補う",
      "上を見るときは、上眼瞼挙筋もまぶたを一緒に引き上げる（ここには出していない）",
    ],
    view: [-1, 0.3, 0.5], color: "#4a8f7f", limb: "head", icon: EYE_ICON,
  },
  // ---------------------------------------------------------------- 2026-12-31 に足した動き（docs/動きの図鑑.md「動きをさらに増やす」）
  {
    id: "shoulder-add", ja: "腕を横から引き下ろす（肩の内転）", en: "shoulder adduction", joint: "肩関節の内転と肩甲骨の下方回旋",
    lead: "横に上げた腕を体の横へ引き寄せる。わきの前と後ろの筋が組になって働く。",
    setup: "立って右腕を真横に上げ、右上から引くケーブル（約 75 N）に逆らって、肘を伸ばしたまま体の横まで引き下ろし（1.6 秒）、止め、ゆっくり戻す（2.0 秒）。肘と手首は支えられているものとした。",
    main: ["teres-major", "sternocostal-part-of-pectoralis-major", "latissimus-dorsi"],
    antagonists: ["acromial-part-of-deltoid", "supraspinatus"],
    spans: {
      pull: { ja: "引き下ろす", note: "前の大胸筋と、後ろの大円筋・広背筋が一緒に縮んで、上腕を体の横へ引き寄せる。", look: "わきの前と後ろの筋が同時に赤くなる。肩の外側の三角筋は灰色。", why: "大胸筋だけなら腕は前へ、大円筋・広背筋だけなら後ろへも引かれる。前後が同時に引くと、前後の分が打ち消し合ってまっすぐ下りる。" },
      hold: { ja: "体の横で止める", note: "同じ筋が長さを変えずに、ケーブルの引く力に耐える（等尺性収縮）。" },
      return: { ja: "ゆっくり戻す", note: "同じ筋が伸ばされながら、腕が引き上げられる速さをおさえる（遠心性収縮）。", look: "腕は上がっていくのに、働いているのは下げる筋（青）。", why: "腕を上げる力はケーブルが出している。おもりを持って腕を上げるときと、働く筋が逆になる。" },
      rest: { ja: "横に上げて待つ", note: "引き上げられないように、大円筋と大胸筋が少し働き続ける。" },
    },
    goals: [
      "肩関節を内転する筋（大胸筋・広背筋・大円筋）を言える",
      "前の筋と後ろの筋が組になると、腕がまっすぐ下りるわけが分かる",
      "おもりを下ろすときと、ケーブルを引き下ろすときで、働く筋が違うことを説明できる",
    ],
    points: [
      "肩関節の内転: 大胸筋（内側・外側胸筋神経）・広背筋（胸背神経）・大円筋（肩甲下神経）",
      "この3つは上腕骨の結節間溝のまわりに付き、どれも内旋もする",
      "わきの前の壁は大胸筋、後ろの壁は広背筋と大円筋",
      "立って腕を下ろすだけなら重力が下げるので、内転筋は要らない（外転筋がゆるめながら下ろす）",
    ],
    view: FRONT, color: "#b5654a", limb: "upper", icon: ARM_ICON,
  },
  {
    id: "reach-out", ja: "物を前へ差し出す（てこの長さ）", en: "holding a load at arm's length", joint: "肩関節の屈曲と肘関節の伸展",
    lead: "同じ 3 kg でも、体から離すほど筋の働きが大きくなる。",
    setup: "立って 3 kg のダンベルを体の近くに持ち、前へ腕が伸びるまで差し出し（1.8 秒）、止め、引き寄せる（1.8 秒）。親指は上。",
    main: ["clavicular-part-of-deltoid", "acromial-part-of-deltoid", "brachialis", "serratus-anterior"],
    antagonists: ["latissimus-dorsi", "lateral-head-of-triceps-brachii"],
    spans: {
      out: { ja: "差し出す", note: "三角筋の前の部分と前鋸筋が縮んで腕を上げる。肘を曲げる上腕筋は、伸ばされながら肘がのびる速さをおさえる。", look: "肩の筋は赤（縮む）、上腕筋は青（伸ばされる）。同じ動きの中で働き方が分かれる。", why: "肘は伸びていくが、肘を伸ばしているのはダンベルの重さ。だから働くのは伸ばす筋ではなく、曲げる筋。" },
      far: { ja: "遠くで支える", note: "重さは同じなのに、上腕筋の働きは近くで持ったときの4倍ほどになる。", look: "上腕筋と三角筋の色がいちばん濃い。", why: "関節にかかる回す力（トルク）は、重さ × 関節から物までの水平の距離。遠いほど距離が長い。筋の付く所は関節のすぐ近くなので、大きな力が要る。" },
      back: { ja: "引き寄せる", note: "上腕筋・上腕二頭筋が縮んで肘を曲げ、三角筋と前鋸筋は伸ばされながら腕を下ろす。", look: "赤と青が、差し出すときと入れかわる。" },
      near: { ja: "体の近くで支える", note: "物が肩の近くにあるので、小さな働きで持っていられる。" },
    },
    goals: [
      "物を体から離すと筋の働きが増えるわけを、てこの長さで説明できる",
      "肘が伸びていくのに、肘を曲げる筋が働くわけが分かる",
      "腕を前へ出すとき、肩甲骨を支える前鋸筋が働くことが分かる",
    ],
    points: [
      "トルク＝力 × 関節からの距離（モーメントアーム）。重い物は体に近づけて持つと楽",
      "肘を曲げる筋は関節のすぐ近くに付くので、手の動きは速く大きくなるが、力では損をする（第3のてこ）",
      "腕を前へ出して支える間、前鋸筋と僧帽筋が肩甲骨を胸郭に押さえて土台を作る",
      "前鋸筋（長胸神経）が働かないと、腕を前へ出したときに肩甲骨が浮き上がる（翼状肩甲）",
    ],
    view: SIDE, color: "#c07a35", limb: "upper", icon: ARM_ICON,
  },
  {
    id: "wrist-circle", ja: "手首をぐるりと回す（分回し）", en: "circumduction of the wrist", joint: "手関節の分回し（屈曲・橈屈・伸展・尺屈の連続）",
    lead: "手首のまわりの筋が、順番に受け持ちを交代しながら円を描く。",
    setup: "前腕を台にのせ、親指を上にして短い棒を握る。手首を真ん中へ引き戻す軽い抵抗に逆らって、手のひらの側 → 親指の側 → 手の甲の側 → 小指の側の順に、約 5 秒で1周回す。指の筋は握るのに使っているので、手首を動かす筋に入れていない。",
    main: ["flexor-carpi-radialis", "extensor-carpi-radialis-longus", "extensor-carpi-ulnaris", "flexor-carpi-ulnaris"],
    antagonists: ["extensor-carpi-radialis-brevis", "palmaris-longus"],
    spans: {
      flex: { ja: "手のひらの側へ", note: "手首の前を通る橈側手根屈筋・長掌筋・尺側手根屈筋が縮んで、手首を曲げる。", look: "前腕の手のひら側の筋が赤くなる。" },
      radial: { ja: "親指の側へ", note: "長橈側手根伸筋が縮み始め、橈側手根屈筋と一緒に手首を親指の側へ倒す。", look: "手のひらの側と手の甲の側の、どちらも親指の側の筋が働く。", why: "親指の側を通る屈筋と伸筋が同時に引くと、曲げる力と反らす力が打ち消し合い、親指の側へ倒れる分だけが残る。" },
      extend: { ja: "手の甲の側へ", note: "短橈側手根伸筋・尺側手根伸筋が働いて、手首を反らす。屈筋は休む。", look: "色の付く筋が、手の甲の側へ移っている。" },
      ulnar: { ja: "小指の側へ", note: "尺側手根伸筋と尺側手根屈筋が組になって、小指の側へ倒す。", look: "小指の側の筋だけに色が付く。" },
      back: { ja: "手のひらの側へ戻る", note: "働く筋が屈筋へ戻って1周が終わり、手首がまっすぐに戻る。" },
      rest: { ja: "まっすぐで休む", note: "手が小指の側へ垂れないように、親指の側の筋がわずかに働く。" },
    },
    goals: [
      "手首を動かす筋を、4つの側（手のひら・親指・手の甲・小指）に分けて言える",
      "橈屈と尺屈は、屈筋と伸筋が組になって起こすことが分かる",
      "手関節（楕円関節）では、ひねらずに円を描けることが分かる",
    ],
    points: [
      "掌屈＋橈屈: 橈側手根屈筋（正中神経）、掌屈＋尺屈: 尺側手根屈筋（尺骨神経）",
      "背屈＋橈屈: 長・短橈側手根伸筋、背屈＋尺屈: 尺側手根伸筋（どれも橈骨神経）",
      "分回し運動: 屈曲・外転・伸展・内転を続けて行い、先が円を描く運動。回旋（長軸のまわりにひねる）とは別",
      "手関節（橈骨手根関節）は楕円関節で、動く軸は2つ。手のひらを返す動きは前腕の橈尺関節で起こる",
    ],
    view: [-0.75, 0.75, 0.6], color: "#8a6bb0", limb: "upper", icon: ARM_ICON,
  },
  {
    id: "finger-tip", ja: "指先だけ・指の中ほどで曲げる（2つの屈筋）", en: "testing FDP and FDS", joint: "中指の遠位・近位指節間関節の屈曲",
    lead: "指先を曲げるのは深指屈筋、中ほどを曲げるのは浅指屈筋。診察で見分ける方法。",
    setup: "手首をまっすぐにして手のひらを上に向けて前腕を台にのせる。はじめは中指の中節を押さえて指先だけを、次に指先の力を抜いて指の中ほどだけを、軽い抵抗に逆らって曲げる。",
    main: ["flexor-digitorum-profundus", "flexor-digitorum-superficialis"],
    antagonists: ["extensor-digitorum"],
    spans: {
      tip: { ja: "指先だけを曲げる", note: "深指屈筋が縮んで、末節（指先の骨）を引く。浅指屈筋は休む。", look: "奥の深指屈筋だけが赤くなる。", why: "浅指屈筋は中節骨までしか届かない。末節骨に付くのは深指屈筋だけなので、指先を曲げられるのは深指屈筋だけ。" },
      "tip-hold": { ja: "指先を曲げて止める", note: "深指屈筋が長さを変えずに、抵抗に耐える。" },
      "tip-back": { ja: "指先をゆっくり戻す", note: "深指屈筋が伸ばされながら、戻る速さをおさえる。" },
      switch: { ja: "押さえる所を変える", note: "こんどは指先の力を抜く。" },
      middle: { ja: "指の中ほどで曲げる", note: "浅指屈筋が縮んで、中節骨を引く。指先は力が抜けたまま。", look: "働く筋が、浅い浅指屈筋に入れかわる。", why: "深指屈筋を使うと指先も一緒に曲がってしまう。指先を曲げずに中ほどだけを曲げるには、中節骨で終わる浅指屈筋を使う。" },
      "middle-hold": { ja: "曲げて止める", note: "浅指屈筋が長さを変えずに支える。" },
      "middle-back": { ja: "ゆっくり戻す", note: "浅指屈筋が伸ばされながら、指がのびる速さをおさえる。" },
      rest: { ja: "休む", note: "指を伸ばして力を抜く。" },
    },
    goals: [
      "浅指屈筋と深指屈筋の停止（中節骨と末節骨）の違いを言える",
      "停止の違いから、どちらの筋を使って曲げているかを当てられる",
      "指の腱が切れたかを見分ける、2つの診察の理由を説明できる",
    ],
    points: [
      "浅指屈筋: 中節骨に停止、正中神経。深指屈筋: 末節骨に停止、示指・中指は正中神経（前骨間神経）、環指・小指は尺骨神経",
      "浅指屈筋の腱は基節骨の前で2つに分かれ、その間を深指屈筋の腱が通り抜ける（腱交叉）",
      "診察: 中節を押さえて指先が曲がれば深指屈筋、ほかの指を伸ばして押さえ、中ほどが曲がれば浅指屈筋がはたらいている",
      "深指屈筋は4本の指で筋腹がつながっている。ほかの指を伸ばして押さえると深指屈筋が使いにくくなり、浅指屈筋だけを調べられる",
    ],
    view: [-1, 0.75, 0.25], color: "#3f8f8a", limb: "upper", icon: ARM_ICON,
  },
  {
    id: "thumb-up", ja: "母指を立てる・母指の先を曲げる", en: "thumb extension and flexion", joint: "母指の手根中手関節・中手指節関節・指節間関節",
    lead: "母指を立てると、手首の親指側に3本の腱とくぼみ（解剖学的嗅ぎタバコ入れ）が浮き出る。",
    setup: "小指の側を下にして前腕を台にのせ、軽く握った手から、母指にかけた輪ゴムに逆らって母指を立てる・戻す。次に、母指の先だけを軽い抵抗に逆らって曲げる・戻す。",
    main: ["extensor-pollicis-longus", "extensor-pollicis-brevis", "abductor-pollicis-longus", "flexor-pollicis-longus"],
    antagonists: ["flexor-pollicis-brevis", "adductor-pollicis"],
    spans: {
      up: { ja: "母指を立てる", note: "長母指伸筋・短母指伸筋・長母指外転筋が縮んで、母指を引き起こす。", look: "手首の親指側を、3本の筋の腱がななめに越えて母指へ向かう。", why: "3つの筋は前腕の後ろの骨から始まり、橈骨の下の端を回り込んで母指に付く。手の中に筋腹が無いので、母指が身軽に動く。" },
      hold: { ja: "立てて止める", note: "3つの筋が長さを変えずに、輪ゴムの引く力に耐える。", look: "長母指伸筋の腱と、短母指伸筋・長母指外転筋の腱の間のくぼみが、解剖学的嗅ぎタバコ入れ。" },
      back: { ja: "ゆっくり戻す", note: "3つの筋が伸ばされながら、母指が引き戻される速さをおさえる。" },
      switch: { ja: "抵抗をかけ直す", note: "輪ゴムを外し、母指の先の腹に抵抗をかける。" },
      bend: { ja: "母指の先を曲げる", note: "長母指屈筋が縮んで、母指の末節骨を引く。伸筋は休む。", look: "働く筋が、前腕の前の深い所の長母指屈筋に入れかわる。", why: "母指の末節骨に付く屈筋は、長母指屈筋だけ。" },
      "bend-hold": { ja: "曲げて止める", note: "長母指屈筋が長さを変えずに支える。" },
      "bend-back": { ja: "ゆっくり伸ばす", note: "長母指屈筋が伸ばされながら、先がのびる速さをおさえる。" },
      rest: { ja: "休む", note: "力を抜いた形に戻る。" },
    },
    goals: [
      "解剖学的嗅ぎタバコ入れを作る3本の腱を言える",
      "母指の3つの関節と、そこを動かす前腕の筋を結びつけられる",
      "母指の先を曲げる筋（長母指屈筋）と、その神経を言える",
    ],
    points: [
      "嗅ぎタバコ入れ: 後ろの縁は長母指伸筋、前の縁は短母指伸筋と長母指外転筋。底に舟状骨があり、橈骨動脈が通る",
      "転んで手をついたあと、このくぼみを押して痛むときは、舟状骨の骨折を疑う",
      "3つの伸筋・外転筋は橈骨神経（後骨間神経）、長母指屈筋は正中神経の枝の前骨間神経",
      "前骨間神経の麻痺では、母指と示指の先が曲がらず、きれいな丸（OKサイン）が作れない",
      "母指球の筋（短母指外転筋・母指対立筋など）は計算の模型に無いので、ここでは働きを出していない",
    ],
    view: [-1, 0.55, 0.15], color: "#c25f7a", limb: "upper", icon: ARM_ICON,
  },
  {
    id: "cross-leg", ja: "あぐらの形に脚を曲げる（縫工筋）", en: "crossing the leg (sartorius)", joint: "股関節の屈曲・外転・外旋と膝関節の屈曲",
    lead: "縫工筋は4つの運動を1本でこなす、体でいちばん長い筋。",
    setup: "左脚で立ち、右の膝を外へ開きながら曲げて、足を左のすねの前まで上げ（1.8 秒）、止め、ゆっくり下ろす（2.0 秒）。足のおもりは無し。",
    main: ["sartorius", "psoas-major"],
    antagonists: ["gluteus-maximus", "adductor-longus", "semimembranosus"],
    spans: {
      lift: { ja: "開きながら上げる", note: "縫工筋と大腰筋が縮んで股関節を曲げ、縫工筋はさらに外へ開き、ひねり、膝も曲げる。", look: "腿の前をななめに下りて、膝の内側へ回り込む細長い筋が短くなる。", why: "縫工筋は上前腸骨棘から始まり、脛骨の上の内側に付く。股関節の前と外、膝の後ろを通るので、縮むと両方の関節が一度に動く。" },
      hold: { ja: "あぐらの形で止める", note: "縫工筋がいちばん強く働いて、開いた脚を支える。", look: "縫工筋がいちばん濃い色。股関節の深い所の大腰筋も働く。" },
      lower: { ja: "ゆっくり下ろす", note: "縫工筋と大腰筋が伸ばされながら、脚が落ちる速さをおさえる。" },
      rest: { ja: "まっすぐに戻る", note: "脚が真下に垂れて、縫工筋は休む。" },
    },
    goals: [
      "縫工筋の起始（上前腸骨棘）と停止（脛骨の内側）を言える",
      "縫工筋の作用（股関節の屈曲・外転・外旋、膝関節の屈曲）を、道すじから導ける",
      "2つの関節をまたぐ筋（二関節筋）の例を挙げられる",
    ],
    points: [
      "縫工筋: 大腿神経。名前は、あぐらをかいて仕事をした仕立屋（ラテン語の sartor）から",
      "縫工筋・薄筋・半腱様筋の腱は、脛骨の内側に並んで付く（鵞足）",
      "縫工筋は大腿三角の外側の縁になり、大腿の中ほどでは内転筋管をおおう",
      "大腿直筋・ハムストリング・腓腹筋にも色が付くのは、この形を保つときに股関節と膝を一緒に支えるため",
    ],
    view: [-0.5, 0.12, 1], color: "#7a6fb5", limb: "lower", icon: LEG_ICON,
  },
  {
    id: "sway", ja: "立ったまま前後に傾く（重心と足首）", en: "standing balance (ankle strategy)", joint: "距腿関節（足首）での立位の調節",
    lead: "前へ傾くとふくらはぎ、後ろへ傾くとすねの筋が、倒れるのを止める。",
    setup: "膝と腰を曲げずに立ち、体を1本の棒のように足首から前へ約 4°傾け、戻し、後ろへ約 5°傾け、戻す。体重は、前では足の指の付け根、後ろでは踵の近くにかかる。両脚で半分ずつ支える。",
    main: ["soleus", "tibialis-anterior"],
    antagonists: ["medial-head-of-gastrocnemius", "semimembranosus", "vastus-lateralis"],
    spans: {
      forward: { ja: "前へ傾く", note: "ヒラメ筋の働きがだんだん増えて、体が前へ倒れるのを止める。", look: "重心から下ろした青い線が、足の指の方へ動く。体の後ろ側（ふくらはぎと腿の後ろ）の筋に色が付く。", why: "重心が足首より前へ出るほど、体を前へ倒す力が大きくなる。後ろの筋が踵を引き上げる向きに引いて、つり合わせる。" },
      "forward-hold": { ja: "前で止まる", note: "ヒラメ筋・腓腹筋・ハムストリングが支える。すねの前脛骨筋は休む。" },
      return: { ja: "まっすぐに戻る", note: "重心が足の真ん中へ戻るほど、ヒラメ筋の働きが減る。" },
      middle: { ja: "まっすぐ立つ", note: "まっすぐ立っている間も、ヒラメ筋は少し働き続けている。", why: "重心を通る線は、足首の真上ではなく少し前を通る。だから、立っているだけで体はわずかに前へ倒れようとする。" },
      backward: { ja: "後ろへ傾く", note: "こんどは前脛骨筋が働いて、体が後ろへ倒れるのを止める。", look: "色の付く所が、体の前側（すねと腿の前）へ入れかわる。" },
      "backward-hold": { ja: "後ろで止まる", note: "前脛骨筋と、足の指を伸ばす筋・広筋が支える。ふくらはぎは休む。", look: "前へ傾いたときより傾きは同じくらいなのに、前脛骨筋の色が濃い。", why: "前脛骨筋はヒラメ筋よりずっと小さいので、同じ仕事でも全力に近づく。" },
      recover: { ja: "まっすぐに戻る", note: "前脛骨筋の働きが減って、もとの姿勢へ戻る。" },
      rest: { ja: "まっすぐ立つ", note: "ヒラメ筋がわずかに働いて、姿勢を保つ。" },
    },
    goals: [
      "立っているとき、重心を通る線が足首の少し前を通ることが分かる",
      "前へ・後ろへ傾いたときに、どちら側の筋が働くかを言える",
      "ヒラメ筋が姿勢を保つ筋（抗重力筋）と呼ばれるわけを説明できる",
    ],
    points: [
      "ヒラメ筋（脛骨神経）は疲れにくい線維が多く、長く立つのに向く",
      "前脛骨筋は深腓骨神経。後ろへ倒れそうになったとき、つま先が上がるのはこの筋の働き",
      "ふくらはぎの筋は、縮むたびに深い静脈の血液を押し上げる（筋ポンプ）",
      "抗重力筋: 脊柱起立筋・大殿筋・大腿四頭筋・ヒラメ筋など、立つ姿勢を支える筋",
      "筋の長さはほとんど変わらないので、色は「長さを変えずに」の黄色になる",
    ],
    view: [-1, 0.1, 0.12], plant: "ankle", color: "#4d8a9a", limb: "lower", icon: LEG_ICON,
  },
  {
    id: "hip-hike", ja: "片脚で立って骨盤を上げ下げする（中殿筋）", en: "pelvic drop and hike", joint: "股関節の内転・外転（骨盤の側が動く）",
    lead: "脚は床に着いたまま、骨盤の方が動く。支えているのは立っている側の中殿筋。",
    setup: "右脚1本で立ち、左足は床から浮かせる。骨盤の左側をゆっくり 12°下げ、水平より 8°上まで引き上げ、水平に戻す。胸と頭はまっすぐ立てたまま。",
    main: ["gluteus-medius", "gluteus-minimus", "tensor-fasciae-latae"],
    antagonists: ["adductor-longus", "adductor-magnus"],
    spans: {
      drop: { ja: "左側がゆっくり下がる", note: "右の中殿筋・小殿筋が伸ばされながら、骨盤の左側が落ちる速さをおさえる（遠心性収縮）。", look: "下がるのは左なのに、働いているのは右のお尻の筋（青）。", why: "左足が浮くと、上半身と左脚の重さが骨盤の左側を下げようとする。それを、右の股関節の外側の筋が引き止める。" },
      "drop-hold": { ja: "下がった所で止める", note: "中殿筋が長さを変えずに支える。いちばん強く働く所。" },
      hike: { ja: "左側を引き上げる", note: "右の中殿筋・小殿筋が縮んで、骨盤の右側を大腿骨へ引き寄せ、左側を持ち上げる（求心性収縮）。", look: "大腿骨は動かず、骨盤の方が回る。", why: "筋は両端を同じ力で引く。ふだんの外転では脚が動くが、足が床に固定されていると、骨盤の方が動く。" },
      "hike-hold": { ja: "引き上げて止める", note: "中殿筋が縮んだまま、骨盤を水平より上に保つ。" },
      level: { ja: "水平に戻す", note: "中殿筋がゆるみながら、骨盤を水平に戻す。" },
      rest: { ja: "水平に保つ", note: "骨盤を水平に保つだけでも、中殿筋は働き続ける。歩くたびに、ここで左右交代で働いている。" },
    },
    goals: [
      "片脚で立つとき、骨盤を支えるのは立っている側の中殿筋だと言える",
      "足が固定されると、筋は停止ではなく起始の側（骨盤）を動かすことが分かる",
      "中殿筋が弱いと、反対側の骨盤が下がるわけを説明できる",
    ],
    points: [
      "中殿筋・小殿筋・大腿筋膜張筋: 上殿神経（L4〜S1）。3Dでは、上をおおう大殿筋をはずしている",
      "トレンデレンブルグ徴候: 片脚で立つと、上げた脚の側の骨盤が下がる。弱いのは立っている脚の側の中殿筋",
      "トレンデレンブルグ歩行: 骨盤が下がらないよう、体を立っている側へ傾けて歩くこともある（デュシェンヌ歩行）",
      "中殿筋は大転子に付く。殿部の筋肉注射を上外側で行うのは、坐骨神経を避けるため",
    ],
    view: [-0.2, 0.12, -1], plant: "ankle", color: "#a8566a", limb: "lower", icon: LEG_ICON,
  },
  {
    id: "bow", ja: "おじぎをする・後ろへ反る（立って）", en: "standing trunk flexion and extension", joint: "脊柱（腰椎）の屈曲・伸展",
    lead: "前へ曲げているのに、働くのは背中の筋。寝て起き上がるときと反対になる。",
    setup: "立って骨盤を動かさずに、背中を丸めながら前へ倒し（1.8 秒）、起こす（1.6 秒）。次に後ろへ反らし、戻す。腕は体の横に下げる。",
    main: ["iliocostalis-lumborum", "longissimus-thoracis", "multifidus", "rectus-abdominis", "external-oblique"],
    antagonists: ["internal-oblique"],
    spans: {
      bow: { ja: "前へ倒す", note: "背中の腸肋筋・最長筋・多裂筋が伸ばされながら、上半身が倒れる速さをおさえる（遠心性収縮）。", look: "お腹の腹直筋は灰色のまま。背中の筋が青くなる。", why: "体を前へ倒す力は、上半身の重さが出してくれる。お腹の筋で曲げる必要はなく、背中の筋がゆるめ具合を決める。" },
      "bow-hold": { ja: "倒して止める", note: "背中の筋が長さを変えずに、頭・腕・胸の重さを支える。いちばん強く働く所。" },
      up: { ja: "起こす", note: "背中の筋が縮んで、上半身を引き起こす（求心性収縮）。", look: "同じ背中の筋が、青から赤に変わる。" },
      switch: { ja: "まっすぐ立つ", note: "重さが背骨の真上に来るので、背中もお腹もほとんど休む。" },
      arch: { ja: "後ろへ反る", note: "こんどは腹直筋が伸ばされながら、後ろへ倒れるのをおさえる（遠心性収縮）。反りが深くなると外腹斜筋も加わる。背中の筋は休む。", look: "色の付く所が、背中からお腹へ入れかわる。", why: "重さが背骨の後ろへ回ると、重力が体を反らせる。反対側のお腹の筋がブレーキになる。" },
      "arch-hold": { ja: "反って止める", note: "お腹の筋が長さを変えずに支える。" },
      "arch-back": { ja: "まっすぐに戻す", note: "お腹の筋が縮んで、体を前へ引き戻す。" },
      rest: { ja: "まっすぐ立つ", note: "背中もお腹もほとんど休む。" },
    },
    goals: [
      "立って前へ曲げるときに、背中の筋が働くわけを説明できる",
      "「体を曲げる」動きでも、姿勢（重力の向き）で働く筋が変わることが分かる",
      "上体起こし（あおむけ）と、おじぎ（立位）で働く筋を比べられる",
    ],
    points: [
      "働く筋は、動く向きではなく「重力がどちらへ倒そうとするか」で決まる",
      "脊柱起立筋（腸肋筋・最長筋・棘筋）: 脊髄神経の後枝",
      "いちばん深くまでおじぎをすると、背中の筋の働きはかえって減り、靱帯が体を支えるようになる（ここでは途中まで）",
      "前かがみで働く間、背中の筋は支え続ける。低い所の物は、膝を曲げて体に近づけて持つと腰が楽",
    ],
    view: SIDE, color: "#a07a3a", limb: "trunk", icon: TRUNK_ICON,
  },
  {
    id: "plank", ja: "うつぶせで体をまっすぐに保つ（プランク）", en: "front plank", joint: "脊柱（腰椎）を反らせない",
    lead: "動かさないための筋の働き。腰が落ちるのを、お腹の筋が止める。",
    setup: "うつぶせで両肘とつま先をつき、体をまっすぐに保つ（2.0 秒）。腰をゆっくり落とし（1.8 秒）、またまっすぐに引き上げる（1.6 秒）。両肘に体重の約 6 割（400 N）がかかる。",
    main: ["rectus-abdominis", "external-oblique", "internal-oblique"],
    antagonists: ["longissimus-thoracis", "iliocostalis-lumborum", "multifidus"],
    spans: {
      hold: { ja: "まっすぐに保つ", note: "腹直筋が長さを変えずに、腰が落ちないように支える（等尺性収縮）。背中の筋は休む。", look: "動いていないのに、腹直筋の色がいちばん濃い。", why: "体は肘とつま先に渡した橋。真ん中の腰は、重さで床へ落ちようとする（反ろうとする）。橋の下側にあるお腹の筋が、それを引き止める。" },
      sag: { ja: "腰がゆっくり落ちる", note: "腹直筋・外腹斜筋が伸ばされながら、腰が落ちる速さをおさえる（遠心性収縮）。", look: "お腹の筋が青に変わって、長くなる。" },
      low: { ja: "落ちた所で止める", note: "お腹の筋は、伸ばされた長さのまま支える。腰椎は反っている。" },
      lift: { ja: "まっすぐに引き上げる", note: "お腹の筋が縮んで、胸郭と骨盤を引き寄せ、腰を持ち上げる（求心性収縮）。", look: "お腹の筋が赤くなって短くなる。" },
    },
    goals: [
      "うつぶせで体を支えるとき、お腹の筋が働くわけを説明できる",
      "動かなくても筋が働く例（等尺性収縮）を挙げられる",
      "腰が反るのを防ぐ筋を言える",
    ],
    points: [
      "腹直筋・外腹斜筋・内腹斜筋・腹横筋: 下位の肋間神経と肋下神経など（内腹斜筋・腹横筋には腸骨下腹神経・腸骨鼡径神経も）",
      "腹直筋: 恥骨から剣状突起・第5〜7肋軟骨へ。骨盤と胸郭を近づける",
      "腹横筋はお腹をコルセットのように締めて腰を支える。計算の模型に無いので、ここでは色を出していない",
      "この計算は胴の筋だけ。実際には、前鋸筋・大腿四頭筋・腸腰筋なども体をまっすぐに保つ",
    ],
    view: [-1, 0.2, 0.35], plant: "elbow", color: "#5f7fa0", limb: "trunk", icon: TRUNK_ICON,
  },
  {
    id: "side-plank", ja: "横向きで体をまっすぐに保つ（サイドプランク）", en: "side plank", joint: "脊柱（腰椎）を横に曲げない",
    lead: "右を下にして体を支えると、下になった右のわき腹の筋が働く。",
    setup: "右を下にして横になり、右肘と右足をついて、体をまっすぐに保つ（2.0 秒）。腰をゆっくり落とし（1.8 秒）、またまっすぐに引き上げる（1.6 秒）。右肘に約 370 N がかかる。",
    main: ["external-oblique", "iliocostalis-lumborum", "internal-oblique"],
    antagonists: ["external-oblique@l", "iliocostalis-lumborum@l", "quadratus-lumborum"],
    spans: {
      hold: { ja: "まっすぐに保つ", note: "下になった右の外腹斜筋・腸肋筋が、長さを変えずに腰を支える（等尺性収縮）。", look: "色が付くのは床に近い右のわき腹。上の左側はほとんど休む。", why: "腰は重さで床へ落ちようとする。落ちると右のわき腹が伸びるので、右の筋がそれを引き止める。" },
      sag: { ja: "腰がゆっくり落ちる", note: "右の筋が伸ばされながら、腰が落ちる速さをおさえる（遠心性収縮）。", look: "右のわき腹が長くなり、青に変わる。" },
      low: { ja: "落ちた所で止める", note: "右の筋が伸ばされた長さのまま支える。" },
      lift: { ja: "まっすぐに引き上げる", note: "右の筋が縮んで、右の肋骨と骨盤を引き寄せ、腰を持ち上げる（求心性収縮）。", look: "右のわき腹が赤くなって短くなる。" },
    },
    goals: [
      "横向きで体を支えるとき、下の側のわき腹の筋が働くわけを説明できる",
      "体の側屈に働く筋（外・内腹斜筋、腸肋筋、腰方形筋）を言える",
      "うつぶせのプランクと、働く筋の違いを比べられる",
    ],
    points: [
      "外腹斜筋・内腹斜筋・腸肋筋・腰方形筋は、縮むと同じ側へ体を倒す",
      "腰方形筋（腸骨稜から第12肋骨・腰椎の肋骨突起へ）も、骨盤と肋骨を結んで支える。この計算では小さく出る",
      "この計算は胴の筋だけ。実際には、右の中殿筋（骨盤が落ちるのを防ぐ）と肩のまわりの筋も働く",
      "うつぶせでは前のお腹、横向きでは下のわき腹、あおむけで腰を浮かせると背中とお尻: いつも床に近い側の筋が支える",
    ],
    view: [0.25, 0.15, 1], plant: "elbow", color: "#6f8f4f", limb: "trunk", icon: TRUNK_ICON,
  },
  {
    id: "jaw-forward", ja: "あごを前へ突き出す（外側翼突筋）", en: "protrusion of the jaw", joint: "顎関節の滑走（前方運動）",
    lead: "左右の外側翼突筋が一緒に引くと、下顎頭が前へ滑り、あごがまっすぐ前へ出る。",
    setup: "上下の歯を少し離し、あごの先を前から軽く押さえる手（10 N）に逆らって、下あごを 6 mm 前へ突き出し、止め、ゆっくり戻す。",
    main: ["lateral-pterygoid"],
    antagonists: ["temporalis", "anterior-belly-of-digastric", "geniohyoid"],
    spans: {
      forward: { ja: "前へ突き出す", note: "左右の外側翼突筋が縮んで、下顎頭を前へ引き出す。", look: "下顎枝を透かした奥で、ほぼ水平に走る外側翼突筋が短くなる。", why: "外側翼突筋は、前の蝶形骨から後ろの下顎頸へ向かって走る。縮むと、下顎頭が前へ引かれる。" },
      hold: { ja: "突き出して止める", note: "外側翼突筋が長さを変えずに、押し戻す手に耐える。", look: "下顎頭が、関節窩から関節結節の下へ出ている。" },
      back: { ja: "ゆっくり戻す", note: "外側翼突筋が伸ばされながら、あごが押し戻される速さをおさえる（遠心性収縮）。" },
      rest: { ja: "もとの位置", note: "下顎頭が関節窩に戻り、筋はほとんど休む。" },
    },
    goals: [
      "あごを前へ出す筋（外側翼突筋）と、その走る向きを言える",
      "両側が働けば前へ、片側だけなら反対側へ動くわけが分かる",
      "顎関節では、下顎頭が回るだけでなく滑ることが分かる",
    ],
    points: [
      "外側翼突筋: 下顎神経（三叉神経の第3枝）。4つの咀嚼筋で、口を開けるときに働くのはこの筋だけ",
      "片側の外側翼突筋だけが縮むと、あごは反対側へ動く（「あごを横へ動かす」と比べる）",
      "咬筋の浅い部分と内側翼突筋も前へ出すのを助ける（3Dでは、奥を見せるために咬筋をはずしている）",
      "あごの下の顎舌骨筋にも色が付くのは、咬筋があごを閉じようとする力とつり合わせて、口の開きを保つため（この計算での働き）",
      "突き出したあごを引き戻すのは、おもに側頭筋の後ろの部分（線維がほぼ水平に走る）",
      "下顎神経の麻痺では、口を開けるとあごが麻痺した側へずれる（反対側の外側翼突筋だけが押し出すため）",
      "関節円板も下顎頭と一緒に前へ滑る。外側翼突筋の上頭の一部は関節円板にも付く",
    ],
    view: [-1, 0.12, 0.35], color: "#a0604f", limb: "head", icon: HEAD_ICON,
  },
  {
    id: "gaze-near", ja: "近くの物を見つめる（寄り目・輻輳）", en: "convergence", joint: "両眼の内転（輻輳）",
    lead: "近づく物を見つめると、左右の内側直筋が同時に縮んで、両眼が内へ寄る。",
    setup: "頭を動かさずに遠くを見て、正面から約 12 cm まで近づく物を見つめ続ける（1.6 秒）。止まり、離れていくのを見送る。",
    main: ["medial-rectus"],
    antagonists: ["lateral-rectus"],
    spans: {
      in: { ja: "近づく物を追う", note: "左右の内側直筋が同時に縮んで、両眼を内へ向ける。外側直筋はゆるむ。", look: "上から見ると、左右の眼の内側の筋が両方とも赤くなる。", why: "近い物を両眼の真ん中（中心窩）で見るには、左右の視線を物の所で交わらせる必要がある。" },
      near: { ja: "近くを見つめる", note: "内側直筋が長さを変えずに、寄せた眼を保つ。外側直筋は休む。", look: "左右の視線が、物の所で交わっている。" },
      out: { ja: "離れる物を追う", note: "内側直筋がゆるみながら、両眼が開いていく（開散）。外側直筋の働きが戻る。" },
      far: { ja: "遠くを見る", note: "左右の視線がほぼ平行になる。内側直筋と外側直筋がつり合って引き合う。" },
    },
    goals: [
      "近くを見るとき、左右の内側直筋が同時に働くことが分かる",
      "左右を見る動き（片方の外側直筋＋もう片方の内側直筋）との違いを言える",
      "近くを見るときに一緒に起こる3つの変化を言える",
    ],
    points: [
      "近見反応: 輻輳（内側直筋）・縮瞳（瞳孔括約筋）・調節（毛様体筋が縮んで水晶体が厚くなる）の3つが一緒に起こる。どれも動眼神経（III）",
      "左右を見るときは、右眼の外側直筋（外転神経 VI）と左眼の内側直筋（動眼神経 III）のように、違う神経の筋が組になる",
      "内側縦束が傷つくと、横を見るときに眼が内へ動かないのに、近くを見るとき（輻輳）は内へ動くことが多い（核間性眼筋麻痺）",
      "働きの大きさ（%）は目安。どの筋が増え、どの筋が減るかを見る",
    ],
    view: [0, 1, 0.42], color: "#5a86b8", limb: "head", icon: EYE_ICON,
  },
];

export const jointMotionById = new Map(JOINT_MOTIONS.map((motion) => [motion.id, motion]));

const loaded = new Map<string, Promise<JointMotionData>>();

export function loadJointMotion(id: string): Promise<JointMotionData> {
  let data = loaded.get(id);
  if (!data) {
    data = fetch(`${import.meta.env.BASE_URL}motions/joints/${id}.json`).then((response) => {
      if (!response.ok) throw new Error(`motions/joints/${id}.json を読めませんでした（${response.status}）`);
      return response.json() as Promise<JointMotionData>;
    });
    data.catch(() => loaded.delete(id));
    loaded.set(id, data);
  }
  return data;
}

// ---------------------------------------------------------------- 確かめる

const pick = <T>(rng: Rng, list: readonly T[]): T => list[Math.floor(rng() * list.length) % list.length];

function shuffle<T>(rng: Rng, list: T[]): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const KIND_ORDER: Contraction[] = ["concentric", "eccentric", "isometric", "rest"];

/**
 * 止めた時点の様子を問う4択。name は筋の語 → 名前。
 * ① 今いちばん強く働いている筋（2番目と十分に差があるときだけ）② 主動作筋の1つの働き方（求心性・遠心性・等尺性・休み）
 */
export function jointQuestion(rng: Rng, info: JointMotionInfo, data: JointMotionData, name: (term: string) => string): MotionQuestion {
  const spans = data.spans.filter((span) => span.to - span.from > 0.06);
  for (let attempt = 0; attempt < 20; attempt++) {
    const span = pick(rng, spans);
    const u = span.from + (span.to - span.from) * (0.35 + 0.3 * rng());
    const now = musclesAt(data, u).sort((a, b) => b.act - a.act);
    const text = info.spans[span.key];
    if (rng() < 0.5) {
      const [top, second] = now;
      if (!top || top.act < 0.06 || (second && top.act < second.act * 1.35)) continue;
      const others = [...new Set([...info.main, ...info.antagonists, ...now.slice(1).map((m) => m.term)])].filter((t) => t !== top.term);
      if (others.length < 3) continue;
      const choices = shuffle(rng, [top.term, ...shuffle(rng, others).slice(0, 3)]);
      return {
        u, prompt: `止めた時点（${text?.ja ?? ""}）で、いちばん強く働いている筋は？`,
        choices: choices.map(name), answer: choices.indexOf(top.term),
        explain: `${name(top.term)}（活動 ${Math.round(top.act * 100)}%・${CONTRACTION[top.kind].short}）。${text?.note ?? ""}`,
      };
    }
    const candidates = info.main.filter((term) => now.some((m) => m.term === term));
    if (!candidates.length) continue;
    const term = pick(rng, candidates);
    const m = now.find((x) => x.term === term)!;
    // 働き方の変わり目のすぐ近くは問わない（少し前と少し後で同じ働き方のときだけ）
    const near = [u - 0.02, u + 0.02].map((v) => musclesAt(data, v).find((x) => x.term === term)!.kind);
    if (near.some((k) => k !== m.kind)) continue;
    return {
      u, prompt: `止めた時点（${text?.ja ?? ""}）で、${name(term)}はどのように働いている？`,
      choices: KIND_ORDER.map((k) => CONTRACTION[k].ja), answer: KIND_ORDER.indexOf(m.kind),
      explain: `${CONTRACTION[m.kind].ja}（活動 ${Math.round(m.act * 100)}%）。${text?.note ?? ""}`,
    };
  }
  // 止めた時点で問えないとき（どの区分も活動が小さい）は、主に動かす筋を問う
  const span = spans[0];
  const others = shuffle(rng, [...new Set(JOINT_MOTIONS.flatMap((m) => m.main).map(baseTerm))].filter((t) => !info.main.map(baseTerm).includes(t))).slice(0, 3);
  const choices = shuffle(rng, [info.main[0], ...others]);
  return { u: (span.from + span.to) / 2, prompt: `この動き（${info.ja}）を主に動かす筋は？`, choices: choices.map(name), answer: choices.indexOf(info.main[0]), explain: info.points[0] };
}
