import * as THREE from "three";

/**
 * 「中から見る」の描き方（docs/からだの旅.md「描き方」）。管の壁のひだ・模様は、形の点を増やさず GPU で作る。
 * 管の形は、道の点（中心・向き・太さ・壁の種類・色）を小さな絵（テクスチャ）に入れて渡し、カメラの近くの輪だけを描く
 */

const NOISE = /* glsl */ `
float hash(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
float vnoise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
}`;

/** 道の絵を読む・管の半径を求める（壁の形の元。頂点と画素の両方で使う） */
const TUBE = /* glsl */ `
uniform sampler2D uPath;
uniform float uCount;
uniform float uTime;
uniform float uPulse;
uniform float uSqueeze;
uniform float uHero;
uniform vec4 uHoles[6];
const float PI2 = 6.2831853;
vec4 row(float q, int r) {
  float x = clamp(q / ${0.25}, 0.0, uCount - 1.001);
  int i = int(x);
  return mix(texelFetch(uPath, ivec2(i, r), 0), texelFetch(uPath, ivec2(i + 1, r), 0), x - float(i));
}
vec4 near(float q, int r) { return texelFetch(uPath, ivec2(int(clamp(q / ${0.25} + 0.5, 0.0, uCount - 1.0)), r), 0); }
${NOISE}
/** 輪のひだ: 間隔 s、とがり w、まわりのどこまで回るか cover */
float rings(float q, float th, float s, float w, float cover) {
  float h = 0.0;
  for (int k = -1; k <= 1; k++) {
    float id = floor(q / s) + float(k);
    float rnd = hash(vec3(id, 3.7, 1.3));
    float at = (id + 0.5 + 0.28 * sin(th + rnd * PI2) + (rnd - 0.5) * 0.3) * s;
    float arc = smoothstep(-cover - 0.35, -cover + 0.35, cos(th - rnd * 17.0));
    float d = (q - at) / (w * s);
    h = max(h, exp(-d * d) * arc * (0.7 + 0.5 * rnd));
  }
  return h;
}
/** 壁のもり上がり（内腔へ向かう向きが正） */
float relief(int k, float q, float th) {
  vec3 p = vec3(cos(th), sin(th), q);
  if (k == 0) return 0.05 * (vnoise(p * vec3(1.6, 1.6, 0.5)) - 0.5);
  if (k == 1) return 0.05 * cos(2.0 * th + 1.0) + 0.10 * (vnoise(p * vec3(1.5, 1.5, 0.45)) - 0.5);
  if (k == 2) {
    vec3 a = vec3(p.xy * 2.1, q * 0.42);
    float n = 1.0 - abs(2.0 * vnoise(a + 2.0 * vnoise(a * 0.7)) - 1.0);
    float m = 1.0 - abs(2.0 * vnoise(vec3(p.xy * 4.3, q * 0.9) + 7.0) - 1.0);
    return 0.17 * pow(n, 3.5) + 0.07 * pow(m, 3.0);
  }
  if (k == 3 || k == 14 || k == 15) {
    float id = floor(q / 4.6);
    float a = hash(vec3(id, 9.1, 2.0)) * PI2;
    float d = (fract(q / 4.6) - 0.5) * 4.6;
    return 0.2 * exp(-d * d * 1.6 - (1.0 - cos(th - a)) * 7.0);
  }
  if (k == 4) {
    // 食道: 食べ物の所だけ開き、後ろは縮み、前は少しゆるむ
    float d = q - uHero;
    float open = exp(-d * d / (d > 0.0 ? 5.0 : 2.2));
    float fold = pow(0.5 + 0.5 * cos(5.0 * th + 0.5 * sin(q * 0.5) + vnoise(p * 0.8) * 1.5), 1.6);
    return (1.0 - open) * (0.30 + 0.40 * fold);
  }
  if (k == 5) {
    float a = th * 10.0 + 5.0 * vnoise(vec3(p.xy * 1.2, q * 0.28)) + 1.4 * sin(q * 0.55);
    float n = pow(0.5 + 0.5 * cos(a), 2.2);
    float wave = 0.16 * exp(-pow(fract(q / 7.0 - uTime * 0.09) - 0.5, 2.0) * 60.0);
    return n * (0.10 + 0.10 * vnoise(p * vec3(1.6, 1.6, 0.5))) + wave;
  }
  if (k == 6) return 0.24 * rings(q, th, 0.85, 0.2, 0.55);
  if (k == 7) return 0.34 * rings(q, th, 0.72, 0.19, 0.75);
  if (k == 8) {
    float d = (fract(q / 9.0) - 0.55) * 9.0;
    float patch_ = exp(-d * d * 0.28) * smoothstep(0.45, 0.8, cos(th - 3.3));
    return 0.17 * rings(q, th, 1.7, 0.13, 0.35) * (1.0 - patch_) + patch_ * (0.05 + 0.09 * smoothstep(0.35, 0.7, vnoise(vec3(p.xy * 7.0, q * 4.0))));
  }
  if (k == 9) {
    // 大腸: 3本の結腸ひもの間ごとに、互い違いの半月ひだ
    float sector = floor(th / PI2 * 3.0 + 3.0);
    float phase = q / 1.9 + mod(sector, 3.0) * 0.37 + 0.06 * sin(q * 0.8 + mod(sector, 3.0));
    float d = (fract(phase) - 0.5) * 1.9;
    float side = pow(abs(sin(th * 1.5)), 0.75);
    return 0.42 * exp(-d * d * 22.0) * side + 0.07 * (1.0 - side);
  }
  if (k == 10) {
    float id = floor(q / 4.4);
    float d = (fract(q / 4.4) - 0.5) * 4.4;
    float side = mod(id, 2.0) < 0.5 ? 1.57 : -1.57;
    return 0.62 * exp(-d * d * 9.0) * smoothstep(-0.1, 0.9, cos(th - side)) + 0.05 * vnoise(p * vec3(2.0, 2.0, 0.6));
  }
  if (k == 11) {
    float d = (fract(q / 0.95) - 0.5) * 0.95;
    float back = smoothstep(0.55, 0.8, cos(th - 3.1416));
    return 0.10 * smoothstep(0.34, 0.18, abs(d)) * (1.0 - back) + 0.16 * back;
  }
  if (k == 12) return 0.14 * (vnoise(p * vec3(1.7, 1.7, 0.5)) - 0.3) + 0.24 * smoothstep(0.55, 1.0, cos(th - 3.1416));
  if (k == 13) return 0.12 * pow(0.5 + 0.5 * cos(q * 2.6 - th), 3.0);
  return 0.0;
}
/** 壁のごく細かな凹凸（光り方だけに使う） */
float micro(int k, float q, float th) {
  vec3 p = vec3(cos(th), sin(th), q);
  if (k <= 1) {
    // 内皮細胞: 流れの向きに細長い敷石
    vec2 u = vec2(th / PI2 * 26.0, q * 1.5);
    u.y += mod(floor(u.x), 2.0) * 0.5;
    vec2 f = fract(u) - 0.5;
    return 0.010 * (1.0 - smoothstep(0.25, 0.5, max(abs(f.x), abs(f.y) * 1.05)));
  }
  if (k == 7 || k == 6 || k == 8) return 0.030 * vnoise(vec3(p.xy * 15.0, q * 13.0)) + 0.012 * vnoise(vec3(p.xy * 34.0, q * 30.0));
  if (k == 5) return 0.022 * vnoise(vec3(p.xy * 9.0, q * 6.0));
  if (k == 14 || k == 15) {
    vec2 f = fract(vec2(th / PI2 * 30.0, q * 4.6)) - 0.5;
    return -0.035 * (1.0 - smoothstep(0.16, 0.3, length(f)));
  }
  return 0.012 * vnoise(vec3(p.xy * 7.0, q * 5.0));
}
/** 枝の口（外へ深くくぼむ）と、乳頭（内へもり上がる）。x: 位置・y: 角度・z: 大きさ・w: 1 口 / -1 乳頭 */
float holes(float q, float th, float r, out float dark) {
  float h = 0.0;
  dark = 0.0;
  for (int i = 0; i < 6; i++) {
    vec4 o = uHoles[i];
    if (o.w == 0.0) continue;
    float a = mod(th - o.y + 9.424778, PI2) - 3.1415927;
    float d = length(vec2(q - o.x, a * r)) / o.z;
    if (o.w > 0.0) {
      h -= 2.4 * o.z * (1.0 - smoothstep(0.72, 1.0, d));
      h += 0.05 * exp(-pow((d - 1.08) * 7.0, 2.0));
      dark = max(dark, 1.0 - smoothstep(0.55, 1.0, d));
    } else h += o.z * 0.7 * exp(-d * d * 2.4) - o.z * 0.35 * exp(-d * d * 60.0);
  }
  return h;
}
float radiusAt(int k, float base, float fade, float q, float th, out float dark) {
  float r = base * (1.0 - relief(k, q, th) * fade);
  if (k <= 1) r *= 1.0 + uPulse * 0.07 * (0.6 + 0.4 * sin(q * 0.35));
  if (k == 2) r *= 1.0 - uSqueeze * 0.24;
  // 腸の蠕動: 食べ物の後ろを縮める
  if (k >= 6 && k <= 10) { float d = q - (uHero - 2.6); r *= 1.0 - 0.22 * exp(-d * d * 0.5); }
  return r - holes(q, th, base, dark);
}`;

