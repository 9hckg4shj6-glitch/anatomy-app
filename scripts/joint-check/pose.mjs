// 関節と筋の動き・運動の用語の骨の動きを、アプリ（src/viewer.ts の poseMatrix）と同じ組み立てで動かす確認の道具。
// content/joints.json の関節で骨の部品を動かし、ソフトウェア描画（scripts/pins/geometry.mjs）で絵にしたり、
// 向かい合う骨の面のすき間・めり込みを測ったりする（scripts/joint-check/audit.mjs・shots.mjs）。
import fs from "node:fs";
import path from "node:path";
import { loadDb, db } from "../pins/geometry.mjs";
import { expandRhythm } from "../../src/joint-rhythm.ts";

export const ROOT = path.resolve(import.meta.dirname, "../..");
export const joints = JSON.parse(fs.readFileSync(path.join(ROOT, "content/joints.json"), "utf8"));
await loadDb();

const centerCache = new Map();
function center(id) {
  if (!centerCache.has(id)) {
    const { positions } = db().mesh(id);
    let c = [0, 0, 0];
    for (let i = 0; i < positions.length; i += 3) for (let k = 0; k < 3; k++) c[k] += positions[i + k];
    centerCache.set(id, c.map((v) => (v * 3) / positions.length));
  }
  return centerCache.get(id);
}

/** 部品ID → その部品を動かす関節（根元から先の順）。viewer の prepareMotion と同じ決め方 */
export function chains(jointIds) {
  const { resolved } = db();
  const set = new Set(jointIds);
  const out = new Map();
  for (const [jointId, joint] of Object.entries(joints)) {
    if (!set.has(jointId)) continue;
    const bones = joint.moves.flatMap((termId) => resolved.get(termId) ?? []).filter((element) => !joint.only || joint.only.includes(element));
    for (const element of [...bones, ...(joint.discs ?? [])]) {
      const x = center(element)[0];
      if (!joint.mid && (joint.side === "left" ? x < 0 : x > 0)) continue;
      const list = out.get(element) ?? [];
      if (!list.includes(jointId)) list.push(jointId);
      out.set(element, list);
    }
  }
  return out;
}

// 4x4 行列（行優先の配列 16）
const I = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
export function mul(a, b) {
  const o = new Array(16).fill(0);
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) for (let k = 0; k < 4; k++) o[i * 4 + j] += a[i * 4 + k] * b[k * 4 + j];
  return o;
}
function rot(axis, deg) {
  const l = Math.hypot(...axis), [x, y, z] = axis.map((v) => v / l), t = (deg * Math.PI) / 180, c = Math.cos(t), s = Math.sin(t), C = 1 - c;
  return [x * x * C + c, x * y * C - z * s, x * z * C + y * s, 0, y * x * C + z * s, y * y * C + c, y * z * C - x * s, 0, z * x * C - y * s, z * y * C + x * s, z * z * C + c, 0, 0, 0, 0, 1];
}
const trans = (v) => [1, 0, 0, v[0], 0, 1, 0, v[1], 0, 0, 1, v[2], 0, 0, 0, 1];
export const apply = (m, p) => [0, 1, 2].map((i) => m[i * 4] * p[0] + m[i * 4 + 1] * p[1] + m[i * 4 + 2] * p[2] + m[i * 4 + 3]);
export { rot, trans, I };

export function poseMatrix(ids, angles) {
  let m = I();
  for (const id of ids) {
    const a = angles[id] ?? 0;
    if (!a) continue;
    const { pivot, axis, slide } = joints[id];
    if (slide) {
      const l = Math.hypot(...axis);
      m = mul(m, trans(axis.map((v) => (v / l) * (a / 1000))));
      continue;
    }
    m = mul(m, mul(trans(pivot), mul(rot(axis, a), trans(pivot.map((v) => -v)))));
  }
  return m;
}

/** 角度（運動の用語・関節と筋の動きと同じ書き方）を、肩甲上腕リズムなどで広げる */
export const expand = (angles) => expandRhythm(joints, angles);

/** 部品を動かした形（positions は新しい配列） */
export function posed(element, ids, angles, root = I()) {
  const mesh = db().mesh(element);
  const m = mul(root, poseMatrix(ids, angles));
  const p = mesh.positions, out = new Float32Array(p.length);
  for (let i = 0; i < p.length; i += 3) {
    const q = apply(m, [p[i], p[i + 1], p[i + 2]]);
    out[i] = q[0]; out[i + 1] = q[1]; out[i + 2] = q[2];
  }
  return { ...mesh, positions: out, id: element, name: db().elementNames.get(element) };
}

/** 語の部品（右・左・全部） */
export function elementsOf(termId, side = "right") {
  const { resolved, elementNames } = db();
  return (resolved.get(termId) ?? []).filter((id) => {
    const name = elementNames.get(id) ?? "";
    if (side === "right") return !/\bleft\b/i.test(name);
    if (side === "left") return !/\bright\b/i.test(name);
    return true;
  });
}
