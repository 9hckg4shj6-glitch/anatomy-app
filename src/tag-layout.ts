/**
 * 3Dの上の名前の札（viewer の setTags）を、重ならないように置く（docs/動きの図鑑.md「品質の見直し」）。
 * 札は優先の高い順（呼んだ側が並べた順）に置き、先に置いた札・右上のボタンや向きの目印・下の字幕と重なるときは、
 * 上下左右へずらす。どこへずらしても重なるときは、重なりが一番小さい所に置き、それでも大きく重なるなら隠す。
 * ずらした札は、元の点から引き出し線を引く（呼んだ側）。ずらすときは前のフレームと同じ向きを先に試すので、動いていてもちらつかない
 */

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface TagBox {
  /** 札の点（画面の px） */
  x: number;
  y: number;
  /** 札の大きさ */
  w: number;
  h: number;
  /** 前のフレームで選んだずらし方（候補の番号） */
  last?: number;
}

export interface TagPlace {
  /** 札の中心 */
  x: number;
  y: number;
  /** 選んだずらし方（候補の番号） */
  choice: number;
  hidden: boolean;
}

const overlap = (a: Rect, b: Rect): number =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

/** 札のずらし方の候補（札の大きさに対する倍率）。0 はずらさない */
const OFFSETS: [number, number][] = [
  [0, 0], [0, -1], [0, 1], [-1, 0], [1, 0], [-1, -1], [1, -1], [-1, 1], [1, 1], [0, -2], [0, 2], [-2, 0], [2, 0],
];

/**
 * tags を順に置く。avoid は札を置かない所（ボタン・字幕など）、width・height は3Dの枠。
 * margin は札どうしのすき間（px）
 */
export function layoutTags(tags: TagBox[], avoid: Rect[], width: number, height: number, margin = 3): TagPlace[] {
  const placed: Rect[] = [];
  return tags.map((tag) => {
    const w = tag.w + margin * 2;
    const h = tag.h + margin * 2;
    let best: { x: number; y: number; choice: number; cost: number } | null = null;
    // まずずらさない所、次に前のフレームでずらした所（動いていてもずらす向きが変わらないように）、そのあとほかの所
    const order = tag.last !== undefined && tag.last > 0 ? [0, tag.last, ...OFFSETS.keys()] : [...OFFSETS.keys()];
    for (const i of order) {
      const [ox, oy] = OFFSETS[i];
      // 枠の中へ入れる
      const cx = Math.min(width - w / 2, Math.max(w / 2, tag.x + ox * (w * 0.5 + 6)));
      const cy = Math.min(height - h / 2, Math.max(h / 2, tag.y + oy * (h + 2)));
      const rect = { x: cx - w / 2, y: cy - h / 2, w, h };
      let cost = 0;
      for (const other of placed) cost += overlap(rect, other);
      for (const other of avoid) cost += overlap(rect, other) * 1.5;
      if (cost === 0) {
        best = { x: cx, y: cy, choice: i, cost };
        break;
      }
      // 少しの重なりなら、ずらさない方を好む
      cost += Math.hypot(cx - tag.x, cy - tag.y) * 0.5;
      if (!best || cost < best.cost) best = { x: cx, y: cy, choice: i, cost };
    }
    const chosen = best!;
    const hidden = chosen.cost > w * h * 0.35;
    if (!hidden) placed.push({ x: chosen.x - w / 2, y: chosen.y - h / 2, w, h });
    return { x: chosen.x, y: chosen.y, choice: chosen.choice, hidden };
  });
}

