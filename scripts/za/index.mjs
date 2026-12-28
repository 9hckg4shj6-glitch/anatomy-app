// Z-Anatomy の形を、BodyParts3D の骨に合わせた位置で使えるようにする（scripts/build-models.mjs から使う）。
// 骨の組ごとの合わせ込み（ICP）は時間がかかるので data-raw/z-anatomy/anchors.json に覚えておく。
// 合わせ方を変えたら VERSION を上げる。
import fs from "node:fs";
import path from "node:path";
import { splitMesh } from "../split-mesh.mjs";
import { readZaFile, vertexNormals, ZA_DIR, ZA_FILES } from "./read.mjs";
import { anchorPairs, icp, makeWarp } from "./warp.mjs";
import { loadKidney } from "../kidney/index.mjs";
import { loadLung } from "../lung/index.mjs";
import { loadEar } from "../ear/index.mjs";
import { loadMeninges } from "../meninges/index.mjs";
import { loadPeritoneum } from "../peritoneum/index.mjs";
import { loadOral } from "../oral/index.mjs";
import { loadPerineum } from "../perineum/index.mjs";
import { loadMoreShapes } from "../more-shapes/index.mjs";
import { loadThyroid, REPLACES as OLD_THYROID } from "../thyroid/index.mjs";
import { gangliaNames, makeGanglia } from "../nerves/ganglia.mjs";
import { pathNames, makePaths } from "../paths/index.mjs";

const VERSION = 1; // 骨の組の合わせ込み（anchors.json）の版。MOVE・つなぎ目の直しは合わせ込みのあとなので変えない
const CACHE = path.join(ZA_DIR, "anchors.json");

function concat(meshes) {
  const out = new Float32Array(meshes.reduce((sum, m) => sum + m.positions.length, 0));
  let offset = 0;
  for (const m of meshes) {
    out.set(m.positions, offset);
    offset += m.positions.length;
  }
  return out;
}

// 面の向きをそろえる（中身の体積が負なら裏返しなので、三角形の順を入れかえる）
function orient(positions, indices) {
  let volume = 0;
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t] * 3, b = indices[t + 1] * 3, c = indices[t + 2] * 3;
    volume += positions[a] * (positions[b + 1] * positions[c + 2] - positions[b + 2] * positions[c + 1])
      - positions[a + 1] * (positions[b] * positions[c + 2] - positions[b + 2] * positions[c])
      + positions[a + 2] * (positions[b] * positions[c + 1] - positions[b + 1] * positions[c]);
  }
  if (volume >= 0) return indices;
  const flipped = new Uint32Array(indices);
  for (let t = 0; t < flipped.length; t += 3) [flipped[t + 1], flipped[t + 2]] = [flipped[t + 2], flipped[t + 1]];
  return flipped;
}

