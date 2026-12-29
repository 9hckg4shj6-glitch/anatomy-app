import { describe, expect, it } from "vitest";
import indexJson from "../public/plates/index.json";
import organsJson from "../content/organs.json";
import { organById, organOfLesson, termById, units } from "../src/content";
import { ORGAN_GROUPS } from "../src/organ-figures";

// 公開されている図で臓器の図を増やす（2026-12-29、docs/設計.md「公開されている図で臓器の図を増やす」）
interface PlateSpec {
  id: string;
  title: string;
  points?: string[];
  art?: { src: string; page: string; author: string; license: string; licenseUrl: string; bridge?: boolean; squeeze?: [number, number]; file?: string };
  labels: { term?: string; ja?: string; en?: string; note?: string }[];
}
const ADDED: Record<string, string[]> = {
  "head-vessels": ["head-arteries", "head-veins"],
  "trunk-limb-vessels": ["trunk-arteries", "trunk-veins", "arm-arteries", "arm-veins", "leg-arteries", "leg-veins", "aorta-parts"],
  face: ["face-superficial", "facial-nerve-branches", "trigeminal-branches", "face-muscles-anterior", "face-muscles-lateral"],
  spine: ["vertebral-ligaments", "intervertebral-disc", "atlanto-axial", "pelvic-ligaments"],
  skull: ["tmj-section", "skull-lateral", "skull-sagittal", "skull-base-external", "skull-base-internal", "skull-newborn", "skull-anterior"],
  foot: ["ankle-medial", "ankle-lateral"],
  endocrine: ["endocrine-system"],
  heart: ["heart-short-axis", "coronary-vessels-anterior", "coronary-vessels-posterior"],
  brain: ["csf-circulation"],
  eye: ["orbit-nerves", "orbit-superior"],
  nose: ["olfactory-nerve-septum", "olfactory-system"],
  lung: ["trachea-bronchi"],
  liver: ["gallbladder-ducts"],
  skin: ["hair-follicle", "tactile-receptors"],
  tissues: ["nerve-structure"],
  intestine: ["small-intestine-parts"],
};
const NEW_ORGANS = ["head-vessels", "trunk-limb-vessels", "face", "spine", "skull", "foot", "endocrine"];
const specs = new Map(organsJson.organs.flatMap((organ) => (organ.plates as unknown as PlateSpec[]).map((plate) => [plate.id, plate] as const)));
const index = indexJson.plates as unknown as Record<string, { w: number; h: number; labels: { at: number[] }[] }>;
const added = Object.values(ADDED).flat();
const termsOf = (id: string) => specs.get(id)!.labels.flatMap((label) => label.term ?? []);

describe("公開されている図で臓器の図を増やす", () => {
  it("新しい臓器の図は、一覧のどれか1つのまとまりに入る", () => {
    for (const id of NEW_ORGANS) {
      expect(organById.get(id), id).toBeTruthy();
      expect(ORGAN_GROUPS.filter((group) => group.organs.includes(id)).length, id).toBe(1);
    }
    expect(ORGAN_GROUPS.map((group) => group.title)).toEqual(expect.arrayContaining(["内分泌腺", "骨と関節"]));
  });

  it("足した図は、その臓器にあり、絵もラベルの位置もそろっている", () => {
    for (const [organ, ids] of Object.entries(ADDED)) {
      expect(organById.get(organ)!.plates.map((plate) => plate.id), organ).toEqual(expect.arrayContaining(ids));
      for (const id of ids) {
        expect(index[id], id).toBeTruthy();
        expect(index[id].labels.length, id).toBe(specs.get(id)!.labels.length);
        for (const { at } of index[id].labels) for (const value of at) expect(value > 0 && value < 1, `${id} ${at}`).toBe(true);
      }
    }
  });

  it("元の図はどれも Wikimedia Commons の、商用にも使えるライセンスの図。出典とライセンスの場所を持つ", () => {
    for (const id of added) {
      const art = specs.get(id)!.art!;
      expect(art.file, id).toBeUndefined(); // 自作の模式図（content/diagrams）ではない
      expect(art.src, id).toMatch(/^https:\/\/upload\.wikimedia\.org\//);
      expect(art.page, id).toMatch(/^https:\/\/commons\.wikimedia\.org\/wiki\/File:/);
      expect(art.license, id).toMatch(/^(CC BY(-SA)? \d\.\d|Public domain)$/);
      expect(art.licenseUrl, id).toMatch(/^https:\/\/creativecommons\.org\/(licenses\/by(-sa)?|publicdomain)\//);
      expect(art.author.length, id).toBeGreaterThan(3);
    }
  });

  it("どの図にも要点があり、語の無いラベルには日本語・英語の名前がある", () => {
    for (const id of added) {
      const spec = specs.get(id)!;
      expect(spec.points?.length ?? 0, id).toBeGreaterThanOrEqual(2);
      for (const label of spec.labels) {
        if (label.term) expect(termById.get(label.term), `${id} ${label.term}`).toBeTruthy();
        else expect(Boolean(label.ja && label.en && label.note), `${id} ${label.ja}`).toBe(true);
      }
    }
  });

  it("図の無かったレッスンが、新しい臓器の図に入る", () => {
    const lessons = { "endo-glands": "endocrine", "nerv-orbit-nerves": "eye", "mus-face": "face", "cv-branch-leg": "trunk-limb-vessels", "cv-dural-sinus": "head-vessels" };
    for (const [id, organ] of Object.entries(lessons)) expect(organOfLesson(units.find((unit) => unit.id === id)!)?.id, id).toBe(organ);
  });

  it("学ぶのに外せない語が図に載る", () => {
    expect(termsOf("skull-base-internal")).toEqual(expect.arrayContaining(["superior-orbital-fissure", "foramen-rotundum", "foramen-ovale", "foramen-spinosum", "internal-acoustic-opening", "jugular-foramen", "hypoglossal-canal"]));
    expect(termsOf("face-muscles-anterior")).toEqual(expect.arrayContaining(["orbicularis-oculi", "orbicularis-oris", "zygomaticus-major", "depressor-anguli-oris"]));
    expect(termsOf("coronary-vessels-posterior")).toEqual(expect.arrayContaining(["coronary-sinus", "posterior-interventricular-branch", "middle-cardiac-vein"]));
    expect(termsOf("csf-circulation")).toEqual(expect.arrayContaining(["choroid-plexus", "interventricular-foramen", "cerebral-aqueduct", "arachnoid-granulations"]));
    expect(termsOf("orbit-superior")).toEqual(expect.arrayContaining(["frontal-nerve", "lacrimal-nerve", "trochlear-nerve", "nasociliary-nerve", "ophthalmic-artery"]));
  });

  it("脚の前と後ろを1枚に並べた図は、あいだの空きを詰めてある（art.squeeze）。幅が高さの3割より狭くならない", () => {
    for (const id of ["leg-arteries", "leg-veins"]) {
      expect(specs.get(id)!.art!.squeeze, id).toHaveLength(2);
      expect(index[id].w / index[id].h, id).toBeGreaterThan(0.3);
    }
  });
});
