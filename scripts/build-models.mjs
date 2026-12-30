// BodyParts3D 4.0 の OBJ（data-raw/bp3d/obj）から、収録語が使う部品だけを系統別の GLB にまとめる。
// BodyParts3D に無い構造（広背筋・末梢神経など）は Z-Anatomy から骨に合わせて取り込む（scripts/za/、部品の指定は "za:…"）。
// 表示する形は、使えるときは BodyParts3D 3.0 の細かい形を 4.0 に重ねたもの（scripts/hires.mjs）にし、
// くぼみの暗さと筋線維・神経の向きを頂点ごとに入れる（scripts/surface.mjs、docs/設計.md の「3Dの見た目」）。
// 出力: public/models/<系統>.<ハッシュ>.glb, <系統>-za.<ハッシュ>.glb（Z-Anatomy 由来の形だけ。CC BY-SA 4.0 なので別のファイルにする）,
//       teeth.<ハッシュ>.glb（歯。骨格か消化器と一緒に出す）, body.<ハッシュ>.glb（皮膚＝半透明の輪郭用）, index.json
// ファイル名に中身のハッシュを付けるので、PWA が GLB を CacheFirst で持っても古い形が残らない。
// 使い方: npm run fetch:sources && npm run build:models
//         一部の系統だけ作り直すとき: MODELS=skeletal,joints npm run build:models
//
// 座標: BodyParts3D は mm・Z軸が上。three.js に合わせて m・Y軸が上へ (x, z, -y) × 0.001 で変換する
// （ashemag/human-atlas の scripts/convert-anatomy.py と同じ向き）。全系統で同じ変換なので重ねて表示できる。
// 出典表記: "BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International"
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { Document, NodeIO } from "@gltf-transform/core";
import { EXTMeshoptCompression, KHRMeshQuantization } from "@gltf-transform/extensions";
import { dedup, meshopt, prune, quantize, reorder } from "@gltf-transform/functions";
import { MeshoptEncoder, MeshoptSimplifier } from "meshoptimizer";
import { attachedBones } from "./attach-bones.mjs";
import { partitionMesh, splitMesh } from "./split-mesh.mjs";
import { loadHires } from "./hires.mjs";
import { loadNasal, nasalNames } from "./nasal/index.mjs";
import { heartNames, loadHeart, REPLACES as HEART_REPLACES } from "./heart/index.mjs";
import { loadMade, madeDetail, madeNames } from "./made/index.mjs";
import { bakeAo, coarseness, dropStrays, muscleFibers, nerveFibers, outward, radialFibers, relax, simplify, subdivide } from "./surface.mjs";
import { loadZa } from "./za/index.mjs";
import { vertexNormals } from "./za/read.mjs";
import { pathSystems } from "./paths/index.mjs";
import { moreShapesSystems } from "./more-shapes/index.mjs";
import { EAR_DETAIL } from "./ear/index.mjs";
import { fitted } from "./fit/index.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const RAW = path.join(ROOT, "data-raw/bp3d");
const OUT = path.join(ROOT, "public/models");
const BODY_ELEMENT = "FJ2810"; // Skin

// 部品名は "Left humerus" "Acromial part of right deltoid" のように左右が入るので、外して比べる。
export function baseName(name) {
  return name.toLowerCase().replace(/\b(right|left)\b/g, " ").replace(/\s+/g, " ").trim();
}

function readTable(file) {
  const [, ...rows] = fs.readFileSync(path.join(RAW, file), "utf8").trim().split("\n");
  return rows.map((row) => row.split("\t"));
}

export function parseObj(file) {
  const v = [], vn = [], positions = [], normals = [], indices = [];
  const seen = new Map();
  let name = "", bounds = null;
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    if (line.startsWith("# English name : ")) name = line.slice(17).trim();
    else if (line.startsWith("v ")) v.push(line.slice(2).trim().split(/\s+/).map(Number));
    else if (line.startsWith("vn ")) vn.push(line.slice(3).trim().split(/\s+/).map(Number));
    else if (line.startsWith("f ")) {
      const face = line.slice(2).trim().split(/\s+/).map((key) => {
        let index = seen.get(key);
        if (index === undefined) {
          const [vi, , ni] = key.split("/").map((s) => Number(s) - 1);
          const [x, y, z] = v[vi];
          positions.push(x * 0.001, z * 0.001, -y * 0.001);
          const [nx, ny, nz] = vn[ni] ?? [0, 0, 1];
          normals.push(nx, nz, -ny);
          index = seen.size;
          seen.set(key, index);
        }
        return index;
      });
      for (let i = 1; i < face.length - 1; i++) indices.push(face[0], face[i], face[i + 1]);
    }
  }
  for (let i = 0; i < positions.length; i += 3) {
    const p = positions.slice(i, i + 3);
    bounds ??= [[...p], [...p]];
    for (let k = 0; k < 3; k++) {
      bounds[0][k] = Math.min(bounds[0][k], p[k]);
      bounds[1][k] = Math.max(bounds[1][k], p[k]);
    }
  }
  // 本体から離れた数枚の三角形（右の角膜の中にある左眼の位置のかけらなど）は除く（surface.mjs の dropStrays）
  return dropStrays({ name, positions: new Float32Array(positions), normals: new Float32Array(normals), indices: new Uint32Array(indices), bounds });
}

