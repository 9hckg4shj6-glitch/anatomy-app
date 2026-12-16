/**
 * 骨学の学習（#/osteology）で、目印がどの向きから押しやすいかを数える。docs/骨学の学習.md「向きを決める」。
 *
 *   npm run dev  （別の窓で。表示されたアドレスを OST_URL に）
 *   OST_URL=http://localhost:5173/ PLAYWRIGHT=<playwright の node_modules> node scripts/osteology-views.mjs <骨の語ID|授業ID>… [--near 語ID,…] [--shots <出力フォルダ>]
 *
 * 授業と同じ映し方（src/osteology/scene.ts の osteologyStage。この骨だけ・右の1本）・スマホの大きさ（390×664）で、
 * VIEW_DIRECTIONS の10の向きから映し、目印のまわりに格子状にアプリのタップ判定（viewer.pick と hitsPin。授業の judgeTap と同じ）を当てて、
 * 正解になる面（画素²）を数える。骨の語ID を渡すとその骨の部位すべて、授業ID を渡すとその授業の確認の問題の向き（view と practiceViews）を確かめ、
 * （カメラを動かさずに切りかえるため、動きを減らす設定で開く）押せる面が MIN（20×20 画素）より狭い向きを「× 狭い」と出す（終了コード 1）。
 * --shots を付けると、授業の節ごとの3D（光らせた所）と確認の問題の向きの画像を書く（目で確かめる用。リポジトリには入れない）。
 * playwright はこのアプリの依存に入れていないので、npx などで入れた所を PLAYWRIGHT で渡す（scripts/point-views.mjs と同じ）。
 */
import { createRequire } from "node:module";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";

const base = process.env.OST_URL ?? "http://localhost:5173/";
const require = createRequire(`${process.env.PLAYWRIGHT ?? process.cwd()}/`);
const { chromium } = require("playwright");
const ROOT = path.resolve(import.meta.dirname, "..");
const args = process.argv.slice(2);
const shotsAt = args.indexOf("--shots");
const shots = shotsAt >= 0 ? path.resolve(args[shotsAt + 1]) : null;
const nearAt = args.indexOf("--near");
/** 骨の語ID で測るときに寄せる語（--near id,id。授業の closeUp と同じ） */
const near = nearAt >= 0 ? args[nearAt + 1].split(",") : null;
const names = args.filter((arg, i) => !arg.startsWith("--") && (shotsAt < 0 || i !== shotsAt + 1) && (nearAt < 0 || i !== nearAt + 1));
/** 押せる面がこれより狭い向きは出題に使わない（20×20 画素） */
const MIN = 400;

const index = JSON.parse(readFileSync(path.join(ROOT, "content/osteology/index.json"), "utf8"));
const lessons = names.flatMap((name) => {
  const entry = index.lessons.find((e) => e.id === name);
  return entry ? [JSON.parse(readFileSync(path.join(ROOT, `content/osteology/${entry.file}.json`), "utf8"))] : [];
});
const bones = names.filter((name) => !lessons.some((lesson) => lesson.id === name));

