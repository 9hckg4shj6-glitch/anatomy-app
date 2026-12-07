import * as THREE from "three";
import type { Vec3 } from "../landmarks";
import type { Dots } from "../viewer";
import { clear, glow, plastic, random, smoothstep } from "./common";
import type { SchematicModel, SchematicTagSpec } from "./schematic";

/**
 * 動きの図鑑「骨格筋の収縮（滑走説）」の模型（docs/動きの図鑑.md「動きを増やす」）。
 * 筋原線維の1つのサルコメア（Z線〜Z線）と、両どなりのサルコメアの半分を、1 µm＝10 cm の作り物で立体にする（x が筋の長さの向き）。
 * 太いフィラメント（ミオシン。長さ 1.6 µm＝A帯で変わらない）と細いフィラメント（アクチン。Z線から 1.0 µm）が、
 * ミオシン頭部の首振り（クロスブリッジの回転）でたぐり寄せられ、サルコメアが 2.6 µm → 2.0 µm に縮む（I帯・H帯が狭くなる）。
 * 興奮 → T管 → 筋小胞体から Ca²⁺ → トロポニンに結合 → トロポミオシンがずれる → 頭部が結合 → 首振り → ATP で離れる → 構え直す、
 * Ca²⁺ が筋小胞体へ戻ると弛緩する、を1周で見せる。時間は分子の速さではなく、順番が分かるように引き延ばした模式
 */

const REST = 26; // サルコメアの長さ（cm＝0.1 µm）。弛緩 2.6 µm
const SHORT = 20; // 縮んだ長さ 2.0 µm
const THICK = 8; // 太いフィラメントの半分の長さ（A帯 1.6 µm）
const BARE = 1; // 頭部の無い所（M線の両側）
const THIN = 10; // 細いフィラメントの長さ（Z線から 1.0 µm）
const ROWS_THICK = [-3, 0, 3];
const ROWS_THIN = [-4.5, -1.5, 1.5, 4.5];
const HEAD_STEP = 0.72;
const COCKED = THREE.MathUtils.degToRad(38);
const STROKES = 3; // 縮む間に1つの頭部が首を振る回数

/** 1周の中の出来事の時刻（0〜1） */
export const SARCOMERE_SPANS = [
  { key: "rest", from: 0, to: 0.1 },
  { key: "excite", from: 0.1, to: 0.2 },
  { key: "calcium", from: 0.2, to: 0.3 },
  { key: "bind", from: 0.3, to: 0.4 },
  { key: "stroke", from: 0.4, to: 0.7 },
  { key: "release", from: 0.7, to: 0.85 },
  { key: "relax", from: 0.85, to: 1 },
];

/** u の時点の Ca²⁺（0〜1）・頭部が結合できる度合い・サルコメアの長さ（cm） */
export function sarcomereState(u: number): { calcium: number; active: number; length: number; excite: number } {
  const calcium = smoothstep(0.19, 0.28, u) * (1 - smoothstep(0.7, 0.83, u));
  const active = smoothstep(0.27, 0.33, u) * (1 - smoothstep(0.72, 0.8, u));
  const shorten = smoothstep(0.38, 0.7, u) * (1 - smoothstep(0.86, 0.99, u));
  const excite = u >= 0.1 && u < 0.22 ? Math.sin(Math.PI * ((u - 0.1) / 0.12)) : 0;
  return { calcium, active, length: REST + (SHORT - REST) * shorten, excite };
}

/** 頭部の位相（0〜1）: 0〜0.15 結合・0.15〜0.45 首振り・0.45〜0.55 ATP で離れる・0.55〜0.85 構え直す・0.85〜1 構えて待つ */
function headAngle(phase: number): { angle: number; attached: number; state: "bound" | "stroke" | "atp" | "cocked" } {
  if (phase < 0.15) return { angle: COCKED, attached: smoothstep(0, 0.12, phase), state: "bound" };
  if (phase < 0.45) return { angle: COCKED - 2 * COCKED * smoothstep(0.15, 0.45, phase), attached: 1, state: "stroke" };
  if (phase < 0.55) return { angle: -COCKED, attached: 1 - smoothstep(0.45, 0.55, phase), state: "atp" };
  if (phase < 0.85) return { angle: -COCKED + 2 * COCKED * smoothstep(0.55, 0.85, phase), attached: 0, state: "atp" };
  return { angle: COCKED, attached: 0, state: "cocked" };
}

