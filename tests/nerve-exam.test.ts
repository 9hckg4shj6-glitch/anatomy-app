import fs from "node:fs";
import { describe, expect, it } from "vitest";
import gait from "../content/nerve-gait.json";
import { joints, termById } from "../src/content";
import { NERVE_CUTS } from "../src/nerve-cut";
import { nerveModel } from "../src/nerve-model";
import { NERVE_SKIN_GLB } from "../src/motion-models/nerve-skin-file";
import { examsFor, GAITS, gaitFor, LIMB_EXAMS, limbExam, siteOf } from "../src/nerve/exams";
import { FACE_EXAMS, FACE_FINDINGS, FACE_ORDER, lesionFace, normalFace, type FaceNerve } from "../src/nerve/face-exam";
import { FACE_BIN, FACE_SKIN } from "../src/nerve/face-file";
import { buildGraph, reachOf } from "../src/nerve/graph";
import { choosePatients, findingOf, NERVE_ONLY, nerveChoices, PATIENTS, patientOf, siteChoices, testsFor } from "../src/nerve/patients";
import { recoveryRows, spell } from "../src/nerve/recovery";
import { LOWER_SKIN, SKIN_JA, UPPER_SKIN } from "../src/nerve/skin";
import { layoutPair } from "../src/tag-layout";

/** 神経を切るの、診察・しびれ・治るまで・患者を診る（docs/神経を切る.md） */
const exams = (id: string) => {
  const { cut, site } = siteOf(id)!;
  return examsFor(cut, site).map((result) => result.exam.id);
};

describe("手足の診察", () => {
  it("声かけの関節・筋・計算の名前がそろっている", () => {
    for (const exam of LIMB_EXAMS) {
      const poses = { ...exam.base, ...exam.start, ...exam.along, ...exam.normal, ...exam.cut };
      for (const id of [...Object.keys(poses), ...exam.focus, ...(exam.near ?? [])]) expect(joints[id], `${exam.id}: 関節 ${id}`).toBeTruthy();
      for (const [drawn, term] of exam.muscles) for (const id of [drawn, term]) expect(termById.has(id), `${exam.id}: 筋 ${id}`).toBe(true);
      if (exam.reach) expect(nerveModel.reaches[exam.reach], exam.reach).toBeTruthy();
      if (exam.task) expect(nerveModel.tasks[exam.task], exam.task).toBeTruthy();
      for (const id of exam.sites ?? []) expect(siteOf(id), `${exam.id}: ${id}`).toBeTruthy();
    }
  });

  it("教科書の徴候が、その切り方で出る（出ないはずの所では出ない）", () => {
    expect(exams("radial-nerve/axilla")).toEqual(expect.arrayContaining(["elbow-ext", "wrist-ext"]));
    expect(exams("radial-nerve/groove")).not.toContain("elbow-ext"); // 三頭筋への枝は溝より上で出る
    expect(exams("median-nerve/forearm")).toContain("ok");
    expect(exams("median-nerve/wrist")).not.toContain("ok"); // 手根管では長母指屈筋・深指屈筋は残る
    expect(exams("median-nerve/wrist")).toContain("oppose");
    expect(exams("ulnar-nerve/wrist")).toEqual(expect.arrayContaining(["spread", "straight-fingers", "pinch"]));
    expect(exams("common-fibular-nerve/neck")).toEqual(expect.arrayContaining(["toes-up", "sole-out"]));
    expect(exams("common-fibular-nerve/superficial")).not.toContain("toes-up");
    expect(exams("tibial-nerve/knee")).toContain("toes-down");
    expect(exams("femoral-nerve/groin")).toContain("knee-ext");
    expect(exams("superior-trunk-of-brachial-plexus/neck")).toEqual(expect.arrayContaining(["abduct", "hang"]));
    // 手足の切り方には、どれも動かす・歩く・しびれの1つ以上がある
    for (const cut of NERVE_CUTS.filter(({ region }) => region !== "head")) for (const site of cut.sites) expect(examsFor(cut, site).length + (gaitFor(cut, site) ? 1 : 0) + (site.skin?.length ?? 0), `${cut.id}/${site.id}`).toBeGreaterThan(0);
  });

  it("切った側は、ふつうより大きくは動かない", () => {
    for (const cut of NERVE_CUTS) for (const site of cut.sites) for (const { angle, exam } of examsFor(cut, site)) {
      if (!angle) continue;
      const [part, whole] = [angle.cut - angle.start, angle.normal - angle.start];
      expect(part / whole, `${cut.id}/${site.id}: ${exam.id}`).toBeGreaterThanOrEqual(-0.001);
      expect(part / whole).toBeLessThan(1);
    }
  });

  it("歩き方: 鶏歩は遊脚で足首が垂れ、膝と股関節がふつうより曲がる", () => {
    const usual = JSON.parse(fs.readFileSync("public/motions/joints/gait.json", "utf8")) as { pose: Record<string, number[]> };
    const drop = gait.drop.pose as Record<string, number[]>;
    expect(Math.min(...drop.ankle)).toBeLessThan(-15);
    expect(Math.max(...drop.knee)).toBeGreaterThan(Math.max(...usual.pose.knee));
    expect(Math.max(...drop["hip-flex"])).toBeGreaterThan(Math.max(...usual.pose["hip-flex"]));
    for (const { id, sites } of GAITS) {
      expect((gait as Record<string, unknown>)[id]).toBeTruthy();
      for (const site of sites) expect(siteOf(site), site).toBeTruthy();
    }
  });
});

