// 臓器の図「肝臓・胆道・膵臓」の、肝鎌状間膜・冠状間膜まで載った平面図3枚（前・上・下）の元の図を作る。
// Sobotta『Atlas and Text-book of Human Anatomy』(1906) の図387・388・389（Commons、Public domain。白黒の図版）から、
// 焼き込まれた英語の文字と引き出し線を消し、部位ごとに色を付けて content/diagrams/liver-*.png に書く。
// 形・明暗は元の図のまま（明るさに色を割り当てるだけで、描き足しはしない）。名前はアプリがラベルで付ける。座標はどれも元の図のピクセル。
// 使い方: node scripts/diagrams/liver-art.mjs [anterior|superior|inferior]（無ければ全部）。元の図は data-raw/plate-art/（無ければ取り寄せる）
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";

const ROOT = path.resolve(import.meta.dirname, "../..");
const ART = path.join(ROOT, "data-raw/plate-art");
const LIMIT = 30_000_000;

/** 明るさ（0〜255）→ 色 */
const RAMPS = {
  liver: [[0, 40, 15, 13], [60, 108, 44, 36], [120, 163, 80, 64], [180, 206, 134, 112], [225, 241, 208, 188], [255, 253, 246, 233]],
  membrane: [[0, 74, 52, 44], [90, 156, 128, 106], [170, 217, 194, 165], [255, 254, 247, 232]],
  green: [[0, 16, 32, 14], [80, 62, 100, 50], [150, 120, 162, 88], [220, 192, 217, 152], [255, 246, 251, 232]],
  blue: [[0, 18, 24, 52], [90, 60, 88, 148], [170, 122, 150, 200], [255, 234, 241, 251]],
  red: [[0, 52, 8, 8], [90, 154, 38, 36], [170, 212, 94, 84], [255, 255, 226, 216]],
};

