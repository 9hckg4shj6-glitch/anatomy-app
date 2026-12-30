import * as THREE from "three";
import { h } from "../dom";
import type { Vec3 } from "../landmarks";
import {
  axisName, BEAT_SPANS, beatPeriod, beatSpans, CHEST_LEADS, dot, ELECTRODES, electrodeQuestion, leadAxis, LEADS, LIMB_LEADS,
  cycleU, inCycle, loadEcgRecord, loadElectrodes, medianLeadAt, vectorAt, vectorQuestion,
  type BeatSpanKey, type EcgRecord, type ElectrodeKey, type Electrodes, type Lead,
} from "../ecg";
import { ECG_EXAMPLES, ECG_GROUPS, ELECTRODE_POINTS, exampleById, exampleQuestion, fillMeasures, VECTOR_EXAMPLES, VECTOR_LESSON, type EcgExample } from "../ecg-examples";
import { spanAt, spanStart } from "../motions";
import type { Rng } from "../motion-quiz";
import { marker, plastic, tag } from "../motion-models/common";
import { fullOrganById } from "../organ-details";
import type { SchematicTag, StageSpec } from "../viewer";
import type { AppContext } from "./context";
import { GUIDE_STOP, MotionCaption } from "./motion-caption";
import { motionCheck } from "./motion-check";
import { viewChips } from "./motion-models";
import { chart, colorsOf, el, elementsOf, Player, relatedTerms, toggle } from "./motions";
import { segmented } from "./settings-kit";
import { ecgPaper, paperBox, type PaperLayout } from "./ecg-paper";
import { detailOnly, easyOnly, levelScreen } from "./ecg-level";
import { monitorScene } from "./ecg-monitor";
import { liveSpecById } from "../ecg-live";

/**
 * 心電図（#/ecg、docs/心電図.md・docs/心電図の作り直し.md）。循環器のしくみの1つ。
 * - #/ecg（#/ecg/monitor/<見本ID>）: 心電図モニター（入口。src/ui/ecg-monitor.ts）と学ぶ順
 * - #/ecg/examples: 実際の心電図を読む（見本の一覧・読む順・読む練習）
 * - #/ecg/electrodes: 電極の貼り方（アプリの骨格の肋骨・胸骨・鎖骨から決めた位置）
 * - #/ecg/vector[/<見本ID>]: 心臓の電気の向き（ベクトル心電図）と 12誘導
 * - #/ecg/<見本ID>: 実際の 12誘導（PTB-XL）と読み方
 * - #/ecg/quiz: 読む練習（4択）
 */

const CONDUCTION_TERMS = ["sinuatrial-node", "atrioventricular-node", "atrioventricular-bundle", "right-bundle-branch", "left-bundle-branch", "purkinje-fibers"];
const CORONARY_TERMS = ["right-coronary-artery", "left-coronary-artery", "anterior-interventricular-branch", "circumflex-branch", "posterior-interventricular-branch"];
const THORAX_TERMS = ["ribs", "costal-cartilages", "sternum", "clavicle", "thoracic-vertebrae"];
const ATRIA_TERMS = ["right-atrium", "left-atrium"];
const VENTRICLE_TERMS = ["right-ventricle", "left-ventricle", "interventricular-septum"];

const EXCITED = "#ffcf33";
const RECOVER = "#ffe6a1";
const HIGHLIGHT = "#ff8a1a";
/** 1拍の区分ごとのループの色（P 波・QRS 波・T 波） */
const WAVE_COLOR: Record<BeatSpanKey, string> = { p: "#d9a300", pq: "#a39d92", qrs: "#d23b3b", st: "#a39d92", t: "#3b64c8", rest: "#a39d92", f: "#a39d92" };
const LEAD_COLOR = "#0f8b8d";
const PLUS = "#e6a400";
const MINUS = "#3b64c8";

/** 選んだ並べ方（アプリを開いている間だけ） */
const remembered: { layout: PaperLayout | null } = { layout: null };

export async function ecgScreen(ctx: AppContext, arg: string): Promise<void> {
  const [first, second] = arg.split("/");
  if (!first || first === "monitor" || first === "electrodes" || first === "vector" || first === "drill") {
    ctx.fold(false);
    const player = new Player(ctx);
    ctx.signal.addEventListener("abort", () => player.stop(), { once: true });
    if (first === "electrodes") return electrodeScene(ctx, player);
    if (first === "vector") {
      const chosen = exampleById.get(second ?? "");
      return vectorScene(ctx, player, chosen?.vector ? chosen : exampleById.get("normal")!);
    }
    if (first === "drill") return monitorScene(ctx, player, "normal", credit("モニターの心臓（本物の形）は BodyParts3D（© DBCLS, CC BY 4.0）の心臓を四腔断面で切ったもの（模式）。"), "drill");
    return monitorScene(ctx, player, second ?? "normal", credit("モニターの心臓（本物の形）は BodyParts3D（© DBCLS, CC BY 4.0）の心臓・大血管・冠状動脈を四腔断面で切り、興奮の広がる時刻を心筋と刺激伝導系の形から計算したもの（模式。伝わる速さは教科書の値。刺激伝導系の道すじ・線維三角・梗塞で詰まる所は解剖の記述から引いた例）。"));
  }
  if (first === "quiz") return quizScreen(ctx);
  const example = exampleById.get(first ?? "");
  if (example) return exampleScreen(ctx, example);
  return ecgList(ctx);
}

// ---------------------------------------------------------------- 実際の心電図を読む（見本の一覧）

async function ecgList(ctx: AppContext): Promise<void> {
  ctx.fold(true);
  void ctx.viewer.show({ systems: ["skeletal"], body: true });
  ctx.viewer.highlight([]);
  ctx.viewer.overview();
  const thumbs: Record<string, number[]> = await fetch(`${import.meta.env.BASE_URL}ecg/thumbs.json`)
    .then((res) => (res.ok ? (res.json() as Promise<Record<string, number[]>>) : {}))
    .catch(() => ({}));
  if (ctx.signal.aborted) return;
  const screen = levelScreen();
  screen.root.append(
    h("div", { class: "motion-head" }, h("h2", {}, "実際の心電図を読む"), h("span", { class: "muted", lang: "en" }, "reading real 12-lead ECGs")),
    screen.switcher,
    h("p", { class: "muted" }, "病院で記録した実際の 12誘導（PTB-XL。ドイツの病院の記録で、循環器医の判定つき）から、それぞれの特徴がはっきり出ている記録を選びました。押すと、12誘導・どこを見ればいいか・読み方が出ます。"),
    h("div", { class: "pc-card" },
      h("div", { class: "pc-card-text" }, h("p", { class: "pc-card-title" }, "読む練習：この心電図は？（10問）"), h("p", { class: "muted" }, "見本の 12誘導を見て、名前を4択で答えます。答えると、どこを見ればよかったかの印が出ます。")),
      h("a", { class: "primary pc-card-start", href: "#/ecg/quiz" }, "始める")),
    detailOnly(
      h("h3", { class: "list-title" }, "読む順"),
      h("ol", { class: "motion-points ecg-steps" },
        h("li", {}, h("b", {}, "リズム"), "：P 波があるか。P のあとに QRS が1つずつ来るか。RR はそろっているか。"),
        h("li", {}, h("b", {}, "心拍数"), "：300 ÷ RR 間隔の大きいます目の数（60〜100/分）。"),
        h("li", {}, h("b", {}, "PQ 時間"), "：0.12〜0.20 秒。長ければ房室ブロック、短くデルタ波があれば WPW 症候群。"),
        h("li", {}, h("b", {}, "QRS の幅"), "：0.10 秒以下。0.12 秒以上なら脚ブロックや心室から出た拍。"),
        h("li", {}, h("b", {}, "電気軸"), "：I と aVF の向き。正常はおよそ −30°〜＋90°。"),
        h("li", {}, h("b", {}, "ST・Q 波"), "：上がる・下がる・異常 Q 波の誘導の組から、心筋梗塞の場所。"),
        h("li", {}, h("b", {}, "T 波・QT"), "：T 波の向きと、QT の長さ（QTc およそ 0.44 秒以下）。"),
      ),
    ),
    easyOnly(h("p", { class: "home-note" }, "はじめは「基本」の正常洞調律から。ほかの見本は、正常と見比べると違いが分かります。")),
    ...ECG_GROUPS.flatMap((group) => {
      const list = ECG_EXAMPLES.filter((example) => example.group === group.id);
      return [
        h("h4", { class: "ecg-group-title" }, group.ja),
        h("p", { class: "home-note" }, group.lead),
        h("ul", { class: "home-card ecg-example-list" }, ...list.map((example) => h("li", {}, h("a", { class: "ecg-example-row", href: `#/ecg/${example.id}` },
          thumbSvg(thumbs[example.id]),
          h("span", { class: "ecg-example-text" }, h("b", {}, example.ja), h("span", { class: "muted" }, liveSpecById.get(example.id)?.plain ?? example.lead)))))),
      ];
    }),
    h("h3", { class: "list-title" }, "学ぶ順"),
    h("ol", { class: "ecg-path" },
      h("li", {}, h("a", { href: "#/ecg" }, h("b", {}, "見る ›"), h("span", {}, "心電図モニター。波の名前と、心臓のどこが光るか。"))),
      h("li", {}, h("a", { href: "#/ecg/vector" }, h("b", {}, "なぜこの形になるか ›"), h("span", {}, "心臓の電気の向きと、それをどこから見るかで波の向きが決まる。"))),
      h("li", { class: "on" }, h("b", {}, "読んでみる"), h("span", {}, "実際の 12誘導の見本と、読む練習（この画面）。")),
    ),
    h("div", { class: "nav-row" }, h("a", { class: "ghost-button", href: "#/ecg/electrodes" }, "実技：電極の貼り方 ›")),
    credit(),
  );
  ctx.panel.replaceChildren(screen.root);
}

