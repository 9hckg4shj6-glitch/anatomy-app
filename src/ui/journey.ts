import * as THREE from "three";
import { termById } from "../content";
import { db, nowIso } from "../db";
import { h, onKeys } from "../dom";
import {
  blockedReason, forkPrompt, journeyById, journeyKey, JOURNEYS, optionResult, rightPath, stopOf,
  type Journey, type JourneyMission, type JourneyOption, type JourneyRecord, type JourneyStop,
} from "../journeys";
import type { Vec3 } from "../landmarks";
import { Polyline } from "../motions";
import { CM } from "../motion-models/common";
import { Tracer } from "../motion-models/flow";
import { ORGANS, ORGAN_OPACITY } from "../motion-models/body";
import { buildLineModel, LINE_MODELS, segmentLine, type LineModel } from "../motion-models/journey-models";
import { shortestRoute } from "../motion-models/route";
import type { AppContext } from "./context";
import { circulationPartName, circulationWorld, placeTags, stageModel } from "./motion-models";
import { Player, toggle } from "./motions";
import { BodyMap, Deck, Gauges } from "./journey-hud";
import { looksOf } from "../ride/looks";
import type { RideView } from "../ride/view";
import { segmented } from "./settings-kit";
import { REAL_SCENES, realWorld, type Probe } from "./journey-real";
import { bodyClock, type RideRate } from "../journey-real";

/** 実際の形の出典 */
const REAL_CREDIT: Record<Journey["id"], string> = {
  light: "眼球・視神経・視交叉・視索・外側膝状体は、アプリの3Dの形（BodyParts3D・模式の形）の中心線。視放線は3Dの形が無いので、外側膝状体から側脳室の外側を回って鳥距溝へ行く道を推定で置いた。目の中の光は一瞬なので、見える速さに遅くしてある。網膜の中の約35ミリ秒と、線維の伝わる速さ（視神経から先 約10 m/秒）は目安。",
  reflex: "大腿神経と腰神経叢・脊髄は、アプリの3D（Z-Anatomy・模式の形）の中心線。椎間孔から脊髄までの根は、馬尾の中を通る道を推定で置き、第4腰神経を代表に描いた。伝わる速さ（Ia群線維 約60 m/秒・α運動ニューロン 約50 m/秒）とシナプスの遅れ 約1ミリ秒は目安で、画面では実際の 1/200 の速さで見せる。",
  blood: "道はアプリの3Dの血管（BodyParts3D・Z-Anatomy）の中心線。動脈の中の速さは、openBF（INSIGNEO、Apache-2.0）の全身の動脈の1次元モデル ADAN56（56本の動脈）を計算した1拍の流速で、拍動につれて速くなり、大腿動脈などでは一瞬逆流する。心臓の中は心周期（ModularCirc）の弁の流れ、静脈は目安の速さ、毛細血管は通り抜ける時間の目安（肺 約0.75秒）。心臓と動脈の中は実際には一瞬で通り過ぎるので、区間ごとにスロー再生で見せる（帯に「スロー 1/○」。心臓の拍動も同じだけ遅くなる）。体の中の時間は実際の値。",
  food: "道はアプリの3Dの消化管（BodyParts3D・Z-Anatomy）の中心線。小腸は部品に分かれて詰まっていて本当のつながりが分からないため、空腸と回腸の部品を近い端から順にたどった近似の道（長さ 約4.9 m）。とどまる時間は目安（食道 約8秒・胃 約3時間・小腸 約4時間・大腸 約1日半）で、画面では早送りで見せる。",
  pain: "腕と脊髄の道はアプリの3Dの神経・伝導路（Z-Anatomy）の中心線。脳幹から大脳の中は、HCP1065 の線維束の平均の道（Yeh 2022、CC BY-SA 4.0。内側毛帯・上視床放線・下小脳脚）をアプリの脳に合わせて置いた（外側脊髄視床路は脳幹では内側毛帯の外側を並ぶとして少しずらした推定）。速さは伝導速度の目安（速い痛みの Aδ線維 約15 m/秒・触った感じの Aβ線維 約50 m/秒）とシナプスの遅れ 約1ミリ秒で、画面では実際の 1/200 の速さで見せる。",
};

/** ふり返りの体の中の時間に添える一言 */
const ELAPSED_NOTE: Record<Journey["id"], string> = {
  light: "かかる時間のほとんどは、網膜の細胞が光を電気の信号に変えて伝える時間。",
  reflex: "目を閉じていても起こる。自分で「足を上げよう」と思って動かすと、この何倍も時間がかかる。",
  blood: "安静時、血液が全身を1周するのにかかる時間は約1分（肺循環だけなら数秒）。",
  food: "食べてから便になるまでは、ふつう1〜3日。",
  pain: "速い痛みはAδ線維で、ゆっくりした鈍い痛みはC線維で、もっと遅れて届く。",
};

/**
 * からだの旅（#/journey。src/journeys.ts・docs/普段使い.md「からだの旅」）。
 * "#/journey" は旅の一覧、"#/journey/<旅ID>[/<目当てID>]" は旅。旅をするもの（血液の1滴・食べ物・痛みの信号・光・反射の信号）が模型の中を進み、
 * はじめは「見て進む」で、正しい道を自分で進む。「クイズで進む」では分かれ道で止まり、3Dの下の帯で次の名前を選ぶと、その道を進む（違う臓器へ行く道なら、着いてから分かれ道に戻る）。
 * 血液の1滴の旅は動きの図鑑「肺循環と体循環」の模型（心臓が拍動し、ほかの血液の粒も流れる）
 */

/** 旅の速さ・見せ方（アプリを開いている間だけ覚えておく）。real は実際の形で見せるか、inside は中から見るか */
const remembered = { speed: 1, follow: true, names: true, real: true, auto: true, inside: true };
const SPEEDS = [{ value: 0.5, label: "ゆっくり" }, { value: 1, label: "ふつう" }, { value: 2, label: "速く" }];

