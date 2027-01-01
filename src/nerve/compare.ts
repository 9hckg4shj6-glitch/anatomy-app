import { joints, termById } from "../content";
import { h } from "../dom";
import { bodyAt, CONTRACTION, loadJointMotion, musclesAt, poseAt, type JointMotionData } from "../joint-motions";
import type { CutSite } from "../nerve-cut";
import type { AppContext } from "../ui/context";
import type { KineticLook, SchematicTag } from "../viewer";
import { muscleRole, type ExamResult, type GaitChange } from "./exams";

/**
 * 左右を比べて動かす（神経を切る）: 同じ声かけに、左（切っていない側）と右（切った側）が一緒に応じる。アプリの骨格と筋の形を viewer.setKinetic で動かし、
 * 働く筋は赤く光の縞が走り、止まった筋は灰色のまま動かない。歩き方（gait）は、ふつうの歩行と切り替えて比べる
 */
export const LOST = "#8a8f96";
export const WEAK = "#d3a08f";
const STILL = matchMedia("(prefers-reduced-motion: reduce)");
const ease = (t: number) => {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
};
const mirrored = (pose: Record<string, number>) => Object.fromEntries(Object.entries(pose).map(([id, v]) => [`${id}-l`, v]));
const mix = (a: Record<string, number>, b: Record<string, number>, t: number) => {
  const out: Record<string, number> = {};
  for (const id of new Set([...Object.keys(a), ...Object.keys(b)])) out[id] = (a[id] ?? 0) + ((b[id] ?? 0) - (a[id] ?? 0)) * t;
  return out;
};
const works = (level: number, k = 1): KineticLook => (level < 0.03
  ? { color: CONTRACTION.rest.color, width: 0.0022, opacity: 0.4, level: 0 }
  : { color: CONTRACTION.concentric.color, width: 0.003 + 0.005 * level * k, opacity: 0.6 + 0.3 * level * k, level: level * k, flow: 1 });
const dead: KineticLook = { color: LOST, width: 0.0022, opacity: 0.5, level: 0, dead: true };

export interface Playing {
  stop: () => void;
}

