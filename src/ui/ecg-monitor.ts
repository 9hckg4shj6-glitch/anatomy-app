import * as THREE from "three";
import { h } from "../dom";
import type { Vec3 } from "../landmarks";
import { LEADS, loadLiveRecord, type Lead, type LiveRecord } from "../ecg";
import { ECG_EXAMPLES, exampleById } from "../ecg-examples";
import { answerDrill, DRILL_COUNT, drillChoices, drillPool, DrillSession, emptyRecord, loadDrill, RETRY_AFTER, saveDrill, topConfusions } from "../ecg-drill";
import {
  beatsAround, beatTour, buildLive, ladder, LIVE_GROUPS, LIVE_SPECS, liveCaption, liveMarks, liveSpecById, liveState, liveValue, signalAt, spreadRate, stepAt, stepView, WAVE_WORDS, watchParts,
  type BeatStep, type BeatTour, type HeartFocus, type Injury, type LadderLine, type Live, type LiveBeat, type LiveMark, type LiveSpec, type LiveState,
} from "../ecg-live";
import { loadRealHeart, type HeartFrame, type HeartMap, type HeartSpot, type RealHeart } from "../ecg-heart";
import { CM, growArrows } from "../motion-models/common";
import { buildHeart, CONDUCTION_PATHS, MUSCLE, type HeartTag } from "../motion-models/heart";
import type { Chamber, ValveKey } from "../motions";
import type { AppContext } from "./context";
import { detailOnly, easyOnly, levelScreen, type EcgLevel } from "./ecg-level";
import { placeTags, stageModel } from "./motion-models";
import { hex, type Player, toggle } from "./motions";
import { segmented } from "./settings-kit";

/** 0〜1 のなめらかな段 */
const smooth01 = (x: number): number => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};

/**
 * 心電図モニター（#/ecg・#/ecg/monitor/<見本>。docs/心電図の作り直し.md）。
 * 見本の実際の記録を、病院のモニターのように左から右へ描いていく。上の3Dの心臓（わかりやすい模型）が、
 * 描いている波と同じ瞬間に光り、縮む。計算は src/ecg-live.ts
 */

const MONITOR_BG = "#04130c";
const TRACE = "#3de27a";
const MARK_COLOR: Record<LiveMark["kind"], string> = { p: "#ffd23f", qrs: "#ff6b6b", t: "#6fb3ff", pvc: "#ff9f43" };
const MARK_LABEL: Record<LiveMark["kind"], string> = { p: "P", qrs: "QRS", t: "T", pvc: "PVC" };
/** 速さ（アプリを開いている間だけ覚えておく） */
const SPEEDS = [{ value: 1, label: "ふつう" }, { value: 0.5, label: "ゆっくり" }, { value: 0.25, label: "とてもゆっくり" }];
const remembered = { speed: 0.5, labels: true, beep: false, model: "real" as HeartKind, zoom: 1, big: false, ladder: true, slow: true, context: true };
/** 心臓の形: 本物の形（BodyParts3D を四腔断面で切ったもの。src/ecg-heart.ts）・模式図（動きの図鑑の「わかりやすい模型」） */
type HeartKind = "real" | "schematic";
/** 時間の幅（1画面の秒数を割る数）。大きくしたときに選べる */
const ZOOMS = [0.5, 0.75, 1, 1.5, 2, 3];
/** はしご図の線の色（P 黄・房室結節 白・心室 赤・近道と期外収縮と遅れる側 だいだい） */
const LADDER_COLOR: Record<LadderLine["kind"], string> = {
  atrial: "#ffd23f", node: "#e8fff0", ventricle: "#ff6b6b", slow: "#ff9f43", accessory: "#ff9f43", ectopic: "#ff9f43",
};
/** はしご図の段の名前（やさしく は日常の言葉で） */
const LADDER_NAMES: Record<EcgLevel, [string, string, string]> = { easy: ["心房", "つなぎ目", "心室"], detail: ["心房", "房室結節", "心室"] };

/** 説明の押せる語の下線の色（そのコマの波の色。長さ・間隔のコマは白に近い緑） */
const WORD_COLOR: Record<BeatStep["key"], string> = {
  p: "#e0a800", f: "#e0a800", pq: "#22a85a", qrs: "#e04848", st: "#22a85a", t: "#3b7fd6", rr: "#22a85a", pvc: "#ff9f43", pause: "#22a85a", dissociation: "#22a85a",
  nop: "#e0a800", prolong: "#22a85a", drop: "#e0a800", vf: "#e04848", count: "#22a85a", flat: "#22a85a", check: "#e0a800",
};

// ---------------------------------------------------------------- モニター（3Dの下の端）

class MonitorView {
  readonly element: HTMLElement;
  readonly play = h("button", { class: "ecg-monitor-play", type: "button" }) as HTMLButtonElement;
  /** 大きく（説明をたたみ、モニターを高くする） */
  readonly bigButton = h("button", { class: "ecg-monitor-big", type: "button" }) as HTMLButtonElement;
  private readonly heart = h("span", { class: "ecg-monitor-heart", "aria-hidden": "true" }, "♥");
  private readonly rate = h("b", { class: "ecg-monitor-rate" }, "--");
  private readonly title = h("b", { class: "ecg-monitor-title" });
  /** 伝わる所でスローにしている間に出す札 */
  private readonly slowBadge = h("span", { class: "ecg-monitor-slow", title: "伝わる所はスローで見せています（欄の「見せ方」で切り替え）" }, "スロー");
  private readonly note = h("span", { class: "ecg-monitor-note" });
  private readonly zoomLabel = h("span", { class: "ecg-monitor-zoom-label" });
  private readonly zoomBar: HTMLElement;
  private readonly canvas = h("canvas", { class: "ecg-monitor-canvas", "aria-label": "心電図モニター。押すとその瞬間で止まり、なぞると前後へ動かせます" }) as HTMLCanvasElement;
  // 1拍ずつ説明: 波の真上の吹き出しと、コマ送りの帯
  private readonly bubbleTitle = h("b", { class: "ecg-step-title" });
  private readonly bubbleNote = h("span", { class: "ecg-step-note" });
  private readonly bubbleWhy = h("span", { class: "ecg-step-why" });
  private readonly arrow = h("i", { class: "ecg-step-arrow", "aria-hidden": "true" });
  private readonly bubble = h("div", { class: "ecg-step-bubble", "aria-live": "polite", hidden: true }, this.bubbleTitle, this.bubbleNote, this.bubbleWhy, this.arrow);
  private readonly tourButton = h("button", { class: "ecg-monitor-tour", type: "button" }, "1拍ずつ説明 ›") as HTMLButtonElement;
  private readonly stepPrev = h("button", { class: "ecg-step-button", type: "button", "aria-label": "前のコマ" }, "‹ 前へ") as HTMLButtonElement;
  private readonly stepNext = h("button", { class: "ecg-step-button next", type: "button" }, "次へ ›") as HTMLButtonElement;
  private readonly stepCount = h("span", { class: "ecg-step-count" });
  /** 拡大（案 D）: 今のコマの所を大きく映し、まわりに印を付ける */
  private readonly zoomStep = h("button", { class: "ecg-step-button zoom", type: "button" }) as HTMLButtonElement;
  private readonly stepBar: HTMLElement;
  private readonly bar = h("div", { class: "ecg-monitor-bar" });
  private readonly g: CanvasRenderingContext2D;
  private width = 0;
  private height = 0;
  private dpr = 1;
  private shown = { time: 0, cursor: 0, start: 0, pps: 1, gap: 0, seconds: 1 };
  /** 吹き出しの高さ（その分だけ波を下げる） */
  private bubbleSpace = 0;
  /** 右上の入口のボタンの幅（波の名前をそこに書かない） */
  private tourWidth = 0;
  private tourAllowed = true;
  private arrowX = -1;
  live: Live | null = null;
  labels = remembered.labels;
  /** 誘導の名前を書く（名前を当てる練習で答える前は書かない。「モニター」「V3」で答えが分かってしまうので） */
  leadName = true;
  big = false;
  zoom = remembered.zoom;
  /** はしご図の帯を出す */
  ladderOn = remembered.ladder;
  ladderNames = LADDER_NAMES.easy;
  /** 1拍ずつ説明の拍と、今のコマ・拡大しているか */
  tour: { tour: BeatTour; index: number; zoomed: boolean } | null = null;
  /** 説明のとき今映している範囲（拡大・1拍全体へ、なめらかに寄せる） */
  private viewNow: { tour: BeatTour; at: [number, number] } | null = null;
  private readonly reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  /** 押した・なぞった瞬間（モニターの時刻） */
  onPick: ((time: number) => void) | null = null;
  onBig: ((on: boolean) => void) | null = null;
  /** 大きさが変わったとき（3Dの映し方を合わせ直す） */
  onResize: (() => void) | null = null;
  /** 1拍ずつ説明: 始める・コマを移る（-1 で前、+1 で次）・終わる */
  onTour: ((action: "start" | "prev" | "next" | "end" | "zoom") => void) | null = null;

