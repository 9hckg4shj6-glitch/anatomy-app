// 心電図の電極の位置を、アプリの骨格と皮膚の形から求める（docs/心電図.md「電極の位置」）。
// 胸の電極は教科書の決まりどおり、肋間（肋軟骨と肋骨のすき間）・胸骨の縁・鎖骨中線・前腋窩線・中腋窩線から決め、皮膚の上へ出す。
// 出力: public/ecg/electrodes.json（体の座標 m・Y上・前が +z・本人の左が +x）
// 使い方: node scripts/ecg/electrodes.mjs
import fs from "node:fs";
import path from "node:path";
import { bbox, centroid, loadParts, rayHit, ROOT, termElements } from "./geometry.mjs";

const SKIN = "FJ2810";
const RIBS = ["first-rib", "second-rib", "third-rib", "fourth-rib", "fifth-rib", "sixth-rib", "seventh-rib"];
const ids = [...RIBS, "costal-cartilages", "manubrium", "body-of-sternum", "clavicle", "radius", "ulna", "tibia", "fibula", "heart"];
const wanted = new Set([SKIN, ...ids.flatMap(termElements)]);
const parts = await loadParts(["skeletal", "cardiovascular", "body"], wanted);
const skin = parts.get(SKIN);
const round = (p) => p.map((v) => +v.toFixed(4));

/** 左右の部品（side 1 = 本人の左〈x > 0〉、-1 = 右） */
const sided = (id, side) => termElements(id).map((e) => parts.get(e)).find((p) => p && Math.sign(centroid(p.points)[0]) === side);

// 肋軟骨は語が1つなので、高さの順に並べて第1〜第7肋軟骨とする（左右それぞれ。8〜10 は肋骨弓で、ここでは使わない）
const cartilages = (side) => termElements("costal-cartilages").filter((e) => !e.startsWith("ZA_")).map((e) => parts.get(e))
  .filter((p) => p && Math.sign(centroid(p.points)[0]) === side)
  .sort((a, b) => centroid(b.points)[1] - centroid(a.points)[1]);

/** 部品の点のうち、x が [x0, x1] にあって前から見える側（帯の中でいちばん前の面から 1.5 cm 以内）の点の y の範囲。zmax は上下の部品をまとめて測る */
function frontY(list, x0, x1, zmax) {
  const ys = [];
  for (const part of list) {
    const p = part.points;
    for (let i = 0; i < p.length; i += 3) if (p[i] >= x0 && p[i] <= x1 && p[i + 2] > zmax - 0.015) ys.push(p[i + 1]);
  }
  return ys.length ? [Math.min(...ys), Math.max(...ys)] : null;
}

function bandFront(list, x0, x1) {
  let zmax = -Infinity;
  for (const part of list) {
    const p = part.points;
    for (let i = 0; i < p.length; i += 3) if (p[i] >= x0 && p[i] <= x1) zmax = Math.max(zmax, p[i + 2]);
  }
  return zmax;
}

/** 肋間（n 番目の肋骨〈肋軟骨〉の下の縁と n+1 番目の上の縁の真ん中）の高さ。x の帯で測る */
function intercostal(n, side, x0, x1) {
  const upper = [sided(RIBS[n - 1], side), cartilages(side)[n - 1]].filter(Boolean);
  const lower = [sided(RIBS[n], side), cartilages(side)[n]].filter(Boolean);
  const zmax = bandFront([...upper, ...lower], x0, x1);
  const a = frontY(upper, x0, x1, zmax);
  const b = frontY(lower, x0, x1, zmax);
  if (!a || !b) throw new Error(`第${n}肋間が x ${x0}〜${x1} で見つからない`);
  return (a[0] + b[1]) / 2;
}

/** 体の中の点から前（+z）へ光線を出し、皮膚に当たった所（少し外へ） */
function onSkinFront(x, y, zFrom = 0.05) {
  const t = rayHit(skin, [x, y, zFrom], [0, 0, 1]);
  if (t === null) throw new Error(`皮膚に当たらない ${x} ${y}`);
  return [x, y, zFrom + t + 0.002];
}

// 胸骨の縁（第4肋間の高さの胸骨体の左右の端）
const sternum = parts.get(termElements("body-of-sternum")[0]);
const sb = bbox(sternum.points);
const edge = Math.min(Math.abs(sb.lo[0]), sb.hi[0]);
const y4r = intercostal(4, -1, -edge - 0.012, -edge);
const y4l = intercostal(4, 1, edge, edge + 0.012);
// 鎖骨中線（左の鎖骨の内側の端と外側の端の真ん中の x）
const clavicle = sided("clavicle", 1);
const cb = bbox(clavicle.points);
const mcl = (cb.lo[0] + cb.hi[0]) / 2;
const y5 = intercostal(5, 1, mcl - 0.008, mcl + 0.008);

