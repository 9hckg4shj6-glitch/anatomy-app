import * as THREE from "three";
import { termById } from "../content";
import { h } from "../dom";
import type { Vec3 } from "../landmarks";
import {
  CARDIAC_PHASES, cardiacTimeline, CONDUCTION, CONDUCTION_STEPS, conductionStep, cyclic, heartState, inhaling, loadMotionData, phaseAt, smoothCyclic,
  type BreathingData, type CardiacCycle, type Chamber, type ValveKey,
} from "../motions";
import { breathQuestion, circulationQuestion, conductionQuestion, heartQuestion } from "../motion-quiz";
import { DESTINATIONS, loopRoute, stationsOf } from "../motion-models/route";
import { breathCaption, heartCaption, MotionCaption } from "./motion-caption";
import { motionCheck } from "./motion-check";
import { CM, growArrows, tag } from "../motion-models/common";
import { FlowNet, normalizeFlow, Tracer, type FlowPath, type FlowPool, type RGB } from "../motion-models/flow";
import { ARTERIAL, buildHeart, CHAMBERS, CONDUCTION_PATHS, heartRegion, MUSCLE, VENOUS, VESSELS, type HeartModel, type HeartTag } from "../motion-models/heart";
import type { AnatomyViewer, SchematicTag } from "../viewer";
import type { AppContext } from "./context";
import { BODY_PATHS, buildBody, ORGANS } from "../motion-models/body";
import { BREATH_PICKS, BREATH_REAL, buildBreathing, DEEP_SECTION, MAGNIFY, type BreathPlane, type BreathTag } from "../motion-models/breathing";
import { BREATH3D_PICKS, buildBreathing3D, type Breath3DTag } from "../motion-models/breathing3d";
import { LessonSteps } from "./motion-lesson";
import { LESSONS, stepLesson } from "../motion-lessons";
import { choice, organPanel, pickedBox } from "./motion-panel";
import { axisLabel, chart, CHART_W, DEEP, ecgChart, el, HeartSound, hex, Player, smoothstep01, relatedTerms, toggle, wiggers, type MotionItem } from "./motions";

/**
 * 動きの図鑑の「わかりやすい模型」（docs/動きの図鑑.md「わかりやすい模型」）。
 * 教科書の模式図を立体にした作り物の模型（src/motion-models/）を、実測・計算の動き（心周期・呼吸）で動かす。
 * 実際の形（アプリの3Dの形）は #/motions/<ID>/real
 */
export async function motionModelScene(ctx: AppContext, player: Player, item: MotionItem): Promise<void> {
  if (item.id === "heartbeat" || item.id === "conduction") await heartModelScene(ctx, player, item);
  else if (item.id === "breathing") await breathingModelScene(ctx, player, item);
  else await circulationModelScene(ctx, player, item);
}

/** 模型の部品の名前（pick → 表示名・図鑑の語） */
const PICK_NAMES: Record<string, [string, string?]> = {
  svc: ["上大静脈", "superior-vena-cava"], ivc: ["下大静脈", "inferior-vena-cava"], pt: ["肺動脈幹", "pulmonary-trunk"],
  rpa: ["右肺動脈", "right-pulmonary-artery"], lpa: ["左肺動脈", "left-pulmonary-artery"],
  rspv: ["右肺静脈", "pulmonary-veins"], ripv: ["右肺静脈", "pulmonary-veins"], lspv: ["左肺静脈", "pulmonary-veins"], lipv: ["左肺静脈", "pulmonary-veins"],
  aorta: ["上行大動脈・大動脈弓", "aortic-arch"], desc: ["下行大動脈（胸大動脈）", "thoracic-aorta"], bct: ["腕頭動脈", "brachiocephalic-trunk"],
  lcca: ["左総頸動脈", "common-carotid-artery"], lsa: ["左鎖骨下動脈", "subclavian-artery"],
  "tricuspid-valve": ["三尖弁", "tricuspid-valve"], "mitral-valve": ["僧帽弁", "mitral-valve"], "pulmonary-valve": ["肺動脈弁", "pulmonary-valve"], "aortic-valve": ["大動脈弁", "aortic-valve"],
  "papillary-muscles": ["乳頭筋", "papillary-muscles"],
  "sinuatrial-node": ["洞房結節", "sinuatrial-node"], "atrioventricular-node": ["房室結節", "atrioventricular-node"], "atrioventricular-bundle": ["ヒス束（房室束）", "atrioventricular-bundle"],
  "right-bundle-branch": ["右脚", "right-bundle-branch"], "left-bundle-branch": ["左脚", "left-bundle-branch"], "purkinje-fibers": ["プルキンエ線維", "purkinje-fibers"],
  internodal: ["結節間路（心房の中の伝わる道）"],
};
const CHAMBER_NAMES: Record<Chamber, [string, string]> = {
  ra: ["右心房", "right-atrium"], rv: ["右心室", "right-ventricle"], la: ["左心房", "left-atrium"], lv: ["左心室", "left-ventricle"],
};

/** タップした所の名前を出す欄（図鑑へのリンクつき） */
function pickBox(ctx: AppContext, name: (id: string, point: Vec3) => [string, string?] | null): HTMLElement {
  const box = pickedBox();
  ctx.viewer.onSchematicPick = (id, point) => {
    const found = id && point ? name(id, point) : null;
    if (!found) return;
    const [ja, termId] = found;
    const term = termId ? termById.get(termId) : undefined;
    box.replaceChildren("タップした所：", h("b", {}, ja), ...(term ? [h("span", { class: "muted", lang: "en" }, ` ${term.en} `), h("a", { href: `#/explore/${term.id}` }, "図鑑で見る ›")] : []));
  };
  return box;
}

/** 札（HTML）を作り、viewer に渡す */
/** 札の優先（重なるときは小さい方を先に置き、大きい方をずらす・隠す。src/tag-layout.ts） */
const TAG_RANK: Record<string, number> = { tracer: -1, chamber: 0, conduction: 0, "vessel culprit": 0, organ: 1, valve: 1, vessel: 2, note: 3 };

export function placeTags<T extends { text: string; note?: string; at: Vec3; kind: string; valve?: ValveKey; phase?: string }>(ctx: AppContext, root: THREE.Object3D, tags: T[]): Map<T, HTMLElement> {
  const elements = new Map<T, HTMLElement>();
  const ordered = [...tags].sort((a, b) => (TAG_RANK[a.kind] ?? 2) - (TAG_RANK[b.kind] ?? 2));
  const list: SchematicTag[] = ordered.map((t) => {
    const element = tag(t.text, t.kind);
    if (t.phase) element.classList.add("phase");
    if (t.note) element.append(h("small", {}, t.note));
    if (t.valve) element.append(h("b", { class: "stage-tag-state" }, "閉"));
    elements.set(t, element);
    return { element, at: t.at, object: root };
  });
  ctx.viewer.setTags(list);
  return elements;
}

/** 模型を3Dに置く（体の部品は隠す） */
export function stageModel(ctx: AppContext, model: THREE.Object3D): THREE.Group {
  const root = new THREE.Group();
  root.scale.setScalar(CM);
  root.add(model);
  ctx.viewer.setSection(null);
  ctx.viewer.setStage({ solid: [] });
  ctx.viewer.setSchematic(root);
  return root;
}

export function viewChips(views: [string, () => void][]): HTMLElement {
  return h("div", { class: "chip-list" }, ...views.map(([label, go]) => h("button", { class: "chip", type: "button", onClick: go }, label)));
}

// ---------------------------------------------------------------- 心臓

/** 大血管の割合（心拍出量のうち）。心臓だけの場面と全身の場面で変える */
interface HeartShares {
  svc: number;
  ivc: number;
  desc: number;
  bct: number;
  lcca: number;
  lsa: number;
  /** 道の太さ（割合から） */
  width: (share: number) => number;
}
const HEART_ONLY: HeartShares = { svc: 0.35, ivc: 0.65, desc: 0.7, bct: 0.15, lcca: 0.075, lsa: 0.075, width: (share) => share };

