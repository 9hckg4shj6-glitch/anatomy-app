import type { Vec3 } from "./landmarks";
import type { ModelSpec, Section } from "./viewer";

/**
 * 3D模型（#/model。src/ui/model.ts）の状態。docs/普段使い.md「3D模型」。
 * 3Dに頼らない部分（部品のまとまり・組み合わせの見本・元に戻す）をここに置き、テストする（tests/model.test.ts）
 */

/** 部品のまとまり（語と、その語の部品のうち押した側のもの）。key は語ID と側（右 -1・左 1・両側 0） */
export interface Part {
  key: string;
  term: string | null;
  elements: string[];
}

export type ModelSide = ModelSpec["side"];

export interface ModelState {
  /** 系統ID（皮膚は "body"）ごとの濃さ 0〜1 */
  opacity: Record<string, number>;
  /** 濃さを 0 にする前の濃さ（系統の名前を押して出し入れするとき、元の濃さに戻す） */
  lastOpacity: Record<string, number>;
  hidden: Part[];
  faded: Part[];
  solo: boolean;
  side: ModelSide;
  explode: number;
  offsets: Record<string, Vec3>;
  section: Section | null;
}

/** 皮膚の系統ID（content/systems.json には無く、3Dの index.json にだけある） */
export const SKIN = "body";

/** 組み合わせの見本。押すと系統の濃さをこの組み合わせにする（隠した部品・動かした部品はそのまま） */
export const PRESETS: { id: string; label: string; opacity: Record<string, number> }[] = [
  { id: "organs", label: "骨と内臓", opacity: { skeletal: 1, respiratory: 1, digestive: 1, urogenital: 1, endocrine: 1, cardiovascular: 1, body: 0.25 } },
  { id: "muscles", label: "筋と骨", opacity: { skeletal: 1, muscular: 1, body: 0 } },
  { id: "bones", label: "骨格", opacity: { skeletal: 1, joints: 1 } },
  { id: "vessels", label: "血管と神経", opacity: { skeletal: 0.35, cardiovascular: 1, nervous: 1, body: 0.15 } },
  { id: "all", label: "全部（人体模型）", opacity: { skeletal: 1, joints: 1, muscular: 1, cardiovascular: 1, lymphatic: 1, respiratory: 1, digestive: 1, urogenital: 1, endocrine: 1, nervous: 1, sensory: 1, body: 0.2 } },
];

/** はじめて開いたときの模型（骨と内臓。皮膚をうっすら） */
export function initialState(): ModelState {
  return {
    opacity: { ...PRESETS[0].opacity }, lastOpacity: {}, hidden: [], faded: [], solo: false, side: "both", explode: 0, offsets: {}, section: null,
  };
}

/** 元に戻すための写し */
export function cloneState(state: ModelState): ModelState {
  return structuredClone(state);
}

/**
 * 押した部品から、その語のまとまり（level 0 が一番細かい語。大きくするほど大きなまとまり）の部品を集める。
 * 左右のある語は押した側だけ（右の腎臓だけを外す、など）。正中の部品はどちらの側でも入れる。
 * terms は部品を含む語（細かい順）、elementsOf は語の部品、sideOf は部品の側（-1 右・1 左・0 正中。読み込んでいなければ null）
 */
export function partAt(
  element: string, level: number, terms: string[],
  elementsOf: (term: string) => string[], sideOf: (element: string) => -1 | 0 | 1 | null,
): Part {
  if (!terms.length) return { key: `@${element}`, term: null, elements: [element] };
  const term = terms[Math.min(Math.max(level, 0), terms.length - 1)];
  const side = sideOf(element) ?? 0;
  const all = elementsOf(term);
  const elements = all.filter((id) => {
    const at = sideOf(id);
    return at === null ? false : side === 0 || at === 0 || at === side;
  });
  // 押した側の部品が無い（押した部品が正中など）ときは、その語の部品をすべて
  const picked = elements.length ? elements : [...all];
  if (!picked.includes(element)) picked.push(element);
  const sides = new Set(all.map(sideOf).filter((at) => at !== null && at !== 0));
  return { key: `${term}${sides.size > 1 && side !== 0 ? (side < 0 ? "@R" : "@L") : ""}`, term, elements: picked };
}

/** 部品のまとまりの名前（左右のあるものは「右の」「左の」を付ける） */
export function partName(part: Part, name: (term: string) => string): string {
  const base = part.term ? name(part.term) : "名前の無い部品";
  if (part.key.endsWith("@R")) return `右の${base}`;
  if (part.key.endsWith("@L")) return `左の${base}`;
  return base;
}

