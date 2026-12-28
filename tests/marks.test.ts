import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { MeshoptDecoder } from "meshoptimizer";
import ownJson from "../content/attachments.json";
import zaJson from "../public/models/attachments-za.json";
import { areaDepth, areaEntries, areaFiles, attachCovers, attachFiles, attachKeys, attachmentOf, lineById, lineIds, registerAreas, registerAttachments } from "../src/areas";
import { pins, termById } from "../src/content";
import { hitsPin, type Vec3 } from "../src/landmarks";
import { attachMarks } from "../src/ui/quiz";
import { labelSpot } from "../src/viewer";

/** 強調の見え方（docs/強調の見え方.md）: 範囲が点々・切れ端にならないこと */
const PUBLIC = path.resolve(__dirname, "../public");
const MODELS = path.join(PUBLIC, "models");

type Ball = [string, number, number, number, number, ...number[]];
const balls = [zaJson, ownJson] as unknown as Record<string, Partial<Record<"origin" | "insertion", Ball[]>>>[];

/** 3Dの部品（頂点と三角形。体の座標） */
async function parts(pattern: RegExp): Promise<Map<string, { points: Float32Array; index: Uint32Array }>> {
  await MeshoptDecoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.decoder": MeshoptDecoder });
  const out = new Map<string, { points: Float32Array; index: Uint32Array }>();
  for (const file of readdirSync(MODELS).filter((name) => pattern.test(name))) {
    const doc = await io.read(path.join(MODELS, file));
    for (const node of doc.getRoot().listNodes()) {
      const mesh = node.getMesh();
      if (!mesh) continue;
      const m = node.getWorldMatrix();
      const [primitive] = mesh.listPrimitives();
      const position = primitive.getAttribute("POSITION")!, indices = primitive.getIndices()!;
      const points = new Float32Array(position.getCount() * 3);
      const p = [0, 0, 0];
      for (let i = 0; i < position.getCount(); i++) {
        position.getElement(i, p);
        for (let k = 0; k < 3; k++) points[i * 3 + k] = m[k] * p[0] + m[4 + k] * p[1] + m[8 + k] * p[2] + m[12 + k];
      }
      out.set(node.getName(), { points, index: Uint32Array.from({ length: indices.getCount() }, (_, i) => indices.getScalar(i)) });
    }
  }
  return out;
}

/** 囲まれた体積（面が外を向いていれば正） */
function volume({ points, index }: { points: Float32Array; index: Uint32Array }): number {
  const c = [0, 1, 2].map((k) => { let s = 0; for (let i = k; i < points.length; i += 3) s += points[i]; return s / (points.length / 3); });
  let sum = 0;
  for (let i = 0; i < index.length; i += 3) {
    const [a, b, d] = [0, 1, 2].map((k) => [0, 1, 2].map((j) => points[index[i + k] * 3 + j] - c[j]));
    sum += a[0] * (b[1] * d[2] - b[2] * d[1]) + a[1] * (b[2] * d[0] - b[0] * d[2]) + a[2] * (b[0] * d[1] - b[1] * d[0]);
  }
  return sum / 6;
}

describe("筋の付着面（起始・停止を、球の並びではなく骨の上の1枚の範囲で塗る）", () => {
  beforeAll(() => {
    for (const { url, bytes } of Object.values(attachFiles)) {
      const packed = readFileSync(path.join(PUBLIC, url));
      expect(packed.length, url).toBe(bytes);
      registerAttachments(new Uint8Array(gunzipSync(packed)));
    }
  });

  it("起始・停止のあるすべての筋に範囲があり、格子がそろっている", () => {
    const wanted = new Set(balls.flatMap((file) => Object.entries(file).flatMap(([id, entry]) => (["origin", "insertion"] as const).filter((kind) => entry[kind]?.length).map((kind) => `${id}@${kind}`))));
    expect([...wanted].filter((key) => !attachKeys.includes(key))).toEqual([]);
    expect(attachKeys.length).toBeGreaterThan(320);
    for (const key of attachKeys) {
      const { bones, areas } = attachmentOf(key)!;
      for (const bone of bones) expect(termById.get(bone)?.system, `${key} ${bone}`).toBe("skeletal");
      expect(areas.length, key).toBeGreaterThan(0);
      for (const area of areas) {
        expect(area.data.length, area.id).toBe(area.d[0] * area.d[1] * area.d[2]);
        expect(area.data.some((v) => v > 128), area.id).toBe(true);
      }
    }
  });

  it("1つの筋の起始と停止を、1度に全部塗れる（シェーダーの枠は64）", () => {
    for (const id of new Set(attachKeys.map((key) => key.split("@")[0]))) {
      const slots = attachMarks(termById.get(id)!).reduce((sum, [mark]) => {
        const surface = attachmentOf(mark);
        if (surface) return sum + surface.areas.length;
        const pin = pins[mark];
        return sum + (!pin ? 0 : areaEntries[mark] || lineById(mark) ? 1 : pin.region ? 1 + pin.region.cut.length : pin.at.length);
      }, 0);
      expect(slots, id).toBeLessThanOrEqual(63);
    }
  });

  it("範囲は、もとの付着の球のそばにある", () => {
    for (const file of balls) for (const [id, entry] of Object.entries(file)) for (const kind of ["origin", "insertion"] as const) {
      const areas = attachmentOf(`${id}@${kind}`)?.areas;
      const list = entry[kind];
      if (!areas || !list?.length) continue;
      const near = list.filter(([, x, y, z, r]) => areas.some((a) => [1, -1].some((s) => Math.hypot(s * x - a.c[0], y - a.c[1], z - a.c[2]) < a.r + r + 0.006)));
      expect(near.length / list.length, `${id}@${kind}`).toBeGreaterThan(0.6);
    }
  });

  it("付着面の中にある骨の部位は、同じ色で二重に塗らない", () => {
    for (const key of attachKeys) {
      const marks = attachMarks(termById.get(key.split("@")[0])!).map(([mark]) => mark);
      for (const id of attachCovers(key)) if (!marks.includes(id)) expect(pins[id], id).toBeTruthy();
      expect(marks).toContain(key);
    }
  });
});