/** 札の点 (ax, ay) から札（中心 x, y・大きさ w×h）の縁までの線。短ければ null */
export function leaderLine(ax: number, ay: number, place: { x: number; y: number }, w: number, h: number): { x: number; y: number; length: number; angle: number } | null {
  const dx = ax - place.x;
  const dy = ay - place.y;
  // 点が札の中（か縁のすぐ近く）なら線は要らない
  if (Math.abs(dx) <= w / 2 + 4 && Math.abs(dy) <= h / 2 + 4) return null;
  // 札の中心から点へ向かう線が、札の縁を出る所
  const t = Math.min(Math.abs(dx) > 0 ? w / 2 / Math.abs(dx) : Infinity, Math.abs(dy) > 0 ? h / 2 / Math.abs(dy) : Infinity, 1);
  const ex = place.x + dx * t;
  const ey = place.y + dy * t;
  const length = Math.hypot(ax - ex, ay - ey);
  if (length < 6) return null;
  return { x: ax, y: ay, length, angle: Math.atan2(ey - ay, ex - ax) };
}

/**
 * 吹き出しの札（関節と筋の動きの筋の名前）: 札を物の上に重ねず、物の横の空いている側に縦1列に並べ、引き出し線で結ぶ
 * （解剖のアトラスやアプリの引き出しの見せ方。札が筋を隠さない）。
 * 札は点の高さの順に並べ、重なる分だけ上下へ押し広げる。side は前のフレームの側（-1 左・1 右）で、
 * 反対の側が 1.5 倍より広く空いたときだけ変える（動いていても列が左右に跳ねない）
 */
export function layoutCallouts(tags: TagBox[], avoid: Rect[], width: number, height: number, side: -1 | 1 | 0 = 0, gap = 6, subject?: Rect): { places: TagPlace[]; side: -1 | 1 } {
  if (!tags.length) return { places: [], side: side || -1 };
  const widest = Math.max(...tags.map((t) => t.w));
  let left = Math.min(...tags.map((t) => t.x));
  let right = Math.max(...tags.map((t) => t.x));
  // 見せている物（動く手足）の範囲があれば、その外に列を置く（列が手足に重ならない）。両側とも狭ければ点の外に
  if (subject) {
    const sLeft = Math.min(left, subject.x);
    const sRight = Math.max(right, subject.x + subject.w);
    if (sLeft > widest + 40 || width - sRight > widest + 110) {
      left = sLeft;
      right = sRight;
    }
  }
  // 右の端はボタンと向きの目印があるので、その分を除いて比べる
  const buttons = avoid.filter((r) => r.x > width * 0.6).reduce((m, r) => Math.max(m, width - r.x), 0);
  const roomLeft = left;
  const roomRight = width - right - Math.min(buttons, 72);
  let chosen: -1 | 1 = side || (roomLeft >= roomRight ? -1 : 1);
  if (chosen === -1 && roomRight > roomLeft * 1.5 && roomLeft < widest + 40) chosen = 1;
  if (chosen === 1 && roomLeft > roomRight * 1.5 && roomRight < widest + 40) chosen = -1;
  // 縦の使える範囲（上の案内・下の字幕を除く）
  let top = 6;
  let bottom = height - 6;
  for (const r of avoid) {
    if (r.y < height * 0.25 && r.x < width * 0.6) top = Math.max(top, r.y + r.h + 4);
    if (r.y > height * 0.55 && r.w > width * 0.5) bottom = Math.min(bottom, r.y - 4);
  }
  const order = tags.map((_, i) => i).sort((a, b) => tags[a].y - tags[b].y);
  const ys: number[] = new Array(tags.length);
  // 上から順に、前の札と重ならない所まで下げる
  let cursor = top;
  for (const i of order) {
    const h = tags[i].h;
    const y = Math.max(tags[i].y, cursor + h / 2);
    ys[i] = y;
    cursor = y + h / 2 + gap;
  }
  // 下へはみ出した分は、下から順に上へ戻す
  let floor = bottom;
  for (const i of [...order].reverse()) {
    const h = tags[i].h;
    if (ys[i] + h / 2 > floor) ys[i] = floor - h / 2;
    floor = ys[i] - h / 2 - gap;
  }
  const places = tags.map((t, i): TagPlace => {
    const column = chosen === -1 ? left - 36 - t.w / 2 : right + 36 + t.w / 2;
    const x = Math.min(width - t.w / 2 - (chosen === 1 ? Math.min(buttons, 72) : 4), Math.max(t.w / 2 + 4, column));
    return { x, y: Math.min(height - t.h / 2, Math.max(t.h / 2, ys[i])), choice: 0, hidden: false };
  });
  return { places, side: chosen };
}