// Z-Anatomy の内腹斜筋・腹横筋は腱膜まで1つの形で、腹直筋の前をおおってしまう（アプリで腹直筋が見えず、タップもできない）。
// 前から見て腹直筋（同じ側）と重なる所＝腹直筋鞘になる腱膜を切り取る（by）。
// BodyParts3D の総頚動脈・内頚静脈は頚の下の方で終わっているので、Z-Anatomy の同じ血管の、BodyParts3D の上端より上だけを足す（above）。
// 脊髄の中間外側核（側角）は Z-Anatomy では脊髄の全長にあるが、側角は第1胸髄から第2・3腰髄だけ（『解剖学講義』p.638）。
// 脊髄の髄節は同じ番号の椎骨より上にあるので、第7頚椎と第1胸椎の間から第12胸椎の中心までを残す（between: 上と下の BodyParts3D の骨の中心の平均）
const CLIP = [
  { mesh: /^(internal abdominal oblique|transversus abdominis) muscle$/, by: "rectus abdominis muscle" },
  { mesh: /^(common carotid artery|internal jugular vein)$/, above: true },
  { mesh: /^intermediolateral nucleus$/, between: { top: ["Seventh cervical vertebra", "First thoracic vertebra"], bottom: ["Twelfth thoracic vertebra"] } },
];
// Z-Anatomy の甲状腺（と副甲状腺）は甲状軟骨を包む高さにあり、下端が輪状軟骨の下端（第1気管軟骨の上）で終わっていた。
// 本来は峡部が第2〜4気管軟骨の前、左右の葉が甲状軟骨板の中ほどから第5〜6気管軟骨まで（Netter 図59・70。Z-Anatomy 自身の下甲状腺動脈も
// 甲状腺の下端より 30mm 下から上がってくる）。上の端 y=1420mm を 1412mm に、下へ 1.15 倍にのばして（下端 1384→1371mm）、
// 気管の傾き（下へ 1mm で後ろへ 0.17mm）にそって後ろへずらす（docs/模型の点検.md の3回目）
const MOVE = [
  {
    mesh: /^(thyroid gland|(right|left) (superior|inferior) parathyroid gland)$/,
    map: (x, y, z) => {
      const y2 = 1.412 - (1.42 - y) * 1.15;
      return [x, y2, z - 0.17 * (y - y2)];
    },
  },
];
// Z-Anatomy で1つの形になっているものを平面で分ける（書き方は build-models.mjs の CUTS と同じ。mesh は Z-Anatomy の名前）。
// 平面の下側（normal・p < d）が "<ID>-<slug>"（名前は name）になり、上側は元のIDのまま。骨に合わせて動かしたあとの形を切る。
const ZA_CUTS = [
  // 咽頭口部は口腔（舌と口蓋の間の空間）まで1つの形。口峡（口蓋舌弓）のあたりで前後に分け、前を口腔とする
  { mesh: "oropharynx", slug: "oral", name: "oral cavity", normal: [0, 0, -1], d: -0.12 },
];
// BodyParts3D の肋軟骨は第1〜第7だけで、第8〜第10肋骨の前端が宙に浮く（肋骨弓が無い）。Z-Anatomy の第8〜第10肋軟骨を使うが、
// 骨に合わせて動かしても第9・第10肋骨の前端と 8〜13mm ずれて離れる。肋骨ごとに「Z-Anatomy の肋骨の前端 → BodyParts3D の肋骨の前端」の
// ずれを求め、BodyParts3D の第7肋軟骨（ずれ 0。第8肋軟骨が付く）との間で距離の重みでなめらかに配って寄せる（軟骨どうしのつながりも保つ）
const ARCH = { mesh: /^costal cartilage of (eighth|ninth|tenth) rib$/, ribs: ["seventh", "eighth", "ninth", "tenth"], fixed: "seventh costal cartilage" };
const CELL = 0.004;

/** 肋骨の前端: 最も前（z 最大）の点の周り 8mm の平均 */
function ribTip(positions) {
  let best = 0;
  for (let i = 0; i < positions.length; i += 3) if (positions[i + 2] > positions[best + 2]) best = i;
  const c = [0, 0, 0];
  let k = 0;
  for (let i = 0; i < positions.length; i += 3) {
    if (Math.hypot(positions[i] - positions[best], positions[i + 1] - positions[best + 1], positions[i + 2] - positions[best + 2]) > 0.008) continue;
    for (let j = 0; j < 3; j++) c[j] += positions[i + j];
    k++;
  }
  return c.map((v) => v / k);
}
const OVERLAP = 0.004; // above: BodyParts3D の上端より少し下から残してつなげる

function clip(positions, indices, keep) {
  const kept = [];
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [indices[t] * 3, indices[t + 1] * 3, indices[t + 2] * 3];
    const x = (positions[a] + positions[b] + positions[c]) / 3, y = (positions[a + 1] + positions[b + 1] + positions[c + 1]) / 3;
    if (keep(x, y)) kept.push(indices[t], indices[t + 1], indices[t + 2]);
  }
  // 使わなくなった頂点を詰める
  const remap = new Map();
  const out = [];
  const tri = kept.map((i) => {
    if (!remap.has(i)) {
      remap.set(i, remap.size);
      out.push(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]);
    }
    return remap.get(i);
  });
  return { positions: new Float32Array(out), indices: new Uint32Array(tri) };
}