/** 心臓の模型の血液の流れ（部屋はたまり、弁の通り道と血管は道）。動脈の端は静脈の初めへ戻す（全身の場面ではつなぎ直す） */
function heartFlow(heart: HeartModel, cycle: CardiacCycle, shares = HEART_ONLY): { paths: Record<string, FlowPath>; pools: Record<string, FlowPool>; mean: number; by: (key: "ti" | "po" | "mi" | "ao", share?: number) => (u: number) => number } {
  const sv = (cycle.flow.ao.reduce((a, b) => a + b, 0) / cycle.flow.ao.length) * cycle.period;
  const series = (key: "mi" | "ao" | "ti" | "po") => normalizeFlow(cycle.flow[key], cycle.period, sv);
  const flows = { ti: series("ti"), po: series("po"), mi: series("mi"), ao: series("ao") };
  const mean = sv / cycle.period;
  const by = (key: keyof typeof flows, share = 1) => (u: number) => cyclic(flows[key], u) * share;
  const venous: [RGB, RGB] = [hex(VENOUS), hex(VENOUS)];
  const arterial: [RGB, RGB] = [hex(ARTERIAL), hex(ARTERIAL)];
  const line = (id: string) => VESSELS.find((v) => v.id === id)!.points;
  const w = shares.width;
  const toVeins = { paths: [["svc", shares.svc], ["ivc", shares.ivc]] as [string, number][] };
  const toLungVeins = { paths: [["rspv", 1], ["ripv", 1], ["lspv", 1], ["lipv", 1]] as [string, number][] };
  const vein = (id: string, share: number, to: string, blood: [RGB, RGB]): FlowPath => ({ points: line(id), rate: () => mean * share, width: w(share), to: { pool: to }, color: blood });
  const branch = (id: keyof HeartShares) => ({ points: line(id), rate: by("ao", shares[id] as number), width: w(shares[id] as number), to: toVeins, color: arterial });
  const paths: Record<string, FlowPath> = {
    svc: vein("svc", shares.svc, "ra", venous),
    ivc: vein("ivc", shares.ivc, "ra", venous),
    tv: { points: [[-3.9, 1.4, 0.3], heart.valveCenter.ti, [-3.0, -2.6, 0.3]], rate: by("ti"), width: 0.5, to: { pool: "rv" }, color: venous },
    pt: { points: [[-1.8, -3.4, 0.3], ...line("pt")], rate: by("po"), to: { paths: [["rpa", 0.55], ["lpa", 0.45]] }, color: venous },
    rpa: { points: line("rpa"), rate: by("po", 0.55), width: w(0.55), to: toLungVeins, color: venous },
    lpa: { points: line("lpa"), rate: by("po", 0.45), width: w(0.45), to: toLungVeins, color: venous },
    rspv: vein("rspv", 0.25, "la", arterial),
    ripv: vein("ripv", 0.25, "la", arterial),
    lspv: vein("lspv", 0.25, "la", arterial),
    lipv: vein("lipv", 0.25, "la", arterial),
    mv: { points: [[3.6, 1.6, 0.3], heart.valveCenter.mi, [3.7, -2.8, 0.3]], rate: by("mi"), width: 0.5, to: { pool: "lv" }, color: arterial },
    aorta: { points: [[2.4, -4.6, 0.3], ...line("aorta")], rate: by("ao"), to: { paths: [["desc", shares.desc], ["bct", shares.bct], ["lcca", shares.lcca], ["lsa", shares.lsa]] }, color: arterial },
    desc: branch("desc"),
    bct: branch("bct"),
    lcca: branch("lcca"),
    lsa: branch("lsa"),
  };
  const pool = (chamber: Chamber, rate: (u: number) => number, to: FlowPool["to"], color: string, seed: number): FlowPool => ({
    slots: heart.samples(chamber, 220, seed), rate, to, color: hex(color), move: heart.move, start: cyclic(cycle.volume[chamber], 0),
  });
  const pools: Record<string, FlowPool> = {
    ra: pool("ra", by("ti"), { paths: [["tv", 1]] }, VENOUS, 11),
    rv: pool("rv", by("po"), { paths: [["pt", 1]] }, VENOUS, 23),
    la: pool("la", by("mi"), { paths: [["mv", 1]] }, ARTERIAL, 37),
    lv: pool("lv", by("ao"), { paths: [["aorta", 1]] }, ARTERIAL, 41),
  };
  return { paths, pools, mean, by };
}

/** 部屋の縮み（容積が一番大きいとき 0、一番小さいとき 1） */
function contraction(cycle: CardiacCycle): (u: number, out: Record<Chamber, number>) => Record<Chamber, number> {
  const range = Object.fromEntries(CHAMBERS.map((c) => [c, [Math.min(...cycle.volume[c]), Math.max(...cycle.volume[c])]])) as Record<Chamber, [number, number]>;
  return (u, out) => {
    for (const c of CHAMBERS) {
      const [min, max] = range[c];
      out[c] = (max - cyclic(cycle.volume[c], u)) / (max - min);
    }
    return out;
  };
}

