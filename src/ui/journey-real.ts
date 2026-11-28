import * as THREE from "three";
import { termById } from "../content";
import type { Journey } from "../journeys";
import {
  bodyClock, loadRealJourney, motionAt, pointOn, realSegments, speedAt, speedContext, speedText,
  type RealJourneyData, type RealSegment, type SpeedContext,
} from "../journey-real";
import type { Vec3 } from "../landmarks";
import { loadMotionData, type CardiacCycle, type HeartData } from "../motions";
import { shortestRoute } from "../motion-models/route";
import type { AppContext } from "./context";
import type { World } from "./journey";
import { placeTags } from "./motion-models";
import { beatingHeart, BLUE, colorsOf, elementsOf, Player, RED } from "./motions";

/**
 * からだの旅の「実際の形」（docs/普段使い.md「からだの旅の実際の形」）。アプリの3Dの体の中の、本物の血管・消化管・神経の中心線
 * （src/journey-real.ts・public/journeys/<旅>.json）の上を、旅をするものが本当の速さ（血液は ADAN56 の流速、食べ物はとどまる時間、
 * 信号は伝導速度）で進む。カメラは旅をするものについていく
 */

interface RealScene {
  systems: string[];
  /** 透かして見せる語（道になる血管・管・神経） */
  glass: string[];
  /** ごく薄く見せる語（まわりの臓器） */
  ghost: string[];
  /** ふだんの色で見せる語 */
  solid?: string[];
  /** 語ごとの色（無ければ図鑑の色） */
  colors?: Record<string, string>;
  /** 札: 区間の終わり（at）か語の中心（term）に。stop はその所 */
  tags: { text: string; segment?: string; along?: number; term?: string; side?: -1 | 1; stop?: string; kind: "organ" | "vessel" | "note" }[];
  /** 見る所: 名前・向き・入れる語（無ければ全身） */
  views: { label: string; from: Vec3; terms?: string[]; side?: -1 | 1; zoom?: number }[];
  /** 旅をするものに寄るときの半径（m）。区間ごとに変えるときは nearBy */
  near: number;
  nearBy?: Record<string, number>;
  /** 区間ごとに見る向き（無ければ今の向きのまま） */
  fromBy?: Record<string, Vec3>;
  /** 語の色が無いときの色 */
  tint?: string;
  /** 体の中の時間の言い方（{time} に時間） */
  clock: string;
  traveler: string;
  /** 粒の大きさ（m） */
  dot: number;
  /** 帯に出す速さの言い方 */
  rate: "flow" | "conduction" | "time";
}

const HEART_TERMS = ["right-atrium", "right-ventricle", "left-atrium", "left-ventricle"];
const BLOOD_VESSELS = [
  "ascending-aorta", "aortic-arch", "thoracic-aorta", "abdominal-aorta", "brachiocephalic-trunk", "common-carotid-artery", "internal-carotid-artery", "middle-cerebral-artery",
  "subclavian-artery", "axillary-artery", "brachial-artery", "radial-artery", "superior-mesenteric-artery", "renal-artery",
  "common-iliac-artery", "external-iliac-artery", "femoral-artery", "popliteal-artery", "posterior-tibial-artery",
  "pulmonary-trunk", "right-pulmonary-artery", "left-pulmonary-artery", "lateral-basal-segmental-artery", "anterior-segmental-artery",
  "superior-basal-vein", "anterior-vein-of-lung", "superior-pulmonary-vein", "inferior-pulmonary-vein",
  "superior-vena-cava", "inferior-vena-cava", "brachiocephalic-vein", "internal-jugular-vein", "subclavian-vein", "axillary-vein", "brachial-veins", "radial-veins",
  "superior-sagittal-sinus", "transverse-sinus", "sigmoid-sinus",
  "renal-vein", "common-iliac-vein", "external-iliac-vein", "femoral-vein", "popliteal-vein", "posterior-tibial-veins",
  "hepatic-portal-vein", "hepatic-veins", "superior-mesenteric-vein",
];

