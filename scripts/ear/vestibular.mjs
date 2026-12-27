// 動きの図鑑「頭を回すと」（半規管）の模型に使う、右の内耳の軽い形と半規管の中心線を src/motion-models/labyrinth.json に書く。
//   node scripts/ear/vestibular.mjs （data-raw/ear/parts.json は scripts/ear/ear.py が作る。形は IE-Map、CC BY 4.0）
// 単位は 0.01mm の整数、原点は前庭のまん中、向きはアプリの体と同じ（x＝体の左・y＝上・z＝前）。左の耳は模型の側で左右を反転する。
// 向き: アプリの中の内耳は側頭骨と耳小骨に合わせてあり、半規管の面が計測の平均から傾いている。動きの模型では「どの回転でどの管が働くか」が
// 大事なので、3つの管の面が Della Santina ほか（JARO 2005）の平均の向きに合うよう、内耳ごと回してから書く。
import fs from "node:fs";
import path from "node:path";
import { MeshoptSimplifier } from "meshoptimizer";
import * as THREE from "three";

const ROOT = path.resolve(import.meta.dirname, "../..");
const { parts } = JSON.parse(fs.readFileSync(path.join(ROOT, "data-raw/ear/parts.json"), "utf8"));
const part = (id) => parts.find((p) => p.id === `ZE_${id}_r`);
const points = (id) => {
  const p = part(id).positions;
  return Array.from({ length: p.length / 3 }, (_, i) => new THREE.Vector3(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]).multiplyScalar(1000));
};
const mean = (list) => list.reduce((sum, p) => sum.add(p), new THREE.Vector3()).divideScalar(list.length);
/** いちばん薄い向き（面の法線）: 散らばりの行列のべき乗法（いちばん大きい固有値から引いて、小さい方を取り出す） */
function normalOf(list) {
  const c = mean(list);
  const m = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (const p of list) {
    const d = [p.x - c.x, p.y - c.y, p.z - c.z];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) m[i * 3 + j] += (d[i] * d[j]) / list.length;
  }
  const trace = m[0] + m[4] + m[8];
  const s = new THREE.Matrix3().set(...m.map((v, k) => (k % 4 ? -v : trace - v)));
  const n = new THREE.Vector3(1, 0.7, 0.4);
  for (let i = 0; i < 400; i++) n.applyMatrix3(s).normalize();
  return n;
}

// 注意: この値は 2026-12-27 に原典の表で確かめられていない（PMC も出版社も自動の読み取りを受け付けない）。形から計算した3本の軸と 3〜8° で合うことだけ確かめた。
// 右の耳で、頭がこの軸のまわりに（右ねじの向きに）回ると興奮する軸。Della Santina 2005 の値（前・左・上）をアプリの向き（左・上・前）に
const AXES = { anterior: [0.78839, 0.17655, 0.5893], posterior: [-0.66693, 0.27042, 0.69432], lateral: [-0.03837, -0.94573, 0.32269] };
const NAMES = Object.keys(AXES);

const canals = NAMES.map((name) => {
  const list = points(`${name}_duct`);
  const n = normalOf(list);
  // 輪の中心: 面に寝かせて円を当てる（最小二乗）
  const c = mean(list);
  const u = new THREE.Vector3(1, 0, 0).cross(n).normalize();
  const v = n.clone().cross(u);
  let [sxx, sxy, syy, sx, sy, sxz, syz, sz] = [0, 0, 0, 0, 0, 0, 0, 0];
  for (const p of list) {
    const d = p.clone().sub(c);
    const [x, y] = [d.dot(u), d.dot(v)];
    const z = x * x + y * y;
    sxx += x * x; sxy += x * y; syy += y * y; sx += x; sy += y; sxz += x * z; syz += y * z; sz += z;
  }
  const solve = new THREE.Matrix3().set(sxx, sxy, sx, sxy, syy, sy, sx, sy, list.length).invert();
  const fit = new THREE.Vector3(sxz, syz, sz).applyMatrix3(solve);
  const centre = c.clone().addScaledVector(u, fit.x / 2).addScaledVector(v, fit.y / 2);
  // 角度ごとの平均で中心線。いちばん広い切れ目（卵形嚢につながる所）で開く
  const N = 72;
  const bins = Array.from({ length: N }, () => []);
  for (const p of list) {
    const d = p.clone().sub(centre);
    bins[Math.floor(((Math.atan2(d.dot(v), d.dot(u)) / (2 * Math.PI) + 1) % 1) * N)].push(p);
  }
  let gap = [0, 0];
  for (let i = 0; i < N; i++) {
    let k = 0;
    while (k < N && bins[(i + k) % N].length < 25) k++;
    if (k > gap[1]) gap = [i, k];
  }
  let line = Array.from({ length: N - gap[1] }, (_, k) => bins[(gap[0] + gap[1] + k) % N]).filter((bin) => bin.length >= 25).map(mean);
  const crest = mean(points(`${name}_crest`));
  if (crest.distanceTo(line[0]) > crest.distanceTo(line.at(-1))) line.reverse();
  // 膨大部の側の端から離れる向き（ampullofugal）。頭が n のまわりに回ると、内リンパは頭に遅れて −n × r の向きに流れる
  const at = line.reduce((best, p, i) => (p.distanceTo(crest) < line[best].distanceTo(crest) ? i : best), 0);
  const away = line[Math.min(line.length - 1, at + 3)].clone().sub(line[Math.max(0, at - 1)]).normalize();
  const flow = n.clone().cross(line[at].clone().sub(centre)).negate();
  // 外側半規管は卵形嚢へ向かう流れ、前・後半規管は離れる流れで興奮する（エーワルドの法則）
  const excited = (name === "lateral" ? -1 : 1) * Math.sign(flow.dot(away));
  return { name, n: n.multiplyScalar(excited), line, crest };
});

