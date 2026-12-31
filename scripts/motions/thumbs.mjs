/**
 * 動きの図鑑の一覧（#/motions）の絵を、わかりやすい模型の3Dから撮って public/motions/thumbs/<ID>.webp に書く
 * （docs/動きの図鑑.md「品質の見直し」）。模型を作り直したら撮り直す。
 *
 *   npm run dev  （別の窓で。表示されたアドレスを MOTION_URL に）
 *   MOTION_URL=http://localhost:5173/ PLAYWRIGHT=<playwright の node_modules がある所> node scripts/motions/thumbs.mjs
 *
 * Chromium の場所を決めたいときは CHROME に渡す。
 * playwright はこのアプリの依存に入れていないので、npx などで入れた所を PLAYWRIGHT で渡す（scripts/guide-images.mjs と同じ）。
 * 字幕・札・ボタンは隠し、見せたい時期（3Dの下の字幕の区分）で止めて撮る。横 3：縦 2（一覧のカードの絵の枠）
 */
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import sharp from "sharp";

const base = process.env.MOTION_URL ?? "http://localhost:5173/";
const require = createRequire(`${process.env.PLAYWRIGHT ?? process.cwd()}/`);
const { chromium } = require("playwright");
const OUT = "public/motions/thumbs";
mkdirSync(OUT, { recursive: true });

/** 撮る動きと、止める区分（字幕の帯の番号。null は再生して 3 秒後に止める）・寄せる倍率・wide は枠を画面いっぱいに広げて撮る */
const SHOTS = [
  { id: "breathing", span: 1, crop: 0.9 },
  { id: "heartbeat", span: 1, crop: 0.8, wide: true },
  { id: "conduction", span: 4, crop: 0.8, wide: true },
  { id: "circulation", span: null, crop: 1 },
  // 2026-12-04 に足した模型（src/ui/schematic-scene.ts）
  { id: "muscle-contraction", span: 4, crop: 0.95 },
  { id: "fetal-circulation", span: 0, crop: 0.95 },
  { id: "swallowing", span: 3, crop: 0.95 },
  { id: "head-turn", span: 2, crop: 0.95 },
  // 関節と筋の動き（src/joint-motions.ts）。止めて支える区分（帯が黄色）より、動いている区分の途中（赤）を撮る
  ...["elbow-flex", "elbow-ext", "shoulder-abd", "shoulder-flex", "shoulder-ext", "shoulder-rot", "forearm-rot", "wrist-ext", "grip",
    "hip-flex", "hip-abd", "squat", "knee-ext", "knee-flex", "heel-raise", "ankle-df",
    "bench-press", "row", "wrist-flex", "wrist-dev", "hip-add", "foot-inv", "shrug", "depress", "protract", "retract",
    // 2026-12-24 に足した動き（肩・股関節・体幹・首）
    "overhead-press", "pulldown", "hip-rot", "bridge", "trunk-curl", "trunk-ext", "trunk-side", "trunk-rot", "neck-flex", "neck-ext", "neck-rot", "neck-side"].map((id) => ({ id, span: 1, crop: 0.95, joint: true })),
  // 片脚立ちは片脚で立つ所、歩行は踵が着く所（体全体を映すので明るい所で切らない）
  { id: "single-leg", span: 2, crop: 0.95, joint: true },
  { id: "gait", span: 3, crop: 0.95, joint: true },
  // 2026-12-25 に足した動き（体全体・手足の指・あご・眼）。主役の筋が働いている区分
  ...Object.entries({ "sit-stand": 2, "step-up": 1, lift: 2, "seated-calf": 1, "leg-raise": 1, toes: 3, "finger-ext": 1, "finger-spread": 1, "jaw-open": 3, "jaw-side": 1, "gaze-side": 1, "gaze-updown": 1,
    // 2026-12-31 に足した動き
    "shoulder-add": 0, "reach-out": 0, "wrist-circle": 1, "finger-tip": 1, "thumb-up": 0, "cross-leg": 1, sway: 1, "hip-hike": 2, bow: 1, plank: 3, "side-plank": 3, "jaw-forward": 1, "gaze-near": 1 })
    .map(([id, span]) => ({ id, span, crop: 0.95, joint: true })),
].filter((shot) => !process.env.ONLY || process.env.ONLY.split(",").includes(shot.id));

// Mac では GPU（Metal）で描く（映画のような描画の陰り・光のにじみは、ソフトウェアの描画では重くて自動で軽くされるので）
const gpu = process.platform === "darwin" && process.env.GL !== "sw";
const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: gpu ? ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] : ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const page = await browser.newPage({ viewport: { width: 1200, height: 900 }, deviceScaleFactor: 2 });
// スタート画面を出さないよう、見本の名前と所属・コースを入れてから開く（この撮影用のブラウザの中だけ）
await page.goto(`${base}#/credits`);
await page.waitForTimeout(3000);
await page.evaluate(() => new Promise((resolve) => {
  const request = indexedDB.open("anatomy-study-v1");
  request.onsuccess = () => {
    const tx = request.result.transaction("settings", "readwrite");
    const store = tx.objectStore("settings");
    const now = new Date().toISOString();
    store.put({ key: "profile", value: { name: "見本", university: "その他", faculty: "その他", grade: "その他", savedAt: now, sentAt: now }, updatedAt: now });
    store.put({ key: "course", value: "standard", updatedAt: now });
    tx.oncomplete = resolve;
  };
}));
const HIDE = ".stage-tags, .stage-tools, .stage-hint, .stage-compass, .stage-tip, #stage > button { display: none !important; }";