export async function journeyScreen(ctx: AppContext, arg: string): Promise<void> {
  const [id = "", missionId = ""] = arg.split("/");
  const journey = journeyById.get(id as Journey["id"]);
  if (!journey) return listScreen(ctx);
  const mission = journey.missions.find((m) => m.id === missionId) ?? journey.missions[0];
  return travel(ctx, journey, mission);
}

// ---------------------------------------------------------------- 結果

async function loadRecords(journey: Journey): Promise<Record<string, JourneyRecord>> {
  const value = (await db.settings.get(journeyKey(journey.id)))?.value as Record<string, JourneyRecord> | undefined;
  const out: Record<string, JourneyRecord> = {};
  for (const mission of journey.missions) {
    const record = value?.[mission.id];
    if (record && typeof record.best === "number" && typeof record.last === "number" && typeof record.at === "string") out[mission.id] = record;
  }
  return out;
}

async function saveRecord(journey: Journey, mission: JourneyMission, mistakes: number): Promise<{ record: JourneyRecord; before?: JourneyRecord }> {
  const all = await loadRecords(journey);
  const before = all[mission.id];
  const record = { best: Math.min(mistakes, before?.best ?? Infinity), last: mistakes, at: nowIso() };
  await db.settings.put({ key: journeyKey(journey.id), value: { ...all, [mission.id]: record }, updatedAt: nowIso() });
  return { record, before };
}

const dateOf = (iso: string) => {
  const d = new Date(iso);
  return `${d.getMonth() + 1}/${d.getDate()}`;
};

// ---------------------------------------------------------------- 一覧

/** 「中から見る」の大きさの比と数値について（全部の旅に同じ文） */
const INSIDE_CREDIT = "「中から」の道の曲がりと枝の向きは、この中心線のとおり。ただし長い管は縮め、細胞・粒・壁のひだは見やすい大きさと数にしてあり、大きさの比は本物と違う。左上の数値は、安静にしている健康な成人の目安。";
/** シナプスの受容体の元 */
const RECEPTOR_CREDIT = "シナプスの AMPA 型グルタミン酸受容体（ラット、PDB 5WEO）と、筋のニコチン性アセチルコリン受容体（シビレエイ、PDB 7QL5）は、クライオ電子顕微鏡で調べた実測の形。";

const ICON: Record<Journey["id"], string> = {
  light: `<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="3"/>`,
  reflex: `<path d="M6 3v7l5 3-2 8"/><path d="M20 5h-5v4h5z"/><path d="M15 7h-3"/>`,
  blood: `<path d="M12 3.5c3 4 5.5 7.2 5.5 10a5.5 5.5 0 0 1-11 0c0-2.8 2.5-6 5.5-10Z"/>`,
  food: `<path d="M8 3v7a3 3 0 0 0 3 3v8"/><path d="M5 3v4a3 3 0 0 0 3 3"/><path d="M11 3v4a3 3 0 0 1-3 3"/><path d="M17 21V3c2 1.5 3 4 3 7s-1 4-3 4"/>`,
  pain: `<path d="M13 2 5 13h6l-1 9 8-11h-6Z"/>`,
};

function icon(id: Journey["id"]): HTMLElement {
  const span = h("span", { class: "journey-icon", "aria-hidden": "true" });
  span.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICON[id]}</svg>`;
  return span;
}

/** 同じ旅をもう一度（同じアドレスでは画面が作り直されないので、いったん一覧のアドレスにしてから移る） */
function restart(href: string): void {
  history.replaceState(null, "", "#/journey");
  location.hash = href;
}

async function listScreen(ctx: AppContext): Promise<void> {
  const { panel, viewer } = ctx;
  ctx.fold(true);
  viewer.setSchematic(null);
  const records = await Promise.all(JOURNEYS.map(loadRecords));
  if (ctx.signal.aborted) return;
  panel.replaceChildren(
    h("div", { class: "motion-head" }, h("h2", {}, "からだの旅")),
    h("p", { class: "motion-lead" }, "赤血球・食べ物・痛みの信号・光・反射の信号といっしょに、からだの中を進みます。血管や腸の中から見て、指でなぞると見回せます。「外から」に切りかえると、体のどこを通っているかが見えます。"),
    ...JOURNEYS.map((journey, i) => {
      const done = journey.missions.filter((m) => records[i][m.id]);
      return h("section", { class: "journey-card", style: `--journey: ${journey.color}` },
        h("a", { class: "journey-card-head", href: `#/journey/${journey.id}` },
          h("img", { class: "journey-card-image", src: `${import.meta.env.BASE_URL}journeys/thumbs/${journey.id}.webp`, alt: "", loading: "lazy", decoding: "async", width: "720", height: "320" }),
          icon(journey.id),
          h("span", { class: "journey-card-text" },
            h("b", {}, journey.title),
            h("span", {}, journey.sub),
          ),
          h("span", { class: "journey-go", "aria-hidden": "true" }, "›"),
        ),
        journey.missions.length > 1 ? h("div", { class: "journey-missions" },
          h("span", { class: "muted" }, journey.goals),
          ...journey.missions.map((mission) => {
            const record = records[i][mission.id];
            return h("a", { class: `chip${record ? " done" : ""}`, href: `#/journey/${journey.id}/${mission.id}`, title: record ? `いちばん少ないまちがい ${record.best}（${dateOf(record.at)}）` : undefined },
              record ? `${record.best === 0 ? "★ " : "✓ "}${mission.label}` : mission.label);
          }),
        ) : "",
        h("p", { class: "home-note" }, done.length
          ? `${done.length} / ${journey.missions.length} をゴール。${done.length === 1 && journey.missions.length === 1 ? `いちばん少ないまちがい ${records[i][done[0].id].best}（${dateOf(records[i][done[0].id].at)}）` : "★ はまちがえずにゴール。"}`
          : "まだ旅していません。"),
      );
    }),
    h("p", { class: "home-note" }, "はじめは、正しい道を自分で進むのを見る形です。下の点を押すと、見たい所へ飛べます。旅の画面の「クイズで進む」に切りかえると、分かれ道ごとに次の血管・器官・神経の名前を自分で選びます（まちがえると違う所に着きます）。道の形は本物の体の3Dの中心線、速さは血液の流れの計算などの実測・計算の値です。血液・食べ物・痛みの旅は「わかりやすい模型」（教科書の模式図の形）でも進めます。"),
  );
}

