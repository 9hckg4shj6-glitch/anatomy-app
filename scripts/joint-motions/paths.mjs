// 付着の点のデータが無い筋（手の骨間筋・虫様筋、眼を動かす筋）と、付着が左右まとめて入っている筋（下顎骨に付くあごの筋）の、
// 起始→（向きを変える所）→停止の道すじを、筋の形そのもの（あごの筋は右側の付着の点）から求める。
// 骨間筋・虫様筋は1つの部品に筋が3〜4つ入っているので、つながった固まりごとに1本。両端の近く（長さの 10%）の点の真ん中を端にする。
// 出力 content/motion-paths.json: { 語ID: [[ [骨の語ID, x, y, z], … ], …] }（右側。アプリは左を折り返す。src/viewer.ts bandPaths）
// scripts/joint-motions/areas.json: あごと眼の筋の、道すじごとの断面積（mm²。形の体積 ÷ 道すじの長さ）。head.mjs の計算に使う
// 使い方: node scripts/joint-motions/paths.mjs（data-raw/bp3d が要る）
import fs from "node:fs";
import path from "node:path";
import { loadDb, termMeshes } from "../pins/geometry.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
await loadDb({ za: true });

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const mean3 = (list) => list.reduce((s, v) => s + v, 0) / list.length;
const mean = (list) => [0, 1, 2].map((k) => list.reduce((s, p) => s + p[k], 0) / list.length);
const read = (file) => JSON.parse(fs.readFileSync(path.join(ROOT, file), "utf8"));
const pins = read("content/pins.json");
const attachments = { ...read("public/models/attachments-za.json"), ...read("content/attachments.json") };
const round = (p) => p.map((v) => +v.toFixed(4));

/** つながった固まり（点の多い順） */
function parts(termId) {
  const out = [];
  for (const { positions, indices, index } of termMeshes(termId, "right")) {
    const n = positions.length / 3;
    const at = (i) => [positions[3 * i], positions[3 * i + 1], positions[3 * i + 2]];
    const parent = Array.from({ length: n }, (_, i) => i);
    const find = (i) => {
      while (parent[i] !== i) i = parent[i] = parent[parent[i]];
      return i;
    };
    const seen = new Map();
    for (let i = 0; i < n; i++) {
      const key = at(i).map((v) => Math.round(v * 1e5)).join();
      if (seen.has(key)) parent[find(i)] = find(seen.get(key));
      else seen.set(key, i);
    }
    const tri = indices ?? index;
    for (let t = 0; t < tri.length; t += 3) for (const k of [1, 2]) parent[find(tri[t])] = find(tri[t + k]);
    const groups = new Map();
    for (let i = 0; i < n; i++) groups.set(find(i), [...(groups.get(find(i)) ?? []), at(i)]);
    out.push(...groups.values());
  }
  return out.sort((a, b) => b.length - a.length);
}

/** 固まりの長い向きの両端（はじめは from に近い方）。端から長さの 10% の点の真ん中 */
function ends(points, from) {
  let [a, b] = [points[0], points[0]];
  for (let k = 0; k < 6; k++) {
    b = points.reduce((x, p) => (dist(p, a) > dist(x, a) ? p : x));
    [a, b] = [b, a];
  }
  if (from(b) < from(a)) [a, b] = [b, a];
  const reach = dist(a, b) * 0.1;
  return [a, b].map((end) => round(mean(points.filter((p) => dist(p, end) < reach))));
}

/** 右側（x が負）の部品 */
const rightMeshes = (termId) => termMeshes(termId, "all").filter(({ positions }) => {
  let x = 0;
  for (let i = 0; i < positions.length; i += 3) x += positions[i];
  return x < 0;
});
const listOf = ({ positions }) => Array.from({ length: positions.length / 3 }, (_, i) => [positions[3 * i], positions[3 * i + 1], positions[3 * i + 2]]);