async function heartModelScene(ctx: AppContext, player: Player, item: MotionItem): Promise<void> {
  const { viewer } = ctx;
  const conduction = item.id === "conduction";
  ctx.hint("読み込み中…");
  const cycle = await loadMotionData<CardiacCycle>("cardiac-cycle");
  if (ctx.signal.aborted) return;
  ctx.hint("");
  const timeline = cardiacTimeline(cycle);
  const heart = buildHeart({ conduction });
  const root = stageModel(ctx, heart.root);
  const views: [string, Vec3][] = [["前", [0, 0.04, 1]], ["斜め", [0.55, 0.3, 0.8]], ["下から", [0.1, -0.7, 0.75]]];
  const frame = (from: Vec3) => viewer.frameSchematic(from, conduction ? 0.86 : 1.05, conduction ? heart.root.children[0] : undefined);
  // 3Dの下の字幕: 心周期の7つの時期（拍動）か、刺激伝導の6つの段階（刺激伝導系）
  player.defaultSpeed(0.25);
  if (conduction) player.stepLabel = "この段階を見る";
  const { caption, update: captionAt, phaseSpans, stepSpans } = heartCaption(ctx, player, cycle, timeline, conduction);
  frame(views[0][1]);

  // 血管は刺激伝導系の場面では薄く
  if (conduction) {
    for (const material of heart.vesselMaterials.values()) material.opacity = 0.1;
    for (const valve of heart.semilunar) valve.visible = false;
  }

  // 札
  const conductionTags: HeartTag[] = conduction ? [
    { text: "洞房結節", note: "ペースメーカー", at: [-5.0, 6.2, 1.8], kind: "conduction", term: "sinuatrial-node" },
    { text: "房室結節", at: [-3.0, 1.0, 1.8], kind: "conduction", term: "atrioventricular-node" },
    { text: "ヒス束", at: [1.7, -0.7, 1.8], kind: "conduction", term: "atrioventricular-bundle" },
    { text: "右脚", at: [-1.2, -4.0, 1.8], kind: "conduction", term: "right-bundle-branch" },
    { text: "左脚", at: [2.1, -3.0, 1.8], kind: "conduction", term: "left-bundle-branch" },
    { text: "プルキンエ線維", at: [6.4, -7.6, 1.8], kind: "conduction", term: "purkinje-fibers" },
  ] : [];
  const tagList = [...heart.tags.filter((t) => !conduction || t.kind === "chamber"), ...conductionTags];
  const tagElements = placeTags(ctx, root, tagList);
  // 学ぶ流れ: 心周期の7つの時期／刺激伝導の6つの段階。今の区分の「ここを見る」「なぜ」と、見る所の札を光らせる
  const steps = new LessonSteps(conduction ? "conduction" : "heartbeat", caption, caption.go, conduction
    ? stepSpans.map((span) => ({ key: span.key, title: CONDUCTION_STEPS[span.key].ja }))
    : phaseSpans.map((span) => ({ key: span.key, title: `${CARDIAC_PHASES[span.key].ja}（${CARDIAC_PHASES[span.key].systole ? "収縮期" : "拡張期"}）` })), tagElements);

  // 血液の粒
  const flow = conduction ? null : heartFlow(heart, cycle);
  const net = flow ? new FlowNet(flow.paths, flow.pools, 3.5, 0.22) : null;
  const sparkLines = conduction ? [CONDUCTION_PATHS.internodal, CONDUCTION_PATHS.bachmann, CONDUCTION_PATHS.his, CONDUCTION_PATHS.rbb, CONDUCTION_PATHS.lbb] : [];
  const dots = viewer.setDots(net ? net.count : sparkLines.length + 2, net ? 0.0022 : 0.0036, net ? "cells" : "glow")!;
  let showBlood = true;

  const muscle = new THREE.Color(MUSCLE);
  const hot = new THREE.Color("#f2913d");
  const excited = new THREE.Color("#ffd23f");
  const front = new THREE.Color("#fff6c8");
  const regionColor = Object.fromEntries(CHAMBERS.map((c) => [c, new THREE.Color()])) as Record<Chamber, THREE.Color>;
  const contract = contraction(cycle);
  const amount: Record<Chamber, number> = { ra: 0, rv: 0, la: 0, lv: 0 };
  const open: Record<ValveKey, number> = { ti: 0, po: 0, mi: 0, ao: 0 };

  // 刺激伝導系: 壁の点ごとの興奮の時刻（1拍の中の位置。1 を超えると次の拍の初め）
  const san = CONDUCTION_PATHS.san;
  const activation = (x: number, y: number, region: Chamber): [number, number] => {
    if (region === "ra" || region === "la") {
      const t = CONDUCTION.san + (Math.hypot(x - san[0], y - san[1]) / 11) * (CONDUCTION.avn - CONDUCTION.san + 0.01);
      return [t, t + 0.11];
    }
    // 心室: 心尖（下）から心底（上）へ。中隔は少し早い
    const height = Math.min(1, Math.max(0, (y + 9.8) / 9.2));
    const septum = Math.abs(x - 0.4) < 0.9 ? -0.008 : 0;
    const t = CONDUCTION.bundleEnd + height * (CONDUCTION.purkinjeEnd - CONDUCTION.bundleEnd) + septum;
    return [t, 1.27 - height * 0.03];
  };
  /** 0: 休み、1: 興奮している、2: 興奮が届いたばかり（波の先） */
  const excitedAt = (u: number, [from, to]: [number, number]): number => {
    const t = u + Math.ceil(from - 0.2 - u);
    if (t < from || t > to) return 0;
    return t - from < 0.012 ? 2 : 1;
  };

  const sparkPolylines = sparkLines.map((points) => points);
  const sparkAt = (points: Vec3[], f: number, out: Float32Array, o: number) => {
    const n = points.length - 1;
    const x = Math.min(n - 1e-6, Math.max(0, f * n));
    const i = Math.floor(x);
    const t = x - i;
    for (let k = 0; k < 3; k++) out[o + k] = (points[i][k] + (points[i + 1][k] - points[i][k]) * t) * CM;
  };
  const sparkFrame = (u: number) => {
    const c = CONDUCTION;
    const t = u < 0.5 ? u + 1 : u;
    const windows: [number, number][] = [[c.san, c.avn], [c.san + 0.01, c.avn], [c.avnLeave, c.his], [c.his, c.bundleEnd + 0.02], [c.his, c.purkinjeEnd]];
    sparkPolylines.forEach((points, i) => {
      const [a, b] = windows[i];
      if (t < a || t > b) {
        dots.size[i] = 0;
        return;
      }
      const f = (t - a) / (b - a);
      sparkAt(points, f, dots.position, i * 3);
      dots.color.set(hex("#fffbe0"), i * 3);
      // 道の初めで大きくなって出て、終わりで小さくなって消える（一瞬で出たり消えたりしない）
      dots.size[i] = smoothstep01(Math.min(f, 1 - f) / 0.08);
    });
    // 洞房結節・房室結節の明滅（その間の初めにふくらみ、終わりにしぼむ）
    const nodes: [Vec3, number, number][] = [[CONDUCTION_PATHS.san, c.san, c.san + 0.03], [CONDUCTION_PATHS.avn, c.avn, c.his]];
    nodes.forEach(([at, from, to], k) => {
      const i = sparkPolylines.length + k;
      dots.position.set([at[0] * CM, at[1] * CM, (at[2] + 0.3) * CM], i * 3);
      dots.color.set(hex("#fff3b0"), i * 3);
      const f = (t - from) / (to - from);
      const on = f >= 0 && f < 1 ? Math.sqrt(Math.sin(Math.PI * f)) : 0;
      dots.size[i] = on * (1.6 + Math.sin(t * 300) * 0.3);
    });
  };

  // 欄
  const phaseName = h("strong", { class: "motion-now-name" });
  const phaseNote = h("p", { class: "motion-now-note" });
  const valveRow = h("div", { class: "motion-valves" });
  const valveNames: [ValveKey, string][] = [["ti", "三尖弁"], ["po", "肺動脈弁"], ["mi", "僧帽弁"], ["ao", "大動脈弁"]];
  const valvePills = valveNames.map(([key, name]) => {
    const pill = h("span", { class: "motion-valve" }, name, h("b", {}));
    valveRow.append(pill);
    return [key, pill] as const;
  });
  const sound = new HeartSound();
  let lastU = 0;
  const graph = conduction ? ecgChart((u) => player.seek(u, cycle.period)) : wiggers(cycle, timeline, (u) => player.seek(u, cycle.period));

  player.onFrame((time, dt) => {
    const u = (time / cycle.period) % 1;
    const state = heartState(cycle, u);
    Object.assign(open, state.open);
    heart.update(contract(u, amount), open);
    // 壁の色: 拍動の場面は縮んでいる部屋を橙に、刺激伝導系の場面は興奮している所を黄に
    if (conduction) {
      heart.paint((x, y, region, out) => {
        const e = excitedAt(u, activation(x, y, region));
        out.copy(muscle);
        if (e) out.lerp(e === 2 ? front : excited, e === 2 ? 0.9 : 0.62);
      });
      sparkFrame(u);
    } else {
      for (const c of CHAMBERS) regionColor[c].copy(muscle).lerp(hot, Math.min(1, cyclic(cycle.activation[c], u)) * 0.55);
      heart.paint((_x, _y, region, out) => out.copy(regionColor[region]));
      net!.step(u, dt);
      net!.write(dots.position, dots.color, dots.size, CM, () => showBlood);
    }
    // 縮む向きの矢印: 縮み（活性化）に合わせて根もとからのばす
    growArrows(heart.arrows.atria, smoothstep01((Math.max(cyclic(cycle.activation.la, u), cyclic(cycle.activation.ra, u)) - 0.1) / 0.3));
    growArrows(heart.arrows.ventricles, smoothstep01((cyclic(cycle.activation.lv, u) - 0.1) / 0.3));
    viewer.dotsChanged(dots.capacity);
    graph.cursor(u);
    const phase = phaseAt(timeline, u);
    captionAt(u);
    if (conduction) {
      const step = conductionStep(u);
      if (phaseName.dataset.key !== step) {
        phaseName.dataset.key = step;
        phaseName.textContent = CONDUCTION_STEPS[step].ja;
        phaseNote.textContent = `${CARDIAC_PHASES[phase].ja}のころ。${CONDUCTION_STEPS[step].note}`;
      }
    } else if (phaseName.dataset.key !== phase) {
      phaseName.dataset.key = phase;
      phaseName.textContent = `${CARDIAC_PHASES[phase].ja}（${CARDIAC_PHASES[phase].systole ? "収縮期" : "拡張期"}）`;
      phaseNote.textContent = CARDIAC_PHASES[phase].note;
    }
    for (const [key, pill] of valvePills) {
      const isOpen = open[key] > 0.05;
      if (pill.classList.contains("open") !== isOpen) {
        pill.classList.toggle("open", isOpen);
        pill.lastElementChild!.textContent = isOpen ? "開" : "閉";
      }
    }
    for (const [t, element] of tagElements) {
      if (!t.valve) continue;
      const isOpen = open[t.valve] > 0.05;
      if (element.classList.contains("open") !== isOpen) {
        element.classList.toggle("open", isOpen);
        element.lastElementChild!.textContent = isOpen ? "開" : "閉";
      }
    }
    if (dt > 0) sound.cross(lastU, u, timeline);
    lastU = u;
  });

  const lv = cycle.volume.lv;
  const sv = timeline.edv - timeline.esv;
  const sas = cycle.pressure.sas;
  const lessonId = conduction ? "conduction" : "heartbeat";
  const picked = pickBox(ctx, (id, point) => {
    if (id === "heart" || id === "right-heart" || id === "left-heart") return CHAMBER_NAMES[heartRegion(point[0] / CM, point[1] / CM)];
    return PICK_NAMES[id] ?? null;
  });
  organPanel(ctx, caption, {
    title: conduction ? "刺激伝導系と心電図" : "心臓の拍動と心周期",
    en: conduction ? "cardiac conduction system" : "cardiac cycle",
    item,
    now: [phaseName, phaseNote, steps.detail, conduction ? "" : valveRow],
    see: [
      graph.svg,
      conduction ? h("p", { class: "home-note" }, "この心電図は模式です。実際の 12誘導と、心臓の電気の向きは ", h("a", { href: "#/ecg/vector" }, "心電図 › 心臓の電気の向きと 12誘導"), " で。") : "",
    ],
    goals: LESSONS[lessonId].goals,
    flowTitle: conduction ? "流れ（6つの段階）" : "流れ（7つの時期）",
    flow: steps.list,
    points: LESSONS[lessonId].points,
    check: motionCheck(ctx, {
      make: (rng) => (conduction ? conductionQuestion(rng, stepSpans) : heartQuestion(rng, phaseSpans)),
      show: (q) => player.seek(q.u ?? 0, cycle.period),
      mask: (on) => caption.mask(on),
    }),
    views: viewChips(views.map(([label, from]) => [label, () => frame(from)])),
    toggles: conduction ? [] : [
      toggle("血液の粒を出す", showBlood, (on) => (showBlood = on)),
      toggle("心音を鳴らす（Ⅰ音・Ⅱ音）", false, (on) => sound.enable(on)),
    ],
    period: () => cycle.period,
    unit: "1拍",
    about: conduction
      ? "心臓を前から切った模型です。黄色の線が刺激伝導系、壁が黄色くなっている所が興奮している所。洞房結節 → 心房 → 房室結節（少し待つ）→ ヒス束 → 右脚・左脚 → プルキンエ線維と進み、心室は心尖から心底へ興奮します。"
      : "心臓を前から切った模型です。青の粒は静脈血（右心系）、赤の粒は動脈血（左心系）。血液は心房にたまり、弁が開いた間だけ次の部屋・血管へ流れます。縮んでいる部屋は橙色に。グラフを押すと、その時点で止まります。",
    more: [
      conduction ? "" : h("h3", { class: "list-title" }, "この1拍の数値（モデルの値）"),
      conduction ? "" : h("dl", { class: "motion-facts" },
        h("dt", {}, "心拍数"), h("dd", {}, `${Math.round(60 / cycle.period)} 回/分`),
        h("dt", {}, "左心室の容積"), h("dd", {}, `拡張末期 ${Math.round(timeline.edv)} mL → 収縮末期 ${Math.round(timeline.esv)} mL`),
        h("dt", {}, "1回拍出量・駆出率"), h("dd", {}, `${Math.round(sv)} mL・${Math.round((sv / Math.max(...lv)) * 100)}%`),
        h("dt", {}, "大動脈圧"), h("dd", {}, `${Math.round(Math.max(...sas))} / ${Math.round(Math.min(...sas))} mmHg`),
      ),
      h("h3", { class: "list-title" }, "関係する語"),
      relatedTerms(conduction
        ? ["sinuatrial-node", "atrioventricular-node", "atrioventricular-bundle", "right-bundle-branch", "left-bundle-branch", "purkinje-fibers", "interventricular-septum", "crista-terminalis"]
        : ["right-atrium", "right-ventricle", "left-atrium", "left-ventricle", "tricuspid-valve", "pulmonary-valve", "mitral-valve", "aortic-valve", "chordae-tendineae", "papillary-muscles"]),
      h("p", { class: "plate-credit muted" },
        "模型は教科書の模式図にならった作り物です（部屋の大きさ・弁の位置は分かりやすさを優先）。部屋の縮み・弁の開き・血液の流れる量は ModularCirc（Alan Turing Institute, MIT License）の Korakianitis & Shi (2006) の4つの部屋のモデルを解いた値。心電図は模式です。実際の心臓の形で見るときは、上の「形」で「実際の形」を。"),
    ],
  }, picked);
}