/** 一覧の小さい絵（II の 4 秒） */
function thumbSvg(values: number[] | undefined): SVGSVGElement {
  const svg = el("svg", { viewBox: "0 0 100 30", class: "ecg-thumb", "aria-hidden": "true" });
  if (!values?.length) return svg;
  const d = values.map((v, i) => `${i ? "L" : "M"}${(i / values.length * 100).toFixed(1)} ${(19 - v * 0.01 * 9).toFixed(1)}`).join("");
  svg.append(el("path", { d, class: "ecg-thumb-line" }));
  return svg;
}

function credit(extra = ""): HTMLElement {
  return h("p", { class: "plate-credit muted" },
    "心電図の波形は PTB-XL（Wagner ら 2020, PhysioNet, CC BY 4.0）、計測値と代表の1拍は PTB-XL+（Strodthoff ら 2023, CC BY 4.0）の GE 12SL の解析。",
    "2度房室ブロックの記録は Chapman 大学・紹興市人民医院・寧波第一医院の 12誘導データベース（Zheng ら 2022, PhysioNet, CC BY 4.0）、心室頻拍・心室細動・心静止は MIT-BIH Malignant Ventricular Ectopy Database（Greenwald, PhysioNet, ODC-By 1.0）。この2つの計測値はアプリで求めた。",
    "心臓の電気の向きは、代表の1拍の 12誘導から Kors の行列（Kors ら 1990）で求めた。電極の位置はアプリの骨格（BodyParts3D）の肋骨・胸骨・鎖骨から求めた。", extra);
}

// ---------------------------------------------------------------- 心臓と胸の3D（共通）

interface ChestParts {
  walls: string[];
  atria: string[];
  ventricles: string[];
  conduction: Map<string, string[]>;
  coronary: string[];
  bones: string[];
  colors: Record<string, string>;
}

async function chestParts(ctx: AppContext, systems = ["skeletal", "cardiovascular"]): Promise<ChestParts> {
  await ctx.viewer.show({ systems, body: true });
  const conduction = new Map(CONDUCTION_TERMS.map((id) => [id, elementsOf(ctx, [id])]));
  const nodes = new Set([...conduction.values()].flat());
  const walls = elementsOf(ctx, ["heart"]).filter((e) => !nodes.has(e));
  const organ = fullOrganById("heart");
  return {
    walls,
    atria: elementsOf(ctx, ATRIA_TERMS).filter((e) => !nodes.has(e)),
    ventricles: elementsOf(ctx, VENTRICLE_TERMS).filter((e) => !nodes.has(e)),
    conduction,
    coronary: elementsOf(ctx, CORONARY_TERMS),
    bones: elementsOf(ctx, THORAX_TERMS),
    colors: colorsOf(ctx, organ?.colors ?? {}),
  };
}

/** 札（3Dの上の名前）。at は体の座標 */
function placeTags(ctx: AppContext, root: THREE.Object3D, list: { text: string; at: Vec3; kind: string; color?: string }[]): HTMLElement[] {
  const elements: HTMLElement[] = [];
  const tags: SchematicTag[] = list.map((item) => {
    const element = tag(item.text, `ecg ${item.kind}`);
    if (item.color) element.style.setProperty("--tag", item.color);
    elements.push(element);
    return { element, at: item.at, object: root };
  });
  ctx.viewer.setTags(tags);
  return elements;
}

/** 皮膚の上の電極（丸い板。外向き） */
function electrodeDisc(at: Vec3, color: string, outward: Vec3): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.0075, 0.0075, 0.0025, 24), plastic(color, { roughness: 0.4 }));
  mesh.position.set(...at);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...outward).normalize());
  mesh.renderOrder = 6;
  return mesh;
}

/** 電極の外向き: 胸は胴の真ん中の軸から水平に外へ、手足は前へ */
function outwardOf(key: ElectrodeKey, at: Vec3, electrodes: Electrodes): Vec3 {
  if (key === "R" || key === "L" || key === "F" || key === "N") return [0, 0, 1];
  const z0 = electrodes.center[2] - 0.03;
  return [at[0], 0, at[2] - z0];
}

/** 細い棒（a から b へ） */
function rod(a: Vec3, b: Vec3, radius: number, material: THREE.Material): THREE.Mesh {
  const from = new THREE.Vector3(...a);
  const to = new THREE.Vector3(...b);
  const length = Math.max(1e-5, from.distanceTo(to));
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, length, 10), material);
  mesh.position.copy(from).add(to).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), to.sub(from).normalize());
  mesh.renderOrder = 22;
  return mesh;
}

// ---------------------------------------------------------------- 心臓の電気の向きと 12誘導

