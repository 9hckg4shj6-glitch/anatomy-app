import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { boneShape, BoneGuard } from "../src/bone-guard";
import { bindSkin, bulgeOf, deformSkin, sampleCurve, stretchMap, type SkinPathPose, type SkinPathRest } from "../src/muscle-skin";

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

const restPath = (): SkinPathRest => ({ points: [new THREE.Vector3(0.01, 0, 0), new THREE.Vector3(0.01, 0.3, 0)] });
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
    const left: SkinPathRest = { points: [new THREE.Vector3(-0.1, 0, 0), new THREE.Vector3(0, 0.3, 0)] };
    const right: SkinPathRest = { points: [new THREE.Vector3(0.1, 0, 0), new THREE.Vector3(0, 0.3, 0)] };
    const binding = bindSkin(positions, normals, [left, right]);
    expect([...binding.path]).toEqual([0, 1]);
  });

  it("伸び縮みは筋腹が受け持ち、腱の長さはほとんど変わらない", () => {
    // 10 区切り・長さ 0.3 m。初めと終わりの3つずつが腱
    const give = [0.06, 0.06, 0.06, 1, 1, 1, 1, 0.06, 0.06, 0.06];
    for (const now of [0.24, 0.3, 0.33]) {
      const map = stretchMap(give, 0.3, now);
      expect(map[0]).toBe(0);
      expect(map[10]).toBeCloseTo(now, 6);
      expect(Math.abs(map[3] - 0.09)).toBeLessThan(0.004);
      for (let i = 0; i < 10; i++) expect(map[i + 1]).toBeGreaterThan(map[i]);
    }
  });

  it("道すじの曲線は、すべての点を通る", () => {
    const points = [[0, 0, 0], [0.02, 0.1, 0], [0.02, 0.1, 0], [0, 0.2, 0.05], [0.1, 0.25, 0]].map(([x, y, z]) => new THREE.Vector3(x, y, z));
    const curve = sampleCurve(points);
    for (const p of points) {
      let best = Infinity;
      for (let k = 0; k < curve.at.length; k++) best = Math.min(best, at(curve.points, k).distanceTo(p));
      expect(best).toBeLessThan(1e-6);
    }
    expect([...curve.points].every(Number.isFinite)).toBe(true);
  });

  it("付着の点の近くの頂点は、道すじの端から離れていても骨と一緒に動く", () => {
    const { positions, normals } = cylinder();
    const path = restPath();
    // 停止は、筋の途中（y = 0.24）の面にも付いている
    const point = at(positions, 15 * 16);
    const binding = bindSkin(positions, normals, [path], [{ path: 0, end: 1, points: [{ x: point.x, y: point.y, z: point.z, r: 0.001 }] }]);
    const move = turnAbout(new THREE.Vector3(0, 0.25, 0.03), new THREE.Vector3(1, 0, 0), 60);
    const out = new Float32Array(positions.length);
    deformSkin(binding, [poseOf(path, [new THREE.Matrix4(), move])], [0], out, new Float32Array(normals.length));
    expect(at(out, 15 * 16).distanceTo(point.clone().applyMatrix4(move))).toBeLessThan(1e-5);
  });

  it("2本の道すじの間の頂点は、両方の動きを混ぜて動く（境目で面が裂けない）", () => {
    const xs = Array.from({ length: 41 }, (_, i) => -0.1 + i * 0.005);
    const positions = Float32Array.from(xs.flatMap((x) => [x, 0.15, 0]));
    const normals = Float32Array.from(xs.flatMap(() => [0, 0, 1]));
    const line = (x: number): SkinPathRest => ({ points: [new THREE.Vector3(x, 0, 0), new THREE.Vector3(x, 0.3, 0)] });
    const paths = [line(-0.1), line(0.1)];
    const binding = bindSkin(positions, normals, paths);
    const forward = new THREE.Matrix4().makeTranslation(0, 0, 0.04);
    const still = new THREE.Matrix4();
    const out = new Float32Array(positions.length);
    deformSkin(binding, [poseOf(paths[0], [still, still]), poseOf(paths[1], [forward, forward])], [0, 0], out, new Float32Array(normals.length));
    expect(out[2]).toBeCloseTo(0, 5);
    expect(out[3 * 40 + 2]).toBeCloseTo(0.04, 5);
    // となりどうしの段は、元の間隔（5 mm）より小さい。混ぜなければ真ん中に 4 cm の段ができる
    for (let i = 0; i < 40; i++) expect(Math.abs(out[3 * i + 5] - out[3 * i + 2])).toBeLessThan(0.005);
  });
});

describe("筋を長い骨の中へ入れない", () => {
  /** y 軸に沿った長さ 0.3 m・半径 1.2 cm の骨 */
  const bone = () => {
    const geometry = new THREE.CylinderGeometry(0.012, 0.012, 0.3, 32, 60).translate(0, 0.15, 0);
    return boneShape(geometry.getAttribute("position").array, geometry.index!.array);
  };

  it("骨の中に入った点を面まで押し出し、外の点は動かさない", () => {
    const rest = Float32Array.from([0.02, 0.15, 0, 0.02, 0.16, 0]);
    const guard = new BoneGuard(bone(), rest).pose(new THREE.Matrix4());
    expect(guard.used).toBe(true);
    const now = Float32Array.from([0.009, 0.15, 0, 0.018, 0.16, 0]);
    const out = new Float32Array(6);
    expect(guard.push(now, out)).toBe(true);
    expect(now[0] + out[0]).toBeGreaterThan(0.0115);
    expect(now[0] + out[0]).toBeLessThan(0.0135);
    expect(Math.abs(out[1])).toBeLessThan(1e-4);
    expect([...out.slice(3)]).toEqual([0, 0, 0]);
  });

  it("骨が動いた先でも、骨の向きに合わせて押し出す", () => {
    const rest = new THREE.Vector3(0.02, 0.15, 0);
    const move = turnAbout(new THREE.Vector3(), new THREE.Vector3(0, 0, 1), 90);
    const guard = new BoneGuard(bone(), Float32Array.from(rest.toArray())).pose(move);
    const inside = new THREE.Vector3(0.009, 0.15, 0).applyMatrix4(move);
    const out = new Float32Array(3);
    expect(guard.push(Float32Array.from(inside.toArray()), out)).toBe(true);
    const back = inside.add(at(out, 0)).applyMatrix4(move.clone().invert());
    expect(Math.hypot(back.x, back.z)).toBeGreaterThan(0.0115);
  });

  it("はじめから骨の中にある点（骨に付く所）は、そのままにする", () => {
    const rest = Float32Array.from([0.009, 0.15, 0]);
    const guard = new BoneGuard(bone(), rest).pose(new THREE.Matrix4());
    const out = new Float32Array(3);
    guard.push(rest, out);
    expect(Math.hypot(...out)).toBeLessThan(0.001);
  });
});
