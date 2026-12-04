import fs from "node:fs";
import path from "node:path";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { ECG_HEART_GLB } from "../src/ecg-heart-file";

/**
 * 心電図モニターの本物の形の心臓（docs/心電図の見せ方.md「模型」、scripts/ecg/heart.py・heart.mjs）。
 * 四腔断面で切った形と、点ごとの興奮の時刻が、心臓の電気の伝わり方の決まりどおりになっているか
 */

const REGION = { ra: 0, la: 1, rv: 2, lv: 3, ivs: 4, ias: 5 };
const MAP = { normal: 0, rbbb: 1, lbbb: 2, wpw: 3, ectopic: 4, escape: 5 };

interface Part {
  position: THREE.BufferAttribute;
  attr: (name: string) => THREE.BufferAttribute;
}
const parts = new Map<string, Part>();
let extras: Record<string, unknown> = {};

beforeAll(async () => {
  const bytes = fs.readFileSync(path.join(import.meta.dirname, "../public", ECG_HEART_GLB));
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(buffer, "");
  extras = gltf.scene.userData;
  gltf.scene.updateMatrixWorld(true);
  for (const child of gltf.scene.children) {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh) continue;
    // 量子化された位置を cm に（アプリの src/ecg-heart.ts の bake と同じ）
    const source = mesh.geometry.getAttribute("position");
    const position = new THREE.BufferAttribute(new Float32Array(source.count * 3), 3);
    const v = new THREE.Vector3();
    for (let i = 0; i < source.count; i++) {
      v.fromBufferAttribute(source, i).applyMatrix4(mesh.matrixWorld);
      position.setXYZ(i, v.x, v.y, v.z);
    }
    parts.set(mesh.name, { position, attr: (name) => mesh.geometry.getAttribute(name) as THREE.BufferAttribute });
  }
});

/** 心筋の点のうち、ある部屋の点の、ある広がり方の時刻（0〜1）の平均 */
function meanTime(map: keyof typeof MAP, regions: number[]): number {
  const myo = parts.get("myo")!;
  const info = myo.attr("_info");
  const va = myo.attr("_va");
  const vb = myo.attr("_vb");
  let sum = 0;
  let n = 0;
  for (let i = 0; i < info.count; i++) {
    if (!regions.includes(info.getX(i))) continue;
    const k = MAP[map];
    sum += k < 4 ? [va.getX(i), va.getY(i), va.getZ(i), va.getW(i)][k] : k === 4 ? vb.getX(i) : vb.getY(i);
    n++;
  }
  return sum / n;
}