const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const context = await browser.newContext({ viewport: { width: 390, height: 664 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, locale: "ja-JP", reducedMotion: "reduce" });
await context.route("**/*", (route) => (route.request().url().startsWith(base) ? route.continue() : route.abort()));
await context.routeWebSocket(/.*/, () => {});
const page = await context.newPage();
page.on("pageerror", (error) => console.error("pageerror", String(error)));
// 授業の画面と同じ3Dの大きさにする（入口は3Dをたたむので、授業を開く）
await page.goto(`${base}#/osteology/lesson/scapula-basics`);
await page.waitForFunction(() => !!window.viewer, null, { timeout: 120000 });
await page.waitForTimeout(4000);

await page.evaluate(async () => {
  const { osteologyStage } = await import("/src/osteology/scene.ts");
  const { pins } = await import("/src/content.ts");
  const { judgeTap } = await import("/src/osteology/answer.ts");
  const viewer = window.viewer;
  const bvh = await import("/node_modules/three-mesh-bvh/src/index.js");
  let patched = false;
  const accelerate = () => {
    for (const mesh of viewer.meshes.values()) {
      if (!patched) { Object.getPrototypeOf(mesh).raycast = bvh.acceleratedRaycast; patched = true; }
      if (!mesh.geometry.boundsTree) mesh.geometry.boundsTree = new bvh.MeshBVH(mesh.geometry, { indirect: true });
    }
  };
  const noop = () => {};
  const frames = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const ctx = { viewer, index: viewer.index, signal: new AbortController().signal, panel: document.createElement("div"), tools: document.createElement("div"), hint: noop, fold: noop, expand: noop, guard: noop, stay: noop };
  const V = viewer.camera.position.constructor;
  /** その骨を授業と同じに映して、targetId の押せる面（画素²。授業と同じ judgeTap で正解になる所） */
  window.__ostScore = async (boneId, targetId, view, closeUp = null, facing = false) => {
    const stage = osteologyStage(ctx, boneId, []);
    // 問題の間は見る範囲のボタンが無い（3Dの下を覆わない）
    viewer.setFrameInset(0);
    await stage.apply({ scope: "single", view, glow: [], closeUp }, true);
    accelerate();
    viewer.controls.update();
    await new Promise((resolve) => setTimeout(resolve, 50));
    await frames();
    viewer.camera.updateMatrixWorld();
    const rect = viewer.renderer.domElement.getBoundingClientRect();
    const bone = viewer.index.terms[boneId]?.elements ?? [];
    const pin = pins[targetId];
    const centers = pin.region ? [pin.region.c] : pin.at;
    const r = (pin.region ? pin.region.r : pin.r) + 0.01;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const c of centers) for (const dx of [-r, r]) for (const dy of [-r, r]) for (const dz of [-r, r]) {
      const s = new V(c[0] + dx, c[1] + dy, c[2] + dz).project(viewer.camera);
      const sx = rect.left + ((s.x + 1) / 2) * rect.width, sy = rect.top + ((1 - s.y) / 2) * rect.height;
      x0 = Math.min(x0, sx); x1 = Math.max(x1, sx); y0 = Math.min(y0, sy); y1 = Math.max(y1, sy);
    }
    x0 = Math.max(rect.left, x0); y0 = Math.max(rect.top, y0); x1 = Math.min(rect.right, x1); y1 = Math.min(rect.bottom, y1);
    if (!(x1 > x0 && y1 > y0)) return { px: 0, size: [rect.width, rect.height] };
    const step = 2;
    let hits = 0;
    for (let y = y0 + 1; y < y1; y += step) for (let x = x0 + 1; x < x1; x += step) {
      const hit = viewer.pick(x, y, false);
      if (hit && viewer.sideOf(hit.element) === -1 && judgeTap(hit, targetId, bone, [], facing).kind === "correct") hits++;
    }
    return { px: hits * step * step, size: [Math.round(rect.width), Math.round(rect.height)] };
  };
  /** 授業の画面と同じに映す。tools なら見る範囲のボタンが下を覆う（授業の見る節。src/ui/osteology-lesson.ts の scopeTools） */
  window.__ostShow = async (boneId, state, neighbors = [], tools = false) => {
    const stage = osteologyStage(ctx, boneId, neighbors);
    const box = document.getElementById("stage").getBoundingClientRect();
    const chips = document.getElementById("stage-tools").getBoundingClientRect();
    viewer.setFrameInset(tools && chips.height > 0 ? box.bottom - chips.top : 0);
    await stage.apply(state, true);
    await new Promise((resolve) => setTimeout(resolve, 300));
    await frames();
  };
  window.__ostParts = async (boneId) => {
    const { terms } = await import("/src/content.ts");
    return terms.filter((t) => t.of === boneId && pins[t.id]).map((t) => ({ id: t.id, ja: t.ja }));
  };
});

