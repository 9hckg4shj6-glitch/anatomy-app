import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { bindSkin, bulgeOf, deformSkin, type SkinPathPose, type SkinPathRest } from "../src/muscle-skin";

/** y 軸に沿った長さ 0.3 m の円柱の面（半径 2 cm、上下にはみ出した端つき）。道すじは x を 1 cm ずらす（骨の面を通るように） */
function cylinder(): { positions: Float32Array; normals: Float32Array } {
  const positions: number[] = [];
  const normals: number[] = [];
  for (let j = 0; j <= 20; j++) {
    const y = -0.03 + (0.36 * j) / 20;
    for (let k = 0; k < 16; k++) {
      const a = (2 * Math.PI * k) / 16;
      positions.push(0.02 * Math.cos(a), y, 0.02 * Math.sin(a));
      normals.push(Math.cos(a), 0, Math.sin(a));
    }
  }
  return { positions: Float32Array.from(positions), normals: Float32Array.from(normals) };
}

const restPath = (): SkinPathRest => ({ points: [new THREE.Vector3(0.01, 0, 0), new THREE.Vector3(0.01, 0.3, 0)], belly: 0 });
const turnAbout = (pivot: THREE.Vector3, axis: THREE.Vector3, deg: number) => new THREE.Matrix4()
  .makeTranslation(pivot.x, pivot.y, pivot.z)
  .multiply(new THREE.Matrix4().makeRotationAxis(axis.clone().normalize(), THREE.MathUtils.degToRad(deg)))
  .multiply(new THREE.Matrix4().makeTranslation(-pivot.x, -pivot.y, -pivot.z));
const poseOf = (path: SkinPathRest, matrices: THREE.Matrix4[]): SkinPathPose => ({
  points: path.points.map((p, i) => p.clone().applyMatrix4(matrices[i])),
  turns: matrices.map((m) => new THREE.Quaternion().setFromRotationMatrix(m)),
});
const at = (array: Float32Array, i: number) => new THREE.Vector3(array[3 * i], array[3 * i + 1], array[3 * i + 2]);

