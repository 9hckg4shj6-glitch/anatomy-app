import * as THREE from "three";
import { pins, systemById, termById, terms, units } from "../content";
import { h } from "../dom";
import { pinCenter, type Vec3 } from "../landmarks";
import { NERVE_CUTS, type CutSite, type NerveCut } from "../nerve-cut";
import type { AppContext } from "../ui/context";
import { LOST, WEAK } from "./compare";
import { buildGraph, reachOf, type GraphPart, type NerveGraph } from "./graph";
import { branchOf, NerveSignal, pathElements, pathTerms } from "./signal";

/**
 * 神経を切るの止まった場面（src/ui/nerve-cut.ts・nerve-quiz.ts）: 右側の骨・筋と、信号の流れる神経（signal.ts）。切る所に赤い印。
 * 止まる筋は灰色、弱まる筋はうすい赤、まわりの動く筋は半透明。頭と首は、左を動く側として並べる
 */
export const MUSCLE = systemById.get("muscular")?.color ?? "#c75b4f";
export const NERVE = "#ffd23f";
export const CUT = "#e5322d";
/** 手足の神経の場面に並べる骨（右側）。長胸神経は胸郭も */
const LIMB_BONES: Record<"upper" | "lower", string[]> = {
  upper: ["clavicle", "scapula", "humerus", "radius", "ulna", "carpal-bones", "metacarpals", "phalanges-hand"],
  lower: ["hip-bone", "sacrum", "coccyx", "femur", "patella", "tibia", "fibula", "tarsal-bones", "metatarsals", "phalanges-foot"],
};
const CHEST_BONES = ["ribs", "costal-cartilages", "sternum", "thoracic-vertebrae"];
/** まわりの筋は、その手足の単元（content/terms/muscular.json の group）の筋だけ。手を下げると腰や太ももの筋に近いので */
const LIMB_GROUPS: Record<"upper" | "lower", string[]> = { upper: ["上肢"], lower: ["下肢"] };

export const ja = (id: string) => termById.get(id)?.ja ?? id;

/** 3Dの場面の後始末（画面を離れたとき） */
export function cleanup(ctx: AppContext): void {
  ctx.signal.addEventListener("abort", () => {
    ctx.viewer.onTick = null;
    ctx.viewer.hideCompass(false);
    ctx.viewer.setKinetic(null);
    ctx.viewer.playPose(null);
    ctx.viewer.playAction(null);
    ctx.viewer.setTags(null);
    ctx.viewer.setSchematic(null);
    ctx.viewer.setStage(null);
  }, { once: true });
}

/** 色を混ぜる（t＝0 で a、1 で b） */
function mix(a: string, b: string, t: number): string {
  return `#${new THREE.Color(a).lerp(new THREE.Color(b), t).getHexString()}`;
}

/** 系統ごとの部品（index.json の語から） */
const systemCache = new WeakMap<object, Map<string, Set<string>>>();
function elementsBySystem(ctx: AppContext): Map<string, Set<string>> {
  const cached = systemCache.get(ctx.index);
  if (cached) return cached;
  const out = new Map<string, Set<string>>();
  for (const term of Object.values(ctx.index.terms)) {
    const set = out.get(term.system) ?? new Set<string>();
    // 長骨の中（切り口の部品 BI_…）は出さない。大腿骨の面とぴったり重なり、大腿骨が赤く見える
    for (const element of term.elements) if (!element.startsWith("BI_")) set.add(element);
    out.set(term.system, set);
  }
  systemCache.set(ctx.index, out);
  return out;
}

/** 神経の一覧の場面: 骨格と、一覧の神経（右側）を黄色く光らせる。返り値は部品 → 神経 */
export async function overviewStage(ctx: AppContext, alive: () => boolean = () => true): Promise<Map<string, NerveCut> | null> {
  const { viewer } = ctx;
  viewer.onTick = null;
  await viewer.show({ systems: ["skeletal", "nervous"] });
  if (ctx.signal.aborted || !alive()) return null;
  const nerveOf = new Map<string, NerveCut>();
  for (const cut of NERVE_CUTS) {
    for (const element of ctx.index.terms[cut.id]?.elements ?? []) if ((viewer.sideOf(element) ?? 1) <= 0 && !nerveOf.has(element)) nerveOf.set(element, cut);
  }
  viewer.setKinetic(null);
  viewer.setTags(null);
  viewer.setSchematic(null);
  viewer.setStage({ solid: [...(elementsBySystem(ctx).get("skeletal") ?? [])], glow: [...nerveOf.keys()], colors: Object.fromEntries([...nerveOf.keys()].map((element) => [element, NERVE])) });
  viewer.overview();
  return nerveOf;
}