const VIEWS = ["front", "back", "right", "left", "frontRight", "frontLeft", "backRight", "backLeft", "above", "below"];
let bad = 0;

for (const boneId of bones) {
  const parts = await page.evaluate((id) => window.__ostParts(id), boneId);
  console.log(`\n${boneId}（部位 ${parts.length}）  向き: ${VIEWS.join(" ")}`);
  for (const part of parts) {
    if (near && !near.includes(part.id)) continue;
    const row = [];
    for (const view of VIEWS) row.push((await page.evaluate(([b, t, v, n]) => window.__ostScore(b, t, v, n), [boneId, part.id, view, near])).px);
    const best = VIEWS[row.indexOf(Math.max(...row))];
    console.log(`${part.id.padEnd(34)} ${part.ja.padEnd(10, "　")} ${row.map((n) => String(n).padStart(6)).join("")}  最も広い ${best}`);
  }
}

for (const lesson of lessons) {
  console.log(`\n授業 ${lesson.id}`);
  for (const check of lesson.checks) {
    for (const [kind, view] of [["授業", check.view], ...check.practiceViews.map((v) => ["練習", v])]) {
      const { px } = await page.evaluate(([b, t, v, n, f]) => window.__ostScore(b, t, v, n, f), [lesson.boneId, check.targetId, view, check.closeUp ?? null, !!check.facing]);
      const ok = px >= MIN;
      if (!ok && check.kind === "point") bad++;
      console.log(`${check.id.padEnd(22)} ${kind} ${view.padEnd(11)} ${String(px).padStart(6)} 画素²  ${ok ? "○" : check.kind === "point" ? "× 狭い" : "△ 狭い（位置→名前なので光る所が見えればよい）"}`);
    }
  }
  if (shots) {
    mkdirSync(shots, { recursive: true });
    // 周囲の骨（授業の画面と同じく、手がかりの語のうち骨1本の語）
    const neighbors = await page.evaluate(async ([ids, boneId]) => {
      const { termById } = await import("/src/content.ts");
      return ids.filter((id) => !termById.get(id)?.of && id !== boneId);
    }, [lesson.contextIds, lesson.boneId]);
    for (const [i, step] of lesson.steps.entries()) {
      const views = [step.view, ...(step.alt ?? []).map((alt) => alt.view ?? step.view)];
      for (const [k, view] of views.entries()) {
        const alt = k ? step.alt[k - 1] : null;
        const closeUp = alt && alt.closeUp !== undefined ? alt.closeUp : step.closeUp ?? null;
        const observe = !["orient", "recall"].includes(step.kind);
        await page.evaluate(([b, s, n, t]) => window.__ostShow(b, s, n, t), [lesson.boneId, { scope: alt?.scope ?? step.scope, frame: alt?.frame ?? step.frame, view, glow: alt?.glow ?? step.glow ?? [], overlay: null, closeUp }, neighbors, observe]);
        await page.locator("#stage").screenshot({ path: path.join(shots, `${lesson.id}-${String(i + 1).padStart(2, "0")}-${step.id}${k ? `-${alt.id}` : ""}.png`) });
      }
    }
    for (const check of lesson.checks) {
      for (const view of [check.view, ...check.practiceViews]) {
        await page.evaluate(([b, s]) => window.__ostShow(b, s), [lesson.boneId, { scope: "single", view, glow: [check.targetId], closeUp: check.closeUp ?? null }]);
        await page.locator("#stage").screenshot({ path: path.join(shots, `${lesson.id}-check-${check.id}-${view}.png`) });
      }
    }
  }
}
await browser.close();
if (bad) {
  console.error(`\n押せる面が狭い向き ${bad}（名前→位置の問題）`);
  process.exit(1);
}
