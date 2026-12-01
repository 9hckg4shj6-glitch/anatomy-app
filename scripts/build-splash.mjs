// 起動画面の画像を作る（2026-12-01）。アイコン（public/icons/icon.svg）や起動画面の文を変えたら実行し直す: npm run build:splash
// - public/splash/: iOS のホーム画面から開いたときの起動画像（apple-touch-startup-image）。機種の画面の大きさごと・明暗の2枚ずつ。
//   iOS は画面の大きさがぴったり合う画像しか使わないので、主な iPhone・iPad の縦向きを並べる。index.html の
//   <!-- splash:start --> 〜 <!-- splash:end --> の間をこのスクリプトが書きかえる
// - resources/splash.png・splash-dark.png（2732×2732）: いずれ App Store 版（Capacitor など）の起動画面に使う元の画像。
//   ネイティブの起動画面は真ん中を切り抜いて使うので、正方形の中央に置く
// 配置は index.html の #splash（アイコン 96px・下に 18px あけて名前 26px／行 34px・8px あけて副題 13px／行 18px、まとめて上下の中央）とそろえ、
// 起動画像から画面へ切りかわるときに動かないようにする
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";

const ROOT = path.resolve(import.meta.dirname, "..");
const OUT = path.join(ROOT, "public/splash");
const NATIVE = path.join(ROOT, "resources");
const icon = fs.readFileSync(path.join(ROOT, "public/icons/icon.svg"), "utf8");
const iconInner = icon.replace(/^[\s\S]*?<svg[^>]*>/, "").replace(/<\/svg>\s*$/, "");

const NAME = "からだ見聞録";
const SUB = "解剖学の用語を、3Dと図で";
const THEMES = {
  light: { bg: "#f4f1ea", ink: "#2b2a27" },
  dark: { bg: "#131211", ink: "#ece8df" },
};

// [幅 pt, 高さ pt, 倍率, 機種（覚え書き）]。縦向きだけ
const DEVICES = [
  [440, 956, 3, "iPhone 16 Pro Max・17 Pro Max"],
  [402, 874, 3, "iPhone 16 Pro・17 Pro"],
  [430, 932, 3, "iPhone 14 Pro Max〜16 Plus"],
  [393, 852, 3, "iPhone 14 Pro〜16"],
  [428, 926, 3, "iPhone 12〜14 Pro Max・Plus"],
  [390, 844, 3, "iPhone 12〜14"],
  [375, 812, 3, "iPhone X〜11 Pro・12 mini・13 mini"],
  [414, 896, 3, "iPhone XS Max・11 Pro Max"],
  [414, 896, 2, "iPhone XR・11"],
  [414, 736, 3, "iPhone 8 Plus"],
  [375, 667, 2, "iPhone SE（第2・第3世代）・8"],
  [1032, 1376, 2, "iPad Pro 13インチ（M4）"],
  [1024, 1366, 2, "iPad Pro 12.9インチ"],
  [834, 1210, 2, "iPad Pro 11インチ（M4）"],
  [834, 1194, 2, "iPad Pro 11インチ"],
  [820, 1180, 2, "iPad Air（第4世代〜）・iPad（第10世代〜）"],
  [810, 1080, 2, "iPad（第7〜第9世代）"],
  [744, 1133, 2, "iPad mini（第6世代〜）"],
];

/** 幅 w・高さ h（pt）の起動画面の SVG。scale 倍の画素で描く */
function splashSvg(w, h, scale, theme) {
  const { bg, ink } = THEMES[theme];
  const block = 96 + 18 + 34 + 8 + 18;
  const top = (h - block) / 2;
  const cx = w / 2;
  // 字の並びは CSS の letter-spacing と同じく1字ごとにあけ、text-indent の分だけ右へ寄せて真ん中にそろえる
  const text = (y, size, spacing, value, opacity) =>
    `<text x="${cx + (size * spacing) / 2}" y="${y}" font-size="${size}" letter-spacing="${size * spacing}" text-anchor="middle" dominant-baseline="central" fill="${ink}" fill-opacity="${opacity}" font-family="Hiragino Sans, Hiragino Kaku Gothic ProN, Noto Sans JP, sans-serif" font-weight="${size > 20 ? 800 : 400}">${value}</text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w * scale}" height="${h * scale}" viewBox="0 0 ${w} ${h}">
  <rect width="${w}" height="${h}" fill="${bg}"/>
  <svg x="${cx - 48}" y="${top}" width="96" height="96" viewBox="0 0 512 512">${iconInner}</svg>
  ${text(top + 96 + 18 + 17, 26, 0.12, NAME, 1)}
  ${text(top + 96 + 18 + 34 + 8 + 9, 13, 0.18, SUB, 0.62)}
</svg>`;
}

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const links = [];
const seen = new Set();
for (const [w, h, scale, model] of DEVICES) {
  const key = `${w}x${h}@${scale}`;
  if (seen.has(key)) continue;
  seen.add(key);
  for (const theme of Object.keys(THEMES)) {
    const name = `splash-${w * scale}x${h * scale}${theme === "dark" ? "-dark" : ""}.png`;
    await sharp(Buffer.from(splashSvg(w, h, scale, theme))).png({ compressionLevel: 9, palette: true, quality: 90 }).toFile(path.join(OUT, name));
    const media = `(device-width: ${w}px) and (device-height: ${h}px) and (-webkit-device-pixel-ratio: ${scale}) and (orientation: portrait)${theme === "dark" ? " and (prefers-color-scheme: dark)" : ""}`;
    links.push(`    <link rel="apple-touch-startup-image" media="${media}" href="/splash/${name}" /><!-- ${model} -->`);
  }
}
console.log(`public/splash/ ${links.length}枚`);

// 明るい画像を先、暗い画像を後に（両方に当てはまるときは後の方が使われる）
const ordered = [...links.filter((l) => !l.includes("-dark.png")), ...links.filter((l) => l.includes("-dark.png"))];
const htmlPath = path.join(ROOT, "index.html");
const html = fs.readFileSync(htmlPath, "utf8");
const next = html.replace(/(<!-- splash:start -->\n)[\s\S]*?(\s*<!-- splash:end -->)/, `$1${ordered.join("\n")}$2`);
if (next === html && !html.includes("splash:start")) throw new Error("index.html に <!-- splash:start --> が見つかりません");
fs.writeFileSync(htmlPath, next);
console.log("index.html の起動画像のリンクを書きかえました");

// App Store 版の元の画像（正方形の真ん中に、iPhone の画面と同じ大きさで）
fs.mkdirSync(NATIVE, { recursive: true });
for (const theme of Object.keys(THEMES)) {
  const size = 2732;
  const svg = splashSvg(size / 3, size / 3, 3, theme);
  const name = theme === "dark" ? "splash-dark.png" : "splash.png";
  await sharp(Buffer.from(svg)).png({ compressionLevel: 9 }).toFile(path.join(NATIVE, name));
  console.log(`resources/${name}`);
}