/**
 * 左右を比べる2枚の札（神経を切る）: 見せている手足 subject のすぐ上の同じ高さに、それぞれの点の真上へ置く（引き出し線が反対側の手足を横切らない）。
 * 横に重なるときは、点の左右の順を保って両側へ広げる
 */
export function layoutPair(tags: TagBox[], avoid: Rect[], width: number, height: number, subject?: Rect, gap = 10): TagPlace[] {
  let top = 6;
  for (const r of avoid) if (r.y < height * 0.25 && r.w > width * 0.3) top = Math.max(top, r.y + r.h + 6);
  const tall = Math.max(0, ...tags.map((t) => t.h));
  let y = Math.max(top + tall / 2, Math.min(height * 0.45, (subject?.y ?? 0) - 14 - tall / 2));
  // 上に空きが無く、下のほうが空いていれば手足の下へ（スマホの低い枠で、札が手を隠さない）
  if (subject) {
    const below = height - subject.y - subject.h;
    if (subject.y - top < tall && below > Math.max(tall * 0.6, subject.y - top)) y = Math.min(height - tall / 2 - 6, subject.y + subject.h + 14 + tall / 2);
  }
  // 札と同じ高さにある右のボタンの分だけ、右の端をあける
  const right = width - avoid.filter((r) => r.x > width * 0.6 && r.y < y + tall / 2 && r.y + r.h > y - tall / 2).reduce((m, r) => Math.max(m, width - r.x), 0) - 4;
  const order = tags.map((_, i) => i).sort((a, b) => tags[a].x - tags[b].x);
  const xs = tags.map((t) => Math.min(right - t.w / 2, Math.max(4 + t.w / 2, t.x)));
  for (let k = 1; k < order.length; k++) {
    const [a, b] = [order[k - 1], order[k]];
    const need = (tags[a].w + tags[b].w) / 2 + gap - (xs[b] - xs[a]);
    if (need <= 0) continue;
    xs[a] = Math.max(4 + tags[a].w / 2, xs[a] - need / 2);
    xs[b] = Math.min(right - tags[b].w / 2, xs[a] + (tags[a].w + tags[b].w) / 2 + gap);
    xs[a] = Math.max(4 + tags[a].w / 2, Math.min(xs[a], xs[b] - (tags[a].w + tags[b].w) / 2 - gap));
  }
  return tags.map((_, i) => ({ x: xs[i], y, choice: 0, hidden: false }));
}

/** 1列に並べられる吹き出しの札の数（2〜most）。使える高さ room に収まる分だけにする（小さい画面で札どうし・上の案内に重ならないように） */
export function calloutLimit(room: number, most = 5, tag = 37, gap = 6): number {
  return Math.max(2, Math.min(most, Math.floor((room + gap) / (tag + gap))));
}

/** layoutAround のよける所の横へ出したときの choice（100 + 側 × 40 + 上下のずらしの番号） */
const AROUND = 100;
/** よける所の横での上下のずらし（札の高さ＋すき間に対する倍率） */
const SHIFTS = [0, -1, 1, -2, 2, -3, 3, -4, 4, -5, 5, -6, 6, -7, 7, -8, 8];

/** 点 (ax, ay) から (bx, by) への線のうち、四角の中を通る長さ（12 に分けて数える） */
function lengthInside(ax: number, ay: number, bx: number, by: number, rects: Rect[]): number {
  const n = 12;
  let count = 0;
  for (let k = 0; k < n; k++) {
    const t = (k + 0.5) / n;
    const x = ax + (bx - ax) * t;
    const y = ay + (by - ay) * t;
    if (rects.some((r) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h)) count++;
  }
  return (Math.hypot(bx - ax, by - ay) * count) / n;
}

