// 動きの姿勢を何コマか描いて並べる: node scripts/joint-check/shots.mjs <動きID|basics:語> [view] [terms,..] [out]
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { makeFrame, render } from "../pins/geometry.mjs";
import { ROOT, chains, posed, elementsOf, expand } from "./pose.mjs";

const [target, view = "antlat", termList, outArg] = process.argv.slice(2);
const terms = (termList ?? "").split(",").filter(Boolean);
let frames;
if (target.startsWith("pose:")) {
  // pose:{"shoulder-abd":90};{...}
  frames = target.slice(5).split(";").map((s) => ({ angles: JSON.parse(s) }));
} else {
  const data = JSON.parse(fs.readFileSync(path.join(ROOT, `public/motions/joints/${target}.json`), "utf8"));
  frames = [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875].map((u) => {
    const k = Math.floor(u * data.frames);
    return { angles: Object.fromEntries(Object.entries(data.pose).map(([j, v]) => [j, v[k]])) };
  });
}
const out = outArg ?? `/private/tmp/claude-501/s/011054013893/scratchpad/shot-${target.replace(/[^a-z0-9-]/gi, "_").slice(0, 40)}-${view}.png`;
const tiles = [];
const allIds = new Set(frames.flatMap((f) => Object.keys(expand(f.angles))));
const ch = chains([...allIds]);
const statics = terms.flatMap((t) => elementsOf(t, "right"));
const elements = [...new Set([...statics, ...[...ch.keys()].filter((e) => !terms.length || statics.includes(e))])];
let frame = null;
for (const [i, f] of frames.entries()) {
  const angles = expand(f.angles);
  const meshes = elements.map((e) => ({ ...posed(e, ch.get(e) ?? [], angles), color: ch.has(e) ? "#e9dfc9" : "#cfc6b4" }));
  const frameTerms = (process.env.FRAME ?? "").split(",").filter(Boolean);
  const frameIds = new Set(frameTerms.flatMap((t) => elementsOf(t, "right")));
  frame ??= makeFrame(frameIds.size ? meshes.filter((m) => frameIds.has(m.id)) : meshes, view, 420, Number(process.env.MARGIN ?? 0.25));
  const file = `${out}.${i}.png`;
  await render({ meshes, frame, out: file, grid: false, title: `${i}` });
  tiles.push(file);
}
const { W, H } = frame;
const cols = 4, rows = Math.ceil(tiles.length / cols);
await sharp({ create: { width: W * cols, height: H * rows, channels: 3, background: "#fff" } })
  .composite(tiles.map((input, i) => ({ input, left: (i % cols) * W, top: Math.floor(i / cols) * H })))
  .png().toFile(out);
for (const t of tiles) fs.unlinkSync(t);
console.log(out);
