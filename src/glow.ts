import type * as THREE from "three";

/**
 * 光る材質（照明に依らない色。刺激伝導系・光る粒）の明るさ。動きの図鑑の映画のような描画（src/cinematic.ts）の間だけ 1 より大きくし、
 * 光のにじみ（ブルーム）を出す。後処理のライブラリは動きの図鑑を開いたときに読み込むので、この小さな部分だけを分けておく
 */
export const GLOW_GAIN = { value: 1 };
/** 映画のような描画の間の光る材質の明るさ（GLOW_GAIN に入れる） */
export const GLOW_ON = 2.4;

/**
 * 光る材質（照明に依らない色）に GLOW_GAIN を掛ける。ふだんは 1 倍なので見た目は変わらない。
 * three.js は onBeforeCompile の関数の文字でシェーダーを使い回すので、どの材質でも同じ関数にしておく
 */
export function glowing<T extends THREE.Material>(material: T): T {
  material.onBeforeCompile = glowCompile;
  return material;
}
function glowCompile(shader: THREE.WebGLProgramParametersWithUniforms): void {
  shader.uniforms.glowGain = GLOW_GAIN;
  shader.fragmentShader = `uniform float glowGain;\n${shader.fragmentShader.replace("#include <opaque_fragment>", "outgoingLight *= glowGain;\n#include <opaque_fragment>")}`;
}