async function vectorScene(ctx: AppContext, player: Player, example: EcgExample): Promise<void> {
  const { viewer, panel } = ctx;
  ctx.hint("読み込み中…");
  const [record, electrodes, parts] = await Promise.all([loadEcgRecord(example.id), loadElectrodes(), chestParts(ctx)]);
  if (ctx.signal.aborted) return;
  ctx.hint("");
  const period = beatPeriod(record);
  const spans = beatSpans(record);
  const center = electrodes.center;

  // 矢印の長さ: いちばん大きい所が 7 cm
  const n = record.median.xyz[0].length;
  let peak = 0.05;
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.hypot(record.median.xyz[0][i], record.median.xyz[1][i], record.median.xyz[2][i]) * record.unit);
  const scale = 0.07 / peak;
  const tipOf = (v: Vec3): Vec3 => [center[0] + v[0] * scale, center[1] + v[1] * scale, center[2] + v[2] * scale];

  // 3Dの見せ方: 胸の骨は薄く、心臓は透かし、刺激伝導系は光らせる。区分ごとに興奮している所を黄色に
  let lastKey: BeatSpanKey | null = null;
  const stage = (key: BeatSpanKey | null): StageSpec => {
    const colors: Record<string, string> = { ...parts.colors };
    const active = new Set<string>(key === "p" ? ["sinuatrial-node"] : key === "pq" ? ["atrioventricular-node"] : key === "qrs" ? ["atrioventricular-bundle", "right-bundle-branch", "left-bundle-branch", "purkinje-fibers"] : []);
    for (const [id, list] of parts.conduction) for (const e of list) colors[e] = active.has(id) ? "#fff3a6" : "#c99a00";
    if (key === "p") for (const e of parts.atria) colors[e] = EXCITED;
    if (key === "qrs" || key === "st") for (const e of parts.ventricles) colors[e] = EXCITED;
    if (key === "t") for (const e of parts.ventricles) colors[e] = RECOVER;
    return { solid: [], glass: parts.walls, ghost: parts.bones, glow: [...parts.conduction.values()].flat(), colors, glassStrength: 0.55, body: true };
  };
  viewer.setStage(stage(null));

  // 3Dの上の物: 電気の矢印・選んだ誘導の向き・その上の影（波の高さ）・電極
  const root = new THREE.Group();
  const frameGroup = new THREE.Group();
  const frameBall = new THREE.Mesh(new THREE.SphereGeometry(0.085, 8, 6), new THREE.MeshBasicMaterial({ visible: false }));
  frameBall.position.set(...center);
  frameGroup.add(frameBall);
  root.add(frameGroup);
  const chestKeys: ElectrodeKey[] = ["V1", "V2", "V3", "V4", "V5", "V6"];
  const discs = chestKeys.map((key) => {
    const at = electrodes.electrodes[key];
    const disc = electrodeDisc(at, ELECTRODES[key].color, outwardOf(key, at, electrodes));
    frameGroup.add(disc);
    return disc;
  });

  const arrowMaterial = marker("#e0452f", 0.96);
  const arrowGroup = new THREE.Group();
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.0019, 0.0019, 1, 12).translate(0, 0.5, 0), arrowMaterial);
  const head = new THREE.Mesh(new THREE.ConeGeometry(0.0058, 0.014, 18), arrowMaterial);
  shaft.renderOrder = head.renderOrder = 25;
  arrowGroup.add(shaft, head);
  arrowGroup.position.set(...center);
  root.add(arrowGroup);

  const axisGroup = new THREE.Group();
  const refGroup = new THREE.Group();
  root.add(refGroup, axisGroup);
  const barMaterial = marker(PLUS, 0.9);
  const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.0034, 0.0034, 1, 12).translate(0, 0.5, 0), barMaterial);
  bar.renderOrder = 24;
  bar.position.set(...center);
  root.add(bar);
  viewer.setSchematic(root);

  // 1拍のループ（点の列。2 ms ごとの点なので、点の間が詰まっている所は電気の向きがゆっくり変わる所）と、矢印の先。
  // 心臓の透かした壁の奥でも見えるよう、いつも手前に描く
  const loop = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 8, 6), new THREE.MeshBasicMaterial({ toneMapped: false, depthTest: false, depthWrite: false, transparent: true, opacity: 0.95 }), n + 1);
  loop.frustumCulled = false;
  loop.renderOrder = 23;
  root.add(loop);
  const loopKey: (BeatSpanKey | null)[] = [];
  const loopAt: THREE.Vector3[] = [];
  const loopU: number[] = [];
  const v: Vec3 = [0, 0, 0];
  const color = new THREE.Color();
  for (let i = 0; i < n; i++) {
    const t = i / record.median.fs;
    const key = inCycle(record, t) ? spans[spanAt(spans, cycleU(record, t)).index].key : null;
    loopKey.push(key);
    loopU.push(cycleU(record, t));
    for (let k = 0; k < 3; k++) v[k] = record.median.xyz[k][i] * record.unit;
    loopAt.push(new THREE.Vector3(...tipOf(v)));
    loop.setColorAt(i, color.set(WAVE_COLOR[key ?? "rest"]));
  }
  loop.setColorAt(n, color.set("#ffffff"));
  const placeDot = new THREE.Matrix4();
  const setDot = (i: number, at: THREE.Vector3, radius: number) => {
    placeDot.makeScale(radius, radius, radius).setPosition(at);
    loop.setMatrixAt(i, placeDot);
  };
  let showLoop = true;
  // 選んだ誘導
  let lead: Lead = "II";
  let axis: Vec3 = leadAxis(lead, electrodes);
  let showNames = true;
  let showRefs = true;
  // やさしく では、1拍のループ（今の波の所だけ残す）と、同じ面のほかの誘導の向きを出さない
  let detail = false;
  const axisMaterial = marker(LEAD_COLOR, 0.95);
  const negMaterial = marker(LEAD_COLOR, 0.35);
  const refMaterial = marker("#7d8a8c", 0.28);
  const axisEnd = (l: Lead): Vec3 => {
    const a = leadAxis(l, electrodes);
    const length = CHEST_LEADS.includes(l) ? Math.hypot(...(electrodes.electrodes[l as "V1"].map((x, k) => x - center[k]) as Vec3)) : 0.11;
    return [center[0] + a[0] * length, center[1] + a[1] * length, center[2] + a[2] * length];
  };
  const buildLead = () => {
    axis = leadAxis(lead, electrodes);
    for (const group of [axisGroup, refGroup]) {
      for (const child of [...group.children]) {
        group.remove(child);
        (child as THREE.Mesh).geometry?.dispose();
      }
    }
    const plus = axisEnd(lead);
    const minus: Vec3 = [center[0] - axis[0] * 0.09, center[1] - axis[1] * 0.09, center[2] - axis[2] * 0.09];
    axisGroup.add(rod(center, plus, 0.0011, axisMaterial), rod(center, minus, 0.0008, negMaterial));
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.0034, 14, 10), axisMaterial);
    ball.position.set(...plus);
    ball.renderOrder = 22;
    axisGroup.add(ball);
    // ほかの誘導の向き（同じ面の誘導を薄く）
    const group = LIMB_LEADS.includes(lead) ? LIMB_LEADS : CHEST_LEADS;
    if (showRefs && detail) for (const other of group) if (other !== lead) refGroup.add(rod(center, axisEnd(other), 0.0006, refMaterial));
    // やさしく では、電極は選んだ胸の誘導の1つだけ（手足の誘導は＋の玉だけ）。札も「〜の＋」だけ（案 C）
    discs.forEach((disc, i) => (disc.visible = showNames && (detail || chestKeys[i] === lead)));
    const list: { text: string; at: Vec3; kind: string; color?: string }[] = [];
    if (showNames && detail) {
      for (const key of chestKeys) list.push({ text: key, at: electrodes.electrodes[key], kind: "electrode", color: ELECTRODES[key].color });
      if (LIMB_LEADS.includes(lead) && showRefs && detail) for (const other of LIMB_LEADS) if (other !== lead) list.push({ text: other, at: axisEnd(other), kind: "ref" });
    }
    list.push({ text: `${lead} の＋`, at: plus, kind: "lead" });
    placeTags(ctx, root, list);
  };
  buildLead();

  // 見る向き（手足の誘導は前から＝前額面、胸の誘導は上から＝水平面がわかりやすい）
  const views: [string, Vec3][] = [["前から（前額面）", [0, 0.04, 1]], ["上から（水平面）", [0.02, 1, 0.32]], ["左から", [1, 0.12, 0.15]], ["斜め", [0.6, 0.35, 0.75]]];
  const frame = (from: Vec3) => viewer.frameSchematic(from, 1.15, frameGroup);
  player.defaultSpeed(0.25);
  player.stepLabel = "この区分を見る";
  const caption = new MotionCaption(ctx, player, (i) => player.seek(spanStart(spans, i, player.guided ? GUIDE_STOP : undefined), period),
    spans.map((span) => ({ label: BEAT_SPANS[span.key].short, width: span.to - span.from, share: span.to - span.from, tone: span.key === "qrs" ? "systole" : undefined })), () => period);
  // 説明は3Dの上の字幕に（案 C）: 区分の名前と一言、選んだ誘導でどう見えるか。区分の帯の真上に、その誘導の1拍の波（今の所の印つき）
  caption.lookLabel = "";
  caption.element.classList.add("ecg-vector-caption");
  const strip = leadStrip(record, spans, (u) => player.seek(u, period));
  caption.strip.append(strip.element);
  const fitCaption = () => viewer.setFrameInset(caption.element.offsetHeight + 12);
  fitCaption();
  frame(views[0][1]);
  const intro = vectorIntro(ctx, caption, () => {
    fitCaption();
    frame(LIMB_LEADS.includes(lead) ? views[0][1] : views[1][1]);
  });

  // 欄
  const chartBox = h("div", {});
  let leadChart: { svg: SVGSVGElement; cursor: (u: number) => void } | null = null;
  const minis = new Map<Lead, SVGLineElement>();
  const leadButtons = new Map<Lead, HTMLElement>();
  const easyButtons = new Map<Lead, HTMLElement>();
  const makeChart = () => {
    const values = Array.from({ length: 240 }, (_, i) => medianLeadAt(record, lead, i / 240));
    const lo = Math.min(-0.5, ...values) - 0.1;
    const hi = Math.max(0.5, ...values) + 0.1;
    leadChart = chart(150, [{ values, color: "#1d1b19", min: lo, max: hi, top: 22, height: 120, width: 2 }], (svg, x) => {
      for (const span of spans) {
        if (span.key !== "p" && span.key !== "qrs" && span.key !== "t") continue;
        svg.append(el("rect", { x: x(span.from), y: 18, width: Math.max(1, x(span.to) - x(span.from)), height: 128, fill: WAVE_COLOR[span.key], opacity: 0.12 }));
        svg.append(el("text", { x: (x(span.from) + x(span.to)) / 2, y: 14, class: "motion-band", "text-anchor": "middle" }, BEAT_SPANS[span.key].short));
      }
      const zero = 22 + 120 * (1 - (0 - lo) / (hi - lo));
      svg.append(el("line", { x1: x(0), x2: x(1), y1: zero, y2: zero, stroke: "#c9c3b5", "stroke-dasharray": "3 3" }));
      svg.append(el("text", { x: 4, y: zero + 4, class: "motion-axis" }, lead));
    }, (u) => player.seek(u, period), `${lead} 誘導の代表の1拍`);
    chartBox.replaceChildren(leadChart.svg);
  };
  const selectLead = (next: Lead) => {
    const group = (l: Lead) => (LIMB_LEADS.includes(l) ? 0 : 1);
    const turned = group(next) !== group(lead);
    lead = next;
    for (const [l, button] of leadButtons) button.classList.toggle("on", l === lead);
    for (const [l, button] of easyButtons) button.classList.toggle("on", l === lead);
    for (const [l, line] of minis) line.closest(".ecg-mini")?.classList.toggle("on", l === lead);
    buildLead();
    makeChart();
    strip.setLead(lead);
    if (turned) frame(LIMB_LEADS.includes(lead) ? views[0][1] : views[1][1]);
  };
  const leadChips = (list: Lead[]) => h("div", { class: "chip-list ecg-leads" }, ...list.map((l) => {
    const button = h("button", { class: `chip${l === lead ? " on" : ""}`, type: "button", onClick: () => selectLead(l) }, l);
    leadButtons.set(l, button);
    return button;
  }));
  // 12誘導の代表の1拍（小さい絵。押すとその誘導を選ぶ）
  const miniGrid = h("div", { class: "ecg-minis" }, ...LEADS.map((l) => {
    const values = Array.from({ length: 120 }, (_, i) => medianLeadAt(record, l, i / 120));
    const svg = el("svg", { viewBox: "0 0 100 44", class: `ecg-mini${l === lead ? " on" : ""}`, role: "button", "aria-label": `${l} 誘導を選ぶ` });
    const d = values.map((value, i) => `${i ? "L" : "M"}${(i / 120 * 100).toFixed(1)} ${(26 - value * 12).toFixed(1)}`).join("");
    const line = el("line", { x1: 0, x2: 0, y1: 0, y2: 44, class: "ecg-mini-cursor" });
    svg.append(el("path", { d, class: "ecg-mini-line" }), el("text", { x: 3, y: 10, class: "ecg-mini-name" }, l), line);
    svg.addEventListener("click", () => selectLead(l));
    minis.set(l, line);
    return svg;
  }));
  makeChart();

  const tipVector = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const dir = new THREE.Vector3();
  player.onFrame((time) => {
    const u = (time / period) % 1;
    vectorAt(record, u, v);
    const length = Math.hypot(...v) * scale;
    arrowGroup.visible = length > 0.002;
    if (arrowGroup.visible) {
      dir.set(v[0], v[1], v[2]).normalize();
      arrowGroup.quaternion.setFromUnitVectors(up, dir);
      const headLength = Math.min(0.014, length * 0.6);
      shaft.scale.set(1, Math.max(1e-4, length - headLength), 1);
      head.scale.setScalar(headLength / 0.014);
      head.position.y = length - headLength / 2;
    }
    // 誘導の上の影: 矢印を誘導の向きに落とした長さ（＋なら黄・－なら青）
    const p = dot(v, axis);
    const pl = Math.abs(p) * scale;
    bar.visible = pl > 0.0015;
    if (bar.visible) {
      dir.set(axis[0] * Math.sign(p), axis[1] * Math.sign(p), axis[2] * Math.sign(p));
      bar.quaternion.setFromUnitVectors(up, dir);
      bar.scale.set(1, pl, 1);
      barMaterial.color.set(p >= 0 ? PLUS : MINUS);
    }
    // ループ: 今の波の、ここまでの点を大きく
    const at = spanAt(spans, u);
    const key = spans[at.index].key;
    const nowU = u;
    for (let i = 0; i < n; i++) {
      const k = loopKey[i];
      const wave = k === "p" || k === "qrs" || k === "t";
      const visible = k !== null && detail && (showLoop || k === key);
      const passed = k === key && loopU[i] <= nowU;
      setDot(i, loopAt[i], !visible ? 0 : passed ? 0.0024 : wave ? 0.0015 : 0.0009);
    }
    setDot(n, tipVector.set(...tipOf(v)), detail && length > 0.002 ? 0.004 : 0);
    loop.instanceMatrix.needsUpdate = true;
    if (key !== lastKey) {
      lastKey = key;
      viewer.setStage(stage(key));
    }
    const value = medianLeadAt(record, lead, u);
    const big = Math.max(...LEADS.map((l) => Math.abs(medianLeadAt(record, l, u))));
    const leadText = big < 0.05 ? `${lead}：矢印がほとんど無い → 波は平ら（基線）`
      : value > Math.max(0.05, big * 0.15) ? `${lead}：矢印が ${lead} の玉（＋）の方へ → 上向き（＋${value.toFixed(2)} mV）`
      : value < -Math.max(0.05, big * 0.15) ? `${lead}：矢印が ${lead} の玉（＋）から遠ざかる → 下向き（${value.toFixed(2)} mV）`
      : `${lead}：矢印が ${lead} の線とほぼ直角 → 波は小さい（${value >= 0 ? "＋" : ""}${value.toFixed(2)} mV）`;
    caption.update(at.index, at.frac, BEAT_SPANS[key].ja, BEAT_SPANS[key].note, leadText);
    strip.cursor(u);
    leadChart?.cursor(u);
    const x = ((u % 1) * 100).toFixed(1);
    for (const line of minis.values()) {
      line.setAttribute("x1", x);
      line.setAttribute("x2", x);
    }
  });

  const select = h("select", { class: "ecg-select", "aria-label": "見本を選ぶ", onChange: () => (location.hash = `#/ecg/vector/${select.value}`) },
    ...VECTOR_EXAMPLES.map((item) => h("option", { value: item.id, selected: item.id === example.id }, item.ja))) as HTMLSelectElement;
  const screen = levelScreen((level) => {
    detail = level === "detail";
    buildLead();
  });
  detail = screen.level() === "detail";
  buildLead();
  // やさしく の「どこから見るか」: 手足の誘導 2・胸の誘導 2 にしぼる
  const viewpoints: [string, string, Lead][] = [
    ["足の方から", "II 誘導。心臓のふだんの電気の向きに近い", "II"],
    ["右肩から", "aVR 誘導。ふだんの向きと反対側", "aVR"],
    ["胸の前から", "V2 誘導。体の前", "V2"],
    ["左のわきから", "V6 誘導。左の横", "V6"],
  ];
  screen.root.append(
    h("div", { class: "motion-head" }, h("h2", {}, "心臓の電気の向きと 12誘導"), h("span", { class: "muted", lang: "en" }, "cardiac vector and the 12 leads")),
    screen.switcher,
    easyOnly(h("p", { class: "motion-lead" }, "赤い矢印が、その瞬間の心臓全体の電気の向きです。心電図は、この矢印を決まった場所から見たもの。下で見る場所を選ぶと、そこへ向かう青緑の線（玉の方から見る）が出ます。矢印が玉の方へ向くと波は上向き、遠ざかると下向きになります。")),
    detailOnly(
      h("section", { class: "motion-goals", "aria-label": "この画面で学ぶこと" }, h("h3", {}, "この画面で学ぶこと"), h("ol", {}, ...VECTOR_LESSON.goals.map((goal) => h("li", {}, goal)))),
      h("p", { class: "motion-lead" }, "赤い矢印が、その瞬間の心臓全体の電気の向き（ベクトル）。1拍の間に P 波 → QRS 波 → T 波とループ（点の列）を描いて回ります。青緑の線が選んだ誘導の向き（玉が＋）。矢印をその線に落とした影（黄＝＋・青＝－）の長さが、その誘導の波の高さです。"),
      h("label", { class: "ecg-select-row" }, h("span", { class: "muted" }, "見本："), select),
      example.id === "normal" ? "" : h("p", { class: "home-note" }, example.vector ?? "", " ", h("a", { href: `#/ecg/${example.id}` }, "この心電図を見る ›")),
    ),
    player.controls(() => period, "1拍"),
    h("p", { class: "home-note" }, "今の区分の説明と、選んだ誘導の波（今の所に印）は、3Dの下の字幕にあります。字幕の文を押すと説明を全部出します。"),
    h("div", { class: "nav-row ecg-intro-again" }, h("button", { class: "ghost-button", type: "button", onClick: () => intro.open() }, "赤い矢印と玉の見方をもう一度")),
    easyOnly(
      h("h3", { class: "list-title" }, "どこから見るか"),
      h("div", { class: "ecg-live-choices ecg-viewpoints" }, ...viewpoints.map(([label, sub, l]) => {
        const button = h("button", { class: `ecg-live-choice${l === lead ? " on" : ""}`, type: "button", onClick: () => selectLead(l) }, h("b", {}, label), h("span", {}, sub));
        easyButtons.set(l, button);
        return button;
      })),
    ),
    detailOnly(
      h("h3", { class: "list-title" }, "誘導を選ぶ"),
      h("p", { class: "home-note" }, "手足の誘導（前額面）"), leadChips(LIMB_LEADS),
      h("p", { class: "home-note" }, "胸の誘導（水平面）"), leadChips(CHEST_LEADS),
    ),
    chartBox,
    detailOnly(
      h("p", { class: "home-note" }, "12誘導の代表の1拍（押すとその誘導を選ぶ）"),
      miniGrid,
    ),
    h("h3", { class: "list-title" }, "覚えること"),
    easyOnly(h("ul", { class: "motion-points" }, h("li", {}, VECTOR_LESSON.points[0]), h("li", {}, VECTOR_LESSON.points[2]))),
    detailOnly(h("ul", { class: "motion-points" }, ...VECTOR_LESSON.points.map((point) => h("li", {}, point)))),
    detailOnly(
      h("h3", { class: "list-title" }, "確かめる"),
      motionCheck(ctx, {
        make: (rng) => vectorQuestion(rng, record, spans),
        show: (q) => player.seek(q.u ?? 0, period),
        mask: (on) => {
          caption.mask(on);
          panel.classList.toggle("ecg-masked", on);
        },
        intro: "模型をある時点で止めて、矢印の向きから波の向き・今の区分を問います（5問）。問題の間は、字幕と今の波の欄を伏せます。",
      }),
      h("h3", { class: "list-title" }, "見方"),
      viewChips(views.map(([label, from]) => [label, () => frame(from)])),
      toggle("電極と名前を出す", showNames, (on) => {
        showNames = on;
        buildLead();
      }),
      toggle("1拍のループ（点の列）を出す", showLoop, (on) => (showLoop = on)),
      toggle("同じ面のほかの誘導の向きを薄く出す", showRefs, (on) => {
        showRefs = on;
        buildLead();
      }),
      h("h3", { class: "list-title" }, "関係する語"),
      relatedTerms([...CONDUCTION_TERMS, "left-ventricle", "interventricular-septum"]),
    ),
    h("div", { class: "nav-row" }, h("a", { class: "ghost-button", href: "#/ecg" }, "‹ 心電図モニター"), h("a", { class: "ghost-button", href: "#/ecg/examples" }, "読んでみる ›")),
    credit("手足の誘導の向きは前額面の六軸（I 0°・II 60°・III 120°・aVF 90°・aVL −30°・aVR −150°）、胸の誘導の向きは心室の真ん中から電極への向き。矢印をそこへ落とした影は、実際の波とよく合う（代表の1拍で相関 0.9 前後）。"),
  );
  panel.replaceChildren(screen.root);
  player.startHint();
  if (!intro.seen()) intro.open();
}

