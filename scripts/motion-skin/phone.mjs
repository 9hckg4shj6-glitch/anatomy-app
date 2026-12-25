// 関節と筋の動きの実画面（スマホの大きさ）を、決めた時点で止めて撮り、横に並べる:
//   [W=390 H=664] node scripts/motion-skin/phone.mjs <出力.png> <動きID:u> …
import sharp from "sharp";
import { openApp } from "./browser.mjs";

const [out, ...targets] = process.argv.slice(2);
const width = Number(process.env.W ?? 390), height = Number(process.env.H ?? 664);
const { browser, page, open, pose } = await openApp({ width, height, scale: 1.5 });
const shots = [];
for (const target of targets) {
  const [id, u] = target.split(":");
  await open(id);
  await page.waitForTimeout(600);
  // 初めて開いたときだけの案内を閉じる
  for (const tip of await page.getByText("わかった", { exact: true }).all()) if (await tip.isVisible()) await tip.click();
  await pose(id, Number(u ?? 0.2));
  await page.waitForTimeout(900);
  shots.push(await page.screenshot());
}
await browser.close();
const [w, h] = [Math.round(width * 1.5), Math.round(height * 1.5)];
await sharp({ create: { width: (w + 12) * shots.length, height: h, channels: 3, background: "#fff" } })
  .composite(shots.map((input, i) => ({ input, left: i * (w + 12), top: 0 }))).png().toFile(out);
console.log(out);