const FIGURES = {
  anterior: {
    url: "https://upload.wikimedia.org/wikipedia/commons/2/26/Sobo_1906_387.png", gain: 1.45,
    // 図の外まわり（この外の文字・点線は白にする）
    organ: [[245, 262], [390, 85], [560, 32], [800, 12], [985, 40], [1180, 150], [1345, 222], [1640, 222], [1760, 240], [1900, 312], [1895, 338], [1790, 342], [1776, 420], [1768, 600], [1700, 780], [1590, 905], [1440, 1010], [1290, 1072], [1190, 1074], [1142, 1045], [1100, 1052], [1064, 1046], [1000, 1068], [775, 1076], [740, 1122], [690, 1128], [630, 1110], [600, 1070], [480, 1100], [240, 1178], [196, 1165], [208, 900], [236, 580], [300, 340], [338, 272]],
    lines: [[732, 1076, 752, 1096, 5], [1136, 962, 1088, 1042, 3]],
    clear: [[236, 552, 256, 572], [1788, 246, 1810, 262], [1784, 338, 1806, 362], [1034, 78, 1072, 96], [242, 1176, 262, 1190], [1074, 1044, 1088, 1062]],
    // 走査の汚れ・引き出し線をならす所（なめらかに塗られた肝臓の面だけ。縁と間膜は触らない）
    smooth: [[[268, 520], [330, 320], [430, 205], [560, 140], [760, 112], [900, 150], [1080, 262], [1200, 372], [1218, 420], [1180, 580], [1150, 690], [1105, 840], [1050, 960], [980, 1030], [780, 1040], [600, 1040], [480, 1075], [330, 1118], [240, 1130], [232, 960], [244, 720]], [[1300, 480], [1360, 420], [1480, 402], [1560, 388], [1640, 372], [1735, 412], [1735, 600], [1670, 780], [1570, 895], [1430, 990], [1290, 1042], [1196, 1040], [1170, 1000], [1212, 950], [1212, 880], [1226, 720], [1268, 600]]],
    zones: [
      ["membrane", [[230, 275], [390, 80], [560, 20], [800, 0], [1000, 30], [1340, 205], [1650, 210], [1910, 300], [1910, 345], [1790, 345], [1765, 405], [1730, 375], [1680, 352], [1620, 346], [1560, 360], [1525, 384], [1480, 377], [1400, 375], [1345, 387], [1318, 412], [1290, 442], [1264, 462], [1256, 500], [1251, 550], [1241, 600], [1226, 650], [1201, 700], [1188, 750], [1179, 800], [1166, 850], [1160, 885], [1150, 905], [1146, 960], [1138, 1000], [1102, 1052], [1068, 1050], [1086, 990], [1098, 925], [1112, 895], [1124, 850], [1147, 800], [1157, 750], [1177, 700], [1188, 650], [1201, 600], [1206, 550], [1223, 500], [1241, 450], [1248, 398], [1230, 362], [1190, 322], [1120, 268], [1040, 208], [960, 152], [880, 110], [780, 84], [640, 90], [520, 118], [420, 172], [366, 238], [340, 280]]],
      ["membrane", [[1138, 885], [1206, 895], [1206, 945], [1150, 965]], [70, 130]],
      ["green", [[604, 1062], [640, 1057], [700, 1057], [772, 1064], [768, 1088], [738, 1116], [690, 1126], [640, 1112], [612, 1088]]],
    ],
  },
  superior: {
    url: "https://upload.wikimedia.org/wikipedia/commons/7/7f/Sobo_1906_388.png", gain: 1.5,
    organ: [[70, 600], [80, 440], [130, 320], [240, 222], [420, 140], [620, 106], [785, 106], [830, 98], [1050, 82], [1210, 100], [1390, 172], [1520, 290], [1610, 460], [1650, 650], [1640, 830], [1590, 1000], [1530, 1090], [1440, 1130], [1330, 1140], [1180, 1110], [1040, 1040], [920, 940], [838, 846], [745, 806], [680, 798], [590, 765], [545, 712], [485, 700], [400, 790], [285, 876], [250, 970], [215, 1008], [185, 930], [135, 805], [95, 740]],
    lines: [[303, 752, 322, 804, 6], [846, 658, 800, 702, 5], [776, 800, 784, 822, 5]],
    clear: [[1574, 986, 1602, 1022], [660, 792, 690, 806], [376, 792, 394, 804]],
    smooth: [[[322, 800], [312, 762], [352, 690], [418, 612], [500, 556], [556, 566], [572, 606], [540, 660], [480, 680], [420, 735], [370, 790]], [[600, 660], [640, 612], [700, 625], [765, 670], [770, 730], [735, 772], [660, 772], [590, 740]], [[812, 700], [888, 700], [856, 756], [800, 756]]],
    zones: [
      ["blue", [[614, 592], [618, 555], [660, 530], [720, 516], [790, 519], [830, 534], [860, 566], [905, 574], [940, 600], [942, 650], [908, 705], [868, 770], [840, 842], [795, 834], [748, 806], [775, 776], [790, 740], [786, 682], [750, 640], [700, 606], [650, 593]]],
      ["membrane", [[136, 806], [250, 862], [276, 870], [244, 962], [215, 1008], [180, 905]]],
      ["membrane", [[785, 764], [860, 762], [856, 802], [800, 794], [772, 778]]],
    ],
  },
  inferior: {
    url: "https://upload.wikimedia.org/wikipedia/commons/c/cc/Sobo_1906_389.png", gain: 1.08,
    organ: [[52, 560], [66, 440], [110, 310], [190, 212], [262, 130], [284, 60], [286, 20], [322, 20], [326, 80], [350, 150], [410, 222], [468, 300], [535, 322], [560, 322], [580, 345], [640, 312], [695, 300], [740, 258], [830, 232], [850, 240], [960, 160], [1080, 112], [1180, 100], [1300, 112], [1390, 140], [1500, 225], [1600, 380], [1660, 580], [1688, 800], [1686, 960], [1650, 1080], [1560, 1160], [1380, 1200], [1130, 1216], [1060, 1234], [1000, 1214], [960, 1200], [860, 1186], [760, 1160], [724, 1130], [722, 1172], [698, 1172], [686, 1110], [668, 1080], [640, 1130], [575, 1146], [430, 1126], [260, 1020], [130, 850], [66, 690]],
    clear: [[1666, 600, 1700, 626], [1684, 722, 1704, 748], [1686, 982, 1704, 1004], [460, 294, 473, 305], [300, 60, 322, 96]],
    lines: [[466, 326, 468, 354, 6], [628, 330, 636, 356, 6], [775, 254, 786, 284, 6], [918, 216, 906, 268, 6], [902, 286, 889, 348, 5], [1494, 196, 1464, 234, 4], [1500, 214, 1484, 256, 5], [1475, 288, 1436, 404, 6], [704, 1112, 700, 1136, 5], [1652, 615, 1432, 706, 7], [1662, 740, 1188, 913, 7], [1664, 990, 1462, 1068, 7]],
    zones: [
      ["blue", [[694, 304], [730, 264], [790, 240], [836, 236], [850, 258], [870, 290], [908, 312], [955, 370], [1000, 480], [1007, 560], [992, 592], [920, 602], [868, 592], [845, 540], [830, 400], [795, 355]]],
      ["membrane", [[788, 356], [935, 318], [955, 372], [820, 406]]],
      ["blue", [[676, 664], [712, 660], [905, 648], [962, 688], [960, 706], [978, 716], [930, 728], [900, 720], [850, 708], [806, 702], [780, 698], [700, 706], [676, 742]]],
      ["red", [[692, 804], [722, 827], [770, 803], [830, 789], [878, 832], [915, 842], [945, 824], [962, 792], [966, 764], [946, 758], [918, 803], [896, 802], [862, 770], [830, 758], [790, 757], [766, 764], [802, 726], [798, 704], [760, 699], [706, 706], [710, 728], [760, 726], [748, 755], [722, 785]]],
      ["red", [[872, 828], [890, 836], [900, 856], [924, 886], [934, 922], [928, 926], [912, 894], [888, 866]]],
      ["green", [[832, 709], [870, 711], [915, 729], [970, 727], [1000, 709], [1030, 701], [1060, 699], [1064, 732], [1030, 734], [1002, 746], [988, 752], [990, 800], [996, 840], [1018, 862], [1006, 876], [960, 868], [922, 856], [955, 832], [963, 790], [966, 752], [915, 752], [870, 736]]],
      ["green", [[905, 852], [945, 860], [1000, 876], [1024, 872], [1050, 920], [1100, 980], [1146, 1040], [1156, 1100], [1137, 1170], [1097, 1217], [1055, 1232], [1008, 1217], [968, 1180], [944, 1110], [934, 1000], [935, 930], [925, 890]]],
      ["membrane", [[666, 742], [693, 745], [690, 850], [692, 950], [701, 1060], [722, 1168], [700, 1172], [681, 1085], [664, 1000]]],
      ["membrane", [[236, 156], [284, 60], [284, 18], [322, 18], [327, 90], [352, 156], [300, 140]]],
    ],
  },
};