/** 隠す・薄くするの一覧に入れる（同じまとまりは入れかえる。隠すと薄くするは片方だけ） */
export function withPart(state: ModelState, part: Part, kind: "hidden" | "faded"): ModelState {
  const next = cloneState(state);
  next.hidden = next.hidden.filter((item) => item.key !== part.key);
  next.faded = next.faded.filter((item) => item.key !== part.key);
  next[kind].push(part);
  return next;
}

/** 隠した・薄くしたまとまりを戻す（key が無ければ全部） */
export function withoutPart(state: ModelState, key?: string): ModelState {
  const next = cloneState(state);
  next.hidden = key ? next.hidden.filter((item) => item.key !== key) : [];
  next.faded = key ? next.faded.filter((item) => item.key !== key) : [];
  return next;
}

/** 部品を動かす（体の座標 m）。動かした量は足していく */
export function withOffset(state: ModelState, elements: string[], delta: Vec3): ModelState {
  const next = cloneState(state);
  for (const id of elements) {
    const [x, y, z] = next.offsets[id] ?? [0, 0, 0];
    next.offsets[id] = [x + delta[0], y + delta[1], z + delta[2]];
  }
  return next;
}

/** 部品を元の位置へ（elements が無ければ全部） */
export function withoutOffset(state: ModelState, elements?: string[]): ModelState {
  const next = cloneState(state);
  if (!elements) next.offsets = {};
  else for (const id of elements) delete next.offsets[id];
  return next;
}

/** 系統を出し入れする（出すときは前の濃さ、無ければ 1） */
export function toggleSystem(state: ModelState, system: string): ModelState {
  const next = cloneState(state);
  const now = next.opacity[system] ?? 0;
  if (now > 0) {
    next.lastOpacity[system] = now;
    next.opacity[system] = 0;
  } else {
    next.opacity[system] = next.lastOpacity[system] || (system === SKIN ? 0.25 : 1);
  }
  return next;
}

/** 組み合わせの見本にする（見本に無い系統は出さない） */
export function withPreset(state: ModelState, presetId: string): ModelState {
  const preset = PRESETS.find((item) => item.id === presetId);
  if (!preset) return state;
  const next = cloneState(state);
  for (const [id, value] of Object.entries(next.opacity)) if (value > 0) next.lastOpacity[id] = value;
  next.opacity = { ...preset.opacity };
  return next;
}

/** 今の組み合わせがどの見本か（無ければ null） */
export function presetOf(state: ModelState): string | null {
  const shown = (opacity: Record<string, number>) => Object.entries(opacity).filter(([, value]) => value > 0).sort(([a], [b]) => a.localeCompare(b)).map(([id, value]) => `${id}:${value}`).join(",");
  return PRESETS.find((preset) => shown(preset.opacity) === shown(state.opacity))?.id ?? null;
}

/** 動かした部品の数・隠した数など、元に戻せる変更があるか */
export function isChanged(state: ModelState): boolean {
  return !!(state.hidden.length || state.faded.length || Object.keys(state.offsets).length || state.explode || state.section || state.side !== "both" || state.solo);
}

/** 3Dに渡す見せ方 */
export function toSpec(state: ModelState, selected: Part | null): ModelSpec {
  return {
    opacity: { ...state.opacity },
    hidden: state.hidden.flatMap((part) => part.elements),
    faded: state.faded.flatMap((part) => part.elements),
    selected: selected?.elements ?? [],
    solo: state.solo,
    side: state.side,
    explode: state.explode,
    offsets: structuredClone(state.offsets),
  };
}

/** 元に戻す・やり直す（変える前の写しを新しい順に残す。多すぎたら古いものから捨てる。新しく変えたら、やり直しは消える） */
export class History {
  private readonly stack: ModelState[] = [];
  private readonly undone: ModelState[] = [];
  constructor(private readonly limit = 60) {}
  push(state: ModelState): void {
    this.stack.push(cloneState(state));
    if (this.stack.length > this.limit) this.stack.shift();
    this.undone.length = 0;
  }
  pop(): ModelState | undefined {
    return this.stack.pop();
  }
  /** 1つ戻した状態（now は今の状態。やり直しに残す）。戻すものが無ければ undefined */
  undo(now: ModelState): ModelState | undefined {
    const previous = this.stack.pop();
    if (previous) this.undone.push(cloneState(now));
    return previous;
  }
  /** 戻したものをもう一度（now は今の状態） */
  redo(now: ModelState): ModelState | undefined {
    const next = this.undone.pop();
    if (next) this.stack.push(cloneState(now));
    return next;
  }
  get size(): number {
    return this.stack.length;
  }
  get redoSize(): number {
    return this.undone.length;
  }
  clear(): void {
    this.stack.length = this.undone.length = 0;
  }
}

