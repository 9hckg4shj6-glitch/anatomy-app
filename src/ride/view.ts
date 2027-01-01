import * as THREE from "three";
import { rideRate, type RealSegment, type RideRate, type SpeedContext } from "../journey-real";
import type { JourneyId } from "../journeys";
import { cyclic, type ValveKey } from "../motions";
import type { Probe } from "../ui/journey-real";
import type { AnatomyViewer, Ride } from "../viewer";
import { CAP_CAMERA, Surroundings } from "./around";
import { BloodFlow, Bolus, Exchanges, Valve } from "./life";
import { looksOf, type Exchange, type Look, type ValveName } from "./looks";
import { Axons } from "./nerve";
import { branchHoles, buildPath, readBase, spanAt, type RidePath, type Span } from "./path";
import { sharedUniforms } from "./shaders";
import { disposeTree, pointAt } from "./shapes";
import { cortexStill, eyeStill, retinaStill, spindleStill, synapseStill, villiStill, type Molecules, type Still } from "./stills";
import { TubeWall } from "./tube";

/**
 * からだの旅の「中から見る」（docs/からだの旅.md）。旅をするものの今の区間と位置（Probe）を受け取り、管・神経の中の場面を組み立てて、
 * 後ろからついていくカメラで映す。区間の中の位置は外から見るときと同じなので、いつでも切り替えられる
 */

const VALVE_FLOW: Record<ValveName, ValveKey> = { tricuspid: "ti", pulmonary: "po", mitral: "mi", aortic: "ao" };
const VALVE_NAME: Record<ValveName, string> = { tricuspid: "三尖弁", pulmonary: "肺動脈弁", mitral: "僧帽弁", aortic: "大動脈弁" };

interface Tag {
  text: string;
  element: HTMLElement;
  line: HTMLElement;
  /** 出す所（画面に出す位置を返す。出さないときは null） */
  at: () => THREE.Vector3 | null;
  /** 先に置く順 */
  first: boolean;
  shown: number;
}

/** 区間の名前から、枝の札の名前（「左鎖骨下動脈」など。先の名前は省く） */
const branchLabel = (name: string) => `${name.split(" → ")[0].replace(/（.*$/, "")}の入口`;

export class RideView implements Ride {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(66, 1, 0.05, 90);
  private readonly shared = sharedUniforms();
  private readonly wall: TubeWall;
  private readonly around: Surroundings;
  private readonly exchanges: Exchanges;
  private readonly axons: Axons;
  private readonly blood: BloodFlow | null = null;
  private readonly bolus: Bolus | null = null;
  private valves: Valve[] = [];
  private still: { id: string; still: Still } | null = null;
  private path: RidePath | null = null;
  private key = "";
  private tags: Tag[] = [];
  private readonly layer = document.createElement("div");
  private readonly background = new THREE.Color();
  private readonly fog = new THREE.Color("#200a0a");
  private time = 0;
  private fade = 0;
  private place = { off: 0.3, back: 2.4, ahead: 4, angle: 0.3 };
  private readonly hero = new THREE.Vector3();
  private look: Look | null = null;
  private lastQ = 0;
  private turn = { yaw: 0, pitch: 0, held: false, rest: 0 };
  private composed = false;
  private readonly control = new AbortController();
  private readonly target = new THREE.Vector3();
  private pulse = 0;

  constructor(private readonly viewer: AnatomyViewer, private readonly journey: JourneyId, private readonly mission: string, traveler: string, private readonly molecules: Molecules, private readonly planned: ReadonlySet<string>) {
    this.wall = new TubeWall(this.shared);
    this.around = new Surroundings(this.shared);
    this.exchanges = new Exchanges(this.shared);
    this.axons = new Axons(this.shared);
    this.scene.add(this.wall.group, this.around.group, this.exchanges.group, this.axons.group);
    if (journey === "blood") this.scene.add((this.blood = new BloodFlow(this.shared)).group);
    if (journey === "food") this.scene.add((this.bolus = new Bolus(this.shared)).group);
    this.layer.className = "ride-tags";
    viewer.frameElement.append(this.layer);
    this.scene.background = this.background;
    this.heroTag = this.makeTag(journey === "blood" ? "あなた（赤血球）" : traveler, () => this.hero, true, "tracer");
    this.listen();
  }

