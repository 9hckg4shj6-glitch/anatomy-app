import { h } from "../dom";
import { LEADS, leadSeries, markRange, rrIntervals, type EcgMark, type EcgRecord, type Lead } from "../ecg";

/**
 * 心電図の紙（docs/心電図.md「心電図の紙」）。ふつうの記録と同じ 25 mm/秒・10 mm/mV の方眼に、実際の 12誘導を描く。
 * - grid: 3段×4列（各 2.5 秒）と、下の長い記録（10 秒）。病院の 12誘導の紙と同じ並べ方
 * - stack: 12誘導を同じ時間（2.5 秒）で縦に1列に並べる（スマホ向け）。長い記録は別の紙で
 * 印（ここを見る）・RR 間隔・P 波の▼・1 mV の目盛りを描く。押すと2点の間の時間を測る（ものさし）
 */

const SVG = "http://www.w3.org/2000/svg";
const svg = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>, ...children: (Node | string)[]): SVGElementTagNameMap[K] => {
  const element = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, String(value));
  element.append(...children);
  return element;
};

const MM_PER_S = 25;
const MM_PER_MV = 10;
/** 左の余白（1 mV の目盛りの四角い波） */
const LEFT = 9;
const ROW = 30;
const STACK_ROW = 24;
const TOP = 4;
export const GRID: Lead[][] = [["I", "aVR", "V1", "V4"], ["II", "aVL", "V2", "V5"], ["III", "aVF", "V3", "V6"]];
export const COLUMN_SECONDS = 2.5;

export type PaperLayout = "grid" | "stack";

export interface PaperOptions {
  record: EcgRecord;
  layout: PaperLayout;
  marks?: EcgMark[];
  rhythmLead?: Lead;
  showRR?: boolean;
  /** stack・rhythm の時間の窓（秒） */
  from?: number;
  seconds?: number;
  /** 下の長い記録だけ（stack のときの別の紙・一覧の小さい絵） */
  rhythmOnly?: boolean;
  /** 印の文字の置きかえ（{pr} など） */
  label?: (text: string) => string;
  /** ものさしを付けない（小さい絵） */
  still?: boolean;
}

interface Strip {
  lead: Lead;
  /** 紙の上の左の x（mm）と、行の上の y（mm） */
  x: number;
  y: number;
  height: number;
  /** 記録の時間の窓（秒） */
  from: number;
  to: number;
  rhythm: boolean;
}