/**
 * bpNames: BodyParts3D の部品ID → 名前、bpMesh: 部品ID → { positions }（骨の合わせ込みに使う。切る前の形＝readWhole）。
 * 返り値: { names: 部品ID → 名前, mesh(id): 骨に合わせた形, all: 読んだ形すべて（合わせ込み前）, pairs: 合わせた骨の組 }
 */
export async function loadZa(bpNames, bpMesh) {
  // 呼んだ側があとで Z-Anatomy の名前を同じ Map に足すので、BodyParts3D の名前をここで写しておく（道すじの目印を名前で引くため）
  // （2回目に呼ばれるときは混ざっていることがあるので、Z-Anatomy から作った部品 ZA_・ZS_・ZP_・ZK_・ZL_・ZE_・ZM_・ZR_・ZO_・ZG_・ZX_・ZT_ を除く）
  const bpOnly = new Map([...bpNames].filter(([id]) => !/^Z[A-Z]_/.test(id)));
  const all = [];
  const ids = new Set();
  for (const file of ZA_FILES) all.push(...(await readZaFile(file, ids)));
  const pairs = anchorPairs(all, bpNames);
  const cache = fs.existsSync(CACHE) ? JSON.parse(fs.readFileSync(CACHE, "utf8")) : null;
  const known = cache?.version === VERSION ? cache.pairs : {};
  const saved = {};
  for (const pair of pairs) {
    const key = `${pair.za.id}>${pair.bp.join("+")}`;
    if (!known[key]) {
      const { T, rms } = icp(pair.za.positions, concat(pair.bp.map(bpMesh)));
      known[key] = { T, rms };
    }
    pair.T = known[key].T;
    saved[key] = known[key];
  }
  fs.writeFileSync(CACHE, `${JSON.stringify({ version: VERSION, pairs: saved })}\n`);
  const warp = makeWarp(pairs);

  const byId = new Map(all.map((m) => [m.id, m]));
  const names = new Map(all.map((m) => [m.id, m.name]));
  const cutOf = new Map(); // 部品ID → [切り方, "above" | "below", 元の部品ID]
  for (const cut of ZA_CUTS) {
    const source = all.find((m) => m.name === cut.mesh);
    if (!source) throw new Error(`Z-Anatomy に切る形「${cut.mesh}」がありません`);
    cutOf.set(source.id, [cut, "above", source.id]);
    cutOf.set(`${source.id}-${cut.slug}`, [cut, "below", source.id]);
    names.set(`${source.id}-${cut.slug}`, cut.name);
  }
  // 腎臓の中のつくり（Z-Anatomy の腎盤の形をもとに BodyParts3D の腎臓の中を分けたもの。scripts/kidney/）
  const kidney = await loadKidney();
  for (const [id, name] of kidney.names) names.set(id, name);
  // 肺区域（Z-Anatomy の肺葉の中を区域気管支・区域動脈で分けたもの。scripts/lung/）
  const lung = await loadLung();
  for (const [id, name] of lung.names) names.set(id, name);
  // 耳の中のつくり（Z-Anatomy の蝸牛・前庭を分けたものと、膜迷路・鼓室・外耳道など。scripts/ear/）
  const ear = await loadEar();
  for (const [id, name] of ear.names) names.set(id, name);
  // 脳と脊髄の膜・くも膜顆粒と、嗅神経を分けた嗅球・嗅索・嗅糸（scripts/meninges/）
  const meninges = await loadMeninges();
  for (const [id, name] of meninges.names) names.set(id, name);
  // 腹膜と腹膜腔・網嚢・網嚢孔・肝腎陥凹・肝十二指腸間膜（scripts/peritoneum/）
  const peritoneum = await loadPeritoneum();
  for (const [id, name] of peritoneum.names) names.set(id, name);
  // 口腔前庭・固有口腔・口蓋舌弓・口蓋咽頭弓・扁桃窩の口蓋扁桃・咽頭扁桃・舌扁桃（scripts/oral/）
  const oral = await loadOral();
  for (const [id, name] of oral.names) names.set(id, name);
  // 会陰の浅い筋・肛門管・坐骨肛門窩・外尿道括約筋・尿道球腺、陰嚢・陰茎包皮・精巣挙筋・精巣鞘膜（scripts/perineum/）
  const perineum = await loadPerineum();
  for (const [id, name] of perineum.names) names.set(id, name);
  // 鼡径三角・深鼡径輪・大腿輪・裂孔靱帯と腎傍脂肪体（scripts/more-shapes/。模型とピンの欠け 段階3 その5）
  const more = await loadMoreShapes();
  for (const [id, name] of more.names) names.set(id, name);
  // 甲状腺（CT から取った葉と峡部。Z-Anatomy の殻の形の甲状腺を置きかえる。scripts/thyroid/）
  const thyroid = await loadThyroid();
  for (const [id, name] of thyroid.names) names.set(id, name);
  if (thyroid.names.size) names.delete(OLD_THYROID);
  // 交感神経幹の神経節の模式の形（Z-Anatomy の幹の上に作る。scripts/nerves/ganglia.mjs）
  const ganglia = gangliaNames();
  for (const [id, name] of ganglia) names.set(id, name);
  // 道すじの管（横隔神経・反回神経など。今ある形の位置から道すじを決めて作る。scripts/paths/）
  const pathIds = pathNames();
  for (const [id, name] of pathIds) names.set(id, name);
  let pathShapes = null;
  const pathOf = (id) => {
    if (!pathShapes) {
      // 目印の形を名前で引く（BodyParts3D を先に。同じ名前の部品はまとめる。無ければ Z-Anatomy の骨に合わせた形）
      const bpIds = new Map();
      for (const [bpId, name] of bpOnly) bpIds.set(name.toLowerCase(), [...(bpIds.get(name.toLowerCase()) ?? []), bpId]);
      const shape = (name) => {
        // "za:<名前>" は Z-Anatomy の形（BodyParts3D に同じ名前の短い形がある内頚静脈・総頚動脈など）
        if (name.startsWith("za:")) {
          const za = all.find((m) => m.name === name.slice(3));
          if (!za) throw new Error(`道すじ: 目印の形「${name}」がありません`);
          return whole(za.id);
        }
        const list = bpIds.get(name);
        if (list) {
          const meshes = list.map(bpMesh);
          const indices = [];
          let offset = 0;
          for (const m of meshes) {
            for (const i of m.indices) indices.push(i + offset);
            offset += m.positions.length / 3;
          }
          return { positions: concat(meshes), indices };
        }
        const za = all.find((m) => m.name === name);
        if (!za) throw new Error(`道すじ: 目印の形「${name}」がありません`);
        return whole(za.id);
      };
      pathShapes = new Map();
      for (const [pid, made] of makePaths(shape)) {
        const positions = new Float32Array(made.positions);
        const indices = orient(positions, new Uint32Array(made.indices));
        const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
        for (let i = 0; i < positions.length; i++) {
          lo[i % 3] = Math.min(lo[i % 3], positions[i]);
          hi[i % 3] = Math.max(hi[i % 3], positions[i]);
        }
        pathShapes.set(pid, { name: pathIds.get(pid), positions, indices, normals: vertexNormals(positions, indices), bounds: [lo, hi], lines: made.lines });
      }
    }
    return pathShapes.get(id);
  };
  const warped = new Map();
  const gangliaOf = (side) => {
    const key = `ganglia:${side}`;
    if (!warped.has(key)) {
      const find = (name) => all.find((m) => m.name === `${side} ${name}`);
      const level = (name) => {
        const [bpId] = [...bpNames].find(([, n]) => n === name) ?? [];
        if (!bpId) throw new Error(`神経節: BodyParts3D に ${name} がありません`);
        const { positions } = bpMesh(bpId);
        let y = 0;
        for (let i = 1; i < positions.length; i += 3) y += positions[i];
        return y / (positions.length / 3);
      };
      const shapes = makeGanglia(whole(find("sympathetic trunk").id), whole(find("ganglia of sympathetic trunk").id), level);
      for (const shape of Object.values(shapes)) shape.indices = orient(shape.positions, shape.indices);
      warped.set(key, shapes);
    }
    return warped.get(key);
  };
  const mesh = (id) => {
    if (kidney.has(id)) return kidney.mesh(id);
    if (lung.has(id)) return lung.mesh(id);
    if (ear.has(id)) return ear.mesh(id);
    if (meninges.has(id)) return meninges.mesh(id);
    if (peritoneum.has(id)) return peritoneum.mesh(id);
    if (oral.has(id)) return oral.mesh(id);
    if (perineum.has(id)) return perineum.mesh(id);
    if (more.has(id)) return more.mesh(id);
    if (thyroid.has(id)) return thyroid.mesh(id);
    if (pathIds.has(id)) return pathOf(id);
    if (ganglia.has(id)) {
      const [, slug, side] = id.match(/^ZS_(.+)_([rl])$/);
      return { name: ganglia.get(id), ...gangliaOf(side === "r" ? "right" : "left")[slug] };
    }
    const [cut, half, sourceId] = cutOf.get(id) ?? [];
    if (!cut) return whole(id);
    if (!warped.has(id)) warped.set(id, { name: names.get(id), ...splitMesh(whole(sourceId), cut.normal, cut.d)[half] });
    return warped.get(id);
  };
  const whole = (id) => {
    const key = `whole:${id}`;
    if (warped.has(key)) return warped.get(key);
    const source = byId.get(id);
    if (!source) throw new Error(`Z-Anatomy に ${id} がありません`);
    let positions = new Float32Array(source.positions.length);
    for (let i = 0; i < positions.length; i += 3) positions.set(warp(source.positions[i], source.positions[i + 1], source.positions[i + 2]), i);
    let indices = source.indices;
    const move = MOVE.find((m) => m.mesh.test(source.name));
    if (move) for (let i = 0; i < positions.length; i += 3) positions.set(move.map(positions[i], positions[i + 1], positions[i + 2]), i);
    if (ARCH.mesh.test(source.name.replace(/^(right|left) /, ""))) positions = snapToArch(source.side, positions);
    const rule = CLIP.find((c) => c.mesh.test(source.name.replace(/^(right|left) /, "")));
    if (rule?.by) {
      const by = mesh(all.find((m) => m.name === (source.side ? `${source.side} ${rule.by}` : rule.by)).id).positions;
      const covered = new Set();
      for (let i = 0; i < by.length; i += 3) {
        const cx = Math.floor(by[i] / CELL), cy = Math.floor(by[i + 1] / CELL);
        for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) covered.add(`${cx + dx},${cy + dy}`);
      }
      ({ positions, indices } = clip(positions, indices, (x, y) => !covered.has(`${Math.floor(x / CELL)},${Math.floor(y / CELL)}`)));
    }
    if (rule?.above) {
      // 同じ側・同じ名前の BodyParts3D の部品（左の総頚動脈は Z-Anatomy では名前の頭に left が付く）
      const target = source.name.toLowerCase();
      const [bpId] = [...bpNames].find(([, name]) => name.toLowerCase() === target) ?? [];
      if (!bpId) throw new Error(`BodyParts3D に ${source.name} がありません`);
      const bp = bpMesh(bpId);
      const top = bp.bounds[1][1] - OVERLAP;
      ({ positions, indices } = clip(positions, indices, (x, y) => y > top));
      // つなぎ目: Z-Anatomy の管の下端は BodyParts3D の管の上端と前後・左右に 5〜10mm ずれていた（総頚動脈・内頚静脈が段になって途切れる）。
      // 重なる高さ（BodyParts3D の上端から OVERLAP まで）の両方の点の中心の差を、Z-Anatomy の管の下端から BLEND の高さまで
      // なめらかに減らしながら足す（上の方の形と枝分かれの所は動かさない）
      const center = (p, y0, y1) => {
        const c = [0, 0];
        let n = 0;
        for (let i = 0; i < p.length; i += 3) if (p[i + 1] >= y0 && p[i + 1] <= y1) { c[0] += p[i]; c[1] += p[i + 2]; n++; }
        return n ? c.map((v) => v / n) : null;
      };
      const band = [top, bp.bounds[1][1]];
      const from = center(positions, ...band), to = center(bp.positions, ...band);
      if (from && to) {
        const BLEND = 0.04;
        for (let i = 0; i < positions.length; i += 3) {
          const t = Math.min(1, Math.max(0, (positions[i + 1] - band[1]) / BLEND));
          const w = 1 - t * t * (3 - 2 * t);
          positions[i] += (to[0] - from[0]) * w;
          positions[i + 2] += (to[1] - from[1]) * w;
        }
      }
    }
    if (rule?.between) {
      const level = (list) => list.reduce((sum, name) => {
        const bpId = bpByName.get(name.toLowerCase());
        if (!bpId) throw new Error(`BodyParts3D に ${name} がありません`);
        const p = bpMesh(bpId).positions;
        let y = 0;
        for (let i = 1; i < p.length; i += 3) y += p[i];
        return sum + y / (p.length / 3);
      }, 0) / list.length;
      const top = level(rule.between.top), bottom = level(rule.between.bottom);
      ({ positions, indices } = clip(positions, indices, (x, y) => y <= top && y >= bottom));
    }
    indices = orient(positions, indices);
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < positions.length; i++) {
      lo[i % 3] = Math.min(lo[i % 3], positions[i]);
      hi[i % 3] = Math.max(hi[i % 3], positions[i]);
    }
    const result = { name: source.name, positions, normals: vertexNormals(positions, indices), indices, bounds: [lo, hi] };
    warped.set(key, result);
    return result;
  };
  // ARCH: 肋骨の前端のずれ（と第7肋軟骨のずれ 0）を、距離の2乗の逆数の重みで混ぜて軟骨の点を動かす
  const archAnchors = new Map();
  const bpByName = new Map([...bpNames].map(([id, name]) => [name.toLowerCase(), id]));
  const snapToArch = (side, positions) => {
    if (!archAnchors.has(side)) {
      const anchors = [];
      for (const n of ARCH.ribs) {
        const za = all.find((m) => m.name === `${side} ${n} rib`);
        const bp = bpByName.get(`${side} ${n} rib`);
        if (!za || !bp) throw new Error(`肋骨弓: ${side} ${n} rib がありません`);
        const from = ribTip(whole(za.id).positions), to = ribTip(bpMesh(bp).positions);
        anchors.push([from, to.map((v, k) => v - from[k])]);
      }
      archAnchors.set(side, { anchors, fixed: bpMesh(bpByName.get(`${side} ${ARCH.fixed}`)).positions });
    }
    const { anchors, fixed } = archAnchors.get(side);
    const out = new Float32Array(positions.length);
    for (let i = 0; i < positions.length; i += 3) {
      const shift = [0, 0, 0];
      // 第7肋軟骨は、いちばん近い点を1つの「ずれ 0」として数える（点の数で重みが増えないように）
      let near = Infinity;
      for (let j = 0; j < fixed.length; j += 3) near = Math.min(near, Math.hypot(positions[i] - fixed[j], positions[i + 1] - fixed[j + 1], positions[i + 2] - fixed[j + 2]));
      let sw = 1 / (near ** 2 + 1e-6);
      for (const [p, d] of anchors) {
        const w = 1 / (Math.hypot(positions[i] - p[0], positions[i + 1] - p[1], positions[i + 2] - p[2]) ** 2 + 1e-6);
        for (let k = 0; k < 3; k++) shift[k] += d[k] * w;
        sw += w;
      }
      for (let k = 0; k < 3; k++) out[i + k] = positions[i + k] + shift[k] / sw;
    }
    return out;
  };
  return { names, mesh, all, pairs };
}
