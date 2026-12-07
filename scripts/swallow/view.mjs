// slice.json を範囲を切って cm の目盛りつきで描く（下調べ）。node view.mjs <slice.json> <out.png> z0 z1 y0 y1 [語,…だけ]
import fs from "node:fs";
import sharp from "sharp";
const [file, out, z0, z1, y0, y1, only] = process.argv.slice(2);
const Z0 = +z0, Z1 = +z1, Y0 = +y0, Y1 = +y1;
const data = JSON.parse(fs.readFileSync(file, "utf8"));
const S = 1600 / (Z1 - Z0);
const W = 1600, H = Math.round((Y1 - Y0) * S);
const col = (s) => `hsl(${[...s].reduce((a, c) => a * 31 + c.charCodeAt(0), 7) % 360},65%,45%)`;
const X = (z) => ((z - Z0) * S).toFixed(1), Y = (y) => ((Y1 - y) * S).toFixed(1);
let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="100%" height="100%" fill="#fff"/>`;
for (let z = Math.ceil(Z0 * 100); z <= Z1 * 100; z++) svg += `<line x1="${X(z / 100)}" x2="${X(z / 100)}" y1="0" y2="${H}" stroke="${z % 5 ? "#eee" : "#bbb"}"/><text x="${X(z / 100)}" y="12" font-size="10">${z}</text>`;
for (let y = Math.ceil(Y0 * 100); y <= Y1 * 100; y++) svg += `<line y1="${Y(y / 100)}" y2="${Y(y / 100)}" x1="0" x2="${W}" stroke="${y % 5 ? "#eee" : "#bbb"}"/><text y="${Y(y / 100)}" x="2" font-size="10">${y}</text>`;
const list = only ? data.filter((o) => only.split(",").includes(o.term)) : data.filter((o) => o.term !== "skin");
for (const o of list) for (const l of o.loops) svg += `<path d="M${l.map(([z, y]) => `${X(z)},${Y(y)}`).join("L")}Z" fill="${col(o.term)}" fill-opacity="0.12" stroke="${col(o.term)}" stroke-width="1.5"/>`;
for (const o of list) {
  const l = o.loops.reduce((a, b) => (a.length > b.length ? a : b));
  const c = l.reduce((a, p) => [a[0] + p[0] / l.length, a[1] + p[1] / l.length], [0, 0]);
  if (c[0] < Z0 || c[0] > Z1 || c[1] < Y0 || c[1] > Y1) continue;
  svg += `<text x="${X(c[0])}" y="${Y(c[1])}" font-size="13" fill="${col(o.term)}" stroke="#fff" stroke-width="3" paint-order="stroke">${o.term}</text>`;
}
svg += "</svg>";
await sharp(Buffer.from(svg)).png().toFile(out);
console.log(out);
