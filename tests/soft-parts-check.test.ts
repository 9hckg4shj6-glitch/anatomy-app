import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import organsJson from "../content/organs.json";
import viewsJson from "../content/point-views.json";
import { terms, termById, type ModelIndex } from "../src/content";
import { EXTRA_VIEWS, questionView, VIEW_DIRECTIONS } from "../src/point-views";
// @ts-expect-error 測る道具と共有する表（型の宣言は無い）
import { SIDES as sides } from "../scripts/point-sides.mjs";

/** docs/模型の点検.md「2026-12-30 筋・神経・血管の表示先の点検」 */
const index = JSON.parse(readFileSync(path.resolve(__dirname, "../public/models/index.json"), "utf8")) as ModelIndex;
const SIDES = sides as Map<string, string[]>;
const views = (viewsJson as { views: Record<string, string> }).views;

describe("筋・神経・血管の立体", () => {
  it("元のデータで右側の名前が空だった部品も、語に入っている", () => {
    const need: Record<string, string[]> = {
      "external-intercostal": ["FJ1451", "FJ1451M"], "internal-intercostal": ["FJ1455", "FJ1455M"], "innermost-intercostal": ["FJ1454", "FJ1454M"],
      spinalis: ["FJ1543", "FJ1543M"], rotatores: ["FJ1525", "FJ1525M"], interspinales: ["FJ1550", "FJ1550M", "FJ1552", "FJ1552M"],
      "anterior-inferior-cerebellar-artery": ["FJ1656", "FJ1656M"],
    };
    for (const [id, elements] of Object.entries(need)) expect(index.terms[id].elements, id).toEqual(expect.arrayContaining(elements));
  });

  it("片側だけだった形は、折り返して両側そろえる", () => {
    for (const id of ["longus-colli", "tentorium-cerebelli", "internal-thoracic-veins", "proper-plantar-digital-arteries"]) {
      expect(index.terms[id].elements.filter((element) => element.endsWith("-mirror")).length, id).toBeGreaterThan(0);
    }
  });

  it("左右の名が逆だった語も、右側に寄って映る（全身まで引かない）", () => {
    for (const id of ["flexor-pollicis-brevis", "thenar-muscles"]) {
      expect(index.terms[id].center[0], id).toBeLessThan(-0.2);
      expect(index.terms[id].radius, id).toBeLessThan(0.06);
    }
  });

  it("腓骨静脈に太ももの静脈が、大腿の貫通静脈に足の静脈が混ざらない", () => {
    const fibular = index.terms["fibular-veins"], perforating = index.terms["perforating-veins"];
    expect(fibular.center[1] + fibular.radius).toBeLessThan(0.6);
    expect(perforating.center[1] - perforating.radius).toBeGreaterThan(0.45);
  });

  it("側角が脊髄の場面の箱に入る", () => {
    const cord = (organsJson as unknown as { organs: { id: string; box: [number[], number[]] }[] }).organs.find((organ) => organ.id === "spinal-cord")!;
    const horn = index.terms["lateral-horn"];
    expect(horn.center[1] + horn.radius).toBeGreaterThan(cord.box[0][1] + 0.02);
  });
});

describe("筋・神経・血管を映す側（scripts/point-sides.mjs）", () => {
  it("表の語はみなあり、向きの名前も正しい", () => {
    const names = Object.keys({ ...VIEW_DIRECTIONS, ...EXTRA_VIEWS });
    for (const [id, list] of SIDES) {
      expect(termById.has(id), id).toBe(true);
      for (const name of list) expect(names, id).toContain(name);
    }
  });

  it("体の中に形のある語は、表の側から映る", () => {
    for (const [id, list] of SIDES) {
      if (index.terms[id]) expect(list, id).toContain(views[id] ?? "front");
    }
  });

  it("新しい筋・神経・血管の語は、映す側を表に書くか、from を書く（位置を部位のピンで示す語・脳と心臓の一部は除く）", () => {
    const missing = terms.filter((term) => term.system === "muscular" && index.terms[term.id] && !term.of && !term.from && !term.plate && !SIDES.has(term.id));
    expect(missing.map((term) => term.id)).toEqual([]);
  });

  it("手のひら・手の甲・足の裏・背中の筋が、裏の側から映らない", () => {
    const from = (id: string) => questionView(termById.get(id)!);
    for (const id of ["lumbricals-of-hand", "palmar-interossei", "adductor-pollicis", "thenar-muscles", "brachial-artery", "proper-palmar-digital-arteries"]) expect(from(id)[2], id).toBeGreaterThan(0);
    for (const id of ["extensor-indicis", "extensor-pollicis-longus", "extensor-digiti-minimi", "dorsal-interossei-of-hand", "longissimus", "spinalis", "piriformis", "rhomboid-major", "sciatic-nerve"]) expect(from(id)[2], id).toBeLessThan(0);
    for (const id of ["quadratus-plantae", "flexor-digitorum-brevis", "medial-plantar-nerve", "plantar-arch"]) expect(from(id)[1], id).toBeLessThan(0);
    // ブローカ野・ウェルニッケ野は左半球
    for (const id of ["broca-area", "wernicke-area"]) expect(from(id)[0], id).toBeGreaterThan(0);
  });
});