// ---------------------------------------------------------------- 呼吸

async function breathingModelScene(ctx: AppContext, player: Player, item: MotionItem): Promise<void> {
  const { viewer } = ctx;
  ctx.hint("読み込み中…");
  const [data, whole] = await Promise.all([loadMotionData<BreathingData>("breathing"), buildBreathing3D()]);
  if (ctx.signal.aborted) return;
  ctx.hint("");
  // 全体像: アプリの3Dの形から作った胸と上腹部の立体（見る側の胸壁を切り取る）。docs/動きの図鑑.md「呼吸の模型を全体像に」。
  // 断面（前頭断・矢状断）も見る向きの1つとして残す（「呼吸の模型の作り直し」）
  const model = buildBreathing();
  const both = new THREE.Group();
  both.add(whole.root, model.root);
  const root = stageModel(ctx, both);

  let deep = false;
  /** 安静呼吸の動きを2倍で見る（既定は実際の大きさ） */
  let magnify = false;
  let quiz = false;
  const period = () => data.period * (deep ? DEEP.period : 1);
  // 3Dの下の字幕: 吸気と呼気
  player.defaultSpeed(0.25);
  const { caption, update: captionAt, spans } = breathCaption(ctx, player, data, period);
  const vmax = Math.max(...data.volume);
  const n = data.volume.length;
  // 容積は 24 位相の並びなので、曲線でつなぐ（直線では位相ごとに速さが折れ、横隔膜と肋骨の動きがかくついて見えた）
  const volumeAt = (u: number) => smoothCyclic(data.volume, u);
  const slope = (u: number) => (volumeAt(u + 0.1 / n) - volumeAt(u - 0.1 / n)) * n * 5;
  let maxSlope = 0;
  for (let i = 0; i < 200; i++) maxSlope = Math.max(maxSlope, Math.abs(slope(i / 200)));

  const tagElements = placeTags<BreathTag | Breath3DTag>(ctx, root, [...whole.tags, ...model.tags]);
  for (const [t, element] of tagElements) {
    if (t.minor) element.classList.add("minor");
    if (t.wide) element.classList.add("wide");
  }
  let showIntercostals = false;
  const steps = new LessonSteps("breathing", caption, caption.go, spans.map((span) => ({ key: span.key, title: span.key === "in" ? "吸気（息を吸う）" : "呼気（息を吐く）" })), tagElements);
  // 見る向き: 立体（全体像）の5つと、断面の2つ
  type View = { label: string; plane: BreathPlane | "3d"; index: number; from: Vec3; frame: THREE.Object3D };
  const sectionView = (label: string, i: number): View => ({ ...model.views[i], label, index: i });
  const views: View[] = [
    ...whole.views.map((v, i): View => ({ label: v.label, plane: "3d", index: i, from: v.from, frame: v.frame })),
    sectionView("断面（前から・前頭断）", 0),
    sectionView("断面（右から・矢状断）", 1),
  ];
  let current: BreathPlane | "3d" = "3d";
  const frame = (view: View) => {
    current = view.plane;
    whole.root.visible = view.plane === "3d";
    model.root.visible = view.plane !== "3d";
    if (view.plane === "3d") {
      whole.setView(view.index);
      viewer.setTagClear([]);
    } else {
      model.setPlane(view.plane);
      viewer.setTagClear(model.clear[view.plane]);
    }
    viewer.frameSchematic(view.from, 1, view.frame);
  };
  frame(views[0]);
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (!ctx.signal.aborted && current === views[0].plane) frame(views[0]);
  }));

  // グラフ: 肺の容積・肺胞内圧・胸腔内圧（圧は容積の変化からの模式。安静呼吸）
  const alveolar = Array.from({ length: 96 }, (_, i) => -slope(i / 96) / maxSlope);
  const pleural = Array.from({ length: 96 }, (_, i) => alveolar[i] - (5 + 2.5 * (volumeAt(i / 96) / vmax)));
  const volume = Array.from({ length: 96 }, (_, i) => volumeAt(i / 96));
  const graph = chart(268, [
    { values: volume, color: "#c2493a", min: 0, max: vmax * 1.12, top: 26, height: 82, width: 2.6 },
    { values: alveolar, color: "#2f6f9f", min: -1.3, max: 1.3, top: 128, height: 52, width: 2.2 },
    { values: pleural, color: "#7a4fb5", min: -8.6, max: -4.2, top: 200, height: 56, width: 2.2 },
  ], (svg, x) => {
    let start = -1;
    for (let i = 0; i <= 96; i++) {
      const rising = i < 96 && volume[(i + 1) % 96] > volume[i];
      if (rising && start < 0) start = i;
      if ((!rising || i === 96) && start >= 0) {
        svg.append(el("rect", { x: x(start / 96), y: 0, width: x(i / 96) - x(start / 96), height: 268, fill: "#e6f3fb" }),
          el("text", { x: (x(start / 96) + x(i / 96)) / 2, y: 14, class: "motion-band", "text-anchor": "middle" }, "吸気"));
        start = -1;
      }
    }
    svg.append(el("text", { x: x(0.72), y: 14, class: "motion-band", "text-anchor": "middle" }, "呼気"));
    // 0 cmH2O の線（肺胞内圧）
    const zero = 128 + 52 / 2;
    svg.append(el("line", { x1: x(0), x2: x(1), y1: zero, y2: zero, stroke: "#b9b2a3", "stroke-dasharray": "3 3" }));
    axisLabel(svg, "容積", 62, "#c2493a");
    axisLabel(svg, "肺胞", 150, "#2f6f9f");
    axisLabel(svg, "内圧", 164, "#2f6f9f");
    axisLabel(svg, "胸腔", 224, "#7a4fb5");
    axisLabel(svg, "内圧", 238, "#7a4fb5");
    svg.append(
      el("text", { x: CHART_W - 10, y: 40, class: "motion-legend", "text-anchor": "end", fill: "#c2493a" }, `肺の容積（+${Math.round(vmax)} mL まで）`),
      el("text", { x: CHART_W - 10, y: 140, class: "motion-legend", "text-anchor": "end", fill: "#2f6f9f" }, "肺胞内圧（0 を境に ±1 cmH₂O）"),
      el("text", { x: CHART_W - 10, y: 212, class: "motion-legend", "text-anchor": "end", fill: "#7a4fb5" }, "胸腔内圧（−5 → −7.5 cmH₂O）"),
    );
  }, (u) => player.seek(u, period()), "1呼吸の肺の容積・肺胞内圧・胸腔内圧のグラフ");

  const phaseName = h("strong", { class: "motion-now-name" });
  const phaseNote = h("p", { class: "motion-now-note" });
  const volumeText = h("span", { class: "motion-volume" });

  player.onFrame((time, dt) => {
    const u = (time / period()) % 1;
    const amp = deep ? DEEP.amplitude : 1;
    const fraction = volumeAt(u) / vmax;
    const breath = fraction * (deep ? DEEP_SECTION : magnify ? MAGNIFY : 1);
    const flow = slope(u) / maxSlope; // -1〜1（吸うと +）
    // 深呼吸では胸郭の広がり（バケツの柄・ポンプの柄）を足す
    if (current === "3d") whole.update(breath, flow * (deep ? 1.4 : 1), dt, deep ? fraction : 0);
    else model.update(breath, flow * (deep ? 1.4 : 1), dt, deep ? fraction : 0);
    graph.cursor(u);
    const inhale = inhaling(data, u);
    const moving = Math.abs(flow) > 0.12;
    for (const [t, element] of tagElements) {
      element.hidden = t.plane !== current || (t.phase ? quiz || !moving || (t.phase === "in") !== inhale : false)
        || (t.depth === "deep" && !deep) || (t.depth === "quiet" && deep)
        || (t.plane === "3d" && (whole.tagCut(t) || (t.intercostal === true && !showIntercostals)));
    }
    captionAt(u, deep);
    const key = `${inhale}:${deep}`;
    if (phaseName.dataset.key !== key) {
      phaseName.dataset.key = key;
      phaseName.textContent = inhale ? "吸気（息を吸う）" : "呼気（息を吐く）";
      phaseNote.textContent = inhale
        ? deep
          ? "横隔膜が強く縮んで大きく下がり、外肋間筋に加えて胸鎖乳突筋・斜角筋なども肋骨と胸骨を引き上げる。胸腔が広がって内圧が下がり、肺がふくらむ。"
          : "横隔膜が縮んでドームが下がる（主な吸気筋。安静吸気の約3/4）。肺は胸壁の内側をすべって下へふくらみ、肝臓も押し下げられる。安静呼吸では胸壁はほとんど動かない（外肋間筋は肋骨を支える程度）。胸腔内圧が下がって肺がふくらみ、肺胞内圧が大気より低くなって空気が入る（水色の流れ）。"
        : deep
          ? "強く吐くときは、内肋間筋が肋骨を引き下げ、腹筋が腹圧を上げて横隔膜を押し上げる。"
          : "安静の呼気は受け身: 横隔膜と外肋間筋がゆるみ、肺と胸郭が自分の弾性で縮む。肺胞内圧が大気より高くなって空気が出る（灰色の流れ）。";
    }
    volumeText.textContent = `肺の容積 ＋${Math.round(volumeAt(u) * amp)} mL`;
  });

  const tidal = Math.round(vmax);
  organPanel(ctx, caption, {
    title: "呼吸",
    en: "breathing",
    item,
    now: [phaseName, phaseNote, steps.detail, volumeText],
    see: [
      choice<boolean>("呼吸の深さ", [{ value: false, label: "安静呼吸" }, { value: true, label: "深呼吸（目安）" }], deep, (value) => {
        deep = value;
        model.deep = value;
        whole.deep = value;
        phaseName.dataset.key = "";
      }),
      choice<boolean>("動きの大きさ", [{ value: false, label: "実際の大きさ" }, { value: true, label: `${MAGNIFY}倍で見る` }], magnify, (value) => {
        magnify = value;
      }),
      h("p", { class: "home-note" }, `実際の大きさ: 安静呼吸で横隔膜のドームが約 ${BREATH_REAL.diaphragm} cm 下がり、胸壁は数 mm。${MAGNIFY}倍で見るは安静呼吸だけ（深呼吸はそのまま）。`),
      h("div", { class: "motion-switch motion-choice" }, h("span", { class: "motion-choice-label" }, "見る向き"),
        viewChips(views.map((view) => [view.label, () => frame(view)]))),
      graph.svg,
      // 3Dの矢印・流れ・線の色の意味
      h("section", { class: "motion-marks", "aria-label": "3Dの色の意味" }, h("h3", {}, "3Dの色の意味"),
        h("ul", {}, ...([
          ["#e0261c", "赤い矢印: 吸うときに働く筋の向き（横隔膜が下がる。深呼吸では肋骨が上がって胸郭が広がる）"],
          ["#8f9aa6", "灰色の矢印: 吐くときに戻る向き（安静では筋は働かず、肺と胸郭の弾性で戻る）"],
          ["#3cb7ef", "水色の流れ: 吸う空気（気管 → 主気管支 → 肺の奥。細い気管で速く、奥ほどゆっくり）。吐く空気は灰色"],
          ["#f3c6c2", "肺の色: 吸うほど明るい桃色になる（肺胞に空気が入る）。肺は透かして、中の気管支と空気の流れを見せている"],
          ["#c98f6e", "肋骨・胸骨の茶色の面: 胸壁を外した切り口（見る向きごとに、見る側の胸壁を外す）"],
          ["#d7e7ee", "断面で見るとき、肺のまわりの光る薄い膜: 胸膜腔（壁側胸膜と臓側胸膜の間のわずかな漿液）。肺の下のすき間が肋骨横隔洞"],
        ] as const).map(([color, label]) => h("li", {}, h("i", { style: `background:${color}`, "aria-hidden": "true" }), label)))),
    ],
    goals: LESSONS.breathing.goals,
    flowTitle: "流れ（吸気と呼気）",
    flow: steps.list,
    points: LESSONS.breathing.points,
    check: motionCheck(ctx, {
      make: (rng) => breathQuestion(rng, spans),
      show: (q) => player.seek(q.u ?? 0, period()),
      mask: (on) => {
        quiz = on;
        caption.mask(on);
      },
    }),
    views: viewChips(views.map((view) => [view.label, () => frame(view)])),
    toggles: [
      toggle("空気の流れを出す", true, (on) => (model.show.flow = whole.show.flow = on)),
      toggle("動きの矢印を出す", true, (on) => (model.show.arrows = whole.show.arrows = on)),
      toggle("肺を透かす（中の気管支と空気の流れを見る）", true, (on) => whole.setLungGlass(on)),
      toggle("肋間筋を出す", false, (on) => {
        showIntercostals = on;
        whole.setIntercostals(on);
      }),
    ],
    period,
    unit: "1呼吸",
    about: "胸と上腹部の全体を立体で見せ、実際の人の呼吸の動き（4DMRI の実測）で動かしています。見る側の胸壁を外してあり、肋骨の中で肺がふくらみ、横隔膜のドームが下がって肝臓・胃・脾臓・腎臓を押し下げるのが見えます。肺は透かしてあり、気管から気管支へ空気が流れます。安静呼吸では胸壁はほとんど動きません。深呼吸を選ぶと、肋骨が背骨との関節を軸に回って、胸郭が横（下の肋骨ほど大きい＝バケツの柄）と前（上の肋骨と胸骨＝ポンプの柄）へ広がります。見る向きの「断面」では、本物の切り口で同じ動きを見られます。「断面（前から・前頭断）」は気管分岐部を通る面で、2つのドームが下がり（真ん中の腱中心は少し）、肺が胸壁の内側をすべり下ります。「断面（右から・矢状断）」は右肺を通る面で、肝臓が押し下げられて腹が前へ出ます。",
    more: [
      h("h3", { class: "list-title" }, "この呼吸の数値（被験者の実測）"),
      h("dl", { class: "motion-facts" },
        h("dt", {}, "1回換気量"), h("dd", {}, `約 ${tidal} mL（安静呼吸。成人の目安は約 500 mL）`),
        h("dt", {}, "1呼吸の長さ"), h("dd", {}, `約 ${data.period.toFixed(1)} 秒（毎分 約 ${Math.round(60 / data.period)} 回）`),
        h("dt", {}, "吸気と呼気"), h("dd", {}, "吸気の方が短い（呼気は受け身でゆっくり）"),
      ),
      h("p", { class: "home-note" }, `動きは実測の大きさです（安静呼吸で横隔膜のドーム 約 ${BREATH_REAL.diaphragm} cm。被験者の肺の動きをアプリの体の大きさに合わせた値）。「${MAGNIFY}倍で見る」で大きくできます。深呼吸は安静の ${DEEP_SECTION} 倍の形に胸郭の広がり（横 0.5 cm・前 0.8 cm。胸囲の差からの目安）を足したもので、周期は ${DEEP.period} 倍の目安です。立体の深呼吸では、肋骨を肋骨頭と肋骨結節を結ぶ軸のまわりに約 6° 回し、胸骨は前へ約 0.8 cm・上へ約 1.5 cm 動かしています（目安）。肺胞内圧・胸腔内圧は容積の変化から描いた模式です。前頭断は、気管分岐部より上だけ気管に沿って少し前の面で切っています（気管を上まで見せるため）。`),
      h("h3", { class: "list-title" }, "関係する語"),
      relatedTerms(["diaphragm", "central-tendon-of-diaphragm", "external-intercostal", "internal-intercostal", "lung", "trachea", "tracheal-bifurcation", "main-bronchus",
        "pleural-cavity", "costodiaphragmatic-recess", "oblique-fissure", "pulmonary-alveolus", "sternocleidomastoid"]),
      h("p", { class: "plate-credit muted" },
        "立体と断面はこのアプリの3Dの形（BodyParts3D 4.0〈ライフサイエンス統合データベースセンター, CC BY-SA 2.1 JP〉・Z-Anatomy〈CC BY-SA 4.0〉・それをもとに作った肺区域と胸膜・心臓）。立体は肺・横隔膜・心臓のほかは点を間引いて軽くしたもの。動きと呼吸の時間の流れ（吸気と呼気の長さ・容積の変化）は 4DMRI moving meshes（A. Duetschler ほか, Zenodo 2022, doi:10.5281/zenodo.7052607, CC BY 4.0）の自由呼吸 47 回の平均（肺と胸郭の点の実測の動きを、高さの割合をそろえてアプリの体に移した）。深呼吸の肋骨の回り方は、肋椎関節の軸からの推定。実際の肺と胸郭の形で見るときは、上の「形」で「実際の形」を。"),
    ],
  }, pickBox(ctx, (id) => BREATH3D_PICKS[id] ?? BREATH_PICKS[id] ?? null));
}