export const REAL_SCENES: Partial<Record<Journey["id"], RealScene>> = {
  blood: {
    systems: ["cardiovascular", "respiratory", "digestive", "urogenital", "nervous"],
    glass: BLOOD_VESSELS,
    ghost: ["lung", "liver", "kidney", "jejunum", "ileum", "cerebrum"],
    traveler: "#ffe14d",
    dot: 0.0022,
    near: 0.11,
    clock: "体の中で {time}",
    rate: "flow",
    tags: [
      { text: "右心房", segment: "ra", stop: "ra", kind: "note" },
      { text: "右心室", segment: "rv", stop: "rv", kind: "note" },
      { text: "左心房", segment: "la", stop: "la", kind: "note" },
      { text: "左心室", segment: "lv", stop: "lv", kind: "note" },
      { text: "肺動脈幹", segment: "pt", stop: "pt", kind: "vessel" },
      { text: "大動脈弓", segment: "aorta", stop: "arch", kind: "vessel" },
      { text: "右肺", segment: "r-lung-c", along: 0.5, stop: "r-lung", kind: "organ" },
      { text: "左肺", segment: "l-lung-c", along: 0.5, stop: "l-lung", kind: "organ" },
      { text: "脳", segment: "head-c", along: 0.5, stop: "brain", kind: "organ" },
      { text: "右手", segment: "r-arm-c", along: 0.5, stop: "r-arm", kind: "organ" },
      { text: "左手", segment: "l-arm-c", along: 0.5, stop: "l-arm", kind: "organ" },
      { text: "小腸", segment: "gut-c", along: 0.5, stop: "gut", kind: "organ" },
      { text: "肝臓", segment: "liver-c", along: 0.5, stop: "liver", kind: "organ" },
      { text: "右の腎臓", segment: "r-kidney-c", along: 0.5, stop: "r-kidney", kind: "organ" },
      { text: "左の腎臓", segment: "l-kidney-c", along: 0.5, stop: "l-kidney", kind: "organ" },
      { text: "右足", segment: "r-leg-c", along: 0.5, stop: "r-leg", kind: "organ" },
      { text: "左足", segment: "l-leg-c", along: 0.5, stop: "l-leg", kind: "organ" },
      { text: "腹大動脈", segment: "aorta-1", along: 0.5, stop: "abd", kind: "vessel" },
      { text: "総腸骨動脈の分かれ目", segment: "aorta-3", stop: "iliac", kind: "vessel" },
    ],
    views: [
      { label: "全身", from: [0, 0, 1] },
      { label: "胸（心臓と肺）", from: [0.15, 0.05, 1], terms: ["lung", ...HEART_TERMS], zoom: 1.1 },
      { label: "心臓", from: [0.25, 0.05, 1], terms: HEART_TERMS, zoom: 1.2 },
    ],
  },
  food: {
    systems: ["digestive", "respiratory", "urogenital"],
    glass: ["oral-cavity", "pharynx", "esophagus", "stomach", "duodenum", "jejunum", "ileum", "cecum", "appendix", "ascending-colon", "transverse-colon",
      "descending-colon", "sigmoid-colon", "rectum", "bile-duct", "cystic-duct", "pancreatic-duct", "trachea", "larynx", "main-bronchus", "nasal-cavity"],
    ghost: ["liver", "gallbladder", "pancreas", "lung", "tongue", "external-anal-sphincter"],
    traveler: "#ffcf4a",
    dot: 0.0026,
    tint: "#e59f8f",
    colors: { "ascending-colon": "#d69a6a", "transverse-colon": "#d69a6a", "descending-colon": "#d69a6a", "sigmoid-colon": "#d69a6a", rectum: "#d69a6a", cecum: "#d69a6a", appendix: "#d69a6a",
      trachea: "#8fc1ec", larynx: "#8fc1ec", "main-bronchus": "#8fc1ec", "nasal-cavity": "#8fc1ec", "bile-duct": "#5f9a4a", "cystic-duct": "#5f9a4a", "pancreatic-duct": "#d9a93a" },
    fromBy: { mouth: [1, 0.1, 0.35], pharynx: [1, 0.1, 0.35], esophagus: [1, 0.1, 0.5], trachea: [1, 0.1, 0.5], nasal: [1, 0.1, 0.35] },
    near: 0.13,
    nearBy: { mouth: 0.07, pharynx: 0.06, esophagus: 0.1, trachea: 0.08, nasal: 0.06, bile: 0.07, "pancreatic-duct": 0.07, duodenum: 0.08, "duodenum-2": 0.08, cecum: 0.08, appendix: 0.07, anal: 0.07 },
    clock: "食べてから {time}",
    rate: "time",
    tags: [
      { text: "口腔", segment: "mouth", along: 0.3, stop: "mouth", kind: "organ" },
      { text: "咽頭", segment: "pharynx", stop: "pharynx", kind: "organ" },
      { text: "気管", segment: "trachea", along: 0.6, stop: "lungs", kind: "vessel" },
      { text: "鼻腔", segment: "nasal", stop: "nasal", kind: "organ" },
      { text: "食道", segment: "esophagus", along: 0.5, stop: "esophagus", kind: "organ" },
      { text: "胃", segment: "stomach", along: 0.45, stop: "stomach", kind: "organ" },
      { text: "十二指腸", segment: "duodenum", stop: "duodenum", kind: "organ" },
      { text: "胆嚢", segment: "bile", stop: "gallbladder", kind: "organ" },
      { text: "膵臓", segment: "pancreatic-duct", along: 0.7, stop: "pancreas", kind: "organ" },
      { text: "空腸", segment: "jejunum", along: 0.3, stop: "jejunum", kind: "organ" },
      { text: "回腸", segment: "ileum", along: 0.7, stop: "ileum", kind: "organ" },
      { text: "盲腸", segment: "cecum", stop: "cecum", kind: "organ" },
      { text: "虫垂", segment: "appendix", stop: "appendix", kind: "organ" },
      { text: "上行結腸", segment: "ascending", along: 0.5, stop: "ascending", kind: "organ" },
      { text: "横行結腸", segment: "transverse", along: 0.5, stop: "transverse", kind: "organ" },
      { text: "下行結腸", segment: "descending", along: 0.5, stop: "descending", kind: "organ" },
      { text: "S状結腸", segment: "sigmoid", along: 0.5, stop: "sigmoid", kind: "organ" },
      { text: "直腸", segment: "rectum", along: 0.5, stop: "rectum", kind: "organ" },
      { text: "肛門", segment: "anal", stop: "anus", kind: "organ" },
    ],
    views: [
      { label: "全身", from: [0, 0, 1] },
      { label: "口と咽頭", from: [1, 0.1, 0.3], terms: ["oral-cavity", "pharynx", "larynx", "nasal-cavity"], zoom: 1 },
      { label: "腹", from: [0.15, 0.08, 1], terms: ["stomach", "jejunum", "ileum", "ascending-colon", "transverse-colon", "descending-colon", "sigmoid-colon"], zoom: 1 },
    ],
  },
  pain: {
    systems: ["nervous", "skeletal"],
    glass: ["median-nerve", "brachial-plexus", "spinal-ganglion", "posterior-root", "anterior-root", "cuneate-fasciculus", "lateral-spinothalamic-tract", "posterior-horn", "anterior-horn",
      "thalamus", "postcentral-gyrus", "precentral-gyrus"],
    ghost: ["spinal-cord", "cerebrum", "cerebellum", "medulla-oblongata", "pons", "midbrain", "cervical-vertebrae", "skull"],
    colors: { "postcentral-gyrus": "#f0a23a", "precentral-gyrus": "#7d8fdc", thalamus: "#c89ad6", "lateral-spinothalamic-tract": "#ff8a3d", "cuneate-fasciculus": "#7ac7ff", "posterior-horn": "#b9b2a6", "anterior-horn": "#b9b2a6" },
    tint: "#e8c35a",
    fromBy: { horn: [-0.35, 0.35, -1], stt: [-0.35, 0.3, -1], dc: [-0.35, 0.3, -1], reflex: [-0.6, 0.3, 1], nucleus: [-0.5, 0.2, -1], ml: [-0.5, 0.2, -1], "stt-thal": [1, 0.2, 0.25], "ml-thal": [1, 0.2, 0.25], thalamus: [1, 0.3, 0.3], cortex: [1, 0.35, 0.3], motor: [1, 0.35, 0.3], "stt-cb": [0.6, 0.1, -1], "ml-cb": [0.6, 0.1, -1] },
    traveler: "#fff4b8",
    dot: 0.0016,
    near: 0.05,
    nearBy: { skin: 0.08, median: 0.14, reflex: 0.1, cortex: 0.07, motor: 0.07, "stt-cb": 0.06, "ml-cb": 0.06 },
    clock: "指先から {time}",
    rate: "conduction",
    tags: [
      { text: "人差し指", segment: "skin", stop: "finger", kind: "organ" },
      { text: "正中神経", segment: "median", along: 0.35, stop: "median", kind: "vessel" },
      { text: "脊髄神経節", segment: "posterior-root", along: 0.2, stop: "root", kind: "vessel" },
      { text: "後角", segment: "horn", stop: "horn", kind: "vessel" },
      { text: "外側脊髄視床路", segment: "stt", along: 0.5, stop: "stt", kind: "vessel" },
      { text: "後索", segment: "dc", along: 0.5, stop: "dc", kind: "vessel" },
      { text: "楔状束核", segment: "nucleus", stop: "nucleus", kind: "note" },
      { text: "内側毛帯", segment: "ml-thal", along: 0.4, stop: "ml", kind: "vessel" },
      { text: "視床", segment: "thalamus", stop: "thalamus", kind: "organ" },
      { text: "中心後回", segment: "cortex", stop: "cortex", kind: "organ" },
      { text: "中心前回", segment: "motor", stop: "motor", kind: "organ" },
      { text: "小脳", segment: "cerebellum", stop: "cerebellum", kind: "organ" },
      { text: "前角 → 筋", segment: "reflex", along: 0.1, stop: "reflex", kind: "note" },
    ],
    views: [
      { label: "全体", from: [0.35, 0.12, 1] },
      { label: "脊髄（腕の神経が入る高さ）", from: [0.45, 0.35, -0.85], terms: ["spinal-ganglion", "posterior-root", "cuneate-fasciculus"], zoom: 4 },
      { label: "脳", from: [0.8, 0.15, 0.6], terms: ["thalamus", "postcentral-gyrus", "medulla-oblongata"], zoom: 1 },
    ],
  },
};