/** 系統の見せ方の3つ（欄のボタン）。細かい濃さはつまみで */
export type Veil = "off" | "thin" | "full";
/** 透かすときの濃さ（6割より薄いので、奥の部品をタップできる） */
export const THIN = 0.25;

export function veilOf(state: ModelState, system: string): Veil {
  const value = state.opacity[system] ?? 0;
  return value <= 0 ? "off" : value < 0.6 ? "thin" : "full";
}

/** 系統を、透かす・はっきり見せるの間で切り替える（出していなければ透かして出す） */
export function toggleThin(state: ModelState, system: string): ModelState {
  const next = cloneState(state);
  next.opacity[system] = veilOf(state, system) === "thin" ? 1 : THIN;
  return next;
}

/** 語の部品を全部（左右とも）まとめたもの。見本の場面で、語を隠す・薄くする・選ぶのに使う */
export function wholePart(term: string, elementsOf: (term: string) => string[]): Part {
  return { key: term, term, elements: [...elementsOf(term)] };
}

/** 探した部位が見えるように: その部品を隠した・薄くしたまとまりを戻し、片側だけで消えていれば両側に、系統が出ていなければ出す */
export function revealed(state: ModelState, elements: string[], system: string): ModelState {
  const next = cloneState(state);
  const wanted = new Set(elements);
  const keep = (part: Part) => !part.elements.some((id) => wanted.has(id));
  next.hidden = next.hidden.filter(keep);
  next.faded = next.faded.filter(keep);
  next.side = "both";
  next.solo = false;
  if (!((next.opacity[system] ?? 0) > 0)) next.opacity[system] = 1;
  return next;
}

/**
 * 見本の場面（自由に操作の「まずはこれを」）。押すだけで、よく使う組み立てになる。何ができるかを見て知るためと、授業でよく見る所をすぐ開くため。
 * hide・fade・solo は語ID、from は見る向き、focus は映す語（無ければ見えている部品の全体）
 */
export interface Starter {
  id: string;
  label: string;
  note: string;
  opacity: Record<string, number>;
  hide?: string[];
  fade?: string[];
  solo?: string;
  explode?: number;
  section?: Section;
  from: Vec3;
  focus?: string[];
}

export const STARTERS: Starter[] = [
  {
    id: "chest", label: "胸の中をのぞく", note: "胸郭を透かして、肺と心臓", opacity: { skeletal: 1, respiratory: 1, cardiovascular: 1 },
    fade: ["ribs", "costal-cartilages", "sternum"], from: [0, 0, 1], focus: ["ribs"],
  },
  {
    id: "heart", label: "心臓を分解する", note: "部屋と弁を離して見る", opacity: { cardiovascular: 1 },
    solo: "heart", explode: 0.6, from: [-0.25, 0.1, 1], focus: ["heart"],
  },
  {
    id: "belly", label: "おなかの臓器を離す", note: "胃・腸・肝臓・膵臓", opacity: { digestive: 1, skeletal: 0.15 },
    explode: 0.45, from: [0, 0, 1], focus: ["liver", "small-intestine", "large-intestine"],
  },
  {
    id: "brain", label: "脳を輪切りにする", note: "水平断。CT と同じく下から見る", opacity: { nervous: 1, skeletal: 1, sensory: 1 },
    section: { axis: "y", at: 1.545, keep: 1 }, from: [0, -1, 0], focus: ["cerebrum"],
  },
  {
    id: "cuff", label: "肩の奥の筋", note: "三角筋と僧帽筋を外して後ろから", opacity: { skeletal: 1, muscular: 1 },
    hide: ["deltoid", "trapezius"], from: [-0.45, 0.15, -1], focus: ["scapula", "supraspinatus", "infraspinatus"],
  },
  {
    id: "buttock", label: "お尻の奥の筋と神経", note: "大殿筋を外して、梨状筋と坐骨神経", opacity: { skeletal: 1, muscular: 1, nervous: 1 },
    hide: ["gluteus-maximus"], from: [-0.3, 0.05, -1], focus: ["piriformis", "gluteus-medius"],
  },
];

/** 見本の場面の状態（前の片付けや動かした部品は残さない。戻すのは「元に戻す」で） */
export function starterState(starter: Starter, elementsOf: (term: string) => string[]): { state: ModelState; part: Part | null } {
  const part = (term: string) => wholePart(term, elementsOf);
  return {
    state: {
      ...initialState(), opacity: { ...starter.opacity }, hidden: (starter.hide ?? []).map(part), faded: (starter.fade ?? []).map(part),
      solo: !!starter.solo, explode: starter.explode ?? 0, section: starter.section ? { ...starter.section } : null,
    },
    part: starter.solo ? part(starter.solo) : null,
  };
}