/** 声かけに左右で応じる。plain は止まった筋の色と名前を伏せる（患者を診る）。返り値の stop で止める（画面の片づけは呼んだ側の setKinetic(null)） */
export async function playExam(ctx: AppContext, result: ExamResult, site: CutSite | null, alive: () => boolean, plain = false): Promise<Playing | null> {
  const { viewer } = ctx;
  const { exam } = result;
  await viewer.show({ systems: ["skeletal", "muscular"] });
  if (ctx.signal.aborted || !alive()) return null;
  viewer.setStage(null);
  viewer.setSchematic(null);
  viewer.highlight([]);
  const left = mirrored;
  const rest = { ...result.start, ...left(result.start) };
  const names = [...new Set([...Object.keys(result.start), ...Object.keys(result.normal), ...Object.keys(result.cut)])].filter((id) => joints[id]);
  const both = names.flatMap((id) => [id, `${id}-l`]).filter((id) => joints[id]);
  viewer.hideCompass(true);
  viewer.setKineticStyle("flesh");
  viewer.setKinetic({
    joints: both, muscles: exam.muscles.flatMap(([id]) => [id, `${id}@l`]), focus: exam.focus.flatMap((id) => [id, `${id}-l`]).filter((id) => joints[id]),
    posture: exam.posture, props: exam.props, start: { angles: rest, lean: 0 },
  });
  const drawn = new Set(viewer.kineticMuscles);
  // 札: 左右それぞれ、主役の筋（右は止まった筋を先に）に1つ
  const main = exam.muscles.find(([, term]) => muscleRole(site, term) === "lost") ?? exam.muscles.find(([, term]) => muscleRole(site, term) === "weak") ?? exam.muscles[0];
  const role = muscleRole(site, main[1]);
  const name = termById.get(main[1])?.ja ?? main[1];
  const sideTag = (side: string, note: string, tone: string): SchematicTag => ({ element: h("div", { class: `stage-tag cut-side ${tone}` }, h("b", {}, side), h("span", {}, note)), at: [0, 0, 0], pair: true });
  const tags = {
    left: sideTag("左", plain ? "" : `${name}がはたらく`, "is-ok"),
    right: sideTag(plain ? "右" : "右（切った側）", plain ? "" : role === "lost" ? `${name}は止まったまま` : role === "weak" ? `${name}は弱い` : `${name}がはたらく`, !plain && role !== "works" ? "is-cut" : "is-ok"),
  };
  viewer.setTags(drawn.has(main[0]) ? [tags.left, tags.right] : []);
  // 時間の流れ: 始めの形 → 行き着く形で止める → 戻す（片足ずつなら左 → 右）
  const swing = (t: number, length: number) => ease(t / 0.9) * (1 - ease((t - length + 0.9) / 0.7));
  const cycle = exam.alternate ? 6.4 : 4.4;
  const at = (seconds: number): [number, number] => {
    const t = seconds % cycle;
    return exam.alternate ? [t < cycle / 2 ? swing(t, cycle / 2) : 0, t < cycle / 2 ? 0 : swing(t - cycle / 2, cycle / 2)] : [swing(t, cycle), swing(t, cycle)];
  };
  const pose = (l: number, r: number) => ({ ...mix(result.start, result.cut, r), ...left(mix(result.start, result.normal, l)) });
  const draw = (l: number, r: number) => {
    const looks: Record<string, KineticLook> = {};
    for (const [id, term] of exam.muscles) {
      looks[`${id}@l`] = works(l);
      const state = muscleRole(site, term);
      looks[id] = state === "lost" ? (plain ? works(0) : dead) : works(r, state === "weak" ? 0.45 : 1);
    }
    viewer.poseKinetic(pose(l, r), looks);
    if (drawn.has(main[0])) {
      tags.left.at = viewer.kineticPoint(`${main[0]}@l`) ?? tags.left.at;
      tags.right.at = viewer.kineticPoint(main[0]) ?? tags.right.at;
    }
  };
  draw(0, 0);
  const poses = [rest, pose(1, 1), pose(0.5, 0.5)].map((angles) => ({ angles, lean: 0 }));
  // スマホの低い枠では、上の声かけの文と札の下に手足が来るように映す
  const covered = () => {
    const [stage, hint] = ["stage", "stage-hint"].map((id) => document.getElementById(id)?.getBoundingClientRect());
    return stage && hint?.height && stage.height < 420 ? hint.bottom - stage.top + 30 : 0;
  };
  const frame = () => viewer.frameKinetic(exam.from, poses, exam.zoom ?? 0.95, false, exam.near ? both.filter((id) => exam.near!.includes(id.replace(/-l$/, ""))) : null, covered());
  frame();
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (!ctx.signal.aborted && alive()) frame();
  }));
  let begun = 0;
  if (STILL.matches) draw(1, 1);
  else viewer.onTick = (now) => {
    begun ||= now + 350;
    const [l, r] = at(Math.max(0, now - begun) / 1000);
    draw(l, r);
  };
  return { stop: () => { viewer.onTick = null; } };
}

interface GaitFile {
  frames: number;
  [id: string]: unknown;
}
let gaitFile: Promise<GaitFile> | null = null;
/** 変えた歩き方: ふつうの歩行の値に、変えた関節だけを置き換える */
export async function changedGait(id: GaitChange["id"]): Promise<{ usual: JointMotionData; changed: JointMotionData }> {
  gaitFile ??= import("../../content/nerve-gait.json").then((module) => module.default as unknown as GaitFile);
  const [usual, file] = await Promise.all([loadJointMotion("gait"), gaitFile]);
  const change = file[id] as { pose: Record<string, number[]>; body?: Partial<NonNullable<JointMotionData["body"]>> };
  return { usual, changed: { ...usual, pose: { ...usual.pose, ...change.pose }, body: usual.body ? { ...usual.body, ...change.body } : usual.body } };
}
const GAIT_MUSCLES: Record<GaitChange["id"], [string, string][]> = {
  drop: [["tibialis-anterior", "tibialis-anterior"], ["extensor-digitorum-longus", "extensor-digitorum-longus"], ["fibularis-longus", "fibularis-longus"], ["medial-head-of-gastrocnemius", "triceps-surae"], ["iliacus", "iliacus"], ["sartorius", "sartorius"], ["vastus-lateralis", "quadriceps-femoris"]],
  medius: [["gluteus-medius", "gluteus-medius"], ["gluteus-minimus", "gluteus-minimus"], ["tensor-fasciae-latae", "tensor-fasciae-latae"], ["vastus-lateralis", "quadriceps-femoris"], ["medial-head-of-gastrocnemius", "triceps-surae"]],
  maximus: [["gluteus-maximus", "gluteus-maximus"], ["long-head-of-biceps-femoris", "hamstrings"], ["vastus-lateralis", "quadriceps-femoris"], ["medial-head-of-gastrocnemius", "triceps-surae"]],
};