// ---------------------------------------------------------------- 模型（旅をするものを動かす）

export interface World {
  /** 前の所の道 from から、次の所の道 to まで進みはじめる */
  go(from: string, to: string): void;
  /** その道の終わりに置く（着いた状態） */
  put(at: string): void;
  /** 進んでいる途中なら、すぐ着かせる */
  skip(): void;
  /** 着いたときに呼ぶ */
  onArrive: (() => void) | null;
  /** 今通っている所の名前 */
  passing(): [string, string?] | null;
  /** 見る所（名前・映す） */
  views: [string, () => void][];
  /** 所 → 3Dの札 */
  stopTags: Map<string, HTMLElement[]>;
  /** 札を出す・隠す */
  showNames(on: boolean): void;
  /** 目当ての所を目立たせる */
  setGoal(stop: string | null): void;
  /** 帯に出す今の様子（体の中の時間・速さ。実際の形だけ） */
  status?(): string;
  /** 旅に出てから体の中で経った時間（秒。実際の形だけ） */
  elapsed?(): number;
  /** はじめの映し方（実際の形だけ。旅をするものに寄る） */
  start?(): void;
  /** 今の様子（実際の形だけ。中から見る場面と、体の地図が使う） */
  probe?(): Probe;
  /** 中から見るときの進み方を決める（null で外から見るときの進み方） */
  setRideRates?(rates: ((id: string, f: number) => RideRate) | null): void;
  /** 出発から、この所（道の並び）まで進んだことにして置く（目盛りを押したとき） */
  jump?(ats: string[]): void;
  /** 出発の所へ流れてくる道から始める（血液は上大静脈から右心房へ）。無ければ出発の所に置いて始める */
  travelsFirst?: boolean;
}

/** 所ごとに映す所（views の番号）。無い所は変えない */
const STOP_VIEWS: Partial<Record<Journey["id"], Record<string, number>>> = {
  blood: { ra: 1, rv: 1, pt: 1, "r-lung": 1, "l-lung": 1, la: 1, lv: 1, arch: 1, home: 1, abd: 0, iliac: 0, brain: 0, "r-arm": 0, "l-arm": 0, gut: 0, liver: 0, "r-kidney": 0, "l-kidney": 0, "r-leg": 0, "l-leg": 0 },
  food: { mouth: 1, pharynx: 1, nasal: 1, lungs: 0, esophagus: 0, stomach: 2, duodenum: 2, gallbladder: 2, pancreas: 2, jejunum: 2, ileum: 2, cecum: 2, appendix: 2, ascending: 2, transverse: 2, descending: 2, sigmoid: 2, rectum: 0, anus: 0 },
  pain: { finger: 0, median: 1, root: 1, horn: 1, reflex: 1, dc: 0, stt: 0, nucleus: 2, ml: 2, thalamus: 2, cerebellum: 2, cortex: 2, motor: 2 },
};

async function bloodWorld(ctx: AppContext, player: Player, journey: Journey): Promise<World | null> {
  const { viewer } = ctx;
  const world = await circulationWorld(ctx);
  if (!world) return null;
  const { net, cycle, mean, dots, root, body } = world;
  const tracer = new Tracer(net, [journey.stops[0].at], mean * cycle.period * 0.45);
  const isPool = (id: string) => net.pools.has(id);
  let arrived = true;
  const self: World = {
    onArrive: null,
    go(from, to) {
      const route = shortestRoute((id) => net.next(id), from, to);
      if (!route) throw new Error(`道が無い: ${from} → ${to}`);
      tracer.route = route;
      tracer.place(0, isPool(from) ? 0 : 1);
      arrived = false;
    },
    put(at) {
      tracer.route = [at];
      tracer.place(0, isPool(at) ? 0.3 : 1);
      arrived = true;
    },
    skip() {
      if (arrived) return;
      self.put(tracer.route[tracer.route.length - 1]);
      self.onArrive?.();
    },
    passing: () => circulationPartName(tracer.route[tracer.index]),
    views: world.views,
    stopTags: new Map(),
    showNames: () => {},
    setGoal: () => {},
  };
  const arrive = () => {
    if (arrived) return;
    arrived = true;
    self.onArrive?.();
  };
  tracer.onLoop = () => {
    if (arrived) return;
    // 最後の道を出た（道順の初めへ戻った）: 最後の道の終わりで止める
    tracer.place(tracer.route.length - 1, 1);
    arrive();
  };

  // 札: 臓器と1滴
  const tracerAt: Vec3 = [0, 0, 0];
  const organTags = ORGANS.map((organ) => ({ text: organ.ja, at: organ.tag, kind: "organ", id: organ.id }));
  const chamberTags = ([["ra", "右心房"], ["rv", "右心室"], ["la", "左心房"], ["lv", "左心室"]] as const).map(([id, text]) => (
    { text, at: new THREE.Vector3(...world.heart.spots[id]).applyMatrix4(world.heart.root.matrix).toArray() as Vec3, kind: "chamber", id }));
  const tags = [...organTags, ...chamberTags, { text: journey.traveler, at: tracerAt, kind: "tracer", id: "" }];
  const elements = placeTags(ctx, root, tags);
  const byId = new Map<string, HTMLElement[]>();
  for (const [t, element] of elements) {
    if (!t.id) continue;
    const ids = t.id === "ra" ? ["ra", "home"] : [t.id];
    for (const id of ids) byId.set(id, [...(byId.get(id) ?? []), element]);
    if (t.kind === "chamber") element.classList.add("minor");
  }
  self.stopTags = byId;
  self.showNames = (on) => {
    for (const [t, element] of elements) element.hidden = !on && t.kind !== "tracer";
  };
  // 目当ての臓器を濃く
  const organMaterials = new Map<string, THREE.MeshStandardMaterial>();
  body.root.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (mesh.isMesh && ORGANS.some((o) => o.id === mesh.userData.pick)) organMaterials.set(mesh.userData.pick as string, mesh.material as THREE.MeshStandardMaterial);
  });
  self.setGoal = (stop) => {
    for (const [id, list] of byId) for (const element of list) element.classList.toggle("goal", id === stop);
    for (const [id, material] of organMaterials) {
      const goal = id === stop;
      material.opacity = goal ? 0.68 : ORGAN_OPACITY;
      material.emissive.set(goal ? "#5a4300" : "#000000");
    }
  };

  player.onFrame((time, dt) => {
    const u = (time / cycle.period) % 1;
    world.frame(u, dt);
    if (!arrived) {
      tracer.step(u, dt);
      const last = tracer.route.length - 1;
      if (tracer.index === last && isPool(tracer.route[last])) arrive();
    }
    tracer.position(tracerAt);
    const i = net.count;
    dots.position.set([tracerAt[0] * CM, tracerAt[1] * CM, tracerAt[2] * CM], i * 3);
    const [r, g, b] = tracer.color();
    dots.color.set([r + (1 - r) * 0.3, g + (1 - g) * 0.3, b + (1 - b) * 0.3], i * 3);
    dots.size[i] = 2.8;
    viewer.dotsChanged(dots.capacity);
  });
  return self;
}