/**
 * 区分の帯の真上の、選んだ誘導の1拍の波（案 C）。横は1周の u（0〜1）で、下の区分の帯と同じ位置。
 * 押すとその所へ。今の所に縦の線と点
 */
function leadStrip(record: EcgRecord, spans: { key: BeatSpanKey; from: number; to: number }[], seek: (u: number) => void) {
  const W = 300;
  const H = 40;
  const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: "none", class: "ecg-cap-svg", "aria-hidden": "true" });
  const name = h("span", { class: "ecg-cap-lead" });
  const dot = h("i", { class: "ecg-cap-dot" });
  const element = h("div", { class: "ecg-cap-wave", role: "button", "aria-label": "選んだ誘導の1拍の波。押すとその所へ" }, svg, name, dot);
  const line = el("line", { x1: 0, x2: 0, y1: 0, y2: H, class: "ecg-cap-cursor" });
  let y = (_u: number) => H / 2;
  const setLead = (lead: Lead) => {
    const values = Array.from({ length: 241 }, (_, i) => medianLeadAt(record, lead, i / 240));
    const lo = Math.min(-0.4, ...values) - 0.08;
    const hi = Math.max(0.4, ...values) + 0.08;
    const yOf = (value: number) => 3 + (H - 6) * (1 - (value - lo) / (hi - lo));
    y = (u) => yOf(medianLeadAt(record, lead, u));
    const bands = spans.filter((span) => span.key === "p" || span.key === "qrs" || span.key === "t")
      .map((span) => el("rect", { x: span.from * W, y: 0, width: Math.max(1, (span.to - span.from) * W), height: H, fill: WAVE_COLOR[span.key], opacity: 0.28 }));
    const d = values.map((value, i) => `${i ? "L" : "M"}${(i / 240 * W).toFixed(1)} ${yOf(value).toFixed(1)}`).join("");
    svg.replaceChildren(...bands,
      el("line", { x1: 0, x2: W, y1: yOf(0), y2: yOf(0), class: "ecg-cap-base" }),
      el("path", { d, class: "ecg-cap-line" }), line);
    name.textContent = lead;
  };
  element.addEventListener("click", (event) => {
    const rect = element.getBoundingClientRect();
    seek(Math.min(0.999, Math.max(0, (event.clientX - rect.left) / rect.width)));
  });
  const cursor = (u: number) => {
    const x = (u % 1) * W;
    line.setAttribute("x1", x.toFixed(1));
    line.setAttribute("x2", x.toFixed(1));
    dot.style.left = `${(u % 1) * 100}%`;
    dot.style.top = `${(y(u % 1) / H) * 100}%`;
  };
  setLead("II");
  return { element, setLead, cursor };
}