  constructor() {
    this.g = this.canvas.getContext("2d")!;
    const zoomButton = (step: number, text: string, label: string) => h("button", {
      class: "ecg-monitor-zoom-button", type: "button", "aria-label": label,
      onClick: () => this.setZoom(ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, ZOOMS.indexOf(this.zoom) + step))]),
    }, text);
    this.zoomBar = h("span", { class: "ecg-monitor-zoom", role: "group", "aria-label": "時間の幅" },
      zoomButton(-1, "−", "時間の幅を広く（波を小さく）"), this.zoomLabel, zoomButton(1, "+", "時間の幅を狭く（波を横に大きく）"));
    this.stepBar = h("span", { class: "ecg-step-bar", role: "group", "aria-label": "1拍ずつ説明" },
      this.stepPrev, this.stepCount, this.stepNext, this.zoomStep,
      h("button", { class: "ecg-step-button end", type: "button", "aria-label": "1拍ずつ説明を終わる", onClick: () => this.onTour?.("end") }, "終わる"));
    this.bar.append(this.stepBar, this.zoomBar);
    this.element = h("div", { class: "ecg-monitor" },
      h("div", { class: "ecg-monitor-top" },
        this.play,
        h("span", { class: "ecg-monitor-hr-box" },
          h("span", { class: "ecg-monitor-hr", title: "心拍数（1分あたり）" }, this.heart, this.rate, h("small", {}, "/分")),
          this.slowBadge),
        h("span", { class: "ecg-monitor-text", "aria-live": "polite" }, this.title, this.note),
        this.bigButton,
      ),
      // 1拍ずつ説明の入口は、画面の右上の角（波の名前の行）に重ねる（モニターを高くしない）
      h("div", { class: "ecg-monitor-screen" }, this.canvas, this.bubble, this.tourButton),
      this.bar,
    );
    this.bigButton.addEventListener("click", () => this.onBig?.(!this.big));
    this.tourButton.addEventListener("click", () => this.onTour?.("start"));
    this.tourButton.addEventListener("pointerdown", (event) => event.stopPropagation());
    this.stepPrev.addEventListener("click", () => this.onTour?.("prev"));
    this.stepNext.addEventListener("click", () => this.onTour?.("next"));
    this.zoomStep.addEventListener("click", () => this.onTour?.("zoom"));
    this.setBig(false);
    this.setLadder(this.ladderOn);
    this.showTour(null);
    new ResizeObserver(() => {
      this.resize();
      this.onResize?.();
    }).observe(this.canvas);
    // 押すとその瞬間で止まる。止めたまま（再生中でも）横になぞると、その時刻の心臓を見られる
    let drag: { id: number; x: number; moved: boolean } | null = null;
    const at = (event: PointerEvent) => this.timeAt(event.clientX - this.canvas.getBoundingClientRect().left);
    this.canvas.addEventListener("pointerdown", (event) => {
      drag = { id: event.pointerId, x: event.clientX, moved: false };
      this.canvas.setPointerCapture(event.pointerId);
      const time = at(event);
      if (time !== null) this.onPick?.(time);
    });
    this.canvas.addEventListener("pointermove", (event) => {
      if (!drag || drag.id !== event.pointerId) return;
      if (Math.abs(event.clientX - drag.x) > 4) drag.moved = true;
      if (!drag.moved) return;
      const time = at(event);
      if (time !== null) this.onPick?.(time);
    });
    const end = () => (drag = null);
    this.canvas.addEventListener("pointerup", end);
    this.canvas.addEventListener("pointercancel", end);
  }

  setBig(on: boolean): void {
    this.big = on;
    this.element.classList.toggle("big", on);
    this.bigButton.textContent = on ? "⤡" : "⤢";
    this.bigButton.title = on ? "モニターを小さく（説明を出す）" : "モニターを大きく";
    this.bigButton.setAttribute("aria-label", this.bigButton.title);
    this.bigButton.setAttribute("aria-pressed", String(on));
    this.showBar();
    this.showZoom();
  }

  setLadder(on: boolean): void {
    this.ladderOn = on;
    this.element.classList.toggle("ladder", on);
  }

  /** 1拍ずつ説明のコマを出す（null で終わる）。detail は「なぜ」の行も出す。zoomed はそのコマの所を拡大する */
  showTour(tour: BeatTour | null, index = 0, detail = false, zoomed = false): void {
    this.tour = tour ? { tour, index, zoomed } : null;
    if (!tour) this.viewNow = null;
    this.element.classList.toggle("touring", !!tour);
    this.bubble.hidden = !tour;
    this.showBar();
    if (!tour) {
      this.bubbleSpace = 0;
      this.element.style.removeProperty("--ecg-bubble");
      return;
    }
    const step = tour.steps[index];
    this.bubbleTitle.textContent = step.title;
    this.bubbleNote.textContent = step.note;
    this.bubbleWhy.textContent = detail ? `なぜ: ${step.why}` : "";
    this.bubbleWhy.hidden = !detail;
    this.bubble.style.setProperty("--step", step.spans[0].color);
    this.arrow.hidden = step.anchor === null;
    this.arrowX = -1;
    this.stepCount.textContent = `${index + 1} / ${tour.steps.length}`;
    this.stepPrev.disabled = index === 0;
    const last = index === tour.steps.length - 1;
    this.stepNext.textContent = last ? "もう一度 ↺" : "次へ ›";
    this.stepNext.setAttribute("aria-label", last ? "初めのコマへ" : "次のコマ");
    this.zoomStep.textContent = zoomed ? "1拍全体" : "拡大";
    this.zoomStep.setAttribute("aria-pressed", String(zoomed));
    this.zoomStep.setAttribute("aria-label", zoomed ? "1拍全体を映す" : "このコマの所を拡大する");
    this.measureBubble();
  }

  /** 吹き出しの高さだけ、モニターを高くして波を下げる */
  private measureBubble(): void {
    if (!this.tour) return;
    const space = this.bubble.offsetHeight + 6;
    if (Math.abs(space - this.bubbleSpace) < 1) return;
    this.bubbleSpace = space;
    this.element.style.setProperty("--ecg-bubble", `${space}px`);
  }

  /** 「1拍ずつ説明」の入口を出すか（名前を当てる練習で、答えるまでは隠す） */
  setTourButton(on: boolean): void {
    this.tourAllowed = on;
    this.showBar();
  }

  private showBar(): void {
    const touring = !!this.tour;
    this.tourButton.hidden = touring || !this.tourAllowed;
    this.stepBar.hidden = !touring;
    this.zoomBar.hidden = touring || !this.big;
    this.bar.hidden = this.stepBar.hidden && this.zoomBar.hidden;
  }

  private setZoom(zoom: number): void {
    this.zoom = zoom;
    remembered.zoom = zoom;
    this.showZoom();
  }

  private showZoom(): void {
    this.zoomLabel.textContent = `1画面 ${this.seconds().toFixed(1)} 秒`;
  }

  private resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    // iPhone は画素の密度が 3。線と字がにじまないよう、その密度で描く
    this.dpr = Math.min(3, window.devicePixelRatio || 1);
    this.width = rect.width;
    this.height = rect.height;
    this.canvas.width = Math.round(rect.width * this.dpr);
    this.canvas.height = Math.round(rect.height * this.dpr);
    this.showZoom();
    this.measureBubble();
    this.tourWidth = this.tourButton.offsetWidth;
  }

  /** 1画面の秒数（スマホで約 3.3 秒。QRS と P の名前が重ならない幅）。大きくしたときは時間の幅を選べる */
  private seconds(): number {
    const base = Math.min(8, Math.max(2.5, (this.width || 360) / 110));
    return this.big ? Math.min(12, Math.max(1, base / this.zoom)) : base;
  }

  say(title: string, note: string): void {
    if (this.title.textContent !== title) this.title.textContent = title;
    if (this.note.textContent !== note) this.note.textContent = note;
  }

  /** 伝わる所でスローにしているか（札を出す） */
  slow(on: boolean): void {
    // 場所は空けたままにする（出たり消えたりで心拍数の数字が上下しないように）
    if (this.slowBadge.classList.contains("on") !== on) this.slowBadge.classList.toggle("on", on);
  }

  showRate(hr: number | null): void {
    const text = hr === null ? "--" : String(Math.round(hr));
    if (this.rate.textContent !== text) this.rate.textContent = text;
  }

  pulse(): void {
    this.heart.classList.remove("beat");
    void this.heart.offsetWidth;
    this.heart.classList.add("beat");
  }

  private timeAt(x: number): number | null {
    const s = this.shown;
    if (x <= s.cursor) return s.start + Math.max(0, x) / s.pps;
    if (x >= s.cursor + s.gap) return s.start - s.seconds + Math.min(this.width, x) / s.pps;
    return null;
  }

  private xOf(time: number): number | null {
    const s = this.shown;
    if (time >= s.start && time <= s.time) return (time - s.start) * s.pps;
    const old = (time - (s.start - s.seconds)) * s.pps;
    return old >= s.cursor + s.gap && old <= this.width ? old : null;
  }

  /**
   * time まで描く（掃引: 書いている所のすぐ先を消しながら、左から右へ上書きする）。mark は止めた瞬間の印。
   * 1拍ずつ説明のときは、その拍のまわりを止めた画面で描き、今のコマの所だけを明るくする
   */
  draw(time: number, mark: number | null): void {
    const live = this.live;
    const { g, width: w, height: ht } = this;
    if (!live || !w || !ht) return;
    const touring = this.tour;
    const step = touring ? touring.tour.steps[touring.index] : null;
    let segments: [number, number, number][];
    let pps: number;
    let cursor: number;
    if (touring) {
      // 映す範囲: 1拍全体か、拡大のときはそのコマの所。変わるときはなめらかに寄せる（新しい拍は1拍全体から寄せる。動きを減らす設定ではすぐ）
      const target = touring.zoomed ? stepView(touring.tour, touring.index) : touring.tour.view;
      if (!this.viewNow || this.viewNow.tour !== touring.tour || this.reduced) this.viewNow = { tour: touring.tour, at: [...(this.reduced ? target : touring.tour.view)] };
      else {
        const at = this.viewNow.at;
        for (const k of [0, 1] as const) at[k] += Math.abs(target[k] - at[k]) < 0.002 ? target[k] - at[k] : (target[k] - at[k]) * 0.2;
      }
      // はしご図の段の名前の分だけ、左をあける（名前の下に線が隠れないように）
      const [a0, b] = this.viewNow.at;
      const pad = this.ladderOn ? 64 : 0;
      pps = (w - pad) / (b - a0);
      const a = a0 - pad / pps;
      cursor = w;
      this.shown = { time: b, cursor, start: a, pps, gap: 0, seconds: b - a };
      segments = [[a, b, a]];
    } else {
      const seconds = this.seconds();
      pps = w / seconds;
      cursor = (((time / seconds) % 1) + 1) % 1 * w;
      const start = time - cursor / pps;
      const gap = Math.max(10, 0.12 * pps);
      this.shown = { time, cursor, start, pps, gap, seconds };
      // 今の掃引（start〜time）と、前の掃引の残り（消した所の先〜右端）
      segments = [[start, time, start], [start - seconds + (cursor + gap) / pps, start, start - seconds]];
    }
    const start = this.shown.start;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.fillStyle = MONITOR_BG;
    g.fillRect(0, 0, w, ht);

    // 縦の目盛り: 波の高さの範囲がちょうど入るように（行の上は波の名前の所。説明のときは吹き出しの下から、はしご図があればその上まで）
    const big = this.big;
    const lift = touring ? this.bubbleSpace : 0;
    const labelY = lift + (big ? 12 : 9);
    const top = lift + (big ? 24 : 18);
    const ladderH = this.ladderOn ? (big ? 62 : 42) : 0;
    const waveBottom = ht - ladderH;
    const bottom = waveBottom - (big ? 10 : 6);
    const [lo, hi] = live.range;
    const ppm = (bottom - top) / Math.max(1, hi - lo + 0.2);
    const base = top + (hi + 0.1) * ppm;
    const y = (v: number) => base - v * ppm;
    const xAt = (t: number, origin: number) => (t - origin) * pps;
    // 方眼: 心電図の紙と同じ 0.04 秒・0.1 mV の小さい目と、0.2 秒・0.5 mV の大きい目（小さい目は 4px より細かいときは描かない）
    const hair = 1 / this.dpr;
    const grid = (stepT: number, stepV: number, alpha: number, width: number) => {
      g.strokeStyle = `rgb(61 226 122 / ${alpha})`;
      g.lineWidth = width;
      g.beginPath();
      const first = Math.ceil(start / stepT);
      for (let k = first; (k * stepT - start) * pps <= w; k++) {
        const x = Math.round((k * stepT - start) * pps * this.dpr) / this.dpr + hair / 2;
        g.moveTo(x, top - 4);
        g.lineTo(x, waveBottom);
      }
      for (let v = Math.ceil((lo - 0.1) / stepV) * stepV; v <= hi + 0.1 + 1e-9; v += stepV) {
        const yy = Math.round(y(v) * this.dpr) / this.dpr + hair / 2;
        g.moveTo(0, yy);
        g.lineTo(w, yy);
      }
      g.stroke();
    };
    if (0.04 * pps >= 4 && 0.1 * ppm >= 4) grid(0.04, 0.1, 0.07, hair);
    grid(0.2, 0.5, 0.2, Math.max(hair, 1));

    // 細かく取る（1画素に 1.5 点。記録の点より細かいときは3次の補間）
    const sampleStep = 1 / Math.max(live.fs, pps * 1.5);
    const path = (from: number, to: number, origin: number) => {
      const line = new Path2D();
      let first = true;
      for (let t = from; t <= to + 1e-9; t += sampleStep) {
        const x = xAt(t, origin);
        const yy = y(liveValue(live, t, true));
        if (first) line.moveTo(x, yy);
        else line.lineTo(x, yy);
        first = false;
      }
      return line;
    };
    // 光る線（にじみ＋芯）
    const stroke = (line: Path2D, color: string, core: number, alpha = 1) => {
      g.strokeStyle = color;
      g.globalAlpha = 0.18 * alpha;
      g.lineWidth = core * 3.2;
      g.stroke(line);
      g.globalAlpha = alpha;
      g.lineWidth = core;
      g.stroke(line);
      g.globalAlpha = 1;
    };
    g.lineJoin = "round";
    g.lineCap = "round";
    const core = big ? 2.2 : 1.9;
    // 説明のときは全体を暗くし、今のコマの所だけを色で明るく（うしろに薄い帯）
    for (const [from, to, origin] of segments) if (to > from) stroke(path(from, to, origin), TRACE, core, step ? 0.32 : 1);
    if (step) {
      for (const span of step.spans) {
        const x0 = xAt(span.from, start);
        const x1 = xAt(span.to, start);
        g.fillStyle = span.color;
        g.globalAlpha = 0.13;
        g.fillRect(x0, top - 6, x1 - x0, waveBottom - top + 6);
        g.globalAlpha = 1;
        stroke(path(span.from, span.to, start), span.color, core + 0.9);
      }
    }

    // 波の名前と色（P 黄・QRS 赤・T 青）。名前は重ならないものだけ（QRS を先に）。説明で長さを測るコマでは、その行に長さを書く
    if (this.labels && !(step && step.brackets.length)) {
      const placed: [number, number][] = [];
      g.font = `bold ${big ? 14 : 12}px system-ui, sans-serif`;
      g.textAlign = "center";
      g.textBaseline = "middle";
      const order: LiveMark["kind"][] = ["qrs", "pvc", "t", "p"];
      for (const [from, to, origin] of segments) {
        if (to <= from) continue;
        const marks = liveMarks(live, from, to).sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
        for (const m of marks) {
          const a = Math.max(from, m.from);
          const b = Math.min(to, m.to);
          if (b > a && !step) stroke(path(a, b, origin), MARK_COLOR[m.kind], core + 0.4);
          const mid = (m.from + m.to) / 2;
          if (mid < from || mid > to) continue;
          const half = g.measureText(MARK_LABEL[m.kind]).width / 2 + 2;
          // 端で切れないように内側へ寄せる
          const x = Math.min(w - half, Math.max(half, xAt(mid, origin)));
          if (!step && x + half > w - this.tourWidth - 6) continue;
          if (placed.some(([l, r]) => x + half > l && x - half < r)) continue;
          placed.push([x - half, x + half]);
          const lit = !step || step.spans.some((s) => mid >= s.from && mid <= s.to);
          g.globalAlpha = lit ? 1 : 0.45;
          g.fillStyle = MARK_COLOR[m.kind];
          g.fillText(MARK_LABEL[m.kind], x, labelY);
          g.globalAlpha = 1;
        }
      }
    }
    // 長さを測る（PQ・RR など）: 名前の行に両はしの棒と矢印の線、まん中に秒
    if (step) {
      g.font = `bold ${big ? 14 : 12}px system-ui, sans-serif`;
      g.textAlign = "center";
      g.textBaseline = "middle";
      for (const b of step.brackets) {
        const x0 = xAt(b.from, start);
        const x1 = xAt(b.to, start);
        g.strokeStyle = "#ffffff";
        g.lineWidth = 1.4;
        g.setLineDash([2, 3]);
        g.globalAlpha = 0.55;
        g.beginPath();
        for (const x of [x0, x1]) {
          g.moveTo(x, labelY);
          g.lineTo(x, waveBottom);
        }
        g.stroke();
        g.setLineDash([]);
        g.globalAlpha = 1;
        g.beginPath();
        g.moveTo(x0, labelY - 5);
        g.lineTo(x0, labelY + 5);
        g.moveTo(x1, labelY - 5);
        g.lineTo(x1, labelY + 5);
        g.moveTo(x0, labelY);
        g.lineTo(x1, labelY);
        g.stroke();
        const half = g.measureText(b.label).width / 2 + 4;
        const cx = (x0 + x1) / 2;
        g.fillStyle = MONITOR_BG;
        g.fillRect(cx - half, labelY - 8, half * 2, 16);
        g.fillStyle = "#ffffff";
        g.fillText(b.label, cx, labelY + 0.5);
      }
    }

    // 書いている所の点（掃引のとき）
    if (!step) {
      g.fillStyle = "#d9ffe6";
      g.beginPath();
      g.arc(cursor, y(liveValue(live, time, true)), big ? 3.6 : 3, 0, Math.PI * 2);
      g.fill();
    }
    // 誘導の名前と目盛り（大きいときは 1 目盛りの長さ）
    g.font = `bold ${big ? 13 : 12}px system-ui, sans-serif`;
    g.textAlign = "left";
    g.textBaseline = "alphabetic";
    g.fillStyle = "rgb(61 226 122 / 0.85)";
    if (this.leadName) g.fillText(live.spec.leadLabel ?? live.lead, 5, waveBottom - 6);
    if (big) {
      g.fillStyle = "rgb(61 226 122 / 0.7)";
      g.textAlign = "right";
      g.fillText("1目盛り 0.2 秒・0.5 mV", w - 6, waveBottom - 6);
    }

    // 拡大のときの印: 今のコマの所を、四すみのかぎで囲む（ゆっくり明滅）
    if (step && touring?.zoomed) {
      const x0 = xAt(Math.min(...step.spans.map((s) => s.from)), start) - 5;
      const x1 = xAt(Math.max(...step.spans.map((s) => s.to)), start) + 5;
      const y0 = top - 8;
      const y1 = waveBottom - 2;
      const c = Math.min(12, (x1 - x0) / 3, (y1 - y0) / 3);
      g.strokeStyle = "#ffffff";
      g.lineWidth = 2.2;
      g.globalAlpha = this.reduced ? 0.95 : 0.7 + 0.3 * Math.sin(performance.now() / 260);
      g.beginPath();
      for (const [x, dx] of [[x0, 1], [x1, -1]] as const) {
        for (const [yy, dy] of [[y0, 1], [y1, -1]] as const) {
          g.moveTo(x + dx * c, yy);
          g.lineTo(x, yy);
          g.lineTo(x, yy + dy * c);
        }
      }
      g.stroke();
      g.globalAlpha = 1;
    }

    if (this.ladderOn) this.drawLadder(live, segments, pps, waveBottom, step ? step.play : null);

    // 止めた瞬間の印
    if (mark !== null) {
      const x = this.xOf(mark);
      if (x !== null) {
        g.strokeStyle = "#ffffff";
        g.lineWidth = 1.6;
        g.setLineDash([4, 3]);
        g.beginPath();
        g.moveTo(x, top - 4);
        g.lineTo(x, ht);
        g.stroke();
        g.setLineDash([]);
        g.fillStyle = "#ffffff";
        g.beginPath();
        g.arc(x, y(liveValue(live, mark, true)), 4.5, 0, Math.PI * 2);
        g.fill();
      }
    }
    // 吹き出しの矢印を、今のコマの波の上へ
    if (step && step.anchor !== null) {
      const x = Math.round(Math.min(w - 14, Math.max(14, xAt(step.anchor, start))));
      if (x !== this.arrowX) {
        this.arrowX = x;
        this.arrow.style.left = `${x}px`;
      }
    }
  }

  /** はしご図: モニターの下の3段（心房・房室結節・心室）。波と同じ時刻に、興奮の伝わる線を引く */
  private drawLadder(live: Live, segments: [number, number, number][], pps: number, top: number, play: [number, number] | null): void {
    const { g, width: w, height: ht } = this;
    const big = this.big;
    const y0 = top + 4;
    const tier = (ht - y0 - 2) / 3;
    const ly = (v: number) => y0 + v * tier;
    // 段（房室結節の段は少し明るく）
    g.fillStyle = "rgb(61 226 122 / 0.05)";
    g.fillRect(0, y0, w, tier * 3);
    g.fillStyle = "rgb(61 226 122 / 0.07)";
    g.fillRect(0, ly(1), w, tier);
    g.strokeStyle = "rgb(61 226 122 / 0.35)";
    g.lineWidth = 1;
    g.beginPath();
    for (let k = 0; k <= 3; k++) {
      const yy = Math.round(ly(k)) + 0.5;
      g.moveTo(0, yy);
      g.lineTo(w, yy);
    }
    g.stroke();
    const width = big ? 2.4 : 2;
    for (const [from, to, origin] of segments) {
      if (to <= from) continue;
      const x = (t: number) => (t - origin) * pps;
      g.save();
      g.beginPath();
      g.rect(x(from), y0, x(to) - x(from), tier * 3);
      g.clip();
      const { lines, marks } = ladder(live, from, to);
      g.lineCap = "round";
      for (const line of lines) {
        // 説明のときは、今のコマの時刻にかかる線をはっきり、ほかは少し暗く
        const lit = !play || (Math.max(line.t0, line.t1) >= play[0] - 0.02 && Math.min(line.t0, line.t1) <= play[1] + 0.02);
        g.globalAlpha = lit ? 1 : 0.45;
        g.strokeStyle = LADDER_COLOR[line.kind];
        g.lineWidth = width;
        g.setLineDash(line.kind === "slow" ? [4, 3] : []);
        g.beginPath();
        g.moveTo(x(line.t0), ly(line.y0));
        g.lineTo(x(line.t1), ly(line.y1));
        g.stroke();
      }
      g.setLineDash([]);
      for (const m of marks) {
        const lit = !play || (m.t >= play[0] - 0.05 && m.t <= play[1] + 0.05);
        g.globalAlpha = lit ? 1 : 0.5;
        if (m.kind === "block") {
          // 止まった所: 線に直角の赤い棒
          g.strokeStyle = "#ff4d4d";
          g.lineWidth = big ? 3 : 2.6;
          g.beginPath();
          g.moveTo(x(m.t) - 6, ly(m.y));
          g.lineTo(x(m.t) + 6, ly(m.y));
          g.stroke();
        } else {
          g.fillStyle = "#ff9f43";
          g.strokeStyle = "#fff";
          g.lineWidth = 1.2;
          g.beginPath();
          g.arc(x(m.t), ly(m.y), big ? 4 : 3.4, 0, Math.PI * 2);
          g.fill();
          g.stroke();
        }
      }
      g.globalAlpha = 1;
      g.restore();
    }
    // 段の名前（左のはし。線の上に重ねるので下地を敷く）
    g.font = "bold 12px system-ui, sans-serif";
    g.textAlign = "left";
    g.textBaseline = "middle";
    this.ladderNames.forEach((name, k) => {
      const tw = g.measureText(name).width;
      g.fillStyle = "rgb(4 19 12 / 0.82)";
      g.fillRect(2, ly(k) + 1.5, tw + 8, tier - 2);
      g.fillStyle = k === 0 ? "#ffd23f" : k === 1 ? "#e8fff0" : "#ff8f8f";
      g.fillText(name, 6, ly(k + 0.5) + 0.5);
    });
  }
}