/** 手前から照らす光・つや・奥の暗がり（壁と細胞で同じ） */
const LIGHT = /* glsl */ `
uniform vec3 uFog;
uniform float uDim;
vec3 lit(vec3 albedo, vec3 n, vec3 p, float wet, float cavity) {
  vec3 v = -p;
  float d = length(v);
  v /= d;
  // 光はカメラの少し上から。遠いほど弱く、裏まで少し回りこむ（血や粘膜の透ける感じ）
  vec3 l = normalize(vec3(0.5, 1.1, 0.35) * min(1.0, 2.0 / d) + v);
  float nl = dot(n, l);
  float wrap = clamp((nl + 0.35) / 1.35, 0.0, 1.0);
  float fall = 1.0 / (1.0 + d * d * 0.006);
  vec3 c = albedo * (0.16 + 1.55 * wrap * wrap * fall) * cavity;
  c += albedo * albedo * vec3(1.0, 0.45, 0.4) * 0.35 * pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 2.0);
  vec3 h = normalize(l + v);
  c += vec3(1.0, 0.95, 0.9) * wet * (0.34 * pow(max(dot(n, h), 0.0), 60.0) + 0.07 * pow(max(dot(n, h), 0.0), 10.0)) * fall;
  // 光る物（glow）だけがにじむよう、照らされた面は 1 を超えさせない
  return min(c, vec3(0.92));
}
vec3 fogged(vec3 c, float d) { float f = exp(-pow(d * 0.062, 2.0)); return mix(uFog, c, f) * uDim; }
`;