const INTRO_KEY = "ecg-vector-intro";

/**
 * はじめて開いたときだけの2枚のカード（案 C。使う言葉を先に教える）: 赤い矢印＝心臓全体の電気の向き、玉＝電極（＋）。
 * 3Dの下（字幕の所）に出し、そのあいだ字幕は隠す。欄の「見方をもう一度」でまた出せる
 */
function vectorIntro(ctx: AppContext, caption: MotionCaption, done: () => void) {
  const cards: { title: string; text: string; art: () => SVGSVGElement }[] = [
    {
      title: "赤い矢印 ＝ 心臓全体の電気の向き",
      text: "その瞬間に心臓の中を流れる電気を、1本にまとめた向きと強さ。1拍の間に、向きを変えながら伸び縮みします。",
      art: () => {
        const svg = el("svg", { viewBox: "0 0 120 80", class: "ecg-intro-art", "aria-hidden": "true" });
        svg.append(
          el("path", { d: "M60 18c-8-12-30-8-28 10 2 16 28 34 28 34s26-18 28-34c2-18-20-22-28-10z", fill: "none", stroke: "#9a948a", "stroke-width": 2 }),
          el("line", { x1: 56, y1: 32, x2: 84, y2: 58, stroke: "#e0452f", "stroke-width": 4, "stroke-linecap": "round" }),
          el("path", { d: "M90 64l-15-3 8-9z", fill: "#e0452f" }),
        );
        return svg;
      },
    },
    {
      title: "玉 ＝ 電極（見る場所の＋）",
      text: "青緑の線の先の玉が、その誘導の＋の電極。矢印が玉の方を向くと波は上向き、遠ざかると下向き、線と直角だと小さくなります。",
      art: () => {
        const svg = el("svg", { viewBox: "0 0 120 80", class: "ecg-intro-art", "aria-hidden": "true" });
        svg.append(
          el("line", { x1: 18, y1: 40, x2: 76, y2: 40, stroke: LEAD_COLOR, "stroke-width": 2.5 }),
          el("circle", { cx: 80, cy: 40, r: 6, fill: LEAD_COLOR }),
          el("text", { x: 80, y: 27, "text-anchor": "middle", class: "ecg-intro-plus" }, "＋"),
          el("line", { x1: 18, y1: 46, x2: 50, y2: 46, stroke: "#e0452f", "stroke-width": 4, "stroke-linecap": "round" }),
          el("path", { d: "M58 46l-10 -6v12z", fill: "#e0452f" }),
          el("path", { d: "M92 60h6l4 -22 4 22h8", fill: "none", stroke: PLUS, "stroke-width": 2.5, "stroke-linejoin": "round" }),
        );
        return svg;
      },
    },
  ];
  let index = 0;
  let element: HTMLElement | null = null;
  const close = () => {
    element?.remove();
    element = null;
    caption.element.hidden = false;
    try {
      localStorage.setItem(INTRO_KEY, "1");
    } catch {
      // 覚えられない（プライベートの画面など）ときは、次もまた出る
    }
    done();
  };
  const show = () => {
    const card = cards[index];
    const last = index === cards.length - 1;
    const next = h("button", { class: "ecg-intro-next", type: "button", onClick: () => (last ? close() : ((index += 1), show())) }, last ? "はじめる" : "次へ ›");
    const body = h("div", { class: "ecg-intro", role: "dialog", "aria-label": "見方の説明" },
      card.art(),
      h("div", { class: "ecg-intro-text" },
        h("b", {}, card.title),
        h("span", {}, card.text),
        h("div", { class: "ecg-intro-row" },
          h("span", { class: "ecg-intro-count" }, `${index + 1} / ${cards.length}`),
          index > 0 ? h("button", { class: "ecg-intro-skip", type: "button", onClick: () => ((index -= 1), show()) }, "‹ 前へ")
            : h("button", { class: "ecg-intro-skip", type: "button", onClick: close }, "とばす"),
          next)));
    if (element) element.replaceWith(body);
    else ctx.tools.prepend(body);
    element = body;
    caption.element.hidden = true;
    ctx.viewer.setFrameInset(body.offsetHeight + 12);
    next.focus({ preventScroll: true });
  };
  return {
    seen: () => {
      try {
        return localStorage.getItem(INTRO_KEY) === "1";
      } catch {
        return true;
      }
    },
    open: () => {
      index = 0;
      show();
    },
  };
}

