// 平面図のラベルの点（引き出し線の先）が正しい所を指しているかを見る確認画像を作る。
// 元の図（Commons の図など）を文字・引き出し線を消さずにそのまま描き、アプリのラベルの点に番号と日本語名を重ねる。
// 元の図の英語の名前と引き出し線が見えるので、アプリの点とずれていればすぐ分かる。
// 使い方:
//   node scripts/plate-pins.mjs [図ID…]            → data-raw/plate-pins/<図ID>.png（無ければ元の図のある図すべて）
//   node scripts/plate-pins.mjs --crop 図ID x0 y0 x1 y1 → data-raw/plate-pins/crop-<図ID>.png（元の図の座標 px の四角を拡大し、目盛りを付ける）
// 座標はどれも organs.json の labels の px と同じ（元の図のピクセル。SVG は SVG の座標）
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";

const ROOT = path.resolve(import.meta.dirname, "..");
const ART = path.join(ROOT, "data-raw/plate-art");
const OUT = path.join(ROOT, "data-raw/plate-pins");
const SVG_SIZE = 2000;
const VIEW = 1500;

const organs = JSON.parse(fs.readFileSync(path.join(ROOT, "content/organs.json"), "utf8")).organs;
const names = new Map();
for (const file of fs.readdirSync(path.join(ROOT, "content/terms"))) {
  for (const unit of JSON.parse(fs.readFileSync(path.join(ROOT, "content/terms", file), "utf8")).units) for (const t of unit.terms) names.set(t.id, t.ja);
}
const plates = new Map(organs.flatMap((organ) => (organ.plates ?? []).filter((p) => p.art).map((p) => [p.id, p])));

/** 元の図を、文字を消さずに描く。scale は px から描いた画像のピクセルへの倍率（plates.mjs の artImage と同じ） */
async function original(art) {
  const file = art.file ? path.join(ROOT, art.file) : path.join(ART, decodeURIComponent(new URL(art.src).pathname.split("/").pop()));
  if (!fs.existsSync(file)) throw new Error(`${file} がありません（先に node scripts/plates.mjs で取り寄せる）`);
  if (!/\.svg$/i.test(file)) return { image: sharp(file).flatten({ background: "#ffffff" }), scale: 1 };
  const buffer = fs.readFileSync(file);
  const { width, height } = await sharp(buffer).metadata();
  const scale = SVG_SIZE / Math.max(width, height);
  let density = 72 * scale;
  const { info } = await sharp(buffer, { density }).png().toBuffer({ resolveWithObject: true });
  if (Math.abs(info.width - width * scale) > 2) {
    const k = Math.log(info.width / width) / Math.log(scale);
    density = 72 * scale ** (1 / k);
  }
  return { image: sharp(buffer, { density }).flatten({ background: "#ffffff" }), scale };
}

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;");
const nameOf = (l) => l.ja ?? names.get(l.term) ?? l.term;

