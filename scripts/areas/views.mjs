/**
 * 面のピンを図鑑で開いたとき（viewer.focus）に、範囲がほかの骨・器官に隠れないかを測り、隠れる部位はよく見える向きを
 * scripts/areas/views.json に書く（pack.py が content/areas.json の v に入れる）。
 *
 *   npm run dev  （別の窓で。表示されたアドレスを POINT_URL に）
 *   POINT_URL=http://localhost:5173/ PLAYWRIGHT=<playwright の node_modules> node scripts/areas/views.mjs [ID,ID…]
 *
 * 隠れ具合 = 画面の格子の点のうち「その部位だけなら見える点」に、実際の場面でもその部位が一番手前に来る割合。
 */
import { createRequire } from "node:module";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const base = process.env.POINT_URL ?? "http://localhost:5173/";
const { chromium } = createRequire(`${process.env.PLAYWRIGHT ?? process.cwd()}/`)("playwright");
const OUT = path.resolve(import.meta.dirname, "views.json");
const only = (process.argv[2] ?? "").split(",").filter(Boolean);
/** ピンに手で書いた向き（cam）のままにする部位。1周する頚や左右の管のように、全部は見えなくても、その向きが分かりやすいもの */
const KEEP = ["anatomical-neck", "optic-canal"];

const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=metal", "--enable-gpu"] });
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
await page.route("**/*", (route) => (route.request().url().startsWith(base) ? route.continue() : route.abort()));
await page.routeWebSocket(/.*/, () => {});
page.on("pageerror", (error) => console.error("pageerror", String(error)));
page.on("console", (m) => { if (m.type() === "log") console.log(m.text()); });
await page.goto(`${base}#/credits`);
await page.waitForFunction(() => !!window.viewer, null, { timeout: 60000 });
await page.waitForTimeout(1500);

