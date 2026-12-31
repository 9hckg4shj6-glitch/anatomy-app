import * as THREE from "three";

/**
 * 臓器の面の細かな模様（docs/拍動する心臓.md「面の模様」）。形の点を増やさずに、GPU で筋のすじ・肺の小葉・肝臓のきめを描く。
 * 模様は動かす前の形の座標で決めるので、縮んでも・ふくらんでも、その場所の組織と一緒に動く
 */

/** 筋のすじに使う、つなぎ目の無い細かなむら（32³） */
export function noiseVolume(): THREE.Data3DTexture {
  const n = 32;
  let seed = 7;
  const data = Uint8Array.from({ length: n ** 3 }, () => (seed = (seed * 16807) % 2147483647) & 255);
  const texture = new THREE.Data3DTexture(data, n, n, n);
  texture.format = THREE.RedFormat;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.wrapS = texture.wrapT = texture.wrapR = THREE.RepeatWrapping;
  texture.needsUpdate = true;
  return texture;
}

export type TissueKind = "diaphragm" | "lung" | "liver" | "plain";

const TISSUE_GLSL: Record<Exclude<TissueKind, "plain">, string> = {
  // 横隔膜: 真ん中の腱中心（白い三つ葉）と、そこから放射状に下がる筋のすじ
  diaphragm: /* glsl */ `
  vec2 q = vTissue.xz - uTendon.xy;
  float leaf = min(min(length((q - vec2(0.0, 2.2)) / vec2(4.2, 3.0)), length((q - vec2(-6.0, -1.6)) / vec2(5.0, 2.6))), length((q - vec2(6.0, -1.8)) / vec2(4.8, 2.4)));
  vec3 away = normalize(vec3(q.x, -abs(length(q)) * 0.55 - 2.0, q.y));
  vec3 n = normalize(vFlatN);
  vec3 dir = normalize(away - n * dot(away, n));
  float s = 0.0;
  for (int i = -3; i <= 3; i++) s += texture(uNoise, (vTissue + dir * float(i) * 0.22) * 0.24).r;
  float streak = clamp((s / 7.0 - 0.5) * 2.4, -0.5, 0.5);
  // 腱の縁は、筋の束ごとに少しぎざぎざに入りこむ
  float tendon = (1.0 - smoothstep(0.86, 1.12, leaf + streak * 0.35)) * step(uTendon.z, vTissue.y);
  diffuseColor.rgb *= 1.0 + streak * 0.75;
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.80, 0.66, 0.55) * (1.0 + streak * 0.22), tendon * 0.85);`,
  // 肺: 小葉の境（多角形の細い線）と、淡いまだら
  lung: /* glsl */ `
  vec3 g = vTissue * 0.85;
  vec3 cell = floor(g);
  float d1 = 9.0;
  float d2 = 9.0;
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) for (int z = -1; z <= 1; z++) {
    vec3 c = cell + vec3(x, y, z);
    vec3 p = c + texture(uNoise, (c + 0.5) / 32.0).r * 0.5 + vec3(0.25, texture(uNoise, (c.zxy + 0.5) / 32.0).r * 0.7, texture(uNoise, (c.yzx + 0.5) / 32.0).r * 0.7);
    float d = distance(g, p);
    if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
  }
  float border = 1.0 - smoothstep(0.02, 0.10, d2 - d1);
  float mottle = texture(uNoise, vTissue * 0.09).r - 0.5;
  diffuseColor.rgb *= 1.0 + mottle * 0.22;
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.36, 0.10, 0.13), border * 0.34);
  diffuseColor.a = min(1.0, diffuseColor.a + border * 0.12);`,
  liver: /* glsl */ `
  float grain = (texture(uNoise, vTissue * 0.55).r + texture(uNoise, vTissue * 1.3).r) * 0.5 - 0.5;
  diffuseColor.rgb *= 1.0 + grain * 0.34;`,
};

/**
 * 材質に組織の模様を足す。rest は形の座標（量子化）→ cm の行列。tendon は横隔膜の腱中心（x・z と、これより高い所だけに描く y。cm）
 */
export function tissue<T extends THREE.Material>(material: T, kind: Exclude<TissueKind, "plain">, noise: THREE.Data3DTexture, rest: THREE.Matrix4, tendon = new THREE.Vector3()): T {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { uNoise: { value: noise }, uRest: { value: rest }, uTendon: { value: tendon } });
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nuniform mat4 uRest;\nvarying vec3 vTissue;\nvarying vec3 vFlatN;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvTissue = (uRest * vec4(position, 1.0)).xyz;\nvFlatN = normal;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform mediump sampler3D uNoise;\nuniform vec3 uTendon;\nvarying vec3 vTissue;\nvarying vec3 vFlatN;")
      .replace("#include <color_fragment>", `#include <color_fragment>\n{\n${TISSUE_GLSL[kind]}\n}`);
  };
  material.customProgramCacheKey = () => `tissue-${kind}`;
  return material;
}