  private readonly heroTag: Tag;

  /** その区間に、中から見る場面があるか */
  static has(journey: JourneyId, segment: string): boolean {
    return !!looksOf(journey, segment);
  }

  /** 区間ごとの進み方（src/ui/journey-real.ts の setRideRates に渡す） */
  rates(segments: Map<string, RealSegment>, speed: SpeedContext): (id: string, f: number) => RideRate {
    const cache = new Map<string, { to: number; rate: RideRate }[]>();
    return (id, f) => {
      let list = cache.get(id);
      if (!list) {
        const segment = segments.get(id)!;
        const parts = looksOf(this.journey, id) ?? [{ from: 0, to: 1, look: { seconds: 3 } as Look }];
        list = parts.map(({ from, to, look }) => ({ to, rate: rideRate(speed, segment, from, to, look.seconds, !!look.valve || id === "rv" || id === "lv") }));
        cache.set(id, list);
      }
      return (list.find((part) => f <= part.to) ?? list[list.length - 1]).rate;
    };
  }

  // ---------------------------------------------------------------- 場面の組み立て

  private build(probe: Probe): void {
    const route = probe.route.flatMap((id) => {
      const segment = probe.segments.get(id)!;
      // 長さの無い区間（右心房に着いた、など）は、前後の区間の中で見せる
      if (segment.line.length < 1e-4 && probe.route.length > 1) return [];
      return (looksOf(this.journey, id) ?? []).map((part) => ({ segment, ...part }));
    });
    this.clearTags();
    for (const valve of this.valves) {
      this.scene.remove(valve.group);
      valve.dispose();
    }
    this.valves = [];
    this.path = null;
    if (!route.length) return;
    const path = buildPath(route);
    this.path = path;
    // 管の壁に開く枝の口
    const holes: { q: number; angle: number; size: number; sign: 1 | -1 }[] = [];
    for (const hole of branchHoles(path, probe.route, probe.segments, this.planned).slice(0, 5)) {
      const papilla = hole.id === "bile" || hole.id === "pancreatic-duct";
      // 胆汁と膵液の出口は、もり上がった乳頭1つ
      if (hole.id === "pancreatic-duct") continue;
      const size = papilla ? 0.34 : 0.46;
      holes.push({ q: hole.q, angle: hole.angle, size, sign: papilla ? -1 : 1 });
      const at = new THREE.Vector3();
      const text = papilla ? "大十二指腸乳頭（胆汁と膵液の出口）" : branchLabel(probe.segments.get(hole.id)!.data.name);
      this.addTag(text, () => this.ahead(hole.q) ? pointAt(path, hole.q, hole.angle, readBase(path, hole.q) * (papilla ? 0.75 : 0.98), at) : null, true);
    }
    this.wall.setPath(path, holes);
    this.around.build(path);
    this.exchanges.build(path);
    this.axons.build(path);
    for (const span of path.spans) {
      if (span.look.valve) {
        const valve = new Valve(this.shared, path, span.q1, span.look.valve);
        this.valves.push(valve);
        const at = new THREE.Vector3();
        pointAt(path, span.q1, 1.2, 1.15, at);
        this.addTag(VALVE_NAME[span.look.valve], () => (this.ahead(span.q1) ? at : null), true);
      }
      if (/-(leg|arm)-v$/.test(span.id)) for (const k of [0.28, 0.55, 0.82]) this.valves.push(new Valve(this.shared, path, span.q0 + (span.q1 - span.q0) * k, "vein"));
      for (const [f, angle, rho, text] of span.look.tags ?? []) {
        const q = span.q0 + (span.q1 - span.q0) * f;
        const a = (angle * Math.PI) / 180;
        const at = new THREE.Vector3();
        const capillary = span.look.world === "tube" && span.look.alpha < 1;
        pointAt(path, q, capillary && angle === 200 ? CAP_CAMERA + Math.PI : a, rho * (capillary || span.look.world === "nerve" ? 1 : readBase(path, q)), at);
        this.addTag(text, () => (this.ahead(q) && spanAt(path, this.lastQ).look.world === span.look.world ? at : null));
      }
    }
    for (const valve of this.valves) this.scene.add(valve.group);
    // 1コマ目から主役が正しい所にいるように
    this.lastQ = path.spans[0].q0;
  }

