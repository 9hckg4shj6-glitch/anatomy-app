/**
 * 顔の診察（src/nerve/face.ts の顔に付ける表情・眼・舌の値）。声かけごとの「ふつうの動き」と、右の神経を切ったときの変わり方を計算する。
 * 右＝本人の右（画面の左）。値は表情の形（USC の ICT-FaceKit の平均顔の表情。_L・_R は本人の左右）の重み 0〜1、眼の向き（°）、瞳孔の半径（cm）。
 * どの筋がどの表情を作るかに合わせて手で決めた模式（筋の力の計算ではない）。確かめは tests/nerve-exam.test.ts
 */

export type FaceExamId = "rest" | "brow" | "close" | "smile" | "pucker" | "side" | "updown" | "light" | "tongue" | "open";
export type FaceNerve = "facial-nerve" | "oculomotor-nerve" | "trochlear-nerve" | "abducens-nerve" | "hypoglossal-nerve" | "mandibular-nerve";

export interface FaceExam {
  id: FaceExamId;
  /** 診察の声かけ */
  call: string;
  /** ボタンの短い名前 */
  ja: string;
  /** 1回の長さ（秒） */
  seconds: number;
}

export const FACE_EXAMS: FaceExam[] = [
  { id: "rest", call: "力を抜いて、前を見てください", ja: "ふつうの顔", seconds: 6 },
  { id: "brow", call: "眉を上げて、額にしわを寄せてください", ja: "眉を上げる", seconds: 4 },
  { id: "close", call: "目をぎゅっと閉じてください", ja: "目を閉じる", seconds: 4 },
  { id: "smile", call: "歯を見せて『イー』と言ってください", ja: "イーと笑う", seconds: 4 },
  { id: "pucker", call: "口をとがらせてください", ja: "口をとがらす", seconds: 4 },
  { id: "side", call: "顔を動かさず、指を目で追ってください（右・左）", ja: "右・左を見る", seconds: 7 },
  { id: "updown", call: "顔を動かさず、指を目で追ってください（上・下）", ja: "上・下を見る", seconds: 7 },
  { id: "light", call: "ペンライトの光を右の眼、左の眼の順に当てます", ja: "光を当てる", seconds: 7 },
  { id: "tongue", call: "舌をまっすぐ前に出してください", ja: "舌を出す", seconds: 4 },
  { id: "open", call: "口を大きく開けてください", ja: "口を開ける", seconds: 4 },
];
export const faceExam = (id: string): FaceExam | undefined => FACE_EXAMS.find((exam) => exam.id === id);

export interface EyeState {
  /** 右左の向き（°）。正＝本人の左 */
  yaw: number;
  /** 上下の向き（°）。正＝上 */
  pitch: number;
  /** 眼の回り（°）。正＝眼の上の端が本人の右へ倒れる */
  roll: number;
  /** 瞳孔の半径（cm） */
  pupil: number;
}
export interface FaceState {
  /** 表情の形の重み。mouthPucker・mouthFunnel は本人の左右で別（:L・:R） */
  shapes: Record<string, number>;
  eyes: { L: EyeState; R: EyeState };
  /** 舌の出し方（0〜1）と、先の向き（正＝本人の左、負＝右） */
  tongue: { out: number; side: number };
  /** 頭の傾き（°）。正＝本人の左へ傾ける */
  tilt: number;
  /** 光を当てている眼 */
  light: "L" | "R" | null;
}

export const PUPIL = { normal: 0.2, small: 0.11, large: 0.36 };

const ease = (t: number) => {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
};
/** 1回のうちの動きの大きさ（0 → 1 → 保つ → 0） */
export const effort = (u: number) => ease(u / 0.22) * (1 - ease((u - 0.74) / 0.2));
/** 右 → 左（上 → 下）と見る向き（−1〜1）。はじめに −1 */
const sweep = (u: number) => -ease((u - 0.04) / 0.14) + 2 * ease((u - 0.42) / 0.2) - ease((u - 0.86) / 0.12);
/** まばたき（6秒に2回） */
const blinkAt = (seconds: number) => Math.max(...[1.4, 4.3].map((at) => ease((seconds - at) / 0.08) * (1 - ease((seconds - at - 0.12) / 0.14))));

const both = (shapes: Record<string, number>) => Object.fromEntries(Object.entries(shapes).flatMap(([id, v]) => [[`${id}_L`, v], [`${id}_R`, v]]));

