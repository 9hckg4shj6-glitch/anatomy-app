// 2つの骨（部品の集まり）の面の間のすき間（m）を測る。A の点ごとに B のいちばん近い点を格子で探し、
// B の面の向き（法線）でその点が B の外か内かを決める（内なら負＝めり込み）。
// 返り値: min（いちばん小さい符号つき距離）、contact（近い 40 点の平均）、inside（めり込んだ点の数）
const CELL = 0.006;
const key = (x, y, z) => `${Math.floor(x / CELL)},${Math.floor(y / CELL)},${Math.floor(z / CELL)}`;

export function grid(meshes) {
  const cells = new Map();
  for (const m of meshes) {
    const p = m.positions, n = m.normals;
    for (let i = 0; i < p.length; i += 3) {
      const k = key(p[i], p[i + 1], p[i + 2]);
      let list = cells.get(k);
      if (!list) cells.set(k, (list = []));
      list.push([p[i], p[i + 1], p[i + 2], n ? n[i] : 0, n ? n[i + 1] : 0, n ? n[i + 2] : 0]);
    }
  }
  return cells;
}

/** 面の法線（無ければ三角形から作る） */
export function withNormals(mesh) {
  if (mesh.normals && mesh.normals.length === mesh.positions.length) return mesh;
  const p = mesh.positions, idx = mesh.indices, n = new Float32Array(p.length);
  for (let t = 0; t < idx.length; t += 3) {
    const [a, b, c] = [idx[t] * 3, idx[t + 1] * 3, idx[t + 2] * 3];
    const e1 = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]], e2 = [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]];
    const f = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    for (const v of [a, b, c]) for (let k = 0; k < 3; k++) n[v + k] += f[k];
  }
  for (let i = 0; i < n.length; i += 3) {
    const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1;
    n[i] /= l; n[i + 1] /= l; n[i + 2] /= l;
  }
  return { ...mesh, normals: n };
}

export function gap(aMeshes, bMeshes, reach = 0.02) {
  const cells = grid(bMeshes.map(withNormals));
  const R = Math.ceil(reach / CELL);
  const found = [];
  let inside = 0;
  for (const m of aMeshes) {
    const p = m.positions;
    for (let i = 0; i < p.length; i += 3) {
      const [x, y, z] = [p[i], p[i + 1], p[i + 2]];
      const [cx, cy, cz] = [Math.floor(x / CELL), Math.floor(y / CELL), Math.floor(z / CELL)];
      let best = null, bd = reach * reach;
      for (let dx = -R; dx <= R; dx++) for (let dy = -R; dy <= R; dy++) for (let dz = -R; dz <= R; dz++) {
        const list = cells.get(`${cx + dx},${cy + dy},${cz + dz}`);
        if (!list) continue;
        for (const q of list) {
          const d = (q[0] - x) ** 2 + (q[1] - y) ** 2 + (q[2] - z) ** 2;
          if (d < bd) { bd = d; best = q; }
        }
      }
      if (!best) continue;
      const s = (x - best[0]) * best[3] + (y - best[1]) * best[4] + (z - best[2]) * best[5];
      const d = Math.sqrt(bd) * (s < 0 ? -1 : 1);
      if (d < -0.0015) inside++;
      found.push(d);
    }
  }
  if (!found.length) return { min: Infinity, contact: Infinity, inside: 0 };
  found.sort((a, b) => a - b);
  const near = found.slice(0, 40);
  return { min: found[0], contact: near.reduce((s, v) => s + v, 0) / near.length, inside };
}