  private ahead(q: number): boolean {
    return q > this.lastQ - 1 && q < this.lastQ + 13;
  }

  private stillOf(span: Span): Still {
    // 眼の中は、角膜から網膜まで1つの場面を通す
    const id = span.look.world === "eye" ? "eye" : `${span.id}:${span.from}`;
    if (this.still?.id === id) return this.still.still;
    this.dropStill();
    const { look } = span;
    const still = look.world === "synapse" ? synapseStill(this.shared, look, this.molecules)
      : look.world === "cortex" ? cortexStill(this.shared)
      : look.world === "spindle" ? spindleStill(this.shared)
      : look.world === "villi" ? villiStill(this.shared)
      : look.world === "retina" ? retinaStill(this.shared)
      : eyeStill(this.shared, this.mission === "right");
    still.group.traverse((node) => (node.frustumCulled = false));
    this.scene.add(still.group);
    this.still = { id, still };
    return still;
  }

  private dropStill(): void {
    if (!this.still) return;
    this.scene.remove(this.still.still.group);
    disposeTree(this.still.still.group);
    this.still = null;
  }

  // ---------------------------------------------------------------- 毎フレーム

  /** 見られること（説明）と、出入りする物質（凡例） */
  get now(): { name?: string; see: string; exchange: readonly Exchange[]; still: boolean } | null {
    const { look } = this;
    return look ? { name: look.name, see: look.see, exchange: look.exchange ?? [], still: look.world !== "tube" && look.world !== "nerve" } : null;
  }

  /** 旅の時間を進める。dt は画面の秒（止めているときは 0） */
  step(probe: Probe, dt: number): void {
    const key = probe.route.join(">");
    if (key !== this.key) {
      this.key = key;
      this.build(probe);
      this.fade = 0;
    }
    this.time += dt;
    const { path } = this;
    if (!path) return;
    const id = probe.route[probe.index];
    const span = path.spans.find((s) => s.id === id && probe.f <= s.to + 1e-6) ?? path.spans.find((s) => s.id === id) ?? path.spans[path.spans.length - 1];
    const inner = Math.min(1, Math.max(0, (probe.f - span.from) / (span.to - span.from)));
    const present = path.spans.some((s) => s.id === id);
    const q = present ? span.q0 + (span.q1 - span.q0) * inner : probe.index === 0 ? path.spans[0].q0 : path.spans[path.spans.length - 1].q1;
    if (this.look && (this.look.world !== span.look.world || (span.look.world === "synapse" && this.look !== span.look))) this.fade = 0;
    this.look = span.look;
    const moved = Math.max(0, q - this.lastQ);
    this.lastQ = q;
    this.fade = Math.min(1, this.fade + Math.max(dt, 1 / 120) / 0.55);

    // 心臓の拍動: 動脈のふくらみ・心室の縮み・弁
    const { cycle, peaks } = probe.speed;
    const flow = (valve: ValveKey) => (cycle ? Math.max(0, cyclic(cycle.flow[valve], probe.beat)) / (peaks?.[valve] || 1) : 0);
    if (cycle) {
      this.pulse += (flow("ao") - this.pulse) * (1 - Math.exp(-dt * 5));
      this.shared.uPulse.value = this.pulse;
      const pump = span.id === "rv" || span.id === "pv" ? flow("po") : span.id === "lv" || span.id === "av" ? flow("ao") : 0.4 * (1 - Math.max(flow("ti"), flow("mi")));
      this.shared.uSqueeze.value += (pump - this.shared.uSqueeze.value) * (1 - Math.exp(-dt * 6));
      for (const valve of this.valves) valve.set(Math.max(this.passing(valve.q, q), valve.name === "vein" ? 0.55 + 0.45 * Math.sin(this.time * 1.5 + valve.q) : Math.min(1, flow(VALVE_FLOW[valve.name]) * 3.2)));
    }
    this.shared.uTime.value = this.time;
    this.fog.set(span.look.fog);
    this.shared.uFog.value.lerp(this.fog, this.fade < 0.1 ? 1 : 1 - Math.exp(-dt * 2));

    const tube = span.look.world === "tube";
    const nerve = span.look.world === "nerve";
    this.wall.group.visible = this.around.group.visible = this.exchanges.group.visible = tube;
    this.axons.group.visible = nerve;
    for (const valve of this.valves) valve.group.visible = tube && Math.abs(valve.q - q) < 26;
    if (this.blood) this.blood.group.visible = tube;
    if (this.bolus) this.bolus.group.visible = tube;
    if (tube || nerve) {
      if (this.still) this.dropStill();
      this.ridePath(path, span, q, dt, moved, probe.arrived);
    } else {
      const still = this.stillOf(span);
      const f = this.stillPart(span, present ? inner : probe.index ? 1 : 0);
      still.update(f, this.time);
      still.camera(f, this.time, this.camera.position, this.target);
      this.hero.copy(still.hero);
      this.camera.up.set(0, 1, 0);
      this.aim(dt);
    }
  }