/** 札の位置（区間の点か、語の部品の中心） */
function tagPoint(ctx: AppContext, segments: Map<string, RealSegment>, t: RealScene["tags"][number]): Vec3 | null {
  if (t.segment) {
    const segment = segments.get(t.segment);
    if (!segment) return null;
    return pointOn(segment, segment.line.length * (t.along ?? 1), [0, 0, 0]);
  }
  if (t.term) {
    const elements = elementsOf(ctx, [t.term]).filter((e) => !t.side || (ctx.viewer.sideOf(e) ?? 0) * t.side > 0 || ctx.viewer.sideOf(e) === 0);
    return ctx.viewer.partCenter(elements);
  }
  return null;
}

/** 区間の速さの平均（体の中、m/s）。飛ばしたときに体の中の時間を見積もる */
function meanBodySpeed(speed: SpeedContext, segment: RealSegment, s: number): number {
  let sum = 0;
  const n = 24;
  for (let i = 0; i < n; i++) sum += motionAt(speed, segment, s, (i / n) * (speed.cycle?.period ?? speed.data.period ?? 1)).body;
  return sum / n;
}

export async function realWorld(ctx: AppContext, player: Player, journey: Journey, mission: string, follow: () => boolean): Promise<World | null> {
  const scene = REAL_SCENES[journey.id];
  if (!scene) return null;
  const { viewer } = ctx;
  ctx.hint("読み込み中…");
  const blood = journey.id === "blood";
  const [data, cycle, heart] = await Promise.all([
    loadRealJourney(journey.id),
    blood ? loadMotionData<CardiacCycle>("cardiac-cycle") : Promise.resolve(undefined),
    blood ? loadMotionData<HeartData>("heart") : Promise.resolve(undefined),
    viewer.show({ systems: scene.systems, body: true }),
  ]) as [RealJourneyData, CardiacCycle | undefined, HeartData | undefined, void];
  if (ctx.signal.aborted) return null;
  ctx.hint("");
  const segments = realSegments(data);
  const speed = speedContext(data, cycle, mission);

  // 場面: 道の血管・管・神経を透かし、まわりの臓器はごく薄く
  const beat = blood && heart ? beatingHeart(ctx, heart) : null;
  const glass = [...elementsOf(ctx, scene.glass), ...(beat?.walls ?? [])];
  const ghost = elementsOf(ctx, scene.ghost);
  const colors: Record<string, string> = {
    ...colorsOf(ctx, Object.fromEntries(scene.glass.map((id) => [id, scene.tint ?? termById.get(id)?.color ?? (/vein|sinus|vena/.test(id) ? BLUE : RED)]))),
    ...colorsOf(ctx, scene.colors ?? {}),
  };
  viewer.setSection(null);
  viewer.setStage({ solid: [...(beat?.valves ?? []), ...elementsOf(ctx, scene.solid ?? [])], glass, ghost, body: true, colors, glassStrength: 0.7 });
  const root = new THREE.Group();
  viewer.setSchematic(root);
  viewer.overview(false);

  // 行く先の道すじ（薄く光る線）
  const pathGeometry = new THREE.BufferGeometry();
  const pathLine = new THREE.Line(pathGeometry, new THREE.LineBasicMaterial({ color: scene.traveler, transparent: true, opacity: 0.55, depthTest: false }));
  pathLine.renderOrder = 10;
  root.add(pathLine);

  const next = (id: string) => segments.get(id)?.data.to ?? [];
  let route: string[] = [journey.stops[0].at];
  let index = 0;
  let s = 0;
  let arrived = true;
  /** 旅に出てから体の中で経った時間（秒） */
  let elapsed = 0;
  let current = 0;
  const TRAIL = 12;
  const dots = viewer.setDots(TRAIL + 1, scene.dot)!;
  const trail: Vec3[] = [];
  const here: Vec3 = [0, 0, 0];
  const last: Vec3 = [0, 0, 0];
  const seg = (id: string) => segments.get(id)!;
  const nearOf = (id: string) => scene.nearBy?.[id] ?? scene.near;

  const showPath = () => {
    const points: number[] = [];
    const tmp: Vec3 = [0, 0, 0];
    for (let i = index; i < route.length; i++) {
      const segment = seg(route[i]);
      const from = i === index ? s : 0;
      const n = Math.max(2, Math.ceil((segment.line.length - from) / 0.006));
      for (let k = 0; k <= n; k++) {
        pointOn(segment, from + ((segment.line.length - from) * k) / n, tmp);
        points.push(tmp[0], tmp[1], tmp[2]);
      }
    }
    pathGeometry.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
    pathGeometry.computeBoundingSphere();
    pathLine.visible = !arrived && points.length > 3;
  };

  const self: World = {
    onArrive: null,
    go(from, to) {
      const found = shortestRoute(next, from, to);
      if (!found) throw new Error(`道が無い: ${from} → ${to}`);
      route = found.length > 1 ? found.slice(1) : found;
      index = 0;
      s = 0;
      arrived = false;
      showPath();
      if (follow()) viewer.closeIn(here, nearOf(route[route.length - 1]), true, scene.fromBy?.[route[route.length - 1]]);
    },
    put(id) {
      route = [id];
      index = 0;
      s = seg(id).line.length;
      arrived = true;
      trail.length = 0;
      pointOn(seg(id), s, here);
      last[0] = here[0];
      last[1] = here[1];
      last[2] = here[2];
      showPath();
    },
    skip() {
      if (arrived) return;
      // 残りの道の体の中の時間を、平均の速さで見積もって足す
      for (let i = index; i < route.length; i++) {
        const segment = seg(route[i]);
        const from = i === index ? s : 0;
        const v = Math.abs(meanBodySpeed(speed, segment, (from + segment.line.length) / 2));
        if (v > 1e-6) elapsed += (segment.line.length - from) / v;
      }
      self.put(route[route.length - 1]);
      if (follow()) viewer.closeIn(here, nearOf(route[0]), true, scene.fromBy?.[route[0]]);
      self.onArrive?.();
    },
    passing: () => {
      const segment = segments.get(route[index]);
      return segment ? [segment.data.name, segment.data.term] : null;
    },
    status: () => {
      const clock = scene.clock.replace("{time}", bodyClock(elapsed));
      if (arrived) return clock;
      if (scene.rate === "time") return clock;
      const segment = segments.get(route[index]);
      if (segment && "flow" in speedAt(segment, s).spec && Math.abs(current) < 1e-3) return `${clock}・弁が開くのを待っている`;
      const label = scene.rate === "flow" ? (current < -0.005 ? "逆流" : "流れの速さ") : "伝わる速さ";
      return `${clock}・${label} ${speedText(current)}`;
    },
    elapsed: () => elapsed,
    start: () => viewer.closeIn(here, nearOf(route[0]) * 1.4, false, scene.fromBy?.[route[0]]),
    views: scene.views.map((view) => [view.label, () => {
      if (!view.terms) {
        viewer.overview();
        return;
      }
      viewer.frameStage(view.from, elementsOf(ctx, view.terms), view.zoom ?? 1);
    }]),
    stopTags: new Map(),
    showNames: () => {},
    setGoal: () => {},
  };
  route = [journey.stops[0].at];
  s = 0;
  arrived = false;
  pointOn(seg(route[0]), 0, here);
  last[0] = here[0];
  last[1] = here[1];
  last[2] = here[2];

  // 札（区間の点・語の中心）と旅をするもの
  const tags = scene.tags.flatMap((t) => {
    const at = tagPoint(ctx, segments, t);
    return at ? [{ text: t.text, at, kind: t.kind, stop: t.stop }] : [];
  });
  const all = [...tags, { text: journey.traveler, at: here, kind: "tracer" as const, stop: undefined }];
  const elements = placeTags(ctx, root, all);
  for (const [t, element] of elements) {
    if (!t.stop) continue;
    const ids = t.stop === "ra" ? ["ra", "home"] : [t.stop];
    for (const id of ids) self.stopTags.set(id, [...(self.stopTags.get(id) ?? []), element]);
    if (t.kind === "note") element.classList.add("minor");
  }
  self.showNames = (on) => {
    for (const [t, element] of elements) element.hidden = !on && t.kind !== "tracer";
  };
  self.setGoal = (stop) => {
    for (const [id, list] of self.stopTags) for (const element of list) element.classList.toggle("goal", id === stop);
  };

  const color = new THREE.Color(scene.traveler);
  let sinceTrail = 0;
  let sincePath = 0;
  /** 体の中の時刻（心臓の拍動と流速の位相。旅に出ていなくても進む） */
  let body = 0;
  player.onFrame((_time, dt) => {
    // 画面の dt を体の中の時間に（区間ごとに違う。止まっている間は 1 倍）
    // 着いたことを知らせる先（onArrive）が決まるまでは進まない（速い信号は、旅の画面ができる前に着いてしまうので）
    if (!arrived && dt > 0 && self.onArrive) {
      let left = dt;
      // 画面の時間を小さく刻んで進める（速さが場所と時刻で変わるので）
      for (let guard = 0; left > 1e-6 && guard < 64 && !arrived; guard++) {
        const step = Math.min(left, 1 / 120);
        const segment = seg(route[index]);
        const m = motionAt(speed, segment, s, body);
        current = m.body;
        s += m.velocity * step;
        body += m.clock * step;
        elapsed += m.clock * step;
        left -= step;
        // 逆流でも区間の初めより前へは戻さない
        if (s < 0) s = 0;
        for (;;) {
          const length = seg(route[index]).line.length;
          if (s < length - 1e-9) break;
          if (index === route.length - 1) {
            s = length;
            arrived = true;
            pathLine.visible = false;
            self.onArrive?.();
            break;
          }
          s -= length;
          index++;
        }
      }
    } else body += dt;
    beat?.apply(cycle!, ((body / cycle!.period) % 1 + 1) % 1);
    pointOn(seg(route[index]), Math.min(s, seg(route[index]).line.length), here);
    if (follow()) viewer.pan([here[0] - last[0], here[1] - last[1], here[2] - last[2]]);
    last[0] = here[0];
    last[1] = here[1];
    last[2] = here[2];
    sinceTrail += dt;
    // 尾は進んだ長さで刻む（速い所でまばらにならないよう）
    const head = trail[0];
    if (!arrived && (!head || Math.hypot(here[0] - head[0], here[1] - head[1], here[2] - head[2]) > scene.dot * 1.6)) {
      sinceTrail = 0;
      trail.unshift([here[0], here[1], here[2]]);
      if (trail.length > TRAIL) trail.length = TRAIL;
    } else if (arrived && trail.length && sinceTrail > 0.04) {
      sinceTrail = 0;
      trail.pop();
    }
    sincePath += dt;
    if (!arrived && sincePath > 0.25) {
      sincePath = 0;
      showPath();
    }
    const points = [here, ...trail];
    points.forEach((p, i) => {
      dots.position.set(p, i * 3);
      const fade = i === 0 ? 1 : 0.85 - (i / (TRAIL + 1)) * 0.6;
      dots.color.set([color.r * fade + (1 - fade) * 0.2, color.g * fade + (1 - fade) * 0.2, color.b * fade + (1 - fade) * 0.2], i * 3);
      dots.size[i] = i === 0 ? 2.2 : 1.4 - (i / TRAIL) * 1.0;
    });
    viewer.dotsChanged(points.length);
  });
  return self;
}