describe("心電図モニターの本物の形の心臓", () => {
  it("部品と点ごとの値がそろっている", () => {
    expect([...parts.keys()].sort()).toEqual([
      "conduction", "coronary", "ghost", "mitral-chordae", "mitral-leaflets", "myo", "rings", "tricuspid-chordae", "tricuspid-leaflets", "trigones", "vessels",
    ]);
    for (const [name, part] of parts) {
      for (const attr of ["_va", "_vb", "_info", "_dv", "_da"]) expect(part.attr(attr), `${name} ${attr}`).toBeTruthy();
    }
    expect(parts.get("conduction")!.attr("_cond")).toBeTruthy();
    const tags = extras.tags as Record<string, number[]>;
    for (const key of [
      "ra", "la", "rv", "lv", "san", "avn", "his", "rbb", "lbb", "purkinje", "kent", "ectopic", "escape",
      "svc", "ivc", "aorta", "pt", "pv", "cs", "ring", "cfb", "rca", "lad", "cx", "occl-anterior", "occl-inferior",
    ]) expect(tags[key], key).toHaveLength(3);
  });

  it("心筋には6つの部屋の区分があり、切り口・前壁中隔・下壁の印がある", () => {
    const info = parts.get("myo")!.attr("_info");
    const regions = new Set<number>();
    const flags = new Set<number>();
    for (let i = 0; i < info.count; i++) {
      regions.add(info.getX(i));
      for (const bit of [1, 2, 4]) if (info.getY(i) & bit) flags.add(bit);
    }
    expect([...regions].sort()).toEqual(Object.values(REGION).sort());
    expect([...flags].sort()).toEqual([1, 2, 4]);
  });

  it("切り口は四腔断面の上にあり、面は上（と前）を向く", () => {
    const plane = extras.plane as { point: number[]; normal: number[] };
    const n = new THREE.Vector3(...plane.normal);
    expect(n.y).toBeGreaterThan(0.7);
    expect(n.z).toBeGreaterThan(0);
    const myo = parts.get("myo")!;
    const info = myo.attr("_info");
    const p0 = new THREE.Vector3(...plane.point);
    const p = new THREE.Vector3();
    let worst = 0;
    let above = 0;
    for (let i = 0; i < info.count; i++) {
      const d = p.fromBufferAttribute(myo.position, i).sub(p0).dot(n);
      if (info.getY(i) & 4) worst = Math.max(worst, Math.abs(d));
      if (d > 0.05) above++;
    }
    expect(worst).toBeLessThan(0.02);
    // 残すのは下の半分
    expect(above / info.count).toBeLessThan(0.001);
  });

  it("心房は洞房結節のある右心房から興奮し、左心房が遅れる", () => {
    const info = parts.get("myo")!.attr("_info");
    const vb = parts.get("myo")!.attr("_vb");
    const mean = (region: number) => {
      let s = 0;
      let n = 0;
      for (let i = 0; i < info.count; i++) if (info.getX(i) === region) {
        s += vb.getZ(i);
        n++;
      }
      return s / n;
    };
    expect(mean(REGION.ra)).toBeLessThan(mean(REGION.la) - 0.15);
  });

  it("心室の興奮の広がり方: 正常は中隔から、脚ブロックは塞がった側が遅れ、WPW は右から早く", () => {
    const L = [REGION.lv];
    const R = [REGION.rv];
    const S = [REGION.ivs];
    // 正常: 中隔が自由壁より先
    expect(meanTime("normal", S)).toBeLessThan(meanTime("normal", L));
    expect(meanTime("normal", S)).toBeLessThan(meanTime("normal", R));
    // 右脚ブロック: 右心室が左心室よりはっきり遅い。左脚ブロックはその逆
    expect(meanTime("rbbb", R)).toBeGreaterThan(meanTime("rbbb", L) + 0.15);
    expect(meanTime("lbbb", L)).toBeGreaterThan(meanTime("lbbb", R) + 0.15);
    // WPW（B 型）: 右心室が左心室より先
    expect(meanTime("wpw", R)).toBeLessThan(meanTime("wpw", L));
    // 期外収縮（左心室の側壁から）: 左心室が右心室より先
    expect(meanTime("ectopic", L)).toBeLessThan(meanTime("ectopic", R));
  });

  it("縮む量は心室の点で心尖の方へ、大きくても 2 cm まで", () => {
    expect(extras.move as number).toBeGreaterThan(0.3);
    expect(extras.move as number).toBeLessThan(2);
  });

  // ---------------------------------------------------------------- 位置の目印と刺激伝導系の形（docs/心電図の心臓.md）

  const tag = (key: string) => new THREE.Vector3(...(extras.tags as Record<string, number[]>)[key]);
  /** 刺激伝導系のうち、ある枝の点（cm） */
  const branchPoints = (branch: number) => {
    const cond = parts.get("conduction")!;
    const b = cond.attr("_cond");
    const out: THREE.Vector3[] = [];
    for (let i = 0; i < b.count; i++) if (b.getX(i) === branch) out.push(new THREE.Vector3().fromBufferAttribute(cond.position, i));
    return out;
  };
  const nearest = (points: THREE.Vector3[], p: THREE.Vector3) => Math.min(...points.map((q) => q.distanceTo(p)));

  it("洞房結節は上大静脈が右心房に入る所、房室結節は冠状静脈洞の口のそば、房室束は中心線維体を通る", () => {
    // 上大静脈の札は入口の 3mm 上。洞房結節はそこから 2cm 以内で、右心房の部屋の札より上
    expect(tag("san").distanceTo(tag("svc"))).toBeLessThan(2.0);
    expect(tag("san").y).toBeGreaterThan(tag("ra").y);
    // 房室結節は冠状静脈洞の口から 1.5cm 以内（コッホの三角の頂）
    expect(tag("avn").distanceTo(tag("cs"))).toBeLessThan(1.5);
    // 房室束（枝 3）は中心線維体の中心から 0.3cm 以内を通る
    expect(nearest(branchPoints(3), tag("cfb"))).toBeLessThan(0.3);
    // 下大静脈は右心房の下、上大静脈は上
    expect(tag("ivc").y).toBeLessThan(tag("ra").y);
    expect(tag("svc").y).toBeGreaterThan(tag("ra").y);
    // 肺静脈は左心房の後ろ（z が小さい）に入る
    expect(tag("pv").z).toBeLessThan(tag("la").z);
  });

  it("左脚は房室束の終わりから扇のように広がり、右脚は1本のひも", () => {
    const spread = (points: THREE.Vector3[]) => {
      // いちばん長い向きに直角な広がり（2番目の主成分の標準偏差、cm）
      const c = points.reduce((a, p) => a.add(p), new THREE.Vector3()).divideScalar(points.length);
      const m = new THREE.Matrix3().set(0, 0, 0, 0, 0, 0, 0, 0, 0);
      const e = m.elements;
      for (const p of points) {
        const d = p.clone().sub(c);
        const v = [d.x, d.y, d.z];
        for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) e[i * 3 + j] += (v[i] * v[j]) / points.length;
      }
      // べき乗法で1番目を求め、それを除いて2番目
      const power = (mat: number[]) => {
        let v = new THREE.Vector3(1, 0.5, 0.25).normalize();
        for (let k = 0; k < 60; k++) v = new THREE.Vector3(...[0, 1, 2].map((i) => mat[i * 3] * v.x + mat[i * 3 + 1] * v.y + mat[i * 3 + 2] * v.z)).normalize();
        const mv = [0, 1, 2].map((i) => mat[i * 3] * v.x + mat[i * 3 + 1] * v.y + mat[i * 3 + 2] * v.z);
        return { v, l: mv[0] * v.x + mv[1] * v.y + mv[2] * v.z };
      };
      const a = power(e);
      const deflated = e.map((x, k) => x - a.l * [a.v.x, a.v.y, a.v.z][Math.floor(k / 3)] * [a.v.x, a.v.y, a.v.z][k % 3]);
      // 2番目の広がり ÷ いちばん長い向きの広がり
      return Math.sqrt(Math.max(0, power(deflated).l) / a.l);
    };
    const lbb = branchPoints(5);
    const rbb = branchPoints(4);
    // 左脚は幅をもって広がる（2番目÷1番目が 0.22 より大きい。前の、中隔をまっすぐ下りる束は 0.15）。右脚は細いひも（0.15 より小さい）
    expect(spread(lbb)).toBeGreaterThan(0.22);
    expect(spread(rbb)).toBeLessThan(0.15);
    // 左脚は房室束の終わりから 1.5cm の所で、もう 0.7cm 以上の幅に広がっている（前枝と後枝が分かれている）
    const his = branchPoints(3);
    const end = his.reduce((a, p) => (p.distanceTo(tag("avn")) > a.distanceTo(tag("avn")) ? p : a), his[0]);
    const ring = lbb.filter((p) => Math.abs(p.distanceTo(end) - 1.5) < 0.15);
    let wide = 0;
    for (const p of ring) for (const q of ring) wide = Math.max(wide, p.distanceTo(q));
    expect(wide).toBeGreaterThan(0.7);
  });

  it("プルキンエ線維は切り口より下（残した壁）にだけ描き、左右の心室に網として広がる", () => {
    const plane = extras.plane as { point: number[]; normal: number[] };
    const n = new THREE.Vector3(...plane.normal);
    const p0 = new THREE.Vector3(...plane.point);
    for (const branch of [6, 7]) {
      const pts = branchPoints(branch);
      expect(pts.length).toBeGreaterThan(1500);
      const above = pts.filter((p) => p.clone().sub(p0).dot(n) > 0.25).length;
      expect(above).toBe(0);
      // 長軸の向きに 3cm 以上の範囲に広がる（前は心尖に固まっていた）
      const ys = pts.map((p) => p.clone().sub(p0).dot(new THREE.Vector3(0.5, -0.4, 0.8).normalize()));
      expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(3);
    }
  });

  it("冠状動脈は4つの枝（右・左の主幹・前下行枝・回旋枝）、梗塞で詰まる所は前下行枝の近位と右冠状動脈の中ほど", () => {
    const cor = parts.get("coronary")!;
    const info = cor.attr("_info");
    const arteries = new Set<number>();
    let maxMm = 0;
    for (let i = 0; i < info.count; i++) {
      arteries.add(info.getZ(i));
      maxMm = Math.max(maxMm, info.getW(i));
    }
    expect([...arteries].sort()).toEqual([1, 2, 3, 4]);
    const occl = extras.occlusion as Record<string, { artery: number; mm: number }>;
    expect(occl.anterior.artery).toBe(3);
    expect(occl.inferior.artery).toBe(1);
    // 前下行枝の詰まる所は入口から 2〜4cm、右冠状動脈は 5〜12cm（どちらも道のりは mm）
    expect(occl.anterior.mm).toBeGreaterThan(20);
    expect(occl.anterior.mm).toBeLessThan(40);
    expect(occl.inferior.mm).toBeGreaterThan(50);
    expect(occl.inferior.mm).toBeLessThan(120);
    expect(maxMm).toBe(255);
    // 前下行枝の詰まる所は前（z が大きい）・左、右冠状動脈は右（x が小さい）
    expect(tag("occl-inferior").x).toBeLessThan(tag("occl-anterior").x);
    // 詰まる所の札は冠状動脈の上（0.3cm 以内）
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i < cor.position.count; i += 3) pts.push(new THREE.Vector3().fromBufferAttribute(cor.position, i));
    expect(nearest(pts, tag("occl-anterior"))).toBeLessThan(0.3);
    expect(nearest(pts, tag("occl-inferior"))).toBeLessThan(0.3);
  });

  it("血管の種類と心外膜の脂肪の印がある", () => {
    const kinds = new Set<number>();
    const v = parts.get("vessels")!.attr("_info");
    for (let i = 0; i < v.count; i++) kinds.add(v.getZ(i));
    // 上大静脈・下大静脈・冠状静脈洞・肺静脈・大動脈・肺動脈・心臓の静脈
    expect([...kinds].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 9]);
    const myo = parts.get("myo")!.attr("_info");
    let fat = 0;
    for (let i = 0; i < myo.count; i++) if (myo.getZ(i) > 128) fat++;
    // 溝のまわりだけ（心筋の点の 2〜25%）
    expect(fat / myo.count).toBeGreaterThan(0.02);
    expect(fat / myo.count).toBeLessThan(0.25);
  });
});