  /** 主役が通ってからカメラが抜けるまで、弁は開けておく（閉じた尖で画面がふさがらないように） */
  private passing(valve: number, q: number): number {
    const before = Math.min(1, Math.max(0, (q - valve + 0.8) / 0.6));
    const after = Math.min(1, Math.max(0, (valve + 1.9 - (q - this.place.back)) / 0.6));
    return Math.min(before, after);
  }

  /** 管・神経にそって、後ろからついていくカメラ */
  private ridePath(path: RidePath, span: Span, q: number, dt: number, moved: number, arrived: boolean): void {
    const { look } = span;
    const capillary = look.world === "tube" && look.alpha < 1;
    const wall = readBase(path, q);
    const want = look.world === "nerve" ? { off: 2.4, back: 4.7, ahead: 2.2, angle: 0.25 }
      : capillary ? { off: look.tissue === "liver" ? 3.5 : 3.1, back: 2.6, ahead: 1.5, angle: CAP_CAMERA }
      : this.journey === "food" ? { off: look.wall === "stomach" ? wall * 0.55 : look.wall === "esophagus" ? 0.16 : 0.4 * wall, back: look.wall === "stomach" ? 5.4 : look.wall === "esophagus" ? 2.9 : 3.4, ahead: 2.4, angle: 0.15 }
      : { off: 0.3 * wall, back: look.wall === "chamber" ? 3 : 2.3, ahead: 4.2, angle: 0.5 };
    const ease = this.fade < 0.05 ? 1 : 1 - Math.exp(-dt * 2.2);
    for (const k of ["off", "back", "ahead", "angle"] as const) this.place[k] += (want[k] - this.place[k]) * ease;
    const eye = Math.max(1, q - this.place.back);
    this.shared.uHero.value = q;
    this.wall.place(eye);
    pointAt(path, eye, this.place.angle, this.place.off, this.camera.position);
    pointAt(path, q + this.place.ahead, 0, 0, this.target);
    // 曲がり角でも、主役が画面から外れないように
    this.target.lerp(pointAt(path, q + 0.8, 0, 0, this.hero), capillary || look.world === "nerve" ? 0.6 : 0.45);
    // 上の向きは、道の枠の N
    pointAt(path, eye, 0, 1, this.camera.up).sub(pointAt(path, eye, 0, 0, this.hero));
    if (this.blood) {
      // 着いて待っている間も、まわりの血は流れ続ける
      const idle = arrived || moved < 1e-5 ? (0.35 + this.pulse * 3.4) * dt * (look.valve && !arrived ? 0.15 : 1) : 0;
      this.blood.update(path, eye, this.camera.position, q, moved + (capillary ? 0 : idle), this.time);
      this.hero.copy(this.blood.heroAt);
      if (capillary) this.exchanges.update(path, q, this.time, CAP_CAMERA + Math.PI);
      this.exchanges.group.visible = capillary;
    } else if (this.bolus) {
      this.bolus.update(path, q, this.time, dt);
      this.hero.copy(this.bolus.heroAt);
    } else {
      this.axons.update(path, q, this.time);
      this.hero.copy(this.axons.heroAt);
    }
    this.aim(dt);
  }