/** 図全体（within があればその範囲）にラベルの点を重ねる */
async function whole(plate) {
  const { image, scale } = await original(plate.art);
  const png = await image.png().toBuffer();
  const meta = await sharp(png).metadata();
  let box = { left: 0, top: 0, width: meta.width, height: meta.height };
  const within = plate.art.within ?? plate.art.crop;
  if (within) {
    const [x0, y0, x1, y1] = within.map((v) => Math.round(v * scale));
    const m = Math.round(0.03 * Math.max(x1 - x0, y1 - y0));
    box = { left: Math.max(0, x0 - m), top: Math.max(0, y0 - m) };
    box.width = Math.min(meta.width, x1 + m) - box.left;
    box.height = Math.min(meta.height, y1 + m) - box.top;
  }
  const k = VIEW / Math.max(box.width, box.height);
  const W = Math.round(box.width * k), H = Math.round(box.height * k);
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">`;
  for (const [i, l] of plate.labels.entries()) {
    const x = (l.px[0] * scale - box.left) * k, y = (l.px[1] * scale - box.top) * k;
    svg += `<circle cx="${x}" cy="${y}" r="7" fill="none" stroke="#fff" stroke-width="4"/><circle cx="${x}" cy="${y}" r="7" fill="none" stroke="#e00070" stroke-width="2.2"/><circle cx="${x}" cy="${y}" r="1.6" fill="#e00070"/>`;
    svg += `<text x="${x + 9}" y="${y - 7}" font-size="15" font-weight="bold" font-family="Hiragino Sans" fill="#c00060" stroke="#fff" stroke-width="3.5" paint-order="stroke">${i + 1} ${esc(nameOf(l))}</text>`;
  }
  svg += "</svg>";
  fs.mkdirSync(OUT, { recursive: true });
  await sharp(png).extract(box).resize(W, H).composite([{ input: Buffer.from(svg) }]).png().toFile(path.join(OUT, `${plate.id}.png`));
  console.log(`${plate.id}: ${plate.labels.length} ラベル（px ${(box.width / scale).toFixed(0)}×${(box.height / scale).toFixed(0)} を表示）`);
}

/** 元の図の座標の四角を拡大し、目盛り（px）とラベルの点を付ける */
async function crop(plate, [x0, y0, x1, y1]) {
  const { image, scale } = await original(plate.art);
  const png = await image.png().toBuffer();
  const meta = await sharp(png).metadata();
  const box = { left: Math.max(0, Math.round(x0 * scale)), top: Math.max(0, Math.round(y0 * scale)) };
  box.width = Math.min(meta.width, Math.round(x1 * scale)) - box.left;
  box.height = Math.min(meta.height, Math.round(y1 * scale)) - box.top;
  const k = 1200 / Math.max(box.width, box.height);
  const W = Math.round(box.width * k), H = Math.round(box.height * k);
  const toX = (px) => (px * scale - box.left) * k, toY = (py) => (py * scale - box.top) * k;
  // 目盛りの間隔: 見える範囲がおよそ10〜20に分かれるきりのよい数
  const span = Math.max(x1 - x0, y1 - y0);
  const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500].find((s) => span / s <= 16) ?? 1000;
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">`;
  for (let v = Math.ceil(x0 / step) * step; v <= x1; v += step) svg += `<line x1="${toX(v)}" y1="0" x2="${toX(v)}" y2="${H}" stroke="#00a0ff" stroke-opacity="0.45" stroke-width="1"/><text x="${toX(v) + 2}" y="13" font-size="12" font-family="Hiragino Sans" fill="#0070c0" stroke="#fff" stroke-width="3" paint-order="stroke">${v}</text>`;
  for (let v = Math.ceil(y0 / step) * step; v <= y1; v += step) svg += `<line x1="0" y1="${toY(v)}" x2="${W}" y2="${toY(v)}" stroke="#00a0ff" stroke-opacity="0.45" stroke-width="1"/><text x="2" y="${toY(v) - 2}" font-size="12" font-family="Hiragino Sans" fill="#0070c0" stroke="#fff" stroke-width="3" paint-order="stroke">${v}</text>`;
  for (const [i, l] of plate.labels.entries()) {
    const x = toX(l.px[0]), y = toY(l.px[1]);
    if (x < -20 || y < -20 || x > W + 20 || y > H + 20) continue;
    svg += `<circle cx="${x}" cy="${y}" r="8" fill="none" stroke="#fff" stroke-width="4"/><circle cx="${x}" cy="${y}" r="8" fill="none" stroke="#e00070" stroke-width="2.2"/><circle cx="${x}" cy="${y}" r="1.8" fill="#e00070"/>`;
    svg += `<text x="${x + 10}" y="${y - 8}" font-size="16" font-weight="bold" font-family="Hiragino Sans" fill="#c00060" stroke="#fff" stroke-width="3.5" paint-order="stroke">${i + 1} ${esc(nameOf(l))}</text>`;
  }
  svg += "</svg>";
  fs.mkdirSync(OUT, { recursive: true });
  const file = path.join(OUT, `crop-${plate.id}.png`);
  await sharp(png).extract(box).resize(W, H).composite([{ input: Buffer.from(svg) }]).png().toFile(file);
  console.log(file);
}