const result = await page.evaluate(async ({ only, keep }) => {
  const { terms, pins } = await import("/src/content.ts");
  const { areaById, lineById, extentOf, shapeGap, loadAreas } = await import("/src/areas.ts");
  const bvh = await import("/node_modules/three-mesh-bvh/src/index.js");
  const viewer = window.viewer;
  document.querySelector(".layout").classList.remove("stage-folded");
  await new Promise((resolve) => setTimeout(resolve, 200));
  const V = viewer.camera.position.constructor;
  let patched = false;
  const list = terms.filter((t) => extentOf(t.id) && !keep.includes(t.id) && (!only.length || only.includes(t.id))).sort((a, b) => a.system.localeCompare(b.system));
  const out = [];
  for (const term of list) {
    const entry = extentOf(term.id);
    await loadAreas(term.system);
    const area = areaById(term.id) ?? lineById(term.id);
    await viewer.show({ systems: [term.system, ...(viewer.index.terms[term.id].homes ?? [])] });
    viewer.highlight([term.id], { isolate: true });
    for (const mesh of viewer.meshes.values()) {
      if (!patched) { Object.getPrototypeOf(mesh).raycast = bvh.acceleratedRaycast; patched = true; }
      if (!mesh.geometry.boundsTree) mesh.geometry.boundsTree = new bvh.MeshBVH(mesh.geometry, { indirect: true });
    }
    const own = new Set(viewer.index.terms[term.id].elements);
    const saved = entry.v;
    /** 今の向きで、部位のうち見えている割合と、画面の中の点の数 */
    const seen = () => {
      viewer.controls.update();
      viewer.camera.updateMatrixWorld();
      const rect = viewer.renderer.domElement.getBoundingClientRect();
      if (area.points) {
        // 線のピン: 線の上に 4mm おきに置いた点のうち、手前にさえぎる物が無い点の割合。
        // 骨の縁や孔のふちの線では、光線が骨の脇を抜けて奥に当たる（何にも当たらない）こともあるので、当たった所が線より 3mm 以上手前かで見る
        let ok = 0, all = 0;
        for (let i = 4; i < area.points.length; i += 4) {
          if (!area.points[i + 3]) continue;
          const a = new V(...area.points.slice(i - 4, i - 1)), b = new V(...area.points.slice(i, i + 3));
          const n = Math.max(1, Math.round(a.distanceTo(b) / 0.004));
          for (let k = 0; k < n; k++) {
            const at = a.clone().lerp(b, (k + 0.5) / n);
            const s = at.clone().project(viewer.camera);
            const x = rect.left + ((s.x + 1) / 2) * rect.width, y = rect.top + ((1 - s.y) / 2) * rect.height;
            all++;
            if (x < rect.left || y < rect.top || x > rect.right || y > rect.bottom) continue;
            const hit = viewer.pick(x, y, false);
            const eye = viewer.camera.position;
            if (!hit || eye.distanceTo(new V(...hit.point)) > eye.distanceTo(at) - 0.003) ok++;
          }
        }
        return [ok / Math.max(1, all), ok];
      }
      const c = new V(...entry.c).project(viewer.camera);
      const e = new V(...entry.c).addScaledVector(new V(1, 0, 0).applyQuaternion(viewer.camera.quaternion), entry.r).project(viewer.camera);
      const r = Math.hypot(((e.x - c.x) / 2) * rect.width, ((e.y - c.y) / 2) * rect.height);
      const cx = rect.left + ((c.x + 1) / 2) * rect.width, cy = rect.top + ((1 - c.y) / 2) * rect.height;
      let alone = 0, free = 0;
      const others = [...viewer.meshes.entries()].filter(([id]) => !own.has(id)).map(([, mesh]) => [mesh, mesh.visible]);
      const N = 9;
      const points = [];
      for (let i = -N; i <= N; i++) for (let j = -N; j <= N; j++) {
        const x = cx + (i / N) * r, y = cy + (j / N) * r;
        if (x < rect.left || y < rect.top || x > rect.right || y > rect.bottom) continue;
        const hit = viewer.pick(x, y, false);
        if (hit && own.has(hit.element) && shapeGap(area, hit.point) <= 0) free++;
        else points.push([x, y]);
      }
      for (const [mesh] of others) mesh.visible = false;
      for (const [x, y] of points) {
        const hit = viewer.pick(x, y, false);
        if (hit && own.has(hit.element) && shapeGap(area, hit.point) <= 0) alone++;
      }
      for (const [mesh, v] of others) mesh.visible = v;
      return [free / Math.max(1, free + alone), free];
    };
    delete entry.v;
    viewer.focus(term.id, 3.2, false);
    const [now, dots] = seen();
    const row = { id: term.id, now, dots };
    if (area.points ? now < 0.6 : now < 0.8 || dots < 25) {
      let best = null;
      const p = pins[term.id];
      const wish = new V(...(p.cam ?? p.n ?? p.v ?? entry.f ?? [0, 0, 1])).normalize();
      for (let a = 0; a < 360; a += 30) for (const y of [-0.55, -0.2, 0.15, 0.5, 0.8]) {
        const d = [Math.sin((a * Math.PI) / 180), y, Math.cos((a * Math.PI) / 180)];
        entry.v = d;
        viewer.focus(term.id, 3.2, false);
        const [part, many] = seen();
        // よく見えて広く、今の向きから離れすぎないもの
        const score = part * Math.sqrt(many) * (1 + 0.25 * new V(...d).normalize().dot(wish));
        if (!best || score > best.score) best = { score, v: d.map((n) => Math.round(n * 100) / 100), part, many };
      }
      Object.assign(row, { best });
    }
    if (saved) entry.v = saved; else delete entry.v;
    out.push(row);
  }
  return out;
}, { only, keep: KEEP });
await browser.close();
const views = only.length && existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : {};
for (const id of KEEP) delete views[id];
for (const { id, now, dots, best } of result) {
  delete views[id];
  if (!best) continue;
  const better = best.part * Math.sqrt(best.many) > 1.25 * now * Math.sqrt(dots);
  console.log(`${id}: 見える ${Math.round(now * 100)}%（${dots}点）→ ${JSON.stringify(best.v)} ${Math.round(best.part * 100)}%（${best.many}点）${better ? "" : " 変えない"}`);
  if (better) views[id] = best.v;
}
writeFileSync(OUT, `${JSON.stringify(Object.fromEntries(Object.entries(views).sort()), null, 1)}\n`);
console.log(`${result.length}件を測り、${Object.keys(views).length}件に向きを決めた`);
