// 動きの姿勢を何コマか、実際のアプリの3Dで撮って並べる:
//   node scripts/motion-skin/shots.mjs <出力フォルダ> <動きID[:u,u,…][@x,y,z]> …   （all で全部。@ は見る向き）
import { mkdirSync } from "node:fs";
import sharp from "sharp";
import { MOTIONS, openApp } from "./browser.mjs";

const [out, ...targets] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const SIZE = Number(process.env.SIZE ?? 420);
const { browser, page, open, pose } = await openApp({ width: 900, height: 900, scale: Number(process.env.SCALE ?? 1) });
for (const target of targets[0] === "all" ? MOTIONS : targets) {
  const [head, dir] = target.split("@");
  const [id, list] = head.split(":");
  const us = (list ?? "0,0.2,0.4,0.6").split(",").map(Number);
  await open(id);
  if (target === (targets[0] === "all" ? MOTIONS : targets)[0]) await page.addStyleTag({ content: "#stage { position: fixed !important; inset: 0 !important; width: 100vw !important; height: 100vh !important; max-height: none !important; z-index: 9999 !important; } .stage-tags, .stage-tools, .stage-hint, .stage-compass, .stage-tip, .motion-caption, #stage > button { visibility: hidden !important; }" });
  await page.waitForTimeout(200);
  await page.evaluate(async ([motion, from]) => {
    const { loadJointMotion, scenePose, leanAt, bodyAt, JOINT_MOTIONS } = await import("/src/joint-motions.ts");
    const { sceneOf } = await import("/src/joint-scenes.ts");
    const data = await loadJointMotion(motion);
    const info = JOINT_MOTIONS.find((m) => m.id === motion);
    const poses = Array.from({ length: 12 }, (_, i) => ({ angles: scenePose(data, sceneOf(motion), i / 12), lean: leanAt(data, i / 12), body: bodyAt(data, i / 12) ?? undefined }));
    window.__viewer.frameKinetic(from ? from.split(",").map(Number) : info.view, poses, 0.9, !!sceneOf(motion).whole);
  }, [id, dir]);
  await page.waitForTimeout(500);
  // 動く所（明るい骨）の範囲を全部のコマで合わせて、正方形に切る
  const shots = [];
  const box = { x0: 1, y0: 1, x1: 0, y1: 0 };
  for (const u of us) {
    await pose(id, u);
    // ONLY=語,語 で、その筋だけを見せる。ZOOM で寄せる
    if (process.env.ONLY) await page.evaluate((terms) => { for (const skin of window.__viewer.kinetic.skins) if (!terms.includes(skin.term)) skin.mesh.layers.disableAll(); window.__viewer.dirty = true; }, process.env.ONLY.split(","));
    await page.waitForTimeout(300);
    const rect = await page.evaluate((only) => {
      const viewer = window.__viewer;
      if (!only) { const r = viewer.kineticScreenRect(1, 1); return r && [r.x, r.y, r.w, r.h]; }
      let [x0, y0, x1, y1] = [1, 1, 0, 0];
      const v = viewer.kinetic.hips.clone();
      for (const skin of viewer.kinetic.skins) if (only.split(",").includes(skin.term)) for (let i = 0; i < skin.position.count; i += 7) {
        v.fromBufferAttribute(skin.position, i).applyMatrix4(viewer.kinetic.root).project(viewer.camera);
        [x0, y0, x1, y1] = [Math.min(x0, (v.x + 1) / 2), Math.min(y0, (1 - v.y) / 2), Math.max(x1, (v.x + 1) / 2), Math.max(y1, (1 - v.y) / 2)];
      }
      return [x0, y0, x1 - x0, y1 - y0];
    }, process.env.ONLY);
    if (rect) Object.assign(box, { x0: Math.min(box.x0, rect[0]), y0: Math.min(box.y0, rect[1]), x1: Math.max(box.x1, rect[0] + rect[2]), y1: Math.max(box.y1, rect[1] + rect[3]) });
    shots.push(await page.locator("#stage").screenshot());
  }
  const px = 900 * Number(process.env.SCALE ?? 1);
  const side = Math.min(px, Math.round(Math.max(box.x1 - box.x0, box.y1 - box.y0, 0.04) * px * 1.12 / Number(process.env.ZOOM ?? 1)));
  const left = Math.round(Math.min(px - side, Math.max(0, ((box.x0 + box.x1) / 2) * px - side / 2)));
  const top = Math.round(Math.min(px - side, Math.max(0, ((box.y0 + box.y1) / 2) * px - side / 2)));
  const tiles = await Promise.all(shots.map((shot) => sharp(shot).extract({ left, top, width: side, height: side }).resize(SIZE, SIZE).png().toBuffer()));
  const file = `${out}/${id}${dir ? `_${dir.replace(/[^0-9.-]/g, "_")}` : ""}.png`;
  await sharp({ create: { width: SIZE * tiles.length, height: SIZE, channels: 3, background: "#000" } }).composite(tiles.map((input, i) => ({ input, left: i * SIZE, top: 0 }))).png().toFile(file);
  console.log(file);
}
await browser.close();