// ---------------------------------------------------------------- 電極の貼り方

interface ElectrodeStep {
  title: string;
  text: string;
  show: ElectrodeKey[];
  ribs?: number[];
  bones?: string[];
  labels?: ("angle" | "ics2" | "ics3" | "ics4" | "ics5" | "mcl" | "aal" | "mal")[];
  view: Vec3;
  whole?: boolean;
  axes?: boolean;
}

const ELECTRODE_STEPS: ElectrodeStep[] = [
  { title: "胸骨角を見つける", text: "のどの下のくぼみ（頸切痕）から胸骨を下へたどると、横に走る小さな出っぱりに触れる。胸骨柄と胸骨体のつなぎ目の胸骨角（ルイ角）。肋間を数える目印になる。", show: [], bones: ["manubrium", "body-of-sternum"], labels: ["angle"], view: [0, 0.1, 1] },
  { title: "横にあるのが第2肋骨", text: "胸骨角の高さで、左右に第2肋骨（の肋軟骨）がつく。そのすぐ下のくぼみが第2肋間。第1肋骨は鎖骨の陰で触れにくいので、上から数えずに胸骨角から始める。", show: [], ribs: [2], bones: ["manubrium", "body-of-sternum"], labels: ["angle", "ics2"], view: [0, 0.1, 1] },
  { title: "第4肋間まで数える", text: "第2肋間から指を下へずらし、第3肋骨 → 第3肋間 → 第4肋骨 → 第4肋間と数える。", show: [], ribs: [3, 4], labels: ["ics2", "ics3", "ics4"], view: [0, 0.1, 1] },
  { title: "V1・V2 を貼る", text: "第4肋間の、胸骨のすぐ右の縁に V1（赤）、すぐ左の縁に V2（黄）。", show: ["V1", "V2"], ribs: [4, 5], labels: ["ics4"], view: [0, 0.1, 1] },
  { title: "V4 を貼る（V3 より先に）", text: "左の鎖骨の真ん中から真下へ下ろした線（鎖骨中線）と、第5肋間の交わる所に V4（茶）。V3 の位置は V4 が決まってから決める。", show: ["V1", "V2", "V4"], ribs: [5, 6], bones: ["clavicle"], labels: ["mcl", "ics5"], view: [0.15, 0.08, 1] },
  { title: "V3 を貼る", text: "V2 と V4 を結んだ線の真ん中に V3（緑）。", show: ["V1", "V2", "V3", "V4"], view: [0.15, 0.08, 1] },
  { title: "V5・V6 を貼る", text: "V4 と同じ高さのまま横へ。わきの前のしわから下ろした前腋窩線に V5（黒）、わきの真ん中から下ろした中腋窩線に V6（紫）。肋間に沿って下げない。", show: ["V1", "V2", "V3", "V4", "V5", "V6"], labels: ["aal", "mal"], view: [0.85, 0.12, 0.6] },
  { title: "手足の電極", text: "右手 赤・左手 黄・左足 緑・右足 黒（右足はアース）。手首と足首に。手足の 3 つの電極の組み合わせから、I・II・III・aVR・aVL・aVF の 6 つの誘導ができる。", show: ["V1", "V2", "V3", "V4", "V5", "V6", "R", "L", "F", "N"], view: [0, 0.05, 1], whole: true },
  { title: "胸の誘導が見る向き", text: "胸の誘導は、心室の真ん中から電極へ向かう向きで心臓を見る（水平面）。V1・V2 は中隔と右心室側、V3・V4 は前壁、V5・V6 は左心室の側壁の近く。この向きに電気が向かうと上向きの波になる。", show: ["V1", "V2", "V3", "V4", "V5", "V6"], view: [0.05, 1, 0.35], axes: true },
];

async function electrodeScene(ctx: AppContext, player: Player): Promise<void> {
  const { viewer, panel } = ctx;
  ctx.hint("読み込み中…");
  const [electrodes, parts] = await Promise.all([loadElectrodes(), chestParts(ctx)]);
  if (ctx.signal.aborted) return;
  ctx.hint("");
  const root = new THREE.Group();
  const chest = new THREE.Group();
  const limbs = new THREE.Group();
  const lines = new THREE.Group();
  root.add(chest, limbs, lines);
  const discs = new Map<ElectrodeKey, THREE.Mesh>();
  for (const key of Object.keys(ELECTRODES) as ElectrodeKey[]) {
    const at = electrodes.electrodes[key];
    const disc = electrodeDisc(at, ELECTRODES[key].color, outwardOf(key, at, electrodes));
    disc.scale.setScalar(key === "R" || key === "L" || key === "F" || key === "N" ? 1.6 : 1);
    (key.startsWith("V") ? chest : limbs).add(disc);
    discs.set(key, disc);
  }
  // 胸の札の目安（胸骨・肋骨の箱）
  const frameBall = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 6), new THREE.MeshBasicMaterial({ visible: false }));
  frameBall.position.set(0.03, 1.22, 0.14);
  chest.add(frameBall);
  viewer.setSchematic(root);

  const lineMaterial = marker(LEAD_COLOR, 0.8);
  // 鎖骨中線は鎖骨から、腋窩線はわきの高さ（V4 の 12 cm 上）から下ろす
  const v4y = electrodes.electrodes.V4[1];
  const heights = { top: electrodes.landmarks.sternalAngle[1] + 0.05, axilla: v4y + 0.12, bottom: v4y - 0.05 };
  const vertical = (x: number, z: number, top = heights.top): THREE.Mesh => rod([x, top, z], [x, heights.bottom, z], 0.0007, lineMaterial);
  const labelAt: Record<NonNullable<ElectrodeStep["labels"]>[number], [string, Vec3]> = {
    angle: ["胸骨角", [electrodes.landmarks.sternalAngle[0] - 0.03, electrodes.landmarks.sternalAngle[1], electrodes.landmarks.sternalAngle[2]]],
    ics2: ["第2肋間", electrodes.ics["2"]],
    ics3: ["第3肋間", electrodes.ics["3"]],
    ics4: ["第4肋間", electrodes.ics["4"]],
    ics5: ["第5肋間", electrodes.landmarks.intercostal5],
    mcl: ["鎖骨中線", [electrodes.landmarks.midclavicular, heights.top, electrodes.electrodes.V4[2]]],
    aal: ["前腋窩線", [electrodes.electrodes.V5[0], heights.axilla, electrodes.electrodes.V5[2]]],
    mal: ["中腋窩線", [electrodes.electrodes.V6[0], heights.axilla, electrodes.electrodes.V6[2]]],
  };

  let index = 0;
  const stepList = h("ol", { class: "motion-steps" });
  const title = h("strong", { class: "motion-now-name" });
  const text = h("p", { class: "motion-now-note" });
  const prev = h("button", { class: "ghost-button", type: "button", onClick: () => go(index - 1) }, "‹ 前へ") as HTMLButtonElement;
  const next = h("button", { class: "primary", type: "button", onClick: () => go(index + 1) }, "次へ ›") as HTMLButtonElement;
  const go = (i: number) => {
    index = Math.max(0, Math.min(ELECTRODE_STEPS.length - 1, i));
    const step = ELECTRODE_STEPS[index];
    title.textContent = `${index + 1}. ${step.title}`;
    text.textContent = step.text;
    prev.disabled = index === 0;
    next.disabled = index === ELECTRODE_STEPS.length - 1;
    [...stepList.children].forEach((li, k) => li.classList.toggle("on", k === index));
    // 骨: 胸の骨はふつうの骨の色、この段階で見る骨はだいだい色
    const highlight = [...(step.ribs ?? []).flatMap((r) => electrodes.ribs[String(r)] ?? []), ...elementsOf(ctx, step.bones ?? [])];
    const colors: Record<string, string> = { ...parts.colors, ...Object.fromEntries(highlight.map((e) => [e, HIGHLIGHT])) };
    viewer.setStage({ solid: parts.bones, glass: step.axes ? parts.walls : [], ghost: step.axes ? [] : parts.walls, glow: step.axes ? [...parts.conduction.values()].flat() : [], colors, glassStrength: 0.6, body: true });
    for (const [key, disc] of discs) disc.visible = step.show.includes(key);
    for (const child of [...lines.children]) {
      lines.remove(child);
      (child as THREE.Mesh).geometry.dispose();
    }
    const list: { text: string; at: Vec3; kind: string; color?: string }[] = [];
    for (const key of step.show) list.push({ text: ELECTRODES[key].ja, at: electrodes.electrodes[key], kind: "electrode", color: ELECTRODES[key].color });
    for (const label of step.labels ?? []) {
      const [name, at] = labelAt[label];
      list.push({ text: name, at, kind: "landmark" });
      if (label === "mcl") lines.add(vertical(electrodes.landmarks.midclavicular, electrodes.electrodes.V4[2] + 0.002));
      if (label === "aal") lines.add(vertical(electrodes.electrodes.V5[0], electrodes.electrodes.V5[2] + 0.002, heights.axilla));
      if (label === "mal") lines.add(vertical(electrodes.electrodes.V6[0] + 0.002, electrodes.electrodes.V6[2], heights.axilla));
    }
    if (step.axes) for (const key of CHEST_LEADS) lines.add(rod(electrodes.center, electrodes.electrodes[key as "V1"], 0.0009, marker(ELECTRODES[key as "V1"].color, 0.85)));
    placeTags(ctx, root, list);
    viewer.frameSchematic(step.view, step.whole ? 1 : 1.25, step.whole ? root : chest);
  };
  stepList.append(...ELECTRODE_STEPS.map((step, i) => h("li", {}, h("button", { class: "ecg-step-link", type: "button", onClick: () => go(i) }, step.title))));

  panel.replaceChildren(
    h("div", { class: "motion-head" }, h("h2", {}, "電極の貼り方"), h("span", { class: "muted", lang: "en" }, "12-lead ECG electrode placement")),
    h("section", { class: "motion-goals", "aria-label": "この画面で学ぶこと" }, h("h3", {}, "この画面で学ぶこと"), h("ol", {},
      h("li", {}, "胸骨角から肋間を数え、V1〜V6 を骨の目印で貼る位置が言える"),
      h("li", {}, "手足の 4 つの電極の色と場所が言える"),
      h("li", {}, "胸の誘導が、心臓をどの向きから見ているかが分かる"))),
    h("p", { class: "motion-lead" }, "アプリの骨格の肋骨・胸骨・鎖骨から、教科書の決まりどおりに求めた位置に電極を貼っていきます。だいだい色が、その段階で触れて数える骨です。"),
    h("div", { class: "motion-now" }, title, text, h("div", { class: "nav-row" }, prev, next)),
    h("h3", { class: "list-title" }, "手順"),
    stepList,
    h("h3", { class: "list-title" }, "電極の色と場所"),
    h("dl", { class: "motion-facts ecg-electrode-list" }, ...(Object.keys(ELECTRODES) as ElectrodeKey[]).flatMap((key) => [
      h("dt", {}, h("i", { class: "ecg-dot", style: `--dot:${ELECTRODES[key].color}` }), `${ELECTRODES[key].ja}（${ELECTRODES[key].colorJa}）`),
      h("dd", {}, ELECTRODES[key].place),
    ])),
    h("h3", { class: "list-title" }, "覚えること"),
    h("ul", { class: "motion-points" }, ...ELECTRODE_POINTS.map((point) => h("li", {}, point))),
    h("h3", { class: "list-title" }, "確かめる"),
    motionCheck(ctx, { make: (rng) => electrodeQuestion(rng), show: () => {}, mask: () => {}, intro: "電極を貼る所と、手足の電極の色を問います（5問）。" }),
    h("h3", { class: "list-title" }, "関係する語"),
    relatedTerms(["sternal-angle", "manubrium", "body-of-sternum", "second-rib", "fourth-rib", "fifth-rib", "clavicle", "costal-cartilages"]),
    h("div", { class: "nav-row" }, h("a", { class: "ghost-button", href: "#/ecg" }, "‹ 心電図モニター"), h("a", { class: "ghost-button", href: "#/ecg/vector" }, "心臓の電気の向き ›")),
    credit(),
  );
  void player;
  go(0);
}