describe("顔の診察", () => {
  it("どの神経も、所見を書いた声かけでは左右が変わる", () => {
    for (const nerve of Object.keys(FACE_ORDER) as FaceNerve[]) {
      for (const exam of Object.keys(FACE_FINDINGS[nerve])) {
        const id = exam as (typeof FACE_EXAMS)[number]["id"];
        const changed = [0.2, 0.3, 0.5, 0.7].some((u) => JSON.stringify(lesionFace(id, u, nerve)) !== JSON.stringify(normalFace(id, u)));
        expect(changed, `${nerve}: ${exam}`).toBe(true);
      }
    }
  });
  it("素材のファイルがある", () => {
    for (const file of [FACE_BIN, FACE_SKIN, NERVE_SKIN_GLB]) expect(fs.existsSync(`public/${file}`), file).toBe(true);
  });
});

describe("しびれる所", () => {
  it("皮神経の受け持ちが、3Dの部品と名前にある", () => {
    const glb = fs.readFileSync(`public/${NERVE_SKIN_GLB}`);
    const json = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString("utf8")) as { nodes: { name?: string }[] };
    const parts = new Set(json.nodes.map((node) => node.name));
    for (const id of [...UPPER_SKIN, ...LOWER_SKIN]) {
      expect(parts.has(id), id).toBe(true);
      expect(SKIN_JA[id], id).toBeTruthy();
    }
    for (const cut of NERVE_CUTS) for (const site of cut.sites) for (const id of site.skin ?? []) expect(cut.region === "upper" ? UPPER_SKIN : LOWER_SKIN, `${cut.id}/${site.id}`).toContain(id);
  });
});