/** 神経を切る場面。apply(t) で筋の色を切る前（0）→ 切ったあと（1）に。frame() で映し直す */
export interface CutScene {
  apply: (t: number, around?: boolean) => void;
  frame: () => void;
  /** 部品 → 語と、その部品の役（止まる・弱まる・神経・まわり） */
  pick: (element: string) => { term: string; role: "lost" | "weak" | "nerve" | "other" } | null;
  /** 語の右側の部品（札の所へ寄るため） */
  rightOf: (term: string) => string[];
  marker: (text: string) => void;
  /** 筋へ行く神経の、切り口からの道のり（m。先の側に神経の無い筋は、いちばん近い所から） */
  reach: (term: string) => number | null;
  /** 治るまで: 切り口から meters だけ神経が伸び、back の筋に信号が戻った形（null で切ったままに） */
  heal: (meters: number | null, back?: Set<string>) => void;
  /** ほかの見せ方（動かす・しびれ・顔）から戻って、もう一度置く */
  place: (text: string) => void;
}

/** alive が false を返したら（あとから別の場面を頼んだら）何もしない */
export async function cutScene(ctx: AppContext, cut: NerveCut, site: CutSite, alive: () => boolean = () => true): Promise<CutScene | null> {
  const { viewer } = ctx;
  const head = cut.region === "head";
  const muscleTerms = [...site.lost, ...(site.weak ?? [])];
  viewer.onTick = null;
  const systems = [...new Set(["skeletal", "muscular", "nervous", ...muscleTerms.map((id) => termById.get(id)?.system ?? "muscular")])];
  await viewer.show({ systems });
  if (ctx.signal.aborted || !alive()) return null;
  const elementsOf = (id: string) => ctx.index.terms[id]?.elements ?? [];
  const right = (element: string) => (viewer.sideOf(element) ?? 1) <= 0;
  const rightOf = (id: string) => elementsOf(id).filter(right);
  const lost = new Set(site.lost.flatMap(rightOf));
  const weak = new Set((site.weak ?? []).flatMap(rightOf).filter((element) => !lost.has(element)));
  // 頭と首は、左側（動く側）も並べて比べる
  const healthy = new Set(head ? muscleTerms.flatMap(elementsOf).filter((element) => !right(element)) : []);
  const nerve = rightOf(cut.id);
  const focus = [...lost, ...weak, ...nerve, ...healthy];

  // まわり: 止まる筋と神経を囲む箱の中の、ほかの筋・骨（手足は右側だけ）
  const box = new THREE.Box3();
  for (const element of focus) {
    const center = viewer.partCenter([element]);
    if (center) box.expandByPoint(new THREE.Vector3(...center));
  }
  const around = (margin: number) => box.clone().expandByScalar(margin);
  const inside = (element: string, area: THREE.Box3) => {
    if (!head && !right(element)) return false;
    const center = viewer.partCenter([element]);
    return !!center && area.containsPoint(new THREE.Vector3(...center));
  };
  const bySystem = elementsBySystem(ctx);
  const shown = new Set([...lost, ...weak, ...healthy, ...nerve]);
  const muscleArea = around(0.04);
  const chest = cut.id === "long-thoracic-nerve";
  const limb = cut.region === "head" ? null : cut.region;
  const groupOf = new Map(units.map((unit) => [unit.id, unit.group ?? ""]));
  const allowed = limb ? [...LIMB_GROUPS[limb], ...(chest ? ["体幹"] : [])] : null;
  const pool = allowed ? new Set(terms.filter((term) => term.system === "muscular" && allowed.includes(groupOf.get(term.unit) ?? "")).flatMap((term) => elementsOf(term.id))) : null;
  const others = systems.filter((id) => id !== "skeletal" && id !== "nervous")
    .flatMap((id) => [...(bySystem.get(id) ?? [])]).filter((element) => !shown.has(element) && (!pool || pool.has(element)) && inside(element, muscleArea));
  // 手足はその手足の骨をまるごと（右側）。頭と首は、止まる筋と神経のまわりの骨
  const bones = limb
    ? [...new Set([...LIMB_BONES[limb], ...(chest ? CHEST_BONES : [])].flatMap(elementsOf))].filter(right)
    : [...(bySystem.get("skeletal") ?? [])].filter((element) => inside(element, around(0.08)));

  // 部品 → 語（押した所の名前）
  const termOf = new Map<string, { term: string; role: "lost" | "weak" | "nerve" | "other" }>();
  for (const id of site.lost) for (const element of elementsOf(id)) if (lost.has(element) && !termOf.has(element)) termOf.set(element, { term: id, role: "lost" });
  for (const id of site.weak ?? []) for (const element of elementsOf(id)) if (weak.has(element) && !termOf.has(element)) termOf.set(element, { term: id, role: "weak" });
  for (const element of nerve) termOf.set(element, { term: cut.id, role: "nerve" });

  // 神経: 根元の側と先の側の神経も一緒に、信号の流れる面にする
  const path = pathTerms(cut.id);
  const branch = branchOf(cut, site);
  const upParts = pathElements(path.up, elementsOf, right);
  const ownParts = [...new Set([...nerve, ...pathElements(path.down, elementsOf, right)])];
  const parts: GraphPart[] = [...ownParts.map((element) => ({ element, own: true })), ...upParts.filter((element) => !ownParts.includes(element)).map((element) => ({ element, own: false }))].flatMap(({ element, own }) => {
    const geometry = viewer.partGeometry(element);
    return geometry ? [{ element, own, position: geometry.getAttribute("position").array, normal: geometry.getAttribute("normal").array, index: geometry.index!.array }] : [];
  });
  const { graph, cutAt } = buildGraph(parts, rootOf(cut, viewer.partCenter(upParts) ?? viewer.partCenter(nerve) ?? [0, 1.3, 0], viewer.partCenter(["pons", "medulla-oblongata"].flatMap(elementsOf)), parts));

  // 切る所: 骨の部位の目安に、神経の上でいちばん近い点。枝だけを切る所は、枝の出始めの少し先
  const near = site.near?.map((id) => pinCenter(pins[id]));
  const target: Vec3 | null = near?.length
    ? (near.reduce((sum, p) => [sum[0] + p[0], sum[1] + p[1], sum[2] + p[2]], [0, 0, 0]).map((v) => v / near.length) as Vec3)
    : viewer.partCenter(nerve);
  const branchParts = branch ? elementsOf(branch).filter(right) : [];
  const point = branchParts.length ? branchPoint(graph, new Set(branchParts)) : target && nerve.length ? viewer.nearestPoint(nerve, target) : null;
  const gap = point ? cutAt(point, new Set(branchParts.length ? branchParts : ownParts)) : 0;
  const size = Math.max(0.1, box.getSize(new THREE.Vector3()).length());
  const markerSize = THREE.MathUtils.clamp(size * 0.036, 0.012, 0.026);
  const tag = h("div", { class: "stage-tag cut-tag" });
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let signal: NerveSignal | null = null;
  let level = 0;
  let healed: { meters: number; back: Set<string> } | null = null;
  let aroundShown = true;

  const paint = () => {
    const colors: Record<string, string> = {};
    const back = new Set([...(healed?.back ?? [])].flatMap(rightOf));
    for (const element of lost) colors[element] = back.has(element) ? MUSCLE : mix(MUSCLE, LOST, level);
    for (const element of weak) colors[element] = back.has(element) ? MUSCLE : mix(MUSCLE, WEAK, level);
    for (const element of healthy) colors[element] = MUSCLE;
    viewer.setStage({
      solid: [...lost, ...weak, ...healthy, ...(head ? [] : bones)],
      glass: [...(aroundShown ? others : []), ...(head ? bones : [])],
      glassStrength: 0.5,
      colors,
    });
    signal?.cut(level);
    signal?.grow(healed ? healed.meters : null);
  };
  const place = (text: string) => {
    viewer.setKinetic(null);
    const group = new THREE.Group();
    signal = parts.length ? new NerveSignal(graph, point ?? [0, 0, 0], still, Math.max(0.0035, gap * 1.15)) : null;
    if (signal) group.add(signal.group);
    if (point) group.add(cutMarker(point, markerSize, site.from));
    viewer.setSchematic(group);
    tag.textContent = text;
    // 札は印の上に（印に重ねると隠れる）
    viewer.setTags(point && text ? [{ element: tag, at: [point[0], point[1] + markerSize * 1.6 + 0.012, point[2]] }] : null);
    paint();
    const begun = performance.now();
    viewer.onTick = still ? null : (now) => {
      signal?.tick((now - begun) / 1000);
      viewer.redraw();
    };
  };
  return {
    apply: (t, showAround = true) => {
      level = t;
      aroundShown = showAround;
      paint();
    },
    frame: () => viewer.frameStage(site.from, focus.length ? focus : bones, 0.85),
    pick: (element) => termOf.get(element) ?? (viewer.termsOf(element)[0] ? { term: viewer.termsOf(element)[0], role: "other" } : null),
    rightOf,
    marker: (text) => {
      tag.textContent = text;
    },
    reach: (term) => {
      const center = viewer.partCenter(rightOf(term));
      const found = center && reachOf(graph, center);
      return found ? found.along + Math.min(found.gap, 0.06) : null;
    },
    heal: (meters, back = new Set()) => {
      healed = meters === null ? null : { meters, back };
      paint();
    },
    place,
  };
}

