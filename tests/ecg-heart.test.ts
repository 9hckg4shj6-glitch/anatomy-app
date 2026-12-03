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
    expect([...parts.keys()].sort()).toEqual(["conduction", "ghost", "mitral-chordae", "mitral-leaflets", "myo", "tricuspid-chordae", "tricuspid-leaflets"]);
    for (const [name, part] of parts) {
      for (const attr of ["_va", "_vb", "_info", "_dv", "_da"]) expect(part.attr(attr), `${name} ${attr}`).toBeTruthy();
    }
    expect(parts.get("conduction")!.attr("_cond")).toBeTruthy();
    const tags = extras.tags as Record<string, number[]>;
    for (const key of ["ra", "la", "rv", "lv", "san", "avn", "his", "rbb", "lbb", "purkinje", "kent", "ectopic", "escape"]) expect(tags[key], key).toHaveLength(3);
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
});
