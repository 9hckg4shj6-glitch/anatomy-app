// めり込みを押し出す前と後を描いて比べる（data-raw/fit/<組>-<before|after>-<向き>.png）。
// 使い方: node scripts/fit/check.mjs <組のID> [向き,向き] [一緒に描く部品の名前かIDの正規表現]（向きは ant,lat,post など scripts/pins/geometry.mjs の VIEWS）
// 前の形は NO_FIT=1 で同じ道具をもう一度動かして描く
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { loadDb, db, makeFrame, render } from "../pins/geometry.mjs";
import { loadModels } from "../model-audit/load.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const OUT = path.join(ROOT, "data-raw/fit");
const [groupId, viewArg = "ant,lat", withArg] = process.argv.slice(2);
const header = JSON.parse(fs.readFileSync(path.join(OUT, "fields.json"), "utf8"));
const group = header.groups.find((g) => g.id === groupId);
if (!group) throw new Error(`組 ${groupId} がありません`);
const stage = process.env.NO_FIT ? "before" : "after";
if (!process.env.NO_FIT) spawnSync(process.execPath, [import.meta.filename, groupId, viewArg, ...(withArg ? [withArg] : [])], { env: { ...process.env, NO_FIT: "1" }, stdio: "inherit" });
const { parts: glb } = await loadModels();
await loadDb({ za: true });
const { mesh, elementNames } = db();
const soft = group.ids.map((id) => ({ ...mesh(id), color: "#d1495b" }));
const lo = group.origin, hi = group.origin.map((v, k) => v + group.spacing * (group.dims[k] - 1));
const near = (id) => glb.get(id).bounds[0].every((v, k) => v < hi[k]) && glb.get(id).bounds[1].every((v, k) => v > lo[k]);
const bones = process.env.NO_BONES ? [] : [...glb.values()].filter((p) => p.system === "skeletal" && near(p.id)).map((p) => ({ ...mesh(p.id), color: "#e9dfc9" }));
// 一緒に描く部品（さまたげの器官など。ずらしのある部品はずらした形）
const withRe = withArg && new RegExp(withArg, "i");
const others = withRe ? [...glb.keys()].filter((id) => !group.ids.includes(id) && near(id) && (withRe.test(id) || withRe.test(elementNames.get(id) ?? ""))).map((id) => ({ ...mesh(id), color: "#30638e" })) : [];
for (const view of viewArg.split(",")) {
  const frame = makeFrame(soft, view, 700, 0.12);
  const out = path.join(OUT, `${groupId.replace(/[^a-z0-9-]+/gi, "_")}-${stage}-${view}.png`);
  await render({ meshes: [...bones, ...others, ...soft], frame, out, title: `${groupId} ${stage} ${view}` });
  console.log(out);
}