const V1 = onSkinFront(-edge - 0.006, y4r);
const V2 = onSkinFront(edge + 0.006, y4l);
const V4 = onSkinFront(mcl, y5);
const mid = [(V2[0] + V4[0]) / 2, (V2[1] + V4[1]) / 2];
const V3 = onSkinFront(mid[0], mid[1]);
// V5・V6 は V4 と同じ高さ。胴の真ん中（左右の真ん中・前後の真ん中）から水平に光線を出し、
// 中腋窩線 = 真横（本人の左）、前腋窩線 = 真横から前へ 30°（教科書の水平面の誘導の向き V6 0°・V5 30° にならう）の皮膚
const back = (() => {
  const t = rayHit(skin, [0, V4[1], 0.1], [0, 0, -1]);
  return 0.1 - t;
})();
const middle = [0, V4[1], (back + V4[2]) / 2];
const around = (deg) => {
  const r = (deg * Math.PI) / 180;
  const dir = [Math.cos(r), 0, Math.sin(r)];
  const t = rayHit(skin, middle, dir);
  if (t === null) throw new Error(`皮膚に当たらない ${deg}°`);
  return [middle[0] + dir[0] * (t + 0.002), middle[1], middle[2] + dir[2] * (t + 0.002)];
};
const V5 = around(30);
const V6 = around(0);

// 四肢: 手首（橈骨・尺骨の下の端）と足首（脛骨・腓骨の下の端）の前の皮膚
const limb = (bones, side, up) => {
  const pts = bones.map((id) => sided(id, side)).flatMap((p) => Array.from(p.points));
  const lo = Math.min(...pts.filter((_, i) => i % 3 === 1));
  const sel = [];
  for (let i = 0; i < pts.length; i += 3) if (pts[i + 1] < lo + up) sel.push([pts[i], pts[i + 1], pts[i + 2]]);
  const c = [0, 1, 2].map((k) => sel.reduce((s, p) => s + p[k], 0) / sel.length);
  return onSkinFront(c[0], c[1] + up * 0.5, c[2] - 0.01);
};
const R = limb(["radius", "ulna"], -1, 0.03);
const L = limb(["radius", "ulna"], 1, 0.03);
const F = limb(["tibia", "fibula"], 1, 0.05);
const N = limb(["tibia", "fibula"], -1, 0.05);

// 心臓の電気の中心（心室の壁の点の真ん中）と、心臓の長軸（心底 → 心尖）
const ventricles = ["HT_lv", "HT_rv", "HT_ivs"].map((e) => parts.get(e));
const allV = ventricles.flatMap((p) => Array.from(p.points));
const center = [0, 1, 2].map((k) => allV.filter((_, i) => i % 3 === k).reduce((s, v) => s + v, 0) / (allV.length / 3));
// 心尖: 中心からいちばん遠い心室の点（左・前・下の方）
let apex = center;
let far = 0;
for (let i = 0; i < allV.length; i += 3) {
  const d = Math.hypot(allV[i] - center[0], allV[i + 1] - center[1], allV[i + 2] - center[2]);
  const toward = allV[i] - center[0] > 0 && allV[i + 1] - center[1] < 0;
  if (toward && d > far) {
    far = d;
    apex = [allV[i], allV[i + 1], allV[i + 2]];
  }
}

// 目印（電極の貼り方の段階で使う）: 胸骨角（胸骨柄と胸骨体のつなぎ目の前）
const manubrium = parts.get(termElements("manubrium")[0]);
const mb = bbox(manubrium.points);
const angleY = (mb.lo[1] + sb.hi[1]) / 2;
const sternalAngle = onSkinFront(0, angleY);

// 肋骨の番号ごとの部品（左右の肋骨と肋軟骨。数える段階で光らせる）と、胸骨の左縁での肋間の高さ（札の所）
const ribs = {};
for (let n = 1; n <= 7; n++) {
  ribs[n] = [1, -1].flatMap((side) => {
    const rib = termElements(RIBS[n - 1]).find((e) => parts.get(e) && Math.sign(centroid(parts.get(e).points)[0]) === side);
    const cart = termElements("costal-cartilages").filter((e) => !e.startsWith("ZA_")).filter((e) => parts.get(e) && Math.sign(centroid(parts.get(e).points)[0]) === side)
      .sort((a, b) => centroid(parts.get(b).points)[1] - centroid(parts.get(a).points)[1])[n - 1];
    return [rib, cart].filter(Boolean);
  });
}
const ics = {};
for (let n = 2; n <= 5; n++) ics[n] = round(onSkinFront(edge + 0.012, intercostal(n, 1, edge, edge + 0.012)));

const out = {
  note: "scripts/ecg/electrodes.mjs で、アプリの骨格（BodyParts3D）と皮膚の形から求めた。体の座標 m・Y上・前が +z・本人の左が +x",
  center: round(center),
  apex: round(apex),
  landmarks: {
    sternalAngle: round(sternalAngle),
    intercostal4: [round([-edge, y4r, V1[2]]), round([edge, y4l, V2[2]])],
    intercostal5: round([mcl, y5, V4[2]]),
    sternalEdge: +edge.toFixed(4),
    midclavicular: +mcl.toFixed(4),
  },
  ribs,
  ics,
  electrodes: { V1: round(V1), V2: round(V2), V3: round(V3), V4: round(V4), V5: round(V5), V6: round(V6), R: round(R), L: round(L), F: round(F), N: round(N) },
};
const dest = path.join(ROOT, "public/ecg/electrodes.json");
fs.mkdirSync(path.dirname(dest), { recursive: true });
fs.writeFileSync(dest, JSON.stringify(out, null, 1) + "\n");
console.log(JSON.stringify(out, null, 1));
