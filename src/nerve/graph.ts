/**
 * 神経の3Dの部品（いくつもの管の面）を1つのつながりにして、根元（脳・脊髄の側）からの道のりと、切ったときに先の側になる所を求める。
 * 部品どうしは面が離れていることがあるので、いちばん近い点で橋をかける。Three.js に依らない計算（tests/nerve-exam.test.ts で確かめる）
 */
export interface GraphPart {
  element: string;
  position: ArrayLike<number>;
  normal: ArrayLike<number>;
  index: ArrayLike<number>;
  /** 切る神経の部品か（根元・先の側に添えた神経は false） */
  own: boolean;
}
export interface NerveGraph {
  position: Float32Array;
  normal: Float32Array;
  index: Uint32Array;
  /** 頂点ごとの、根元からの道のり（m） */
  dist: Float32Array;
  /** 頂点ごとに、切ると信号が来なくなる所は 1 */
  dead: Float32Array;
  own: Float32Array;
  /** 切る所の、根元からの道のり（m） */
  cutDist: number;
  /** 部品ごとの頂点の範囲 */
  ranges: { element: string; from: number; to: number }[];
}
type P3 = [number, number, number];

/** parts をつなぐ。root は根元の目安の点。cut は切る点（無ければ切らない）と、切ってよい部品（枝だけを切るとき） */
export function buildGraph(parts: GraphPart[], root: P3): { graph: NerveGraph; cutAt: (point: P3, only?: Set<string>) => number } {
  const count = parts.reduce((sum, part) => sum + part.position.length / 3, 0);
  const position = new Float32Array(count * 3), normal = new Float32Array(count * 3), own = new Float32Array(count);
  const index = new Uint32Array(parts.reduce((sum, part) => sum + part.index.length, 0));
  const ranges: NerveGraph["ranges"] = [];
  let v = 0, f = 0;
  for (const part of parts) {
    position.set(part.position, v * 3);
    normal.set(part.normal, v * 3);
    for (let i = 0; i < part.index.length; i++) index[f + i] = part.index[i] + v;
    f += part.index.length;
    const to = v + part.position.length / 3;
    own.fill(part.own ? 1 : 0, v, to);
    ranges.push({ element: part.element, from: v, to });
    v = to;
  }
  // 同じ所の頂点（面の継ぎ目）を1つの節に
  const node = new Uint32Array(count);
  const nodeAt: number[] = [];
  const seen = new Map<string, number>();
  for (let i = 0; i < count; i++) {
    const key = `${Math.round(position[i * 3] * 5e3)},${Math.round(position[i * 3 + 1] * 5e3)},${Math.round(position[i * 3 + 2] * 5e3)}`;
    let n = seen.get(key);
    if (n === undefined) {
      n = nodeAt.length;
      nodeAt.push(i);
      seen.set(key, n);
    }
    node[i] = n;
  }
  const N = nodeAt.length;
  const at = (n: number): P3 => { const i = nodeAt[n] * 3; return [position[i], position[i + 1], position[i + 2]]; };
  const gap = (a: number, b: number) => { const i = nodeAt[a] * 3, j = nodeAt[b] * 3; return Math.hypot(position[i] - position[j], position[i + 1] - position[j + 1], position[i + 2] - position[j + 2]); };
  const near: number[][] = Array.from({ length: N }, () => []);
  const link = (a: number, b: number) => {
    if (a === b || near[a].includes(b)) return;
    near[a].push(b);
    near[b].push(a);
  };
  for (let i = 0; i < index.length; i += 3) {
    const [a, b, c] = [node[index[i]], node[index[i + 1]], node[index[i + 2]]];
    link(a, b); link(b, c); link(c, a);
  }
  // ひとつながりの面ごとに番号を付け、近い順に橋をかけて全部をつなぐ
  const group = new Int32Array(N).fill(-1);
  const groups: number[][] = [];
  for (let n = 0; n < N; n++) {
    if (group[n] >= 0) continue;
    const members = [n];
    group[n] = groups.length;
    for (let k = 0; k < members.length; k++) for (const m of near[members[k]]) if (group[m] < 0) { group[m] = groups.length; members.push(m); }
    groups.push(members);
  }
  const sample = groups.map((members) => { const step = Math.max(1, Math.floor(members.length / 160)); return members.filter((_, k) => k % step === 0); });
  const closest = (from: number, to: number[]) => { let best = to[0], d = Infinity; for (const m of to) { const g = gap(from, m); if (g < d) { d = g; best = m; } } return best; };
  const bridges: { a: number; b: number; d: number }[] = [];
  for (let i = 0; i < groups.length; i++) for (let j = i + 1; j < groups.length; j++) {
    let best = { a: sample[i][0], b: sample[j][0], d: Infinity };
    for (const a of sample[i]) for (const b of sample[j]) { const d = gap(a, b); if (d < best.d) best = { a, b, d }; }
    // 粗く選んだ所から、全部の点で寄せる
    for (let k = 0; k < 2; k++) { best.b = closest(best.a, groups[j]); best.a = closest(best.b, groups[i]); }
    bridges.push({ ...best, d: gap(best.a, best.b) });
  }
  bridges.sort((a, b) => a.d - b.d);
  const parent = groups.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (const { a, b } of bridges) {
    const [x, y] = [find(group[a]), find(group[b])];
    if (x === y) continue;
    parent[x] = y;
    link(a, b);
  }
  // 根元からの道のり
  let start = 0, bestRoot = Infinity;
  for (let n = 0; n < N; n++) { const [x, y, z] = at(n); const d = Math.hypot(x - root[0], y - root[1], z - root[2]); if (d < bestRoot) { bestRoot = d; start = n; } }
  const walk = (blocked: (n: number) => boolean): Float64Array => {
    const out = new Float64Array(N).fill(Infinity);
    const heap: [number, number][] = [];
    const push = (d: number, n: number) => { heap.push([d, n]); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
    const pop = () => { const top = heap[0], last = heap.pop()!; if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
    if (blocked(start)) return out;
    out[start] = 0;
    push(0, start);
    while (heap.length) {
      const [d, n] = pop();
      if (d > out[n]) continue;
      for (const m of near[n]) {
        if (blocked(m)) continue;
        const e = d + gap(n, m);
        if (e < out[m]) { out[m] = e; push(e, m); }
      }
    }
    return out;
  };
  const whole = walk(() => false);
  const graph: NerveGraph = { position, normal, index, own, ranges, cutDist: 0, dist: Float32Array.from(node, (n) => whole[n]), dead: new Float32Array(count) };

  /** point で切る: まわりの点を取り除いて、根元から届かなくなる所を dead に。すき間の半径（m）を返す */
  const cutAt = (point: P3, only?: Set<string>): number => {
    const allowed = new Uint8Array(N).fill(only ? 0 : 1);
    if (only) for (const { element, from, to } of ranges) if (only.has(element)) for (let i = from; i < to; i++) allowed[node[i]] = 1;
    const away = Float64Array.from({ length: N }, (_, n) => { const [x, y, z] = at(n); return Math.hypot(x - point[0], y - point[1], z - point[2]); });
    let c = 0;
    for (let n = 1; n < N; n++) if (allowed[n] && (!allowed[c] || away[n] < away[c])) c = n;
    graph.cutDist = whole[c];
    for (let radius = 0.0025; ; radius += 0.0015) {
      const block = (n: number) => !!allowed[n] && away[n] < radius;
      const after = walk(block);
      // 切った所より先だけを数える（すき間のすぐ手前の点は残す）
      let dead = 0;
      for (let n = 0; n < N; n++) if (after[n] === Infinity && !block(n)) dead++;
      if (dead > 30 || radius > 0.02) {
        for (let i = 0; i < count; i++) {
          const n = node[i];
          graph.dead[i] = after[n] === Infinity && (!block(n) || whole[n] >= graph.cutDist - 0.001) ? 1 : 0;
        }
        return radius;
      }
    }
  };
  return { graph, cutAt };
}

/** 点（筋の真ん中）へ行く神経の先: 切った先の側でいちばん近い所までの、切り口からの道のり（m）＋そこから点までのまっすぐの長さ */
export function reachOf(graph: NerveGraph, point: P3): { along: number; gap: number } | null {
  let best: { along: number; gap: number } | null = null;
  for (let i = 0; i < graph.dead.length; i++) {
    if (!graph.dead[i]) continue;
    const gap = Math.hypot(graph.position[i * 3] - point[0], graph.position[i * 3 + 1] - point[1], graph.position[i * 3 + 2] - point[2]);
    if (!best || gap < best.gap) best = { along: Math.max(0, graph.dist[i] - graph.cutDist), gap };
  }
  return best;
}