/** 拍ごとのピッ（モニターの音） */
class Beeper {
  private audio: AudioContext | null = null;

  enable(on: boolean): void {
    if (on && !this.audio) this.audio = new AudioContext();
    else if (!on && this.audio) {
      void this.audio.close();
      this.audio = null;
    }
  }

  beep(odd: boolean): void {
    const audio = this.audio;
    if (!audio) return;
    const oscillator = audio.createOscillator();
    const gain = audio.createGain();
    oscillator.frequency.value = odd ? 740 : 980;
    gain.gain.setValueAtTime(0.12, audio.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.09);
    oscillator.connect(gain).connect(audio.destination);
    oscillator.start();
    oscillator.stop(audio.currentTime + 0.1);
  }
}

// ---------------------------------------------------------------- 模型の心臓の光り方

const SAN = CONDUCTION_PATHS.san;
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const frac = (x: number) => x - Math.floor(x);

/** 心室の点が QRS の始まりから何秒で興奮するか（模式。src/ui/motion-models.ts の刺激伝導系の場面と同じ向き） */
function ventricularTime(spec: LiveSpec, kind: LiveBeat["kind"], x: number, y: number, region: Chamber): number {
  const height = clamp01((y + 9.8) / 9.2);
  const septum = Math.abs(x - 0.4) < 0.9;
  const normal = 0.012 + height * 0.055 + (septum ? -0.008 : 0);
  // 期外収縮・補充調律: 刺激伝導系を通らず、1か所から筋を伝ってゆっくり広がる（場所は模式）
  if (kind === "ectopic") return (Math.hypot(x - 3.6, y + 7.2) / 15) * 0.13;
  if (kind === "escape") return (Math.hypot(x - 0.4, y + 4.5) / 13) * 0.15;
  switch (spec.ventricles) {
    case "rbbb": return region === "rv" ? 0.05 + height * 0.05 + Math.abs(x - 0.4) * 0.005 : normal;
    case "lbbb": return region === "lv" ? 0.055 + height * 0.06 + Math.abs(x - 0.4) * 0.006 : normal;
    // 副伝導路（B 型。右の側壁の根もと）から早く始まり、遅れて刺激伝導系からも
    case "wpw": return Math.min((Math.hypot(x + 5.6, y + 1.2) / 14) * 0.11, normal + 0.06);
    default: return normal;
  }
}

