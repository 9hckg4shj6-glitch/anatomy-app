import { describe, expect, it } from "vitest";
import organsJson from "../content/organs.json";
import { isPlateUnit, organById, organOfLesson, plateOfTerm, termById, units } from "../src/content";
import { ORGAN_GROUPS } from "../src/ui/organs";

// 神経系の見直しの残り: 臓器の図「神経叢と自律神経」と交感神経幹の神経節（docs/設計.md「神経系の見直しの残り」）
describe("神経系の見直しの残り（神経叢と自律神経）", () => {
  const plateIds = (organ: string) => organById.get(organ)?.plates.map((plate) => plate.id) ?? [];
  const spec = (id: string) => organsJson.organs.flatMap((organ) => organ.plates as { id: string; art?: { page: string; license: string; keepInk?: string } }[]).find((plate) => plate.id === id);
  const labelsOf = (id: string) => organById.get("plexuses")!.plates.find((plate) => plate.id === id)!.labels.map((label) => (typeof label === "string" ? label : label.term));

  it("新しい臓器の図「神経叢と自律神経」は平面図だけで、腕神経叢の次に並ぶ", () => {
    expect(plateIds("plexuses")).toEqual(["cervical-plexus", "lumbar-plexus", "sacral-plexus", "recurrent-laryngeal", "spinal-nerve-rami", "autonomic-overview"]);
    expect(organById.get("plexuses")?.box).toBeUndefined();
    const group = ORGAN_GROUPS.find((item) => item.organs.includes("plexuses"))!;
    expect(group.title).toBe("神経と感覚器");
    expect(group.organs.indexOf("plexuses")).toBe(group.organs.indexOf("brachial-plexus") + 1);
  });

  it("新しいレッスンはどれもこの臓器の図に入る（平面図の語のレッスンは図のレッスン）", () => {
    for (const id of ["nerv-sympathetic-ganglia", "nerv-autonomic-ganglia", "nerv-spinal-nerve-rami", "nerv-cervical-plexus", "nerv-lumbosacral-plexus"]) {
      const unit = units.find((item) => item.id === id)!;
      expect(unit, id).toBeTruthy();
      expect(organOfLesson(unit)?.id, id).toBe("plexuses");
    }
    // 脊髄神経と枝・交通枝は 2026-12-09 から道すじの管（3D。docs/模型とピンの欠け.md 段階2 その3）。脊髄神経の幹と灰白交通枝は短い（小さい語）ので、
    // 椎前神経節と合わせて半分が図の棚の語で図のレッスンだったが、椎前神経節も同じ日（段階2 その5）に3Dになり、3Dのレッスンになった。
    // 頚神経叢と腰神経叢・仙骨神経叢（段階2 その4）、自律神経の神経節と内臓神経（段階2 その5）も語がみな3Dになり、3Dのレッスンになった
    for (const id of ["nerv-cervical-plexus", "nerv-lumbosacral-plexus", "nerv-autonomic-ganglia", "nerv-spinal-nerve-rami"]) {
      expect(isPlateUnit(units.find((item) => item.id === id)!), id).toBe(false);
    }
  });

  it("形の無かった神経は平面図の語になり、その図の上にある", () => {
    const on = (id: string) => plateOfTerm(termById.get(id)!)?.plate.id;
    // 頚神経叢・腰神経叢・仙骨神経叢とその枝は 2026-12-09 から道すじの管（3D。段階2 その4）。平面図の名前としては残る
    expect(on("cervical-plexus")).toBeUndefined();
    expect(on("ansa-cervicalis")).toBeUndefined();
    // 反回神経・上喉頭神経は 2026-12-08 から道すじの管（3D。docs/模型とピンの欠け.md 段階2）。平面図の名前としては残る
    expect(on("recurrent-laryngeal-nerve")).toBeUndefined();
    expect(on("superior-laryngeal-nerve")).toBeUndefined();
    for (const id of ["lumbar-plexus", "subcostal-nerve", "sacral-plexus", "inferior-gluteal-nerve", "nerve-to-obturator-internus"]) expect(on(id), id).toBeUndefined();
    // 平面図のラベルとしては残る
    expect(labelsOf("lumbar-plexus")).toEqual(expect.arrayContaining(["lumbar-plexus", "subcostal-nerve", "lumbosacral-trunk"]));
    expect(labelsOf("sacral-plexus")).toEqual(expect.arrayContaining(["sacral-plexus", "inferior-gluteal-nerve", "nerve-to-obturator-internus", "coccygeal-plexus"]));
    expect(on("white-ramus-communicans")).toBeUndefined();
    expect(on("gray-ramus-communicans")).toBe("spinal-nerve-rami"); // 小さい語は図の棚（content/shelves.json）
    // 椎前神経節・内臓神経・頭の副交感神経節は 2026-12-09 から道すじの管（3D。段階2 その5）。耳神経節は小さい語なので図の棚
    for (const id of ["prevertebral-ganglia", "celiac-ganglion", "pelvic-splanchnic-nerves", "greater-splanchnic-nerve", "pterygopalatine-ganglion"]) expect(on(id), id).toBeUndefined();
    expect(on("otic-ganglion")).toBe("autonomic-overview");
    expect(labelsOf("autonomic-overview")).toEqual(expect.arrayContaining(["celiac-ganglion", "pelvic-splanchnic-nerves", "lesser-splanchnic-nerve"]));
    // 縦隔の平面図の語（横隔神経・大内臓神経）は、新しい図のラベルにもつなぐ
    expect(labelsOf("cervical-plexus")).toContain("phrenic-nerve");
    expect(labelsOf("autonomic-overview")).toContain("greater-splanchnic-nerve");
  });

  it("3Dの語（交感神経幹の神経節・交通枝・側角）と、神経叢の図に今までの3Dの神経をつなぐ", () => {
    for (const id of ["superior-cervical-ganglion", "middle-cervical-ganglion", "cervicothoracic-ganglion", "thoracic-ganglia"]) {
      expect(termById.get(id)?.schematic, id).toBe(true);
      expect(termById.get("sympathetic-trunk")?.parts).toContain(`za:${termById.get(id)!.en}`);
    }
    expect(termById.get("rami-communicantes")?.parts).toEqual(["za:sympathetic nerves"]);
    expect(termById.get("lateral-horn")?.xray).toBe(true);
    expect(labelsOf("lumbar-plexus")).toEqual(expect.arrayContaining(["iliohypogastric-nerve", "ilio-inguinal-nerve", "genitofemoral-nerve", "lateral-femoral-cutaneous-nerve", "femoral-nerve", "obturator-nerve"]));
    expect(labelsOf("sacral-plexus")).toEqual(expect.arrayContaining(["superior-gluteal-nerve", "sciatic-nerve", "posterior-femoral-cutaneous-nerve", "pudendal-nerve", "nerve-to-piriformis", "nerve-to-quadratus-femoris"]));
    expect(labelsOf("autonomic-overview")).toEqual(expect.arrayContaining(["superior-cervical-ganglion", "sympathetic-trunk", "ciliary-ganglion", "vagus-nerve", "lateral-horn"]));
  });

  it("元の図は自由なライセンスの図。頚神経叢の図は青い線だけを残す", () => {
    for (const id of plateIds("plexuses")) {
      const art = spec(id)?.art;
      expect(art?.page, id).toMatch(/^https:\/\/commons\.wikimedia\.org\/wiki\/File:/);
      expect(art?.license, id).toMatch(/^CC BY(-SA)? \d\.\d$|^Public domain$/);
    }
    expect(spec("cervical-plexus")?.art?.keepInk).toBe("#0000ff");
  });
});