/** 食べ物・痛みの信号: 道の中心線の上を一定の速さ（cm/秒）で進む。後ろに尾を引く */
function lineWorld(ctx: AppContext, player: Player, model: LineModel, journey: Journey, speed: number): World {
  const { viewer } = ctx;
  const built = buildLineModel(model);
  const root = stageModel(ctx, built.root);
  const lines = new Map(Object.entries(model.segments).map(([id, segment]) => [id, Polyline.of(segmentLine(segment))]));
  const next = (id: string) => model.segments[id]?.to ?? [];
  let route: string[] = [journey.stops[0].at];
  let index = 0;
  let s = 0;
  let arrived = true;
  const TRAIL = 10;
  const dots = viewer.setDots(TRAIL + 1, model.dot)!;
  const trail: Vec3[] = [];
  const at = new Float32Array(3);
  const here: Vec3 = [0, 0, 0];
  const lineOf = (id: string) => lines.get(id)!;
  const self: World = {
    onArrive: null,
    go(from, to) {
      const found = shortestRoute(next, from, to);
      if (!found) throw new Error(`道が無い: ${from} → ${to}`);
      // 前の所の道は通り終えているので、その次から
      route = found.length > 1 ? found.slice(1) : found;
      index = 0;
      s = 0;
      arrived = false;
    },
    put(id) {
      route = [id];
      index = 0;
      s = lineOf(id).length;
      arrived = true;
      trail.length = 0;
    },
    skip() {
      if (arrived) return;
      self.put(route[route.length - 1]);
      self.onArrive?.();
    },
    passing: () => {
      const segment = model.segments[route[index]];
      return segment ? [segment.name, segment.term] : null;
    },
    views: model.views.map((view) => [view.label, () => viewer.frameSchematic(view.from, view.zoom, view.region ? built.regions.get(view.region) : undefined)]),
    stopTags: new Map(),
    showNames: () => {},
    setGoal: () => {},
  };
  /** はじめは最初の道を初めから進む */
  route = [journey.stops[0].at];
  s = 0;
  arrived = false;

  const tags = [...model.tags.map((t) => ({ ...t })), { text: journey.traveler, at: here, kind: "tracer" as const }];
  const elements = placeTags(ctx, root, tags);
  for (const [t, element] of elements) {
    if (!("stop" in t) || !t.stop) continue;
    self.stopTags.set(t.stop, [...(self.stopTags.get(t.stop) ?? []), element]);
  }
  self.showNames = (on) => {
    for (const [t, element] of elements) element.hidden = !on && t.kind !== "tracer";
  };
  self.setGoal = (stop) => {
    for (const [id, list] of self.stopTags) for (const element of list) element.classList.toggle("goal", id === stop);
  };
  const color = new THREE.Color(model.traveler);
  let sinceTrail = 0;
  player.onFrame((_time, dt) => {
    if (!arrived && dt > 0) {
      s += speed * dt;
      while (s >= lineOf(route[index]).length) {
        if (index === route.length - 1) {
          s = lineOf(route[index]).length;
          arrived = true;
          self.onArrive?.();
          break;
        }
        s -= lineOf(route[index]).length;
        index++;
      }
    }
    lineOf(route[index]).at(Math.min(s, lineOf(route[index]).length), at);
    here[0] = at[0];
    here[1] = at[1];
    here[2] = at[2];
    sinceTrail += dt;
    if (!arrived && sinceTrail > 0.05) {
      sinceTrail = 0;
      trail.unshift([here[0], here[1], here[2]]);
      if (trail.length > TRAIL) trail.length = TRAIL;
    } else if (arrived && trail.length && sinceTrail > 0.05) {
      sinceTrail = 0;
      trail.pop();
    }
    const n = trail.length + 1;
    const points = [here, ...trail];
    points.forEach((p, i) => {
      dots.position.set([p[0] * CM, p[1] * CM, p[2] * CM], i * 3);
      const fade = i === 0 ? 1 : 0.85 - (i / (TRAIL + 1)) * 0.6;
      dots.color.set([color.r * fade + (1 - fade) * 0.2, color.g * fade + (1 - fade) * 0.2, color.b * fade + (1 - fade) * 0.2], i * 3);
      dots.size[i] = i === 0 ? 2.6 : 1.6 - (i / TRAIL) * 1.1;
    });
    viewer.dotsChanged(n);
  });
  return self;
}

// ---------------------------------------------------------------- 旅

interface LogEntry {
  stop: string;
  label: string;
  result: "right" | "dest" | "blocked";
}

