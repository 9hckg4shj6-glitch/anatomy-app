// 臓器の図の平面図の元の図（SVG から）: 受精から着床・筋節。Commons の SVG から文字と引き出し線を抜き、要る所だけを並べ直して content/diagrams/*.png に書く。
// 使い方: node scripts/diagrams/function-art.mjs（元の図は data-raw/plate-art/ に取り置く。文字入りの絵は scripts/diagrams/function-art.py）
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";

const ROOT = path.resolve(import.meta.dirname, "../..");
const read = (name) => fs.readFileSync(path.join(ROOT, "data-raw/plate-art", name), "utf8").replace(/<(text|flowRoot)\b[\s\S]*?<\/\1>/g, "");
const FONT = "Hiragino Sans, Hiragino Kaku Gothic ProN, sans-serif";

/** SVG を長い辺 size で描く */
async function draw(svg, size) {
  const buffer = Buffer.from(svg);
  const { width, height } = await sharp(buffer).metadata();
  const png = await sharp(buffer, { density: Math.min(2400, (72 * size) / Math.max(width, height)) }).flatten({ background: "#fff" }).png().toBuffer();
  return sharp(png).resize({ [width > height ? "width" : "height"]: size }).png().toBuffer();
}

/** 切り出し [x0, y0, x1, y1] を at に並べ、下に字を添える */
async function sheet(name, source, [W, H], pieces, captions, size = 40) {
  const layers = await Promise.all(pieces.map(async ({ box: [x0, y0, x1, y1], at }) =>
    ({ input: await sharp(source).extract({ left: x0, top: y0, width: x1 - x0, height: y1 - y0 }).png().toBuffer(), left: at[0], top: at[1] })));
  const text = captions.map(([x, y, s]) => `<text x="${x}" y="${y}" font-size="${size}" font-family="${FONT}" font-weight="600" text-anchor="middle" fill="#464646">${s}</text>`).join("");
  layers.push({ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${text}</svg>`), left: 0, top: 0 });
  await sharp({ create: { width: W, height: H, channels: 3, background: "#fff" } }).composite(layers).png({ compressionLevel: 9 }).toFile(path.join(ROOT, `content/diagrams/${name}.png`));
  console.log(`${name}.png ${W}×${H}`);
}

// 受精から着床（Zephyris の HumanEmbryogenesis.svg）: 1・2・5・7・9・12日目の6つ。引き出し線（細い黒の線）と青い矢印を抜く
{
  const svg = read("HumanEmbryogenesis.svg")
    .replace(/<path\b[^>]*>/g, (tag) => (/fill:none/.test(tag) && /stroke:#000000/.test(tag) && /stroke-width:2[;"]/.test(tag)) || /fill:#4fa8ff/.test(tag) ? "<path d=\"M0 0\"" + (tag.endsWith("/>") ? "/>" : ">") : tag);
  const png = await draw(svg, 2000);
  await sheet("implantation", png, [1600, 1120], [
    { box: [55, 50, 365, 385], at: [110, 40] }, { box: [480, 50, 775, 385], at: [650, 40] }, { box: [1645, 45, 1930, 385], at: [1180, 40] },
    { box: [1100, 480, 1560, 920], at: [40, 530] }, { box: [610, 430, 1100, 940], at: [545, 490] }, { box: [20, 480, 545, 990], at: [1065, 490] },
  ], [[265, 430, "1日目"], [797, 430, "2日目"], [1322, 430, "5日目"], [270, 1070, "7日目"], [790, 1070, "9日目"], [1327, 1070, "12日目"]]);
}

// 筋節（David Richfield の Sarcomere.svg）: 上がゆるんだとき、下が縮んだとき。矢印と寸法の線を抜く
{
  const svg = read("Sarcomere.svg").replace(/<polygon\b[^>]*fill:#000000[^>]*>/g, "").replace(/<polyline\b[^>]*style="stroke:#000000[^>]*>/g, (tag) => (tag.includes("dasharray") ? tag : ""));
  const png = await draw(svg, 1600);
  const k = 1600 / 3704;
  const s = (v) => Math.round(v * k);
  await sheet("sarcomere", png, [1330, 1150], [
    { box: [s(150), s(380), s(2960), s(1340)], at: [60, 60] }, { box: [s(150), s(1800), s(2960), s(2740)], at: [60, 640] },
  ], [[667, 40, "ゆるんだとき"], [667, 620, "縮んだとき"]], 34);
}
