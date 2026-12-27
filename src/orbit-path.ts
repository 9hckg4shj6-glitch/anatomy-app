import type { Vec3 } from "./landmarks";

/**
 * カメラが向きを変えるときの道すじ（src/viewer.ts の moveTo）。
 * 注視点から見たカメラの位置を、体の縦の軸のまわりの角（方位）と高さの角で分けて動かす。まっすぐ結ぶと、
 * 前から後ろへ移るときに注視点（体の中）を通り抜けて、どちらへ回ったのか分からなくなるため
 */
const split = (v: Readonly<Vec3>) => {
  const r = Math.hypot(...v) || 1e-9;
  return { r, turn: Math.atan2(v[0], v[2]), rise: Math.asin(Math.max(-1, Math.min(1, v[1] / r))), flat: Math.hypot(v[0], v[2]) / r };
};

/** a から b へ、短い方へ回る角（−π〜π） */
const shortest = (a: number, b: number) => {
  const d = (b - a) % (Math.PI * 2);
  return d > Math.PI ? d - Math.PI * 2 : d <= -Math.PI ? d + Math.PI * 2 : d;
};

/** from から to へ、割合 t（0〜1）だけ回り込んだ位置。距離はまっすぐ変える */
export function orbitBetween(from: Readonly<Vec3>, to: Readonly<Vec3>, t: number): Vec3 {
  const a = split(from), b = split(to);
  // ほぼ真上・真下は方位が決まらないので、もう一方の方位にそろえる
  const start = a.flat < 1e-3 ? b.turn : a.turn;
  const turn = start + shortest(start, b.flat < 1e-3 ? start : b.turn) * t;
  const rise = a.rise + (b.rise - a.rise) * t;
  const r = a.r + (b.r - a.r) * t;
  return [r * Math.cos(rise) * Math.sin(turn), r * Math.sin(rise), r * Math.cos(rise) * Math.cos(turn)];
}

/** 2つの向きの間の角（0〜π） */
export function orbitAngle(from: Readonly<Vec3>, to: Readonly<Vec3>): number {
  const dot = from[0] * to[0] + from[1] * to[1] + from[2] * to[2];
  return Math.acos(Math.max(-1, Math.min(1, dot / ((Math.hypot(...from) || 1e-9) * (Math.hypot(...to) || 1e-9)))));
}
