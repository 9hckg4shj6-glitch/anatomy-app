import { termById, type PlateLabel } from "../content";
import { h } from "../dom";
import type { Rng } from "../motion-quiz";
import type { PlateRoute, PlateRoutes } from "../plate-routes";
import type { AppContext } from "./context";
import { motionCheck } from "./motion-check";
import type { PlateDrawing } from "./plate-view";

/**
 * 平面図の「通り道」（src/plate-routes.ts。docs/追加・改訂案.md の③）。
 * 図の上に矢印の道と、ふさがる所の黒い線・札を描き、欄には通る順・交わる所・確かめる（4択）を出す。
 * 道を出している間、図の名前はその道の所だけ（通る順の番号）にする
 */

const SVG = "http://www.w3.org/2000/svg";

function svgEl<K extends keyof SVGElementTagNameMap>(name: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] {
  const element = document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, String(value));
  return element;
}

/** 道を図に重ねる描き方（drawPlate の overlay） */
export function routeOverlay(route: PlateRoute): NonNullable<PlateDrawing["overlay"]> {
  return (svg, at, box) => {
    const marker = `route-arrow-${route.id}`;
    const defs = svgEl("defs", {});
    const head = svgEl("marker", { id: marker, viewBox: "0 0 10 10", refX: 6, refY: 5, markerWidth: 4, markerHeight: 4, orient: "auto-start-reverse" });
    head.append(svgEl("path", { d: "M0 0 L10 5 L0 10 z", fill: route.color }));
    defs.append(head);
    svg.append(defs);
    const points = route.path.map((p) => at(p).map((v) => v.toFixed(1)).join(",")).join(" ");
    // 太い色の帯（白いふち）＋流れる白い点線で、進む向きを見せる
    svg.append(
      svgEl("polyline", { class: "route-edge", points }),
      svgEl("polyline", { class: "route-path", points, stroke: route.color, "marker-end": `url(#${marker})` }),
      svgEl("polyline", { class: "route-flow", points }),
    );
    // 通るもの（空気・食べ物）の札を道のはじめに
    const tag = (text: string, [x, y]: [number, number], kind: string, color?: string) => {
      const width = text.length * 12 + 14;
      const cx = Math.min(Math.max(x, box.left + width / 2 + 2), box.left + box.width - width / 2 - 2);
      const cy = Math.min(Math.max(y, box.top + 12), box.top + box.height - 12);
      const group = svgEl("g", { class: `route-tag ${kind}` });
      group.append(
        svgEl("rect", { x: cx - width / 2, y: cy - 11, width, height: 22, rx: 11, ...(color ? { style: `fill:${color}` } : {}) }),
        Object.assign(svgEl("text", { x: cx, y: cy + 4.5, "text-anchor": "middle" }), { textContent: text }),
      );
      svg.append(group);
    };
    for (const gate of route.gates) {
      const [x1, y1] = at(gate.from), [x2, y2] = at(gate.to);
      svg.append(svgEl("line", { class: "route-gate-edge", x1, y1, x2, y2 }), svgEl("line", { class: "route-gate", x1, y1, x2, y2 }));
      const [tx, ty] = at(gate.tagAt);
      // 札から線の真ん中へ細い線
      svg.append(svgEl("line", { class: "route-gate-lead", x1: tx, y1: ty, x2: (x1 + x2) / 2, y2: (y1 + y2) / 2 }));
      tag(gate.tag, [tx, ty], "gate");
    }
    tag(route.traveler, at(route.travelerAt), "traveler", route.color);
  };
}

/** 道を出している間の図の名前: 通る順の語のラベル（index は図の名前の一覧の番号） */
export function routeLabels(route: PlateRoute, labels: PlateLabel[]): number[] {
  return route.steps.flatMap((step) => {
    const i = step.term ? labels.findIndex((label) => label.term === step.term) : -1;
    return i >= 0 ? [i] : [];
  });
}

export interface RoutePanel {
  element: HTMLElement;
  render(): void;
}

/**
 * 欄の「呼吸と飲み込むを見比べる」。current() が今の道、set で切りかえ、pick で図の名前を光らせる（図の名前の一覧の番号）。
 * 確かめるの間は mask で図の道を伏せる
 */
export function routePanel(ctx: AppContext, config: PlateRoutes, labels: PlateLabel[], hooks: {
  current: () => PlateRoute | null;
  set: (id: string | null) => void;
  pick: (index: number) => void;
  mask: (on: boolean) => void;
}): RoutePanel {
  const element = h("section", { class: "route-card" });
  const shuffle = (rng: Rng, n: number) => {
    const order = [...Array(n).keys()];
    for (let i = n - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    return order;
  };
  const quiz = motionCheck(ctx, {
    count: 4,
    make: (rng) => {
      const base = config.questions[Math.floor(rng() * config.questions.length)];
      const order = shuffle(rng, base.choices.length);
      return { ...base, choices: order.map((k) => base.choices[k]), answer: order.indexOf(base.answer) };
    },
    // 問いは make で作った写し（route を持つ）。答えたあと、その問いの道を図に出す
    show: (question) => hooks.set((question as { route?: string }).route ?? null),
    mask: hooks.mask,
  });

  const button = (route: PlateRoute, text: string) => h("button", {
    class: "route-switch", type: "button", style: `--route:${route.color}`, onClick: () => hooks.set(route.id),
  }, h("span", { class: "route-dot", "aria-hidden": "true" }), text);

  const render = () => {
    const route = hooks.current();
    const other = route ? config.routes.find((item) => item.id !== route.id) : undefined;
    let n = 0;
    element.replaceChildren(
      h("h3", {}, config.title),
      route
        ? h("div", { class: "route-now", style: `--route:${route.color}` },
          h("p", { class: "route-now-head" }, h("span", { class: "route-dot", "aria-hidden": "true" }), `${route.label}：${route.traveler}の通り道`),
          h("p", {}, route.lead),
          h("ol", { class: "route-steps" }, ...route.steps.map((step) => {
            const index = step.term ? labels.findIndex((label) => label.term === step.term) : -1;
            const name = step.ja ?? (step.term ? termById.get(step.term)?.ja : "") ?? "";
            const number = index >= 0 ? String(++n) : "・";
            return h("li", {}, h("button", {
              type: "button", class: "route-step", disabled: index < 0,
              onClick: () => index >= 0 && hooks.pick(index),
            }, h("span", { class: "route-num", "aria-hidden": "true" }, number), h("span", {}, h("b", {}, name), h("span", { class: "muted" }, ` ${step.text}`))));
          })),
          route.gates.length ? h("p", { class: "route-gates" }, h("span", { class: "route-gate-mark", "aria-hidden": "true" }), `黒い線＝ふさがっている所：${route.gates.map((gate) => gate.tag).join("・")}`) : "",
          other ? h("div", { class: "route-actions" }, button(other, `${other.label}と見比べる`), h("button", { class: "ghost-button", type: "button", onClick: () => hooks.set(null) }, "通り道を消す")) : "")
        : h("div", {},
          h("p", { class: "muted" }, config.intro),
          h("div", { class: "route-actions" }, ...config.routes.map((item) => button(item, `${item.label}の道を見る`)))),
      h("div", { class: "route-cross" }, h("b", {}, "交わる所"), h("p", {}, config.cross)),
      h("h4", { class: "route-quiz-head" }, "確かめる"),
      quiz,
      ...(config.related ?? []).map((link) => h("p", {}, h("a", { href: link.href }, `${link.label} ›`))),
    );
  };
  return { element, render };
}