/** 信号の根元の目安: 頭の神経は脳幹、反回神経は胸の中の下の端、ほかは脊柱（正中）の側 */
function rootOf(cut: NerveCut, up: Vec3, stem: Vec3 | null, parts: GraphPart[]): Vec3 {
  if (cut.id === "recurrent-laryngeal-nerve") {
    let low: Vec3 = up;
    for (const { position } of parts) for (let i = 0; i < position.length; i += 3) if (position[i + 1] < low[1]) low = [position[i], position[i + 1], position[i + 2]];
    return low;
  }
  if (cut.region === "head") return stem ?? up;
  return cut.region === "upper" ? [0, up[1] + 0.03, up[2] - 0.03] : [0, up[1] + 0.12, up[2] - 0.03];
}
/** 枝の出始め（根元からの道のりがいちばん短い所）から 1.5 cm 先の点 */
function branchPoint(graph: NerveGraph, branch: Set<string>): Vec3 | null {
  const ranges = graph.ranges.filter(({ element }) => branch.has(element));
  let first = Infinity;
  for (const { from, to } of ranges) for (let i = from; i < to; i++) first = Math.min(first, graph.dist[i]);
  let best: Vec3 | null = null;
  let error = Infinity;
  for (const { from, to } of ranges) for (let i = from; i < to; i++) {
    const e = Math.abs(graph.dist[i] - first - 0.015);
    if (e < error) {
      error = e;
      best = [graph.position[i * 3], graph.position[i * 3 + 1], graph.position[i * 3 + 2]];
    }
  }
  return best;
}

/** 切る所の印（赤い球と白い輪。輪は映す向き from に向ける。筋に隠れないよう奥行きを無視して手前に描く） */
function cutMarker(at: Vec3, size: number, from: Vec3): THREE.Object3D {
  const group = new THREE.Group();
  const overlay = (color: string) => new THREE.MeshBasicMaterial({ color, depthTest: false, depthWrite: false, transparent: true, opacity: 0.95 });
  const ball = new THREE.Mesh(new THREE.SphereGeometry(size * 0.42, 24, 16), overlay(CUT));
  const ring = new THREE.Mesh(new THREE.TorusGeometry(size * 0.66, size * 0.09, 10, 40), overlay("#ffffff"));
  ring.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(...from).normalize());
  ball.renderOrder = 21;
  ring.renderOrder = 20;
  group.add(ring, ball);
  group.position.set(...at);
  return group;
}