/** 断面の高さのめやす（水平断。体の座標の高さ m） */
export const CUT_LEVELS: [label: string, at: number][] = [
  ["目", 1.518], ["首", 1.4], ["心臓", 1.225], ["肝臓・胃", 1.11], ["腎臓", 1.03], ["骨盤", 0.8], ["太もも", 0.6],
];

/** 名前を付けて残した模型（db.settings の modelSaves） */
export interface SavedModel {
  id: string;
  name: string;
  state: ModelState;
  view: [Vec3, Vec3] | null;
  savedAt: string;
}

const isVec = (value: unknown): value is Vec3 => Array.isArray(value) && value.length === 3 && value.every((n) => typeof n === "number" && Number.isFinite(n));
const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

/** 残してある模型を読む。形の違うものは捨て、模型の作り直しで無くなった部品（known が false）は除く */
export function readSaves(value: unknown, known: (element: string) => boolean): SavedModel[] {
  if (!Array.isArray(value)) return [];
  const number = (n: unknown, max = 1) => (typeof n === "number" && Number.isFinite(n) ? Math.min(Math.max(n, 0), max) : 0);
  const levels = (raw: unknown) => Object.fromEntries(Object.entries(isObject(raw) ? raw : {}).map(([id, n]) => [id, number(n)]));
  const parts = (raw: unknown): Part[] => (Array.isArray(raw) ? raw : []).flatMap((item) => {
    if (!isObject(item) || typeof item.key !== "string" || !Array.isArray(item.elements)) return [];
    const elements = item.elements.filter((id): id is string => typeof id === "string" && known(id));
    return elements.length ? [{ key: item.key, term: typeof item.term === "string" ? item.term : null, elements }] : [];
  });
  return value.flatMap((item) => {
    if (!isObject(item) || typeof item.id !== "string" || typeof item.name !== "string" || !isObject(item.state)) return [];
    const raw = item.state;
    const cut = raw.section;
    const section = isObject(cut) && (cut.axis === "x" || cut.axis === "y" || cut.axis === "z") && typeof cut.at === "number"
      ? { axis: cut.axis, at: cut.at, keep: cut.keep === 1 ? 1 : -1 } as Section : null;
    const offsets = Object.fromEntries(Object.entries(isObject(raw.offsets) ? raw.offsets : {}).filter((entry): entry is [string, Vec3] => known(entry[0]) && isVec(entry[1])));
    const state: ModelState = {
      opacity: levels(raw.opacity), lastOpacity: levels(raw.lastOpacity), hidden: parts(raw.hidden), faded: parts(raw.faded), solo: false,
      side: raw.side === "right" || raw.side === "left" ? raw.side : "both", explode: number(raw.explode), offsets, section,
    };
    const view = Array.isArray(item.view) && isVec(item.view[0]) && isVec(item.view[1]) ? [item.view[0], item.view[1]] as [Vec3, Vec3] : null;
    return [{ id: item.id, name: item.name, state, view, savedAt: typeof item.savedAt === "string" ? item.savedAt : "" }];
  });
}

/** 残すときの名前の案（隠した・外へ出した部品・断面・組み合わせから） */
export function saveName(state: ModelState, name: (term: string) => string, count: number): string {
  const first = state.hidden[0] ?? state.faded[0];
  if (first) return `${partName(first, name)}を${state.hidden.length ? "外した" : "透かした"}所`;
  if (state.section) return `${{ y: "水平断", x: "矢状断", z: "前頭断" }[state.section.axis]}`;
  const preset = PRESETS.find((item) => item.id === presetOf(state));
  return preset ? `${preset.label}${state.explode ? "（分解）" : ""}` : `模型 ${count + 1}`;
}

/** 同じ所をもう一度タップしたとみなす、画面の上の距離（px） */
export const SAME_TAP = 16;

/**
 * 同じ所を続けてタップしたら1つ奥へ（一番奥の次は手前へ戻る）。
 * layers は手前から並んだまとまりの鍵（同じまとまりは1つに）、current は今選んでいる鍵
 */
export function nextLayer(layers: string[], current: string | null): number {
  const at = current === null ? -1 : layers.indexOf(current);
  return layers.length ? (at + 1) % layers.length : -1;
}

/**
 * 3D模型の2つの使い方（docs/普段使い.md「3D模型の2つの使い方」）。look＝見る（部位をタップすると図鑑の説明。はじめての人向け）、
 * free＝自由に操作（部品を隠す・取り外す・透かす・切る。上級者向け）
 */
export type ModelMode = "look" | "free";

/** アドレス（#/model/look・#/model/free）で選んでいればそれ、無ければ前に選んだもの、それも無ければ見る */
export function modelModeOf(arg: string, saved: unknown): ModelMode {
  if (arg === "look" || arg === "free") return arg;
  return saved === "free" ? "free" : "look";
}