/** アプリが出す図（public/plates の webp と index.json の at）にラベルの点を重ねる。3Dから描く図もこれで見る */
async function app(id) {
  const entry = JSON.parse(fs.readFileSync(path.join(ROOT, "public/plates/index.json"), "utf8")).plates[id];
  if (!entry) throw new Error(`${id} は public/plates/index.json にありません`);
  const k = VIEW / Math.max(entry.w, entry.h);
  const W = Math.round(entry.w * k), H = Math.round(entry.h * k);
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">`;
  for (const [i, l] of entry.labels.entries()) {
    const x = l.at[0] * W, y = l.at[1] * H;
    svg += `<circle cx="${x}" cy="${y}" r="7" fill="none" stroke="#fff" stroke-width="4"/><circle cx="${x}" cy="${y}" r="7" fill="none" stroke="#e00070" stroke-width="2.2"/><circle cx="${x}" cy="${y}" r="1.6" fill="#e00070"/>`;
    svg += `<text x="${x + 9}" y="${y - 7}" font-size="15" font-weight="bold" font-family="Hiragino Sans" fill="#c00060" stroke="#fff" stroke-width="3.5" paint-order="stroke">${i + 1} ${esc(nameOf(l))}</text>`;
  }
  svg += "</svg>";
  fs.mkdirSync(OUT, { recursive: true });
  await sharp(path.join(ROOT, "public", entry.url)).resize(W, H).composite([{ input: Buffer.from(svg) }]).png().toFile(path.join(OUT, `app-${id}.png`));
}

/**
 * 図の外（白い背景）に落ちた点を探す。点のまわり（半径 2px、SVG は描いた大きさで）のうち白でない点が 25% 未満なら書き出す。
 * 細い線・神経・血管の上を指すはずの点が少しずれて余白に出た所が見つかる（白地の上に描いた図だけ。色の背景の図は見ない）
 */
async function off(plate) {
  const { image, scale } = await original(plate.art);
  const { data, info } = await image.removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const W = info.width, H = info.height;
  const r = Math.max(2, Math.round(2 * scale));
  const found = [];
  for (const [i, l] of plate.labels.entries()) {
    const cx = Math.round(l.px[0] * scale), cy = Math.round(l.px[1] * scale);
    let n = 0, ink = 0;
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      const x = cx + dx, y = cy + dy;
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      const k = (y * W + x) * 3;
      n++;
      if (Math.min(data[k], data[k + 1], data[k + 2]) < 235) ink++;
    }
    if (!n || ink / n < 0.25) found.push(`${i + 1} ${nameOf(l)} [${l.px.join(", ")}]`);
  }
  if (found.length) console.log(`${plate.id}: ${found.join(" / ")}`);
  return found.length;
}

const args = process.argv.slice(2);
if (args[0] === "--off") {
  let total = 0;
  for (const plate of plates.values()) if (args.length === 1 || args.includes(plate.id)) if (plate.art.background === "white") total += await off(plate);
  console.log(`背景に落ちた点: ${total}`);
} else if (args[0] === "--app") {
  const all = Object.keys(JSON.parse(fs.readFileSync(path.join(ROOT, "public/plates/index.json"), "utf8")).plates);
  for (const id of args.length > 1 ? args.slice(1) : all) await app(id);
} else if (args[0] === "--crop") {
  const plate = plates.get(args[1]);
  if (!plate) throw new Error(`${args[1]} は元の図のある図ではありません`);
  await crop(plate, args.slice(2, 6).map(Number));
} else {
  const only = new Set(args);
  for (const plate of plates.values()) if (!only.size || only.has(plate.id)) await whole(plate);
}
