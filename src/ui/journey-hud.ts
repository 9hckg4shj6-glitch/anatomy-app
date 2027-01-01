import { h } from "../dom";
import type { Journey, JourneyId, JourneyStop } from "../journeys";
import { gaugesOf } from "../ride/looks";
import type { AnatomyViewer } from "../viewer";
import type { Probe } from "./journey-real";

/**
 * からだの旅の3Dの上に置くもの（docs/からだの旅.md「画面」）: 体のどこにいるかの小さな地図・今の所の数値・旅の目盛りと再生の操作
 */

const LINE: Record<string, string> = { artery: "#ff7a6b", vein: "#7fa2ff", valve: "#ffb3a8", chamber: "#ffb3a8", capillary: "#d79cff", gut: "#f0b27a", air: "#9fd3ff", duct: "#b9d37a", nerve: "#ffe08a", tract: "#ffc26b", synapse: "#ffe08a", touch: "#ffe08a", light: "#fff3b0" };
/** 上から見た地図にする旅（眼から後頭葉まで） */
const FROM_ABOVE: JourneyId[] = ["light"];

/** 体の地図: 体の影・旅の道すべて・今いる所 */
export class BodyMap {
  readonly element: HTMLElement;
  private readonly canvas = h("canvas", {}) as HTMLCanvasElement;
  private readonly here = h("i", { class: "journey-map-here" });
  private project: (x: number, y: number, z: number) => [number, number] = () => [0, 0];
  private ready = false;

  constructor(private readonly journey: Journey, private readonly viewer: AnatomyViewer) {
    this.element = h("div", { class: "journey-map", role: "img", "aria-label": "体のどこにいるかの地図" }, this.canvas, this.here);
  }

  private draw(probe: Probe): void {
    const bodies = this.viewer.bodyGeometries();
    // 体の形を読み込むまで待つ
    if (!bodies.length) return;
    this.ready = true;
    const above = FROM_ABOVE.includes(this.journey.id);
    let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
    const flat = (x: number, y: number, z: number): [number, number] => (above ? [x, z] : [x, -y]);
    for (const { data } of probe.segments.values()) for (let i = 0; i < data.p.length; i += 3) {
      const [x, y] = flat(data.p[i] / 1e4, data.p[i + 1] / 1e4, data.p[i + 2] / 1e4);
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
    // 道のまわりに、体の形が分かるだけの余白
    const pad = above ? 0.03 : Math.max(0.05, (y1 - y0) * 0.06);
    const width = Math.max(x1 - x0 + pad * 2, (y1 - y0) * 0.42);
    const cx = (x0 + x1) / 2;
    [x0, x1, y0, y1] = [cx - width / 2, cx + width / 2, y0 - pad, y1 + pad];
    const H = Math.min(132, 74 * ((y1 - y0) / (x1 - x0)) * 1.25);
    const scale = Math.min(H / (y1 - y0), 84 / (x1 - x0));
    const w = Math.round((x1 - x0) * scale);
    const height = Math.round((y1 - y0) * scale);
    this.project = (x, y, z) => {
      const [a, b] = flat(x, y, z);
      return [(a - x0) * scale, (b - y0) * scale];
    };
    const ratio = 2;
    this.canvas.width = w * ratio;
    this.canvas.height = height * ratio;
    this.canvas.style.width = this.element.style.width = `${w}px`;
    this.canvas.style.height = this.element.style.height = `${height}px`;
    const g = this.canvas.getContext("2d")!;
    g.scale(ratio, ratio);
    // 体の影: 3Dの皮膚の三角形を、同じ色で塗り重ねる（表と裏の三角形が打ち消し合わないよう、回る向きをそろえる）
    g.fillStyle = "#59616d";
    g.beginPath();
    for (const geometry of bodies) {
      const p = geometry.getAttribute("position");
      const index = geometry.getIndex();
      const n = index ? index.count : p.count;
      for (let i = 0; i < n; i += 3) {
        const [a, b, c] = [0, 1, 2].map((k) => {
          const v = index ? index.getX(i + k) : i + k;
          return this.project(p.getX(v), p.getY(v), p.getZ(v));
        });
        // 上から見る地図は、頭だけ
        if (above && p.getY(index ? index.getX(i) : i) < 1.49) continue;
        const turn = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
        g.moveTo(...a);
        g.lineTo(...(turn > 0 ? b : c));
        g.lineTo(...(turn > 0 ? c : b));
      }
      geometry.dispose();
    }
    g.fill("nonzero");
    g.lineWidth = 1.1;
    g.lineJoin = "round";
    for (const { data } of probe.segments.values()) {
      g.strokeStyle = LINE[data.kind] ?? "#ffe08a";
      g.globalAlpha = 0.85;
      g.beginPath();
      for (let i = 0; i < data.p.length; i += 3) {
        const [a, b] = this.project(data.p[i] / 1e4, data.p[i + 1] / 1e4, data.p[i + 2] / 1e4);
        if (i) g.lineTo(a, b);
        else g.moveTo(a, b);
      }
      g.stroke();
    }
  }

  private readonly at = new Float32Array(3);

  update(probe: Probe): void {
    if (!this.ready) this.draw(probe);
    if (!this.ready) return;
    const segment = probe.segments.get(probe.route[probe.index]);
    if (!segment) return;
    segment.line.at(segment.line.length * probe.f, this.at);
    const [x, y] = this.project(this.at[0], this.at[1], this.at[2]);
    this.here.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
  }
}

/** 今の所の数値（安静時の目安） */
export class Gauges {
  readonly element = h("div", { class: "journey-gauges" });
  private key = "";