// ---------------------------------------------------------------- 肺循環と体循環

const BODY_PICKS: Record<string, [string, string?]> = {
  "head-a": ["左総頸動脈（頭へ）", "common-carotid-artery"], "head-v": ["内頸静脈（頭から）", "internal-jugular-vein"],
  "r-arm-a": ["鎖骨下動脈 → 腋窩動脈 → 上腕動脈（腕へ）", "subclavian-artery"], "l-arm-a": ["鎖骨下動脈 → 腋窩動脈 → 上腕動脈（腕へ）", "subclavian-artery"],
  "r-arm-v": ["腕の静脈 → 腕頭静脈", "brachiocephalic-vein"], "l-arm-v": ["腕の静脈 → 腕頭静脈", "brachiocephalic-vein"],
  "aorta-1": ["腹大動脈", "abdominal-aorta"], "aorta-2": ["腹大動脈", "abdominal-aorta"], "aorta-3": ["腹大動脈", "abdominal-aorta"],
  "gut-a": ["上腸間膜動脈（腸へ）", "superior-mesenteric-artery"], portal: ["門脈（腸から肝臓へ）", "hepatic-portal-vein"],
  "r-renal-a": ["腎動脈", "renal-artery"], "l-renal-a": ["腎動脈", "renal-artery"], "r-renal-v": ["腎静脈", "renal-vein"], "l-renal-v": ["腎静脈", "renal-vein"],
  "r-leg-a": ["総腸骨動脈 → 大腿動脈（脚へ）", "femoral-artery"], "l-leg-a": ["総腸骨動脈 → 大腿動脈（脚へ）", "femoral-artery"],
  "r-leg-v": ["大腿静脈 → 総腸骨静脈", "femoral-vein"], "l-leg-v": ["大腿静脈 → 総腸骨静脈", "femoral-vein"],
  "ivc-1": ["下大静脈", "inferior-vena-cava"], "ivc-2": ["下大静脈", "inferior-vena-cava"], "ivc-3": ["下大静脈", "inferior-vena-cava"],
  "head-c": ["脳の毛細血管", "capillary"], "r-arm-c": ["腕の毛細血管", "capillary"], "l-arm-c": ["腕の毛細血管", "capillary"], "gut-c": ["腸の毛細血管", "capillary"],
  "liver-c": ["肝臓の類洞（門脈と肝動脈の血液が流れる）", "dig-liver-lobule"], "r-kidney-c": ["腎臓の毛細血管（糸球体など）", "capillary"], "l-kidney-c": ["腎臓の毛細血管（糸球体など）", "capillary"],
  "r-leg-c": ["脚の毛細血管", "capillary"], "l-leg-c": ["脚の毛細血管", "capillary"], "r-lung-c": ["肺の毛細血管（肺胞のまわり）", "capillary"], "l-lung-c": ["肺の毛細血管（肺胞のまわり）", "capillary"],
};