// ---------------------------------------------------------------- 見本（実際の 12誘導）

/** 並べ方の初め: 欄が広ければふつうの並べ方、狭ければ縦に1列 */
function defaultLayout(ctx: AppContext): PaperLayout {
  return remembered.layout ?? (ctx.panel.clientWidth >= 620 ? "grid" : "stack");
}

/** 縦に1列のときの時間の窓: 代表と同じ形の拍が P 波から見えるように */
function stackWindow(record: EcgRecord): number {
  const beat = record.beats.find(([r, kind]) => kind === 0 && r > 0.6 && r < 7) ?? record.beats.find(([r]) => r > 0.6 && r < 7);
  return beat ? Math.max(0, beat[0] - 0.5) : 0;
}

/** 心電図の紙（並べ方の切り替えつき）。marks を出すかは setMarks で */
function ecgView(ctx: AppContext, record: EcgRecord, example: EcgExample | null, options: { marks: boolean; layout?: PaperLayout }): { element: HTMLElement; setMarks: (on: boolean) => void } {
  const box = h("div", { class: "ecg-view" });
  let layout = options.layout ?? defaultLayout(ctx);
  let marksOn = options.marks;
  let setters: ((on: boolean) => void)[] = [];
  const label = (text: string) => fillMeasures(text, record.measures as unknown as Record<string, number | null>);
  const render = () => {
    const common = { record, marks: example?.marks ?? [], rhythmLead: example?.rhythmLead, showRR: example?.showRR, label };
    setters = [];
    if (layout === "grid") {
      const paper = ecgPaper({ ...common, layout: "grid" });
      setters.push(paper.setMarks);
      box.replaceChildren(paperBox(paper, ctx.panel.clientWidth >= 620 ? "fit" : 3, "紙を押すと 2 点の間の時間を測れます"));
    } else {
      const from = stackWindow(record);
      const paper = ecgPaper({ ...common, layout: "stack", from, seconds: 2.5 });
      const rhythm = ecgPaper({ ...common, layout: "grid", rhythmOnly: true, from: 0, seconds: 10 });
      setters.push(paper.setMarks, rhythm.setMarks);
      box.replaceChildren(
        paperBox(paper, "fit", `${from.toFixed(1)}〜${(from + 2.5).toFixed(1)} 秒の 12誘導`),
        h("p", { class: "home-note" }, `長い記録（${example?.rhythmLead ?? "II"}・10 秒。横に動かせます）`),
        paperBox(rhythm, 3, "紙を押すと 2 点の間の時間を測れます"),
      );
    }
    for (const set of setters) set(marksOn);
  };
  render();
  const element = h("div", {},
    h("div", { class: "motion-switch" }, segmented<PaperLayout>("並べ方", [{ value: "grid", label: "ふつう（3段×4列）" }, { value: "stack", label: "縦に1列" }], layout, (value) => {
      layout = value;
      remembered.layout = value;
      render();
    })),
    box,
  );
  return { element, setMarks: (on) => { marksOn = on; for (const set of setters) set(on); } };
}

function measuresBox(record: EcgRecord, example: EcgExample): HTMLElement {
  const m = record.measures;
  const key = new Set(example.key ?? []);
  const row = (id: string, name: string, value: string, normal: string) => [
    h("dt", { class: key.has(id as never) ? "key" : "" }, name),
    h("dd", { class: key.has(id as never) ? "key" : "" }, value, h("span", { class: "muted" }, `　正常 ${normal}`)),
  ];
  const ms = (v: number | null, none = "—") => (v === null ? none : `${Math.round(v)} ms（${(v / 1000).toFixed(2)} 秒）`);
  return h("dl", { class: "motion-facts ecg-measures" },
    ...row("hr", "心拍数", m.hr === null ? "—" : `${Math.round(m.hr)} /分`, "60〜100 /分"),
    ...(example.key?.includes("atrial") && m.atrial !== null ? row("atrial", "心房の拍数", `${Math.round(m.atrial)} /分`, "心拍数と同じ") : []),
    ...row("pr", "PQ 時間", ms(m.pr, "—（測れない）"), "120〜200 ms"),
    ...row("qrs", "QRS 幅", ms(m.qrs), "100 ms 以下"),
    ...row("qtc", "QTc（Bazett）", ms(m.qtc), "およそ 440 ms 以下"),
    ...row("axis", "電気軸", m.axis === null ? "—" : `${Math.round(m.axis)}°（${axisName(m.axis)}）`, "−30°〜＋90°"),
  );
}