describe("神経の道のり", () => {
  const line = (id: string, from: [number, number, number], to: [number, number, number]) => {
    // 細い三角の帯（1cm おき）
    const n = 11;
    const positions: number[] = [];
    const index: number[] = [];
    for (let i = 0; i < n; i++) {
      const p = from.map((v, k) => v + ((to[k] - v) * i) / (n - 1));
      positions.push(p[0], p[1], p[2], p[0] + 0.001, p[1], p[2] + 0.001);
      if (i) index.push(2 * i - 2, 2 * i - 1, 2 * i, 2 * i - 1, 2 * i + 1, 2 * i);
    }
    return { element: id, own: true, position: new Float32Array(positions), normal: new Float32Array(positions.length).fill(0.577), index: new Uint32Array(index) };
  };
  it("少し離れた枝もつながり、切り口からの長さが道のりに沿う", () => {
    const { graph, cutAt } = buildGraph([line("trunk", [0, 1, 0], [0, 0.9, 0]), line("branch", [0, 0.898, 0], [0.1, 0.898, 0])], [0, 1, 0]);
    expect(cutAt([0, 0.95, 0])).toBeLessThan(0.01);
    const end = reachOf(graph, [0.1, 0.898, 0])!;
    expect(end.along).toBeGreaterThan(0.12);
    expect(end.along).toBeLessThan(0.19); // 5cm ＋ 枝の10cm
    // 切り口より上は生きたまま、先は枝まで止まる
    const at = (y: number, x = 0) => graph.dead[[...graph.dead.keys()].find((v) => Math.hypot(graph.position[v * 3] - x, graph.position[v * 3 + 1] - y) < 0.002)!];
    expect([at(1), at(0.9), at(0.898, 0.1)]).toEqual([0, 1, 1]);
  });
  it("治るまで: 1日1mm で近い筋から順に", () => {
    const rows = recoveryRows([{ term: "b", meters: 0.3 }, { term: "a", meters: 0.05 }]);
    expect(rows.map((row) => [row.term, row.days])).toEqual([["a", 50], ["b", 300]]);
    expect([spell(20), spell(90), spell(365), spell(430)]).toEqual(["約3週間", "約3か月", "約1年", "約1年2か月"]);
  });
});

describe("患者を診る", () => {
  it("どの患者も、選べる検査で違いが出て、ほかの患者と見分けられる", () => {
    const charts = new Map<string, string>();
    for (const key of Object.keys(PATIENTS)) {
      const patient = patientOf(key)!;
      expect(patient, key).toBeTruthy();
      const found = testsFor(patient.cut.region).map((test) => findingOf(patient, test.id));
      expect(found.some(({ differs }) => differs), `${key} は検査で違いが出ない`).toBe(true);
      const chart = `${patient.cut.region}:${found.map(({ text }) => text).join("|")}:${(patient.site.skin ?? []).join()}`;
      const twin = charts.get(chart);
      if (twin) expect(NERVE_ONLY.has(patient.cut.id) && twin.split("/")[0] === patient.cut.id, `${key} と ${twin} は検査で見分けられない`).toBe(true);
      charts.set(chart, key);
    }
  });
  it("カルテの言葉に、筋や神経の名前（答え）を出さない", () => {
    for (const key of Object.keys(PATIENTS)) {
      const patient = patientOf(key)!;
      for (const text of [patient.says, ...testsFor(patient.cut.region).map((test) => findingOf(patient, test.id).text)]) expect(text, key).not.toMatch(/神経|筋/);
    }
  });
  it("選択肢に正解があり、5人は違う神経", () => {
    let seed = 7;
    const rng = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (const region of ["upper", "lower", "head"] as const) {
      const keys = choosePatients(5, rng, region);
      expect(new Set(keys.map((key) => key.split("/")[0])).size).toBe(5);
      for (const key of keys) {
        const patient = patientOf(key)!;
        const choices = nerveChoices(patient, rng);
        expect(choices).toHaveLength(4);
        expect(choices).toContain(patient.cut);
        const sites = siteChoices(patient.cut);
        if (sites.length > 1) expect(sites).toContain(patient.site);
      }
    }
  });
});

describe("左右の札", () => {
  it("点の左右の順のまま、重ならず画面の中に入る", () => {
    const box = (x: number) => ({ x, y: 200, w: 140, h: 36 });
    for (const [a, b] of [[190, 200], [10, 380], [350, 380], [220, 180]]) {
      const [p, q] = layoutPair([box(a), box(b)] as never, [], 390, 270, { x: 100, y: 80, w: 200, h: 180 });
      expect(Math.sign(q.x - p.x)).toBe(Math.sign(b - a));
      expect(Math.abs(q.x - p.x)).toBeGreaterThanOrEqual(140);
      for (const { x } of [p, q]) expect(x - 70 >= 0 && x + 70 <= 390).toBe(true);
    }
  });
  it("寄って映す手の検査は、動かす関節をすべて含む", () => {
    for (const id of ["ok", "oppose", "pinch", "spread", "straight-fingers"]) expect(limbExam(id)!.near).toContain("wrist-flex");
  });
});
