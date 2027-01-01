import * as THREE from "three";
import type { Vec3 } from "../landmarks";
import { cutById, type CutSite, type NerveCut } from "../nerve-cut";
import type { NerveGraph } from "./graph";

/**
 * 信号の流れる神経（神経を切る）。3Dの神経の部品をまとめて1枚の面にし、根元（脳・脊髄の側）からの道のり（src/nerve/graph.ts）を頂点に持たせて、
 * 光の粒が根元から先へ走るように描く。切ると切り口にすき間が開き、粒はそこで止まり、先は灰色になる。治るまで（grow）では、切り口から先へ黄色が伸びる
 */

/** 根元の側（up）と先の側（down）に一緒に見せる神経（図鑑の語。# のあとは部品の名前にこの言葉を含むものだけ） */
const PLEXUS = { sup: "superior-trunk-of-brachial-plexus", mid: "middle-trunk-of-brachial-plexus", inf: "inferior-trunk-of-brachial-plexus", roots: "roots-of-brachial-plexus" };
const FRONT_DIV = "anterior-divisions-of-brachial-plexus";
const BACK_DIV = "posterior-divisions-of-brachial-plexus";
const LEG_BRANCHES = ["deep-fibular-nerve", "superficial-fibular-nerve"];
const FOOT_BRANCHES = ["sural-nerve", "medial-sural-cutaneous-nerve", "medial-plantar-nerve", "lateral-plantar-nerve"];
const PATHS: Record<string, { up: string[]; down?: string[] }> = {
  "axillary-nerve": { up: [PLEXUS.roots, PLEXUS.sup, `${BACK_DIV}#Superior|superior_trunk`, "posterior-cord-of-brachial-plexus"] },
  "musculocutaneous-nerve": { up: [PLEXUS.roots, PLEXUS.sup, `${FRONT_DIV}#superior_trunk`, "lateral-cord-of-brachial-plexus"] },
  "radial-nerve": { up: [PLEXUS.roots, PLEXUS.sup, PLEXUS.mid, PLEXUS.inf, BACK_DIV, "posterior-cord-of-brachial-plexus"], down: ["posterior-interosseous-nerve"] },
  "median-nerve": { up: [PLEXUS.roots, PLEXUS.sup, PLEXUS.mid, PLEXUS.inf, FRONT_DIV, "lateral-cord-of-brachial-plexus", "medial-cord-of-brachial-plexus"] },
  "ulnar-nerve": { up: [PLEXUS.roots, PLEXUS.inf, `${FRONT_DIV}#inferior_trunk`, "medial-cord-of-brachial-plexus"] },
  "long-thoracic-nerve": { up: [PLEXUS.roots] },
  "suprascapular-nerve": { up: [PLEXUS.roots, PLEXUS.sup] },
  [PLEXUS.sup]: { up: [PLEXUS.roots], down: [`${FRONT_DIV}#superior_trunk`, `${BACK_DIV}#superior_trunk`, "lateral-cord-of-brachial-plexus", "posterior-cord-of-brachial-plexus", "suprascapular-nerve", "axillary-nerve", "musculocutaneous-nerve"] },
  [PLEXUS.inf]: { up: [PLEXUS.roots], down: [`${FRONT_DIV}#inferior_trunk`, "medial-cord-of-brachial-plexus", "ulnar-nerve", "medial-antebrachial-cutaneous-nerve"] },
  "femoral-nerve": { up: ["lumbar-plexus"], down: ["saphenous-nerve"] },
  "obturator-nerve": { up: ["lumbar-plexus"] },
  "superior-gluteal-nerve": { up: ["sacral-plexus"] },
  "inferior-gluteal-nerve": { up: ["sacral-plexus"] },
  "sciatic-nerve": { up: ["sacral-plexus"], down: ["common-fibular-nerve", ...LEG_BRANCHES, "tibial-nerve", ...FOOT_BRANCHES] },
  "common-fibular-nerve": { up: ["sciatic-nerve"], down: LEG_BRANCHES },
  "tibial-nerve": { up: ["sciatic-nerve"], down: FOOT_BRANCHES },
};
/** 1本の枝だけを切る所（その枝の先だけが止まる） */
const BRANCHES: Record<string, string> = {
  "median-nerve/forearm": "anterior-interosseous-nerve",
  "radial-nerve/forearm": "deep-branch-of-radial-nerve",
  "common-fibular-nerve/deep": "deep-fibular-nerve",
  "common-fibular-nerve/superficial": "superficial-fibular-nerve",
};
export const branchOf = (cut: NerveCut, site: CutSite): string | null => BRANCHES[`${cut.id}/${site.id}`] ?? null;
/** 神経の場面に見せる神経の語（根元の側・その神経・先の側） */
export function pathTerms(nerve: string): { up: string[]; own: string[]; down: string[] } {
  const path = PATHS[nerve];
  return { up: path?.up ?? [], own: cutById.has(nerve) ? [nerve] : [], down: path?.down ?? [] };
}
/** 語（#言葉）の右側の部品 */
export function pathElements(list: string[], elementsOf: (term: string) => string[], right: (element: string) => boolean): string[] {
  return [...new Set(list.flatMap((item) => {
    const [term, filter] = item.split("#");
    const test = filter ? new RegExp(filter) : null;
    return elementsOf(term).filter((element) => right(element) && (!test || test.test(element)));
  }))];
}

