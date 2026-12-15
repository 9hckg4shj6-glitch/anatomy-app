// 形どうしの重なりの点検（ボクセル 1.5mm）。
//   bone   骨の中に入りこんだほかの部品（骨・関節の軟骨は除く）。部品の体積のうち骨の中の割合
//   skin   皮膚の外へ出た部品の割合（男性の体の皮膚 FJ2810、女性だけの部品は FM_skin。皮膚の中身は3つの向きの多数決）
//   bones  骨どうしの重なり（関節でめり込んだ骨）
//   organ  器官どうしの重なり（同じ語・入れ子の語を除く）
//   muscle 器官と筋の重なり（横隔膜に入りこんだ肝臓・腸腰筋に入りこんだ腎臓など）
//   muscles 筋どうしの重なり（付着する所の浅い重なりは小さい。大きいものは形の置き違い）
// 使い方: node scripts/model-audit/overlap.mjs [bone|skin|bones|organ|muscle|muscles] [最小 mm³]
import { loadModels } from "./load.mjs";
import { partNames, partTerms } from "./names.mjs";
import { voxelize, intersectCount, union, bitset, countIn, hullSolid, H } from "./voxel.mjs";

const mode = process.argv[2] ?? "bone";
const MIN = Number(process.argv[3] ?? 50);
const { index, parts } = await loadModels();
const names = partNames(parts.keys());
const { owner } = partTerms();
const female = new Set(index.sex?.female ?? []);
const male = new Set(index.sex?.male ?? []);
const vox = new Map();
const odd = new Map();
for (const [id, p] of parts) {
  const v = voxelize(p, undefined, { hull: p.system === "body" });
  vox.set(id, v.keys);
  odd.set(id, v.odd);
}
const mm3 = (n) => n * (H * 1000) ** 3;
const label = (id) => `${id} ${owner.get(id)?.ja ?? ""}（${names.get(id)}）[${parts.get(id).system}]${odd.get(id) > 0.05 ? ` 開${(odd.get(id) * 100).toFixed(0)}%` : ""}`;
const isBone = (id) => parts.get(id).system === "skeletal" && !/cartilage|disc|meniscus/i.test(names.get(id));
const bones = [...parts.keys()].filter(isBone);

if (mode === "bone") {
  const all = union(bones.map((id) => vox.get(id)));
  const allBits = bitset(all);
  const rows = [];
  for (const [id, p] of parts) {
    if (isBone(id) || p.system === "body" || p.system === "skeletal") continue;
    const v = vox.get(id);
    if (!v.length) continue;
    const n = countIn(v, allBits);
    if (mm3(n) < MIN) continue;
    rows.push([n / v.length, n, id]);
  }
  rows.sort((a, b) => b[1] - a[1]);
  for (const [frac, n, id] of rows) {
    // どの骨に入っているか
    const hit = bones.map((b) => [b, intersectCount(vox.get(id), vox.get(b))]).filter(([, k]) => k).sort((a, b) => b[1] - a[1]).slice(0, 3);
    console.log(`${(frac * 100).toFixed(0).padStart(3)}% ${mm3(n).toFixed(0).padStart(7)}mm³  ${label(id)}  ← ${hit.map(([b, k]) => `${owner.get(b)?.ja ?? names.get(b)} ${mm3(k).toFixed(0)}`).join(" / ")}`);
  }
}

if (mode === "skin") {
  // 皮膚の中身は3つの軸の向きの多数決（voxel.mjs の hullSolid。z の向きだけだと目・耳の穴を通る列で奥まで外になる）
  const skinM = hullSolid(parts.get("FJ2810")), skinF = hullSolid(parts.get("FM_skin"));
  console.log(`皮膚 開いた列: 男 ${(odd.get("FJ2810") * 100).toFixed(1)}% 女 ${(odd.get("FM_skin") * 100).toFixed(1)}%`);
  const rows = [];
  for (const [id, p] of parts) {
    if (p.system === "body") continue;
    const v = vox.get(id);
    if (!v.length) continue;
    const out = [female.has(id) ? null : v.length - countIn(v, skinM), male.has(id) ? null : v.length - countIn(v, skinF)].filter((x) => x !== null);
    const n = Math.min(...out);
    if (mm3(n) < MIN) continue;
    rows.push([n / v.length, n, id]);
  }
  rows.sort((a, b) => b[1] - a[1]);
  for (const [frac, n, id] of rows) console.log(`${(frac * 100).toFixed(0).padStart(3)}% ${mm3(n).toFixed(0).padStart(7)}mm³  ${label(id)}`);
}

