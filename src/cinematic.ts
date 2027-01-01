import * as THREE from "three";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";
import { N8AOPostPass } from "n8ao";
import {
  BloomEffect, EffectComposer, EffectPass, RenderPass, SMAAEffect, SMAAPreset, ToneMappingEffect, ToneMappingMode, VignetteEffect,
} from "postprocessing";

/**
 * 動きの図鑑の「映画のような描画」（docs/動きの図鑑.md「市場に出せる品質へ」）。ゲームの絵づくりで使う後処理を、
 * pmndrs/postprocessing（zlib）と N8AO（CC0）で重ねる。光る材質の明るさは src/glow.ts。
 *
 * - 陰り（スクリーンスペースのアンビエントオクルージョン。N8AO）: 部品の重なり・くぼみ・床との接地に影が入り、立体が浮かない。
 * - 光のにじみ（ブルーム）: 光る材質（刺激伝導系・1滴・興奮の光）だけがにじむよう、光る材質は GLOW_GAIN 倍の明るさで描き、
 *   にじみはそれより暗い所には掛けない（luminanceThreshold）。
 * - 色の階調（Khronos PBR Neutral。今までの描画と同じ考えで、色の意味＝赤・青・黄を変えない）、周りを少し暗く（ビネット）、
 *   縁のぎざぎざを消す（SMAA。陰りの後処理はハードウェアのアンチエイリアスと一緒に使えないので）。
 * - 背景は今までの CSS と同じ放射状のグラデーションを3Dの中に描く（光のにじみが背景にも広がるように）。
 * - 床（関節と筋の動き）: 体の下にやわらかい影と、光の当たる舞台の円。
 *
 * 重い端末では、続けて描いている間の1コマの間隔を測り、段階的に軽くする（陰りを半分の細かさ → 陰りなし → 後処理なし）。
 */

/** 写真スタジオの映り込みの強さ（平均の明るさが今までの部屋の映り込みと同じくらいになるように） */
const STUDIO_INTENSITY = 0.42;

/** 品質の段階（3: 全部・2: 陰りを半分の細かさ・1: 陰りなし・0: 後処理なし） */
export type CinemaLevel = 0 | 1 | 2 | 3;

/** はじめの段階。指で触る小さな画面（スマホ）は陰りを半分の細かさから */
export function startLevel(): CinemaLevel {
  if (typeof matchMedia !== "function") return 2;
  const coarse = matchMedia("(pointer: coarse)").matches;
  return coarse && Math.min(screen.width, screen.height) < 700 ? 2 : 3;
}

