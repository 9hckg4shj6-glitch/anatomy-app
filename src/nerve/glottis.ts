import { h } from "../dom";

/** 声帯を上から見た模式図（反回神経）。右の声帯は真ん中の少し外で止まり、左だけが動く。前（甲状軟骨の側）が上、画面の左が本人の右 */
const NS = "http://www.w3.org/2000/svg";
function el(name: string, attributes: Record<string, string | number>, ...children: (Node | string)[]): SVGElement {
  const node = document.createElementNS(NS, name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  node.append(...children);
  return node;
}
export function glottis(signal: AbortSignal): HTMLElement {
  const W = 320;
  const cords = { R: el("path", { fill: "#f4ece0", stroke: "#b9a58c", "stroke-width": 1.5 }), L: el("path", { fill: "#f4ece0", stroke: "#b9a58c", "stroke-width": 1.5 }) };
  const arytenoid = { R: el("ellipse", { rx: 13, ry: 10, fill: "#c9898a" }), L: el("ellipse", { rx: 13, ry: 10, fill: "#d98f8c" }) };
  const gap = el("path", { fill: "#2d1514" });
  const state = el("text", { x: W / 2, y: 240, "text-anchor": "middle", class: "cut-glottis-text" });
  const svg = el("svg", { viewBox: `0 0 ${W} 250`, class: "cut-glottis", role: "img", "aria-label": "声帯を上から見た図。右の声帯が動かない" },
    el("ellipse", { cx: W / 2, cy: 118, rx: 118, ry: 104, fill: "#c97c78" }), el("ellipse", { cx: W / 2, cy: 118, rx: 88, ry: 84, fill: "#a95d5b" }),
    gap, cords.R, cords.L, arytenoid.R, arytenoid.L,
    el("text", { x: 2, y: 20, "text-anchor": "start", class: "cut-glottis-text is-cut" }, "右（切った側）"), el("text", { x: W - 34, y: 22, "text-anchor": "middle", class: "cut-glottis-text" }, "左"), state);
  /** open: 0＝真ん中で閉じる、1＝開く */
  const draw = (right: number, left: number, buzz = 0) => {
    const front = 46, back = 176, cx = W / 2;
    const end = (side: 1 | -1, open: number) => cx + side * (4 + 46 * open);
    const cord = (side: 1 | -1, open: number) => {
      const x = end(side, open), mid = (cx + x) / 2 + side * (2 + buzz);
      return `M${cx + side * 1.5} ${front} Q${mid} ${(front + back) / 2} ${x} ${back} L${x + side * 17} ${back - 6} Q${mid + side * 22} ${(front + back) / 2} ${cx + side * 12} ${front} Z`;
    };
    const xr = end(-1, right), xl = end(1, left);
    cords.R.setAttribute("d", cord(-1, right));
    cords.L.setAttribute("d", cord(1, left));
    gap.setAttribute("d", `M${cx} ${front} L${xl} ${back} L${xr} ${back} Z`);
    for (const [side, x] of [["R", xr - 10], ["L", xl + 10]] as const) { arytenoid[side].setAttribute("cx", String(x)); arytenoid[side].setAttribute("cy", String(back + 6)); }
  };
  let mode: "breathe" | "voice" = "breathe";
  let left = 0.75;
  const FIXED = 0.2;
  const text = h("p", { class: "cut-touch", "aria-live": "polite" });
  const buttons = (["breathe", "voice"] as const).map((id) => h("button", { class: "chip", type: "button", onClick: () => choose(id) }, id === "breathe" ? "息を吸う" : "「エー」と声を出す"));
  const choose = (next: typeof mode) => {
    mode = next;
    buttons.forEach((button, i) => { button.className = (i === 0) === (mode === "breathe") ? "chip on" : "chip"; });
    state.textContent = mode === "breathe" ? "左だけが開く" : "閉じきらず、すき間から息がもれる";
    text.textContent = mode === "breathe" ? "左の声帯は開くが、右は真ん中近くで止まったまま（後輪状披裂筋などが働かない）。片側なら息はできる。"
      : "左の声帯は真ん中へ寄るが、右が動かないのですき間が残り、声がかすれる（嗄声）。";
  };
  choose("breathe");
  draw(FIXED, left);
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const tick = (now: number) => {
    if (signal.aborted) return;
    const goal = mode === "breathe" ? 0.72 + 0.12 * Math.sin(now / 900) : 0.02;
    left += (goal - left) * (still ? 1 : 0.09);
    draw(FIXED, left, mode === "voice" && left < 0.1 && !still ? 1.6 * Math.sin(now / 28) : 0);
    // 画面から外れたら止める（別のタブへ移ったとき）
    if (svg.isConnected || now < begun + 1000) requestAnimationFrame(tick);
  };
  const begun = performance.now();
  requestAnimationFrame(tick);
  return h("div", {}, svg, h("div", { class: "chip-list" }, ...buttons), text);
}
