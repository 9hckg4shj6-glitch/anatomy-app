// 部品 ID → 名前（BodyParts3D は表から、作った部品は ID から）と、部品を持つ語
import fs from "node:fs";
import path from "node:path";
import { loadTerms, readElements } from "../build-models.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");

export function partNames(ids) {
  const { elementNames } = readElements();
  const names = new Map();
  for (const id of ids) {
    if (elementNames.has(id)) { names.set(id, elementNames.get(id)); continue; }
    // ZA_<名前><l|r> などは ID から
    const m = id.match(/^[A-Z]{2}_(.*)$/);
    let n = (m ? m[1] : id).replace(/_/g, " ");
    const side = n.match(/^(.*\S)(l|r)$/);
    if (side && /[a-z]{3}(l|r)$/.test(n) && !/(muscl|ventral|dorsal|vessel|lateral|medial|internal|external|central|apical|basal|spinal)$/.test(n)) n = n;
    names.set(id, n);
  }
  return names;
}

/** 部品 ID → それを持つ語（いちばん部品の少ない語＝いちばん細かい語） */
export function partTerms() {
  const index = JSON.parse(fs.readFileSync(path.join(ROOT, "public/models/index.json"), "utf8"));
  const { terms } = loadTerms();
  const byId = new Map(terms.map((t) => [t.id, t]));
  const owner = new Map();
  for (const [tid, entry] of Object.entries(index.terms)) {
    const t = byId.get(tid);
    if (!t || t.of) continue;
    for (const id of entry.elements) {
      const before = owner.get(id);
      if (!before || index.terms[before.id].elements.length > entry.elements.length) owner.set(id, t);
    }
  }
  return { owner, byId, index };
}
