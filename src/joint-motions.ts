/**
 * 動きの図鑑の「関節と筋の動き」（#/motions/<ID>。docs/動きの図鑑.md「関節と筋の動き」）。
 * ダンベルを持ち上げる・腕を横に上げる・しゃがんで立ち上がる など、ふだんの動きで「どの筋が・どれだけ・どう働くか」を、
 * 筋骨格モデル（上肢は Seth 2019・Holzbaur 2005・Lee 2015 の模型、下肢は MyoSuite の MyoLeg）で計算した値（scripts/joint-motions/solve.py → public/motions/joints/<ID>.json）で見せる。
 * ここは3Dに依らない内容と計算だけ（画面は src/ui/joint-motions.ts、確かめは tests/joint-motions.test.ts）
 */
import type { Vec3 } from "./landmarks";
import { catmullRom, type CycleSpan } from "./motions";
import type { MotionQuestion, Rng } from "./motion-quiz";

/** 計算したデータ（1周を frames 点。angles はアプリの関節 content/joints.json の角度°） */
export interface JointMotionData {
  id: string;
  source: string;
  limb: "upper" | "lower";
  /** 1周の長さ（秒） */
  period: number;
  frames: number;
  spans: CycleSpan[];
  pose: Record<string, number[]>;
  /** 動く関節 */
  moving: string[];
  lean: number[] | null;
  /** 筋の語ごとの活動（0〜1）と、筋の長さの変わる速さ（m/s。負＝縮む） */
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

/** 左の手足も動かす動き（歩行・片脚立ち。アプリの左の関節 <ID>-l を使う） */
export const movesLeft = (data: JointMotionData): boolean => Object.keys(data.pose).some((joint) => joint.endsWith("-l"));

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
  limb: "upper" | "lower";
  icon: string;
}

const SIDE: Vec3 = [-1, 0.18, 0.45];
const FRONT: Vec3 = [-0.35, 0.18, 1];
const ARM_ICON = `<path d="M7 3v8a3 3 0 0 0 3 3h7"/><path d="M17 11v6"/><circle cx="7" cy="3" r="0.6"/>`;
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
    setup: "あおむけに寝て上腕を天井へ立て（もう一方の手で支える）、2 kg のおもりを持った肘を伸ばし（1.6 秒）、ゆっくり曲げて下ろす（2.0 秒）。3Dは立てた向きで見せる。",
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
    setup: "両脚で立ち、腰を後ろへ引きながら膝を 65° までしゃがみ（ハーフスクワット。2.0 秒）、止まり、立ち上がる（1.6 秒）。体重 70 kg の半分が右脚にかかる。足の裏は床に平らなまま、重心が足の真上に来るよう上体が前へ傾く（いちばん深い所で約 30°）。3Dでは左脚を隠している。",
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
    setup: "うつぶせに寝て、足首に 2 kg のおもりを付け、かかとをおしりへ近づけ（120° まで。1.8 秒）、ゆっくり戻す（2.0 秒）。3Dは立てた向きで見せる。",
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
    setup: "両脚で立ち、かかとを上げてつま先立ちになり（1.4 秒）、止め、ゆっくり下ろす（1.8 秒）。体重の半分が右足の母趾球にかかる。3Dでは左脚を隠している。",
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
    setup: "あおむけに寝て、片手 8 kg のバーベルを、腕を天井へ伸ばした所から胸の横まで下ろし（2.0 秒）、止め、押し上げる（1.6 秒）。いちばん下で肘は体から約 75° 開く。前腕の向きと手首はバーで決まるとした。3Dは立てた向きで見せる（天井＝前）。",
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
    setup: "ふつうの速さ（平均 1.26 m/s、1歩行周期 約 1.1 秒）で歩く。右脚の踵が着いてから、次に右脚の踵が着くまでが1周期。関節の角度と関節にかかるトルクは Fukuchi ら（2018）の実測の平均で、そのトルクを出す筋の働きをモデルで求めた。筋は右脚だけ。左脚は同じ動きを半周期ずらし、腕の振りは目安。3Dはトレッドミルの上を歩くように見せる。",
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
  const others = shuffle(rng, [...new Set(JOINT_MOTIONS.flatMap((m) => m.main))].filter((t) => !info.main.includes(t))).slice(0, 3);
  const choices = shuffle(rng, [info.main[0], ...others]);
  return { u: (span.from + span.to) / 2, prompt: `この動き（${info.ja}）を主に動かす筋は？`, choices: choices.map(name), answer: choices.indexOf(info.main[0]), explain: info.points[0] };
}