/** 心筋梗塞の傷んだ所（模型の上の模式。下壁＝下の端、前壁中隔＝中隔と心尖） */
function injured(injury: Injury | undefined, x: number, y: number, region: Chamber): boolean {
  if (!injury || region === "ra" || region === "la") return false;
  if (injury === "inferior" || injury === "old-inferior") return y < -7.4;
  return (Math.abs(x - 0.4) < 1.5 && y < -1.2) || (y < -8.6 && x > -1.5 && x < 3.5);
}

/** 心房粗動で電気が何周回ったか（F 波の初めで整数。記録の F 波に合わせる） */
const flutterTurns = (live: Live, time: number) => ((((time % live.length) + live.length) % live.length - live.flutterPhase) * live.atrialRate) / 60;

/** 心房粗動で電気が回る輪（右心房の中。cm） */
const FLUTTER_CENTER = [-3.6, 2.8] as const;

// ---------------------------------------------------------------- 画面

// ---------------------------------------------------------------- 3Dの心臓（本物の形・模式図）

/** 3Dに置いた心臓。frame でその瞬間の光り方と縮みにする */
interface HeartStage {
  /** 札（やさしく は部屋と洞房結節・房室結節だけ。見本によって副伝導路・期外収縮の出た所） */
  tags(level: EcgLevel, spec: LiveSpec): void;
  frame(at: number, state: LiveState, live: Live): void;
  /** モニターの上に心臓が入るように映し直す */
  reframe(inset: number): void;
  /** 1拍ずつ説明: 今のコマで光る所の札に「ここ」の印（ほかの札は薄く）。null で戻す */
  focus(keys: HeartFocus[] | null): void;
  /** 再生中: 今合図がある所の札を光らせる（src/ecg-live.ts の signalAt）。null で戻す */
  now(keys: HeartFocus[] | null): void;
  /** 位置の目印（大血管の根もと・冠状動脈・線維輪）を出すか（本物の形だけ。札は tags で付け直す） */
  context?(on: boolean): void;
}

/** kind は札の色分け（chamber・conduction・vessel。vessel には artery・vein・ring・culprit を足す） */
type StageTag = { text: string; note?: string; at: Vec3; kind: HeartTag["kind"] | `vessel ${string}`; term?: string; easy?: boolean; key?: HeartFocus };

/** 札の印を付け直す道具（札を置き直しても、今の印を付け直す） */
function tagFocus() {
  let entries: [HeartFocus | undefined, HTMLElement][] = [];
  let keys: HeartFocus[] | null = null;
  let nowKeys: HeartFocus[] | null = null;
  let nowText = "";
  const applyNow = () => {
    for (const [key, element] of entries) element.classList.toggle("ecg-now", !!nowKeys && !!key && nowKeys.includes(key));
  };
  const apply = () => {
    // 「ここ」の字は、keys の順でいちばん初めに見えている札だけ
    const first = keys?.find((k) => entries.some(([key]) => key === k));
    for (const [key, element] of entries) {
      const on = !!keys && !!key && keys.includes(key);
      element.classList.toggle("focus", on);
      element.classList.toggle("ecg-faded", !!keys && !on);
      element.classList.toggle("ecg-here", on && key === first);
    }
  };
  return {
    place(next: [HeartFocus | undefined, HTMLElement][]) {
      entries = next;
      apply();
      applyNow();
    },
    now(next: HeartFocus[] | null) {
      const text = next?.join() ?? "";
      if (text === nowText) return;
      nowText = text;
      nowKeys = next;
      applyNow();
    },
    focus(next: HeartFocus[] | null) {
      keys = next;
      apply();
    },
  };
}

/** 名前を当てる練習で答える前の心臓: 光らせず、縮めず、梗塞の色も付けない */
const QUIET_STATE: LiveState = { wave: "rest", beat: null, next: null, p: null, avn: null, ventricle: 0, atrium: 0, hr: null };
const quietSpec = (spec: LiveSpec): LiveSpec => ({ ...spec, atria: "none", ventricles: "normal", injury: undefined, pvc: false });

const VENT_MAP: Record<LiveSpec["ventricles"], HeartMap> = { normal: "normal", rbbb: "rbbb", lbbb: "lbbb", wpw: "wpw", vt: "ectopic", vf: "normal", asystole: "normal" };
const beatMap = (spec: LiveSpec, beat: LiveBeat | null): HeartMap =>
  beat?.kind === "ectopic" ? "ectopic" : beat?.kind === "escape" ? "escape" : VENT_MAP[spec.ventricles];
const conducting = (beat: LiveBeat | null): beat is LiveBeat => !!beat && beat.kind !== "ectopic" && beat.kind !== "escape";

/** 梗塞で詰まった冠状動脈の札（前壁中隔＝前下行枝・下壁＝右冠状動脈。どちらも例） */
const CULPRIT: Record<NonNullable<LiveSpec["injury"]>, { text: string; note: string; spot: HeartSpot; term: string }> = {
  anterior: { text: "前下行枝", note: "ここで詰まった（例）", spot: "occl-anterior", term: "anterior-interventricular-branch" },
  inferior: { text: "右冠状動脈", note: "ここで詰まった（例）", spot: "occl-inferior", term: "right-coronary-artery" },
  "old-anterior": { text: "前下行枝", note: "前に詰まった所（例）", spot: "occl-anterior", term: "anterior-interventricular-branch" },
  "old-inferior": { text: "右冠状動脈", note: "前に詰まった所（例）", spot: "occl-inferior", term: "right-coronary-artery" },
};

/** 本物の形（BodyParts3D の心臓を四腔断面で切った下の半分。src/ecg-heart.ts） */
async function realStage(ctx: AppContext): Promise<HeartStage> {
  const heart: RealHeart = await loadRealHeart();
  let showContext = remembered.context;
  heart.setContext(showContext);
  if (ctx.signal.aborted) throw new Error("aborted");
  ctx.viewer.setDots(null);
  const root = stageModel(ctx, heart.root);
  const spot = (key: HeartSpot) => heart.spots[key];
  // 映す範囲: 四腔断面を見る向きで、心筋（と洞房結節）の広がりを測り、それを包む球（見えない）を映す
  const fit = new THREE.Mesh(new THREE.SphereGeometry(1, 8, 6), new THREE.MeshBasicMaterial({ visible: false }));
  fit.userData.pick = false;
  {
    const view = new THREE.Vector3(...heart.view).normalize();
    const up = new THREE.Vector3(0, 1, 0).addScaledVector(view, -view.y).normalize();
    const right = up.clone().cross(view).normalize();
    const upright = view.clone().cross(right);
    const myo = heart.root.getObjectByName("myo") as THREE.Mesh | undefined;
    const position = myo?.geometry.getAttribute("position");
    const box = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity, z: 0 };
    const p = new THREE.Vector3();
    const take = () => {
      const x = p.dot(right);
      const y = p.dot(upright);
      box.x0 = Math.min(box.x0, x);
      box.x1 = Math.max(box.x1, x);
      box.y0 = Math.min(box.y0, y);
      box.y1 = Math.max(box.y1, y);
    };
    if (position) for (let i = 0; i < position.count; i += 7) {
      p.fromBufferAttribute(position, i);
      take();
    }
    p.set(...spot("san"));
    take();
    // 上大静脈の札（洞房結節のすぐ上）も入るように
    p.set(...spot("svc"));
    take();
    const center = right.clone().multiplyScalar((box.x0 + box.x1) / 2).addScaledVector(upright, (box.y0 + box.y1) / 2);
    fit.position.copy(center);
    fit.scale.setScalar(Math.max(box.x1 - box.x0, box.y1 - box.y0) / 2 * 1.02);
    heart.root.add(fit);
  }
  const marks = tagFocus();
  return {
    tags(level, spec) {
      const list: StageTag[] = [
        { text: "右心房", at: spot("ra"), kind: "chamber", term: "right-atrium", easy: true, key: "ra" },
        { text: "右心室", at: spot("rv"), kind: "chamber", term: "right-ventricle", easy: true, key: "rv" },
        { text: "左心房", at: spot("la"), kind: "chamber", term: "left-atrium", easy: true, key: "la" },
        { text: "左心室", at: spot("lv"), kind: "chamber", term: "left-ventricle", easy: true, key: "lv" },
        { text: "洞房結節", note: "合図を出す", at: spot("san"), kind: "conduction", term: "sinuatrial-node", easy: true, key: "san" },
        { text: "房室結節", note: "少し待つ", at: spot("avn"), kind: "conduction", term: "atrioventricular-node", easy: true, key: "avn" },
        { text: "ヒス束", at: spot("his"), kind: "conduction", term: "atrioventricular-bundle", key: "his" },
        { text: "右脚", at: spot("rbb"), kind: "conduction", term: "right-bundle-branch", key: "rbb" },
        { text: "左脚", at: spot("lbb"), kind: "conduction", term: "left-bundle-branch", key: "lbb" },
        { text: "プルキンエ線維", at: spot("purkinje"), kind: "conduction", term: "purkinje-fibers", key: "purkinje" },
      ];
      if (spec.ventricles === "wpw") list.push({ text: "副伝導路", note: "近道", at: spot("kent"), kind: "conduction", easy: true, key: "kent" });
      // 期外収縮・補充調律・心室頻拍の出る所は記録からは分からないので、例として1か所に置いている
      if (spec.pvc) list.push({ text: "出た所（例）", note: "期外収縮", at: spot("ectopic"), kind: "conduction", easy: true, key: "ectopic" });
      if (spec.ventricles === "vt") list.push({ text: "出た所（例）", note: "心室頻拍", at: spot("ectopic"), kind: "conduction", easy: true, key: "ectopic" });
      if (spec.atria === "dissociated") list.push({ text: "出た所（例）", note: "補充調律", at: spot("escape"), kind: "conduction", easy: true, key: "escape" });
      if (showContext) {
        // 位置の目印（くわしく）: 洞房結節は上大静脈の入口、房室結節は冠状静脈洞の口のそば。心房と心室の間は線維輪で電気が通らない
        list.push(
          { text: "上大静脈", at: spot("svc"), kind: "vessel vein", term: "superior-vena-cava" },
          { text: "下大静脈", at: spot("ivc"), kind: "vessel vein", term: "inferior-vena-cava" },
          { text: "冠状静脈洞", at: spot("cs"), kind: "vessel vein", term: "coronary-sinus" },
          { text: "肺静脈", at: spot("pv"), kind: "vessel artery", term: "pulmonary-veins" },
          // 大動脈・肺動脈の根もとは切り口より手前（上）のガラスなので、上から見ると心房・左心室の上に重なる。札は付けない
          { text: "線維輪", note: "電気を通さない", at: spot("ring"), kind: "vessel ring", term: "fibrous-rings-of-heart" },
        );
        // 心筋梗塞: 詰まった冠状動脈（やさしく でも出す）
        const culprit = spec.injury ? CULPRIT[spec.injury] : null;
        if (culprit) list.push({ text: culprit.text, note: culprit.note, at: spot(culprit.spot), kind: "vessel culprit", term: culprit.term, easy: true });
      }
      const shown = list.filter((t) => level === "detail" || t.easy);
      const elements = placeTags(ctx, root, shown);
      marks.place(shown.map((t) => [t.key, elements.get(t)!]));
    },
    focus: marks.focus,
    now: marks.now,
    context(on) {
      showContext = on;
      heart.setContext(on);
    },
    frame(at, state, live) {
      const s = live.spec;
      const beat = state.beat;
      const p = state.p;
      // 刺激伝導系の火花: 次の拍の QRS が近ければ次の拍（房室束は QRS の前を通る）、そうでなければ今の拍
      const cond = state.next && conducting(state.next) && at >= state.next.qrs[0] - 0.06 ? state.next : conducting(beat) ? beat : null;
      const frame: HeartFrame = {
        time: at,
        atria: s.atria === "af" ? "af" : s.atria === "flutter" ? "flutter" : "sinus",
        pRel: p ? at - p.on : null,
        pDur: p ? p.off - p.on : 0.1,
        pReverse: s.atria === "svt",
        fib: s.ventricles === "vf",
        flutter: flutterTurns(live, at),
        map: beatMap(s, beat),
        vRel: beat ? at - beat.qrs[0] : null,
        qrsDur: beat ? beat.qrs[1] - beat.qrs[0] : 0.1,
        tOn: beat ? beat.t[0] - beat.qrs[0] : 0.2,
        tOff: beat ? beat.t[1] - beat.qrs[0] : 0.4,
        condRel: cond ? at - cond.qrs[0] : null,
        condMap: cond ? beatMap(s, cond) : "normal",
        condQrs: cond ? cond.qrs[1] - cond.qrs[0] : 0.1,
        injury: s.injury ?? null,
        atrium: state.atrium,
        ventricle: state.ventricle,
        avn: state.avn,
      };
      heart.paint(frame);
    },
    reframe(inset) {
      ctx.viewer.setFrameInset(inset);
      // 球の箱の対角の半分は半径の √3 倍（少しゆとりを持たせる）
      ctx.viewer.frameSchematic(heart.view, Math.sqrt(3) / 1.12, fit);
    },
  };
}