/** 右側の形の体積（m³） */
function volume(termId, only = () => true) {
  let v = 0;
  for (const mesh of rightMeshes(termId).filter((m) => only(m.name ?? m.id))) {
    const { positions: p, indices, index } = mesh;
    const tri = indices ?? index;
    let one = 0;
    for (let t = 0; t < tri.length; t += 3) {
      const [a, b, c] = [tri[t], tri[t + 1], tri[t + 2]].map((i) => [p[3 * i], p[3 * i + 1], p[3 * i + 2]]);
      one += (a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
    }
    v += Math.abs(one);
  }
  return v;
}

const out = {};
// 手: 上（手首の側）が起始
for (const [term, count, origin] of [["dorsal-interossei-of-hand", 4, "metacarpals"], ["palmar-interossei", 3, "metacarpals"], ["lumbricals-of-hand", 4, "metacarpals"]]) {
  out[term] = parts(term).slice(0, count).map((part) => ends(part, (p) => -p[1])).sort((a, b) => a[1][0] - b[1][0])
    .map(([a, b]) => [[origin, ...a], ["phalanges-hand", ...b]]);
}
// 眼: 奥（眼窩の先）が起始、強膜が停止。上斜筋は滑車で向きを変える（停止は滑車の後ろ外側の、強膜の上）
for (const term of ["superior-rectus", "inferior-rectus", "medial-rectus", "lateral-rectus"]) {
  const [a, b] = ends(parts(term)[0], (p) => p[2]);
  out[term] = [[["sphenoid-bone", ...a], ["sclera", ...b]]];
}
{
  const points = parts("superior-oblique")[0];
  const back = points.reduce((x, p) => (p[2] < x[2] ? p : x));
  const side = points.reduce((x, p) => (p[0] < x[0] ? p : x));
  const at = (p, r) => round(mean(points.filter((q) => dist(p, q) < r)));
  out["superior-oblique"] = [[["sphenoid-bone", ...at(back, 0.004)], ["frontal-bone", ...round(mean(parts("trochlea-of-superior-oblique")[0]))], ["sclera", ...at(side, 0.004)]]];
  // 下斜筋は眼球の下（下直筋の下）を回り込む。いちばん低い所の真ん中を、眼窩に止まった通り道にする
  const under = parts("inferior-oblique")[0];
  const [a, b] = ends(under, (p) => -p[0]);
  const low = under.reduce((x, p) => (p[1] < x[1] ? p : x));
  out["inferior-oblique"] = [[["maxilla", ...a], ["maxilla", ...round(mean(under.filter((p) => dist(p, low) < 0.003)))], ["sclera", ...b]]];
}
// あご: 右側の付着の点（下顎骨は左右で1つの骨なので、右の点だけを使う）
{
  const right = (term, kind, keep = () => true) => (attachments[term]?.[kind] ?? []).filter((row) => row[1] < 0 && keep(row)).map((row) => row.slice(1, 4));
  const at = (bone, points) => [bone, ...round(mean(points))];
  const low = right("masseter", "insertion", ([, , y]) => y < 1.47);
  const high = right("masseter", "insertion", ([, , y]) => y >= 1.47);
  out.masseter = [
    [at("zygomatic-bone", right("masseter", "origin", ([bone]) => bone === "zygomatic-bone")), at("mandible", low)],
    [at("temporal-bone", right("masseter", "origin", ([bone]) => bone === "temporal-bone")), at("mandible", high)],
  ];
  const coronoid = at("mandible", right("temporalis", "insertion"));
  const fan = (bone, lo, hi) => at(bone, right("temporalis", "origin", ([, , y, z]) => y > 1.525 && z >= lo && z < hi));
  out.temporalis = [[fan("frontal-bone", 0.12, 1), coronoid], [fan("parietal-bone", 0.08, 0.12), coronoid], [fan("parietal-bone", 0, 0.08), coronoid]];
  out["medial-pterygoid"] = [[at("sphenoid-bone", right("medial-pterygoid", "origin")), at("mandible", right("medial-pterygoid", "insertion"))]];
  const fovea = pins["pterygoid-fovea"].at[0];
  out["lateral-pterygoid"] = rightMeshes("lateral-pterygoid").map((mesh) => {
    const list = listOf(mesh);
    const front = list.reduce((x, p) => (dist(p, fovea) > dist(x, fovea) ? p : x));
    return [at("sphenoid-bone", list.filter((p) => dist(p, front) < 0.008)), ["mandible", ...fovea]];
  });
  const [chin, hyoid] = ends(rightMeshes("anterior-belly-of-digastric").flatMap(listOf), (p) => -p[2]);
  out["anterior-belly-of-digastric"] = [[["hyoid-bone", ...hyoid], ["mandible", ...chin]]];
  // 顎舌骨筋: 顎舌骨筋線の前・中・後ろから、舌骨と正中の縫線へ
  const line = pins["mylohyoid-line"].at;
  out.mylohyoid = line.map((p, k) => [["hyoid-bone", ...round([-0.002 - 0.002 * (line.length - 1 - k), 1.432, 0.128 + 0.009 * k])], ["mandible", ...p]]);
  out.geniohyoid = [[at("hyoid-bone", [[-0.004, 1.432, 0.123]]), at("mandible", right("geniohyoid", "origin"))]];
}
const areas = {};
for (const term of ["superior-rectus", "inferior-rectus", "medial-rectus", "lateral-rectus", "superior-oblique", "inferior-oblique", "masseter", "temporalis", "medial-pterygoid", "lateral-pterygoid", "anterior-belly-of-digastric", "mylohyoid", "geniohyoid"]) {
  const lengths = out[term].map((p) => p.slice(1).reduce((s, q, i) => s + dist(q.slice(1), p[i].slice(1)), 0));
  const area = (volume(term) / mean3(lengths)) * 1e6;
  // 道すじが何本かあるときは等分（咬筋・外側翼突筋の頭は、部品ごとの体積で）
  const heads = rightMeshes(term);
  areas[term] = heads.length === lengths.length && heads.length > 1
    ? lengths.map((l, i) => +((volume(term, (name) => name === (heads[i].name ?? heads[i].id)) / l) * 1e6).toFixed(1))
    : lengths.map(() => +(area / lengths.length).toFixed(1));
  if (term === "masseter") areas[term] = [["superficial", 0], ["deep", 1]].map(([part, i]) => +((volume(term, (name) => name.includes(part)) / lengths[i]) * 1e6).toFixed(1));
}
fs.writeFileSync(path.join(ROOT, "scripts/joint-motions/areas.json"), `${JSON.stringify(areas, null, 1)}\n`);
console.log(areas);
fs.writeFileSync(path.join(ROOT, "content/motion-paths.json"), `{\n${Object.entries(out).map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(",\n")}\n}\n`);
for (const [term, paths] of Object.entries(out)) console.log(term, JSON.stringify(paths));
