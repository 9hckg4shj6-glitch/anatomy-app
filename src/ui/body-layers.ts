import type { AnatomyViewer } from "../viewer";

/** めくる層: 表から奥へ。opacity は系統の濃さ（0〜1。無い系統は出さない） */
export interface Layer {
  id: string;
  ja: string;
  note: string;
  opacity: Record<string, number>;
}

export const LAYERS: Layer[] = [
  { id: "muscle", ja: "筋", note: "からだを動かす", opacity: { body: 0.2, muscular: 1, skeletal: 1 } },
  { id: "bone", ja: "骨", note: "からだを支える", opacity: { body: 0.2, skeletal: 1 } },
  { id: "organ", ja: "内臓", note: "息をする・食べる", opacity: { body: 0.2, skeletal: 0.15, respiratory: 1, digestive: 1, urogenital: 1, cardiovascular: 0.4 } },
  { id: "vessel", ja: "心臓と血管", note: "全身に血液を送る", opacity: { body: 0.2, skeletal: 0.15, cardiovascular: 1 } },
];

/** 層の番号 v（小数なら2つの層の間）での、系統ごとの濃さ */
export function layerAt(v: number): Record<string, number> {
  const clamped = Math.min(LAYERS.length - 1, Math.max(0, v));
  const i = Math.min(LAYERS.length - 2, Math.floor(clamped));
  const t = clamped - i;
  const a = LAYERS[i].opacity;
  const b = LAYERS[i + 1].opacity;
  const out: Record<string, number> = {};
  for (const id of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const value = (a[id] ?? 0) + ((b[id] ?? 0) - (a[id] ?? 0)) * t;
    if (value > 0.02) out[id] = value;
  }
  return out;
}

/**
 * 体を層でめくる（はじめの画面の人体と、体験の「めくる」）。3D模型の系統ごとの濃さ（viewer.setModel）で、筋→骨→内臓→心臓と血管を重ねて透かす。
 * set は続けて呼んでよい（前の描きかえが終わるまでは、いちばん新しい値だけを残す）。select はさわった部品を光らせる
 */
export function bodyLayers(viewer: AnatomyViewer, signal: AbortSignal): { at: () => number; set: (v: number) => Promise<void>; to: (v: number, ms?: number) => void; select: (elements: string[]) => void } {
  let at = 0;
  let busy = false;
  let waiting = false;
  let selected: string[] = [];
  let frame = 0;
  signal.addEventListener("abort", () => cancelAnimationFrame(frame), { once: true });
  const draw = async (): Promise<void> => {
    if (busy) {
      waiting = true;
      return;
    }
    busy = true;
    do {
      waiting = false;
      await viewer.setModel({ opacity: layerAt(at), hidden: [], faded: [], selected, solo: false, side: "both", explode: 0, offsets: {} });
    } while (waiting && !signal.aborted);
    busy = false;
  };
  const set = (v: number) => {
    at = v;
    return signal.aborted ? Promise.resolve() : draw();
  };
  return {
    at: () => at,
    set: (v) => {
      cancelAnimationFrame(frame);
      return set(v);
    },
    to: (v, ms = 1200) => {
      cancelAnimationFrame(frame);
      const from = at;
      const start = performance.now();
      const tick = (now: number) => {
        if (signal.aborted) return;
        const t = Math.min(1, (now - start) / ms);
        void set(from + (v - from) * t * t * (3 - 2 * t));
        if (t < 1) frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    },
    select: (elements) => {
      selected = elements;
      if (!signal.aborted) void draw();
    },
  };
}