const OUT = /* glsl */ `
  #include <tonemapping_fragment>
  #include <colorspace_fragment>`;

export interface Shared {
  uTime: { value: number };
  uPulse: { value: number };
  uSqueeze: { value: number };
  uHero: { value: number };
  uFog: { value: THREE.Color };
  uDim: { value: number };
}

export function sharedUniforms(): Shared {
  return { uTime: { value: 0 }, uPulse: { value: 0 }, uSqueeze: { value: 0 }, uHero: { value: 0 }, uFog: { value: new THREE.Color("#200a0a") }, uDim: { value: 1 } };
}

/** 管の壁。glass は透ける壁（毛細血管）だけ、そうでなければ透けない壁だけを描く */
export function tubeMaterial(shared: Shared, path: { uPath: { value: THREE.Texture | null }; uCount: { value: number }; uHoles: { value: THREE.Vector4[] } }, uStart: { value: number }, glass: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { ...shared, ...path, uStart } as unknown as Record<string, THREE.IUniform>,
    defines: glass ? { GLASS: 1 } : {},
    side: glass ? THREE.DoubleSide : THREE.FrontSide,
    transparent: glass,
    depthWrite: !glass,
    vertexShader: /* glsl */ `
precision highp sampler2D;
${TUBE}
uniform float uStart;
varying vec3 vView; varying vec3 vT; varying vec3 vN; varying vec3 vB; varying float vQ; varying vec2 vDir; varying float vAlpha;
void main() {
  float q = uStart + position.x;
  float th = position.y;
  vec4 c = row(q, 0), n = row(q, 1), b = row(q, 2);
  vec3 N = normalize(n.xyz), B = normalize(b.xyz);
  float dark;
  float r = radiusAt(int(near(q, 2).w + 0.5), c.w, n.w, q, th, dark);
  vec4 view = modelViewMatrix * vec4(c.xyz + r * (cos(th) * N + sin(th) * B), 1.0);
  vView = view.xyz;
  vN = normalMatrix * N; vB = normalMatrix * B; vT = normalize(cross(vN, vB));
  vQ = q; vDir = vec2(cos(th), sin(th)); vAlpha = row(q, 3).w;
  gl_Position = projectionMatrix * view;
}`,
    fragmentShader: /* glsl */ `
precision highp sampler2D;
${TUBE}
${LIGHT}
varying vec3 vView; varying vec3 vT; varying vec3 vN; varying vec3 vB; varying float vQ; varying vec2 vDir; varying float vAlpha;
float surface(int k, float base, float fade, float q, float th, out float dark) { return radiusAt(k, base, fade, q, th, dark) - micro(k, q, th) * base; }
void main() {
#ifdef GLASS
  if (vAlpha > 0.97) discard;
#else
  if (vAlpha <= 0.97) discard;
#endif
  float q = vQ, th = atan(vDir.y, vDir.x);
  float base = row(q, 0).w, fade = row(q, 1).w;
  int k = int(near(q, 2).w + 0.5);
  float dark, skip;
  float d = length(vView);
  float e = 0.012 + d * 0.0016;
  float r = surface(k, base, fade, q, th, dark);
  float dq = (surface(k, base, fade, q + e, th, skip) - r) / e;
  float da = (surface(k, base, fade, q, th + e / base, skip) - r) / e;
  vec3 R = normalize(vDir.x * vN + vDir.y * vB);
  vec3 A = normalize(-vDir.y * vN + vDir.x * vB);
  vec3 n = normalize(-R + dq * normalize(vT) + da * A);
  if (dot(n, vView) > 0.0 && k == 3) n = -n;
  vec3 color = row(q, 3).rgb;
  vec3 p = vec3(cos(th), sin(th), q);
  float h = relief(k, q, th);
  // むら・細い血管・ひだの谷の陰り
  color *= 0.86 + 0.28 * vnoise(vec3(p.xy * 2.6, q * 0.9));
  if (k >= 4 && k <= 13 || k == 2) {
    vec3 w = vec3(p.xy * 2.4, q * 1.1);
    w += 0.9 * (vnoise(w * 1.7) - 0.5);
    float vein = 1.0 - smoothstep(0.0, 0.055, abs(vnoise(w) - 0.5));
    float twig = 1.0 - smoothstep(0.0, 0.05, abs(vnoise(w * 2.7 + 5.0) - 0.5));
    color = mix(color, vec3(0.42, 0.05, 0.06), (k == 9 || k == 10 || k == 11 || k == 12 ? 0.42 : 0.2) * max(vein, twig * 0.5));
  }
  if (k <= 1) {
    vec2 u = vec2(th / PI2 * 26.0, q * 1.5);
    u.y += mod(floor(u.x), 2.0) * 0.5;
    vec2 f = (fract(u) - 0.5) * vec2(1.0, 2.0);
    color *= 1.0 - 0.13 * (1.0 - smoothstep(0.10, 0.28, length(f)));
  }
  if (k == 11) color = mix(color, vec3(0.93, 0.84, 0.78), 0.4 * smoothstep(0.03, 0.09, h));
  if (k == 7 || k == 8 || k == 6) color = mix(color, vec3(0.95, 0.62, 0.5), 0.35 * smoothstep(0.08, 0.3, h));
  if (k == 14 || k == 15) {
    vec2 f = fract(vec2(th / PI2 * 30.0, q * 4.6)) - 0.5;
    color = mix(vec3(0.30, 0.08, 0.10), color, smoothstep(0.14, 0.26, length(f)));
  }
  float cavity = mix(0.55, 1.0, smoothstep(0.0, 0.2, h / 0.34 + 0.35));
  if (k <= 1 || k == 3 || k >= 14) cavity = 1.0;
  float wet = (k >= 4 && k <= 13) ? 1.0 : 0.6;
  vec3 c = lit(color, n, vView, wet, cavity);
  c = mix(c, uFog * 0.35, dark * 0.9);
  float alpha = 1.0;
#ifdef GLASS
  float facing = abs(dot(n, normalize(vView)));
  alpha = clamp(vAlpha * 0.55 + (1.0 - facing) * 0.75, 0.0, 0.95) * smoothstep(0.97, 0.8, vAlpha * 0.999) + smoothstep(0.8, 0.97, vAlpha);
  c += color * 0.25 * pow(1.0 - facing, 2.0);
#endif
  gl_FragColor = vec4(fogged(c, d), alpha);
${OUT}
}`,
  });
}