/** ふつうの人が声かけに応じたときの顔。u は 0〜1（1回のうちの時刻） */
export function normalFace(exam: FaceExamId, u: number): FaceState {
  const e = effort(u);
  const eye = (): EyeState => ({ yaw: 0, pitch: 0, roll: 0, pupil: PUPIL.normal });
  const state: FaceState = { shapes: {}, eyes: { L: eye(), R: eye() }, tongue: { out: 0, side: 0 }, tilt: 0, light: null };
  if (exam === "rest") Object.assign(state.shapes, both({ eyeBlink: blinkAt(u * 6) }));
  if (exam === "brow") Object.assign(state.shapes, both({ browInnerUp: 0.8 * e, browOuterUp: e, eyeWide: 0.35 * e }));
  if (exam === "close") Object.assign(state.shapes, both({ eyeBlink: e, eyeSquint: 0.7 * e, cheekSquint: 0.6 * e, browDown: 0.45 * e }));
  if (exam === "smile") Object.assign(state.shapes, both({ mouthSmile: 0.95 * e, mouthUpperUp: 0.55 * e, mouthLowerDown: 0.5 * e, mouthStretch: 0.25 * e, cheekSquint: 0.5 * e }));
  if (exam === "pucker") Object.assign(state.shapes, { "mouthPucker:L": e, "mouthPucker:R": e });
  if (exam === "side") for (const side of ["L", "R"] as const) state.eyes[side].yaw = 32 * sweep(u);
  if (exam === "updown") for (const side of ["L", "R"] as const) state.eyes[side].pitch = -24 * sweep(u);
  if (exam === "light") {
    state.light = u > 0.12 && u < 0.42 ? "R" : u > 0.56 && u < 0.86 ? "L" : null;
    // 光を当てると、当てた眼も反対の眼も瞳孔が縮む（直接・間接の対光反射）
    const lit = Math.max(ease((u - 0.13) / 0.08) * (1 - ease((u - 0.42) / 0.12)), ease((u - 0.57) / 0.08) * (1 - ease((u - 0.86) / 0.12)));
    for (const side of ["L", "R"] as const) state.eyes[side].pupil = PUPIL.normal + (PUPIL.small - PUPIL.normal) * lit;
  }
  if (exam === "tongue") {
    state.shapes.jawOpen = 0.42 * ease(u / 0.16) * (1 - ease((u - 0.84) / 0.14));
    state.tongue.out = ease((u - 0.1) / 0.2) * (1 - ease((u - 0.7) / 0.16));
  }
  if (exam === "open") state.shapes.jawOpen = 0.95 * e;
  return state;
}

export interface LesionOptions {
  /** 顔面神経: 脳の側の障害（中枢性）。額は左右の脳から来るので残る */
  central?: boolean;
  /** 動眼神経: 垂れたまぶたを指で持ち上げる */
  lifted?: boolean;
  /** 滑車神経: 首を左（麻痺していない側）へ傾ける */
  tilted?: boolean;
}

/** 表情筋（顔面神経）の作る形。upper は額（中枢性では残る） */
const FACIAL_UPPER = ["browInnerUp", "browOuterUp", "browDown"];
const FACIAL_LOWER = ["cheekPuff", "cheekSquint", "eyeSquint", "mouthSmile", "mouthUpperUp", "mouthLowerDown", "mouthStretch", "mouthFrown", "mouthPress", "noseSneer"];

/** 右の神経を切ったときの顔 */
export function lesionFace(exam: FaceExamId, u: number, nerve: FaceNerve, options: LesionOptions = {}): FaceState {
  const s = normalFace(exam, u);
  const right = s.eyes.R;
  if (nerve === "facial-nerve") {
    const left = options.central ? 0.12 : 0;
    for (const id of FACIAL_LOWER) if (s.shapes[`${id}_R`]) s.shapes[`${id}_R`] *= left;
    if (s.shapes["mouthPucker:R"]) s.shapes["mouthPucker:R"] *= 0.1;
    // 口角が下がる
    s.shapes.mouthFrown_R = options.central ? 0.3 : 0.42;
    if (!options.central) {
      for (const id of [...FACIAL_UPPER, "eyeWide"]) if (s.shapes[`${id}_R`]) s.shapes[`${id}_R`] = 0;
      s.shapes.browDown_R = 0.16;
      // 眼輪筋が働かないので閉じきれない。上眼瞼挙筋がゆるむぶんだけまぶたが下り、眼球は上へ回る（ベル現象）
      const wish = s.shapes.eyeBlink_L ?? 0;
      s.shapes.eyeBlink_R = 0.3 * wish;
      s.shapes.eyeWide_R = 0.18 * (1 - wish);
      right.pitch += 27 * wish;
      // 反対側だけが口を引くので、口全体が左へ寄る
      if (s.shapes.mouthSmile_L) s.shapes.mouthSmile_L *= 1.05;
    }
  }
  if (nerve === "oculomotor-nerve") {
    // 上眼瞼挙筋: まぶたが垂れる。残った外側直筋と上斜筋で外下方を向く。瞳孔括約筋が働かず開いたまま
    s.shapes.eyeWide_R = 0;
    s.shapes.eyeBlink_R = Math.max(options.lifted ? 0.02 : 0.9, options.lifted ? 0 : s.shapes.eyeBlink_R ?? 0);
    const { yaw, pitch } = right;
    // 外（右）へは動く。内（左）へは真ん中まで戻らない。上へは動かず、下へは上斜筋でわずかに（内へ回りながら）
    right.yaw = yaw < 0 ? Math.min(-22, yaw) : -22 + 0.25 * yaw;
    right.pitch = pitch < 0 ? -8 + 0.2 * pitch : -8;
    right.roll = pitch < 0 ? -pitch * 0.25 : 0;
    right.pupil = PUPIL.large;
  }
  if (nerve === "abducens-nerve") {
    // 外側直筋: 内（左）へ寄り、外（右）へは真ん中までしか行けない
    right.yaw = right.yaw < 0 ? 10 + 0.3 * right.yaw : 10 + 0.75 * right.yaw;
  }
  if (nerve === "trochlear-nerve") {
    // 上斜筋: 眼が少し上へずれ、外へ回る（上の端が外＝本人の右へ倒れる）。内（左）を見るとずれが大きい
    const inward = Math.max(0, right.yaw) / 32;
    const tilt = options.tilted ? 0.15 : 1;
    right.pitch += (6 + 9 * inward + (right.pitch < 0 ? -right.pitch * 0.45 : 0)) * tilt;
    right.roll = 9 * tilt;
    s.tilt = options.tilted ? 16 : 0;
  }
  if (nerve === "hypoglossal-nerve") s.tongue.side = -1;
  if (nerve === "mandibular-nerve") {
    const open = s.shapes.jawOpen ?? 0;
    s.shapes.jawRight = open * 1.6;
    s.shapes.jawOpen = open * 0.88;
  }
  return s;
}