/** 全身の模型の道・たまりの名前と図鑑の語（からだの旅の「今通っている所」） */
export function circulationPartName(id: string): [string, string?] | null {
  if (id in CHAMBER_NAMES) return CHAMBER_NAMES[id as Chamber];
  if (id === "tv") return PICK_NAMES["tricuspid-valve"];
  if (id === "mv") return PICK_NAMES["mitral-valve"];
  if (id === "aorta") return ["上行大動脈 → 大動脈弓", "aortic-arch"];
  if (id === "pt") return ["肺動脈弁 → 肺動脈幹", "pulmonary-trunk"];
  return BODY_PICKS[id] ?? PICK_NAMES[id] ?? null;
}

/** 肺循環の道（ほかは体循環。弁の通り道は両方） */
const PULMONARY = new Set(["rv", "pt", "rpa", "lpa", "r-lung-c", "l-lung-c", "rspv", "ripv", "lspv", "lipv", "la"]);
const BOTH = new Set(["tv", "mv"]);

/** 全身の血液の通り道の模型と、その中を流れる粒（肺循環と体循環・からだの旅の血液の1滴の旅で使う） */
export interface CirculationWorld {
  heart: HeartModel;
  body: ReturnType<typeof buildBody>;
  root: THREE.Group;
  net: FlowNet;
  cycle: CardiacCycle;
  /** 1拍の平均の流れ（mL/秒） */
  mean: number;
  /** 道・たまり → 肺循環・体循環・両方 */
  circuit: Map<string, "systemic" | "pulmonary" | "both">;
  /** 粒の入れ物（最後の1つは1滴に使う） */
  dots: NonNullable<ReturnType<AnatomyViewer["setDots"]>>;
  views: [string, () => void][];
  /** 心臓の拍動と粒を進める（u は1拍の中の位置）。1滴と dotsChanged は呼ぶ側で */
  frame: (u: number, dt: number, visible?: (id: string) => boolean) => void;
}