export class Cinematic {
  private readonly composer: EffectComposer;
  private readonly ao: N8AOPostPass;
  private readonly bloom: BloomEffect;
  private readonly effects: EffectPass;
  private readonly smaa: EffectPass;
  private readonly backdrop: THREE.CanvasTexture;
  private readonly backdropCanvas = document.createElement("canvas");
  private floor: Floor | null = null;
  /** 写真スタジオの照明の映り込み（Poly Haven の Studio Small 09、CC0。読み込むまでは今までの部屋の映り込み） */
  private studio: THREE.Texture | null = null;
  private disposed = false;
  private level: CinemaLevel;
  /** 続けて描いている間の1コマの間隔（ms。なめらかに均す）と、測ったコマの数 */
  private gap = 16;
  private samples = 0;
  private last = 0;
  /** 段階を下げたときに呼ぶ（画面に「軽くした」などを出したいとき） */
  onLevel: ((level: CinemaLevel) => void) | null = null;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.PerspectiveCamera,
    level: CinemaLevel = startLevel(),
    /** 背景・映り込みを場面のままにし、陰りを使わない（からだの旅の「中から見る」。場面が自分で背景と陰りを描く） */
    private readonly plain = false,
  ) {
    this.level = level;
    // 半精度の絵に描けない端末（古い iPhone など）は 8 ビットの絵で（光る材質は 1 を超えないので、光のにじみの境を下げる）
    const half = renderer.extensions.has("EXT_color_buffer_half_float") || renderer.extensions.has("EXT_color_buffer_float");
    this.composer = new EffectComposer(renderer, { frameBufferType: half ? THREE.HalfFloatType : THREE.UnsignedByteType });
    this.composer.addPass(new RenderPass(scene, camera));
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    this.ao = new N8AOPostPass(scene, camera, size.x, size.y);
    const ao = this.ao.configuration;
    // 画面の上の大きさ（px）で陰りの広さを決める（心臓の模型 20cm と全身 1.8m のどちらでも同じ見え方に）
    ao.screenSpaceRadius = true;
    ao.aoRadius = 36 * Math.min(2, renderer.getPixelRatio());
    ao.distanceFalloff = 0.25;
    ao.intensity = 2.6;
    ao.color = new THREE.Color("#1a1210");
    ao.gammaCorrection = false;
    this.ao.setQualityMode("Medium");
    this.composer.addPass(this.ao);
    this.bloom = new BloomEffect({ mipmapBlur: true, luminanceThreshold: half ? 1.05 : 0.92, luminanceSmoothing: 0.25, intensity: 0.9, radius: 0.62, levels: 6 });
    const tone = new ToneMappingEffect({ mode: ToneMappingMode.NEUTRAL });
    const vignette = new VignetteEffect({ offset: 0.28, darkness: 0.42 });
    this.effects = new EffectPass(camera, this.bloom, tone, vignette);
    this.composer.addPass(this.effects);
    this.smaa = new EffectPass(camera, new SMAAEffect({ preset: SMAAPreset.HIGH }));
    this.composer.addPass(this.smaa);
    this.backdrop = new THREE.CanvasTexture(this.backdropCanvas);
    this.backdrop.colorSpace = THREE.SRGBColorSpace;
    this.apply();
    // 大きなソフトボックスの写真スタジオ（256×128 に縮めた HDR）。濡れた組織・樹脂の模型のつやに、やわらかい窓のような映り込みが入る
    if (!plain) new HDRLoader().loadAsync(`${import.meta.env.BASE_URL}env/studio_small_09.hdr`).then((texture) => {
      if (this.disposed) {
        texture.dispose();
        return;
      }
      texture.mapping = THREE.EquirectangularReflectionMapping;
      const pmrem = new THREE.PMREMGenerator(renderer);
      this.studio = pmrem.fromEquirectangular(texture).texture;
      pmrem.dispose();
      texture.dispose();
    }).catch(() => {
      // 読み込めなければ今までの部屋の映り込みのまま
    });
  }

  get quality(): CinemaLevel {
    return this.level;
  }

  /** 段階を決める（0 にすると後処理をやめ、今までどおり描く） */
  setLevel(level: CinemaLevel): void {
    if (level === this.level) return;
    this.level = level;
    this.apply();
    this.onLevel?.(level);
  }

  private apply(): void {
    this.ao.enabled = this.level >= 2;
    this.ao.configuration.halfRes = this.level === 2;
    const size = this.renderer.getSize(new THREE.Vector2());
    this.composer.setSize(size.x, size.y, false);
  }

  /** 3Dの枠の大きさ・画素の細かさが変わったら呼ぶ */
  setSize(width: number, height: number): void {
    this.composer.setSize(width, height, false);
    this.ao.configuration.aoRadius = 36 * Math.min(2, this.renderer.getPixelRatio());
    this.paintBackdrop(width, height);
  }

  /** 背景（styles.css の .stage と同じ放射状のグラデーション）を枠の縦横の比で描く */
  private paintBackdrop(width: number, height: number): void {
    const w = 192;
    const h = Math.max(8, Math.round((w * height) / Math.max(1, width)));
    const canvas = this.backdropCanvas;
    // 大きさの変わった絵は GPU の前の入れ物に入りきらず、一部だけ書きかわって横の継ぎ目が出る（⤢ で広げたとき）。入れ物から作り直す
    if (canvas.width !== w || canvas.height !== h) this.backdrop.dispose();
    canvas.width = w;
    canvas.height = h;
    const g = canvas.getContext("2d")!;
    const cx = w / 2;
    const cy = h * 0.35;
    const r = Math.hypot(Math.max(cx, w - cx), Math.max(cy, h - cy));
    const gradient = g.createRadialGradient(cx, cy, 0, cx, cy, r);
    gradient.addColorStop(0, "#4b5058");
    gradient.addColorStop(0.62, "#24272c");
    gradient.addColorStop(1, "#17191c");
    g.fillStyle = gradient;
    g.fillRect(0, 0, w, h);
    this.backdrop.needsUpdate = true;
  }

  /** 描く（段階 0 なら今までどおり）。続けて描いている間のコマの間隔で、重ければ段階を下げる */
  render(): void {
    const now = performance.now();
    if (this.last && now - this.last < 120) {
      this.gap = this.gap * 0.95 + (now - this.last) * 0.05;
      this.samples++;
      // 約2秒（120コマ）測って、平均が 40ms（25コマ/秒）より遅ければ1段下げ、測り直す
      if (this.samples > 120 && this.gap > 40 && this.level > 0) {
        this.setLevel((this.level - 1) as CinemaLevel);
        this.samples = 0;
        this.gap = 16;
      }
    }
    this.last = now;
    if (this.level === 0) {
      this.renderer.render(this.scene, this.camera);
      return;
    }
    if (this.plain) {
      this.composer.render();
      return;
    }
    const { background, environment, environmentIntensity } = this.scene;
    this.scene.background = this.backdrop;
    if (this.studio) {
      this.scene.environment = this.studio;
      this.scene.environmentIntensity = STUDIO_INTENSITY;
    }
    this.composer.render();
    this.scene.background = background;
    this.scene.environment = environment;
    this.scene.environmentIntensity = environmentIntensity;
  }

  /** 床（null で外す）。y は床の高さ、center・radius は影を落とす体の範囲（m） */
  setFloor(spec: { y: number; center: THREE.Vector3; radius: number } | null): void {
    this.floor?.dispose();
    this.floor = spec ? new Floor(this.renderer, this.scene, spec) : null;
  }

  /** 床に影を落とす部品が増えたら呼ぶ（筋の形を作ったあとなど） */
  refreshCasters(): void {
    this.floor?.casters();
  }

  dispose(): void {
    this.disposed = true;
    this.setFloor(null);
    this.composer.dispose();
    this.backdrop.dispose();
    this.studio?.dispose();
  }
}