const polygonSvg = (W, H, polygons, grow) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="#000"/>${polygons.map((p) => `<polygon points="${p.map((q) => q.join(",")).join(" ")}" fill="#fff" stroke="#fff" stroke-width="${2 * grow}" stroke-linejoin="round"/>`).join("")}</svg>`);
const maskOf = async (W, H, polygons, blur, grow = 0) => {
  let image = sharp(polygonSvg(W, H, polygons, grow)).extractChannel(0);
  if (blur) image = image.blur(blur);
  return image.raw().toBuffer();
};
const colorAt = (ramp, v) => {
  const i = Math.max(1, ramp.findIndex((stop) => stop[0] >= v));
  const [a, b] = [ramp[i - 1], ramp[i]], t = (v - a[0]) / (b[0] - a[0]);
  return [1, 2, 3].map((c) => a[c] + (b[c] - a[c]) * t);
};

/** 引き出し線の帯を消す: 大まかな明るさは両脇から補い、細かい調子（銅版の点）はすぐ脇の同じ絵から写す */
async function eraseLines(g, W, H, lines) {
  const low = await sharp(Buffer.from(g), { raw: { width: W, height: H, channels: 1 } }).blur(4).extractChannel(0).raw().toBuffer();
  const src = Uint8Array.from(g);
  const at = (x, y) => Math.min(H - 1, Math.max(0, Math.round(y))) * W + Math.min(W - 1, Math.max(0, Math.round(x)));
  for (const [x1, y1, x2, y2, half] of lines) {
    if (!half) continue;
    const len = Math.hypot(x2 - x1, y2 - y1), tx = (x2 - x1) / len, ty = (y2 - y1) / len, off = 2 * half + 6;
    for (let s = -half; s <= len + half; s += 0.5) for (let d = -half; d <= half; d += 0.5) {
      const x = x1 + tx * s - ty * d, y = y1 + ty * s + tx * d;
      const sideA = at(x - ty * (off - d), y + tx * (off - d)), sideB = at(x + ty * (off + d), y - tx * (off + d));
      const t = (d + half) / (2 * half), smooth = low[sideB] * (1 - t) + low[sideA] * t;
      if (low[sideA] > 215 || low[sideB] > 215) continue; // 図の縁（片側が余白）は触らない
      const near = d >= 0 ? at(x - ty * off, y + tx * off) : at(x + ty * off, y - tx * off);
      g[at(x, y)] = Math.max(0, Math.min(255, smooth + src[near] - low[near]));
    }
  }
}

async function make(name) {
  const figure = FIGURES[name];
  const file = path.join(ART, figure.url.split("/").pop());
  if (!fs.existsSync(file)) {
    fs.mkdirSync(ART, { recursive: true });
    const response = await fetch(figure.url, { headers: { "User-Agent": "anatomy-app-plates/1.0 (https://github.com/9hckg4shj6-glitch/anatomy-app)" } });
    if (!response.ok) throw new Error(`${figure.url}: ${response.status}`);
    fs.writeFileSync(file, Buffer.from(await response.arrayBuffer()));
  }
  const { data, info } = await sharp(file, { limitInputPixels: LIMIT }).flatten({ background: "#ffffff" }).toColourspace("b-w").extractChannel(0).raw().toBuffer({ resolveWithObject: true });
  const { width: W, height: H } = info;
  const g = Uint8Array.from(data);
  await eraseLines(g, W, H, figure.lines);
  // 縁にはみ出した引き出し線の端・文字の切れ端
  for (const [x0, y0, x1, y1] of figure.clear ?? []) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) g[y * W + x] = 255;
  if (figure.smooth) {
    const even = await sharp(Buffer.from(g), { raw: { width: W, height: H, channels: 1 } }).median(25).blur(7).extractChannel(0).raw().toBuffer();
    const mask = await maskOf(W, H, figure.smooth, 9);
    for (let k = 0; k < g.length; k++) if (mask[k]) g[k] = Math.round(g[k] + ((even[k] - g[k]) * mask[k]) / 255);
  }
  // 図の外: まわりの線の外と、そこから続く白い所
  const inside = await maskOf(W, H, [figure.organ], 0, 10);
  const outside = new Uint8Array(W * H);
  const stack = [];
  const push = (k) => { if (!outside[k] && (inside[k] < 128 || g[k] > 226)) { outside[k] = 1; stack.push(k); } };
  for (let k = 0; k < W * H; k++) if (inside[k] < 128) push(k);
  while (stack.length) {
    const k = stack.pop(), x = k % W;
    if (x > 0) push(k - 1);
    if (x < W - 1) push(k + 1);
    if (k >= W) push(k - W);
    if (k < W * (H - 1)) push(k + W);
  }
  // 離れた小さな塊（図のそばの点線・文字の切れ端）を捨てる
  const seen = new Uint8Array(W * H);
  for (let k0 = 0; k0 < W * H; k0++) {
    if (outside[k0] || seen[k0]) continue;
    const blob = [k0];
    seen[k0] = 1;
    for (let i = 0; i < blob.length; i++) {
      const k = blob[i], x = k % W;
      for (const q of [x > 0 ? k - 1 : -1, x < W - 1 ? k + 1 : -1, k - W, k + W]) if (q >= 0 && q < W * H && !outside[q] && !seen[q]) { seen[q] = 1; blob.push(q); }
    }
    if (blob.length < 5000) for (const k of blob) outside[k] = 1;
  }
  // 部位の色。3つ目に [暗, 明] があれば、その明るさの間で効かせる（暗い肝臓の上に出た、明るい索だけに色を付ける）
  const zones = [];
  for (const [ramp, polygon, range] of figure.zones) zones.push([RAMPS[ramp], await maskOf(W, H, [polygon], 1.6), range]);
  const out = Buffer.alloc(W * H * 3, 255);
  for (let k = 0; k < W * H; k++) {
    if (outside[k]) continue;
    let color = colorAt(RAMPS.liver, Math.min(255, g[k] * figure.gain));
    for (const [ramp, mask, range] of zones) {
      if (!mask[k]) continue;
      const t = (mask[k] / 255) * (range ? Math.min(1, Math.max(0, (g[k] - range[0]) / (range[1] - range[0]))) : 1), over = colorAt(ramp, Math.min(255, g[k] * (1 + (figure.gain - 1) * 0.4)));
      color = color.map((v, c) => v + (over[c] - v) * t);
    }
    out.set(color.map(Math.round), k * 3);
  }
  const target = path.join(ROOT, `content/diagrams/liver-${name}.png`);
  await sharp(out, { raw: { width: W, height: H, channels: 3 } }).png({ compressionLevel: 9 }).toFile(target);
  console.log(target, `${W}×${H}`);
}

const names = process.argv.slice(2);
for (const name of names.length ? names : Object.keys(FIGURES)) await make(name);
