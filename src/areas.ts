import areasJson from "../content/areas.json";
import { pins, type Pin } from "./content";

/**
 * 面のピン（2026-12-28）: 窩・関節面・器官の部位などを、丸い印ではなく実際の範囲（窩の縁・関節面のふち・胃体の境など）で示す。
 *
 * 範囲は、縁からの距離（中が＋）を並べた小さな3Dの格子。scripts/areas/areas.py がアプリの3Dの形の上で計算し、pack.py が系統ごとに詰める。
 * 部位ごとの置き場所と大きさ（content/areas.json）は JS に入り、格子（public/models/areas-<系統>.<ハッシュ>.bin）はその系統の3Dと一緒に読む。
 * 線（脳溝・稜・縁・縫合・溝）は、溝の底や稜の頂をたどる折れ線（scripts/areas/lines.py）と幅で示す。折れ線は areas.json に入っている。
 * 読む前と、読めない端末（DecompressionStream の無い古い Safari など）では、今までどおり丸い印（at・r）や区域（region）で示す。
 */
interface AreaEntry {
  /** 系統（格子のファイル） */
  s: string;
  /** 範囲を囲む球の中心と半径（m） */
  c: [number, number, number];
  r: number;
  /** 面の向き（薄い骨の裏側を塗らない。無ければ問わない） */
  f?: [number, number, number];
  /** 寄るときにカメラを置く向き。ピンの向き（cam・n・v）からだと反対側の骨などに隠れる部位だけ（scripts/areas/views.mjs が測る） */
  v?: [number, number, number];
  /** 左側にも折り返して示す（右側だけに収まる範囲） */
  m?: 1;
  /** 格子の角（m）・間隔（m）・点の数・距離の上限（m）・ファイルの中の始まり */
  lo: [number, number, number];
  h: number;
  d: [number, number, number];
  l: number;
  o: number;
}

export interface Area extends AreaEntry {
  id: string;
  /** 縁からの距離の格子（1点1バイト。(値 − 128) ÷ 127 × l。z がいちばん速く回る） */
  data: Uint8Array;
}

interface LineEntry {
  c: [number, number, number];
  r: number;
  v?: [number, number, number];
  m?: 1;
  /** 帯の半分の幅（m） */
  w: number;
  /** 折れ線の点（x, y, z を続けて。0.1mm の整数） */
  p: number[];
  /** 2本目からの線の始まりの点の番号 */
  b?: number[];
}

/** 線のピン。points は4つずつ（x, y, z, 前の点とつながるなら 1） */
export interface Line extends Pick<LineEntry, "c" | "r" | "v" | "m" | "w"> {
  id: string;
  points: Float32Array;
}

const { files, areas: entries, lines: lineEntries } = areasJson as unknown as {
  files: Record<string, { url: string; bytes: number; size: number }>;
  areas: Record<string, AreaEntry>;
  lines: Record<string, LineEntry>;
};

/** オフライン用にまとめて保存するファイル（src/offline.ts） */
export const areaFiles: Record<string, { url: string; bytes: number }> = files;

/** 面のピンのある部位 */
export const areaEntries: Readonly<Record<string, AreaEntry>> = entries;

const lines = new Map<string, Line>(Object.entries(lineEntries).map(([id, { p, b = [], ...rest }]) => {
  const starts = new Set([0, ...b]);
  const points = new Float32Array((p.length / 3) * 4);
  for (let i = 0; i < p.length / 3; i++) points.set([p[i * 3] / 1e4, p[i * 3 + 1] / 1e4, p[i * 3 + 2] / 1e4, starts.has(i) ? 0 : 1], i * 4);
  return [id, { ...rest, id, points }];
}));
export const lineIds: readonly string[] = [...lines.keys()];

/** 面・線で示す部位の広さ（囲む球）と寄る向き。格子を読む前でも、カメラの寄り方に使う */
export function extentOf(id: string): Pick<AreaEntry, "c" | "r" | "v"> | undefined {
  return entries[id] ?? lineEntries[id];
}

const loaded = new Map<string, Area>();
/** ピンの物（pins の値）から部位の ID。ピン打ちツールで打ち直したピンは別の物になるので、面ではなく丸い印に戻る */
const idOfPin = new Map<Pin, string>([...Object.keys(entries), ...lines.keys()].flatMap((id) => (pins[id] ? [[pins[id], id] as const] : [])));

export function areaById(id: string): Area | undefined {
  return pins[id] && idOfPin.get(pins[id]) === id ? loaded.get(id) : undefined;
}

export function lineById(id: string): Line | undefined {
  return pins[id] && idOfPin.get(pins[id]) === id ? lines.get(id) : undefined;
}

