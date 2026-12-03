// 確かめる絵（data-raw/ecg/review/*.svg）を PNG に。node scripts/ecg/png.mjs [名前…]
import { readdirSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";

const dir = join(import.meta.dirname, "..", "..", "data-raw", "ecg", "review");
const names = process.argv.slice(2);
for (const file of readdirSync(dir).filter((f) => f.endsWith(".svg"))) {
  const name = file.replace(/\.svg$/, "");
  if (names.length && !names.includes(name)) continue;
  await sharp(join(dir, file), { density: 96 }).png().toFile(join(dir, `${name}.png`));
}