export interface GaitPlaying extends Playing {
  /** 切ったあとの歩き方（true）とふつうの歩き方（false）を切り替える */
  affected: (on: boolean) => void;
}
export async function playGait(ctx: AppContext, gait: GaitChange, site: CutSite, alive: () => boolean, plain = false): Promise<GaitPlaying | null> {
  const { viewer } = ctx;
  const [{ usual, changed }] = await Promise.all([changedGait(gait.id), viewer.show({ systems: ["skeletal", "muscular"] })]);
  if (ctx.signal.aborted || !alive()) return null;
  viewer.setStage(null);
  viewer.setSchematic(null);
  viewer.highlight([]);
  viewer.setTags([]);
  const muscles = GAIT_MUSCLES[gait.id];
  const start = poseAt(usual, 0);
  viewer.setKineticStyle("flesh");
  viewer.setKinetic({
    joints: Object.keys(start).filter((id) => joints[id]), muscles: muscles.flatMap(([id]) => [id, `${id}@l`]), focus: usual.moving.filter((id) => joints[id]), ground: true,
    belt: { width: 0.52, length: 1.9, spacing: 0.16 }, start: { angles: start, lean: 0, body: bodyAt(usual, 0) ?? undefined },
  });
  let on = true;
  let blend = 1;
  const draw = (u: number) => {
    const angles = mix(poseAt(usual, u), poseAt(changed, u), blend);
    const body = { ...mix({ ...(bodyAt(usual, u) ?? {}) }, { ...(bodyAt(changed, u) ?? {}) }, blend) };
    const right = new Map(musclesAt(usual, u).map((m) => [m.term, m.act]));
    const other = new Map(musclesAt(usual, u + 0.5).map((m) => [m.term, m.act]));
    const looks: Record<string, KineticLook> = {};
    for (const [id, term] of muscles) {
      looks[`${id}@l`] = works(Math.min(1, (other.get(id) ?? 0) / 0.4));
      const role = muscleRole(site, term);
      looks[id] = on && role === "lost" ? (plain ? works(0) : dead) : works(Math.min(1, (right.get(id) ?? 0) / 0.4), on && role === "weak" ? 0.45 : 1);
    }
    viewer.poseKinetic(angles, looks, 0, body);
  };
  draw(0);
  const poses = Array.from({ length: 12 }, (_, i) => ({ angles: poseAt(changed, i / 12), lean: 0, body: bodyAt(changed, i / 12) ?? undefined }));
  const frame = () => viewer.frameKinetic(gait.from, poses, 0.95, true);
  frame();
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (!ctx.signal.aborted && alive()) frame();
  }));
  let time = 0.7 * usual.period;
  let last = 0;
  if (STILL.matches) draw(0.8);
  else viewer.onTick = (now) => {
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
    last = now;
    time += dt * 0.55;
    blend += ((on ? 1 : 0) - blend) * (1 - Math.exp(-dt / 0.25));
    draw((time / usual.period) % 1);
  };
  return {
    stop: () => { viewer.onTick = null; },
    affected: (next) => {
      on = next;
      if (STILL.matches) {
        blend = on ? 1 : 0;
        draw(0.8);
      }
    },
  };
}