export async function circulationWorld(ctx: AppContext): Promise<CirculationWorld | null> {
  const { viewer } = ctx;
  ctx.hint("読み込み中…");
  const cycle = await loadMotionData<CardiacCycle>("cardiac-cycle");
  if (ctx.signal.aborted) return null;
  ctx.hint("");
  const heart = buildHeart();
  const body = buildBody();
  const group = new THREE.Group();
  group.add(heart.root, body.root);
  const root = stageModel(ctx, group);
  const views: [string, () => void][] = [
    ["全身", () => viewer.frameSchematic([0, 0.03, 1], 1.02)],
    ["胸（心臓と肺）", () => viewer.frameSchematic([0, 0.05, 1], 0.4, heart.root.children[0])],
    ["心臓", () => viewer.frameSchematic([0, 0.05, 1], 1.0, heart.root.children[0])],
  ];

  // 流れ: 心臓の模型の大血管の端を、全身の道へつなぎ直す
  const shares: HeartShares = { svc: 0.29, ivc: 0.71, desc: 0.71, bct: 0.07, lcca: 0.15, lsa: 0.07, width: (share) => Math.sqrt(share) };
  const { paths, pools, mean, by } = heartFlow(heart, cycle, shares);
  paths.desc.to = { paths: [["aorta-1", 1]] };
  paths.bct.to = { paths: [["r-arm-a", 1]] };
  paths.lcca.to = { paths: [["head-a", 1]] };
  paths.lsa.to = { paths: [["l-arm-a", 1]] };
  paths.rpa.to = { paths: [["r-lung-c", 1]] };
  paths.lpa.to = { paths: [["l-lung-c", 1]] };
  const circuit = new Map<string, "systemic" | "pulmonary" | "both">();
  for (const id of [...Object.keys(paths), ...Object.keys(pools)]) circuit.set(id, BOTH.has(id) ? "both" : PULMONARY.has(id) ? "pulmonary" : "systemic");
  for (const [id, path] of Object.entries(BODY_PATHS)) {
    const root2 = Math.sqrt(path.share);
    paths[id] = {
      points: path.points,
      // 動脈は拍動につれて、毛細血管と静脈はならした流れで
      rate: path.kind === "artery" ? by("ao", path.share) : () => mean * path.share,
      width: path.kind === "artery" ? root2 : path.kind === "capillary" ? root2 * 3.2 : root2 * 1.3,
      to: { paths: path.to },
      color: [hex(path.blood[0] === "arterial" ? ARTERIAL : VENOUS), hex(path.blood[1] === "arterial" ? ARTERIAL : VENOUS)],
    };
    circuit.set(id, path.circuit);
  }
  const net = new FlowNet(paths, pools, 5, 0.22);
  const dots = viewer.setDots(net.count + 1, 0.0034, "cells")!;
  // 最後の粒は「1滴」（光る粒）
  dots.glow[net.count] = 1;
  const muscle = new THREE.Color(MUSCLE);
  const hot = new THREE.Color("#f2913d");
  const regionColor = Object.fromEntries(CHAMBERS.map((c) => [c, new THREE.Color()])) as Record<Chamber, THREE.Color>;
  const contract = contraction(cycle);
  const amount: Record<Chamber, number> = { ra: 0, rv: 0, la: 0, lv: 0 };
  const open: Record<ValveKey, number> = { ti: 0, po: 0, mi: 0, ao: 0 };
  const frame = (u: number, dt: number, visible?: (id: string) => boolean) => {
    Object.assign(open, heartState(cycle, u).open);
    heart.update(contract(u, amount), open);
    for (const c of CHAMBERS) regionColor[c].copy(muscle).lerp(hot, Math.min(1, cyclic(cycle.activation[c], u)) * 0.55);
    heart.paint((_x, _y, region, out) => out.copy(regionColor[region]));
    heart.arrows.ventricles.visible = false;
    heart.arrows.atria.visible = false;
    net.step(u, dt);
    net.write(dots.position, dots.color, dots.size, CM, visible);
  };
  return { heart, body, root, net, cycle, mean, circuit, dots, views, frame };
}