/** 心電図の紙（SVG）と、印を出す・隠すための関数 */
export function ecgPaper(options: PaperOptions): { element: SVGSVGElement; width: number; height: number; strips: Strip[]; setMarks: (on: boolean) => void } {
  const { record } = options;
  const rhythmLead = options.rhythmLead ?? "II";
  const strips: Strip[] = [];
  let width: number;
  let height: number;
  if (options.rhythmOnly) {
    const from = options.from ?? 0;
    const seconds = options.seconds ?? 10;
    width = LEFT + seconds * MM_PER_S;
    height = TOP + ROW + 2;
    strips.push({ lead: rhythmLead, x: LEFT, y: TOP, height: ROW, from, to: from + seconds, rhythm: true });
  } else if (options.layout === "grid") {
    width = LEFT + 10 * MM_PER_S;
    height = TOP + ROW * 4 + 2;
    GRID.forEach((row, r) => row.forEach((lead, c) => strips.push({
      lead, x: LEFT + c * COLUMN_SECONDS * MM_PER_S, y: TOP + r * ROW, height: ROW, from: c * COLUMN_SECONDS, to: (c + 1) * COLUMN_SECONDS, rhythm: false,
    })));
    strips.push({ lead: rhythmLead, x: LEFT, y: TOP + ROW * 3, height: ROW, from: 0, to: 10, rhythm: true });
  } else {
    const from = options.from ?? 0;
    const seconds = options.seconds ?? COLUMN_SECONDS;
    width = LEFT + seconds * MM_PER_S;
    height = TOP + STACK_ROW * 12 + 2;
    LEADS.forEach((lead, i) => strips.push({ lead, x: LEFT, y: TOP + i * STACK_ROW, height: STACK_ROW, from, to: from + seconds, rhythm: false }));
  }

  const root = svg("svg", { viewBox: `0 0 ${width} ${height}`, class: "ecg-paper", role: "img", "aria-label": "心電図（25 mm/秒・10 mm/mV）" });
  // 方眼: 1 mm の細い線と 5 mm の太い線
  const id = `ecg-grid-${Math.random().toString(36).slice(2, 8)}`;
  root.append(svg("defs", {},
    svg("pattern", { id: `${id}-s`, width: 1, height: 1, patternUnits: "userSpaceOnUse" }, svg("path", { d: "M1 0H0V1", class: "ecg-grid-minor" })),
    svg("pattern", { id, width: 5, height: 5, patternUnits: "userSpaceOnUse" },
      svg("rect", { width: 5, height: 5, fill: `url(#${id}-s)` }),
      svg("path", { d: "M5 0H0V5", class: "ecg-grid-major" })),
  ));
  root.append(svg("rect", { x: 0, y: 0, width, height, class: "ecg-paper-bg" }), svg("rect", { x: 0, y: 0, width, height, fill: `url(#${id})` }));

  const markLayer = svg("g", { class: "ecg-marks" });
  const traceLayer = svg("g", { class: "ecg-traces" });
  root.append(markLayer, traceLayer);
  const fs = record.fs;
  const cache = new Map<Lead, Float32Array>();
  const series = (lead: Lead) => {
    let found = cache.get(lead);
    if (!found) cache.set(lead, (found = leadSeries(record, lead)));
    return found;
  };
  const xOf = (strip: Strip, t: number) => strip.x + (t - strip.from) * MM_PER_S;

  const drawnRows = new Set<number>();
  for (const strip of strips) {
    const values = series(strip.lead);
    const mid = strip.y + strip.height * (strip.rhythm || options.layout === "stack" ? 0.6 : 0.58);
    // 行の初めに 1 mV の目盛り（0.2 秒・10 mm の四角い波）
    if (!drawnRows.has(strip.y)) {
      drawnRows.add(strip.y);
      traceLayer.append(svg("path", { d: `M1 ${mid}h1.5v${-MM_PER_MV}h5v${MM_PER_MV}h1.5`, class: "ecg-cal" }));
    }
    const a = Math.max(0, Math.floor(strip.from * fs));
    const b = Math.min(values.length - 1, Math.ceil(strip.to * fs));
    let d = "";
    for (let i = a; i <= b; i++) d += `${i === a ? "M" : "L"}${xOf(strip, i / fs).toFixed(2)} ${(mid - values[i] * MM_PER_MV).toFixed(2)}`;
    traceLayer.append(svg("path", { d, class: "ecg-trace" }));
    traceLayer.append(svg("text", { x: strip.x + 1.2, y: strip.y + 4.2, class: "ecg-lead" }, strip.rhythm && !options.rhythmOnly ? `${strip.lead}（長い記録）` : strip.lead));
    // 列の切りかわりの短い縦線
    if (!strip.rhythm && options.layout === "grid" && strip.x > LEFT) traceLayer.append(svg("path", { d: `M${strip.x} ${mid - 3}v6`, class: "ecg-split" }));

    // RR 間隔（秒）
    if (strip.rhythm && options.showRR) {
      const rr = rrIntervals(record);
      record.beats.slice(1).forEach(([t], i) => {
        const t0 = record.beats[i][0];
        if (t0 < strip.from || t > strip.to) return;
        traceLayer.append(svg("text", { x: (xOf(strip, t0) + xOf(strip, t)) / 2, y: strip.y + strip.height - 2, class: "ecg-rr", "text-anchor": "middle" }, rr[i].toFixed(2)));
      });
    }
  }

  // 印
  const label = options.label ?? ((text: string) => text);
  const used = new Map<number, [number, number][]>();
  for (const mark of options.marks ?? []) {
    const strip = strips.find((s) => (mark.lead === "rhythm" ? s.rhythm : !s.rhythm && s.lead === mark.lead));
    if (!strip) continue;
    const ranges = markRange(record, mark, strip.from, strip.to);
    if (!ranges) continue;
    if (mark.part === "pfree") {
      for (const [t0, t1] of ranges) {
        const p = record.p?.find(([t]) => Math.abs(t - (t0 + t1) / 2) < 0.01);
        const x = xOf(strip, (t0 + t1) / 2);
        markLayer.append(svg("path", { d: `M${x - 1.6} ${strip.y + 9}h3.2l-1.6 2.6z`, class: p && p[1] ? "ecg-pmark" : "ecg-pmark hidden" }));
      }
      continue;
    }
    const [t0, t1] = ranges[0];
    const x0 = xOf(strip, t0);
    const x1 = xOf(strip, t1);
    // 同じ行で文字が重ならないよう、段をずらす（同じ段で 22 mm 以内に別の印があれば次の段へ）
    const row = used.get(strip.y) ?? [];
    let level = 0;
    while (row.some(([x, l]) => l === level && Math.abs(x - x0) < 22)) level++;
    row.push([x0, level]);
    used.set(strip.y, row);
    const text = label(mark.label);
    const ty = strip.y + 3 + level * 4.2;
    markLayer.append(
      svg("rect", { x: x0, y: strip.y + 1, width: Math.max(1.2, x1 - x0), height: strip.height - 2, rx: 0.8, class: "ecg-mark" }),
      // 列ぜんたいの印は、誘導の名前と重ならないよう少し右から書く
      svg("text", { x: x0 + (mark.part === "span" ? 7 : 0.4), y: ty + 4.6, class: "ecg-mark-label" }, text),
    );
  }

  // ものさし: 2点を押すと、その間の時間（秒）と、RR として見たときの心拍数
  if (!options.still) {
    const caliper = svg("g", { class: "ecg-caliper" });
    root.append(caliper);
    let first: number | null = null;
    root.addEventListener("click", (event) => {
      const box = root.getBoundingClientRect();
      const x = ((event.clientX - box.left) / box.width) * width;
      const y = ((event.clientY - box.top) / box.height) * height;
      if (first === null) {
        first = x;
        caliper.replaceChildren(svg("path", { d: `M${x} 0V${height}`, class: "ecg-caliper-line" }));
        return;
      }
      const a = first;
      first = null;
      if (Math.abs(x - a) < 0.3) {
        caliper.replaceChildren();
        return;
      }
      const seconds = Math.abs(x - a) / MM_PER_S;
      const text = `${seconds.toFixed(2)} 秒（${Math.round(seconds * 1000)} ms）${seconds >= 0.3 ? `・RR なら ${Math.round(60 / seconds)}/分` : ""}`;
      const tx = Math.min(width - 2, Math.max(2, (a + x) / 2));
      caliper.replaceChildren(
        svg("path", { d: `M${a} 0V${height}M${x} 0V${height}`, class: "ecg-caliper-line" }),
        svg("path", { d: `M${a} ${y}H${x}`, class: "ecg-caliper-span" }),
        svg("text", { x: tx, y: Math.max(5, y - 1.5), class: "ecg-caliper-label", "text-anchor": "middle" }, text),
      );
    });
  }
  return { element: root, width, height, strips, setMarks: (on) => markLayer.classList.toggle("off", !on) };
}