  constructor(private readonly journey: JourneyId, private readonly mission: string) {}

  update(probe: Probe): void {
    const gauges = gaugesOf(this.journey, probe.route[probe.index], probe.f, this.mission).filter((g) => g.text !== "—");
    const key = gauges.map((g) => `${g.label}${g.text}`).join("|");
    if (key === this.key) return;
    this.key = key;
    this.element.replaceChildren(...gauges.map((g) => h("div", { class: "journey-gauge" },
      h("small", {}, g.label), h("b", {}, g.text),
      g.level === undefined ? "" : h("span", { class: "journey-meter", "aria-hidden": "true" }, h("i", { style: `width:${Math.round(g.level * 100)}%;background:${g.color ?? "#ffd23f"}` })))));
  }
}

const PLAY = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5Z" fill="currentColor"/></svg>`;
const PAUSE = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h3.6v14H7zM13.4 5H17v14h-3.6z" fill="currentColor"/></svg>`;
const NEXT = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5.5v13l9-6.5ZM16 5.5h2.8v13H16z" fill="currentColor"/></svg>`;

/** 旅の目盛り（所の点）と、再生・次へ・中から／外からの操作 */
export class Deck {
  readonly element = h("div", { class: "journey-deck" });
  private readonly track = h("div", { class: "journey-track" });
  private readonly play = h("button", { class: "journey-key-button", type: "button" });
  private readonly next = h("button", { class: "journey-key-button", type: "button", title: "着くまで飛ばす", "aria-label": "次の所まで飛ばす" });
  private readonly swap = h("span", { class: "journey-swap", role: "radiogroup", "aria-label": "見る所" });

  constructor(options: {
    stops: JourneyStop[];
    /** 目盛りを押したとき（クイズでは無し） */
    jump: ((i: number) => void) | null;
    toggle: () => void;
    skip: () => void;
    inside: ((on: boolean) => void) | null;
  }) {
    this.play.addEventListener("click", options.toggle);
    this.next.innerHTML = NEXT;
    this.next.addEventListener("click", options.skip);
    options.stops.forEach((stop, i) => {
      const label = `${stop.title}（${i + 1} / ${options.stops.length}）`;
      this.track.append(options.jump && i
        ? h("button", { type: "button", class: "journey-dot", title: stop.title, "aria-label": `${label}へ`, onClick: () => options.jump!(i) })
        : h("span", { class: "journey-dot", title: options.jump ? stop.title : undefined }));
    });
    if (options.inside) for (const [on, text] of [[true, "中から"], [false, "外から"]] as const) {
      this.swap.append(h("button", { type: "button", role: "radio", "data-inside": String(on), onClick: () => options.inside!(on) }, text));
    }
    this.element.append(this.track, h("div", { class: "journey-keys" }, this.play, this.next, options.inside ? this.swap : ""));
    this.setPlaying(true);
  }

  setPlaying(playing: boolean): void {
    this.play.innerHTML = playing ? PAUSE : PLAY;
    this.play.setAttribute("aria-label", playing ? "止める" : "動かす");
  }

  setInside(on: boolean): void {
    for (const button of this.swap.children) button.setAttribute("aria-checked", String((button as HTMLElement).dataset.inside === String(on)));
  }

  /** i 番目の所へ向かっている（f は着くまでの割合） */
  setAt(i: number, f: number): void {
    const n = this.track.children.length;
    this.track.style.setProperty("--at", String(n > 1 ? Math.min(1, Math.max(0, (i - 1 + f) / (n - 1))) : 1));
    [...this.track.children].forEach((dot, k) => {
      dot.classList.toggle("done", k < i || (k === i && f >= 1));
      dot.classList.toggle("now", k === i);
    });
  }

  setMoving(moving: boolean): void {
    (this.next as HTMLButtonElement).disabled = !moving;
  }
}