  /** 指で見回した分を足して、向きを決める。離すとゆっくり前に戻る */
  private aim(dt: number): void {
    const { turn, camera } = this;
    if (!turn.held && (turn.rest += dt) > 2.2) {
      const back = Math.exp(-dt * 1.6);
      turn.yaw *= back;
      turn.pitch *= back;
    }
    camera.lookAt(this.target);
    camera.rotateY(turn.yaw);
    camera.rotateX(turn.pitch);
    camera.updateMatrixWorld();
  }

  private listen(): void {
    const canvas = this.viewer.canvas;
    const { signal } = this.control;
    let last: { id: number; x: number; y: number } | null = null;
    canvas.addEventListener("pointerdown", (event) => {
      if (last) return;
      last = { id: event.pointerId, x: event.clientX, y: event.clientY };
      this.turn.held = true;
      canvas.setPointerCapture(event.pointerId);
    }, { signal });
    canvas.addEventListener("pointermove", (event) => {
      if (!last || event.pointerId !== last.id) return;
      const k = 2.1 / Math.max(300, canvas.clientWidth);
      this.turn.yaw = Math.min(2.6, Math.max(-2.6, this.turn.yaw + (event.clientX - last.x) * k));
      this.turn.pitch = Math.min(1.1, Math.max(-1.1, this.turn.pitch + (event.clientY - last.y) * k));
      last = { id: last.id, x: event.clientX, y: event.clientY };
    }, { signal });
    const up = (event: PointerEvent) => {
      if (event.pointerId !== last?.id) return;
      last = null;
      this.turn.held = false;
      this.turn.rest = 0;
    };
    canvas.addEventListener("pointerup", up, { signal });
    canvas.addEventListener("pointercancel", up, { signal });
  }

  // ---------------------------------------------------------------- 札

  private makeTag(text: string, at: () => THREE.Vector3 | null, first = false, kind = ""): Tag {
    const element = document.createElement("span");
    element.className = `ride-tag ${kind}`;
    element.textContent = text;
    const line = document.createElement("i");
    line.className = "ride-tag-line";
    element.style.opacity = line.style.opacity = "0";
    this.layer.append(line, element);
    return { text, element, line, at, first, shown: 0 };
  }

  private addTag(text: string, at: () => THREE.Vector3 | null, first = false): void {
    this.tags.push(this.makeTag(text, at, first));
  }

  private clearTags(): void {
    for (const tag of this.tags) {
      tag.element.remove();
      tag.line.remove();
    }
    this.tags = [];
    for (const tag of this.stillTags?.tags ?? []) {
      tag.element.remove();
      tag.line.remove();
    }
    this.stillTags = null;
  }

  private stillTags: { still: Still; tags: Tag[] } | null = null;

  /** 中の札を出すか（外から見ている間は出さない） */
  setShown(on: boolean): void {
    this.layer.hidden = !on;
  }

  /** 名前を出すか */
  showNames(on: boolean): void {
    this.layer.classList.toggle("quiet", !on);
  }

  /** 下の帯・上の地図が覆う高さ（px）。札をその間に置く */
  inset = { top: 0, bottom: 0 };
  /** 札を重ねない物（地図・数値） */
  avoid: HTMLElement[] = [];