describe("左の骨でも、範囲が欠けない", () => {
  it("面のピン: 右の骨と左の骨で、塗られる広さがほぼ同じ", async () => {
    const file = areaFiles.skeletal;
    registerAreas("skeletal", new Uint8Array(gunzipSync(readFileSync(path.join(PUBLIC, file.url)))));
    const bones = await parts(/^skeletal\./);
    const index = JSON.parse(readFileSync(path.join(MODELS, "index.json"), "utf8")) as { terms: Record<string, { elements: string[] }> };
    const poor: string[] = [];
    let checked = 0;
    for (const [id, entry] of Object.entries(areaEntries)) {
      if (entry.s !== "skeletal" || !entry.m) continue;
      const count = [0, 0], pieces = [0, 0];
      for (const element of index.terms[id].elements) {
        const bone = bones.get(element);
        if (!bone) continue;
        const { points, index: corners } = bone;
        // 三角形の広さで比べる（左右の骨は頂点の細かさが違う）
        for (let i = 0; i < corners.length; i += 3) {
          const [a, b, c] = [0, 1, 2].map((k) => [0, 1, 2].map((j) => points[corners[i + k] * 3 + j]));
          const p = [0, 1, 2].map((j) => (a[j] + b[j] + c[j]) / 3) as Vec3;
          if (Math.hypot(Math.abs(p[0]) + entry.c[0], p[1] - entry.c[1], p[2] - entry.c[2]) > entry.r + 0.004) continue;
          if (!hitsPin(p, pins[id], 0)) continue;
          const [u, v] = [b, c].map((q) => q.map((x, j) => x - a[j]));
          count[p[0] < 0 ? 0 : 1] += Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) * 5e5; // mm²
          pieces[p[0] < 0 ? 0 : 1]++;
        }
      }
      if (Math.min(...pieces) < 12) continue; // 三角形の少ない小さな部位は、比が当てにならない
      checked++;
      if (count[1] < count[0] * 0.5) poor.push(`${id} 右${count[0].toFixed(0)}mm² 左${count[1].toFixed(0)}mm²`);
    }
    expect(checked).toBeGreaterThan(80);
    expect(poor).toEqual([]);
  }, 60_000);

  it("線のピン: 左右のある線は、左の骨の上でたどった線を持つ", () => {
    const paired = lineIds.map((id) => lineById(id)!).filter((line) => line.m);
    expect(paired.filter((line) => line.n).length / paired.length).toBeGreaterThan(0.85);
    for (const line of paired) {
      const count = line.points.length / 4;
      if (!line.n) continue;
      expect(line.n, line.id).toBeLessThan(count);
      expect(line.points[line.n * 4 + 3], line.id).toBe(0); // 右の線の終わりと左の線の始まりはつながない
      for (let i = 0; i < count; i++) expect(line.points[i * 4], line.id).toBeLessThan(0.006);
    }
  });
});

describe("3Dの面の向き", () => {
  it("神経・血管・筋の閉じた形は、面が外を向いている（裏返しだと黒く沈んで見える）", async () => {
    const all = await parts(/^(nervous|cardiovascular|muscular|lymphatic|joints)(-za)?\./);
    expect(all.size).toBeGreaterThan(1500);
    // 一枚膜（咬筋筋膜・筋間中隔など）は表と裏が無く、体積では決められないので外す
    const inside = [...all].filter(([id, part]) => {
      if (/fascia|septum/i.test(id)) return false;
      const size = [0, 1, 2].map((k) => { let lo = 9, hi = -9; for (let i = k; i < part.points.length; i += 3) { lo = Math.min(lo, part.points[i]); hi = Math.max(hi, part.points[i]); } return hi - lo; });
      return volume(part) < -0.02 * Math.max(size[0] * size[1] * size[2], 1e-9);
    }).map(([id]) => id);
    expect(inside).toEqual([]);
  }, 60_000);
});

it("付着面の格子も、面のピンと同じ読み方で中が正になる", () => {
  const { areas } = attachmentOf("deltoid@insertion")!;
  const a = areas[0];
  let best = -Infinity;
  for (let i = 0; i < a.d[0]; i++) for (let j = 0; j < a.d[1]; j++) for (let k = 0; k < a.d[2]; k++) best = Math.max(best, areaDepth(a, [a.lo[0] + i * a.h, a.lo[1] + j * a.h, a.lo[2] + k * a.h]));
  expect(best).toBeGreaterThan(0.001);
});

describe("名札の置き場所（指した形に重ねない）", () => {
  it("形の上に置き、上に入らなければ下、どちらにも入らなければ画面の上の方に置く", () => {
    expect(labelSpot(150, 220, 28, 330)).toEqual({ above: 141 });
    expect(labelSpot(70, 200, 28, 330)).toEqual({ below: 209 });
    expect(labelSpot(20, 320, 28, 330)).toEqual({ above: 78 });
  });
});
