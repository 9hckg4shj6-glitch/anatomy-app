/**
 * 関節と筋の動き（src/joint-motions.ts）の3Dの場面: 両手・両足で動くか、体の姿勢（あおむけ・うつぶせ・横向き）、
 * 握った手、止めておく関節（いすに座った脚など）、器具（docs/動きの図鑑.md「器具と姿勢」）。
 * 計算の条件（setup の文）と同じ場面が、3Dだけを見ても分かるようにする。座標は体の座標（x は本人の左・y は上・z は前。寝た姿勢では寝かせたあと）
 */
import type { KineticProp } from "./kinetic-props";
import type { KineticPosture } from "./viewer";

/** 握った手の指（°）: ダンベル・バーを持つ動きで、計算の軽く曲げた指の代わりに見せる */
export const GRIP: Record<string, number> = {
  ...Object.fromEntries([2, 3, 4, 5].flatMap((k) => [[`mcp${k}`, 62], [`pip${k}`, 88], [`dip${k}`, 42]])),
  "thumb-flex": 18, "thumb-abd": 42, "thumb-mp": 25, "thumb-ip": 35,
};

export interface JointScene {
  /** 両手・両足で動く（左の手足も同じ角度で動かし、左の筋も見せる） */
  both?: boolean;
  posture?: KineticPosture;
  /** 物を握る（計算の軽く曲げた指の代わりに、握った指を見せる） */
  grip?: boolean;
  /** 止めておく関節の角度（°） */
  hold?: Record<string, number>;
  /** ほかの関節に合わせて動かす関節: { 関節: [元の関節, 倍率] }（体を横に倒してもダンベルを持った腕は真下に垂れる） */
  follow?: Record<string, [string, number]>;
  props?: KineticProp[];
  /** 出さない筋（働いていない浅い筋が、見せたい奥の筋を隠すとき） */
  omit?: string[];
  /** 動かさずに置いておく関節（座面についた手） */
  plant?: string;
  /** 骨のほかに見せる語（眼球・歯）と、その系統（先に読み込む） */
  extra?: string[];
  systems?: string[];
  /** 見せない骨・骨を全部透かすか（眼は眼窩の壁の奥にある） */
  hide?: string[];
  glass?: boolean;
  /** 奥の働く筋が見えるように透かすもの: 骨はいつも、筋は休んでいる間だけ */
  veil?: string[];
  /** 動く関節のほかに、骨を明るく見せる関節 */
  bright?: string[];
  /** 体全体が入る広さで映す（立ち上がる・持ち上げる） */
  whole?: boolean;
}

const SEATED = { "hip-flex": 90, "hip-flex-l": 90, knee: 90, "knee-l": 90 };
const bothSides = (angles: Record<string, number>) => Object.fromEntries(Object.entries(angles).flatMap(([id, v]) => [[id, v], [`${id}-l`, v]]));
/** うつぶせで足の甲を床につける */
const TOES_DOWN = { ankle: -52, "ankle-l": -52 };
/** 眼の動き: 眼球と滑車だけを足し、骨は透かす。上をおおう前頭骨と頭頂骨は外す */
const EYES: Pick<JointScene, "extra" | "systems" | "glass"> = { extra: ["eyeball", "trochlea-of-superior-oblique"], systems: ["sensory"], glass: true };
const TEETH: Pick<JointScene, "extra" | "systems"> = { extra: ["incisors", "canines", "premolars", "molars"], systems: ["digestive"] };
/** 外側翼突筋は、下顎枝と咬筋・側頭筋の奥にある */
const JAW_VEIL = ["mandible", "masseter", "temporalis"];
/** つま先をついて、足を立てる */
const PLANK_TOES = { toes: -62, "toes-l": -62, hallux: -62, "hallux-l": -62 };
/** 動かさない脚（骨を明るく見せるために関節に入れておく） */
const LEGS_STILL = { "hip-flex": 0, "hip-flex-l": 0 };
const THUMB = ["thumb-ip", "thumb-mp"];
/** 手首をまっすぐに止める（手首の関節を入れておかないと、前腕から指へ渡る腱が手首で曲がらない） */
const WRIST = { "wrist-flex": 0 };
const ARM_REST: KineticProp = { kind: "block", at: [-0.225, 1.012, 0.2], size: [0.17, 0.04, 0.22] };