  private placeTags(width: number, height: number): void {
    const still = this.still?.still;
    if (still && this.stillTags?.still !== still) {
      for (const tag of this.stillTags?.tags ?? []) {
        tag.element.remove();
        tag.line.remove();
      }
      this.stillTags = { still, tags: still.tags.map((t) => this.makeTag(t.text, () => {
        const f = this.stillF;
        return f >= t.from && f <= t.to ? t.at : null;
      })) };
    }
    const frame = this.layer.getBoundingClientRect();
    // 網膜で、光は電気の信号に変わる
    if (this.journey === "light" && this.look) this.heroTag.element.textContent = this.look.world === "eye" || (this.look.world === "retina" && this.stillF < 0.34) ? "光" : "信号";
    const boxes: { x: number; y: number; w: number; h: number }[] = this.avoid.map((item) => {
      const r = item.getBoundingClientRect();
      return { x: r.left - frame.left, y: r.top - frame.top, w: r.width, h: r.height };
    });
    // 右上のボタン
    boxes.push({ x: width - 92, y: 0, w: 92, h: 46 });
    const v = new THREE.Vector3();
    const list = [this.heroTag, ...this.tags.filter((t) => t.first), ...this.tags.filter((t) => !t.first), ...(still ? this.stillTags?.tags ?? [] : [])];
    const bottom = height - this.inset.bottom;
    let count = 0;
    for (const tag of list) {
      const at = this.fade > 0.5 && count < 5 ? tag.at() : null;
      let visible = false;
      if (at) {
        v.copy(at).applyMatrix4(this.camera.matrixWorldInverse);
        const depth = -v.z;
        v.applyMatrix4(this.camera.projectionMatrix);
        const px = ((v.x + 1) / 2) * width;
        const py = ((1 - v.y) / 2) * height;
        if (depth > 0.5 && depth < 24 && px > 4 && px < width - 4 && py > this.inset.top && py < bottom) {
          const w = tag.element.offsetWidth;
          const h = tag.element.offsetHeight;
          // 点の上・下・横のうち、あいている所
          for (const [dx, dy] of [[0, -34], [0, 30], [w / 2 + 26, -14], [-w / 2 - 26, -14], [0, -66], [w / 2 + 26, 32], [-w / 2 - 26, 32]]) {
            const x = Math.min(width - w - 6, Math.max(6, px + dx - w / 2));
            const y = py + dy - h / 2;
            if (y < this.inset.top + 4 || y + h > bottom - 4) continue;
            if (boxes.some((b) => x < b.x + b.w + 5 && x + w + 5 > b.x && y < b.y + b.h + 4 && y + h + 4 > b.y)) continue;
            boxes.push({ x, y, w, h });
            tag.element.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
            const ex = x + w / 2;
            const ey = dy < 0 ? y + h : y;
            tag.line.style.width = `${Math.hypot(px - ex, py - ey).toFixed(1)}px`;
            tag.line.style.transform = `translate(${ex.toFixed(1)}px, ${ey.toFixed(1)}px) rotate(${Math.atan2(py - ey, px - ex).toFixed(3)}rad)`;
            visible = true;
            count++;
            break;
          }
        }
      }
      tag.shown += ((visible ? 1 : 0) - tag.shown) * 0.16;
      tag.element.style.opacity = tag.line.style.opacity = visible || tag.shown > 0.02 ? (visible ? tag.shown : tag.shown * 0.6).toFixed(2) : "0";
    }
  }

  private get stillF(): number {
    const { path, lastQ } = this;
    if (!path) return 0;
    const span = spanAt(path, lastQ);
    return this.stillPart(span, (lastQ - span.q0) / (span.q1 - span.q0));
  }

  /** 区間の中の位置 → 場面の中の位置（1つの場面を、いくつかの区間に分けて使うとき） */
  private stillPart(span: Span, f: number): number {
    const [from, to] = span.look.range ?? [0, 1];
    return from + (to - from) * f;
  }

  frame(width: number, height: number, composed: boolean): void {
    this.composed = composed;
    // 下の帯に隠れないよう、場面の真ん中を、帯の上の所の真ん中へ寄せる
    const shift = Math.round(this.inset.bottom * 0.42);
    const view = this.camera.view;
    if (!view?.enabled || view.fullWidth !== width || view.fullHeight !== height || view.offsetY !== shift) this.camera.setViewOffset(width, height, 0, shift, width, height);
    const ease = this.fade * this.fade * (3 - 2 * this.fade);
    this.shared.uDim.value = ease;
    const { r, g, b } = this.shared.uFog.value;
    // 後処理を通さないときは、背景だけ色の階調（PBR Neutral）が掛からないので、ここで同じ分だけ暗くする
    const low = Math.min(r, g, b) * ease;
    const toe = this.composed ? 0 : low < 0.08 ? low - 6.25 * low * low : 0.04;
    this.background.setRGB(Math.max(0, r * ease - toe), Math.max(0, g * ease - toe), Math.max(0, b * ease - toe));
    this.placeTags(width, height);
  }

  dispose(): void {
    this.control.abort();
    this.layer.remove();
    this.dropStill();
    this.wall.dispose();
    for (const valve of this.valves) valve.dispose();
    disposeTree(this.scene);
  }
}