/** 線分 ab と cd が交わるか（端が触れるだけのものは数えない） */
function crosses(a: [number, number], b: [number, number], c: [number, number], d: [number, number]): boolean {
  const side = (p: [number, number], q: [number, number], r: [number, number]) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
}

/**
 * 動く所をよけて札を置く（docs/動きの図鑑.md「動く所に札を置かない」。嚥下の模型）。
 * clear は札を決して置かない所（画面の px の四角。動いて見せたい所）。札は、点のそば（layoutTags と同じずらし方）か、
 * 札の高さで clear を横に切った帯の左か右の外（上下へもずらす）の中から、引き出し線が短く、線が clear の上を通る長さが短い所を選ぶ
 * （のどを横切る線を少なくする）。先に引いた線と交わる所は避ける。前のフレームと同じ所を少し好むので、点が動いても札は跳ねない。
 * 先に置いた札と大きく重なる所しか無い札・線がとても長くなる札・点がボタンや字幕の下にある札は隠す（呼んだ側が大事な順に並べる）
 */
export function layoutAround(tags: TagBox[], avoid: Rect[], clear: Rect[], width: number, height: number, margin = 3): TagPlace[] {
  const placed: Rect[] = [];
  const lines: [[number, number], [number, number]][] = [];
  const maxLine = Math.max(width, height) * 0.45;
  return tags.map((tag) => {
    const w = tag.w + margin * 2;
    const h = tag.h + margin * 2;
    if (avoid.some((r) => tag.x >= r.x && tag.x <= r.x + r.w && tag.y >= r.y && tag.y <= r.y + r.h)) return { x: tag.x, y: tag.y, choice: 0, hidden: true };
    let best: { x: number; y: number; choice: number; cost: number; overlap: number } | null = null;
    const consider = (choice: number, x: number, y: number) => {
      const cx = Math.min(width - w / 2, Math.max(w / 2, x));
      const cy = Math.min(height - h / 2, Math.max(h / 2, y));
      const rect = { x: cx - w / 2, y: cy - h / 2, w, h };
      // よける所には少しも重ねない
      if (clear.some((r) => overlap(rect, r) > 0)) return;
      let over = 0;
      for (const other of placed) over += overlap(rect, other);
      for (const other of avoid) over += overlap(rect, other) * 1.5;
      const line = Math.hypot(cx - tag.x, cy - tag.y);
      if (line > maxLine) return;
      let cost = over * 4 + line + lengthInside(tag.x, tag.y, cx, cy, clear) * 2;
      for (const [a, b] of lines) if (crosses([tag.x, tag.y], [cx, cy], a, b)) cost += 80;
      if (choice === tag.last) cost -= 24;
      if (!best || cost < best.cost) best = { x: cx, y: cy, choice, cost, overlap: over };
    };
    for (const [i, [ox, oy]] of OFFSETS.entries()) consider(i, tag.x + ox * (w * 0.5 + 6), tag.y + oy * (h + 2));
    for (const [k, shift] of SHIFTS.entries()) {
      const cy = tag.y + shift * (h + 2);
      // 札の高さの帯にかかる clear の左右の端
      const band = clear.filter((r) => r.y < cy + h / 2 + 2 && r.y + r.h > cy - h / 2 - 2);
      if (!band.length) {
        consider(AROUND + k, tag.x, cy);
        continue;
      }
      consider(AROUND + k, Math.min(...band.map((r) => r.x)) - 10 - w / 2, cy);
      consider(AROUND + 40 + k, Math.max(...band.map((r) => r.x + r.w)) + 10 + w / 2, cy);
    }
    const chosen = best as { x: number; y: number; choice: number; cost: number; overlap: number } | null;
    if (!chosen) return { x: tag.x, y: tag.y, choice: 0, hidden: true };
    const hidden = chosen.overlap > w * h * 0.2;
    if (!hidden) {
      placed.push({ x: chosen.x - w / 2, y: chosen.y - h / 2, w, h });
      lines.push([[tag.x, tag.y], [chosen.x, chosen.y]]);
    }
    return { x: chosen.x, y: chosen.y, choice: chosen.choice, hidden };
  });
}