/**
 * 床: 光の当たる舞台の円（中ほどが少し明るく、外へ背景に溶ける）と、上から当てた光のやわらかい影。
 * 影を出す光は照明には足さず（強さ 0）、影だけを床の材質（ShadowMaterial）が拾う
 */
class Floor {
  private readonly group = new THREE.Group();
  private readonly light = new THREE.DirectionalLight("#ffffff", 0);

  constructor(renderer: THREE.WebGLRenderer, private readonly scene: THREE.Scene, { y, center, radius }: { y: number; center: THREE.Vector3; radius: number }) {
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    const size = radius * 3.2;
    // 舞台の円: 中ほどが明るく外へ消える
    const disc = new THREE.Mesh(new THREE.CircleGeometry(size / 2, 64), new THREE.MeshBasicMaterial({
      map: radialTexture([[0, "rgba(160,170,182,0.30)"], [0.45, "rgba(120,128,140,0.14)"], [1, "rgba(120,128,140,0)"]]),
      transparent: true, depthWrite: false, toneMapped: false,
    }));
    disc.rotation.x = -Math.PI / 2;
    disc.position.set(center.x, y - 0.002, center.z);
    disc.renderOrder = -2;
    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.ShadowMaterial({ color: "#05070a", opacity: 0.55, depthWrite: false }));
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.set(center.x, y, center.z);
    shadow.receiveShadow = true;
    shadow.renderOrder = -1;
    this.light.castShadow = true;
    this.light.shadow.mapSize.set(1024, 1024);
    this.light.shadow.radius = 6;
    this.light.shadow.bias = -0.0005;
    this.light.shadow.normalBias = 0.01;
    const cam = this.light.shadow.camera;
    cam.left = cam.bottom = -radius * 1.4;
    cam.right = cam.top = radius * 1.4;
    cam.near = 0.1;
    cam.far = 8;
    this.light.position.set(center.x + 0.35, y + 4, center.z + 0.9);
    this.light.target.position.set(center.x, y, center.z);
    this.group.add(disc, shadow, this.light, this.light.target);
    scene.add(this.group);
    this.casters();
  }

  /** 体の部品（見えているもの）に影を落とさせる */
  casters(): void {
    this.scene.traverse((node) => {
      const mesh = node as THREE.Mesh;
      if (!mesh.isMesh || this.group.children.includes(mesh)) return;
      const material = mesh.material as THREE.Material;
      // いつも手前に描く帯・ごく薄い部品は影を落とさない（透かした骨は落とす）
      mesh.castShadow = !!material && !Array.isArray(material) && material.depthTest !== false && (!material.transparent || material.opacity > 0.3 || material.type === "MeshStandardMaterial");
    });
  }

  dispose(): void {
    this.scene.remove(this.group);
    this.group.traverse((node) => {
      const mesh = node as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.geometry.dispose();
      const material = mesh.material as THREE.MeshBasicMaterial;
      material.map?.dispose();
      material.alphaMap?.dispose();
      material.dispose();
    });
    this.light.dispose();
  }
}

/** 中心から外への放射状のグラデーションの絵（stops は [位置 0〜1, 色]） */
function radialTexture(stops: [number, string][]): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const g = canvas.getContext("2d")!;
  const gradient = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  for (const [at, color] of stops) gradient.addColorStop(at, color);
  g.fillStyle = gradient;
  g.fillRect(0, 0, 128, 128);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