async function exampleScreen(ctx: AppContext, example: EcgExample): Promise<void> {
  const player = new Player(ctx);
  ctx.signal.addEventListener("abort", () => player.stop(), { once: true });
  ctx.fold("3Dで見る：心臓のどこの話か");
  ctx.hint("読み込み中…");
  const record = await loadEcgRecord(example.id);
  if (ctx.signal.aborted) return;
  ctx.hint("");
  // 3D: 心臓を透かし、この見本の場所（刺激伝導系・冠動脈・部屋）を光らせる
  void chestParts(ctx, ["cardiovascular"]).then((parts) => {
    if (ctx.signal.aborted) return;
    const highlight = elementsOf(ctx, example.where.highlight);
    const nodes = new Set([...parts.conduction.values()].flat());
    const colors: Record<string, string> = { ...parts.colors, ...Object.fromEntries(highlight.map((e) => [e, HIGHLIGHT])) };
    for (const e of nodes) if (!highlight.includes(e)) colors[e] = "#c99a00";
    const wallsHighlighted = highlight.filter((e) => !nodes.has(e));
    ctx.viewer.setStage({
      solid: [...wallsHighlighted],
      glass: parts.walls.filter((e) => !wallsHighlighted.includes(e)),
      ghost: parts.coronary.filter((e) => !wallsHighlighted.includes(e)),
      glow: [...nodes],
      colors, glassStrength: 0.6, body: false,
    });
    ctx.viewer.frameStage([0.1, 0.1, 1], parts.walls, 0.75);
  });

  const view = ecgView(ctx, record, example, { marks: true });
  const label = (text: string) => fillMeasures(text, record.measures as unknown as Record<string, number | null>);
  const group = ECG_GROUPS.find((g) => g.id === example.group);
  const list = ECG_EXAMPLES;
  const i = list.indexOf(example);
  const live = liveSpecById.get(example.id);
  const screen = levelScreen();
  screen.root.append(
    h("div", { class: "motion-head" }, h("h2", {}, example.ja), h("span", { class: "muted", lang: "en" }, example.en)),
    screen.switcher,
    h("p", { class: "ecg-group-chip muted" }, group?.ja ?? ""),
    h("p", { class: "motion-lead" }, live?.plain ?? example.lead),
    h("div", { class: "nav-row ecg-monitor-link" }, h("a", { class: "primary", href: `#/ecg/monitor/${example.id}` }, "▶ モニターで動かして見る")),
    view.element,
    toggle("「ここを見る」の印を出す", true, (on) => view.setMarks(on)),
    h("h3", { class: "list-title" }, "読み方（ここを見る）"),
    h("ul", { class: "motion-points" }, ...example.look.map((line) => h("li", {}, label(line)))),
    detailOnly(
      h("h3", { class: "list-title" }, record.measures.by === "app" ? "計測値（このアプリで計測）" : "計測値（自動解析）"),
      measuresBox(record, example),
      h("p", { class: "home-note" }, "色の付いた値が、この見本で見る所です。実際の患者さんの記録なので、ほかの値が正常の外にあることもあります（脚ブロックや WPW 症候群では QRS が広い分 QT も長くなるなど）。"),
      h("h3", { class: "list-title" }, "心臓のどこの話か"),
      h("p", {}, example.where.text),
      relatedTerms(example.where.terms),
      h("div", { class: "nav-row" },
        example.vector ? h("a", { class: "ghost-button", href: `#/ecg/vector/${example.id}` }, "電気の向きを3Dで見る ›") : "",
        ["normal", "first-degree-av-block", "complete-av-block", "rbbb", "lbbb", "lafb", "wpw"].includes(example.id) ? h("a", { class: "ghost-button", href: "#/motions/conduction" }, "刺激伝導系の動き ›") : ""),
    ),
    h("h3", { class: "list-title" }, "覚えること"),
    h("ul", { class: "motion-points" }, ...example.points.map((point) => h("li", {}, point))),
    h("div", { class: "nav-row ecg-prevnext" },
      i > 0 ? h("a", { class: "ghost-button", href: `#/ecg/${list[i - 1].id}` }, `‹ ${list[i - 1].ja}`) : "",
      i + 1 < list.length ? h("a", { class: "ghost-button", href: `#/ecg/${list[i + 1].id}` }, `${list[i + 1].ja} ›`) : ""),
    h("div", { class: "nav-row" }, h("a", { class: "ghost-button", href: "#/ecg/examples" }, "見本の一覧 ›"), h("a", { class: "ghost-button", href: "#/ecg/quiz" }, "読む練習 ›")),
    credit(record.source.ningbo
      ? `この記録は Chapman・紹興・寧波の 12誘導データベースの ${record.source.ningbo}（判定 ${Object.keys(record.source.codes).join("・")}）。`
      : `この記録は PTB-XL の ${record.source.ptbxl} 番（判定 ${Object.keys(record.source.codes).join("・")}）。`),
  );
  ctx.panel.replaceChildren(screen.root);
}

// ---------------------------------------------------------------- 読む練習

const QUIZ_COUNT = 10;

async function quizScreen(ctx: AppContext): Promise<void> {
  ctx.fold(true);
  void ctx.viewer.show({ systems: ["skeletal"], body: true });
  ctx.viewer.overview();
  let seed = (Date.now() % 2147483646) + 1;
  const rng: Rng = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  const box = h("div", { class: "ecg-quiz" });
  const intro = () => box.replaceChildren(
    h("p", { class: "muted" }, `見本の実際の 12誘導を出すので、名前を4択で答えます（${QUIZ_COUNT}問）。答えると、どこを見ればよかったかの印と読み方が出ます。`),
    h("button", { class: "primary", type: "button", onClick: () => void ask(0, 0, new Set()) }, `${QUIZ_COUNT}問に挑戦`),
  );
  // 見本を開いて「‹」で戻ったときは、続きの問いから（docs/元の項目へ戻る.md）
  type Kept = { index: number; right: number; seen: Set<string> };
  let now: Kept | undefined;
  ctx.keep(() => now);
  const kept = ctx.kept as Kept | undefined;
  const ask = async (index: number, right: number, seen: Set<string>) => {
    now = { index, right, seen: new Set(seen) };
    const { example, question } = exampleQuestion(rng, seen);
    seen.add(example.id);
    box.replaceChildren(h("p", { class: "muted" }, "読み込み中…"));
    const record = await loadEcgRecord(example.id);
    if (ctx.signal.aborted) return;
    const view = ecgView(ctx, record, example, { marks: false });
    const feedback = h("div", { class: "motion-check-feedback", "aria-live": "polite" });
    const buttons = question.choices.map((choice, k) => h("button", {
      class: "choice long", type: "button",
      onClick: () => {
        const ok = k === question.answer;
        for (const [j, button] of buttons.entries()) {
          (button as HTMLButtonElement).disabled = true;
          button.classList.toggle("right", j === question.answer);
          button.classList.toggle("wrong", j === k && !ok);
        }
        view.setMarks(true);
        const score = right + (ok ? 1 : 0);
        const done = index + 1 >= QUIZ_COUNT;
        now = { index: index + 1, right: score, seen: new Set(seen) };
        feedback.replaceChildren(
          h("p", { class: ok ? "motion-check-ok" : "motion-check-ng" }, ok ? "✓ 正解" : `✕ 正解は「${example.ja}」`),
          h("ul", { class: "motion-points" }, ...example.look.map((line) => h("li", {}, fillMeasures(line, record.measures as unknown as Record<string, number | null>)))),
          h("p", {}, h("a", { href: `#/ecg/${example.id}` }, `${example.ja}の見本を開く ›`)),
          done
            ? h("div", { class: "motion-check-end" },
              h("p", {}, h("b", {}, `${QUIZ_COUNT}問中 ${score}問 正解`)),
              h("button", { class: "ghost-button", type: "button", onClick: () => void ask(0, 0, new Set()) }, "もう一度"),
              h("button", { class: "ghost-button", type: "button", onClick: intro }, "終える"))
            : h("button", { class: "primary", type: "button", onClick: () => void ask(index + 1, score, seen) }, "次の問題"),
        );
      },
    }, choice));
    box.replaceChildren(
      h("p", { class: "motion-check-count muted" }, `${index + 1} / ${QUIZ_COUNT}`),
      h("p", { class: "prompt" }, question.prompt),
      view.element,
      h("div", { class: "choices" }, ...buttons),
      feedback,
    );
  };
  ctx.panel.replaceChildren(
    h("div", { class: "motion-head" }, h("h2", {}, "心電図を読む練習"), h("span", { class: "muted", lang: "en" }, "ECG reading quiz")),
    box,
    h("div", { class: "nav-row" }, h("a", { class: "ghost-button", href: "#/ecg/examples" }, "見本の一覧 ›"), h("a", { class: "ghost-button", href: "#/ecg" }, "心電図モニター ›")),
    credit(),
  );
  if (!kept) intro();
  else if (kept.index < QUIZ_COUNT) void ask(kept.index, kept.right, kept.seen);
  else {
    now = kept;
    box.replaceChildren(h("div", { class: "motion-check-end" },
      h("p", {}, h("b", {}, `${QUIZ_COUNT}問中 ${kept.right}問 正解`)),
      h("button", { class: "ghost-button", type: "button", onClick: () => void ask(0, 0, new Set()) }, "もう一度"),
      h("button", { class: "ghost-button", type: "button", onClick: () => { now = undefined; intro(); } }, "終える")));
  }
}