/** ピンの範囲（面か線）。まだ読んでいない・丸い印だけの部位は undefined */
export function shapeOfPin(pin: Pin): Area | Line | undefined {
  const id = idOfPin.get(pin);
  return id === undefined ? undefined : loaded.get(id) ?? lines.get(id);
}

export const isLine = (shape: Area | Line): shape is Line => "points" in shape;

/** ほどいた格子（系統1つぶん）をしまう */
export function registerAreas(system: string, bytes: Uint8Array): void {
  if (bytes.length !== files[system]?.size) throw new Error(`areas-${system}: 大きさが合いません`);
  for (const [id, entry] of Object.entries(entries)) {
    if (entry.s !== system) continue;
    loaded.set(id, { ...entry, id, data: bytes.subarray(entry.o, entry.o + entry.d[0] * entry.d[1] * entry.d[2]) });
  }
}

const loading = new Map<string, Promise<boolean>>();

/** 系統の格子を読む（1度だけ）。読めなければ false（丸い印のまま使う） */
export function loadAreas(system: string): Promise<boolean> {
  const file = files[system];
  if (!file) return Promise.resolve(false);
  let job = loading.get(system);
  if (!job) {
    job = (async () => {
      if (typeof DecompressionStream === "undefined") return false;
      const response = await fetch(`${import.meta.env.BASE_URL}${file.url}`);
      if (!response.ok || !response.body) throw new Error(`${file.url}: ${response.status}`);
      registerAreas(system, new Uint8Array(await new Response(response.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer()));
      return true;
    })().catch((error: unknown) => {
      // 通信が切れていたなど。次に開いたときにもう一度読む
      console.warn("面のピンを読めませんでした", error);
      loading.delete(system);
      return false;
    });
    loading.set(system, job);
  }
  return job;
}

/**
 * 点から範囲の縁までの距離（m。中が＋）。格子の外と、縁から遠い所は −Infinity。
 * mirror なら左側の範囲として読む（src/viewer.ts のシェーダーと同じ読み方）
 */
export function areaDepth(area: Area, point: [number, number, number], mirror = false): number {
  const [nx, ny, nz] = area.d;
  const x = ((mirror ? -point[0] : point[0]) - area.lo[0]) / area.h;
  const y = (point[1] - area.lo[1]) / area.h;
  const z = (point[2] - area.lo[2]) / area.h;
  if (!(x >= 0 && y >= 0 && z >= 0 && x <= nx - 1 && y <= ny - 1 && z <= nz - 1)) return -Infinity;
  const i = Math.min(Math.floor(x), nx - 2), j = Math.min(Math.floor(y), ny - 2), k = Math.min(Math.floor(z), nz - 2);
  const u = x - i, v = y - j, w = z - k;
  const at = (a: number, b: number, c: number) => area.data[c + nz * (b + ny * a)];
  const row = (a: number, b: number) => at(a, b, k) * (1 - w) + at(a, b, k + 1) * w;
  const value = (row(i, j) * (1 - v) + row(i, j + 1) * v) * (1 - u) + (row(i + 1, j) * (1 - v) + row(i + 1, j + 1) * v) * u;
  return value <= 2 ? -Infinity : ((value - 128) / 127) * area.l;
}

/** 点から折れ線までの距離（m） */
export function lineDistance({ points }: Line, [x, y, z]: [number, number, number]): number {
  let best = Infinity;
  for (let i = 0; i < points.length; i += 4) {
    const bx = points[i], by = points[i + 1], bz = points[i + 2];
    let dx = x - bx, dy = y - by, dz = z - bz;
    if (points[i + 3] > 0) {
      const ex = points[i - 4] - bx, ey = points[i - 3] - by, ez = points[i - 2] - bz;
      const t = Math.max(0, Math.min(1, (dx * ex + dy * ey + dz * ez) / Math.max(ex * ex + ey * ey + ez * ez, 1e-12)));
      dx -= ex * t; dy -= ey * t; dz -= ez * t;
    }
    best = Math.min(best, dx * dx + dy * dy + dz * dz);
  }
  return Math.sqrt(best);
}

/** 点が範囲（面か線の帯）からどれだけ外にあるか（中なら 0 以下、面で遠ければ Infinity）。左右のある部位は、左側も折り返して比べる */
export function shapeGap(shape: Area | Line, point: [number, number, number]): number {
  const at = (mirror: boolean) => (isLine(shape) ? lineDistance(shape, mirror ? [-point[0], point[1], point[2]] : point) - shape.w : -areaDepth(shape, point, mirror));
  return shape.m ? Math.min(at(false), at(true)) : at(false);
}