/** 旅の途中の様子。「図鑑で見る」で語を見に行って「‹」で戻ったとき、同じ所から続ける（docs/元の項目へ戻る.md） */
interface TravelKept {
  mission: string;
  stop: JourneyStop;
  checkpoint: number;
  mistakes: number;
  detour: JourneyStop | null;
  tried: Map<string, Set<string>>;
  log: LogEntry[];
  passed: JourneyStop[];
  moving: boolean;
  finished: boolean;
}

async function travel(ctx: AppContext, journey: Journey, mission: JourneyMission): Promise<void> {
  const { panel, viewer } = ctx;
  ctx.fold(false);
  // 向きの目印は帯と重なるので出さない（模型は前から見た形）
  viewer.hideCompass(true);
  const player = new Player(ctx);
  ctx.signal.addEventListener("abort", () => player.stop(), { once: true });
  player.speed = remembered.speed;
  player.playing = true;
  const real = (remembered.real || !!journey.realOnly) && !!REAL_SCENES[journey.id];
  const model = journey.id === "blood" ? null : LINE_MODELS[journey.id as keyof typeof LINE_MODELS];
  const world = real ? await realWorld(ctx, player, journey, mission.id, () => remembered.follow)
    : model ? lineWorld(ctx, player, model, journey, journey.id === "pain" ? 14 : 8) : await bloodWorld(ctx, player, journey);
  if (!world || ctx.signal.aborted) return;
  const records = await loadRecords(journey);
  if (ctx.signal.aborted) return;
  // 中から見る場面（実際の形の旅だけ。読めなければ外からだけ）
  let ride: RideView | null = null;
  if (real && world.probe) {
    try {
      const [{ RideView: View }, { loadMolecules }] = await Promise.all([import("../ride/view"), import("../ride/molecules")]);
      const molecules = await loadMolecules(journey.id);
      if (ctx.signal.aborted) return;
      ride = new View(viewer, journey.id, mission.id, journey.traveler, molecules,
        // クイズで進むときは、どれが本流かを伏せる
        new Set(remembered.auto ? rightPath(journey, mission).map((id) => stopOf(journey, id).at) : []));
    } catch (error) {
      console.warn("中から見る場面を用意できませんでした", error);
    }
  }
  const rideRates = ride ? ride.rates(world.probe!().segments, world.probe!().speed) : null;
  /** 今、中から見ているか（中の場面が無い区間では、外から見せる） */
  let riding = false;
  ctx.signal.addEventListener("abort", () => {
    viewer.setRide(null);
    ride?.dispose();
  }, { once: true });

  // 旅の様子
  const keptAll = ctx.kept as TravelKept | undefined;
  const kept = keptAll?.mission === mission.id ? keptAll : undefined;
  let stop = kept?.stop ?? stopOf(journey, journey.start);
  let checkpoint = kept?.checkpoint ?? 0;
  let mistakes = kept?.mistakes ?? 0;
  /** 違う道へ外れた分かれ道（着いたら戻る所） */
  let detour: JourneyStop | null = kept?.detour ?? null;
  /** この分かれ道で選んで違った選択肢（もう一度来たら印を残す） */
  const tried = kept?.tried ?? new Map<string, Set<string>>();
  const log: LogEntry[] = [];
  const passed: JourneyStop[] = kept?.passed ?? [stop];
  let moving = false;
  let finished = false;
  let message: HTMLElement | null = null;
  let shuffled = new Map<string, JourneyOption[]>();
  let view = -1;
  ctx.keep((): TravelKept => ({ mission: mission.id, stop, checkpoint, mistakes, detour, tried, log, passed, moving, finished }));

  // 3Dの上の帯（今いる所・分かれ道の問い・選択肢）と、目盛り・再生の操作
  const bar = h("div", { class: "journey-bar", "aria-live": "polite" });
  const planned = rightPath(journey, mission);
  const deck = new Deck({
    stops: planned.map((id) => stopOf(journey, id)),
    jump: remembered.auto && world.jump ? (i) => jumpTo(i) : null,
    toggle: () => player.set(!player.playing),
    skip: () => {
      if (moving) world.skip();
      else if (waiting > 0) waiting = 0.001;
    },
    inside: ride ? (on) => {
      remembered.inside = on;
      deck.setInside(on);
      showRide();
    } : null,
  });
  deck.setInside(remembered.inside);
  player.onChange(() => deck.setPlaying(player.playing));
  const dock = h("div", { class: "journey-dock" }, bar, deck.element);
  ctx.tools.append(dock);
  const map = world.probe ? new BodyMap(journey, viewer) : null;
  const gauges = world.probe ? new Gauges(journey.id, mission.id) : null;
  const hud = h("div", { class: "journey-hud" }, map?.element ?? "", gauges?.element ?? "");
  if (map) viewer.frameElement.append(hud);
  const inset = () => {
    viewer.setFrameInset(dock.offsetHeight + 12);
    if (ride) ride.inset = { top: 4, bottom: dock.offsetHeight + 10 };
    if (ride) ride.avoid = [map?.element, gauges?.element].flatMap((item) => item ?? []);
  };
  ctx.signal.addEventListener("abort", () => {
    dock.remove();
    hud.remove();
  }, { once: true });
  /** 進んでいる間の帯の文を、毎コマ合わせる */
  let live: (() => void) | null = null;

  /** 中から見るか外から見るかを、今の区間に合わせる */
  const showRide = () => {
    if (!ride || !world.probe) return;
    const on = remembered.inside && world.probe().route.some((id) => looksOf(journey.id, id));
    if (on === riding) return;
    riding = on;
    ride.setShown(on);
    // 外から見るときは体そのものが見えているので、地図と数値は出さない
    hud.hidden = !on;
    world.setRideRates?.(on ? rideRates : null);
    viewer.setRide(on ? ride : null);
    if (!on) world.start?.();
  };

  // 欄
  const now = h("div", { class: "motion-now journey-now" });
  const logList = h("ol", { class: "journey-log" });
  const result = h("div", { class: "journey-result" });

  const follow = (target: JourneyStop) => {
    // 実際の形では、旅をするものに寄ってついていく（src/ui/journey-real.ts）
    if (!remembered.follow || real) return;
    const v = STOP_VIEWS[journey.id]?.[target.id];
    if (v === undefined || v === view || !world.views[v]) return;
    view = v;
    world.views[v][1]();
  };

  const termLink = (id?: string) => {
    const term = id ? termById.get(id) : undefined;
    return term ? h("a", { class: "journey-term", href: `#/explore/${term.id}` }, "図鑑で見る ›") : "";
  };

  const showNow = () => {
    const target = mission.checkpoints[checkpoint];
    now.replaceChildren(
      h("strong", { class: "motion-now-name" }, `${journey.traveler}は今: ${stop.title}`),
      h("p", { class: "motion-now-note" }, stop.note || stop.arrive || ""),
      termLink(stop.term),
      stop.see ? h("a", { class: "journey-term journey-see", href: stop.see.href }, stop.see.label) : "",
      !finished && target && target !== stop.id ? h("p", { class: "journey-target muted" }, `目当て: ${mission.checkpoints.slice(checkpoint).map((id) => stopOf(journey, id).title).join(" → ")}`) : "",
    );
    for (const [id, list] of world.stopTags) for (const element of list) element.classList.toggle("focus", id === stop.id);
    world.setGoal(finished ? null : mission.checkpoints[checkpoint] === "home" ? null : mission.checkpoints[checkpoint]);
  };

  const addLog = (entry: LogEntry) => {
    log.push(entry);
    const mark = entry.result === "right" ? "✓" : "×";
    logList.append(h("li", { class: entry.result }, h("b", {}, mark), ` ${entry.stop} → `, h("span", {}, entry.label), entry.result === "dest" ? h("small", { class: "muted" }, "（違う所に着いた）") : entry.result === "blocked" ? h("small", { class: "muted" }, "（つながっていない）") : ""));
  };

  const optionsOf = (target: JourneyStop): JourneyOption[] => {
    const cached = shuffled.get(target.id);
    if (cached) return cached;
    const list = [...(target.fork?.options ?? [])];
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    shuffled.set(target.id, list);
    return list;
  };

  /** 見て進むとき、分かれ道で正しい道を見せてから進むまでの残り（秒。止めている間は減らない）と、進む道 */
  let waiting = 0;
  let after: (() => void) | null = null;

  /** 分かれ道の帯 */
  const showFork = () => {
    const fork = stop.fork;
    if (!fork) return;
    const marks = tried.get(stop.id) ?? new Set<string>();
    const options = optionsOf(stop);
    if (remembered.auto) {
      // 見て進む: 問いは出さず、着いた所の名前と説明を少し見せてから、正しい道へそのまま進む
      const right = options.find((o) => optionResult(journey, mission, checkpoint, o) === "right");
      bar.className = "journey-bar moving right";
      bar.replaceChildren(h("div", { class: "journey-bar-head" }, h("span", { class: "journey-bar-at" }, stop.title), h("span", { class: "journey-why" }, stop.note)));
      inset();
      if (!right) return;
      waiting = riding ? 1.1 : 1.6;
      after = () => choose(right);
      return;
    }
    bar.className = "journey-bar fork";
    bar.replaceChildren(
      h("div", { class: "journey-bar-head" }, h("span", { class: "journey-bar-at" }, stop.title), h("b", {}, forkPrompt(fork.prompt, mission))),
      h("div", { class: `journey-options n${options.length}` }, ...options.map((option, i) => {
        const wrong = marks.has(option.label);
        return h("button", {
          class: `journey-option${wrong ? " wrong" : ""}`, type: "button", disabled: wrong ? true : undefined,
          onClick: () => choose(option),
        }, h("span", { class: "journey-key", "aria-hidden": "true" }, String(i + 1)), option.label);
      })),
      message ?? "",
    );
    inset();
  };

  const choose = (option: JourneyOption) => {
    if (moving || finished || !stop.fork) return;
    const outcome = optionResult(journey, mission, checkpoint, option);
    if (outcome === "blocked") {
      mistakes++;
      const marks = tried.get(stop.id) ?? new Set<string>();
      marks.add(option.label);
      tried.set(stop.id, marks);
      addLog({ stop: stop.title, label: option.label, result: "blocked" });
      message = h("p", { class: "journey-message no" }, h("b", {}, `× ${option.label}`), " ", blockedReason(journey, mission, option), " ", termInline(option.term));
      showFork();
      return;
    }
    if (outcome === "dest") {
      mistakes++;
      const marks = tried.get(stop.id) ?? new Set<string>();
      marks.add(option.label);
      tried.set(stop.id, marks);
      detour = stop;
      addLog({ stop: stop.title, label: option.label, result: "dest" });
    } else addLog({ stop: stop.title, label: option.label, result: "right" });
    message = null;
    waiting = 0;
    const target = stopOf(journey, option.to!);
    moving = true;
    bar.className = `journey-bar moving ${outcome}`;
    const passingName = h("span", { class: "journey-passing" });
    const status = h("span", { class: "journey-status" });
    const see = h("span", { class: "journey-why" }, option.why ?? "");
    const legend = h("span", { class: "journey-legend" });
    const ahead = `→ ${option.label}`;
    const head = h("b", {}, remembered.auto ? ahead : outcome === "right" ? `✓ ${option.label}` : `${option.label} へ…`);
    let seen = option.why ?? "";
    bar.replaceChildren(
      h("div", { class: "journey-bar-head" },
        head,
        see,
      ),
      h("div", { class: "journey-bar-text" }, legend, passingName, status),
    );
    inset();
    live = () => {
      const name = world.passing();
      passingName.textContent = name && !riding ? `通っている所: ${name[0]}` : "";
      const now = riding ? ride?.now : null;
      // シナプスや皮質の中では、神経を伝わる速さは当てはまらない
      const clock = world.status?.() ?? "";
      status.textContent = now?.still ? clock.replace(/・伝わる速さ.*$/, "") : clock;
      // 中から見るときは、行き先ではなく、今いる所の名前
      if (remembered.auto) {
        const title = riding && name ? now?.name ?? hereName(name[0]) : ahead;
        if (head.textContent !== title) head.textContent = title;
      }
      const text = now?.see ?? option.why ?? "";
      if (text === seen) return;
      seen = text;
      see.textContent = text;
      legend.replaceChildren(...(now?.exchange ?? []).map((item) => h("i", { style: `--dot:${item.color}` }, `${item.name} ${/へ/.test(item.name) ? "" : item.way === "in" ? "が入る" : "が出る"}`)));
      inset();
    };
    follow(target);
    const from = stop.at;
    stop = target;
    world.onArrive = () => arrive();
    world.go(from, target.at);
    showRide();
  };

  /** 目盛りの i 番目の所へ: 1つ前の所に置いて、そこから進む（見て進むときだけ） */
  const jumpTo = (i: number) => {
    const before = planned.slice(0, i);
    stop = stopOf(journey, before[before.length - 1]);
    checkpoint = 0;
    for (const id of before) if (id === mission.checkpoints[checkpoint]) checkpoint++;
    passed.splice(0, passed.length, ...before.map((id) => stopOf(journey, id)));
    detour = null;
    moving = finished = false;
    live = null;
    world.onArrive = null;
    result.replaceChildren();
    world.jump!(before.map((id) => stopOf(journey, id).at));
    showNow();
    showFork();
    player.set(true);
    waiting = 0.001;
  };

  /** 今いる所の短い名前（「A → B → C」は「A 〜 C」、かっこの中は省く） */
  const hereName = (name: string) => {
    const parts = name.replace(/（.*?）/g, "").split(" → ");
    return parts.length > 2 ? `${parts[0]} 〜 ${parts[parts.length - 1]}` : parts.join(" → ");
  };

  const termInline = (id?: string) => {
    const term = id ? termById.get(id) : undefined;
    return term ? h("a", { href: `#/explore/${term.id}` }, "図鑑 ›") : "";
  };

  const arrive = () => {
    moving = false;
    live = null;
    world.onArrive = null;
    shuffled = new Map([...shuffled].filter(([id]) => id !== stop.id));
    // 違う所（行き先）に着いた
    if (detour && stop.dest && stop.id !== mission.checkpoints[checkpoint]) {
      const back = detour;
      showNow();
      bar.className = "journey-bar wrong";
      bar.replaceChildren(
        h("div", { class: "journey-bar-head" }, h("b", {}, `× 着いたのは「${stop.title.replace(/に(着いた|入った)$/, "")}」`), h("span", { class: "journey-why" }, stop.arrive ?? "")),
        h("div", { class: "journey-bar-row" }, h("button", { class: "journey-back", type: "button", onClick: () => {
          stop = back;
          detour = null;
          world.put(back.at);
          follow(back);
          showNow();
          showFork();
        } }, `‹ 分かれ道（${back.title}）に戻る`)),
      );
      inset();
      return;
    }
    passed.push(stop);
    if (stop.id === mission.checkpoints[checkpoint]) checkpoint++;
    showNow();
    if (checkpoint >= mission.checkpoints.length || !stop.fork) {
      void finish();
      return;
    }
    showFork();
  };

  const finish = async (again = false) => {
    finished = true;
    showNow();
    bar.className = "journey-bar goal";
    bar.replaceChildren(
      h("div", { class: "journey-bar-head" }, h("b", {}, `ゴール！ ${stop.title}`), h("span", { class: "journey-why" }, remembered.auto ? "見て進んだ旅" : mistakes ? `まちがい ${mistakes} 回` : "まちがえずにゴール")),
      h("div", { class: "journey-bar-row" }, h("button", { class: "journey-back", type: "button", onClick: () => {
        ctx.expand(false);
        result.scrollIntoView({ behavior: "smooth", block: "start" });
      } }, "ふり返る ›")),
    );
    inset();
    // 見て進んだ旅は、まちがいの記録に入れない
    // 戻ってきて結果を出し直すときは、もう記録してある
    const saved = remembered.auto || again ? null : await saveRecord(journey, mission, mistakes);
    if (ctx.signal.aborted) return;
    const others = journey.missions.filter((m) => m.id !== mission.id);
    result.replaceChildren(
      h("h3", { class: "list-title" }, "ふり返り"),
      saved ? h("p", { class: "journey-score" }, h("b", {}, mistakes ? `まちがい ${mistakes} 回` : "★ まちがえずにゴール"),
        saved.before ? h("span", { class: "muted" }, ` 前回 ${saved.before.last} 回（${dateOf(saved.before.at)}）・いちばん少ない ${saved.record.best} 回`) : "")
        : again && !remembered.auto ? h("p", { class: "journey-score" }, h("b", {}, mistakes ? `まちがい ${mistakes} 回` : "★ まちがえずにゴール"))
        : h("p", { class: "journey-score" }, h("b", {}, "ゴール"), h("span", { class: "muted" }, " 見て進んだ旅（「クイズで進む」で分かれ道の名前を自分で選ぶと、まちがいの数が記録に残ります）")),
      h("p", { class: "motion-now-note" }, mission.done),
      world.elapsed && !again ? h("p", { class: "motion-now-note" }, `体の中でかかった時間: 約 ${bodyClock(world.elapsed())}（まちがえて寄り道した分も入る）。${ELAPSED_NOTE[journey.id]}`) : "",
      h("h3", { class: "list-title" }, "通った道"),
      h("ol", { class: "journey-route" }, ...passed.map((s) => h("li", {}, termById.get(s.term ?? "") ? h("a", { href: `#/explore/${s.term}` }, s.title) : s.title))),
      h("div", { class: "journey-actions" },
        h("button", { class: "ghost-button", type: "button", onClick: () => restart(`#/journey/${journey.id}/${mission.id}`) }, "もう一度"),
        ...others.slice(0, 3).map((m) => h("a", { class: "ghost-button", href: `#/journey/${journey.id}/${m.id}` }, `${m.label}へ`)),
        h("a", { class: "ghost-button", href: "#/journey" }, "ほかの旅"),
      ),
    );
  };

  // キーボード（PC）: 1〜4 で選ぶ、スペースで止める・動かす、→ で飛ばす
  onKeys(ctx.signal, (key) => {
    if (/^[1-4]$/.test(key) && !remembered.auto && !moving && !finished && stop.fork && bar.classList.contains("fork")) {
      const option = optionsOf(stop)[Number(key) - 1];
      if (option && !(tried.get(stop.id)?.has(option.label))) choose(option);
      return true;
    }
    if (key === " ") {
      player.set(!player.playing);
      return true;
    }
    if (key === "ArrowRight" && moving) {
      world.skip();
      return true;
    }
    return false;
  });

  const record = records[mission.id];
  panel.replaceChildren(
    h("div", { class: "motion-head" }, h("h2", {}, journey.title), h("a", { class: "muted", href: "#/journey" }, "からだの旅 ›")),
    journey.missions.length > 1 ? h("div", { class: "journey-missions" },
      h("span", { class: "muted" }, journey.goals),
      ...journey.missions.map((m) => h("button", { class: `chip${m.id === mission.id ? " on" : ""}`, type: "button", "aria-pressed": String(m.id === mission.id), onClick: () => restart(`#/journey/${journey.id}/${m.id}`) }, m.label)),
    ) : "",
    REAL_SCENES[journey.id] && !journey.realOnly ? h("div", { class: "motion-switch motion-mode" }, segmented<boolean>("見せ方", [{ value: true, label: "実際の形" }, { value: false, label: "わかりやすい模型" }], real, (value) => {
      remembered.real = value;
      restart(`#/journey/${journey.id}/${mission.id}`);
    })) : "",
    h("div", { class: "motion-switch motion-mode" }, segmented<boolean>("進み方", [{ value: true, label: "見て進む" }, { value: false, label: "クイズで進む" }], remembered.auto, (value) => {
      remembered.auto = value;
      restart(`#/journey/${journey.id}/${mission.id}`);
    })),
    h("p", { class: "motion-lead" }, mission.lead, record ? h("span", { class: "muted" }, ` （前回 まちがい ${record.last} 回・${dateOf(record.at)}）`) : ""),
    now,
    h("p", { class: "home-note" }, remembered.auto
      ? `${journey.traveler}は正しい道を自分で進みます。分かれ道の名前を自分で当てたいときは、上の「クイズで進む」に切りかえます。`
      : "クイズで進む: 3Dの下の帯で、次に進む名前を選びます。違う臓器へ行く道を選ぶとそこへ着いてしまい、つながっていない道を選ぶとその場で理由が出ます。PC では 1〜4 のキーでも選べます。"),
    result,
    h("h3", { class: "list-title" }, remembered.auto ? "通った分かれ道" : "選んだ道"),
    logList,
    h("h3", { class: "list-title" }, "見せ方"),
    h("div", { class: "motion-switch" }, segmented<number>("速さ", SPEEDS, remembered.speed, (value) => {
      remembered.speed = value;
      player.speed = value;
    })),
    toggle(`${journey.traveler}について映す`, remembered.follow, (on) => {
      remembered.follow = on;
      view = -1;
      if (on) follow(stop);
    }),
    toggle("名前を出す", remembered.names, (on) => {
      remembered.names = on;
      world.showNames(on);
      ride?.showNames(on);
    }),
    h("div", { class: "chip-list" }, ...world.views.map(([label, go]) => h("button", { class: "chip", type: "button", onClick: () => {
      view = -1;
      if (riding) {
        remembered.inside = false;
        deck.setInside(false);
        showRide();
      }
      go();
    } }, label))),
    h("p", { class: "plate-credit muted" }, real ? [REAL_CREDIT[journey.id], INSIDE_CREDIT, ...(["pain", "light", "reflex"].includes(journey.id) ? [RECEPTOR_CREDIT] : [])].join(" ") : journey.credit),
  );
  world.showNames(remembered.names);
  ride?.showNames(remembered.names);

  // 毎コマ: 旅をするものが動いたあとに、中の場面・地図・数値・目盛りを合わせる
  player.onFrame((_time, dt) => {
    if (ctx.signal.aborted) return;
    if (waiting > 0 && dt > 0 && (waiting -= dt) <= 0) after?.();
    const probe = world.probe?.();
    if (probe) {
      showRide();
      if (riding) ride!.step(probe, dt);
      map!.update(probe);
      gauges!.update(probe);
    }
    live?.();
    const at = planned.indexOf(stop.id, Math.max(0, passed.length - 1));
    if (at >= 0) deck.setAt(at, moving && probe ? (probe.index + probe.f) / probe.route.length : moving ? 0.5 : 1);
    deck.setMoving(moving || waiting > 0);
  });

  // 出発（帯の高さを決めてから映す）
  for (const entry of kept?.log ?? []) addLog(entry);
  showNow();
  if (kept) {
    // 戻ってきた: 着いた所（進んでいる途中だったら、その行き先）から続ける
    // 通ってきた所から、体の中の時間も元に戻す
    const through = [...passed.filter((p) => p !== stop), stop].map((p) => p.at);
    if (world.jump && !detour) world.jump(through);
    else world.put(stop.at);
    if (kept.finished) void finish(true);
    else if (kept.moving && passed.at(-1) !== stop) arrive();
    else showFork();
  } else if (journey.id === "blood" && !world.travelsFirst) {
    world.put(stop.at);
    showFork();
  } else {
    // 初めの道（口・指先）を進んでから、最初の分かれ道
    moving = true;
    bar.className = "journey-bar moving right";
    bar.replaceChildren(h("div", { class: "journey-bar-head" }, h("b", {}, `出発: ${stop.title}`), h("span", { class: "journey-why" }, mission.lead)));
    inset();
    world.onArrive = () => {
      moving = false;
      world.onArrive = null;
      showFork();
    };
  }
  // 実際の形は、旅をするものに寄って始める
  if (real && remembered.follow && world.start) world.start();
  else world.views[0][1]();
  follow(stop);
}
