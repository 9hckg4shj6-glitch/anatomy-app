// 関節と筋の動きの筋の形（src/muscle-skin.ts）を、実際のアプリの画面で確かめる道具の共通の部分。
// 開発サーバー（npm run dev）のアプリを Chromium で開き、src/main.ts の読み込みに1行足して viewer を取り出す（ファイルは変えない）。
//   MOTION_URL=http://localhost:5173/ PLAYWRIGHT=<playwright の node_modules がある所> [CHROME=<Chromium>]
import { createRequire } from "node:module";
import { readdirSync } from "node:fs";
import path from "node:path";

export const ROOT = path.resolve(import.meta.dirname, "../..");
export const MOTIONS = readdirSync(path.join(ROOT, "public/motions/joints")).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5));

export async function openApp({ width = 900, height = 900, scale = 1 } = {}) {
  const base = process.env.MOTION_URL ?? "http://localhost:5173/";
  const require = createRequire(`${process.env.PLAYWRIGHT ?? process.cwd()}/`);
  const { chromium } = require("playwright");
  const gpu = process.platform === "darwin" && process.env.GL !== "sw";
  const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: gpu ? ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] : ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: scale });
  page.on("pageerror", (e) => console.error("画面のエラー:", e.message));
  await page.route("**/src/main.ts*", async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace("viewer = new AnatomyViewer(stage);", "viewer = window.__viewer = new AnatomyViewer(stage);");
    await route.fulfill({ response, body });
  });
  await page.route("**/src/ui/joint-motions.ts*", async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace(/const \{ viewer, panel \} = ctx;/, "$& window.__player = player;");
    await route.fulfill({ response, body });
  });
  await page.goto(`${base}#/credits`);
  await page.waitForFunction(() => window.__viewer);
  await page.evaluate(async () => {
    const { db } = await import("/src/db.ts");
    const now = new Date().toISOString();
    await db.settings.put({ key: "profile", value: { name: "見本", university: "その他", faculty: "その他", grade: "その他", savedAt: now, sentAt: now }, updatedAt: now });
    await db.settings.put({ key: "course", value: "standard", updatedAt: now });
  });
  await page.reload();
  await page.waitForFunction(() => window.__viewer);
  /** 動きの画面を開き、筋の形を作り終えるまで待って、再生を止める（画面は読み直さず、住所だけを変える） */
  const open = async (id) => {
    if (await page.evaluate((hash) => location.hash === hash, `#/motions/${id}`)) await page.evaluate(() => { location.hash = "#/credits"; });
    await page.evaluate((hash) => {
      window.__before = window.__viewer.kinetic;
      window.__player = null;
      location.hash = hash;
    }, `#/motions/${id}`);
    await page.waitForFunction(() => window.__player && window.__viewer.kineticFlesh && window.__viewer.kinetic !== window.__before, null, { timeout: 20000 });
    await page.evaluate(() => window.__player.set(false));
  };
  /** 1周の中の位置 u（0〜1）で止める（アプリの再生と同じ道すじで描く） */
  const pose = (id, u) => page.evaluate(async ([motion, at]) => {
    const { loadJointMotion } = await import("/src/joint-motions.ts");
    const { period } = await loadJointMotion(motion);
    window.__player.seek(at, period);
  }, [id, u]);
  return { browser, page, open, pose };
}