/** 紙を横に動かせる入れ物と、大きさのボタン（拡大・縮小・全体） */
export function paperBox(paper: { element: SVGSVGElement; width: number }, initial: number | "fit", caption?: string): HTMLElement {
  const scroll = h("div", { class: "ecg-scroll" });
  scroll.append(paper.element);
  let scale: number | "fit" = initial;
  const apply = () => {
    if (scale === "fit") {
      paper.element.style.width = "100%";
      scroll.classList.add("fit");
    } else {
      paper.element.style.width = `${Math.round(paper.width * scale)}px`;
      scroll.classList.remove("fit");
    }
  };
  apply();
  const zoom = (factor: number) => {
    const now = scale === "fit" ? scroll.clientWidth / paper.width : scale;
    scale = Math.min(9, Math.max(1.2, now * factor));
    apply();
  };
  return h("div", { class: "ecg-paper-box" },
    scroll,
    h("div", { class: "ecg-paper-tools" },
      h("button", { class: "ghost-button", type: "button", "aria-label": "縮小", onClick: () => zoom(1 / 1.4) }, "－"),
      h("button", { class: "ghost-button", type: "button", "aria-label": "拡大", onClick: () => zoom(1.4) }, "＋"),
      h("button", { class: "ghost-button", type: "button", onClick: () => { scale = "fit"; apply(); } }, "全体"),
      caption ? h("span", { class: "muted" }, caption) : "",
    ),
  );
}
