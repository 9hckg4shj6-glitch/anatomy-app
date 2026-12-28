import * as THREE from "three";

/**
 * 強調した語の「範囲」をきれいに見せる重ね描き（docs/強調の見え方.md）。
 *
 * 3Dをそのまま塗るだけだと、深い筋・骨・神経は手前の形のすき間からのぞく切れ端になり、どこからどこまでが1つなのか分からない。
 * 3Dを描いたあと、強調した部品だけをもう一度、画面の画素の印（ステンシル）を使って描く。
 *   1. 印   見えている所に印を付ける（色は塗らない）
 *   2. 透かし 印の無い所＝手前の形に隠れた所を、強調の色で平らに薄く塗る。印を付けながら塗るので、面が重なっても濃さがそろう
 *   3. ふち  部品を画面の上で少しだけふくらませ、印の無い所だけを濃い色で塗る。全体の形の外側に、切れ目の無い1本の線が出る
 */
export interface MarkedPart {
  mesh: THREE.Mesh;
  color: string;
  /** 隠れた所の濃さ（0〜1） */
  fill: number;
  /** 部品そのものは描かず、透かしだけで見せる（起始・停止を骨の上に見せるときの筋） */
  through?: boolean;
  /** 強調した部品と同じずらし（m）・ふくらみ（px）。印を同じ所に付けるため */
  lift: number;
  thin: number;
}

/** 頂点を、見る人の方へ lift（m）寄せ、画面の上で thin（px）ふくらませる。src/viewer.ts の表面の材質と同じ動かし方 */
export const MARK_VERTEX = /* glsl */ `
vec3 markNormal = normalize(normalMatrix * normal);
float markDepth = -mvPosition.z;
mvPosition.xy += markNormal.xy * (markThin * markPixel * markDepth);
gl_Position = projectionMatrix * mvPosition;
if (markLift > 0.0) {
  vec4 markNear = projectionMatrix * vec4(mvPosition.xyz * (1.0 - min(markLift / max(length(mvPosition.xyz), 1e-4), 0.5)), 1.0);
  gl_Position.z = markNear.z / markNear.w * gl_Position.w;
}`;

/** ふちの太さ（px）。神経・血管はもともと細いので、ふちも細くして太く見えすぎないようにする */
const OUTLINE_PX = 1.4;
const TUBE_OUTLINE_PX = 0.7;

export class MarkOverlay {
  private readonly scene = new THREE.Scene();
  private readonly materials = new Map<string, THREE.Material>();
  private pairs: { from: THREE.Mesh; to: THREE.Mesh }[] = [];

  /** pixel は、奥行き 1m のときの1画素の広さ（m）。表面の材質と同じ値を使う */
  constructor(private readonly pixel: { value: number }) {
    this.scene.matrixWorldAutoUpdate = false;
  }

  get active(): boolean {
    return this.pairs.length > 0;
  }

  set(parts: MarkedPart[]): void {
    this.scene.clear();
    this.pairs = [];
    const add = (part: MarkedPart, material: THREE.Material, order: number) => {
      const copy = new THREE.Mesh(part.mesh.geometry, material);
      copy.matrixAutoUpdate = copy.matrixWorldAutoUpdate = false;
      copy.renderOrder = order;
      this.scene.add(copy);
      this.pairs.push({ from: part.mesh, to: copy });
    };
    for (const part of parts) {
      if (!part.through) add(part, this.material("seen", part), 0);
      if (part.fill > 0) add(part, this.material("fill", part), 1);
      add(part, this.material("light", part), 2);
      add(part, this.material("edge", part), 3);
    }
  }

  /** 3Dを描いたすぐあとに、同じ画面へ重ねて描く */
  render(renderer: THREE.WebGLRenderer, camera: THREE.Camera): void {
    for (const { from, to } of this.pairs) {
      to.visible = from.visible && !!from.parent?.visible;
      to.matrixWorld.copy(from.matrixWorld);
    }
    const auto = renderer.autoClear;
    renderer.autoClear = false;
    renderer.render(this.scene, camera);
    renderer.autoClear = auto;
  }

  private material(kind: "seen" | "fill" | "light" | "edge", { color, fill, lift, thin }: MarkedPart): THREE.Material {
    const key = `${kind}:${color}:${kind === "fill" ? fill : ""}:${lift}:${thin}`;
    let material = this.materials.get(key);
    if (material) return material;
    const edge = kind === "edge" || kind === "light";
    const tube = thin > 0;
    material = new THREE.MeshBasicMaterial({
      color: kind === "light" ? new THREE.Color(color).lerp(new THREE.Color("#ffffff"), 0.72) : edge ? new THREE.Color(color).multiplyScalar(0.3) : color,
      transparent: true, opacity: kind === "fill" ? fill : kind === "light" ? 0.95 : edge ? 0.8 : 1, toneMapped: false,
      colorWrite: kind !== "seen", depthWrite: false, depthTest: kind === "seen",
      side: kind === "seen" ? THREE.FrontSide : THREE.DoubleSide, forceSinglePass: true,
      stencilWrite: true, stencilRef: kind === "seen" ? 1 : 0,
      stencilFunc: kind === "seen" ? THREE.AlwaysStencilFunc : THREE.EqualStencilFunc,
      stencilZPass: kind === "seen" ? THREE.ReplaceStencilOp : THREE.IncrementStencilOp,
    });
    const uniforms = {
      markPixel: this.pixel,
      // 印は、描いた部品とちょうど同じ所でも手前と見なすよう、わずかに寄せる
      markLift: { value: kind === "seen" ? lift + 0.0004 : 0 },
      markThin: { value: thin + (kind === "light" ? (tube ? 0.45 : 0.9) : edge ? (tube ? TUBE_OUTLINE_PX + 0.45 : OUTLINE_PX + 0.6) : 0) },
    };
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nuniform float markPixel;\nuniform float markLift;\nuniform float markThin;")
        // ふちは、面が少しでも横を向いていれば、その向きへ同じ幅だけ広げる（薄い膜や角でも幅がそろうように）
        .replace("#include <project_vertex>", `#include <project_vertex>\n${edge
          ? MARK_VERTEX.replace("float markDepth", "markNormal.xy /= max(length(markNormal.xy), 0.2);\nfloat markDepth")
          : MARK_VERTEX}`);
    };
    material.customProgramCacheKey = () => `mark:${edge ? "edge" : "face"}`;
    this.materials.set(key, material);
    return material;
  }
}
