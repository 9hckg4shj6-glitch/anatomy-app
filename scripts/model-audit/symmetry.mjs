// 左右の対の部品（名前の right/left、ID の末尾 r/l、_r/_l）を鏡に映して比べる。
// 重心の差（鏡に映した位置のずれ）と大きさの差が大きい対を並べる。
// 使い方: node scripts/model-audit/symmetry.mjs [しきい値mm=4]
import { loadModels } from "./load.mjs";
import { partNames, partTerms } from "./names.mjs";

const LIMIT = Number(process.argv[2] ?? 4) / 1000;
const { parts } = await loadModels();
const names = partNames(parts.keys());
const { owner } = partTerms();

function stats(p) {
  // 面積で重みをつけた重心（頂点の偏りに左右されない）
  const q = p.positions, f = p.indices;
  let a = 0; const c = [0, 0, 0];
  for (let i = 0; i < f.length; i += 3) {
    const A = f[i] * 3, B = f[i + 1] * 3, C = f[i + 2] * 3;
    const u = [q[B] - q[A], q[B + 1] - q[A + 1], q[B + 2] - q[A + 2]];
    const v = [q[C] - q[A], q[C + 1] - q[A + 1], q[C + 2] - q[A + 2]];
    const s = Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
    a += s;
    for (let k = 0; k < 3; k++) c[k] += s * (q[A + k] + q[B + k] + q[C + k]) / 3;
  }
  return { area: a, c: c.map((v) => v / a) };
}

function key(id, name) {
  // 左右を取り除いた名前と、その側
  let side = null, base = name;
  if (/\bright\b/i.test(name)) { side = "R"; base = name.replace(/\bright\b/i, "#"); }
  else if (/\bleft\b/i.test(name)) { side = "L"; base = name.replace(/\bleft\b/i, "#"); }
  else if (/_r$/.test(id)) { side = "R"; base = id.slice(0, -2); }
  else if (/_l$/.test(id)) { side = "L"; base = id.slice(0, -2); }
  else if (/^Z[A-Z]_/.test(id) && /[a-z0-9]r$/.test(id)) { side = "R"; base = id.slice(0, -1); }
  else if (/^Z[A-Z]_/.test(id) && /[a-z0-9]l$/.test(id)) { side = "L"; base = id.slice(0, -1); }
  return { side, base };
}

const pairs = new Map();
for (const [id, p] of parts) {
  if (p.system === "body") continue;
  const { side, base } = key(id, names.get(id));
  if (!side) continue;
  const k = `${p.system}|${base}`;
  if (!pairs.has(k)) pairs.set(k, {});
  (pairs.get(k)[side] ??= []).push(id);
}
const rows = [];
let checked = 0;
for (const [k, { R, L }] of pairs) {
  if (!R || !L || R.length !== 1 || L.length !== 1) continue;
  const r = stats(parts.get(R[0])), l = stats(parts.get(L[0]));
  checked++;
  // 本人の右は -x。右が -x にあるか
  const wrongSide = r.c[0] > 0.002 && l.c[0] < -0.002;
  const d = [r.c[0] + l.c[0], r.c[1] - l.c[1], r.c[2] - l.c[2]];
  const off = Math.hypot(...d);
  const ratio = r.area / l.area;
  if (off > LIMIT || Math.abs(Math.log(ratio)) > 0.25 || wrongSide) {
    rows.push({ k, R: R[0], L: L[0], off, d, ratio, wrongSide, ja: owner.get(R[0])?.ja ?? owner.get(L[0])?.ja ?? "" });
  }
}
rows.sort((a, b) => b.off - a.off);
const mm = (v) => (v * 1000).toFixed(1);
for (const r of rows) console.log(`${mm(r.off).padStart(6)}mm  x${mm(r.d[0])} y${mm(r.d[1])} z${mm(r.d[2])}  面積比${r.ratio.toFixed(2)}${r.wrongSide ? " 左右逆" : ""}  ${r.k}  [${r.R} / ${r.L}] ${r.ja}`);
console.log(`対 ${checked} のうち ${rows.length} に印（ずれ ${mm(LIMIT)}mm 超・面積比 1.28 超）`);
