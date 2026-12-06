// アプリの3Dの手（BodyParts3D）が、はじめから少し曲がっている角度（指ごとの MCP・PIP・DIP）を測り、data-raw/nerve-model/hand-rest.json に書く。
// 筋骨格モデルで求めた指の角度（まっすぐが 0°）からこれを引いて、アプリの関節の角度にする（scripts/nerve-model/analyze.py）。
// 角度は、中手骨と指節骨の長軸（骨の点の主成分の向き）どうしの、屈曲の軸のまわりの角度。関節の点を結ぶ線や骨の中心で測ると、
// 末節骨（先が掌側へ太い）などで向きがゆがみ、指先が反り返る値になったので長軸で測る（docs/動きの図鑑.md「骨の動きの見直し」）。
// 使い方: node scripts/nerve-model/hand-rest.mjs
import fs from "node:fs";
import path from "node:path";
import { loadDb, termMeshes } from "../pins/geometry.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
await loadDb();
const J = JSON.parse(fs.readFileSync(path.join(ROOT, "content/joints.json"), "utf8"));
const all = [...termMeshes("phalanges-hand", "right"), ...termMeshes("metacarpals", "right")];
const c = ({ positions }) => { let s = [0, 0, 0]; for (let i = 0; i < positions.length; i += 3) for (let k = 0; k < 3; k++) s[k] += positions[i + k]; return s.map((v) => (v * 3) / positions.length); };
const sub = (a, b) => a.map((v, k) => v - b[k]);
const unit = (a) => { const n = Math.hypot(...a); return a.map((v) => v / n); };
const ax = unit(J.fingers.axis);
const proj = (v) => { const d = v.reduce((s, x, k) => s + x * ax[k], 0); return unit(v.map((x, k) => x - d * ax[k])); };
const ang = (a, b) => { const cr = [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]]; const s = cr.reduce((t, x, k) => t + x * ax[k], 0); const co = a.reduce((t, x, k) => t + x * b[k], 0); return (Math.atan2(s, co) * 180) / Math.PI; };
const out = {};
const MC = { index: "second", middle: "third", ring: "fourth", little: "fifth" };
/** 骨の長軸（点の散らばりのいちばん大きい向き）。toward の向き（骨の先）にそろえる */
function longAxis({ positions }, toward) {
  const n = positions.length / 3;
  const center = c({ positions });
  const C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let i = 0; i < positions.length; i += 3) {
    const d = [0, 1, 2].map((k) => positions[i + k] - center[k]);
    for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) C[a][b] += (d[a] * d[b]) / n;
  }
  let v = unit(toward);
  for (let it = 0; it < 200; it++) v = unit([0, 1, 2].map((a) => C[a][0] * v[0] + C[a][1] * v[1] + C[a][2] * v[2]));
  return v.reduce((s, x, k) => s + x * toward[k], 0) < 0 ? v.map((x) => -x) : v;
}
for (const f of ["index", "middle", "ring", "little"]) {
  const mc = all.find(({ name }) => new RegExp(`${MC[f]} metacarpal`, "i").test(name));
  const [p, m, d] = ["proximal", "middle", "distal"].map((k) => all.find(({ name }) => new RegExp(`^${k} phalanx of right ${f}`, "i").test(name)));
  const n = { index: 2, middle: 3, ring: 4, little: 5 }[f];
  // 骨の先の向きのめやす: 中手骨は中手指節関節へ、基節骨は近位指節間関節へ…（関節の点は骨の端のあたり）
  const mcDir = proj(longAxis(mc, sub(J[`mcp${n}`].pivot, c(mc))));
  const pDir = proj(longAxis(p, sub(J[`pip${n}`].pivot, J[`mcp${n}`].pivot)));
  const mDir = proj(longAxis(m, sub(J[`dip${n}`].pivot, J[`pip${n}`].pivot)));
  const dDir = proj(longAxis(d, sub(c(d), J[`dip${n}`].pivot)));
  out[n] = { mcp: Math.round(ang(mcDir, pDir)), pip: Math.round(ang(pDir, mDir)), dip: Math.round(ang(mDir, dDir)) };
}
fs.mkdirSync(path.join(ROOT, "data-raw/nerve-model"), { recursive: true });
fs.writeFileSync(path.join(ROOT, "data-raw/nerve-model/hand-rest.json"), `${JSON.stringify(out)}\n`);
console.log("data-raw/nerve-model/hand-rest.json", JSON.stringify(out));