describe("筋の形を道すじに沿って曲げる", () => {
  it("動かさなければ形は変わらない", () => {
    const { positions, normals } = cylinder();
    const path = restPath();
    const binding = bindSkin(positions, normals, [path]);
    const out = new Float32Array(positions.length);
    const outN = new Float32Array(normals.length);
    deformSkin(binding, [poseOf(path, [new THREE.Matrix4(), new THREE.Matrix4()])], [0], out, outN);
    for (let i = 0; i < positions.length; i++) expect(out[i]).toBeCloseTo(positions[i], 6);
    for (let i = 0; i < normals.length; i++) expect(outN[i]).toBeCloseTo(normals[i], 6);
  });

  it("起始も停止も同じだけ動けば、形はそのまま動く（剛体）", () => {
    const { positions, normals } = cylinder();
    const path = restPath();
    const binding = bindSkin(positions, normals, [path]);
    const move = turnAbout(new THREE.Vector3(0.1, 0.2, 0), new THREE.Vector3(0.3, 0.2, 1), 70);
    const out = new Float32Array(positions.length);
    deformSkin(binding, [poseOf(path, [move, move])], [0], out, new Float32Array(normals.length));
    for (let i = 0; i < binding.count; i++) {
      const expected = at(positions, i).applyMatrix4(move);
      expect(at(out, i).distanceTo(expected)).toBeLessThan(1e-5);
    }
  });

  it("縮むと筋腹が太り、伸びると細る（体積を保つ）", () => {
    expect(bulgeOf(0.81, 0)).toBeCloseTo(1 / 0.9, 5);
    expect(bulgeOf(1.21, 0)).toBeCloseTo(1 / 1.1, 5);
    expect(bulgeOf(1, 1)).toBeGreaterThan(1);
    expect(bulgeOf(0.1, 1)).toBe(1.4);
    const { positions, normals } = cylinder();
    const path = restPath();
    const binding = bindSkin(positions, normals, [path]);
    // 停止を 6 cm 起始へ寄せる（長さ 0.8 倍）
    const pull = new THREE.Matrix4().makeTranslation(0, -0.06, 0);
    const out = new Float32Array(positions.length);
    const [bulge] = deformSkin(binding, [poseOf(path, [new THREE.Matrix4(), pull])], [0], out, new Float32Array(normals.length));
    expect(bulge).toBeCloseTo(1 / Math.sqrt(0.8), 4);
    // 真ん中の輪（y = 0.15）の半径は太り、筋の断面の真ん中（x = 0）のまわりに広がる
    const ring = Array.from({ length: 16 }, (_, k) => 10 * 16 + k);
    const radius = (i: number) => Math.hypot(out[3 * i], out[3 * i + 2]);
    for (const i of ring) expect(radius(i)).toBeGreaterThan(0.02 * 1.08);
    const cx = ring.reduce((sum, i) => sum + out[3 * i], 0) / ring.length;
    expect(Math.abs(cx)).toBeLessThan(1e-4);
    // 区間の外にはみ出した端（起始の側）は動かない
    for (let k = 0; k < 16; k++) expect(at(out, k).distanceTo(at(positions, k))).toBeLessThan(1e-6);
  });

  it("関節で曲げると、起始・停止の端は骨と一緒に動き、筋腹は2点を結ぶ線に沿う", () => {
    const { positions, normals } = cylinder();
    const path = restPath();
    const binding = bindSkin(positions, normals, [path]);
    // 停止の骨を、道すじの上の端より下の所（y = 0.25）を中心に x 軸のまわりに 100° 回す
    const bend = turnAbout(new THREE.Vector3(0, 0.25, 0.03), new THREE.Vector3(1, 0, 0), 100);
    const out = new Float32Array(positions.length);
    const pose = poseOf(path, [new THREE.Matrix4(), bend]);
    deformSkin(binding, [pose], [0], out, new Float32Array(normals.length));
    // いちばん上の輪（停止の側にはみ出した所）は停止の骨と一緒に動く
    for (let k = 0; k < 16; k++) {
      const i = 20 * 16 + k;
      expect(at(out, i).distanceTo(at(positions, i).applyMatrix4(bend))).toBeLessThan(1e-5);
    }
    // 真ん中の輪の中心は、動かした後の起始と停止を結ぶ線の真ん中の近く
    const ring = Array.from({ length: 16 }, (_, k) => 10 * 16 + k);
    const middle = ring.reduce((sum, i) => sum.add(at(out, i)), new THREE.Vector3()).divideScalar(16);
    const line = pose.points[0].clone().lerp(pose.points[1], 0.5);
    expect(middle.distanceTo(line)).toBeLessThan(0.02);
    // 輪はつぶれない（いちばん長い差し渡しと短い差し渡しの比）
    const spans = Array.from({ length: 8 }, (_, k) => at(out, ring[k]).distanceTo(at(out, ring[k + 8])));
    expect(Math.min(...spans) / Math.max(...spans)).toBeGreaterThan(0.75);
  });

  it("いくつかの道すじ（扇形の筋）では、頂点はいちばん近い道すじに結びつく", () => {
    const positions = Float32Array.from([-0.1, 0.1, 0, 0.1, 0.1, 0]);
    const normals = Float32Array.from([0, 0, 1, 0, 0, 1]);
    const left: SkinPathRest = { points: [new THREE.Vector3(-0.1, 0, 0), new THREE.Vector3(0, 0.3, 0)], belly: 0 };
    const right: SkinPathRest = { points: [new THREE.Vector3(0.1, 0, 0), new THREE.Vector3(0, 0.3, 0)], belly: 0 };
    const binding = bindSkin(positions, normals, [left, right]);
    expect([...binding.path]).toEqual([0, 1]);
  });
});
