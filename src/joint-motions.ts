/**
 * 動きの図鑑の「関節と筋の動き」（#/motions/<ID>。docs/動きの図鑑.md「関節と筋の動き」）。
 * ダンベルを持ち上げる・腕を横に上げる・しゃがんで立ち上がる など、ふだんの動きで「どの筋が・どれだけ・どう働くか」を、
 * MyoSuite の筋骨格モデル（MyoArm・MyoLeg、Apache-2.0）で計算した値（scripts/joint-motions/solve.py → public/motions/joints/<ID>.json）で見せる。
 * ここは3Dに依らない内容と計算だけ（画面は src/ui/joint-motions.ts、確かめは tests/joint-motions.test.ts）
 */
import type { Vec3 } from "./landmarks";
import type { CycleSpan } from "./motions";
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
  /** 筋の語ごとの活動（0〜1）と、筋の長さの変わる速さ（m/s。負＝縮む）。added はモデルに無いので足した筋（肩甲骨を回す筋） */
  muscles: { term: string; act: number[]; speed: number[]; added?: boolean }[];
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

export function contractionOf(act: number, speed: number): Contraction {
  if (act < ACTIVE) return "rest";
  if (speed < -STILL) return "concentric";
  if (speed > STILL) return "eccentric";
  return "isometric";
}

