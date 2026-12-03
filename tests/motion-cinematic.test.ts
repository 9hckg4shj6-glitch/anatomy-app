import fs from "node:fs";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { GLOW_GAIN, glowing } from "../src/glow";
import { layoutCallouts, type Rect } from "../src/tag-layout";
import { redCellGeometry } from "../src/viewer";

/**
 * 動きの図鑑の「市場に出せる品質へ」（docs/動きの図鑑.md）: 吹き出しの札・赤血球の形の粒・光る材質・
 * 筋の光の縞を差し込むシェーダーの所・手足の種子骨が関節と一緒に動くこと
 */

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const rectOf = (p: { x: number; y: number }, w: number, h: number): Rect => ({ x: p.x - w / 2, y: p.y - h / 2, w, h });

describe("吹き出しの札（関節と筋の動きの筋の名前）", () => {
  const tags = [
    { x: 300, y: 200, w: 110, h: 36 },
    { x: 305, y: 205, w: 110, h: 36 },
    { x: 310, y: 210, w: 110, h: 36 },
    { x: 290, y: 400, w: 110, h: 36 },
  ];

  it("札どうしが重ならず、点の高さの順に並ぶ", () => {
    const { places } = layoutCallouts(tags, [], 800, 600);
    for (let i = 0; i < places.length; i++) {
      for (let j = i + 1; j < places.length; j++) expect(overlaps(rectOf(places[i], 110, 36), rectOf(places[j], 110, 36))).toBe(false);
    }
    expect(places[0].y).toBeLessThan(places[1].y);
    expect(places[1].y).toBeLessThan(places[2].y);
    expect(places[2].y).toBeLessThan(places[3].y);
  });

  it("見せている手足の外の、広く空いた側に1列に並べる", () => {
    const subject: Rect = { x: 220, y: 100, w: 160, h: 400 };
    const { places, side } = layoutCallouts(tags, [], 800, 600, 0, 6, subject);
    expect(side).toBe(1);
    for (const place of places) {
      expect(overlaps(rectOf(place, 110, 36), subject)).toBe(false);
      expect(place.x).toBe(places[0].x);
    }
  });

  it("列の側は、反対の側がずっと広く空くまで変えない（左右に跳ねない）", () => {
    // 左が少し狭くても、前の側（左）に入るならそのまま
    const near = [{ x: 380, y: 200, w: 110, h: 36 }];
    expect(layoutCallouts(near, [], 800, 600, -1).side).toBe(-1);
    // 左に入らないほど狭いときは右へ
    const edge = [{ x: 60, y: 200, w: 110, h: 36 }];
    expect(layoutCallouts(edge, [], 800, 600, -1).side).toBe(1);
  });

  it("下の字幕と上の案内に重ならない", () => {
    const caption: Rect = { x: 10, y: 500, w: 780, h: 90 };
    const hint: Rect = { x: 10, y: 8, w: 300, h: 30 };
    const many = Array.from({ length: 6 }, (_, i) => ({ x: 400, y: 80 + i * 70, w: 110, h: 36 }));
    const { places } = layoutCallouts(many, [caption, hint], 800, 600);
    for (const place of places) {
      expect(overlaps(rectOf(place, 110, 36), caption)).toBe(false);
      expect(overlaps(rectOf(place, 110, 36), hint)).toBe(false);
    }
  });
});

describe("赤血球の形の粒", () => {
  it("両面のくぼんだ円盤（縁が厚く中央が薄い・半径 1）で、面は外向き", () => {
    const geometry = redCellGeometry();
    const position = geometry.getAttribute("position");
    const normal = geometry.getAttribute("normal");
    let rim = 0;
    let center = Infinity;
    let radius = 0;
    let outward = 0;
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i);
      const y = position.getY(i);
      const z = position.getZ(i);
      const r = Math.hypot(x, z);
      radius = Math.max(radius, r);
      if (r < 0.05) center = Math.min(center, Math.abs(y));
      if (r > 0.6 && r < 0.85) rim = Math.max(rim, Math.abs(y));
      // 上の面は上を、下の面は下を向く
      if (Math.abs(y) > 0.05 && r < 0.5) outward += Math.sign(y) * normal.getY(i) > 0 ? 1 : -1;
    }
    expect(radius).toBeGreaterThan(0.98);
    expect(radius).toBeLessThanOrEqual(1);
    expect(rim * 2).toBeGreaterThan(0.55);
    expect(center * 2).toBeLessThan(0.3);
    expect(rim).toBeGreaterThan(center * 2);
    expect(outward).toBeGreaterThan(0);
  });
});

describe("光る材質とシェーダーの差し込み", () => {
  it("光る材質は GLOW_GAIN を掛ける（ふだんは 1 倍）", () => {
    expect(GLOW_GAIN.value).toBe(1);
    const material = glowing(new THREE.MeshBasicMaterial({ color: "#ffd23f", toneMapped: false }));
    const shader = { uniforms: {} as Record<string, THREE.IUniform>, fragmentShader: THREE.ShaderLib.basic.fragmentShader, vertexShader: "" };
    material.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, undefined as unknown as THREE.WebGLRenderer);
    expect(shader.uniforms.glowGain).toBe(GLOW_GAIN);
    expect(shader.fragmentShader).toContain("outgoingLight *= glowGain;");
  });

  it("差し込む所が three.js のシェーダーにある（版を上げて消えたら気づく）", () => {
    expect(THREE.ShaderLib.basic.fragmentShader).toContain("#include <opaque_fragment>");
    expect(THREE.ShaderLib.physical.fragmentShader).toContain("#include <emissivemap_fragment>");
    expect(THREE.ShaderLib.physical.fragmentShader).toContain("#include <color_fragment>");
    expect(THREE.ShaderLib.physical.vertexShader).toContain("#include <begin_vertex>");
  });
});

describe("手足の種子骨", () => {
  const joints = JSON.parse(fs.readFileSync("content/joints.json", "utf8")) as Record<string, { moves: string[] }>;
  it("中手骨を動かす関節は手の種子骨も、中足骨を動かす関節は足の種子骨も動かす（宙に残らない）", () => {
    for (const joint of Object.values(joints)) {
      if (joint.moves.includes("metacarpals") && joint.moves.includes("phalanges-hand")) expect(joint.moves).toContain("sesamoid-bones-of-hand");
      if (joint.moves.includes("metatarsals") && joint.moves.includes("phalanges-foot")) expect(joint.moves).toContain("sesamoid-bones-of-foot");
    }
  });
});