/**
 * 細胞・粒・まわりの組織の材質（数を並べて描ける）。glow は照明に依らない明るさ、alpha は透け、rim は縁の明るさ、
 * grain は表面のざらつき。wave を渡すと、信号の光（神経）を面に足す
 */
export function cellMaterial(shared: Shared, options: { color?: string; glow?: number; alpha?: number; rim?: number; grain?: number; grainScale?: number; wet?: number; side?: THREE.Side; stripes?: number; fogFree?: boolean } = {}): THREE.ShaderMaterial {
  const { color = "#ffffff", glow = 0, alpha = 1, rim = 0, grain = 0, grainScale = 6, wet = 0.5, side = THREE.FrontSide, stripes = 0, fogFree = false } = options;
  return new THREE.ShaderMaterial({
    uniforms: {
      ...shared, uColor: { value: new THREE.Color(color) }, uGlow: { value: glow }, uAlpha: { value: alpha }, uRim: { value: rim }, uGrain: { value: new THREE.Vector2(grain, grainScale) }, uWet: { value: wet }, uStripes: { value: stripes },
    } as unknown as Record<string, THREE.IUniform>,
    side,
    transparent: alpha < 1 || rim > 0,
    depthWrite: alpha >= 1,
    defines: { ...(fogFree ? { FOG_FREE: 1 } : {}), ...(alpha < 1 || rim > 0 ? { SHEER: 1 } : {}) },
    vertexShader: /* glsl */ `
varying vec3 vView; varying vec3 vNormal; varying vec3 vTint; varying vec3 vObj;
void main() {
  vec4 p = vec4(position, 1.0);
  vec3 n = normal;
#ifdef USE_INSTANCING
  p = instanceMatrix * p;
  n = mat3(instanceMatrix) * n;
#endif
  vTint = vec3(1.0);
#ifdef USE_INSTANCING_COLOR
  vTint = instanceColor;
#endif
#ifdef USE_COLOR
  vTint *= color;
#endif
  vObj = position;
  vec4 view = modelViewMatrix * p;
  vView = view.xyz;
  vNormal = normalMatrix * n;
  gl_Position = projectionMatrix * view;
}`,
    fragmentShader: /* glsl */ `
${NOISE}
${LIGHT}
uniform vec3 uColor; uniform float uGlow; uniform float uAlpha; uniform float uRim; uniform vec2 uGrain; uniform float uWet; uniform float uStripes;
varying vec3 vView; varying vec3 vNormal; varying vec3 vTint; varying vec3 vObj;
void main() {
  // カメラのすぐ前の物は、点々に抜いて消す
  float close = smoothstep(0.35, 0.95, length(vView));
#ifndef SHEER
  if (close < 1.0 && close <= fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))))) discard;
#endif
  vec3 n = normalize(vNormal);
  if (dot(n, vView) > 0.0) n = -n;
  vec3 color = uColor * vTint;
  if (uGrain.x > 0.0) {
    float g = vnoise(vObj * uGrain.y) - 0.5;
    color *= 1.0 + g * uGrain.x;
  }
  if (uStripes > 0.0) color *= 0.72 + 0.36 * smoothstep(0.25, 0.6, abs(fract(vObj.y * uStripes) - 0.5) * 2.0);
  float facing = abs(dot(n, normalize(vView)));
  vec3 c = lit(color, n, vView, uWet, 1.0) + color * uGlow;
  float alpha = uAlpha;
#ifdef SHEER
  float edge = pow(1.0 - facing, 2.2);
  c += color * edge * uRim;
  alpha = clamp(uAlpha + edge * (0.25 + uRim * 0.4), 0.0, 1.0) * close;
#endif
#ifndef FOG_FREE
  c = fogged(c, length(vView));
#else
  c *= uDim;
#endif
  gl_FragColor = vec4(c, alpha);
${OUT}
}`,
  });
}
