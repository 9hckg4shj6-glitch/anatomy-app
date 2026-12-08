import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { BREATHING_3D_GLB } from "../src/motion-models/breathing-3d-file";

/** 呼吸の立体の模型（全体像）の GLB（docs/動きの図鑑.md「呼吸の模型を全体像に」）。札の置き場所は2つの形の動きつき */
type Moving = number[]; // [x, y, z, 安静の dx dy dz, 深呼吸の dx dy dz]（cm）
function glbJson(): { meshes: { name: string; primitives: { targets?: unknown[] }[]; weights?: number[] }[]; scenes: { extras: { tags: Record<string, Moving>; airways: Moving[][] } }[] } {
  const bytes = fs.readFileSync(path.join(__dirname, "../public", BREATHING_3D_GLB));
  const length = bytes.readUInt32LE(12);
  return JSON.parse(bytes.subarray(20, 20 + length).toString("utf8"));
}

describe("呼吸の立体の模型", () => {
  const json = glbJson();
  const { tags, airways } = json.scenes[0].extras;

  it("区分ごとのメッシュ（肋骨12対・肺の5葉・横隔膜・心臓など）に形が2つずつある", () => {
    const names = json.meshes.map((m) => m.name);
    for (let n = 1; n <= 12; n++) expect(names).toContain(`rib${n}`);
    for (const lobe of ["ru", "rm", "rl", "lu", "ll"]) expect(names).toContain(`lung-${lobe}`);
    for (const g of ["diaphragm", "heart", "liver", "stomach", "airway", "sternum", "cartilage", "vertebra"]) expect(names).toContain(g);
    for (const m of json.meshes) expect(m.primitives[0].targets).toHaveLength(2);
    expect(airways.length).toBeGreaterThanOrEqual(4);
    for (const line of airways) expect(line.length).toBeGreaterThan(3);
  });

  it("安静呼吸: 横隔膜のドームは 1.4cm より大きく下がり、脊柱と胸壁はほとんど動かない", () => {
    expect(tags["dome-r"][4]).toBeLessThan(-1.4);
    expect(tags["dome-l"][4]).toBeLessThan(-1.0);
    expect(Math.hypot(...tags.vertebra.slice(3, 6))).toBeLessThan(0.1);
    expect(Math.hypot(...tags["rib5-l"].slice(3, 6))).toBeLessThan(0.3);
    // 肝臓もドームと一緒に下がる
    expect(tags.liver[4]).toBeLessThan(-0.5);
  });

  it("深呼吸: 下の肋骨は横へ開き（バケツの柄）、胸骨は前・上へ（ポンプの柄）、脊柱は動かない", () => {
    expect(tags["rib8-l"][6]).toBeGreaterThan(0.2);
    expect(tags["rib8-r"][6]).toBeLessThan(-0.2);
    expect(tags.sternum[8]).toBeGreaterThan(0.4);
    expect(tags.sternum[7]).toBeGreaterThan(0.4);
    expect(Math.hypot(...tags.vertebra.slice(6, 9))).toBeLessThan(0.1);
  });
});