/** 1周の中の位置 u（0〜1）の点の番号と、次の点との間の割合 */
export function frameAt(data: JointMotionData, u: number): { k: number; next: number; t: number } {
  const x = ((((u % 1) + 1) % 1) * data.frames);
  const k = Math.floor(x) % data.frames;
  return { k, next: (k + 1) % data.frames, t: x - Math.floor(x) };
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** u の時点のアプリの関節の角度 */
export function poseAt(data: JointMotionData, u: number): Record<string, number> {
  const { k, next, t } = frameAt(data, u);
  const out: Record<string, number> = {};
  for (const [joint, values] of Object.entries(data.pose)) out[joint] = lerp(values[k], values[next], t);
  return out;
}

/** u の時点の体の前傾（°。両脚で立つ動きだけ。ほかは 0） */
export function leanAt(data: JointMotionData, u: number): number {
  if (!data.lean) return 0;
  const { k, next, t } = frameAt(data, u);
  return lerp(data.lean[k], data.lean[next], t);
}

/** u の時点の筋ごとの活動・速さ・働き方 */
export function musclesAt(data: JointMotionData, u: number): { term: string; act: number; speed: number; kind: Contraction; added?: boolean }[] {
  const { k, next, t } = frameAt(data, u);
  return data.muscles.map((m) => {
    const act = lerp(m.act[k], m.act[next], t);
    const speed = lerp(m.speed[k], m.speed[next], t);
    return { term: m.term, act, speed, kind: contractionOf(act, speed), added: m.added };
  });
}

/** 区分の中で、その筋のいちばん多い働き方と、平均の活動 */
export function spanSummary(data: JointMotionData, span: CycleSpan, term: string): { kind: Contraction; act: number } {
  const m = data.muscles.find((x) => x.term === term);
  if (!m) return { kind: "rest", act: 0 };
  const count: Record<Contraction, number> = { concentric: 0, eccentric: 0, isometric: 0, rest: 0 };
  let sum = 0;
  let n = 0;
  for (let k = 0; k < data.frames; k++) {
    const u = (k + 0.5) / data.frames;
    if (u < span.from || u >= span.to) continue;
    count[contractionOf(m.act[k], m.speed[k])]++;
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

const SIDE: Vec3 = [-1, 0.12, 0.3];
const FRONT: Vec3 = [-0.25, 0.15, 1];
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
      lift: { ja: "持ち上げる", note: "上腕筋・上腕二頭筋・腕橈骨筋が縮みながら前腕を引き上げる（求心性収縮）。", look: "肘の前を通る帯が赤く太くなり、短くなっていく。後ろの上腕三頭筋は灰色。", why: "筋は停止（前腕の骨）を起始へ引き寄せる。肘の前を通る筋なので、縮むと肘が曲がる。" },
      hold: { ja: "止めて支える", note: "肘を曲げたまま重さを支える。長さを変えずに力を出す（等尺性収縮）。", look: "前の帯が黄色。活動はこの間がいちばん大きい。", why: "筋が短くなりきった所では、同じ力を出すのにより大きな活動が要る（長さ‐張力の関係）。" },
      lower: { ja: "ゆっくり下ろす", note: "同じ屈筋が、伸ばされながら力を出してブレーキをかける（遠心性収縮）。上腕三頭筋はほとんど働かない。", look: "前の帯が青に変わる。後ろの上腕三頭筋は灰色のまま。", why: "下ろす向きには重力が働くので、伸筋は要らない。屈筋がゆるめ具合で速さを決める。伸ばされながらの方が、同じ重さを少ない活動で支えられる。" },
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
      lift: { ja: "押し上げる", note: "上腕三頭筋（長頭・外側頭・内側頭）が縮みながら肘を伸ばし、おもりを上げる。", look: "上腕の後ろの3本の帯が赤くなる。", why: "上腕三頭筋は肘の後ろを通って尺骨の肘頭に付くので、縮むと肘が伸びる。" },
      hold: { ja: "伸ばして支える", note: "肘が伸びると、おもりの重さは骨を通って肩へかかり、筋の力は少しでよい。", look: "帯は黄色で細め。" },
      lower: { ja: "曲げて下ろす", note: "上腕三頭筋が伸ばされながら働き、おもりが頭へ落ちないようブレーキをかける（遠心性収縮）。肘を曲げる筋は働かない。", look: "後ろの帯が青になり、前の上腕筋・上腕二頭筋は灰色のまま。", why: "あおむけでは重力が肘を曲げる向きに働く。働く筋は、動く向きではなく、重力にさからう向きで決まる。" },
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
    main: ["acromial-part-of-deltoid", "serratus-anterior", "ascending-part-of-trapezius", "descending-part-of-trapezius"],
    antagonists: ["latissimus-dorsi", "teres-major", "sternocostal-part-of-pectoralis-major"],
    spans: {
      raise: { ja: "上げる", note: "三角筋（肩峰部）が上腕骨を持ち上げ、前鋸筋と僧帽筋が肩甲骨を上へ回す（肩甲上腕リズム）。", look: "肩の外の三角筋の帯と、肩甲骨に付く前鋸筋・僧帽筋の帯が赤くなる。肩甲骨も回っていく。", why: "腕を上げる角度の約 2/3 は肩関節、約 1/3 は肩甲骨の上方回旋。肩甲骨が回らないと、腕は約 120° までしか上がらない。棘上筋は外転の初めを助けるとされるが、このモデルの計算では小さい。" },
      hold: { ja: "上げたまま支える", note: "腕を上げたまま重さを支える（等尺性収縮）。三角筋の活動がいちばん大きい。", look: "帯が黄色になる。", why: "三角筋が短くなりきった所なので、同じ力を出すのに大きな活動が要る。" },
      lower: { ja: "ゆっくり下ろす", note: "同じ三角筋・前鋸筋・僧帽筋が、伸ばされながらブレーキをかける（遠心性収縮）。", look: "帯が青に変わる。広背筋・大胸筋は下ろすのに使われない。", why: "下ろす向きには重力が働くので、内転筋は要らない。" },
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
      raise: { ja: "上げる", note: "三角筋（鎖骨部・肩峰部）が上腕骨を前へ上げ、前鋸筋・僧帽筋が肩甲骨を上へ回す。", look: "肩の前の三角筋の帯と、肩甲骨の内側から胸へ回る前鋸筋の帯が赤くなる。", why: "腕を前に上げる主な筋は三角筋の鎖骨部（前部）。大胸筋の鎖骨部・烏口腕筋・上腕二頭筋も助ける（このモデルではわずか）。" },
      hold: { ja: "上げたまま支える", note: "腕を上げたまま重さを支える（等尺性収縮）。肩甲骨を回す前鋸筋・僧帽筋の活動が大きい。", look: "帯が黄色になる。", why: "腕を頭の方へ上げるほど、肩甲骨を回して関節窩を上へ向ける必要が増える。" },
      lower: { ja: "ゆっくり下ろす", note: "同じ筋が伸ばされながらブレーキをかける（遠心性収縮）。", look: "帯が青に変わる。" },
      rest: { ja: "下ろしきる", note: "腕が体の横に下りて、肩の筋は休む。" },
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
      pull: { ja: "引き下ろす", note: "広背筋・大円筋・上腕三頭筋の長頭が縮みながら腕を下へ引き、大菱形筋・小胸筋が肩甲骨を下へ回す。", look: "背中から上腕へ向かう広背筋・大円筋の帯と、肩甲骨の内側の大菱形筋の帯が赤くなる。", why: "広背筋は胸腰筋膜・腸骨稜から上腕骨の小結節稜に付くので、腕を後ろ下へ引く（伸展・内転・内旋）。" },
      hold: { ja: "下で止める", note: "ロープの力にさからって、腕を体の横で止める（等尺性収縮）。", look: "帯が黄色になる。" },
      return: { ja: "ゆっくり戻す", note: "同じ筋が伸ばされながら、ロープに引かれる腕にブレーキをかける（遠心性収縮）。三角筋の前部は働かない。", look: "帯が青になる。", why: "腕を上へ戻す力はロープが出すので、上げる筋は要らない。" },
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
    setup: "肘を 90° に曲げて脇につけ、ゴムバンド（約 2 N·m）を外へ引き（外旋）、戻す。次に反対からかけたバンドを内へ引き（内旋）、戻す。",
    main: ["infraspinatus", "teres-minor", "subscapularis", "sternocostal-part-of-pectoralis-major", "latissimus-dorsi"],
    antagonists: [],
    spans: {
      er: { ja: "外へ引く（外旋）", note: "棘下筋・小円筋が縮みながら上腕骨を外へ回す。", look: "肩甲骨の後ろから上腕骨の大結節へ向かう棘下筋の帯が赤くなる。手は外へ開く。", why: "棘下筋・小円筋は上腕骨頭の後ろを回って大結節に付くので、縮むと上腕骨を外へ回す。" },
      "er-back": { ja: "外から戻す", note: "棘下筋が伸ばされながら、バンドに引かれる腕にブレーキをかける（遠心性収縮）。", look: "棘下筋の帯が青になる。" },
      switch: { ja: "バンドをかけかえる", note: "前に向けて止めたまま、バンドを反対へかけかえる。" },
      ir: { ja: "内へ引く（内旋）", note: "肩甲下筋・大胸筋・広背筋が縮みながら上腕骨を内へ回す。", look: "肩甲骨の前（肋骨の側）から小結節へ向かう肩甲下筋と、胸の大胸筋の帯が赤くなる。手はおなかへ近づく。", why: "肩甲下筋は上腕骨頭の前を回って小結節に付く。大胸筋・広背筋・大円筋は小結節稜・大結節稜に付くので、どれも内へ回す。" },
      "ir-back": { ja: "内から戻す", note: "肩甲下筋・大胸筋が伸ばされながらブレーキをかける（遠心性収縮）。", look: "前の帯が青になる。" },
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
    main: ["long-head-of-biceps-brachii", "short-head-of-biceps-brachii", "supinator", "pronator-teres", "pronator-quadratus"],
    antagonists: [],
    spans: {
      supinate: { ja: "上へ返す（回外）", note: "上腕二頭筋が縮みながら橈骨を外へ回す。回外筋も助ける。", look: "上腕の前から橈骨粗面へ向かう上腕二頭筋の帯が赤くなる。橈骨が尺骨のまわりを回る。", why: "上腕二頭筋は橈骨粗面に付き、回内した前腕では橈骨に巻きついているので、縮むと巻きを戻すように回外する。肘を曲げて力を入れるときは上腕二頭筋が主で、軽い回外は回外筋。" },
      switch: { ja: "持ちかえる", note: "手のひらを上に向けたまま止める。" },
      pronate: { ja: "下へ返す（回内）", note: "方形回内筋と円回内筋が縮みながら橈骨を内へ回す。", look: "前腕の前の下（手首の近く）を横に走る方形回内筋の帯と、肘から斜めに走る円回内筋の帯が赤くなる。", why: "方形回内筋は尺骨と橈骨の下の端を結び、円回内筋は上腕骨の内側上顆から橈骨の中ほどへ斜めに走るので、縮むと橈骨を尺骨の前へ回す。" },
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
      lift: { ja: "そらす", note: "長・短橈側手根伸筋と尺側手根伸筋が縮みながら手をそらす（求心性収縮）。", look: "前腕の後ろ（手の甲の側）の帯が赤くなる。", why: "手根伸筋は上腕骨の外側上顆から起こり、手首の後ろを通って中手骨に付く。" },
      hold: { ja: "そらして止める", note: "手をそらしたまま重さを支える（等尺性収縮）。", look: "帯が黄色になる。" },
      lower: { ja: "ゆっくり下ろす", note: "同じ伸筋が伸ばされながらブレーキをかける（遠心性収縮）。手首を曲げる屈筋は働かない。", look: "後ろの帯が青になり、前の屈筋は灰色のまま。", why: "下ろす向きには重さが働くので、屈筋は要らない。" },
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
      close: { ja: "握る", note: "深指屈筋・浅指屈筋・長母指屈筋が縮みながら指を曲げる。同時に手首の伸筋（短橈側手根伸筋・尺側手根伸筋）が働く。", look: "前腕の前の屈筋の帯が赤くなり、後ろの手根伸筋の帯は黄色（長さを変えずに）になる。", why: "指の屈筋は手首の前も通るので、そのままでは手首まで曲がってしまう。伸筋が手首を止めておくと、屈筋は指だけを曲げられる（共同筋）。" },
      squeeze: { ja: "握りしめる", note: "指を曲げたまま、ボールを押し返す力にさからう（等尺性収縮）。骨間筋・虫様筋も指の付け根を曲げる。", look: "前と後ろの帯がどちらも黄色。", why: "手首を軽くそらしておくと、指の屈筋は長さに余裕があって強い力を出せる。手首を曲げると握力が落ちる。" },
      open: { ja: "開く", note: "指を開く。ボールの力が無いので、指伸筋はわずかに働くだけで、屈筋は休む。", look: "前の帯が灰色にもどる。" },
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
      raise: { ja: "上げる", note: "大腰筋・腸骨筋（腸腰筋）・大腿直筋・縫工筋が縮みながら大腿骨を前へ上げる。", look: "腰椎から大腿骨の小転子へ向かう大腰筋の帯と、骨盤の前から膝へ向かう大腿直筋・縫工筋の帯が赤くなる。", why: "腸腰筋は股関節の前を通って小転子に付くので、縮むと股関節が曲がる。いちばん強い股関節の屈筋。" },
      hold: { ja: "上げたまま止める", note: "腿を上げたまま、脚の重さを支える（等尺性収縮）。", look: "帯が黄色になる。腿が水平に近いほど脚の重さのてこが長く、活動が大きい。" },
      lower: { ja: "ゆっくり下ろす", note: "同じ屈筋が伸ばされながらブレーキをかける（遠心性収縮）。大殿筋は下ろすのに使われない。", look: "帯が青になる。" },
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
      raise: { ja: "上げる", note: "中殿筋・小殿筋・大腿筋膜張筋が縮みながら脚を横へ上げる。", look: "腸骨の外から大転子へ向かう中殿筋・小殿筋の帯が赤くなる。", why: "中殿筋・小殿筋は股関節の外（上）を通って大転子に付くので、縮むと脚が横へ開く。" },
      hold: { ja: "上げたまま止める", note: "脚を上げたまま、脚の重さを支える（等尺性収縮）。", look: "帯が黄色になる。" },
      lower: { ja: "ゆっくり下ろす", note: "同じ外転筋が伸ばされながらブレーキをかける（遠心性収縮）。内転筋は働かない。", look: "帯が青になり、内側の内転筋は灰色のまま。" },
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
      down: { ja: "しゃがむ", note: "大腿四頭筋（広筋）と大殿筋・ハムストリングが、伸ばされながら体重を支えて沈む（遠心性収縮）。", look: "太ももの前の広筋の帯と、おしりの大殿筋の帯が青になる。曲げているのに、働くのは伸ばす筋。", why: "体重は膝と股関節を曲げる向きに働く。そのまま崩れないように、伸筋がゆるめ具合で沈む速さを決める。" },
      bottom: { ja: "しゃがんで止める", note: "いちばん深い所で止まる（等尺性収縮）。膝を伸ばす力がいちばん要る。", look: "帯が黄色で太い。", why: "膝が前へ出るほど、体重の線と膝の距離（てこ）が長くなり、大腿四頭筋の力が要る。" },
      up: { ja: "立ち上がる", note: "大腿四頭筋・大殿筋・ハムストリング・ヒラメ筋が縮みながら体を押し上げる（求心性収縮）。", look: "同じ帯が赤に変わる。", why: "膝・股関節・足首を同時に伸ばして、床を押す（閉じた運動連鎖）。大腿直筋は膝を伸ばすが股関節を曲げてしまうので、ここでは働きが小さく、主に広筋が膝を伸ばす。" },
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
      lift: { ja: "伸ばす", note: "大腿四頭筋が縮みながら、膝蓋骨と膝蓋靱帯を通して脛骨を前へ引き上げる（求心性収縮）。", look: "太ももの前の帯が赤くなる。膝蓋骨も上へ動く。", why: "大腿四頭筋は膝蓋骨を包んで膝蓋靱帯から脛骨粗面に付く。膝蓋骨は滑車のように、筋の引く線を膝の前へ離して、てこを長くする。" },
      hold: { ja: "伸ばして止める", note: "膝を伸ばしたまま重さを支える（等尺性収縮）。下腿が水平なので、てこがいちばん長い。", look: "帯が黄色で太い。大腿直筋の帯はほとんど出ない。", why: "腰かけて股関節が曲がっていると、大腿直筋は起始と停止が近づいて短くなり、強い力を出せない（自動不全）。膝を伸ばすのは主に3つの広筋。" },
      lower: { ja: "ゆっくり下ろす", note: "同じ大腿四頭筋が伸ばされながらブレーキをかける（遠心性収縮）。ハムストリングは働かない。", look: "帯が青になり、後ろのハムストリングは灰色のまま。" },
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
      lift: { ja: "曲げる", note: "半膜様筋・半腱様筋・大腿二頭筋（ハムストリング）が縮みながら下腿を引き上げる（求心性収縮）。", look: "太ももの後ろの帯が赤くなる。下腿が立つ（90°）に近づくと、活動は小さくなる。", why: "ハムストリングは膝の後ろを通って脛骨・腓骨に付く。下腿が立つほど、重さのてこが短くなる。" },
      hold: { ja: "曲げきって止める", note: "90° を過ぎると、重さはかかとをおしりへ倒す向きに働くので、ハムストリングは休む。", look: "帯が灰色にもどる。", why: "働く筋は重さにさからう向きで決まる。90° を過ぎると、さからう向きが逆になる（伸ばされた大腿四頭筋の弾性が支える）。" },
      lower: { ja: "ゆっくり戻す", note: "90° より伸ばすと、ふたたびハムストリングが伸ばされながらブレーキをかける（遠心性収縮）。", look: "帯が青になる。" },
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
      rise: { ja: "かかとを上げる", note: "ヒラメ筋と腓腹筋（下腿三頭筋）が縮みながら、アキレス腱を通して踵骨を引き上げる（求心性収縮）。", look: "ふくらはぎから踵骨へ向かう帯が赤くなる。", why: "母趾球を支点に、踵骨を後ろから引き上げると、体全体が持ち上がる（第2のてこ）。" },
      hold: { ja: "つま先立ちで止める", note: "体重を支えたまま止める（等尺性収縮）。後脛骨筋・長母趾屈筋も足のアーチを支える。", look: "帯が黄色になる。" },
      lower: { ja: "ゆっくり下ろす", note: "同じ下腿三頭筋が伸ばされながらブレーキをかける（遠心性収縮）。前脛骨筋は働かない。", look: "帯が青になる。" },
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
      lift: { ja: "上げる", note: "前脛骨筋・長趾伸筋・長母趾伸筋が縮みながら足の甲を引き上げる（求心性収縮）。", look: "すねの前から足の甲へ向かう帯が赤くなる。足が水平に近づくほど活動が大きくなる。", why: "前脛骨筋は足首の前を通って内側楔状骨と第1中足骨に付くので、縮むとつま先が上がり、足の裏が内へ向く（内反）。" },
      hold: { ja: "上げて止める", note: "つま先を上げたまま重さを支える（等尺性収縮）。", look: "帯が黄色で太い。" },
      lower: { ja: "ゆっくり下ろす", note: "同じ前脛骨筋が伸ばされながらブレーキをかける（遠心性収縮）。下腿三頭筋は働かない。", look: "帯が青になり、ふくらはぎの帯は灰色のまま。", why: "歩くときも、かかとがついたあと足の裏をゆっくり床へ下ろすのは前脛骨筋の遠心性収縮。" },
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
