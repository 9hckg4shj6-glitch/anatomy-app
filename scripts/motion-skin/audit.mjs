// 関節と筋の動きの筋の形の崩れを、実際のアプリの3Dで測る:
//   node scripts/motion-skin/audit.mjs <出力.json> [動きID …]（書かなければ全部。SHARD=1/3 で分けて並べて走らせる）
//   node scripts/motion-skin/audit.mjs --report <出力.json …> [--base <前の出力.json …>]
// - めり込み deep: 筋の点が、動かす前より 3mm 以上深く骨の中に入った割合（%）と、いちばん深い所（mm）
// - 浮き lift: 動かす前に骨から 20mm 以内にあった点が、その骨（起始から停止までの間の骨）から離れた分の平均（mm）
// - 伸び tear: 三角形の辺が動かす前の 2.2 倍より長くなった割合（%。面が引きちぎれて見える所）
// - 時間 ms: 1コマの筋の形の計算
import { readFileSync, writeFileSync } from "node:fs";

const args = process.argv.slice(2);
if (args[0] === "--report") {
  const split = args.indexOf("--base");
  const read = (files) => new Map(files.flatMap((f) => JSON.parse(readFileSync(f, "utf8"))).map((r) => [`${r.motion} ${r.term} ${r.element}`, r]));
  const now = read(args.slice(1, split < 0 ? undefined : split));
  const base = split < 0 ? null : read(args.slice(split + 1));
  const mean = (rows, key) => rows.reduce((s, r) => s + r[key], 0) / Math.max(1, rows.length);
  const line = (rows) => `めり込み ${mean(rows, "deep").toFixed(2)}%（最大 ${Math.max(...rows.map((r) => r.deepMax)).toFixed(0)}mm） 浮き ${mean(rows, "lift").toFixed(2)}mm 伸び ${mean(rows, "tear").toFixed(2)}%`;
  console.log(`全体 ${now.size}形: ${line([...now.values()])}`);
  if (base) console.log(`　前 ${base.size}形: ${line([...base.values()])}`);
  const score = (r) => r.deep * 1.5 + r.lift / 2 + r.tear * 2;
  const rows = [...now].sort((a, b) => score(b[1]) - score(a[1])).slice(0, Number(process.env.TOP ?? 40));
  const cell = (r, b, key, n) => `${r[key].toFixed(n)}${b ? `(${b[key].toFixed(n)})` : ""}`.padEnd(12);
  for (const [id, r] of rows) {
    const b = base?.get(id);
    console.log(`${r.motion.padEnd(15)} ${r.term.padEnd(38)} めり込み% ${cell(r, b, "deep", 1)} 最深mm ${cell(r, b, "deepMax", 0)} 浮きmm ${cell(r, b, "lift", 1)} 伸び% ${cell(r, b, "tear", 1)} ${r.bone ?? ""}`);
  }
  process.exit(0);
}

