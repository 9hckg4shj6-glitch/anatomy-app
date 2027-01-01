import * as THREE from "three";
import type { Vec3 } from "../landmarks";
import { loadParts } from "../motion-models/parts";
import { NERVE_SKIN_GLB } from "../motion-models/nerve-skin-file";

/**
 * しびれる所（神経を切る）: 右の上肢・下肢の皮膚を、皮神経の受け持ちごとに分けた面（scripts/nerve-skin/build.mjs）。切った神経の受け持ちを青く塗り、
 * その神経だけが受け持つ所（固有領域。となりの神経と重ならないので、いちばんはっきり鈍る）を濃くする。境は教科書の図に合わせた目安
 */
interface Extras {
  tags: Record<string, Vec3>;
  /** 固有領域（真ん中 x, y, z と半径。m） */
  cores: Record<string, [number, number, number, number]>;
}
export const SKIN_JA: Record<string, string> = {
  supraclavicular: "鎖骨上神経", axillary: "腋窩神経（上外側上腕皮神経）", "radial-arm": "橈骨神経（下外側上腕皮神経）", "radial-arm-back": "橈骨神経（後上腕皮神経）",
  "medial-brachial": "内側上腕皮神経", musculocutaneous: "筋皮神経（外側前腕皮神経）", "radial-forearm": "橈骨神経（後前腕皮神経）", "medial-antebrachial": "内側前腕皮神経",
  "radial-hand": "橈骨神経（浅枝）", "median-palm": "正中神経（掌枝）", "median-digits": "正中神経（指へ行く枝）", "ulnar-palmar": "尺骨神経（手のひら側）", "ulnar-dorsal": "尺骨神経（手背枝）",
  "lateral-femoral": "外側大腿皮神経", femoral: "大腿神経（前皮枝）", obturator: "閉鎖神経（皮枝）", "posterior-femoral": "後大腿皮神経", saphenous: "伏在神経（大腿神経の枝）",
  "lateral-sural": "外側腓腹皮神経（総腓骨神経の枝）", "superficial-fibular": "浅腓骨神経", "deep-fibular": "深腓骨神経", sural: "腓腹神経", calcaneal: "脛骨神経（内側踵骨枝）",
  "medial-plantar": "内側足底神経（脛骨神経の枝）", "lateral-plantar": "外側足底神経（脛骨神経の枝）",
};
export const UPPER_SKIN = ["supraclavicular", "axillary", "radial-arm", "radial-arm-back", "medial-brachial", "musculocutaneous", "radial-forearm", "medial-antebrachial", "radial-hand", "median-palm", "median-digits", "ulnar-palmar", "ulnar-dorsal"];
export const LOWER_SKIN = ["lateral-femoral", "femoral", "obturator", "posterior-femoral", "saphenous", "lateral-sural", "superficial-fibular", "deep-fibular", "sural", "calcaneal", "medial-plantar", "lateral-plantar"];
const BASE = "#e6bfa3";
const NUMB = "#3f78d6";
const CORE = "#1d4ca3";

export interface NumbSkin {
  group: THREE.Group;
  /** 塗った所（映す所を決める）。無ければ null */
  numbed: THREE.Object3D | null;
  extras: Extras;
  /** 押した所（受け持ちの名前と、固有領域の中か） */
  touch: (id: string, point: Vec3) => { skin: string; numb: boolean; core: boolean };
  /** しびれの塗り（0〜1） */
  paint: (level: number) => void;
}

/** limb の皮膚に numb の受け持ちを塗る */
export async function numbSkin(limb: "upper" | "lower", numb: string[]): Promise<NumbSkin> {
  const { shapes, extras } = await loadParts<Extras>(NERVE_SKIN_GLB);
  const group = new THREE.Group();
  const marked = new THREE.Group();
  const level = { value: 1 };
  const cores = numb.map((id) => extras.cores[id]).filter(Boolean).map((core) => new THREE.Vector4(...core));
  while (cores.length < 4) cores.push(new THREE.Vector4(0, -9, 0, 0.001));
  for (const id of limb === "upper" ? UPPER_SKIN : LOWER_SKIN) {
    const shape = shapes.get(id);
    if (!shape) continue;
    const on = numb.includes(id);
    const material = new THREE.MeshPhysicalMaterial({ color: BASE, roughness: 0.6, sheen: 0.3, sheenRoughness: 0.6, sheenColor: new THREE.Color("#ffb39c"), side: THREE.DoubleSide });
    if (on) {
      material.onBeforeCompile = (shader) => {
        shader.uniforms.uLevel = level;
        shader.uniforms.uCores = { value: cores.slice(0, 4) };
        shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vAt;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvAt = position;");
        shader.fragmentShader = shader.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec3 vAt; uniform float uLevel; uniform vec4 uCores[4];")
          .replace("#include <color_fragment>", `#include <color_fragment>
          float core = 0.0;
          for (int i = 0; i < 4; i++) core = max(core, 1.0 - smoothstep(uCores[i].w * 0.8, uCores[i].w * 1.05, distance(vAt, uCores[i].xyz)));
          vec3 tone = mix(${glsl(NUMB)}, ${glsl(CORE)}, core);
          diffuseColor.rgb = mix(diffuseColor.rgb, tone, uLevel * (0.66 + 0.24 * core));`);
      };
    }
    // 形は loadParts が使い回すので、setSchematic の後始末で捨てられないように写す
    const mesh = new THREE.Mesh(shape.clone(), material);
    mesh.userData.pick = id;
    (on ? marked : group).add(mesh);
  }
  if (marked.children.length) group.add(marked);
  return {
    group, extras, numbed: marked.children.length ? marked : null,
    touch: (id, point) => {
      const core = extras.cores[id];
      return { skin: id, numb: numb.includes(id), core: !!core && Math.hypot(point[0] - core[0], point[1] - core[1], point[2] - core[2]) < core[3] };
    },
    paint: (value) => {
      level.value = value;
    },
  };
}
const glsl = (hex: string) => `vec3(${new THREE.Color(hex).toArray().map((v) => v.toFixed(4)).join(",")})`;