/** 模式図（動きの図鑑の「わかりやすい模型」。前から切った心臓の板と刺激伝導系） */
function schematicStage(ctx: AppContext): HeartStage {
  const { viewer } = ctx;
  // 3D: 前から切った心臓の模型と刺激伝導系
  const heart = buildHeart({ conduction: true });
  const root = stageModel(ctx, heart.root);
  for (const material of heart.vesselMaterials.values()) material.opacity = 0.1;
  for (const valve of heart.semilunar) valve.visible = false;
  const conductionTags: StageTag[] = [
    { text: "洞房結節", note: "合図を出す", at: [-5.0, 6.2, 1.8], kind: "conduction", term: "sinuatrial-node", easy: true, key: "san" },
    { text: "房室結節", note: "少し待つ", at: [-3.0, 1.0, 1.8], kind: "conduction", term: "atrioventricular-node", easy: true, key: "avn" },
    { text: "ヒス束", at: [1.7, -0.7, 1.8], kind: "conduction", term: "atrioventricular-bundle", key: "his" },
    { text: "右脚", at: [-1.2, -4.0, 1.8], kind: "conduction", term: "right-bundle-branch", key: "rbb" },
    { text: "左脚", at: [2.1, -3.0, 1.8], kind: "conduction", term: "left-bundle-branch", key: "lbb" },
    { text: "プルキンエ線維", at: [6.4, -7.6, 1.8], kind: "conduction", term: "purkinje-fibers", key: "purkinje" },
  ];
  const CHAMBER_KEY: Record<string, HeartFocus> = { 右心房: "ra", 右心室: "rv", 左心房: "la", 左心室: "lv" };
  const chamberTags: StageTag[] = heart.tags.filter((t) => t.kind === "chamber").map((t) => ({ ...t, key: CHAMBER_KEY[t.text] }));
  const marks = tagFocus();

  // 興奮の粒: 結節間路・バッハマン束・ヒス束・右脚・左脚・洞房結節・房室結節・副伝導路
  const sparkLines: Vec3[][] = [CONDUCTION_PATHS.internodal, CONDUCTION_PATHS.bachmann, CONDUCTION_PATHS.his, CONDUCTION_PATHS.rbb, CONDUCTION_PATHS.lbb];
  const KENT: Vec3[] = [[-5.7, 0.9, CONDUCTION_PATHS.his[0][2]], [-5.8, -0.2, CONDUCTION_PATHS.his[0][2]], [-5.6, -1.3, CONDUCTION_PATHS.his[0][2]]];
  const dots = viewer.setDots(8, 0.0036)!;
  const setDot = (i: number, at: Vec3, color: string, size = 1) => {
    dots.position.set([at[0] * CM, at[1] * CM, (at[2] + 0.3) * CM], i * 3);
    dots.color.set(hex(color), i * 3);
    dots.size[i] = size;
  };
  const along = (points: Vec3[], f: number): Vec3 => {
    const n = points.length - 1;
    const x = Math.min(n - 1e-6, Math.max(0, f * n));
    const i = Math.floor(x);
    const t = x - i;
    return [0, 1, 2].map((k) => points[i][k] + (points[i + 1][k] - points[i][k]) * t) as Vec3;
  };

  const muscle = new THREE.Color(MUSCLE);
  const excited = new THREE.Color("#ffd23f");
  const front = new THREE.Color("#fff6c8");
  const acute = new THREE.Color("#8e44ad");
  const scar = new THREE.Color("#a29d96");
  const contract: Record<Chamber, number> = { ra: 0, rv: 0, la: 0, lv: 0 };
  const open: Record<ValveKey, number> = { ti: 0, po: 0, mi: 0, ao: 0 };

  const paint = (time: number, state: LiveState, live: Live) => {
    const s = live.spec;
    const beat = state.beat;
    const vRel = beat ? time - beat.qrs[0] : null;
    const tOn = beat ? beat.t[0] - beat.qrs[0] : 0;
    const tOff = beat ? beat.t[1] - beat.qrs[0] : 1;
    const p = state.p;
    const pRel = p ? time - p.on : null;
    const pDur = p ? p.off - p.on : 0.1;
    const phase = flutterTurns(live, time);
    const old = s.injury === "old-inferior" || s.injury === "old-anterior";
    heart.paint((x, y, region, out) => {
      out.copy(muscle);
      const hurt = injured(s.injury, x, y, region);
      if (region === "ra" || region === "la") {
        let strength = 0;
        let edge = 0;
        if (s.atria === "af") {
          // 心房細動: あちこちが細かくばらばらに明滅する
          const v = Math.sin(x * 1.7 + time * 41) + Math.sin(y * 2.3 - time * 37) + Math.sin((x - y) * 1.1 + time * 29);
          strength = v > 1.1 ? 0.85 : 0;
        } else if (s.atria === "flutter") {
          // 心房粗動: 右心房の中を帯が回る（左心房は受け身に少し）
          if (region === "ra") {
            const d = frac(Math.atan2(y - FLUTTER_CENTER[1], x - FLUTTER_CENTER[0]) / (Math.PI * 2) - phase);
            strength = d < 0.22 ? 1 : 0;
            edge = d < 0.04 ? 1 : 0;
          } else strength = frac(phase) > 0.3 && frac(phase) < 0.55 ? 0.55 : 0;
        } else if (pRel !== null) {
          // P 波: 洞房結節から広がる（発作性上室頻拍は房室結節の方から逆向きに。模式）
          const from = s.atria === "svt" ? CONDUCTION_PATHS.avn : SAN;
          const reach = (Math.hypot(x - from[0], y - from[1]) / 11) * pDur * 0.85;
          if (pRel >= reach) {
            strength = pRel < pDur ? 1 : clamp01(1 - (pRel - pDur) / 0.15);
            edge = 1 - clamp01((pRel - reach) / Math.max(0.018, pDur * 0.22));
          }
        }
        if (strength) out.lerp(excited, 0.62 * strength);
        if (edge) out.lerp(front, 0.92 * edge);
      } else if (s.ventricles === "vf") {
        // 心室細動: 心室のあちこちが、ばらばらに小さく明滅する
        const v = Math.sin(x * 0.9 + time * 23) + Math.sin(y * 1.3 - time * 19) + Math.sin((x + y) * 0.7 + time * 17);
        if (v > 0.9) out.lerp(excited, 0.62 * 0.9);
        if (v > 1.6) out.lerp(front, 0.6);
      } else if (beat && vRel !== null && !(hurt && old)) {
        const t0 = ventricularTime(s, beat.kind, x, y, region);
        if (vRel >= t0) {
          if (vRel < tOn) out.lerp(excited, 0.62);
          else if (vRel < tOff) out.lerp(excited, 0.62 * (1 - (vRel - tOn) / (tOff - tOn)));
          // 先端（今伝わっている所）は白く光る帯で、後ろへなじむ
          const edge = 1 - clamp01((vRel - t0) / 0.02);
          if (edge > 0) out.lerp(front, 0.92 * edge);
        }
      }
      if (hurt) out.lerp(old ? scar : acute, old ? 0.75 : 0.5);
    });
  };

  const sparks = (time: number, state: LiveState, live: Live) => {
    dots.size.fill(0);
    const s = live.spec;
    const p = state.p;
    if (p && (s.atria === "sinus" || s.atria === "dissociated" || s.atria === "blocked")) {
      const f = (time - p.on) / ((p.off - p.on) * 0.9);
      if (f < 1) {
        setDot(0, along(sparkLines[0], f), "#fffbe0");
        setDot(1, along(sparkLines[1], f), "#fffbe0");
      }
      if (time - p.on < 0.03) setDot(5, SAN, "#fff3b0", 1.7);
    }
    if (s.atria === "flutter") {
      const a = flutterTurns(live, time) * Math.PI * 2;
      setDot(0, [FLUTTER_CENTER[0] + Math.cos(a) * 2.2, FLUTTER_CENTER[1] + Math.sin(a) * 2.2, SAN[2]], "#fffbe0");
    }
    // 刺激伝導系を通る拍（期外収縮・補充調律は通らない）
    for (const b of [state.beat, state.next]) {
      if (!b || b.kind === "ectopic" || b.kind === "escape") continue;
      const q = b.qrs[0];
      const his = (time - (q - 0.045)) / 0.04;
      if (his >= 0 && his <= 1) setDot(2, along(sparkLines[2], his), "#fffbe0");
      const bundle = (time - (q - 0.012)) / 0.045;
      if (bundle >= 0 && bundle <= 1) {
        // 脚ブロック: その脚は途中までで止まる（赤）
        const right = s.ventricles === "rbbb" ? Math.min(bundle, 0.3) : bundle;
        const left = s.ventricles === "lbbb" ? Math.min(bundle, 0.3) : bundle;
        setDot(3, along(sparkLines[3], right), s.ventricles === "rbbb" && bundle >= 0.3 ? "#ff5a5a" : "#fffbe0");
        setDot(4, along(sparkLines[4], left), s.ventricles === "lbbb" && bundle >= 0.3 ? "#ff5a5a" : "#fffbe0");
      }
      if (s.ventricles === "wpw") {
        const kent = (time - (q - 0.03)) / 0.03;
        if (kent >= 0 && kent <= 1) setDot(7, along(KENT, kent), "#ffb347");
      }
    }
    if (state.avn === "pass") setDot(6, CONDUCTION_PATHS.avn, "#fff3b0", 1.4 + Math.sin(time * 40) * 0.25);
    if (state.avn === "block") setDot(6, CONDUCTION_PATHS.avn, "#ff4d4d", 1.8);
    viewer.dotsChanged(dots.capacity);
  };

  return {
    tags(level) {
      const shown = [...chamberTags, ...conductionTags.filter((t) => level === "detail" || t.easy)];
      const elements = placeTags(ctx, root, shown);
      marks.place(shown.map((t) => [t.key, elements.get(t)!]));
    },
    focus: marks.focus,
    now: marks.now,
    frame(at, state, current) {
      paint(at, state, current);
      sparks(at, state, current);
      contract.ra = contract.la = state.atrium;
      contract.rv = contract.lv = state.ventricle;
      open.ti = open.mi = clamp01(1 - state.ventricle * 5);
      open.ao = open.po = smooth01((state.ventricle - 0.2) / 0.2);
      heart.update(contract, open);
      // 縮む向きの矢印: 縮みに合わせて根もとからのばす（点滅させない）
      growArrows(heart.arrows.atria, smooth01((state.atrium - 0.1) / 0.3));
      growArrows(heart.arrows.ventricles, smooth01((state.ventricle - 0.1) / 0.3));
    },
    reframe(inset) {
      viewer.setFrameInset(inset);
      viewer.frameSchematic([0, 0.04, 1], 0.86, heart.root.children[0]);
    },
  };
}