for (const shot of SHOTS) {
  await page.goto(`${base}#/motions/${shot.id}`);
  await page.reload();
  await page.waitForTimeout(5000);
  // 関節と筋の動きは筋の形（筋系の GLB）を読み込むまで待つ
  if (shot.joint) await page.waitForTimeout(7000);
  // 3Dの枠は縦長なので、そのまま 3:2 に切ると腕を上げた手先などが切れる。枠を画面いっぱい（横長）に広げてから撮る
  if (shot.joint || shot.wide) {
    await page.addStyleTag({ content: "#stage { position: fixed !important; inset: 0 !important; width: 100vw !important; height: 100vh !important; max-height: none !important; z-index: 9999 !important; }" });
    await page.waitForTimeout(800);
  }
  if (shot.span === null) {
    await page.waitForTimeout(3000);
    await page.locator(".motion-caption-play").click();
  } else {
    await page.locator(".motion-caption-span").nth(shot.span).click();
  }
  await page.waitForTimeout(1500);
  // 字幕の上の端（3Dは字幕の上の所に寄せて映している）。字幕は札などと一緒に隠して撮り、その上の所の真ん中を 3:2 で切る
  const stageBox = await page.locator("#stage").boundingBox();
  const captionTop = await page.locator(".motion-caption").first().boundingBox().then((box) => (box && stageBox ? (box.y - stageBox.y) / stageBox.height : 0.88)).catch(() => 0.88);
  await page.addStyleTag({ content: `${HIDE} .motion-caption { visibility: hidden !important; }` });
  await page.waitForTimeout(300);
  const buffer = await page.locator("#stage").screenshot();
  const { width, height } = await sharp(buffer).metadata();
  const usable = height * Math.min(0.95, Math.max(0.6, captionTop));
  let h = Math.round(Math.min(usable, (width / 1.5)) * shot.crop);
  let w = Math.round(h * 1.5);
  let left = Math.round((width - w) / 2);
  let top = Math.max(0, Math.round((usable - h) / 2));
  // 心臓は、心尖が切れないように少し下を取る（上は大血管なので切れてよい）
  if (shot.wide) top = Math.round((usable - h) * 0.35);
  // 関節と筋の動きは、明るい所（動く手足の骨と筋。透かした骨と背景は暗い）の範囲を囲んで 3:2 で切る（どの動きでも主役が枠いっぱいに）
  if (shot.joint) {
    const box = await brightBox(buffer, Math.round(usable));
    if (box) {
      // 器具（暗い色のダンベルなど）は明るい所に入らないので、少し広めに取る
      const margin = 0.2;
      const bw = box.x1 - box.x0;
      const bh = box.y1 - box.y0;
      h = Math.round(Math.min(usable, width / 1.5, Math.max(bh, bw / 1.5) * (1 + margin * 2)));
      w = Math.round(h * 1.5);
      left = Math.round(Math.min(width - w, Math.max(0, (box.x0 + box.x1) / 2 - w / 2)));
      top = Math.round(Math.min(usable - h, Math.max(0, (box.y0 + box.y1) / 2 - h / 2)));
    }
  }
  await sharp(buffer).extract({ left, top, width: w, height: h }).resize(480, 320).webp({ quality: 78 }).toFile(`${OUT}/${shot.id}.webp`);
  console.log(`${OUT}/${shot.id}.webp`);
}
await browser.close();

/** 絵の上 rows 行のうち、明るい（輝度 0.5 以上の）画素の範囲。少ない外れの画素は除く（上下左右の 0.5% を落とす） */
async function brightBox(buffer, rows) {
  const { data, info } = await sharp(buffer).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const xs = [];
  const ys = [];
  for (let y = 0; y < Math.min(rows, info.height); y += 2) {
    for (let x = 0; x < info.width; x += 2) {
      const o = (y * info.width + x) * 3;
      const lum = (0.2126 * data[o] + 0.7152 * data[o + 1] + 0.0722 * data[o + 2]) / 255;
      if (lum > 0.5) {
        xs.push(x);
        ys.push(y);
      }
    }
  }
  if (xs.length < 50) return null;
  xs.sort((a, b) => a - b);
  ys.sort((a, b) => a - b);
  const cut = Math.floor(xs.length * 0.005);
  return { x0: xs[cut], x1: xs[xs.length - 1 - cut], y0: ys[cut], y1: ys[ys.length - 1 - cut] };
}