async function circulationModelScene(ctx: AppContext, player: Player, item: MotionItem): Promise<void> {
  const { viewer } = ctx;
  const world = await circulationWorld(ctx);
  if (!world) return;
  const { heart, body, root, net, cycle, mean, circuit, dots, views } = world;
  // 1滴を追う: 右心房 → 肺 → 左心室 → 行き先の臓器 → 右心房。行き先は「順番に」なら1周ごとに変える
  let destination = -1;
  let turn = 0;
  const makeRoute = () => {
    const dest = DESTINATIONS[destination >= 0 ? destination : turn % DESTINATIONS.length].id;
    const lung = turn % 2 ? "l-lung-c" : "r-lung-c";
    return loopRoute((id) => net.next(id), ["ra", lung, "lv", dest, "ra"]);
  };
  const tracer = new Tracer(net, makeRoute(), mean * cycle.period * 0.45);
  let stations = stationsOf(tracer.route);
  const tracerAt: Vec3 = [0, 0, 0];
  let filter = "both" as "both" | "systemic" | "pulmonary";
  const visible = (id: string) => filter === "both" || circuit.get(id) === "both" || circuit.get(id) === filter;

  // 札
  type Tag = { text: string; note?: string; at: Vec3; kind: string };
  const tags: Tag[] = [
    ...ORGANS.map((organ): Tag => ({ text: organ.ja, note: organ.note, at: organ.tag, kind: "organ" })),
    { text: "大動脈", at: [7.6, -16, -3.2], kind: "vessel" },
    { text: "下大静脈", at: [-10.6, -33, 0], kind: "vessel" },
    { text: "上大静脈", at: [-6.6, 20, 0], kind: "vessel" },
    { text: "門脈", at: [-0.6, -21.6, 3], kind: "vessel" },
    { text: "肺動脈", at: [-9.6, 9.0, -2.4], kind: "vessel" },
    { text: "肺静脈", at: [11.6, -0.2, 0], kind: "vessel" },
    { text: "心臓", at: [0, -11.6, 2], kind: "chamber" },
    { text: "毛細血管で 静脈血 → 動脈血", at: [-17, -4.6, -2.6], kind: "note" },
    { text: "毛細血管で 動脈血 → 静脈血", at: [-14.6, -48.4, 0], kind: "note" },
    { text: "1滴", at: tracerAt, kind: "tracer" },
  ];
  const tagElements = placeTags(ctx, root, tags);
  // 全身は細長いので、スマホの3Dでは血管と注の札を出さない（臓器・心臓・1滴だけ。CSS の .minor）
  for (const [t, element] of tagElements) if (t.kind === "vessel" || t.kind === "note") element.classList.add("minor");

  // 3Dの下の字幕: 1滴の今いる所と、1周の道順（駅）
  const stationSpans = () => stations.map((s) => ({ label: s.label, width: 1, tone: s.circuit === "pulmonary" ? "pulmonary" : undefined }));
  const goStation = (i: number, frac = 0) => {
    const station = stations[i];
    const k = frac > 0 ? Math.min(station.count - 1, Math.floor(station.count * frac)) : 0;
    tracer.place(station.first + k, frac > 0 ? (station.count * frac) % 1 || 0.5 : 0);
    player.set(false);
  };
  player.defaultSpeed(0.5);
  player.stepLabel = "次の所まで進める";
  // 1滴は部屋で弁が開くのを待つので、駅へ入ったらすぐ止める
  const caption = new MotionCaption(ctx, player, (i) => goStation(i), stationSpans(), undefined, 0);
  const stationItems = () => stations.map((s) => ({ key: s.key, title: s.title }));
  const steps = new LessonSteps("circulation", caption, caption.go, stationItems(), tagElements);
  const stationName = h("strong", { class: "motion-now-name" });
  const stationNote = h("p", { class: "motion-now-note" });
  caption.onStep((index) => {
    const station = stations[index];
    if (!station) return;
    stationName.textContent = `1滴は今: ${station.title}`;
    stationNote.textContent = station.note;
  });
  const reroute = () => {
    tracer.route = makeRoute();
    stations = stationsOf(tracer.route);
    caption.setSpans(stationSpans());
    steps.setItems(stationItems());
  };
  tracer.onLoop = () => {
    turn++;
    reroute();
  };
  views[0][1]();

  player.onFrame((time, dt) => {
    const u = (time / cycle.period) % 1;
    world.frame(u, dt, visible);
    // 1滴（光る粒）は大きく、明るく
    tracer.step(u, dt);
    tracer.position(tracerAt);
    const last = net.count;
    dots.position.set([tracerAt[0] * CM, tracerAt[1] * CM, tracerAt[2] * CM], last * 3);
    const [r, g, b] = tracer.color();
    dots.color.set([r + (1 - r) * 0.25, g + (1 - g) * 0.25, b + (1 - b) * 0.25], last * 3);
    dots.size[last] = 2.6;
    viewer.dotsChanged(dots.capacity);
    const i = stations.findIndex((s) => tracer.index >= s.first && tracer.index < s.first + s.count);
    const station = stations[Math.max(0, i)];
    caption.update(Math.max(0, i), (tracer.index - station.first + tracer.progress) / station.count, station.title, station.note, stepLesson("circulation", station.key)?.look);
  });

  const legend = h("p", { class: "motion-now-note" });
  const describe = () => {
    legend.textContent = filter === "pulmonary"
      ? "肺循環（小循環）: 右心室 → 肺動脈幹 → 肺動脈 → 肺の毛細血管（二酸化炭素を出し、酸素を受け取る）→ 肺静脈 → 左心房。肺動脈は静脈血（青）、肺静脈は動脈血（赤）を運ぶ。"
      : filter === "systemic"
        ? "体循環（大循環）: 左心室 → 大動脈 → 全身の動脈 → 毛細血管（酸素を渡し、二酸化炭素を受け取る）→ 静脈 → 上大静脈・下大静脈 → 右心房。腸からの血液は門脈を通って肝臓の毛細血管（類洞）を通ってから戻る。"
        : "赤＝動脈血（酸素の多い血液）、青＝静脈血。粒の色が変わる所が毛細血管。体循環から右心房へ戻った血液は肺循環へ、肺循環から左心房へ戻った血液は体循環へ進み、8の字に回る。";
    // 見せない方の循環の血管・臓器は薄く
    for (const { circuit: c, material, base } of body.materials) material.opacity = filter === "both" || c === filter ? base : base * 0.25;
    for (const [id, material] of heart.vesselMaterials) {
      const c = ["pt", "rpa", "lpa", "rspv", "ripv", "lspv", "lipv"].includes(id) ? "pulmonary" : "systemic";
      material.opacity = filter === "both" || c === filter ? 0.32 : 0.08;
    }
  };
  describe();

  organPanel(ctx, caption, {
    title: "肺循環と体循環",
    en: "pulmonary and systemic circulation",
    item,
    now: [stationName, stationNote, steps.detail],
    see: [
      choice<number>("1滴の行き先", [{ value: -1, label: "順番に" }, ...DESTINATIONS.map((d, i) => ({ value: i, label: d.ja }))], destination, (value) => {
        destination = value;
        reroute();
        tracer.place(0);
      }),
      choice<typeof filter>("見せる流れ", [{ value: "both", label: "両方" }, { value: "pulmonary", label: "肺循環だけ" }, { value: "systemic", label: "体循環だけ" }], filter, (value) => {
        filter = value;
        describe();
      }),
      legend,
    ],
    goals: LESSONS.circulation.goals,
    flowTitle: "流れ（1滴の道順）",
    flow: steps.list,
    points: LESSONS.circulation.points,
    check: motionCheck(ctx, {
      make: (rng) => circulationQuestion(rng, stations),
      show: (q) => goStation(q.station ?? 0, 0.5),
      mask: (on) => caption.mask(on),
    }),
    views: viewChips(views),
    period: () => cycle.period,
    about: "全身の血液の通り道の模型です。真ん中が心臓（前から切った模型）、まわりが肺と全身の臓器。粒が血液で、拍動につれて動脈の中で速くなり、毛細血管でゆっくりになって色が変わります（実際は1周に約1分）。光る大きな粒（1滴）が、右心房から肺を回り、全身の臓器を回って戻ります。目で追うと、8の字の道順が分かります。",
    more: [
      h("p", { class: "journey-link" }, h("a", { href: "#/journey/blood" }, "1滴になって、全身の血管を進む（からだの旅）›")),
      h("h3", { class: "list-title" }, "心拍出量の分かれ方（安静時の目安）"),
      h("p", { class: "home-note" }, "体循環の粒は、この割合で行き先を選んでいます。肺循環には心拍出量の全部が流れます。"),
      h("dl", { class: "motion-facts" },
        h("dt", {}, "脳（頭）"), h("dd", {}, "15%"),
        h("dt", {}, "腕"), h("dd", {}, "左右 7% ずつ"),
        h("dt", {}, "消化管 → 門脈 → 肝臓"), h("dd", {}, "25%"),
        h("dt", {}, "腎臓"), h("dd", {}, "20%（左右 10% ずつ）"),
        h("dt", {}, "脚（筋と皮膚など）"), h("dd", {}, "左右 13% ずつ"),
      ),
      h("h3", { class: "list-title" }, "関係する語"),
      relatedTerms(["left-ventricle", "ascending-aorta", "aortic-arch", "pulmonary-trunk", "pulmonary-veins", "superior-vena-cava", "inferior-vena-cava", "hepatic-portal-vein", "right-atrium", "left-atrium", "capillary"]),
      h("p", { class: "plate-credit muted" }, "模型は教科書の模式図にならった作り物です（臓器の位置・血管の道すじは分かりやすさを優先）。拍動と弁を流れる量は ModularCirc（MIT）の Korakianitis & Shi (2006) のモデルの値。実際の血管の形で見るときは、上の「形」で「実際の形」を。"),
    ],
  }, pickBox(ctx, (id, point) => {
    if (id === "heart" || id === "right-heart" || id === "left-heart") return CHAMBER_NAMES[heartRegion(point[0] / CM, point[1] / CM)];
    const organ = ORGANS.find((o) => o.id === id);
    if (organ) return [organ.ja, organ.term];
    return BODY_PICKS[id] ?? PICK_NAMES[id] ?? null;
  }));
}