/** 声かけごとに、どこを見て、何が起こるか（右の神経を切ったとき）。無い組は「左右とも同じに動く」 */
export const FACE_FINDINGS: Record<FaceNerve, Partial<Record<FaceExamId, string>>> = {
  "facial-nerve": {
    rest: "右の口角が下がり、眉も少し下がる。右はまばたきしない。",
    brow: "右の額にしわが寄らず、右の眉が上がらない（前頭筋）。",
    close: "右は閉じきれず、眼球が上へ回って白目が見える（眼輪筋。兎眼とベル現象）。",
    smile: "右の口角が上がらず、口が左へ引かれる（大頬骨筋など）。",
    pucker: "右の唇がすぼまらず、口が左へずれる（口輪筋）。",
  },
  "oculomotor-nerve": {
    rest: "右の上まぶたが垂れ、眼は外下方を向く。瞳孔も開いている（「まぶたを持ち上げる」で見える）。",
    side: "右を見るときは両眼とも右へ動く（外側直筋は残る）。左を見ると、右の眼だけ真ん中を越えない（内側直筋）。",
    updown: "右の眼は上へ動かない（上直筋・下斜筋）。下へはわずかに、内へ回りながら動く（上斜筋が残る）。",
    light: "どちらの眼に光を当てても、右の瞳孔は開いたまま縮まない（瞳孔括約筋）。左の瞳孔は縮む。",
    close: "右のまぶたも閉じる（閉じるのは顔面神経の眼輪筋）。",
  },
  "abducens-nerve": {
    rest: "右の眼が内へ寄る（内側直筋だけに引かれる）。",
    side: "右を見ると、右の眼が真ん中で止まる（外側直筋）。左を見るときは両眼ともそろって動く。",
  },
  "trochlear-nerve": {
    rest: "右の眼がわずかに上へずれ、眼の上の端が外へ倒れる。",
    side: "左（鼻の側）を見ると、右の眼が上へずれる。",
    updown: "下を見ると、右の眼が下がりきらない（上斜筋）。階段を下りるときに二重に見える。",
  },
  "hypoglossal-nerve": { tongue: "舌の先が右（麻痺した側）へ曲がる。左のオトガイ舌筋だけが舌を前へ押し出すため。" },
  "mandibular-nerve": { open: "下顎が右（麻痺した側）へずれる。左の外側翼突筋だけが下顎を前へ引くため。" },
};
/** 神経ごとに、はじめに見る声かけの順（ほかの声かけは「左右とも同じ」） */
export const FACE_ORDER: Record<FaceNerve, FaceExamId[]> = {
  "facial-nerve": ["brow", "close", "smile", "pucker", "rest"],
  "oculomotor-nerve": ["rest", "side", "updown", "light", "close"],
  "abducens-nerve": ["side", "rest"],
  "trochlear-nerve": ["updown", "side", "rest"],
  "hypoglossal-nerve": ["tongue"],
  "mandibular-nerve": ["open"],
};
export const isFaceNerve = (id: string): id is FaceNerve => id in FACE_ORDER;