export const JOINT_SCENES: Record<string, JointScene> = {
  "elbow-flex": { grip: true, props: [{ kind: "dumbbell", at: "hand" }] },
  "elbow-ext": { posture: "supine", grip: true, props: [{ kind: "dumbbell", at: "hand" }] },
  "shoulder-abd": { props: [{ kind: "cuff", at: "wrist" }] },
  "shoulder-ext": { both: true, grip: true, props: [{ kind: "cable", at: "hand", from: [-0.12, 2.35, 1.1], hold: true }, { kind: "cable", at: "hand-l", from: [0.12, 2.35, 1.1], hold: true }] },
  "shoulder-rot": {
    grip: true,
    props: [
      { kind: "band", at: "hand", from: [0.75, 1.08, 0.3], hold: true, during: ["er", "er-back"] },
      { kind: "band", at: "hand", from: [-1.15, 1.08, 0.3], hold: true, during: ["ir", "ir-back"] },
    ],
  },
  "forearm-rot": { grip: true, props: [{ kind: "handle", at: "hand" }] },
  "wrist-ext": { grip: true, props: [{ kind: "dumbbell", at: "hand", size: 0.028 }, ARM_REST] },
  "wrist-flex": { grip: true, props: [{ kind: "dumbbell", at: "hand", size: 0.03 }, ARM_REST] },
  "wrist-dev": {
    grip: true,
    props: [
      ARM_REST,
      { kind: "band", at: "hand", from: [-0.23, 0.25, 0.42], hold: true, during: ["radial", "radial-back"] },
      { kind: "band", at: "hand", from: [-0.23, 1.85, 0.42], hold: true, during: ["ulnar", "ulnar-back"] },
    ],
  },
  grip: { props: [{ kind: "ball", at: "hand" }] },
  "bench-press": { both: true, posture: "supine", grip: true, hold: { knee: 90, "knee-l": 90 }, props: [{ kind: "bench" }, { kind: "barbell", at: "hands" }] },
  row: {
    both: true, grip: true, hold: SEATED,
    props: [{ kind: "stool" }, { kind: "cable", at: "hand", from: [-0.12, 1.1, 1.75], hold: true }, { kind: "cable", at: "hand-l", from: [0.12, 1.1, 1.75], hold: true }],
  },
  shrug: { both: true, grip: true, props: [{ kind: "dumbbell", at: "hand", size: 0.05 }, { kind: "dumbbell", at: "hand-l", size: 0.05 }] },
  depress: { both: true, plant: "wrist-flex", hold: { ...SEATED, "wrist-flex": -78, "wrist-flex-l": -78 }, props: [{ kind: "stool", width: 0.78 }] },
  protract: { hold: { "wrist-flex": -72 }, props: [{ kind: "pad", at: "hand" }] },
  retract: { grip: true, props: [{ kind: "band", at: "hand", from: [-0.2, 1.3, 1.9], hold: true }] },
  "overhead-press": { both: true, grip: true, hold: SEATED, props: [{ kind: "stool" }, { kind: "dumbbell", at: "hand", size: 0.044 }, { kind: "dumbbell", at: "hand-l", size: 0.044 }] },
  pulldown: { both: true, grip: true, hold: SEATED, props: [{ kind: "stool" }, { kind: "bar", from: [0, 2.55, 0.75] }] },
  squat: { both: true },
  "heel-raise": { both: true },
  "knee-ext": { hold: { "hip-flex-l": 90, "knee-l": 90 }, props: [{ kind: "stool" }, { kind: "cuff", at: "shank" }] },
  "ankle-df": { hold: { "hip-flex-l": 90, "knee-l": 75, "ankle-l": -10 }, props: [{ kind: "stool" }] },
  "foot-inv": {
    hold: { "hip-flex-l": 90, "knee-l": 75, "ankle-l": -10 },
    props: [
      { kind: "stool" },
      { kind: "band", at: "foot", from: [-1.0, 0.36, 0.62], during: ["invert", "invert-back"] },
      { kind: "band", at: "foot", from: [0.75, 0.36, 0.62], during: ["evert", "evert-back"] },
    ],
  },
  "knee-flex": { posture: "prone", hold: TOES_DOWN, props: [{ kind: "cuff", at: "shank" }] },
  "hip-add": { props: [{ kind: "cable", at: "shank", from: [-1.45, 0.06, 0.12] }] },
  "hip-rot": {
    posture: "prone", hold: { "ankle-l": -52 },
    props: [
      { kind: "band", at: "shank", from: [-1.0, 1.12, -0.45], during: ["er", "er-back"] },
      { kind: "band", at: "shank", from: [0.85, 1.12, -0.45], during: ["ir", "ir-back"] },
    ],
  },
  bridge: { both: true, posture: "supine", plant: "ankle", props: [{ kind: "barbell", at: "hips", plate: 0.1 }] },
  "trunk-curl": { both: true, posture: "supine", hold: { "hip-flex": 45, "hip-flex-l": 45, knee: 90, "knee-l": 90, ankle: -45, "ankle-l": -45 }, follow: { "neck-flex": ["trunk-flex", 0.6] } },
  "trunk-ext": { both: true, posture: "prone", hold: TOES_DOWN },
  "trunk-side": { grip: true, follow: { "shoulder-abd": ["trunk-side", 1] }, props: [{ kind: "dumbbell", at: "hand", size: 0.05 }] },
  "trunk-rot": {
    grip: true,
    // 左は奥の内腹斜筋、右は浅い外腹斜筋が働くので、働かない方をはがしておく
    omit: ["external-oblique@l", "internal-oblique"],
    // 両手で胸の前の短い棒を持つ（手の位置から肩・肘の角度を解いた）
    hold: { ...SEATED, ...bothSides({ "shoulder-flex": 15, "shoulder-abd": 16, "shoulder-rot": -41, elbow: 98, forearm: 150 }), ...bothSides(GRIP) },
    props: [{ kind: "stool" }, { kind: "cable", at: "hands", from: [-1.5, 1.16, 0.36], hold: true }],
  },
  "neck-flex": { both: true, posture: "supine" },
  "neck-ext": { both: true, posture: "prone", hold: TOES_DOWN, props: [{ kind: "bench", width: 0.62 }] },
  "neck-rot": { hold: SEATED, props: [{ kind: "stool" }] },
  "sit-stand": { both: true, whole: true, props: [{ kind: "stool" }] },
  "step-up": { whole: true, props: [{ kind: "step" }] },
  lift: { both: true, whole: true, grip: true, hold: { forearm: 160, "forearm-l": 160 }, props: [{ kind: "barbell", at: "hands", plate: 0.16 }] },
  "seated-calf": { hold: { "hip-flex-l": 90, "knee-l": 87 }, props: [{ kind: "stool" }, { kind: "weight" }] },
  "leg-raise": { posture: "supine" },
  toes: {
    hold: { "hip-flex-l": 90, "knee-l": 87 },
    props: [
      { kind: "stool" },
      { kind: "toe-band", under: true, from: [-0.1, 0.95, 0.62], during: ["curl", "curl-back"] },
      { kind: "toe-band", under: false, from: [-0.1, 0.2, 0.75], during: ["extend", "extend-back"] },
    ],
  },
  "finger-ext": { hold: WRIST, bright: THUMB, props: [ARM_REST, { kind: "loop", thumb: true }] },
  "finger-spread": { hold: WRIST, bright: [...THUMB, "pip3", "dip3"], props: [ARM_REST, { kind: "loop", during: ["spread", "spread-hold", "spread-back"] }, { kind: "sponges", during: ["switch", "close", "close-hold", "rest"] }] },
  "jaw-open": { both: true, ...TEETH, veil: JAW_VEIL, props: [{ kind: "push", at: "chin", to: [0, 1, 0], during: ["open", "hold"] }, { kind: "morsel", during: ["close", "clench"] }] },
  "jaw-side": { ...TEETH, veil: JAW_VEIL, props: [{ kind: "push", at: "chin", to: [-1, 0, 0], during: ["left", "left-hold", "left-back"] }, { kind: "push", at: "chin", to: [1, 0, 0], during: ["right", "right-hold", "right-back"] }] },
  "gaze-side": { ...EYES, hide: ["frontal-bone", "parietal-bone"], props: [{ kind: "gaze" }] },
  "gaze-updown": { both: true, ...EYES, hide: ["zygomatic-bone"], props: [{ kind: "gaze" }] },
  // 2026-12-31 に足した動き
  "shoulder-add": { grip: true, props: [{ kind: "cable", at: "hand", from: [-1.35, 2.35, 0.08], hold: true }] },
  "reach-out": { grip: true, props: [{ kind: "dumbbell", at: "hand", size: 0.036 }] },
  "wrist-circle": { grip: true, props: [{ kind: "handle", at: "hand" }, ARM_REST] },
  "finger-tip": { hold: WRIST, bright: ["wrist-flex"], props: [ARM_REST] },
  "thumb-up": { hold: WRIST, props: [ARM_REST, { kind: "band", at: "finger-1", from: [-0.12, 0.7, 0.62], during: ["up", "hold", "back"] }] },
  "cross-leg": {},
  sway: { both: true, whole: true, props: [{ kind: "plumb" }] },
  // 大殿筋は中殿筋の後ろの部分をおおうので、はがしておく
  "hip-hike": { whole: true, omit: ["gluteus-maximus"] },
  bow: { both: true, whole: true, follow: { "shoulder-flex": ["trunk-flex", 1], "neck-flex": ["trunk-flex", 0.3] } },
  plank: { both: true, whole: true, posture: "prone", hold: { ...LEGS_STILL, ...PLANK_TOES }, bright: Object.keys(LEGS_STILL) },
  "side-plank": { whole: true, posture: "side-right", hold: LEGS_STILL, bright: Object.keys(LEGS_STILL) },
  // 咬筋も少し働くので透けない。奥の外側翼突筋が主役なので、はがしておく
  "jaw-forward": { both: true, ...TEETH, veil: JAW_VEIL, omit: ["masseter", "masseter@l"], props: [{ kind: "push", at: "chin", to: [0, 0, -1], during: ["forward", "hold", "back"] }] },
  "gaze-near": { both: true, ...EYES, hide: ["frontal-bone", "parietal-bone"], props: [{ kind: "target" }] },
  "neck-side": { posture: "side", hold: { "shoulder-flex-l": 95, "elbow-l": 60, "hip-flex": 25, "hip-flex-l": 25, knee: 40, "knee-l": 40 } },
};

export const sceneOf = (id: string): JointScene => JOINT_SCENES[id] ?? {};