// ---------------------------------------------------------------- 画面

/**
 * 心電図モニター（#/ecg）。mode が "drill" のときは「名前を当てる練習」（#/ecg/drill。src/ecg-drill.ts）:
 * 名前を隠して実際の記録を流し（心臓は光らせず、波の名前・はしご図・1拍ずつ説明の入口も隠す）、欄の4択で答える。
 * 答えるとふだんのモニターに戻り、見分ける決め手と、まちがえた答えの決め手を出す
 */
export async function monitorScene(ctx: AppContext, player: Player, specId: string, credit: HTMLElement, mode: "watch" | "drill" = "watch"): Promise<void> {
  const { panel } = ctx;
  const drill = mode === "drill";
  /** 名前を当てる練習で、まだ答えていない（名前を隠している） */
  let hidden = drill;
  let spec = liveSpecById.get(specId) ?? liveSpecById.get("normal")!;
  let leadChoice: Lead | null = null;
  ctx.hint("読み込み中…");
  const first: LiveRecord = await loadLiveRecord(spec.id);
  if (ctx.signal.aborted) return;
  ctx.hint("");
  let live = buildLive(first, spec);
  let record = first;

  // モニター
  const monitor = new MonitorView();
  monitor.live = live;
  // 練習のときは、スマホで4択が3Dの下に見えるよう3Dを低くする（styles.css の .ecg-monitor.drill）
  monitor.element.classList.toggle("drill", drill);
  ctx.tools.append(monitor.element);
  const sound = new Beeper();
  let inspect: number | null = null;
  let lastTime = 0;

  // 1拍ずつ説明（案 A）: モニターを止め、1拍を P → PQ → QRS → ST → T のコマに分ける。
  // コマごとに、その所の波だけを明るくし、心臓はその区間だけをゆっくりくり返して見せる
  let tour: BeatTour | null = null;
  let stepIndex = 0;
  /** 拡大（案 D）: 今のコマの所を大きく映す。説明の語を押して始めたときと、モニターの「拡大」 */
  let zoomed = false;
  let stepClock = 0;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const showStep = () => {
    if (!tour) return;
    stepClock = performance.now();
    monitor.showTour(tour, stepIndex, screen.level() === "detail", zoomed);
    stage?.focus(tour.steps[stepIndex].focus);
  };
  // 説明のあいだは、欄をたたんで3Dを大きくする（説明は吹き出しにあるので。モニターは大きくしない）。終わると元へ
  let bigBefore = false;
  const startTour = (near: number) => {
    const first = !tour;
    tour = beatTour(live, near);
    stepIndex = 0;
    if (player.playing) player.set(false);
    ctx.hint("");
    if (first) {
      bigBefore = monitor.big;
      if (bigBefore) setBig(false);
      ctx.expand(true, stageExpanded);
    }
    showStep();
    reframeSoon();
  };
  const endTour = () => {
    if (!tour) return;
    tour = null;
    zoomed = false;
    inspect = null;
    monitor.showTour(null);
    stage?.focus(null);
    ctx.expand(bigBefore, stageExpanded);
    setBig(bigBefore);
  };
  monitor.onTour = (action) => {
    if (action === "start") startTour(inspect ?? player.time);
    else if (action === "end") endTour();
    else if (action === "zoom") {
      zoomed = !zoomed;
      showStep();
    } else if (tour) {
      const n = tour.steps.length;
      stepIndex = action === "prev" ? Math.max(0, stepIndex - 1) : (stepIndex + 1) % n;
      showStep();
    }
  };
  player.onChange(() => {
    if (player.playing) endTour();
  });

  monitor.onPick = (time) => {
    if (tour) {
      // 説明のときは、押した所の波のコマへ
      const k = stepAt(tour, time);
      if (k >= 0 && k !== stepIndex) {
        stepIndex = k;
        showStep();
      }
      return;
    }
    inspect = time;
    if (player.playing) player.set(false);
    ctx.hint("止めた瞬間です。波をなぞると前後へ");
  };
  monitor.play.addEventListener("click", () => {
    inspect = null;
    player.set(!player.playing);
  });
  const showPlay = () => {
    monitor.play.textContent = player.playing ? "❚❚" : "▶";
    monitor.play.setAttribute("aria-label", player.playing ? "止める" : "再生");
    if (player.playing) {
      inspect = null;
      ctx.hint("");
    }
  };
  player.onChange(showPlay);
  showPlay();
  player.speed = remembered.speed;
  // 伝わる所でスロー: 興奮が広がる 0.1 秒ほどの間だけ時計を遅くする（src/ecg-live.ts の spreadRate）
  const useSlow = (on: boolean) => {
    player.rateAt = on ? (time) => spreadRate(live, time) : null;
  };
  useSlow(remembered.slow);

  // 3Dの心臓（本物の形・模式図。選び直すと置きかえる）
  let stage: HeartStage | null = null;
  let building = 0;
  const inset = () => monitor.element.offsetHeight + 12;
  const useHeart = async (kind: HeartKind) => {
    const ticket = ++building;
    let next: HeartStage;
    if (kind === "real") {
      ctx.hint("心臓の形を読み込み中…");
      try {
        next = await realStage(ctx);
      } catch {
        if (ctx.signal.aborted || ticket !== building) return;
        // 読み込めない（電波が無いなど）ときは模式図
        next = schematicStage(ctx);
      }
      ctx.hint("");
    } else next = schematicStage(ctx);
    if (ctx.signal.aborted || ticket !== building) return;
    stage = next;
    stage.tags(screen.level(), shownSpec());
    stage.focus(tour ? tour.steps[stepIndex].focus : null);
    stage.reframe(inset());
  };

  player.onFrame((time) => {
    if (tour) {
      // 今のコマの区間を、心臓がゆっくり進む（終わりで少し止まって、くり返す）
      const [a, b] = tour.steps[stepIndex].play;
      const span = Math.min(3.2, Math.max(1.4, (b - a) * 7));
      const e = ((performance.now() - stepClock) / 1000) % (span + 0.9);
      inspect = reduced ? a + (b - a) * 0.7 : a + (b - a) * Math.min(1, e / span);
    }
    const at = inspect ?? time;
    const state = liveState(live, at);
    // 名前を当てる練習で答える前は、心臓を光らせない（光り方で答えが分かってしまうので）
    if (hidden) stage?.frame(at, QUIET_STATE, { ...live, spec: quietSpec(live.spec) });
    else stage?.frame(at, state, live);
    stage?.now(tour || hidden ? null : signalAt(live, at));
    monitor.slow(!tour && inspect === null && player.playing && !!player.rateAt && spreadRate(live, at) < 0.9);
    monitor.draw(time, inspect);
    if (tour) monitor.say(`${live.spec.label}の1拍`, "明るい所の波と、上の心臓の光る所を見比べる。波を押すとそのコマへ");
    else if (hidden) monitor.say("この波形は？", "心拍数と波の形を見て、4つから選ぶ");
    else {
      const caption = liveCaption(live.spec, state);
      monitor.say(caption.title, caption.note);
    }
    monitor.showRate(state.hr);
    if (inspect === null && time > lastTime) {
      const passed = beatsAround(live, lastTime, time).filter((b) => b.r > lastTime && b.r <= time);
      for (const b of passed) {
        monitor.pulse();
        sound.beep(b.kind === "ectopic");
      }
    }
    lastTime = time;
  });

  // 大きく: 説明をたたみ（3Dの右上の ⤢ と同じ）、モニターを高くする。⤢ で戻したときもモニターを戻す
  let framed = 0;
  const reframeSoon = () => {
    cancelAnimationFrame(framed);
    framed = requestAnimationFrame(() => stage?.reframe(inset()));
  };
  const setBig = (on: boolean) => {
    remembered.big = on;
    monitor.setBig(on);
    reframeSoon();
  };
  /** 3Dの右上の ⤢ でも変わる。説明のあいだはモニターの大きさは変えず、映し直すだけ */
  function stageExpanded(on: boolean): void {
    if (tour) reframeSoon();
    else setBig(on);
  }
  monitor.onBig = (on) => {
    ctx.expand(on, stageExpanded);
    setBig(on);
  };
  monitor.onResize = reframeSoon;
  if (remembered.big) ctx.expand(true, stageExpanded);

  // ---------------------------------------------------------------- 欄
  const screen = levelScreen((level) => {
    stage?.tags(level, shownSpec());
    monitor.ladderNames = LADDER_NAMES[level];
    if (tour) showStep();
    // 練習は、出す見本が変わるので初めから
    if (drill) void drillStart();
  });
  /** 3Dの札に使う見本（練習で答える前は、出た所・副伝導路などの札を出さない） */
  function shownSpec(): LiveSpec {
    return hidden ? quietSpec(spec) : spec;
  }
  monitor.ladderNames = LADDER_NAMES[screen.level()];
  const infoName = h("h3", { class: "ecg-live-name" });
  const infoPlain = h("p", { class: "ecg-live-plain" });
  const infoWatch = h("p", { class: "ecg-live-watch-text" });
  const infoMeasures = h("p", { class: "home-note" });
  const infoLink = h("a", { class: "ghost-button" }, "この 12誘導を見る ›");
  const buttons = new Map<string, HTMLElement>();
  const leadButtons = new Map<Lead, HTMLElement>();
  const specButton = (item: LiveSpec) => {
    const button = h("button", { class: "ecg-live-choice", type: "button", onClick: () => void choose(item.id) },
      h("b", {}, item.label), h("span", {}, item.sub));
    buttons.set(item.id, button);
    return button;
  };
  const describe = () => {
    const m = record.measures;
    infoName.replaceChildren(spec.sub, h("span", { class: "muted" }, `（${spec.label}）`));
    infoPlain.textContent = spec.plain;
    // 下線の語は押せる: モニターを止め、そのコマの所を拡大して印を付ける（案 D）
    // （button は行の途中で折り返せないので、押せる span にする）
    infoWatch.replaceChildren(...watchParts(spec.watch).map((part) => {
      if (!part.key) return part.text;
      const go = () => focusWord(part.key!);
      return h("span", {
        class: "ecg-watch-word", role: "button", tabindex: "0", style: `--word:${WORD_COLOR[part.key]}`, onClick: go,
        onKeydown: (event: KeyboardEvent) => {
          if (event.key !== "Enter" && event.key !== " ") return;
          event.preventDefault();
          go();
        },
      }, part.text);
    }));
    const ms = (v: number | null) => (v === null ? "—" : `${(v / 1000).toFixed(2)} 秒`);
    const pq = m.prs?.length ? m.prs.map((x) => (x / 1000).toFixed(2)).join(" → ") + " 秒" : ms(m.pr);
    infoMeasures.textContent = record.monitor
      ? `この記録の計測値: 心拍数 ${m.hr === null ? "数えられない" : `${Math.round(m.hr)}/分`}${m.qrs === null ? "" : `・QRS 幅 ${ms(m.qrs)}`}（このアプリで計測。12誘導の記録は無く、モニターの誘導1つ）`
      : `この記録の計測値: 心拍数 ${m.hr === null ? "—" : Math.round(m.hr)}/分・PQ ${pq}・QRS 幅 ${ms(m.qrs)}・QTc ${ms(m.qtc)}（${m.by === "app" ? "このアプリで計測" : "PTB-XL+ の自動解析"}）`;
    infoLink.setAttribute("href", `#/ecg/${spec.id}`);
    infoLink.hidden = !exampleById.has(spec.id);
    leadBox.hidden = !!record.monitor;
    for (const [id, button] of buttons) button.classList.toggle("on", id === spec.id);
    for (const [lead, button] of leadButtons) button.classList.toggle("on", lead === live.lead);
  };
  let loading = 0;
  /** 見本を読みかえる（読めたら true） */
  const load = async (id: string): Promise<boolean> => {
    const next = liveSpecById.get(id);
    if (!next) return false;
    const ticket = ++loading;
    const loaded = await loadLiveRecord(id);
    if (ctx.signal.aborted || ticket !== loading) return false;
    spec = next;
    record = loaded;
    leadChoice = null;
    live = buildLive(record, spec);
    monitor.live = live;
    inspect = null;
    describe();
    stage?.tags(screen.level(), shownSpec());
    return true;
  };
  const choose = async (id: string) => {
    if (liveSpecById.get(id) === spec) return;
    if (!(await load(id))) return;
    if (tour) startTour(player.time);
    history.replaceState(null, "", `#/ecg/monitor/${id}`);
  };
  const chooseLead = (lead: Lead) => {
    leadChoice = lead;
    live = buildLive(record, spec, leadChoice);
    monitor.live = live;
    describe();
    if (tour) {
      // 同じ拍・同じコマのまま、誘導だけを変える
      const index = stepIndex;
      startTour(tour.beat.r);
      stepIndex = Math.min(index, tour!.steps.length - 1);
      showStep();
    }
  };

  /** 説明の語を押したとき: 今の時刻に近い拍の、そのコマへ行って拡大する */
  const focusWord = (key: BeatStep["key"]) => {
    startTour(inspect ?? player.time);
    const index = tour!.steps.findIndex((step) => step.key === key);
    stepIndex = Math.max(0, index);
    zoomed = true;
    showStep();
  };

  // 誘導を選ぶ（くわしく。モニターだけの見本では出さない）
  const leadBox = detailOnly(
    h("h3", { class: "list-title" }, "誘導を選ぶ"),
    h("p", { class: "home-note" }, "モニターに流す誘導。見本ごとに、特徴の見える誘導から始まります。"),
    h("div", { class: "chip-list ecg-leads" }, ...LEADS.map((lead) => {
      const button = h("button", { class: "chip", type: "button", onClick: () => chooseLead(lead) }, lead);
      leadButtons.set(lead, button);
      return button;
    })),
  );
  // 状態のボタンは、まとまりごとに（やさしく はまとまりの中の大事なものだけ）
  const groupBoxes = LIVE_GROUPS.map((group) => {
    const easy = LIVE_SPECS.filter((s) => s.group === group.id && s.easy);
    const more = LIVE_SPECS.filter((s) => s.group === group.id && !s.easy);
    const box = h("div", { class: `ecg-live-group${group.id === "lethal" ? " lethal" : ""}` },
      h("p", { class: "ecg-live-group-name" }, h("b", {}, group.ja), h("span", {}, group.note)),
      easy.length ? h("div", { class: "ecg-live-choices" }, ...easy.map(specButton)) : "",
      more.length ? detailOnly(h("div", { class: "ecg-live-choices" }, ...more.map(specButton))) : "");
    return easy.length ? box : detailOnly(box);
  });
  // ---------------------------------------------------------------- 名前を当てる練習（#/ecg/drill）
  let drillRecord = emptyRecord();
  let session: DrillSession | null = null;
  let current: { spec: LiveSpec; retry: boolean; choices: LiveSpec[]; answer: number } | null = null;
  const drillBox = h("section", { class: "ecg-drill", "aria-live": "polite" });
  const drillProgress = h("p", { class: "ecg-drill-progress" });
  /** 押せる語（「モニターのここを見る」と同じ。押すとそのコマを拡大） */
  const watchLine = (text: string) => h("p", { class: "ecg-live-watch-text" }, ...watchParts(text).map((part) => {
    if (!part.key) return part.text;
    const go = () => focusWord(part.key!);
    return h("span", {
      class: "ecg-watch-word", role: "button", tabindex: "0", style: `--word:${WORD_COLOR[part.key]}`, onClick: go,
      onKeydown: (event: KeyboardEvent) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        go();
      },
    }, part.text);
  }));
  /** 名前を隠す・見せる（波の名前・はしご図・1拍ずつ説明の入口・速さ） */
  const conceal = (on: boolean) => {
    hidden = on;
    monitor.labels = on ? false : remembered.labels;
    monitor.leadName = !on;
    monitor.setLadder(on ? false : remembered.ladder);
    monitor.setTourButton(!on);
    // 答える前は実際の速さで（スローにすると速さが分からない）。答えたら選んだ速さ・スローに戻す
    player.speed = on ? 1 : remembered.speed;
    useSlow(on ? false : remembered.slow);
    stage?.tags(screen.level(), shownSpec());
  };
  const drillStart = async () => {
    drillRecord = await loadDrill();
    session = new DrillSession(drillPool(screen.level() === "detail"));
    await drillAsk();
  };
  const drillAsk = async () => {
    if (!session) return;
    if (session.done) return drillFinish();
    const { spec: next, retry } = session.next(Math.random, drillRecord);
    const { choices, answer } = drillChoices(Math.random, next, session.pool, drillRecord);
    endTour();
    conceal(true);
    current = { spec: next, retry, choices, answer };
    drillProgress.textContent = `${session.index} / ${session.count} 問`;
    drillBox.replaceChildren(
      h("p", { class: "ecg-drill-prompt" }, retry ? "この波形は？（さっきまちがえた見本です）" : "この波形は？"),
      h("div", { class: "ecg-drill-choices" }, ...choices.map((choice) => h("button", {
        class: "ecg-live-choice", type: "button", onClick: () => drillReply(choice),
      }, h("b", {}, choice.sub), h("span", {}, choice.label)))),
      h("p", { class: "home-note" }, "名前と、心臓の光り方は答えるまで隠しています。心拍数は出ています。モニターを押すと止まります。"),
    );
    drillBox.scrollIntoView({ block: "start", behavior: "smooth" });
    if (!(await load(next.id))) return;
    player.time = Math.random() * live.length;
    lastTime = player.time;
    if (!player.playing) player.set(true);
  };
  const drillReply = (chosen: LiveSpec) => {
    if (!session || !current || !hidden) return;
    const { spec: asked, retry } = current;
    const right = session.answer(asked, chosen, retry);
    drillRecord = answerDrill(drillRecord, asked, chosen);
    void saveDrill(drillRecord);
    conceal(false);
    const buttons = [...drillBox.querySelectorAll<HTMLButtonElement>(".ecg-drill-choices button")];
    buttons.forEach((button, i) => {
      button.disabled = true;
      const choice = current!.choices[i];
      button.classList.toggle("right", choice === asked);
      button.classList.toggle("wrong", choice === chosen && !right);
    });
    const firstWord = watchParts(asked.watch).find((part) => part.key)?.key;
    drillBox.append(h("div", { class: `ecg-drill-answer ${right ? "right" : "wrong"}` },
      h("p", { class: "ecg-drill-verdict" }, right ? "○ 正解" : "× ちがいます", h("span", {}, `正解は ${asked.sub}`)),
      h("p", { class: "ecg-drill-rule" }, h("b", {}, "決め手 "), asked.rule),
      right ? "" : h("p", { class: "ecg-drill-rule other" }, h("b", {}, `選んだ「${chosen.sub}」なら `), chosen.rule),
      h("div", { class: "ecg-live-watch" }, h("b", {}, "モニターのここを見る"), watchLine(asked.watch)),
      h("div", { class: "ecg-drill-actions" },
        firstWord ? h("button", { class: "ghost-button", type: "button", onClick: () => focusWord(firstWord) }, "見る所を拡大 ›") : "",
        h("button", { class: "ghost-button", type: "button", onClick: () => startTour(inspect ?? player.time) }, "1拍ずつ説明 ›"),
        h("button", { class: "primary", type: "button", onClick: () => void drillAsk() }, session.done ? "結果を見る ›" : "次の問題 ›")),
    ));
    drillProgress.textContent = `${session.index} / ${session.count} 問（正解 ${session.right}）`;
    drillBox.querySelector(".ecg-drill-answer")?.scrollIntoView({ block: "start", behavior: "smooth" });
  };
  const drillFinish = () => {
    if (!session) return;
    const done = session;
    drillRecord = { ...drillRecord, sessions: [{ at: new Date().toISOString(), right: done.right, total: done.count, detail: screen.level() === "detail" }, ...drillRecord.sessions].slice(0, 20) };
    void saveDrill(drillRecord);
    current = null;
    drillProgress.textContent = `${done.count} 問中 ${done.right} 問正解`;
    const missed = [...new Set(done.results.filter((r) => !r.right).map((r) => r.id))].map((id) => liveSpecById.get(id)!);
    const pairs = topConfusions(drillRecord, 3);
    const rows = done.pool
      .map((s) => ({ s, item: drillRecord.items[s.id] }))
      .filter((x) => x.item?.seen)
      .sort((a, b) => a.item!.right / a.item!.seen - b.item!.right / b.item!.seen);
    drillBox.scrollIntoView({ block: "start", behavior: "smooth" });
    drillBox.replaceChildren(
      h("p", { class: "ecg-drill-score" }, h("b", {}, `${done.right}`), ` / ${done.count} 問正解`),
      missed.length
        ? h("div", {}, h("h3", { class: "list-title" }, "まちがえた見本（モニターで見直す）"),
          h("ul", { class: "ecg-drill-missed" }, ...missed.map((s) => h("li", {}, h("a", { href: `#/ecg/monitor/${s.id}` }, `${s.sub} ›`), h("span", { class: "muted" }, s.rule)))))
        : h("p", {}, "全問正解です。"),
      pairs.length
        ? h("div", {}, h("h3", { class: "list-title" }, "よく取りちがえる組（これまでの記録）"),
          h("ul", { class: "ecg-drill-pairs" }, ...pairs.map((x) => h("li", {},
            h("b", {}, `${x.spec.sub} を ${x.chosen.sub} と（${x.count} 回）`),
            h("span", {}, x.spec.rule), h("span", {}, x.chosen.rule)))))
        : "",
      rows.length
        ? h("div", {}, h("h3", { class: "list-title" }, "見本ごとの正解率（これまでの記録。低いものから）"),
          h("dl", { class: "ecg-drill-rates" }, ...rows.flatMap(({ s, item }) => [
            h("dt", {}, s.sub),
            h("dd", {}, h("i", { style: `--rate:${Math.round((item!.right / item!.seen) * 100)}%` }), `${item!.right} / ${item!.seen}`),
          ])))
        : "",
      h("div", { class: "nav-row" }, h("button", { class: "primary", type: "button", onClick: () => void drillStart() }, `もう一度（${DRILL_COUNT} 問）`)),
    );
  };
  if (drill) {
    // スマホでは4択がすぐ見えるよう、問題を先に、説明と切り替えをあとに
    screen.root.append(
      h("div", { class: "motion-head" }, h("h2", {}, "名前を当てる練習"), h("span", { class: "muted", lang: "en" }, "Rhythm drill")),
      drillProgress,
      drillBox,
      screen.switcher,
      h("p", { class: "motion-lead" }, `モニターに流れる実際の記録を見て、心臓の状態を4つから選びます。いろいろな状態を混ぜて ${DRILL_COUNT} 問。まちがえた見本は ${RETRY_AFTER} 問あとにもう一度出て、これまでにまちがえやすいものほど多く出ます。やさしく は大事な ${drillPool(false).length}、くわしく は ${drillPool(true).length} の見本から。`),
      h("div", { class: "nav-row" }, h("a", { class: "ghost-button", href: "#/ecg" }, "‹ 心電図モニター"), h("a", { class: "ghost-button", href: "#/ecg/quiz" }, "12誘導を読む練習 ›")),
      credit,
    );
    panel.replaceChildren(screen.root);
    describe();
    await useHeart(remembered.model);
    await drillStart();
    return;
  }

  screen.root.append(
    h("div", { class: "motion-head" }, h("h2", {}, "心電図モニター"), h("span", { class: "muted", lang: "en" }, "ECG monitor")),
    screen.switcher,
    h("p", { class: "motion-lead" }, "病院のベッドの横のモニターと同じように、心臓の電気が左から右へ描かれていきます。上の心臓の白く光る帯が、今まさに電気が伝わっている所です（通り終わった所は黄色）。合図が伝わる間は一瞬なので、そこだけスローになります。今合図がある所は、札も光ります。波を押すとその瞬間で止まり、横になぞると前後へ動かせます。モニターの「1拍ずつ説明」で、1拍を P 波から T 波まで1コマずつ見られます。⤢ で大きくできます。"),
    h("h3", { class: "list-title" }, "心臓の状態を選ぶ"),
    ...groupBoxes,
    detailOnly(h("p", { class: "home-note" }, "くわしく で足した見本（右脚ブロックなど）は 12誘導で見ると分かりやすいもの。モニターは特徴の見える誘導で流します。")),
    h("div", { class: "nav-row" }, h("a", { class: "primary", href: "#/ecg/drill" }, "▶ 名前を当てる練習（モニター）")),
    h("section", { class: "ecg-live-info" },
      infoName,
      infoPlain,
      h("div", { class: "ecg-live-watch" }, h("b", {}, "モニターのここを見る"), infoWatch,
        h("p", { class: "ecg-live-watch-hint" }, "下線の語を押すと、モニターのその所を大きくして印を付けます。")),
      h("div", { class: "nav-row" }, h("button", { class: "ghost-button", type: "button", onClick: () => startTour(inspect ?? player.time) }, "この状態を1拍ずつ説明 ›")),
      detailOnly(infoMeasures, h("div", { class: "nav-row" }, infoLink)),
    ),
    h("h3", { class: "list-title" }, "はしご図（モニターの下の3段）"),
    easyOnly(h("p", { class: "home-note ecg-ladder-note" },
      "心電図には、合図が伝わる道すじそのものは写りません。そこで、上から「心房」「つなぎ目（房室結節）」「心室」の3段に、合図が通った線を波と同じ時刻で描きます。線が斜めに長いほど、そこで時間がかかっています。赤い棒は、そこで止まって先へ伝わらなかった所。だいだいの点は、心室の中から勝手に出た拍です。")),
    detailOnly(h("p", { class: "home-note ecg-ladder-note" },
      "ラダー図。心房（A）・房室結節（AV）・心室（V）の段に、興奮の伝導を心電図と同じ時刻で描く。AV の段の傾きが PQ 時間、V の段の傾きが QRS の幅にあたる。赤い棒はブロック（3度房室ブロック・心房粗動の伝導比）、だいだいの点は心室起源の興奮（期外収縮・補充調律）、だいだいの線は副伝導路（WPW）と、脚ブロックで遅れて興奮する側。心房細動の心房の段は、ばらばらの興奮を模式で描いている。")),
    h("dl", { class: "ecg-ladder-legend" },
      h("dt", {}, h("i", { style: "--dot:#ffd23f" })), h("dd", {}, "心房の興奮（P 波）"),
      h("dt", {}, h("i", { style: "--dot:#e8fff0" })), h("dd", {}, "房室結節を通る"),
      h("dt", {}, h("i", { style: "--dot:#ff6b6b" })), h("dd", {}, "心室の興奮（QRS 波）"),
      h("dt", {}, h("i", { style: "--dot:#ff9f43" })), h("dd", {}, "近道・心室から出た拍・遅れる側"),
      h("dt", {}, h("i", { class: "bar", style: "--dot:#ff4d4d" })), h("dd", {}, "止まって伝わらない"),
    ),
    h("h3", { class: "list-title" }, "見せ方"),
    h("div", { class: "motion-switch" }, segmented("速さ", SPEEDS, remembered.speed, (value) => {
      player.speed = value;
      remembered.speed = value;
    })),
    toggle("伝わる所はスローで見せる（心房と心室に電気が広がる間・房室結節で待つ間）", remembered.slow, (on) => {
      remembered.slow = on;
      useSlow(on);
    }),
    h("p", { class: "home-note" }, "ゆっくり・スローにしても、モニターの心拍数は実際の値です。"),
    h("div", { class: "motion-switch" }, segmented<HeartKind>("心臓の形", [{ value: "real", label: "本物の形" }, { value: "schematic", label: "模式図" }], remembered.model, (value) => {
      remembered.model = value;
      void useHeart(value);
    })),
    h("p", { class: "home-note" }, "本物の形: 人の心臓（BodyParts3D）を、4つの部屋が1度に見える面（四腔断面）で切り、上前から見たもの。上の半分はうすい輪郭だけ。模式図: 教科書の図のように前から切った板。"),
    toggle("位置の目印を出す（大血管の根もと・冠状動脈・線維輪。本物の形だけ）", remembered.context, (on) => {
      remembered.context = on;
      stage?.context?.(on);
      stage?.tags(screen.level(), shownSpec());
    }),
    detailOnly(h("p", { class: "home-note" },
      "洞房結節は上大静脈が右心房に入る所（分界溝の上端の心外膜の下）。房室結節は、冠状静脈洞の口・三尖弁の中隔尖の付け根・トダロ索で囲まれるコッホの三角の頂（中心線維体のそば）。心房と心室の間は線維輪（白い輪）で電気が通らず、房室束だけが中心線維体を貫いて、大動脈弁の右冠尖と無冠尖の間の下で左脚・右脚に分かれる。切り口より手前（上）にある血管はガラスのように透かしている。")),
    easyOnly(h("p", { class: "home-note" },
      "青い管は酸素の少ない血、赤い管は酸素の多い血が通る血管（図譜と同じ色分け）。心房と心室の間の白い輪（線維輪）は電気を通さないので、合図は房室結節だけを通って心室へ行きます。心筋梗塞を選ぶと、詰まった冠状動脈とその先が暗くなります。")),
    toggle("波の名前と色を出す（P 黄・QRS 赤・T 青）", remembered.labels, (on) => {
      monitor.labels = on;
      remembered.labels = on;
    }),
    toggle("はしご図（伝わり方の3段）を出す", remembered.ladder, (on) => {
      remembered.ladder = on;
      monitor.setLadder(on);
    }),
    toggle("拍ごとにピッと鳴らす", remembered.beep, (on) => {
      remembered.beep = on;
      sound.enable(on);
    }),
    leadBox,
    easyOnly(
      h("h3", { class: "list-title" }, "波の名前"),
      h("dl", { class: "motion-facts ecg-wave-words" }, ...WAVE_WORDS.flatMap((word) => [
        h("dt", {}, h("i", { class: "ecg-dot", style: `--dot:${word.color}` }), word.name),
        h("dd", {}, word.note),
      ])),
    ),
    h("h3", { class: "list-title" }, "学ぶ順"),
    h("ol", { class: "ecg-path" },
      h("li", { class: "on" }, h("b", {}, "見る"), h("span", {}, "心電図モニター（この画面）。波の名前と、心臓のどこが光るか。")),
      h("li", {}, h("a", { href: "#/ecg/vector" }, h("b", {}, "なぜこの形になるか ›"), h("span", {}, "心臓の電気の向きと、それをどこから見るかで波の向きが決まる。"))),
      h("li", {}, h("a", { href: "#/ecg/examples" }, h("b", {}, "読んでみる ›"), h("span", {}, `実際の 12誘導の見本 ${ECG_EXAMPLES.length} と、読む練習。`))),
    ),
    h("div", { class: "nav-row" }, h("a", { class: "ghost-button", href: "#/ecg/electrodes" }, "実技：電極の貼り方 ›")),
    credit,
  );
  panel.replaceChildren(screen.root);
  describe();
  if (leadChoice) chooseLead(leadChoice);
  await useHeart(remembered.model);
  player.startHint();
}