// 3つの軸を平均の向きに合わせる回転（四元数の勾配法の代わりに、軸の組を直交化して合わせる）
let q = new THREE.Quaternion();
for (let i = 0; i < 200; i++) {
  const w = new THREE.Vector3();
  for (const c of canals) w.add(c.n.clone().applyQuaternion(q).cross(new THREE.Vector3(...AXES[c.name])));
  if (w.length() < 1e-7) break;
  q.premultiply(new THREE.Quaternion().setFromAxisAngle(w.clone().normalize(), w.length() * 0.4));
}
const origin = mean(points("vestibule"));
const place = (p) => p.clone().sub(origin).applyQuaternion(q);
console.log(`回した角度 ${(2 * Math.acos(Math.abs(q.w)) * 180 / Math.PI).toFixed(1)}°`);
for (const c of canals) {
  const before = c.n.angleTo(new THREE.Vector3(...AXES[c.name])) * 180 / Math.PI;
  const after = c.n.clone().applyQuaternion(q).angleTo(new THREE.Vector3(...AXES[c.name])) * 180 / Math.PI;
  console.log(c.name, `平均の向きとの差 ${before.toFixed(1)}° → ${after.toFixed(1)}°、中心線 ${c.line.length} 点`);
}

await MeshoptSimplifier.ready;
const int = (p) => [p.x, p.y, p.z].map((v) => Math.round(v * 100));
function mesh(ids, triangles) {
  const P = [];
  const F = [];
  for (const id of ids) {
    const p = part(id);
    const full = new Float32Array(p.positions);
    const total = ids.reduce((sum, k) => sum + part(k).indices.length, 0);
    const [index] = MeshoptSimplifier.simplify(new Uint32Array(p.indices), full, 3, Math.round((triangles * 3 * p.indices.length) / total / 3) * 3, 0.05);
    const [remap, count] = MeshoptSimplifier.compactMesh(index);
    const base = P.length / 3;
    const out = new Array(count * 3);
    for (let i = 0; i < remap.length; i++) if (remap[i] !== 0xffffffff) int(place(new THREE.Vector3(full[i * 3], full[i * 3 + 1], full[i * 3 + 2]).multiplyScalar(1000))).forEach((v, k) => (out[remap[i] * 3 + k] = v));
    P.push(...out);
    F.push(...[...index].map((i) => i + base));
  }
  return { p: P, f: F };
}
const data = {
  source: "IE-Map（Ahmadi ほか 2021、CC BY 4.0）。scripts/ear/vestibular.mjs",
  meshes: {
    vestibule: mesh(["vestibule", "common_crus"], 900), cochlea: mesh(["scala_vestibuli", "scala_tympani"], 2200), utricle: mesh(["utricle"], 500),
    ...Object.fromEntries(NAMES.map((name) => [name, mesh([`${name}_canal`], 1100)])),
  },
  canals: Object.fromEntries(canals.map((c) => [c.name, { axis: AXES[c.name], crest: int(place(c.crest)), line: c.line.filter((_, i) => i % 2 === 0 || i === c.line.length - 1).map((p) => int(place(p))) }])),
};
const file = path.join(ROOT, "src/motion-models/labyrinth.json");
fs.writeFileSync(file, `${JSON.stringify(data)}\n`);
console.log(`${path.relative(ROOT, file)} ${(fs.statSync(file).size / 1024).toFixed(0)}KB`, Object.entries(data.meshes).map(([k, m]) => `${k} ${m.f.length / 3}`).join("・"));