const LIVE = "#ffd23f";
const DEAD = "#878c93";

const VERTEX = `
attribute float aDist; attribute float aDead; attribute float aOwn;
varying float vDist; varying float vDead; varying float vOwn; varying vec3 vWorld; varying vec3 vN; varying vec3 vV;
uniform float uWide;
void main() {
  vDist = aDist; vDead = aDead; vOwn = aOwn;
  vec3 p = position + normal * uWide;
  vec4 view = modelViewMatrix * vec4(p, 1.0);
  vWorld = p; vN = normalize(normalMatrix * normal); vV = normalize(-view.xyz);
  gl_Position = projectionMatrix * view;
}`;
const FRAGMENT = `
varying float vDist; varying float vDead; varying float vOwn; varying vec3 vWorld; varying vec3 vN; varying vec3 vV;
uniform float uTime; uniform float uCut; uniform float uGap; uniform float uGrow; uniform vec3 uAt; uniform vec3 uLive; uniform vec3 uDead; uniform float uAlpha; uniform float uStill;
void main() {
  if (uCut > 0.0 && vDead > -0.5 && distance(vWorld, uAt) < uGap * uCut && vDead > 0.25) discard;
  // 切ったあと: 切り口より先は信号が来ない（uGrow は伸びてきた神経の先の、根元からの道のり）
  float dead = vDead * uCut * smoothstep(uGrow - 0.004, uGrow + 0.004, vDist);
  float grown = vDead * uCut * (1.0 - smoothstep(uGrow - 0.004, uGrow + 0.004, vDist));
  // 信号の粒: 16 cm おきに、根元から先へ
  float t = vDist / 0.16 - uTime;
  float x = fract(t);
  float pulse = exp(-pow((x - 0.5) / 0.055, 2.0)) + 0.35 * exp(-pow((x - 0.42) / 0.12, 2.0));
  pulse *= (1.0 - uStill) * (1.0 - dead) * (1.0 - 0.6 * grown);
  float rim = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.0);
  float lit = 0.72 + 0.28 * max(0.0, dot(normalize(vN), normalize(vec3(0.3, 0.7, 0.8))));
  vec3 live = uLive * lit * (0.62 + 0.38 * vOwn);
  vec3 color = mix(live, uDead * lit * 0.95, dead);
  color = mix(color, mix(live, vec3(1.0, 0.93, 0.62), 0.45), grown * 0.8);
  color += vec3(1.0, 0.97, 0.82) * pulse * (0.75 + 0.25 * vOwn);
  color += vec3(0.16) * rim * (1.0 - dead);
  // 伸びている先（成長円錐）
  float tip = vDead * uCut * exp(-pow((vDist - uGrow) / 0.006, 2.0)) * step(0.0001, uGrow);
  color = mix(color, vec3(0.45, 1.0, 0.62), tip);
  gl_FragColor = vec4(color, uAlpha * (1.0 - 0.25 * dead));
}`;

export class NerveSignal {
  readonly group = new THREE.Group();
  private readonly uniforms: Record<string, { value: number | THREE.Vector3 | THREE.Color }>[] = [];
  private readonly shared = {
    uTime: { value: 0 }, uCut: { value: 0 }, uGap: { value: 0.004 }, uGrow: { value: -1 }, uAt: { value: new THREE.Vector3() },
    uLive: { value: new THREE.Color(LIVE) }, uDead: { value: new THREE.Color(DEAD) }, uStill: { value: 0 },
  };

  constructor(readonly graph: NerveGraph, readonly point: Vec3, still: boolean, gap: number) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(graph.position, 3));
    geometry.setAttribute("normal", new THREE.BufferAttribute(graph.normal, 3));
    geometry.setAttribute("aDist", new THREE.BufferAttribute(graph.dist, 1));
    geometry.setAttribute("aDead", new THREE.BufferAttribute(graph.dead, 1));
    geometry.setAttribute("aOwn", new THREE.BufferAttribute(graph.own, 1));
    geometry.setIndex(new THREE.BufferAttribute(graph.index, 1));
    this.shared.uAt.value.set(...point);
    this.shared.uGap.value = gap;
    this.shared.uStill.value = still ? 1 : 0;
    // 手前の筋・骨に隠れた所も、うすく透かして見せる
    const make = (alpha: number, wide: number, front: boolean) => {
      const uniforms = { ...this.shared, uAlpha: { value: alpha }, uWide: { value: wide } };
      this.uniforms.push(uniforms);
      const mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({ uniforms, vertexShader: VERTEX, fragmentShader: FRAGMENT, transparent: !front, depthWrite: front, depthTest: front, toneMapped: false }));
      mesh.renderOrder = front ? 3 : 12;
      mesh.frustumCulled = false;
      this.group.add(mesh);
    };
    make(1, 0.0004, true);
    make(0.24, 0.0002, false);
  }

  /** 信号を進める（秒） */
  tick(seconds: number): void {
    this.shared.uTime.value = seconds * 1.1;
  }

  /** 切る前 0 → 切ったあと 1 */
  cut(t: number): void {
    this.shared.uCut.value = t;
  }

  /** 治るまで: 切り口からの長さ（m）まで神経が伸びた（null なら伸びていない） */
  grow(length: number | null): void {
    this.shared.uGrow.value = length === null ? -1 : this.graph.cutDist + length;
  }
}
