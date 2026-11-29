// アプリの3Dの手（BodyParts3D）が、はじめから少し曲がっている角度（指ごとの MCP・PIP・DIP）を測り、data-raw/nerve-model/hand-rest.json に書く。
// 筋骨格モデルで求めた指の角度（まっすぐが 0°）からこれを引いて、アプリの関節の角度にする（scripts/nerve-model/analyze.py）。
// 角度は content/joints.json の指の関節（scripts/joints.mjs）の pivot を結ぶ線どうしの、屈曲の軸のまわりの角度。使い方: node scripts/nerve-model/hand-rest.mjs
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
for (const f of ["index", "middle", "ring", "little"]) {
  const mc = all.find(({ name }) => new RegExp(`${MC[f]} metacarpal`, "i").test(name));
  const [p, m, d] = ["proximal", "middle", "distal"].map((k) => all.find(({ name }) => new RegExp(`^${k} phalanx of right ${f}`, "i").test(name)));
  const n = { index: 2, middle: 3, ring: 4, little: 5 }[f];
  const mcDir = proj(sub(J[`mcp${n}`].pivot, c(mc)));
  const pDir = proj(sub(J[`pip${n}`].pivot, J[`mcp${n}`].pivot));
  const mDir = proj(sub(J[`dip${n}`].pivot, J[`pip${n}`].pivot));
  const dDir = proj(sub(c(d), J[`dip${n}`].pivot));
  out[n] = { mcp: Math.round(ang(mcDir, pDir)), pip: Math.round(ang(pDir, mDir)), dip: Math.round(ang(mDir, dDir)) };
}
fs.mkdirSync(path.join(ROOT, "data-raw/nerve-model"), { recursive: true });
fs.writeFileSync(path.join(ROOT, "data-raw/nerve-model/hand-rest.json"), `${JSON.stringify(out)}\n`);
console.log("data-raw/nerve-model/hand-rest.json", JSON.stringify(out));