function globToRegExp(pattern) {
  return new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`);
}

// 基本の用語（方向・面・運動。figure がある語）と局所解剖の語（region。ほかの語を組み合わせて示す）と平面図の語（plate）は3Dの部品を持たないので、
// ふだんは除く（英語の音声を作るときだけ figures: true）
export function loadTerms({ figures = false } = {}) {
  const systems = JSON.parse(fs.readFileSync(path.join(ROOT, "content/systems.json"), "utf8"));
  const terms = [];
  for (const system of systems) {
    const file = path.join(ROOT, `content/terms/${system.id}.json`);
    if (!fs.existsSync(file)) continue;
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    for (const unit of data.units) for (const term of unit.terms) if (figures || !(term.figure || term.region || term.plate)) terms.push({ ...term, system: system.id, unit: unit.id });
  }
  // 骨の部位（of がある語）は、parts を書かなければ親の骨の部品を使う（3Dでは骨の上のピンで示す）
  const byId = new Map(terms.map((term) => [term.id, term]));
  for (const term of terms) if (term.of && !term.parts) term.parts = byId.get(term.of)?.parts ?? [];
  return { systems, terms };
}

// 部品の指定: "FMA…" は概念ID（is-a / part-of の両方の表で部品に展開）、それ以外は部品名（* 可）。
// 名前は左右を外して比べる（"humerus" で左右両方）。ただし指定に right / left が入っていれば左右込みで比べる
// （"cavity of right atrium" と "cavity of left atrium" を区別するため）。
// "!FJ…" はその部品を除く（元データで位置がずれている部品など）。"!名前"（* 可）は、その名前の部品を除く
// （「* thoracic vertebra」に当たる「intervertebral disk of … thoracic vertebra」を骨の語から外すなど）。
// "za:…" は Z-Anatomy の形の名前（zaNames。左右の扱いは同じ）。
export function resolveParts(terms, elementNames, conceptElements, zaNames = new Map()) {
  const resolved = new Map();
  const errors = [];
  for (const term of terms) {
    const ids = new Set();
    for (const spec of term.parts) {
      if (spec.startsWith("!") && !elementNames.has(spec.slice(1)) && !zaNames.has(spec.slice(1))) {
        const re = globToRegExp(spec.slice(1).toLowerCase());
        const drop = [...ids].filter((id) => re.test(baseName(elementNames.get(id) ?? zaNames.get(id) ?? "")));
        for (const id of drop) ids.delete(id);
        if (!drop.length) errors.push(`${term.id}: 除く部品「${spec}」が含まれていません`);
        continue;
      }
      if (spec.startsWith("!")) {
        if (!ids.delete(spec.slice(1))) errors.push(`${term.id}: 除く部品「${spec}」が含まれていません`);
        continue;
      }
      const before = ids.size;
      if (/^FMA\d+$/.test(spec)) {
        for (const id of conceptElements.get(spec) ?? []) if (elementNames.has(id)) ids.add(id);
      } else {
        const za = spec.startsWith("za:");
        const re = globToRegExp(spec.replace(/^za:/, "").toLowerCase());
        const sided = /\b(right|left)\b/i.test(spec);
        for (const [id, name] of za ? zaNames : elementNames) if (re.test(sided ? name.toLowerCase() : baseName(name))) ids.add(id);
      }
      if (ids.size === before) errors.push(`${term.id}: 部品「${spec}」に当たるメッシュがありません`);
    }
    resolved.set(term.id, [...ids].sort());
  }
  return { resolved, errors };
}

// くぼみの暗さ（AO）を求めるとき、光線がさえぎられたと見る距離（m）。系統の形の大きさに合わせる
const AO_DISTANCE = { skeletal: 0.025, joints: 0.015, muscular: 0.02, cardiovascular: 0.025, lymphatic: 0.015, respiratory: 0.04, digestive: 0.04, urogenital: 0.03, endocrine: 0.02, nervous: 0.02, sensory: 0.012, integumentary: 0.02 };

/**
 * 男性の体・女性の体のどちらかだけに出す部品（content/sex.json）。女性は FM_… の部品すべて、
 * 男性は sex.json の male の単元・語の部品と male.parts の名前の部品。female の単元・語が FM_… 以外を指していたら誤り
 */
export function sexElements(terms, resolved, elementNames) {
  const sex = JSON.parse(fs.readFileSync(path.join(ROOT, "content/sex.json"), "utf8"));
  const listed = (group) => terms.filter((term) => group.units.includes(term.unit) || group.terms.includes(term.id));
  const known = new Set(terms.flatMap((term) => [term.id, term.unit]));
  for (const group of [sex.male, sex.female]) for (const id of [...group.units, ...group.terms]) if (!known.has(id)) throw new Error(`content/sex.json: ${id} という単元・語がありません`);
  const organIds = new Set(JSON.parse(fs.readFileSync(path.join(ROOT, "content/organs.json"), "utf8")).organs.map((organ) => organ.id));
  for (const group of [sex.male, sex.female]) for (const id of group.organs ?? []) if (!organIds.has(id)) throw new Error(`content/sex.json: ${id} という臓器の図がありません`);
  const female = new Set([...elementNames.keys()].filter((id) => id.startsWith("FM_")));
  const male = new Set();
  for (const term of listed(sex.male)) for (const id of resolved.get(term.id) ?? []) male.add(id);
  for (const [id, name] of elementNames) if ((sex.male.parts ?? []).includes(baseName(name)) && !id.startsWith("FM_")) male.add(id);
  for (const term of listed(sex.female)) {
    const other = (resolved.get(term.id) ?? []).filter((id) => !female.has(id));
    if (other.length) throw new Error(`content/sex.json: 女性の語 ${term.id} が女性の形でない部品 ${other.join(", ")} を指しています`);
  }
  for (const id of male) if (female.has(id)) throw new Error(`content/sex.json: ${id} が男性と女性の両方に入っています`);
  return { male, female };
}

/**
 * 形を減らし（ratio・error は surface.mjs の simplify）、くぼみの暗さ（_AO）と線維の向き（_FIBER）を付けて GLB に書く。
 * fiberOf(部品ID, 減らした形) は線維の向き（無ければ null）。occluders は AO で光線をさえぎる形に加える、ほかの GLB の形。
 * clear(部品ID) が true の部品（veil の語＝空所の形や薄い膜。アプリではふだん透かす）は、光線をさえぎる形に入れない
 * （鼻腔の空気の型が、中に包まれた鼻甲介を暗くしないように）。
 * extrasOf(部品ID) は部品に付ける印（アプリでは mesh.userData。軟骨は { cartilage: true }）。返り値の meshes は減らした形（部品ID → 形）。
 * occluders は [部品ID, 形] の組。sexOf(部品ID) は "male" / "female" / null（content/sex.json）。男性の体と女性の体は同時に出ないので、
 * 女性の形は男性の形にさえぎらせない（逆も）。どちらの体にも出る形は、今までどおり男性の形にもさえぎらせる
 */
async function writeGlb(stem, elements, { ratio, error, ao = null, fiberOf = () => null, occluders = [], extrasOf = () => null, clear = () => false, sexOf = () => null }) {
  // 裏返しの管（Z-Anatomy の神経・動脈など）は、表に返してから形を減らす
  // （横隔胸膜は、ドームの形の一枚膜で表裏が決まらないので、左右とも元のまま）
  const facing = elements.map(([id, mesh]) => [id, id.startsWith("ZP_diaphragmatic") ? mesh : outward(mesh)]);
  const turned = facing.filter(([, mesh]) => mesh.flipped);
  if (turned.length) console.log(`${stem}: 裏返しを直した部品 ${turned.length}`);
  const meshes = new Map(facing.map(([id, mesh]) => [id, simplify(mesh, { ratio, error: typeof error === "function" ? error(id) : error })]));
  let shading = null;
  if (ao) {
    const list = [...meshes];
    const blockers = [...list, ...occluders].filter(([id]) => !clear(id));
    shading = new Array(list.length);
    for (const sex of new Set(list.map(([id]) => sexOf(id) ?? "both"))) {
      const seen = (id) => sexOf(id) !== (sex === "female" ? "male" : "female");
      const targets = list.map(([id], i) => i).filter((i) => (sexOf(list[i][0]) ?? "both") === sex);
      const baked = bakeAo(targets.map((i) => list[i][1]), blockers.filter(([id]) => seen(id)).map(([, mesh]) => mesh), { distance: ao });
      targets.forEach((i, k) => { shading[i] = baked[k]; });
    }
  }
  const doc = new Document();
  const buffer = doc.createBuffer();
  const scene = doc.createScene();
  const material = doc.createMaterial("default");
  for (const [i, [id, mesh]] of [...meshes].entries()) {
    const accessor = (type, array) => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
    const primitive = doc.createPrimitive()
      .setAttribute("POSITION", accessor("VEC3", mesh.positions))
      .setAttribute("NORMAL", accessor("VEC3", mesh.normals))
      .setIndices(accessor("SCALAR", mesh.indices))
      .setMaterial(material);
    if (shading) {
      primitive.setAttribute("_AO", accessor("SCALAR", shading[i]));
      primitive.setAttribute("_FIBER", accessor("VEC3", fiberOf(id, mesh) ?? new Float32Array(mesh.positions.length)));
    }
    const node = doc.createNode(id).setMesh(doc.createMesh(id).addPrimitive(primitive));
    if (extrasOf(id)) node.setExtras(extrasOf(id));
    scene.addChild(node);
  }
  await doc.transform(
    dedup(),
    prune(),
    quantize({ quantizeGeneric: 8 }),
    reorder({ encoder: MeshoptEncoder }),
    meshopt({ encoder: MeshoptEncoder, level: "high" }),
  );
  const io = new NodeIO()
    .registerExtensions([EXTMeshoptCompression, KHRMeshQuantization])
    .registerDependencies({ "meshopt.encoder": MeshoptEncoder });
  const bytes = await io.writeBinary(doc);
  const hash = createHash("sha1").update(bytes).digest("hex").slice(0, 10);
  const name = `${stem}.${hash}.glb`;
  fs.writeFileSync(path.join(OUT, name), bytes);
  return { url: `models/${name}`, bytes: bytes.byteLength, meshes };
}

// 歯（切歯・犬歯・小臼歯・大臼歯）は teeth.<ハッシュ>.glb に分け、アプリは骨格か消化器を見せるときに一緒に読む（src/viewer.ts の TEETH）。
// 消化器の GLB に入れると、骨格だけの場面で頭蓋の歯が抜けて見える。暗さは上顎骨・下顎骨と歯どうしだけで求める
// （歯肉・口唇・舌も入れると、口を閉じた形なので前歯が真っ黒になる）
const TEETH = "teeth";
const TOOTH = /\btooth$/i;
const TEETH_AO = 0.006;

// 部品の置き場を決めておくもの（部品の名前 → 系統）。椎間円板は骨格に入れる（関節の「椎間円板」の語が全部を指すので、
// 部品の狭い語に寄せる決まりだと関節の GLB へ移り、骨格だけの場面で椎骨の間が空く）
const HOME = [[/^intervertebral disk of /, "skeletal"], [TOOTH, TEETH]];

/** 女性の体の皮膚（data-raw/female/skin.json、scripts/female/build.mjs）。無ければ null（男性の皮膚だけ） */
function readFemaleSkin() {
  const file = path.join(ROOT, "data-raw/female/skin.json");
  if (!fs.existsSync(file)) {
    console.warn("data-raw/female/skin.json がありません。node scripts/female/build.mjs で作ります（女性の体の皮膚）");
    return null;
  }
  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  const positions = new Float32Array(data.positions), indices = new Uint32Array(data.indices);
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i++) { lo[i % 3] = Math.min(lo[i % 3], positions[i]); hi[i % 3] = Math.max(hi[i % 3], positions[i]); }
  return { id: data.id, name: data.name, positions, indices, normals: vertexNormals(positions, indices), bounds: [lo, hi] };
}

// 形を減らすときに許すずれ（m。surface.mjs の simplify）。骨・脳は細かく、筋は形が大きくなめらかなので少し粗く
const DETAIL = { skeletal: 0.00012, nervous: 0.00012, muscular: 0.0004 };

// 表示の前に細分してなめらかにする部品（左右を外した名前 → 回数。surface.mjs の subdivide）。
// BodyParts3D 4.0 の唾液腺、Z-Anatomy の瞼板は粗く、角張って見える（3.0 の細かい形も無い）
const SMOOTH = {
  "submandibular gland": 2, "sublingual gland": 2, "superior tarsus": 2, "inferior tarsus": 2,
  "synovial sheaths of digits of hand": 1, "tendon sheath of flexor pollicis longus": 1, "inguinal ligament": 1,
};
// 細い管（神経・血管・リンパ）のうち、元の形が粗くて折れ線に見えるもの（surface.mjs の coarseness が ANGULAR を超える部品。大腿動静脈・伏在神経・
// 脊髄の伝導路など）も細分してなめらかにする。細分した部品は、減らすときのずれを TUBE_DETAIL まで小さくする（系統の決まりだと、また角ばる）
const TUBES = new Set(["nervous", "cardiovascular", "lymphatic"]);
const ANGULAR = 0.0003;
const TUBE_DETAIL = 0.00007;

// 筋系の中の滑液包の色（content/terms/muscular.json）。袋なので線維を描かない
const BURSA = "#9fc2da";
// 関節・靱帯の系統で、線維の向きを入れない語（関節包・関節円板・半月・関節唇・髄核・恥骨結合）
const NOT_LIGAMENT = /joint$|disc|menisc|labrum|nucleus|symphysis/;
// 軟骨の印を付ける部品（骨格の肋軟骨・椎間円板、関節・靱帯の系統の線維軟骨）
const CARTILAGE = /cartilage|intervertebral dis[ck]|menisc|articular disc|interpubic disc|labrum|nucleus pulposus|pubic symphysis/i;

/**
 * 筋線維・神経の走る向き（surface.mjs）を部品ごとに返す関数を作る。
 * 筋は起始・停止の点（付着面 attachments-za.json・content/attachments.json と、無ければ骨の部位のピン）から、神経は形の並びから求める。
 * 靱帯・筋膜は起始・停止の無い筋と同じく形の主軸の向き。
 */
function fibers(terms, resolved) {
  const read = (file) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {});
  const fromZa = read(path.join(OUT, "attachments-za.json"));
  const own = read(path.join(ROOT, "content/attachments.json"));
  const pins = read(path.join(ROOT, "content/pins.json"));
  const points = (term, kind) => {
    const list = [...(fromZa[term.id]?.[kind] ?? []), ...(own[term.id]?.[kind] ?? [])].map(([, x, y, z]) => [x, y, z]);
    if (!list.length && pins[term[`${kind}At`]]) list.push(...pins[term[`${kind}At`]].at);
    return list;
  };
  const muscles = new Map();
  const nerves = new Set();
  // 虹彩は瞳孔から放射状に走るすじ（語の tissue が "iris"）
  const radial = new Set(terms.filter((term) => term.tissue === "iris").flatMap((term) => resolved.get(term.id)));
  // 部品を含む語のうち、いちばん細かい語の起始・停止を使う
  for (const term of [...terms].sort((a, b) => resolved.get(a.id).length - resolved.get(b.id).length)) {
    if (term.of) continue;
    const muscle = (term.system === "muscular" && term.color !== BURSA) || term.color === "#c75b4f" || term.origin || /rectus|oblique|levator-palpebrae/.test(term.id)
      || (term.system === "joints" && !NOT_LIGAMENT.test(term.id));
    const nerve = term.system === "nervous" && ((/^nerv-(spinal|lower|cranial|upper-branches|lower-branches|cranial-branches|cord-inner)$/.test(term.unit) && !/ganglion|horn|canal/.test(term.id))
      || /nerve|chiasm|tract/.test(term.id));
    for (const id of resolved.get(term.id)) {
      if (muscle && !muscles.has(id)) muscles.set(id, { origin: points(term, "origin"), insertion: points(term, "insertion") });
      if (nerve) nerves.add(id);
    }
  }
  return (id, mesh) => {
    if (radial.has(id)) return radialFibers(mesh);
    if (nerves.has(id)) return nerveFibers(mesh);
    const attach = muscles.get(id);
    if (!attach) return null;
    if (!attach.origin.length && !attach.insertion.length) return muscleFibers(mesh, null);
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity], sum = [0, 0, 0];
    for (let i = 0; i < mesh.positions.length; i++) {
      lo[i % 3] = Math.min(lo[i % 3], mesh.positions[i]);
      hi[i % 3] = Math.max(hi[i % 3], mesh.positions[i]);
      sum[i % 3] += mesh.positions[i] / (mesh.positions.length / 3);
    }
    // 点は右側にある。左側の形には折り返し、正中をまたぐ形（口輪筋など）には両側の点を使う
    const side = (list) => {
      if (lo[0] < -0.02 && hi[0] > 0.02) return [...list, ...list.map(([x, y, z]) => [-x, y, z])];
      return sum[0] > 0.01 ? list.map(([x, y, z]) => [-x, y, z]) : list;
    };
    // 片方しか骨に付かない筋（横隔膜の停止＝腱中心など）は、もう片方を形の中心とする
    return muscleFibers(mesh, {
      origin: attach.origin.length ? side(attach.origin) : [sum],
      insertion: attach.insertion.length ? side(attach.insertion) : [sum],
    });
  };
}

// BodyParts3D で1つの形になっているものを平面で2つに分ける（仙骨は尾骨まで、下行結腸は S状結腸まで1つの形）。
// 平面の下側（normal・p < d）は別の部品 "<ID>-<slug>"（名前は name）になり、parts で name を指定して使う。
// 上側は元のIDのまま（"sacrum" は尾骨を除いた形になる）。切り口はふさぐ。
// sided: true は左右の部品を両方切る（平面は右側で書き、左側は x を折り返す。下側の名前に Right / Left を付ける）。
const CUTS = [
  // 仙尾連結: 横幅が最も細くなる高さ（その上が仙骨尖、下が第1尾椎の横突起）
  { part: "sacrum", slug: "coccyx", name: "Coccyx", normal: [0, 1, 0], d: 0.818 },
  // 左腸骨窩で下へ降りる管が内側へ曲がり始める高さ。曲がりから先を S状結腸とする
  { part: "descending colon", slug: "sigmoid", name: "Sigmoid colon", normal: [0, 1, 0], d: 0.886 },
  // BodyParts3D の総肝管は十二指腸まで続く（総胆管を含む）。胆嚢管が合流する高さから下を総胆管とする
  { part: "common hepatic duct", slug: "bile", name: "Bile duct", normal: [0, 1, 0], d: 1.081 },
  // 第IV区域の肝門（左右の肝管が合わさる所）より下＝方形葉。上は右葉の一部（肝鎌状間膜より右）
  { part: "hepatovenous segment iv", slug: "quadrate", name: "Quadrate lobe of liver", normal: [0, 1, 0], d: 1.103 },
  // BodyParts3D の大腿直筋は膝蓋骨を包んで脛骨粗面まで続く（膝蓋靱帯を含む）。膝蓋骨尖（y = 0.3615）のすぐ下から下を膝蓋靱帯とする
  { part: "rectus femoris", slug: "patlig", name: "Patellar ligament", normal: [0, 1, 0], d: 0.358, sided: true },
  // 食道は1つの形。胸骨の頚切痕（y = 1.323）より上を頚部、食道裂孔（横隔膜に接する所の上下のまん中より少し下、y = 1.140）より下を腹部、
  // 間を胸部とする。more は同じ向きの面でさらに下を切る（上から順に。間の部品は「上の面の下側で、次の面の上側」）
  { part: "esophagus", slug: "thoracic", name: "Thoracic part of esophagus", normal: [0, 1, 0], d: 1.323,
    more: [{ slug: "abdominal", name: "Abdominal part of esophagus", d: 1.14 }] },
];

// BodyParts3D で1つの形になっているものを、近い目印の形ごとに分ける（split-mesh.mjs の partitionMesh）。
// 心室の壁は左右の心室で1つの形なので、近い方の内腔で右心室の壁・左心室の壁に分ける（心室中隔は真ん中で分かれ、
// 外では前・後室間溝のあたりが境になる）。分けた部品は "<ID>-<slug>"（名前は name）で、元の部品は使わない。
// 近さだけで分けると境目が溝より約4mm 左心室の側に出るので、bias（m）で右心室の側へ寄せて前室間枝・後室間枝の上に合わせる
const PARTITIONS = [
  {
    part: "wall of ventricle",
    bias: 0.004,
    pieces: [
      { slug: "right", name: "Wall of right ventricle", near: "cavity of right ventricle" },
      { slug: "left", name: "Wall of left ventricle", near: "cavity of left ventricle" },
    ],
  },
];

// BodyParts3D には is-a と part-of の両方の木に同じ形が別IDで入っていることがある（脳の各部など）。
// NasalSeg の CT から作った鼻腔などの形（部品ID が NS_…）もここで部品に足す（scripts/nasal/index.mjs）。
// 名前と外接箱が同じ部品は1つにまとめ、同じ形を二重に描かない。
// 返り値の readMesh(部品ID) は形を読む（CUTS で分けた部品は分けた形）。readWhole(部品ID) は分ける前の形で、
// Z-Anatomy の骨・器官との合わせ込み（scripts/za/）に使う（Z-Anatomy の下行結腸は BodyParts3D で切った上側より長く、切ると合わない）。
/** 面 cut の half の側（lower があれば、さらにその面の上側だけ）を切り出す */
function cutBetween(mesh, cut, half, lower) {
  const part = splitMesh(mesh, cut.normal, cut.d)[half];
  return lower ? splitMesh(part, lower.normal, lower.d).above : part;
}

const LIVER_DUPLICATES = ["FJ2409", "FJ1858"];
/**
 * 元データの名前の誤り（docs/模型の点検.md「2026-12-30 筋・神経・血管の表示先の点検」）。
 * - 左右の部品の右側（FJ…、左は FJ…M）17個は名前が空で、そのままでは使われず、外肋間筋・棘筋などが左だけになっていた。左の名前を写す。
 *   外肛門括約筋・肛門挙筋腱弓は、同じ形の名前の付いた部品（FJ2548・FJ2553）が別にあるので写さない
 * - 左右の名前が逆の組は入れかえる（右の部品だけでカメラを寄せる先を決めるので、逆だと両手の真ん中＝全身が映っていた）
 * - 「Right fibular vein」FJ2190 は左の太ももの貫通静脈（右の FJ2192 を折り返した形）
 */
const NAMELESS_DUPLICATES = ["FJ1450", "FJ1465"];
const SIDE_SWAPS = [["FJ1469", "FJ1469M"], ["FJ2742", "FJ2754"], ["FJ3493", "FJ3589"]];
const RENAMES = { FJ2190: "Set of perforating veins" };
/** 元データに片側しか無く、反対側もほぼ同じ形の部品。正中面で折り返して反対側を足す（部品ID → 足す部品の名前） */
const MIRRORS = {
  FJ1557: "Inferior oblique part of right longus colli",
  FJ1600: "Superior oblique part of right longus colli",
  FJ1601: "Vertical intermediate part of right longus colli",
  FJ1843: "Tentorium cerebelli",
  FJ1993: "Left internal thoracic vein",
  FJ2205: "Set of plantar digital arteries proper",
};
const MIRRORED = /^(FJ\d+)-mirror$/;
/** 正中面（x = 0）で折り返した形。面の向きもそろえる */
function mirrorMesh(mesh, name) {
  const positions = Float32Array.from(mesh.positions), normals = Float32Array.from(mesh.normals), indices = mesh.indices.slice();
  for (let i = 0; i < positions.length; i += 3) { positions[i] = -positions[i]; normals[i] = -normals[i]; }
  for (let i = 0; i < indices.length; i += 3) [indices[i + 1], indices[i + 2]] = [indices[i + 2], indices[i + 1]];
  const [lo, hi] = mesh.bounds;
  return { ...mesh, name, positions, normals, indices, bounds: [[-hi[0], lo[1], lo[2]], [-lo[0], hi[1], hi[2]]] };
}
export function readElements() {
  const objDir = path.join(RAW, "obj");
  if (!fs.existsSync(objDir)) throw new Error("data-raw/bp3d/obj がありません。先に npm run fetch:sources を実行してください");
  const elementNames = new Map();
  const seenShapes = new Set();
  for (const file of fs.readdirSync(objDir).sort()) {
    const head = fs.readFileSync(path.join(objDir, file), "utf8").slice(0, 2000);
    const name = head.match(/# English name : (.*)/)?.[1].trim() ?? "";
    const shape = `${name.toLowerCase()}|${head.match(/# Bounds\(mm\): (.*)/)?.[1].trim()}`;
    if (seenShapes.has(shape)) continue;
    seenShapes.add(shape);
    elementNames.set(path.basename(file, ".obj"), name);
  }
  // 肝区域（hepatovenous segment）の形には重複がある: 「VII」FJ2409 は「VI」FJ2822 とほぼ同じ所（右葉の後ろ下）の形、
  // 「IX」FJ1858 は「VIII」の名の1つ FJ2823（右葉の後ろ上）とほぼ同じ形で、重ねると面がちらつき、S7 が S6 の場所に出ていた。
  // 重複の2つを外し、後ろ上の FJ2823 を S7 にする（S8 は前上の FJ2824 だけ。docs/模型の点検.md）
  for (const [id, name] of elementNames) if (!name && elementNames.get(`${id}M`) && !NAMELESS_DUPLICATES.includes(id)) elementNames.set(id, elementNames.get(`${id}M`));
  for (const [a, b] of SIDE_SWAPS) {
    const [nameA, nameB] = [elementNames.get(a), elementNames.get(b)];
    elementNames.set(a, nameB);
    elementNames.set(b, nameA);
  }
  for (const [id, name] of Object.entries(RENAMES)) elementNames.set(id, name);
  for (const [id, name] of Object.entries(MIRRORS)) elementNames.set(`${id}-mirror`, name);
  for (const id of LIVER_DUPLICATES) elementNames.delete(id);
  if (elementNames.has("FJ2823")) elementNames.set("FJ2823", "Hepatovenous segment VII");
  // 第12胸椎と第1腰椎の間の椎間円板だけ、元データの名前に椎骨の番号が無い（高さ y = 1.062〜1.079 で、上は第11胸椎の、下は第1腰椎の円板）。
  // 名前が付かないと脊柱にも椎間円板にも入らず、そこだけすき間が空いていた（docs/模型の点検.md の骨格の点検）
  if (elementNames.get("FJ3211") === "Intervertebral disk") elementNames.set("FJ3211", "Intervertebral disk of twelfth thoracic vertebra");
  const conceptElements = new Map();
  for (const table of ["isa_element_parts.txt", "partof_element_parts.txt"]) {
    for (const [concept, , element] of readTable(table)) {
      if (!conceptElements.has(concept)) conceptElements.set(concept, new Set());
      conceptElements.get(concept).add(element);
    }
  }
  const cutOf = new Map(); // 部品ID → [切り方, "above" | "below", 元の部品ID, 下を切る面（more の間の部品だけ。その上側を残す）]
  for (const cut of CUTS) {
    const sources = [...elementNames].filter(([, name]) => baseName(name) === cut.part);
    if (sources.length !== (cut.sided ? 2 : 1)) throw new Error(`切る部品「${cut.part}」が ${sources.length} 個あります`);
    for (const [id, name] of sources) {
      const side = cut.sided ? (/\bleft\b/i.test(name) ? "Left" : "Right") : "";
      const plane = side === "Left" ? { ...cut, normal: [-cut.normal[0], cut.normal[1], cut.normal[2]] } : cut;
      // 上から順の面と部品（more があれば下へ続ける）
      const steps = [{ plane, slug: cut.slug, name: cut.name }, ...(cut.more ?? []).map((next) => ({ plane: { ...plane, d: next.d }, slug: next.slug, name: next.name }))];
      cutOf.set(id, [steps[0].plane, "above"]);
      for (const [k, step] of steps.entries()) {
        cutOf.set(`${id}-${step.slug}`, [step.plane, "below", id, steps[k + 1]?.plane]);
        elementNames.set(`${id}-${step.slug}`, side ? `${side} ${step.name.toLowerCase()}` : step.name);
      }
    }
  }
  const pieceOf = new Map(); // 部品ID → [分け方, 何番目, 元の部品ID]
  for (const partition of PARTITIONS) {
    const find = (name) => {
      const found = [...elementNames].filter(([, other]) => other.toLowerCase() === name);
      if (found.length !== 1) throw new Error(`分ける部品「${name}」が ${found.length} 個あります`);
      return found[0][0];
    };
    const source = find(partition.part);
    const guides = partition.pieces.map((piece) => find(piece.near));
    for (const [i, piece] of partition.pieces.entries()) {
      pieceOf.set(`${source}-${piece.slug}`, [guides, i, source, partition.bias ?? 0]);
      elementNames.set(`${source}-${piece.slug}`, piece.name);
    }
    elementNames.delete(source);
  }
  // NasalSeg の CT から作った鼻腔・鼻道・鼻甲介・上顎洞（scripts/nasal/）。BodyParts3D の部品と同じように名前で指定する
  for (const [id, name] of nasalNames()) elementNames.set(id, name);
  // 心臓の中のつくり（scripts/heart/）。作り直した壁・弁の尖で、BodyParts3D の壁・尖を置きかえる
  const hearts = heartNames();
  if (hearts.size) {
    for (const [id, name] of [...elementNames]) if (id.startsWith("FJ") && HEART_REPLACES.includes(name.toLowerCase())) elementNames.delete(id);
    for (const [id, name] of hearts) elementNames.set(id, name);
  }
  // 眼球の中・喉頭の中・鼻中隔と硬口蓋（scripts/made/。緻密なモデル その3）。同じ名前の BodyParts3D の部品（上の歯肉・視神経）は置きかえる。
  // 元の形を書き出すとき（scripts/eye/export.mjs・scripts/palate/export.mjs）は NO_MADE=1 で置きかえない
  const made = process.env.NO_MADE ? new Map() : madeNames();
  const madeLower = new Set([...made.values()].map((name) => name.toLowerCase()));
  for (const [id, name] of [...elementNames]) if (id.startsWith("FJ") && madeLower.has(name.toLowerCase())) elementNames.delete(id);
  for (const [id, name] of made) elementNames.set(id, name);
  const madeMesh = loadMade();
  const heart = loadHeart();
  const cache = new Map();
  const nasal = loadNasal({ elementNames, readWhole: (id) => readWhole(id) });
  const readMesh = (id) => {
    if (id.startsWith("NS_")) return nasal(id);
    if (id.startsWith("HT_")) return heart(id);
    if (made.has(id)) return madeMesh(id);
    const mirrored = id.match(MIRRORED)?.[1];
    if (mirrored) return mirrorMesh(readMesh(mirrored), elementNames.get(id));
    if (!cache.has(id)) {
      const [cut, half, source, lower] = cutOf.get(id) ?? [];
      const [guides, i, whole, bias] = pieceOf.get(id) ?? [];
      if (guides) cache.set(id, { name: elementNames.get(id), ...partitionMesh(parseObj(path.join(objDir, `${whole}.obj`)), guides.map(readMesh), bias)[i] });
      else if (!cut) cache.set(id, parseObj(path.join(objDir, `${id}.obj`)));
      else cache.set(id, { name: elementNames.get(id), ...cutBetween(parseObj(path.join(objDir, `${source ?? id}.obj`)), cut, half, lower) });
    }
    return cache.get(id);
  };
  const readWhole = (id) => (cutOf.get(id)?.[1] === "above" ? parseObj(path.join(objDir, `${id}.obj`)) : readMesh(id));
  // splitOf(部品ID) → [切り方, "above" | "below", 元の部品ID]（切って作った部品でなければ undefined）
  return { objDir, elementNames, conceptElements, readMesh, readWhole, splitOf: (id) => cutOf.get(id) };
}

async function main() {
  await MeshoptEncoder.ready;
  await MeshoptSimplifier.ready;
  const { objDir, elementNames, conceptElements, readMesh: bpMesh, readWhole, splitOf } = readElements();

  const { systems, terms } = loadTerms();
  const za = terms.some((term) => term.parts.some((spec) => spec.startsWith("za:"))) ? await loadZa(elementNames, readWhole) : null;
  // 表示には、BodyParts3D 3.0 の細かい形を 4.0 に重ねたもの（scripts/hires.mjs）を使えるときは使う。
  // 位置・大きさ・近さ（index.json）とピンは今までどおり 4.0 の形で決める
  const hires = loadHires({ parseObj, objDir, readWhole });
  const fine = (id) => {
    const [cut, half, source, lower] = splitOf(id) ?? [];
    if (!cut) return hires(id);
    const whole = hires(source ?? id);
    return whole && { name: elementNames.get(id), ...cutBetween(whole, cut, half, lower) };
  };
  // めり込みを押し出すずらし（scripts/fit/。docs/模型の点検.md）は、位置・ピン・近さを決める形にも表示の形にも当てる
  const rawMesh = (id) => (za?.names.has(id) ? za.mesh(id) : bpMesh(id));
  // 折り返した部品は、ずらしたあとの元の部品を折り返す
  const mirrors = new Map();
  const placedMesh = (id, raw, kind) => {
    const source = id.match(MIRRORED)?.[1];
    if (!source) return fitted(id, raw(id));
    const key = `${kind}:${id}`;
    if (!mirrors.has(key)) mirrors.set(key, mirrorMesh(fitted(source, raw(source)), elementNames.get(id)));
    if (smoothed.has(source)) smoothed.add(id);
    return mirrors.get(key);
  };
  const mesh = (id) => placedMesh(id, rawMesh, "mesh");
  // 3.0 の細かい形の無い筋（4.0 の粗い形のまま）は、三角形の角のでこぼこをならす。唾液腺などの粗い形は細分する（SMOOTH）
  const shown = (id) => placedMesh(id, rawShown, "shown");
  const smoothed = new Set();
  const rawShown = (id) => {
    const levels = SMOOTH[baseName(elementNames.get(id) ?? "")];
    if (levels) return subdivide(rawMesh(id), levels);
    if (TUBES.has(elementSystem.get(id))) {
      const m = za?.names.has(id) ? za.mesh(id) : fine(id) ?? bpMesh(id);
      const rough = coarseness(m);
      if (rough <= ANGULAR) return m;
      smoothed.add(id);
      return subdivide(m, rough > 2 * ANGULAR ? 2 : 1);
    }
    if (za?.names.has(id)) return za.mesh(id);
    return fine(id) ?? (elementSystem.get(id) === "muscular" ? relax(bpMesh(id)) : bpMesh(id));
  };
  const { resolved, errors } = resolveParts(terms, elementNames, conceptElements, za?.names);
  if (errors.length) throw new Error(errors.join("\n"));
  if (za) for (const [id, name] of za.names) elementNames.set(id, name);

  // 古い GLB を消す（筋の付着面 attachments-za.json は scripts/za/attachments.mjs が作るので残す）。
  // 消すのはここで作る系統の GLB と body だけ。呼吸の模型（breathing-3d、scripts/breathing/glb3d.mjs）・心電図の心臓（ecg-heart、scripts/ecg/）は別の道具が作るので残す
  // MODELS=skeletal,joints のように系統を書くと、その系統（と teeth・body）の GLB だけを作り直し、ほかは今の index.json のファイルを残す
  fs.mkdirSync(OUT, { recursive: true });
  const only = (process.env.MODELS ?? "").split(",").filter(Boolean);
  const making = (id) => !only.length || only.includes(id);
  const before = only.length ? JSON.parse(fs.readFileSync(path.join(OUT, "index.json"), "utf8")) : null;
  const ours = new RegExp(`^(${[...systems.map((s) => s.id), TEETH, "body"].filter(making).join("|")})(-za)?\\.[0-9a-f]+\\.glb$`);
  for (const file of fs.readdirSync(OUT)) if (ours.test(file)) fs.rmSync(path.join(OUT, file));

  // 部品は最初に使った語の系統の GLB に入れる（同じ部品を2つのファイルに重複させない）。
  // ただし、ほかの系統の器官をまとめて指す語（消化器の「腹膜後器官」＝腎臓・副腎・尿管など）が先にあっても、
  // その一部だけを指すほかの系統の語（腎臓・副腎・尿管）があれば、その語の系統に入れる。系統の場面はその系統の GLB しか
  // 読み込まないので、腎臓が消化器の GLB に入ると、泌尿器のレッスンや問題の3Dに腎臓が出なくなる（tests/scene-elements.test.ts）
  // 骨・器官の部位（of のある語）は親の形の上のピンなので、部品の置き場を決めない（ほかの系統の部位の語が先に使っても、
  // 親の器官の系統の GLB に入れる。呼吸器の「切歯管」が上顎骨を、消化器の「肛門」が外肛門括約筋を呼吸器・消化器へ動かしていた）
  const elementSystem = new Map();
  const elementOwner = new Map();
  for (const term of [...terms.filter((t) => !t.of), ...terms.filter((t) => t.of)]) {
    const own = resolved.get(term.id);
    for (const id of own) {
      const before = elementOwner.get(id);
      const wider = before && before.system !== term.system ? resolved.get(before.id) : null;
      if (before && (term.of || !(wider && own.length < wider.length && own.every((other) => wider.includes(other))))) continue;
      elementOwner.set(id, term);
      elementSystem.set(id, term.system);
    }
  }
  for (const id of elementSystem.keys()) {
    const home = HOME.find(([name]) => name.test(baseName(elementNames.get(id) ?? "")));
    if (home) elementSystem.set(id, home[1]);
  }
  // 局所解剖は系統の GLB を持たない（語は境界と中の語・ほかの系統の部品で示す）。局所解剖の語だけが使う道すじの管
  // （横隔神経・心膜横隔動脈・動脈管索。scripts/paths/）は、作り手が決めた系統（神経系・循環器系）の GLB に入れる
  // 鼡径三角・深鼡径輪・大腿輪・裂孔靱帯（scripts/more-shapes/）は筋系の GLB に入れる
  const pathHome = new Map([...pathSystems(), ...moreShapesSystems()]);
  for (const [id, system] of elementSystem) if (system === "regional" && pathHome.has(id)) elementSystem.set(id, pathHome.get(id));

  const fiberOf = fibers(terms, resolved);
  const veiled = new Set(terms.filter((term) => term.veil).flatMap((term) => resolved.get(term.id)));
  const sexes = sexElements(terms, resolved, elementNames);
  const sexOf = (id) => (sexes.female.has(id) ? "female" : sexes.male.has(id) ? "male" : null);
  const index = { version: 1, source: za ? "BodyParts3D 4.0, Z-Anatomy, HRA" : "BodyParts3D 4.0, HRA", systems: {}, terms: {}, neighbors: {}, bounds: null };
  const idsOf = (home) => [...elementSystem].filter(([, s]) => s === home).map(([id]) => id).sort();
  const teethIds = idsOf(TEETH);
  let teeth = new Map();
  if (making(TEETH) || making("digestive")) {
    const jaws = [...elementNames].filter(([, name]) => /^(maxilla|mandible)$/.test(baseName(name))).map(([id]) => [id, shown(id)]);
    const glb = await writeGlb(TEETH, teethIds.map((id) => [id, shown(id)]), { error: 0.0001, ao: TEETH_AO, occluders: jaws, sexOf });
    teeth = glb.meshes;
    index.systems[TEETH] = { url: glb.url, bytes: glb.bytes, elements: teethIds.length };
    console.log(`${glb.url}: ${teethIds.length} 部品, ${(glb.bytes / 1024 / 1024).toFixed(2)} MB`);
  } else index.systems[TEETH] = before.systems[TEETH];
  for (const system of systems) {
    const ids = idsOf(system.id);
    if (!making(system.id)) {
      const kept = before.systems[system.id];
      if (!kept) continue;
      const count = kept.elements + (kept.za?.elements ?? 0);
      if (count !== ids.length) throw new Error(`${system.id}: 部品が ${count} → ${ids.length} に変わっています。MODELS に ${system.id} も書いてください`);
      index.systems[system.id] = kept;
      continue;
    }
    const bp = ids.filter((id) => !za?.names.has(id));
    const fromZa = ids.filter((id) => za?.names.has(id));
    if (!ids.length) continue;
    // 骨格の中の軟骨（肋軟骨・椎間円板）と関節の線維軟骨（半月・関節円板など）は、アプリで骨と違う青みのある白にする
    const extrasOf = (id) => (["skeletal", "joints"].includes(system.id) && CARTILAGE.test(elementNames.get(id)) ? { cartilage: true } : null);
    // 腎臓の中のつくり（ZK_…、scripts/kidney/）・肺区域（ZL_…、scripts/lung/）・耳の中のつくり（ZE_…、scripts/ear/）は形どうしの面がぴったり接するので、光をさえぎる形に入れない
    // （入れると、中の面がとなりの形にふさがれて真っ暗になる。外から見えるのは腎皮質・肺の表面だけなので、ほかの形の暗さはほとんど変わらない）
    // 耳の中のつくり（ZE_…）と眼球・喉頭の中（EY_…・LX_…、scripts/made/）は小さいので細かく残す
    // 乳房の脂肪（FM_breast_fat_…）は中の乳腺葉・乳管を包むので、光をさえぎる形に入れない（透かしたとき中が真っ暗にならないように）
    const shape = { error: (id) => (id.startsWith("ZE_") ? EAR_DETAIL : madeDetail(id) ?? (smoothed.has(id) ? TUBE_DETAIL : DETAIL[system.id] ?? 0.0001)), ao: AO_DISTANCE[system.id], fiberOf, extrasOf, sexOf, clear: (id) => veiled.has(id) || id.startsWith("ZK_") || id.startsWith("ZL_") || id.startsWith("ZE_") || id.startsWith("FM_breast_fat") };
    let meshes = new Map();
    if (bp.length) {
      const glb = await writeGlb(system.id, bp.map((id) => [id, shown(id)]), system.id === "digestive" ? { ...shape, occluders: [...teeth] } : shape);
      meshes = glb.meshes;
      index.systems[system.id] = { url: glb.url, bytes: glb.bytes, elements: bp.length };
      console.log(`${glb.url}: ${bp.length} 部品, ${(glb.bytes / 1024 / 1024).toFixed(2)} MB`);
    }
    if (fromZa.length && !bp.length) {
      // Z-Anatomy の形だけの系統（リンパ系）は、その GLB を系統の GLB にする（名前は -za のまま）
      const only = await writeGlb(`${system.id}-za`, fromZa.map((id) => [id, shown(id)]), shape);
      index.systems[system.id] = { url: only.url, bytes: only.bytes, elements: fromZa.length };
      console.log(`${only.url}: ${fromZa.length} 部品（Z-Anatomy）, ${(only.bytes / 1024 / 1024).toFixed(2)} MB`);
    } else if (fromZa.length) {
      // Z-Anatomy の形の AO は、同じ系統の BodyParts3D の形にもさえぎらせる（BodyParts3D の GLB には Z-Anatomy 由来のものを入れない）
      const extra = await writeGlb(`${system.id}-za`, fromZa.map((id) => [id, shown(id)]), { ...shape, occluders: [...meshes].filter(([id]) => !shape.clear(id)) });
      index.systems[system.id].za = { url: extra.url, bytes: extra.bytes, elements: fromZa.length };
      console.log(`${extra.url}: ${fromZa.length} 部品（Z-Anatomy）, ${(extra.bytes / 1024 / 1024).toFixed(2)} MB`);
    }
  }
  const teethEntry = index.systems[TEETH];
  delete index.systems[TEETH];
  index.systems[TEETH] = teethEntry; // 系統のあとに並べる
  const body = mesh(BODY_ELEMENT);
  // 女性の体の皮膚（FM_skin、scripts/female/build.mjs）も同じ GLB に入れる。アプリは男性の体では FJ2810、女性の体では FM_skin を出す（index.sex）
  const femaleSkin = readFemaleSkin();
  const skins = [[BODY_ELEMENT, body], ...(femaleSkin ? [[femaleSkin.id, femaleSkin]] : [])];
  if (making("body")) {
    const bodyGlb = await writeGlb("body", skins, { ratio: 0.15, error: 0.01 });
    index.systems.body = { url: bodyGlb.url, bytes: bodyGlb.bytes, elements: skins.length };
    console.log(`${bodyGlb.url}: ${(bodyGlb.bytes / 1024 / 1024).toFixed(2)} MB`);
  } else index.systems.body = before.systems.body;
  index.bounds = body.bounds;

  const sphere = (ids) => {
    let lo = null, hi = null;
    for (const id of ids) {
      const [a, b] = mesh(id).bounds;
      lo = lo ? lo.map((v, k) => Math.min(v, a[k])) : [...a];
      hi = hi ? hi.map((v, k) => Math.max(v, b[k])) : [...b];
    }
    return {
      center: lo.map((v, k) => +((v + hi[k]) / 2).toFixed(4)),
      radius: +(Math.hypot(...hi.map((v, k) => v - lo[k])) / 2).toFixed(4),
    };
  };
  for (const term of terms) {
    const ids = resolved.get(term.id);
    // 左右がある語は、カメラを寄せる先・ラベルの位置・近さの計算に右側（本人の右）の部品を使う。
    // 左右まとめた中心だと体の正中に来てしまい、どちらの腕でもない所を指す。
    const right = ids.filter((id) => /\bright\b/i.test(elementNames.get(id)));
    const focus = sphere(right.length && right.length < ids.length ? right : ids);
    // 部品がほかの系統の GLB に入っている語（神経系の大脳動脈輪＝循環器の動脈、局所解剖の心膜＝循環器の心膜など）は、
    // その系統を homes に書く。図鑑はその系統も読み込む（docs/模型とピンの欠け.md）
    const homes = [...new Set(ids.map((id) => elementSystem.get(id)).filter((system) => system && system !== term.system && system !== TEETH))].sort();
    index.terms[term.id] = { system: term.system, elements: ids, ...focus, ...(homes.length ? { homes } : {}) };
  }
  // 4択の選択肢に使う「3Dで近くにある同じ系統の語」。近い順に8つ。
  // 骨の部位は骨と同じ部品なので含めない（部位どうしの近さはアプリがピンの位置から求める）。
  // 部品の重なる語（肋骨と第6肋骨のように、答えを含む語・含まれる語）は選択肢に出さないので、ここでも除く
  // （除かないと、まとめた語の近くが1本ずつの語で埋まる）。
  const whole = terms.filter((term) => !term.of);
  for (const term of whole) {
    const c = index.terms[term.id].center;
    const own = new Set(index.terms[term.id].elements);
    index.neighbors[term.id] = whole
      .filter((other) => other.id !== term.id && other.system === term.system && !index.terms[other.id].elements.some((id) => own.has(id)))
      .map((other) => [other.id, Math.hypot(...index.terms[other.id].center.map((v, k) => v - c[k]))])
      .sort((a, b) => a[1] - b[1])
      .slice(0, 8)
      .map(([id]) => id);
  }
  // 付着面・付着のピンが、まとめた骨の語（肋骨など）のどの1本の上にあるか（図鑑の「この骨から起こる筋」）
  index.attachedBones = attachedBones(index, terms, mesh);
  // 男性の体・女性の体だけに出す部品（content/sex.json。アプリはもう片方の体のときに隠す）
  const placed = (ids) => [...ids].filter((id) => elementSystem.has(id)).sort();
  index.sex = { male: [...placed(sexes.male), ...(femaleSkin ? [BODY_ELEMENT] : [])].sort(), female: [...placed(sexes.female), ...(femaleSkin ? [femaleSkin.id] : [])].sort() };
  fs.writeFileSync(path.join(OUT, "index.json"), `${JSON.stringify(index)}\n`);
  const total = Object.values(index.systems).reduce((sum, s) => sum + s.bytes + (s.za?.bytes ?? 0), 0);
  console.log(`語 ${terms.length} / 合計 ${(total / 1024 / 1024).toFixed(2)} MB`);
}

// --attached-bones: GLB は作らず、index.json の attachedBones だけを書き直す（付着面を作り直したとき）
async function writeAttachedBones() {
  const file = path.join(OUT, "index.json");
  const index = JSON.parse(fs.readFileSync(file, "utf8"));
  const { terms } = loadTerms();
  const { elementNames, readMesh, readWhole } = readElements();
  // 骨の語に Z-Anatomy の形（第8〜第10肋軟骨）があるので、そのときは Z-Anatomy も読む
  const za = terms.some((term) => term.system === "skeletal" && term.parts.some((spec) => spec.startsWith("za:"))) ? await loadZa(elementNames, readWhole) : null;
  index.attachedBones = attachedBones(index, terms, (id) => (za?.names.has(id) ? za.mesh(id) : readMesh(id)));
  fs.writeFileSync(file, `${JSON.stringify(index)}\n`);
  console.log(`attachedBones: ${Object.keys(index.attachedBones).length} 件`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) await (process.argv.includes("--attached-bones") ? writeAttachedBones() : main());