const HEAD_COLOR = { cocked: new THREE.Color("#e8973a"), bound: new THREE.Color("#e0503c"), stroke: new THREE.Color("#e0503c"), atp: new THREE.Color("#f0d44a") };

export function buildSarcomere(): SchematicModel {
  const root = new THREE.Group();
  const rnd = random(11);
  const tags: SchematicTagSpec[] = [];
  // スマホでは出さない札（帯・フィラメント・頭部・Ca²⁺ は出す）
  const MINOR = new Set(["m-line", "tropomyosin", "troponin", "titin", "sr", "t-tubule", "length"]);
  const tag = (key: string, text: string, kind: string, at: Vec3, note?: string) => {
    const t: SchematicTagSpec = { key, text, kind, at, note, minor: MINOR.has(key) };
    tags.push(t);
    return t;
  };

  // ---------------------------------------------------------------- 太いフィラメント（ミオシン）: 中央と両どなりの一部
  const thickMat = plastic("#b0603f", { roughness: 0.55 });
  const ghostThick = clear("#b0603f", 0.28);
  const thickGeo = new THREE.CylinderGeometry(0.34, 0.34, THICK * 2, 14, 1);
  thickGeo.rotateZ(Math.PI / 2);
  const stubGeo = new THREE.CylinderGeometry(0.34, 0.34, 5, 12, 1);
  stubGeo.rotateZ(Math.PI / 2);
  const neighbors: THREE.Mesh[] = [];
  for (const y of ROWS_THICK) {
    const mesh = new THREE.Mesh(thickGeo, thickMat);
    mesh.position.set(0, y, 0);
    mesh.userData.pick = "thick";
    root.add(mesh);
    for (const side of [-1, 1]) {
      const stub = new THREE.Mesh(stubGeo, ghostThick);
      stub.position.set(side * 20, y, 0);
      stub.userData.side = side;
      stub.userData.pick = "thick";
      neighbors.push(stub);
      root.add(stub);
    }
  }
  // M線（太いフィラメントの真ん中）
  const mLine = new THREE.Mesh(new THREE.BoxGeometry(0.22, 8.6, 2.2), plastic("#c9b9a2"));
  mLine.userData.pick = "m-line";
  root.add(mLine);

  // ---------------------------------------------------------------- 細いフィラメント（アクチンの2本のらせん＋トロポミオシン＋トロポニン）
  const actinGeo = (() => {
    const parts: THREE.BufferGeometry[] = [];
    const bead = new THREE.SphereGeometry(0.24, 10, 8);
    for (let k = 0; k * 0.5 < THIN; k++) {
      for (const strand of [0, 1]) {
        const psi = k * 0.52 + strand * Math.PI;
        const g = bead.clone();
        g.translate(k * 0.5 + 0.25, Math.cos(psi) * 0.2, Math.sin(psi) * 0.2);
        parts.push(g);
      }
    }
    return mergeGeometries(parts);
  })();
  const tropoGeo = (() => {
    const pts: THREE.Vector3[] = [];
    for (let k = 0; k <= 60; k++) {
      const x = (k / 60) * THIN;
      const psi = (x / 0.5) * 0.52 + Math.PI / 2;
      pts.push(new THREE.Vector3(x, Math.cos(psi) * 0.42, Math.sin(psi) * 0.42));
    }
    return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 120, 0.09, 6, false);
  })();
  const troponinGeo = new THREE.SphereGeometry(0.3, 10, 8);
  const actinMat = plastic("#5f86c9", { roughness: 0.4 });
  const actinGhost = clear("#5f86c9", 0.3);
  const tropoMat = plastic("#8a5fc0");
  const troponinMat = plastic("#6d7f8f");
  /** 細いフィラメントの群: side は付く Z線（-1＝左の Z線・+1＝右の Z線）、out は両どなりへのびる側 */
  const thins: { group: THREE.Group; side: number; out: boolean; tropo: THREE.Mesh; troponins: THREE.Mesh[] }[] = [];
  const troponinSites: { thin: number; x: number; y: number }[] = [];
  for (const y of ROWS_THIN) {
    for (const side of [-1, 1]) {
      for (const out of [false, true]) {
        const group = new THREE.Group();
        const actin = new THREE.Mesh(actinGeo, out ? actinGhost : actinMat);
        actin.userData.pick = "actin";
        const tropo = new THREE.Mesh(tropoGeo, out ? actinGhost : tropoMat);
        tropo.userData.pick = "tropomyosin";
        group.add(actin, tropo);
        const troponins: THREE.Mesh[] = [];
        if (!out) {
          for (let x = 1.4; x < THIN; x += 2.4) {
            const t = new THREE.Mesh(troponinGeo, troponinMat);
            t.position.set(x, 0.42, 0.18);
            t.userData.pick = "troponin";
            troponins.push(t);
            group.add(t);
            troponinSites.push({ thin: thins.length, x, y });
          }
        }
        // 群の x の向き: 中のサルコメアへは Z線から中央へ、両どなりへは Z線から外へ
        group.scale.x = (out ? 1 : -1) * side;
        group.position.y = y;
        root.add(group);
        thins.push({ group, side, out, tropo, troponins });
      }
    }
  }

  // ---------------------------------------------------------------- Z線・タイチン
  const zMat = plastic("#3b3a37", { roughness: 0.6 });
  const zGeo = new THREE.BoxGeometry(0.34, 11.4, 3.2);
  const zDiscs = [-1, 1].map((side) => {
    const z = new THREE.Mesh(zGeo, zMat);
    z.userData.pick = "z-line";
    root.add(z);
    return { mesh: z, side };
  });
  const titinGeo = (() => {
    const pts: THREE.Vector3[] = [];
    for (let k = 0; k <= 160; k++) {
      const x = k / 160;
      pts.push(new THREE.Vector3(x, Math.cos(x * Math.PI * 14) * 0.16, Math.sin(x * Math.PI * 14) * 0.16 + 0.5));
    }
    return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 200, 0.045, 5, false);
  })();
  const titinMat = plastic("#d8c46a");
  const titins: { mesh: THREE.Mesh; side: number }[] = [];
  for (const y of ROWS_THICK) {
    for (const side of [-1, 1]) {
      const mesh = new THREE.Mesh(titinGeo, titinMat);
      mesh.position.y = y;
      mesh.userData.pick = "titin";
      titins.push({ mesh, side });
      root.add(mesh);
    }
  }

  // ---------------------------------------------------------------- ミオシン頭部（首と頭。1つずつ首を振る）
  type Head = { x: number; y: number; dir: number; side: number; offset: number };
  const heads: Head[] = [];
  for (const y of ROWS_THICK) {
    for (const side of [-1, 1]) {
      for (let x = BARE + 0.4; x < THICK - 0.2; x += HEAD_STEP) {
        for (const dir of [-1, 1]) {
          // いちばん外の太いフィラメントの外側には細いフィラメントがある（ROWS_THIN の ±4.5）
          heads.push({ x: side * x, y, dir, side, offset: rnd() });
        }
      }
    }
  }
  const neckGeo = new THREE.CylinderGeometry(0.07, 0.07, 1, 6);
  neckGeo.translate(0, 0.5, 0);
  const headGeo = new THREE.SphereGeometry(1, 12, 9);
  headGeo.scale(0.36, 0.22, 0.24);
  const neckMesh = new THREE.InstancedMesh(neckGeo, plastic("#a85a3c"), heads.length);
  const headMesh = new THREE.InstancedMesh(headGeo, new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.45 }), heads.length);
  neckMesh.userData.pick = headMesh.userData.pick = "myosin-head";
  for (const mesh of [neckMesh, headMesh]) {
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    root.add(mesh);
  }
  headMesh.setColorAt(0, HEAD_COLOR.cocked);

  // ---------------------------------------------------------------- 筋小胞体・T管・筋の膜（興奮が伝わる）
  const srMat = clear("#7fc4d8", 0.22, { emissive: "#0b2a33" });
  const srGeo = new THREE.CapsuleGeometry(0.55, 12, 6, 12);
  srGeo.rotateZ(Math.PI / 2);
  for (const y of [-6.3, 6.3]) {
    const sr = new THREE.Mesh(srGeo, srMat);
    sr.position.set(0, y, -0.6);
    sr.userData.pick = "sr";
    root.add(sr);
    for (const x of [-THICK, THICK]) {
      const cistern = new THREE.Mesh(new THREE.SphereGeometry(0.95, 14, 10), srMat);
      cistern.position.set(x, y, -0.6);
      cistern.userData.pick = "sr";
      root.add(cistern);
    }
  }
  const tMat = clear("#9fd6ff", 0.35, { emissive: "#123e5c" });
  for (const x of [-THICK, THICK]) {
    const t = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 15, 10), tMat);
    t.position.set(x, 0, -1.8);
    t.userData.pick = "t-tubule";
    root.add(t);
  }
  const membrane = new THREE.Mesh(new THREE.BoxGeometry(46, 0.14, 3.6), clear("#e2b2a0", 0.3, { emissive: "#2a0f08" }));
  membrane.position.set(0, 7.6, 0);
  membrane.userData.pick = "sarcolemma";
  root.add(membrane);
  const wave = new THREE.Mesh(new THREE.SphereGeometry(0.55, 14, 10), glow("#fff3a0", 0.95));
  root.add(wave);

  // ---------------------------------------------------------------- 帯の目盛り（A帯・I帯・H帯）
  const barMat = (color: string) => new THREE.MeshBasicMaterial({ color, toneMapped: false, transparent: true, opacity: 0.9, depthTest: false });
  const bar = (color: string, y: number) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(1, 0.34, 0.1), barMat(color));
    m.position.set(0, y, 1.8);
    m.renderOrder = 15;
    root.add(m);
    return m;
  };
  const aBar = bar("#d0703f", 9.2);
  const hBar = bar("#e8b74a", 8.6);
  const iBars = [bar("#5f86c9", 9.2), bar("#5f86c9", 9.2)];
  aBar.scale.x = THICK * 2;

  // ---------------------------------------------------------------- 札
  const zTag = tag("z-line", "Z線", "organ", [0, -6.4, 1.6]);
  tag("m-line", "M線", "organ", [0, -4.7, 1.2]);
  tag("a-band", "A帯（変わらない）", "chamber", [0, 9.6, 1.8], "1.6 µm");
  const iTag = tag("i-band", "I帯", "chamber", [0, 9.6, 1.8]);
  const hTag = tag("h-band", "H帯", "valve", [0, 8.6, 1.8]);
  const actinTag = tag("actin", "アクチン（細いフィラメント）", "vessel", [0, 4.5, 0.6]);
  tag("myosin", "ミオシン（太いフィラメント）", "vessel", [-5.5, -3, 0.6]);
  const headTag = tag("head", "ミオシン頭部", "conduction", [0, 0, 0]);
  const tropoTag = tag("tropomyosin", "トロポミオシン", "note", [0, -4.1, 0.6]);
  const tnTag = tag("troponin", "トロポニン", "note", [0, -1.1, 0.6]);
  const titinTag = tag("titin", "タイチン（コネクチン）", "note", [0, 3.6, 0.8]);
  tag("sr", "筋小胞体", "organ", [-3, -6.3, 0]);
  tag("t-tubule", "T管", "organ", [THICK, -7.2, -1.8]);
  const caTag = tag("calcium", "Ca²⁺", "tracer", [THICK, 5.4, 0.4]);
  const lengthTag = tag("length", "サルコメア 2.6 µm", "note", [0, -8.4, 1.2]);

  // ---------------------------------------------------------------- Ca²⁺ の粒
  const CA = troponinSites.length;
  const caHome = troponinSites.map((_, k) => {
    const top = k % 2 === 0;
    return { x: (rnd() - 0.5) * 18, y: top ? 6.3 : -6.3, z: -0.6 + (rnd() - 0.5) * 0.8, delay: rnd() * 0.5 };
  });

  const matrix = new THREE.Matrix4();
  const quat = new THREE.Quaternion();
  const scale = new THREE.Vector3(1, 1, 1);
  const pos = new THREE.Vector3();
  const zAxis = new THREE.Vector3(0, 0, 1);
  const color = new THREE.Color();
  const end = new THREE.Vector3();
  const tropoLit = new THREE.Color("#c9a6ef");
  const troponinLit = new THREE.Color("#c4f07a");
  const troponinEmissive = new THREE.Color("#3e6a10");
  const tLit = new THREE.Color("#ffe27a");

  return {
    root,
    tags,
    views: [["前", [0, 0.08, 1]], ["斜め", [-0.4, 0.3, 0.85]], ["上から", [0, 1, 0.25]]],
    zoom: 1.5,
    dots: { capacity: CA, radius: 0.0034, style: "glow" },
    picks: {
      thick: ["太いフィラメント（ミオシン）"], "m-line": ["M線"], actin: ["細いフィラメント（アクチン）"], tropomyosin: ["トロポミオシン"],
      troponin: ["トロポニン（Ca²⁺ が結合する）"], "z-line": ["Z線（Z帯）"], titin: ["タイチン（コネクチン）"], "myosin-head": ["ミオシン頭部（クロスブリッジ）"],
      sr: ["筋小胞体（Ca²⁺ をためる）", "sarcoplasmic-reticulum"], "t-tubule": ["T管（横行小管）", "transverse-tubule"], sarcolemma: ["筋の膜（筋鞘）", "sarcolemma"],
    },
    update(u: number, _dt: number, ctx: { dots: Dots | null }) {
      const { calcium, active, length, excite } = sarcomereState(u);
      const Z = length / 2;
      // Z線と細いフィラメント
      for (const { mesh, side } of zDiscs) mesh.position.x = side * Z;
      for (const thin of thins) thin.group.position.x = thin.side * Z;
      // 両どなりの太いフィラメント（どなりのサルコメアも同じだけ縮む）
      for (const stub of neighbors) stub.position.x = stub.userData.side * (2 * Z - THICK + 2.5);
      // タイチン: Z線から太いフィラメントの端まで（縮むとばねが詰まる）
      for (const { mesh, side } of titins) {
        mesh.position.x = side * THICK;
        mesh.scale.x = side * (Z - THICK);
      }
      // トロポミオシン: Ca²⁺ が結合すると溝の中へずれ、結合部位が出る（色も明るく）
      tropoMat.color.set("#8a5fc0").lerp(tropoLit, calcium);
      for (const thin of thins) if (!thin.out) thin.tropo.rotation.x = -0.55 * calcium;
      troponinMat.color.set("#6d7f8f").lerp(troponinLit, calcium);
      troponinMat.emissive.set("#000000").lerp(troponinEmissive, calcium);
      // 興奮: 膜の上を光が走り（左から右）、T管を下りる
      // 光は走りはじめに大きくなり、T管を下りきると小さくなって消える（一瞬で出たり消えたりしない）
      wave.visible = excite > 0.01;
      if (wave.visible) {
        wave.position.set(-22 + 44 * ((u - 0.1) / 0.12), 7.6, 0.6);
        wave.scale.setScalar(Math.min(1, excite * 2.5));
      }
      tMat.emissive.set("#123e5c").lerp(tLit, Math.max(excite, 0));
      srMat.opacity = 0.22 + 0.25 * smoothstep(0.17, 0.24, u) * (1 - smoothstep(0.3, 0.4, u));

      // 頭部: 太いフィラメントから、となりの細いフィラメントへ首を振る（右の半分は M線へ向かって首を振る）
      const cycle = active > 0 ? ((u - 0.3) / 0.4) * STROKES : 0;
      let attached = 0;
      heads.forEach((head, i) => {
        // 細いフィラメントの先が届いている所だけ結合できる
        const tip = Z - THIN; // 細いフィラメントの先（中央からの距離）
        // 届く度合い（0〜1）: 細いフィラメントが滑ってきて先が頭部の所に来ると、少しずつ首振りに加わる。
        // 加わる・抜けるを一瞬で切りかえると、頭部の向きが1コマで跳んで見えた
        const reach = smoothstep(tip - 0.6, tip + 0.1, Math.abs(head.x));
        const join = smoothstep(0.02, 0.35, active) * reach;
        let angle = COCKED;
        let gap = 0.55; // 細いフィラメントまでの残り（離れている）
        let state: keyof typeof HEAD_COLOR = "cocked";
        if (join > 0) {
          const phase = (((cycle + head.offset) % 1) + 1) % 1;
          const h = headAngle(phase);
          angle = COCKED + (h.angle - COCKED) * join;
          gap = 0.55 * (1 - h.attached * active * reach);
          state = active > 0.5 && join > 0.5 ? h.state : "cocked";
          if (h.attached > 0.5 && active > 0.5 && join > 0.5) attached++;
        }
        if (join <= 0.5 && u > 0.7 && u < 0.86) {
          // 弛緩の初め: ATP が結合して離れ、構え直す
          state = "atp";
        }
        // 首の向き: 太いフィラメントから細いフィラメントへ（dir）、M線から離れる向き（side）に COCKED 傾く → 首振りで M線の向きへ
        const lean = angle * head.side;
        const reachLen = 1.5 - 0.34 - gap;
        quat.setFromAxisAngle(zAxis, head.dir > 0 ? -lean : Math.PI + lean);
        pos.set(head.x, head.y + head.dir * 0.3, 0);
        scale.set(1, Math.max(0.2, reachLen / Math.cos(angle) - 0.1), 1);
        neckMesh.setMatrixAt(i, matrix.compose(pos, quat, scale));
        end.set(0, scale.y, 0).applyQuaternion(quat).add(pos);
        headMesh.setMatrixAt(i, matrix.compose(end, quat, scale.set(1, 1, 1)));
        headMesh.setColorAt(i, color.copy(HEAD_COLOR[state]));
        if (i === 40) headTag.at = [end.x, end.y, end.z + 0.4];
      });
      neckMesh.instanceMatrix.needsUpdate = true;
      headMesh.instanceMatrix.needsUpdate = true;
      headMesh.instanceColor!.needsUpdate = true;

      // 帯: A帯は変わらず、I帯（Z線をはさむ）と H帯（細いフィラメントの先と先の間）が狭くなる
      const iWidth = 2 * Z - 2 * THICK; // 1つの I帯（Z線の両側）
      iBars.forEach((b, k) => {
        const side = k ? 1 : -1;
        b.scale.x = Math.max(0.01, iWidth / 2);
        b.position.x = side * (THICK + iWidth / 4);
      });
      const hWidth = Math.max(0, 2 * (Z - THIN));
      hBar.scale.x = Math.max(0.01, hWidth);
      hBar.visible = hWidth > 0.15;
      hTag.at = [0, 8.6, 1.8];
      iTag.at = [THICK + iWidth / 4, 9.6, 1.8];
      zTag.at = [Z, -6.4, 1.6];
      actinTag.at = [Z - 4, 4.5, 0.6];
      tropoTag.at = [-(Z - 5.5), -4.1, 0.6];
      tnTag.at = [Z - 2.6, -1.1, 0.6];
      titinTag.at = [Z - (Z - THICK) / 2, 3.5, 0.8];
      caTag.at = [THICK, 5.4, 0.4];
      caTag.text = calcium > 0.05 ? "Ca²⁺" : "";
      lengthTag.text = `サルコメア ${(length / 10).toFixed(1)} µm`;
      lengthTag.at = [0, -8.4, 1.2];

      // Ca²⁺: 筋小胞体（終末槽の近く）から出てトロポニンに結合し、弛緩で筋小胞体へ戻る
      const dots = ctx.dots;
      if (dots) {
        caHome.forEach((home, k) => {
          const site = troponinSites[k];
          const thin = thins[site.thin];
          const tx = thin.side * Z - thin.side * site.x;
          const out = smoothstep(home.delay * 0.06, home.delay * 0.06 + 0.4, calcium);
          const wobble = (1 - out) * out * 1.2;
          dots.position[k * 3] = (home.x + (tx - home.x) * out + Math.sin(u * 60 + k) * wobble) * 0.01;
          dots.position[k * 3 + 1] = (home.y + (site.y + 0.75 - home.y) * out) * 0.01;
          dots.position[k * 3 + 2] = (home.z + (0.4 - home.z) * out) * 0.01;
          dots.color.set([0.78, 1, 0.4], k * 3);
          dots.size[k] = smoothstep(0, 0.06, calcium);
          dots.glow[k] = 1;
        });
      }
      return { count: CA, values: { attached: attached / heads.length } };
    },
  };
}

/** 頂点を持つ形をまとめて1つにする（three の BufferGeometryUtils を使わずに。位置と法線だけ） */
function mergeGeometries(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let vertices = 0;
  let indices = 0;
  for (const g of parts) {
    vertices += g.getAttribute("position").count;
    indices += g.getIndex()!.count;
  }
  const position = new Float32Array(vertices * 3);
  const normal = new Float32Array(vertices * 3);
  const index = new Uint32Array(indices);
  let v = 0;
  let i = 0;
  for (const g of parts) {
    const p = g.getAttribute("position").array as Float32Array;
    const n = g.getAttribute("normal").array as Float32Array;
    position.set(p, v * 3);
    normal.set(n, v * 3);
    const idx = g.getIndex()!.array;
    for (let k = 0; k < idx.length; k++) index[i + k] = idx[k] + v;
    v += p.length / 3;
    i += idx.length;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.BufferAttribute(position, 3));
  out.setAttribute("normal", new THREE.BufferAttribute(normal, 3));
  out.setIndex(new THREE.BufferAttribute(index, 1));
  return out;
}
