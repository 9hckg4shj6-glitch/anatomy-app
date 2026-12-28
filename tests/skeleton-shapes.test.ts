import fs from "node:fs";
import path from "node:path";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import jointsJson from "../content/joints.json";
import indexJson from "../public/models/index.json";
import { lineById } from "../src/areas";
import { pins, termById } from "../src/content";
import { questionView } from "../src/point-views";
import { SPECIMEN_PIECES } from "../src/specimen";
import { BITE } from "../src/viewer";

/**
 * 骨格の表示先と形（docs/模型の点検.md「骨格の表示先の点検」、2026-12-28）。
 * 椎間円板（骨と別の語で、背骨の動きでは一緒に動く）、頭蓋と一緒に出す歯、左右のある部位の向きを確かめる
 */
type Joint = { moves: string[]; only?: string[]; discs?: string[] };
const index = indexJson as unknown as { systems: Record<string, { url: string }>; terms: Record<string, { elements: string[] }> };
const joints = jointsJson as unknown as Record<string, Joint>;
const elementsOf = (id: string) => index.terms[id]?.elements ?? [];
const discs = elementsOf("intervertebral-disc");
const boxes = new Map<string, THREE.Box3>();

/** 系統の GLB を読み、部品の外接箱を boxes に入れて、部品の名前を返す */
async function read(system: string): Promise<string[]> {
  const names: string[] = [];
  const bytes = fs.readFileSync(path.join(import.meta.dirname, "../public", index.systems[system].url));
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(buffer, "");
  gltf.scene.updateMatrixWorld(true);
  gltf.scene.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    object.geometry.computeBoundingBox();
    boxes.set(object.name, object.geometry.boundingBox!.clone().applyMatrix4(object.matrixWorld));
    names.push(object.name);
  });
  return names;
}
const middle = (element: string) => boxes.get(element)!.getCenter(new THREE.Vector3());

let teeth: string[] = [];
beforeAll(async () => {
  await read("skeletal");
  teeth = await read("teeth");
});

describe("椎間円板", () => {
  it("第2頚椎の下から第5腰椎の下まで23枚あり、上下の椎骨の間に1枚ずつ入る", () => {
    expect(discs).toHaveLength(23);
    // 第1頚椎から第5腰椎まで（環椎と軸椎の間に円板は無い）
    const vertebrae = SPECIMEN_PIECES.filter((item) => item.region === "spine").map((item) => elementsOf(item.term)[0]).slice(0, 24).sort((a, b) => middle(b).y - middle(a).y);
    const sorted = [...discs].sort((a, b) => middle(b).y - middle(a).y);
    sorted.forEach((disc, i) => {
      expect(middle(disc).y, disc).toBeLessThan(middle(vertebrae[i + 1]).y);
      if (vertebrae[i + 2]) expect(boxes.get(disc)!.min.y, disc).toBeGreaterThan(boxes.get(vertebrae[i + 2])!.min.y);
    });
  });

  it("頚椎・胸椎・腰椎の語は骨だけ（円板まで骨の色に光らない）。脊柱は円板も含む", () => {
    for (const [id, count] of [["cervical-vertebrae", 7], ["thoracic-vertebrae", 12], ["lumbar-vertebrae", 5]] as const) {
      expect(elementsOf(id), id).toHaveLength(count);
      expect(elementsOf(id).filter((element) => discs.includes(element)), id).toEqual([]);
    }
    for (const disc of discs) expect(elementsOf("vertebral-column")).toContain(disc);
  });

  it("首・体幹を動かすと、上下の椎骨がどちらも動く円板は一緒に動き、どちらも動かない円板は動かない", () => {
    const vertebrae = ["cervical-vertebrae", "thoracic-vertebrae", "lumbar-vertebrae"].flatMap(elementsOf).sort((a, b) => middle(b).y - middle(a).y);
    const sorted = [...discs].sort((a, b) => middle(b).y - middle(a).y);
    const wrong: string[] = [];
    let checked = 0;
    for (const [id, joint] of Object.entries(joints)) {
      if (!/^(neck|trunk)-/.test(id)) continue;
      const moving = new Set(joint.moves.flatMap(elementsOf).filter((element) => !joint.only || joint.only.includes(element)));
      sorted.forEach((disc, i) => {
        const [above, below] = [vertebrae[i + 1], vertebrae[i + 2]];
        const own = joint.discs?.includes(disc) ?? false;
        const both = moving.has(above) && (!below || moving.has(below));
        checked++;
        if (both && below && !own) wrong.push(`${id}: ${disc} が置き去り`);
        if (!moving.has(above) && own) wrong.push(`${id}: ${disc} だけ動く`);
      });
    }
    expect(checked).toBeGreaterThan(500);
    expect(wrong).toEqual([]);
  });
});

describe("歯", () => {
  it("32本が、下顎骨の上と上顎骨の下に16本ずつ、左右8本ずつ並ぶ（頭蓋の歯が抜けて見えない）", () => {
    const parts = teeth.map(middle);
    expect(parts).toHaveLength(32);
    for (const lower of [true, false]) for (const right of [true, false]) {
      expect(parts.filter((p) => p.y < BITE === lower && p.x < 0 === right), `${lower ? "下" : "上"}の${right ? "右" : "左"}`).toHaveLength(8);
    }
  });
});

describe("部位の印", () => {
  it("前・後仙骨孔は左右4つずつの輪", () => {
    for (const id of ["anterior-sacral-foramina", "posterior-sacral-foramina"]) {
      const line = lineById(id)!;
      const rings = [[0, line.n!], [line.n!, line.points.length / 4]].map(([from, to]) => {
        let count = 0;
        for (let i = from; i < to; i++) if (line.points[i * 4 + 3] === 0) count++;
        return count;
      });
      expect(rings, id).toEqual([4, 4]);
    }
  });

  it("体の外がわを向く右の部位は、出題で体の左から映さない", () => {
    for (const id of ["greater-trochanter", "lateral-malleolus", "lateral-epicondyle-of-femur", "lateral-epicondyle-of-humerus", "head-of-fibula", "radial-styloid-process", "acromion", "mastoid-process"]) {
      const term = termById.get(id);
      expect(term, id).toBeDefined();
      expect(pins[id].at[0][0], id).toBeLessThan(0);
      expect(questionView(term!)[0], id).toBeLessThanOrEqual(0);
    }
  });
});