if (mode === "bones") {
  const rows = [];
  for (let i = 0; i < bones.length; i++) for (let j = i + 1; j < bones.length; j++) {
    const [a, b] = [parts.get(bones[i]), parts.get(bones[j])];
    if (a.bounds[0].some((v, k) => v > b.bounds[1][k]) || b.bounds[0].some((v, k) => v > a.bounds[1][k])) continue;
    const n = intersectCount(vox.get(bones[i]), vox.get(bones[j]));
    if (mm3(n) < MIN) continue;
    rows.push([n, bones[i], bones[j]]);
  }
  rows.sort((a, b) => b[0] - a[0]);
  for (const [n, a, b] of rows) console.log(`${mm3(n).toFixed(0).padStart(7)}mm³  ${label(a)}  ×  ${label(b)}  (${(100 * n / vox.get(a).length).toFixed(0)}% / ${(100 * n / vox.get(b).length).toFixed(0)}%)`);
}

if (mode === "organ") {
  const SYS = new Set(["digestive", "respiratory", "urogenital", "endocrine", "cardiovascular", "lymphatic", "nervous", "sensory"]);
  const ids = [...parts.keys()].filter((id) => SYS.has(parts.get(id).system) && odd.get(id) < 0.05 && mm3(vox.get(id).length) > 500);
  const termOf = (id) => owner.get(id)?.id;
  const rows = [];
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
    const [a, b] = [parts.get(ids[i]), parts.get(ids[j])];
    if (a.bounds[0].some((v, k) => v > b.bounds[1][k]) || b.bounds[0].some((v, k) => v > a.bounds[1][k])) continue;
    if ((female.has(ids[i]) && male.has(ids[j])) || (male.has(ids[i]) && female.has(ids[j]))) continue;
    if (termOf(ids[i]) && termOf(ids[i]) === termOf(ids[j])) continue;
    const n = intersectCount(vox.get(ids[i]), vox.get(ids[j]));
    if (mm3(n) < MIN) continue;
    const fa = n / vox.get(ids[i]).length, fb = n / vox.get(ids[j]).length;
    rows.push([n, Math.max(fa, fb), ids[i], ids[j], fa, fb]);
  }
  rows.sort((a, b) => b[0] - a[0]);
  for (const [n, , a, b, fa, fb] of rows) console.log(`${mm3(n).toFixed(0).padStart(7)}mm³  ${label(a)}  ×  ${label(b)}  (${(100 * fa).toFixed(0)}% / ${(100 * fb).toFixed(0)}%)`);
}

if (mode === "muscle" || mode === "muscles") {
  // 筋は閉じた形だけ（腱膜・筋膜の開いた形は数が当てにならない）
  const SYS = new Set(["digestive", "respiratory", "urogenital", "endocrine", "cardiovascular", "lymphatic", "nervous", "sensory"]);
  const closed = (id) => odd.get(id) < 0.05 && mm3(vox.get(id).length) > 500;
  const muscles = [...parts.keys()].filter((id) => parts.get(id).system === "muscular" && closed(id) && !/fascia|aponeuro|sheath|retinacul|tendon|ligament|septum/i.test(names.get(id)));
  const others = mode === "muscle" ? [...parts.keys()].filter((id) => SYS.has(parts.get(id).system) && closed(id)) : muscles;
  const termOf = (id) => owner.get(id)?.id;
  const rows = [];
  for (let i = 0; i < muscles.length; i++) for (let j = mode === "muscles" ? i + 1 : 0; j < others.length; j++) {
    const [ia, ib] = [muscles[i], others[j]];
    const [a, b] = [parts.get(ia), parts.get(ib)];
    if (a.bounds[0].some((v, k) => v > b.bounds[1][k]) || b.bounds[0].some((v, k) => v > a.bounds[1][k])) continue;
    if ((female.has(ia) && male.has(ib)) || (male.has(ia) && female.has(ib))) continue;
    if (termOf(ia) && termOf(ia) === termOf(ib)) continue;
    const n = intersectCount(vox.get(ia), vox.get(ib));
    if (mm3(n) < MIN) continue;
    rows.push([n, ia, ib, n / vox.get(ia).length, n / vox.get(ib).length]);
  }
  rows.sort((a, b) => b[0] - a[0]);
  for (const [n, a, b, fa, fb] of rows) console.log(`${mm3(n).toFixed(0).padStart(7)}mm³  ${label(a)}  ×  ${label(b)}  (${(100 * fa).toFixed(0)}% / ${(100 * fb).toFixed(0)}%)`);
}