const { MOTIONS, openApp } = await import("./browser.mjs");
const [out, ...ids] = args;
const [part, parts] = (process.env.SHARD ?? "1/1").split("/").map(Number);
const motions = (ids.length ? ids : MOTIONS).filter((_, i) => i % parts === part - 1);
const { browser, page, open } = await openApp({ width: 500, height: 500 });
const rows = [];
for (const motion of motions) {
  await open(motion);
  rows.push(...await page.evaluate(async (id) => {
    const { loadJointMotion, scenePose, leanAt, bodyAt } = await import("/src/joint-motions.ts");
    const { sceneOf } = await import("/src/joint-scenes.ts");
    const { MeshBVH } = await import("/node_modules/three-mesh-bvh/src/index.js");
    const viewer = window.__viewer;
    viewer.onTick = null;
    const data = await loadJointMotion(id);
    const kinetic = viewer.kinetic;
    const Matrix4 = kinetic.root.constructor;
    const Vector3 = kinetic.hips.constructor;
    const bones = [...viewer.meshes].filter(([el, m]) => m.userData.system === "skeletal" && m.visible && !el.startsWith("BI_")).map(([el, mesh]) => {
      let node = mesh;
      while (node.parent && node.parent !== viewer.scene) node = node.parent;
      mesh.geometry.computeBoundingBox();
      return { el, mesh, node, bvh: null };
    });
    const local = (bone) => new Matrix4().copy(bone.node.matrixWorld).invert().multiply(bone.mesh.matrixWorld);
    for (const bone of bones) {
      bone.node.updateMatrixWorld(true);
      bone.rest = viewer.motion.meshes.has(bone.mesh) ? bone.mesh.userData.rest.clone() : local(bone);
      bone.scale = new Vector3().setFromMatrixScale(bone.rest).x;
    }
    const a = new Vector3(), b = new Vector3(), c = new Vector3(), n = new Vector3(), p = new Vector3(), q = new Vector3();
    /** 骨の面までの符号つきの距離（m。負は中）。50mm より遠ければ null */
    const signed = (bone, v) => {
      const g = bone.mesh.geometry;
      if (!bone.bvh) {
        bone.geometry = g.index ? g.clone() : g;
        bone.bvh = new MeshBVH(bone.geometry, { maxLeafTris: 8 });
      }
      const hit = bone.bvh.closestPointToPoint(v, {}, 0, 0.05 / bone.scale);
      if (!hit) return null;
      const pos = bone.geometry.getAttribute("position"), ix = bone.geometry.index;
      const f = hit.faceIndex * 3;
      a.fromBufferAttribute(pos, ix ? ix.getX(f) : f); b.fromBufferAttribute(pos, ix ? ix.getX(f + 1) : f + 1); c.fromBufferAttribute(pos, ix ? ix.getX(f + 2) : f + 2);
      n.copy(b).sub(a).cross(q.copy(c).sub(a));
      return (n.dot(q.copy(v).sub(hit.point)) < 0 ? -1 : 1) * hit.distance * bone.scale;
    };
    const signedAt = (bone, inverse, x, y, z, margin) => {
      p.set(x, y, z).applyMatrix4(inverse);
      const { min, max } = bone.mesh.geometry.boundingBox, m = margin / bone.scale;
      if (p.x < min.x - m || p.y < min.y - m || p.z < min.z - m || p.x > max.x + m || p.y > max.y + m || p.z > max.z + m) return null;
      return signed(bone, p);
    };
    const skins = kinetic.skins.map((skin) => {
      const rest = skin.mesh.geometry.getAttribute("surfaceRest").array;
      const count = rest.length / 3;
      const step = Math.max(1, Math.round(count / 900));
      const index = skin.mesh.geometry.index.array;
      const edges = [];
      const estep = Math.max(1, Math.floor(index.length / 3 / 3000));
      for (let t = 0; t < index.length; t += 3 * estep) for (const [i, j] of [[index[t], index[t + 1]], [index[t + 1], index[t + 2]]]) {
        const d = Math.hypot(rest[3 * i] - rest[3 * j], rest[3 * i + 1] - rest[3 * j + 1], rest[3 * i + 2] - rest[3 * j + 2]);
        if (d > 5e-4) edges.push([i, j, d]);
      }
      const points = [];
      for (let i = 0; i < count; i += step) points.push(i);
      return { skin, rest, points, edges, restDepth: new Map(), deep: 0, deepMax: 0, bone: null, lift: 0, lifted: 0, tear: 0, looked: 0 };
    });
    /** 動かす前の、点ごとの骨までの距離 */
    const restOf = (s, bone) => {
      let hit = s.restDepth.get(bone.el);
      if (!hit) {
        bone.restInverse ??= bone.rest.clone().invert();
        hit = s.points.map((i) => signedAt(bone, bone.restInverse, s.rest[3 * i], s.rest[3 * i + 1], s.rest[3 * i + 2], 0.02));
        s.restDepth.set(bone.el, hit);
      }
      return hit;
    };
    const US = [0, 0.12, 0.25, 0.37, 0.5, 0.62, 0.75, 0.87];
    let ms = 0;
    for (const u of US) {
      viewer.poseKinetic(scenePose(data, sceneOf(id), u), {}, leanAt(data, u), bodyAt(data, u) ?? undefined);
      for (const skin of kinetic.skins) skin.posed = ""; // 全部を計算し直させる（半分ずつにしない）
      const t0 = performance.now();
      viewer.poseSkins(kinetic.angles);
      ms += performance.now() - t0;
      for (const bone of bones) {
        bone.node.updateMatrixWorld(true);
        bone.inverse = local(bone).invert();
      }
      for (const s of skins) {
        if (!s.skin.mesh.visible) continue;
        const now = s.skin.position.array;
        const ends = s.skin.paths.flatMap((path) => [path[0].joints, path[path.length - 1].joints]);
        const shared = ends[0].filter((_, k) => ends.every((e) => e.slice(0, k + 1).join() === ends[0].slice(0, k + 1).join())).length;
        s.looked++;
        let deep = 0, lift = 0, lifted = 0;
        const worst = new Float32Array(s.points.length);
        for (const bone of bones) {
          let near = null;
          // 起始の骨から停止の骨までの間にある骨（上腕二頭筋なら肩甲骨・上腕骨・橈骨）
          const ids = viewer.motion.meshes.get(bone.mesh) ?? [];
          const own = ids.length >= shared && ends.some((e) => ids.every((id, k) => e[k] === id));
          for (let k = 0; k < s.points.length; k++) {
            const i = s.points[k];
            const d = signedAt(bone, bone.inverse, now[3 * i], now[3 * i + 1], now[3 * i + 2], 0);
            if (d !== null && d < -0.003) {
              near ??= restOf(s, bone);
              const more = -d - Math.max(0, -(near[k] ?? 0));
              if (more > 0.003 && more > worst[k]) {
                worst[k] = more;
                if (more * 1000 > s.deepMax) { s.deepMax = more * 1000; s.bone = `${bone.el} ${viewer.index?.elements?.[bone.el]?.name ?? ""}`; }
              }
            }
            if (own) {
              near ??= restOf(s, bone);
              if (near[k] !== null && near[k] < 0.02) {
                const far = signedAt(bone, bone.inverse, now[3 * i], now[3 * i + 1], now[3 * i + 2], 0.05);
                lift += Math.max(0, (far ?? 0.05) - Math.max(0, near[k])) * 1000;
                lifted++;
              }
            }
          }
        }
        for (const w of worst) if (w) deep++;
        s.deep += (100 * deep) / s.points.length;
        if (lifted) s.lift += lift / lifted;
        let tear = 0;
        for (const [i, j, d] of s.edges) if (Math.hypot(now[3 * i] - now[3 * j], now[3 * i + 1] - now[3 * j + 1], now[3 * i + 2] - now[3 * j + 2]) > 2.2 * d) tear++;
        s.tear += (100 * tear) / Math.max(1, s.edges.length);
      }
    }
    return skins.map((s) => ({ motion: id, term: s.skin.term, element: s.skin.mesh.name.slice(8), count: s.rest.length / 3, deep: s.deep / US.length, deepMax: s.deepMax, bone: s.bone, lift: s.lift / US.length, tear: s.tear / US.length, ms: ms / US.length }));
  }, motion));
  console.log(motion, rows.filter((r) => r.motion === motion).length, "形", rows.at(-1)?.ms.toFixed(1), "ms");
}
writeFileSync(out, JSON.stringify(rows));
await browser.close();
