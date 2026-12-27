// からだの旅の「実際の形」（docs/普段使い.md「からだの旅の実際の形」）の元になる、アプリの3Dの部品の点を書き出す（scripts/journey/build.py が読む）。
// public/models の GLB を読み、語の部品の頂点を体の座標（m・Y上・前が +z・本人の左が +x）で書く。scripts/motions/export.mjs と同じ形。
// 出力: data-raw/journey/app.json { elements: { 部品ID: [x, y, z, ...] }, terms: { 語ID: [部品ID] } }
// 使い方: node scripts/journey/export.mjs
import fs from "node:fs";
import path from "node:path";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { MeshoptDecoder } from "meshoptimizer";

const ROOT = path.resolve(import.meta.dirname, "../..");
const index = JSON.parse(fs.readFileSync(path.join(ROOT, "public/models/index.json"), "utf8"));

/** 書き出す語（呼吸・心臓・血液の流れで動かす部品と、流れの道すじを作る血管） */
const TERMS = [
  // 血液: 動きの図鑑と同じ心臓と全身の血管に、脳の動脈と静脈洞・手と足の動脈・腸の血管を足す
  // （動きの図鑑の語は scripts/motions/export.mjs の TERMS をそのまま読む）
  ...[...fs.readFileSync(path.join(ROOT, "scripts/motions/export.mjs"), "utf8").split("const TERMS = [")[1].split("];")[0].matchAll(/"([a-z0-9-]+)"/g)].map((m) => m[1]),
  "middle-cerebral-artery", "superior-sagittal-sinus", "transverse-sinus", "sigmoid-sinus", "superficial-palmar-arch", "proper-palmar-digital-arteries",
  "celiac-trunk", "inferior-mesenteric-artery", "lung", "liver", "kidney", "brain-hemisphere-placeholder",
  // 食べ物
  "oral-cavity", "pharynx", "esophagus", "stomach", "duodenum", "jejunum", "ileum", "cecum", "appendix", "ascending-colon", "transverse-colon",
  "descending-colon", "sigmoid-colon", "rectum", "external-anal-sphincter", "bile-duct", "cystic-duct", "gallbladder", "pancreatic-duct", "pancreas",
  "trachea", "larynx", "nasal-cavity", "tongue", "hard-palate", "soft-palate", "pylorus", "ileal-orifice",
  // 痛みの信号
  "median-nerve", "brachial-plexus", "roots-of-brachial-plexus", "middle-trunk-of-brachial-plexus", "spinal-ganglion", "posterior-root", "anterior-root",
  "spinal-cord", "gracile-fasciculus", "cuneate-fasciculus", "lateral-spinothalamic-tract", "posterior-horn", "anterior-horn",
  "medulla-oblongata", "pons", "midbrain", "thalamus", "internal-capsule", "postcentral-gyrus", "precentral-gyrus", "cerebellum", "cerebrum",
  "cervical-vertebrae", "distal-phalanges-of-hand",
  // 光の信号
  "cornea", "pupil", "lens", "vitreous-body", "retina", "optic-disc", "optic-nerve", "optic-chiasm", "optic-tract", "lateral-geniculate-body", "superior-colliculus", "occipital-lobe",
  // 膝蓋腱反射
  "patellar-ligament", "patella", "rectus-femoris", "femoral-nerve", "lumbar-plexus", "cauda-equina", "lumbar-vertebrae", "fourth-lumbar-vertebra", "fifth-lumbar-vertebra", "twelfth-thoracic-vertebra",
].filter((id) => id !== "brain-hemisphere-placeholder");

await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.decoder": MeshoptDecoder });
const wanted = new Set(TERMS.flatMap((id) => {
  const term = index.terms[id];
  if (!term) throw new Error(`index.json に語 ${id} がありません`);
  return term.elements;
}));
const elements = {};
for (const system of Object.values(index.systems)) {
  for (const file of [system.url, system.za?.url].filter(Boolean)) {
    const doc = await io.read(path.join(ROOT, "public", file));
    for (const node of doc.getRoot().listNodes()) {
      const mesh = node.getMesh();
      if (!mesh || !wanted.has(node.getName())) continue;
      const matrix = node.getWorldMatrix();
      const out = [];
      for (const primitive of mesh.listPrimitives()) {
        const position = primitive.getAttribute("POSITION");
        const v = [0, 0, 0];
        for (let i = 0; i < position.getCount(); i++) {
          position.getElement(i, v);
          const [x, y, z] = v;
          out.push(
            +(matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12]).toFixed(5),
            +(matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13]).toFixed(5),
            +(matrix[2] * x + matrix[6] * y + matrix[10] * z + matrix[14]).toFixed(5),
          );
        }
      }
      elements[node.getName()] = out;
    }
  }
}
const missing = [...wanted].filter((id) => !elements[id]);
if (missing.length) console.warn("GLB に無い部品:", missing.join(" "));
const terms = Object.fromEntries(TERMS.map((id) => [id, index.terms[id].elements]));
fs.mkdirSync(path.join(ROOT, "data-raw/journey"), { recursive: true });
fs.writeFileSync(path.join(ROOT, "data-raw/journey/app.json"), JSON.stringify({ elements, terms }));
console.log("部品", Object.keys(elements).length, "頂点", Object.values(elements).reduce((sum, list) => sum + list.length / 3, 0));
