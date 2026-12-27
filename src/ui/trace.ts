import { getStroke } from "perfect-freehand";
import { loadPlateIndex, organs } from "../content";
import { db, nowIso } from "../db";
import { h } from "../dom";
import { traceKey, traceModel, TRACES, type TraceModel, type TraceRecord } from "../traces";
import type { AppContext } from "./context";
import { figureThumbElement } from "./figure-strip";

/**
 * なぞって描く（#/trace・#/trace/<手本のID>。docs/使えそうな素材とUI.md の⑦）。
 * ① 手本をなぞる → ② うすい手本で描く → ③ 手本なしで描く → ④ 手本を重ねて、できた所に自分で印を付ける。
 * 描いた線は段階ごとに別の紙に持つ。採点は機械ではしない。描いた絵は保存せず、残すのは印の数だけ
 */
const SVG = "http://www.w3.org/2000/svg";
const INKS: [string, string][] = [["黒", "#2b2a27"], ["赤", "#c8372d"], ["青", "#2f62b8"]];
/** 段階: 名前・手本の濃さ・一言 */
const STAGES = [
  { name: "なぞる", ghost: 0.55, lead: "手本の線の上をなぞります。形を手で覚えるつもりで、ゆっくり。" },
  { name: "うすい手本", ghost: 0.16, lead: "うすく見える手本を手がかりに、自分の線で描きます。" },
  { name: "手本なし", ghost: 0, lead: "何も見ずに描きます。詰まったら「ちらっと見る」を押している間だけ手本が出ます。" },
  { name: "くらべる", ghost: 0.45, lead: "手本を重ねました。濃さを変えながら、できた所に印を付けます。" },
];

interface Stroke {
  color: string;
  size: number;
  pen: boolean;
  points: [number, number, number][];
}

/** 線（手本の絵の px）を、筆圧に合う太さの形（SVG の path）に */
function outline(stroke: Stroke, last: boolean): string {
  const points = getStroke(stroke.points, { size: stroke.size, thinning: stroke.pen ? 0.6 : 0.35, smoothing: 0.5, streamline: 0.45, simulatePressure: !stroke.pen, last });
  if (!points.length) return "";
  const parts = points.map(([x, y], i) => {
    const [nx, ny] = points[(i + 1) % points.length];
    return `${i ? "" : `M${x.toFixed(1)} ${y.toFixed(1)}Q`}${x.toFixed(1)} ${y.toFixed(1)} ${((x + nx) / 2).toFixed(1)} ${((y + ny) / 2).toFixed(1)}`;
  });
  return `${parts.join(" ")}Z`;
}

async function loadRecord(id: string): Promise<TraceRecord | null> {
  const value = (await db.settings.get(traceKey(id)))?.value as TraceRecord | undefined;
  return value && typeof value.times === "number" ? value : null;
}

export async function traceScreen(ctx: AppContext, arg: string): Promise<void> {
  const index = await loadPlateIndex().catch(() => null);
  if (ctx.signal.aborted) return;
  const model = arg ? traceModel(arg, index) : null;
  if (!model) return traceIndex(ctx);
  drawScreen(ctx, model);
}

async function traceIndex(ctx: AppContext): Promise<void> {
  ctx.fold(true);
  ctx.hint("");
  const index = await loadPlateIndex().catch(() => null);
  const records = await Promise.all(TRACES.map((item) => loadRecord(item.id)));
  if (ctx.signal.aborted) return;
  ctx.panel.replaceChildren(h("div", { class: "home" },
    h("div", { class: "tab-head" }, h("h2", {}, "なぞって描く")),
    h("p", { class: "muted" }, "手本をなぞる → うすい手本 → 手本なし、の順に3回描き、最後に手本を重ねて自分で比べます。指でも Apple Pencil でも描けます。"),
    h("ul", { class: "trace-list" }, ...TRACES.map((item, i) => {
      const model = traceModel(item.id, index);
      const record = records[i];
      const thumb = item.plate ? figureThumbElement(item.plate) : h("span", { class: "fig-thumb" }, h("img", { src: `${import.meta.env.BASE_URL}${model?.url ?? ""}`, alt: "", loading: "lazy" }));
      return h("li", {}, h("a", { class: "trace-card", href: `#/trace/${item.id}` }, thumb,
        h("span", { class: "trace-card-text" }, h("b", {}, item.title), h("small", {}, item.sub),
          record ? h("small", { class: "trace-done" }, `${record.times}回 描いた・前回 ${record.right} / ${record.total}`) : "")));
    })),
    h("p", { class: "muted" }, "臓器の図の平面図は、どれも図の下の「この図をなぞって描く」から始められます。"),
    h("a", { class: "ghost-button", href: "#/organs" }, "臓器の図から選ぶ")));
}

function drawScreen(ctx: AppContext, model: TraceModel): void {
  const { panel, viewer } = ctx;
  ctx.hint("");
  viewer.highlight([]);
  viewer.hideCompass(true);
  const stage = document.getElementById("stage")!;

  // ---------------------------------------------------------------- 紙
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", `0 0 ${model.w} ${model.h}`);
  svg.setAttribute("class", "trace-paper");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", `${model.title}を描く紙`);
  const ghost = document.createElementNS(SVG, "image");
  ghost.setAttribute("href", `${import.meta.env.BASE_URL}${model.url}`);
  ghost.setAttribute("width", String(model.w));
  ghost.setAttribute("height", String(model.h));
  const inkLayer = document.createElementNS(SVG, "g");
  svg.append(ghost, inkLayer);
  const tools = h("div", { class: "plate-tools trace-tools" });
  const inks = h("div", { class: "trace-inks" });
  const layer = h("div", { class: "plate-layer trace-layer" }, svg, tools, inks);
  stage.insertBefore(layer, stage.querySelector("canvas")?.nextSibling ?? null);
  ctx.signal.addEventListener("abort", () => layer.remove(), { once: true });

  let step = 0;
  /** 段階ごとの線（くらべるは、手本なしの線を見せる） */
  const papers: Stroke[][] = [[], [], []];
  const paper = () => papers[Math.min(step, 2)];
  let color = INKS[0][1];
  let ghostLevel = STAGES[3].ghost;
  let peeking = false;
  let peeks = 0;
  const checked = new Set<number>();
  let saved = false;

  const setGhost = () => ghost.setAttribute("opacity", String(peeking ? 0.55 : step === 3 ? ghostLevel : STAGES[step].ghost));
  const pathOf = (stroke: Stroke, last = true) => {
    const path = document.createElementNS(SVG, "path");
    path.setAttribute("d", outline(stroke, last));
    path.setAttribute("fill", stroke.color);
    return path;
  };
  const redraw = () => inkLayer.replaceChildren(...paper().map((stroke) => pathOf(stroke)));

  // ---------------------------------------------------------------- 描く
  let live: { id: number; stroke: Stroke; path: SVGPathElement } | null = null;
  /** ペンを一度でも使ったら、指と手のひらでは描かない */
  let penSeen = false;
  const at = (event: PointerEvent): [number, number, number] => {
    const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(svg.getScreenCTM()!.inverse());
    return [p.x, p.y, event.pointerType === "pen" ? event.pressure || 0.5 : 0.5];
  };
  svg.addEventListener("pointerdown", (event) => {
    if (step === 3 || live || event.button > 0) return;
    if (event.pointerType === "pen") penSeen = true;
    else if (penSeen && event.pointerType === "touch") return;
    event.preventDefault();
    svg.setPointerCapture(event.pointerId);
    // 太さは画面で約 3.5px に見えるように（紙の px に直す）
    const scale = svg.getScreenCTM()!.a;
    const stroke: Stroke = { color, size: (event.pointerType === "pen" ? 4.5 : 4) / scale, pen: event.pointerType === "pen", points: [at(event)] };
    live = { id: event.pointerId, stroke, path: pathOf(stroke, false) };
    inkLayer.append(live.path);
  });
  svg.addEventListener("pointermove", (event) => {
    if (!live || event.pointerId !== live.id) return;
    const events = event.getCoalescedEvents?.() ?? [];
    for (const item of events.length ? events : [event]) live.stroke.points.push(at(item));
    live.path.setAttribute("d", outline(live.stroke, false));
  });
  const end = (event: PointerEvent) => {
    if (!live || event.pointerId !== live.id) return;
    const { stroke, path } = live;
    live = null;
    // 指が2本になった・電話が来たなどで途切れた線は捨てる
    if (event.type === "pointercancel") {
      path.remove();
      return;
    }
    path.setAttribute("d", outline(stroke, true));
    paper().push(stroke);
    renderTools();
    renderPanel();
  };
  svg.addEventListener("pointerup", end);
  svg.addEventListener("pointercancel", end);

  // ---------------------------------------------------------------- 帯と欄
  const go = (next: number) => {
    step = next;
    peeking = false;
    setGhost();
    redraw();
    renderTools();
    renderPanel();
    panel.scrollTop = 0;
    window.scrollTo({ top: 0 });
  };
  const renderTools = () => {
    tools.replaceChildren(...STAGES.map((item, i) => h("button", {
      class: i === step ? "chip on" : "chip", type: "button", "aria-pressed": String(i === step), disabled: i === 3 && !papers[2].length, onClick: () => go(i),
    }, `${i + 1} ${item.name}`)));
    tools.children[step].scrollIntoView({ block: "nearest", inline: "center" });
    layer.classList.toggle("is-compare", step === 3);
    inks.hidden = step === 3;
    inks.replaceChildren(
      ...INKS.map(([name, value]) => h("button", {
        class: value === color ? "trace-ink on" : "trace-ink", type: "button", style: `--ink-color:${value}`, "aria-label": `${name}で描く`, "aria-pressed": String(value === color),
        onClick: () => {
          color = value;
          renderTools();
        },
      })),
      h("button", {
        class: "chip", type: "button", disabled: !paper().length, onClick: () => {
          paper().pop();
          redraw();
          renderTools();
          renderPanel();
        },
      }, "戻す"),
      h("button", {
        class: "chip", type: "button", "aria-label": "この紙の線を全部消す", disabled: !paper().length, onClick: () => {
          paper().length = 0;
          redraw();
          renderTools();
          renderPanel();
        },
      }, "消す"),
      ...(step === 2 ? [peekButton()] : []));
  };
  const peekButton = () => {
    const set = (on: boolean) => {
      if (on && !peeking) peeks++;
      peeking = on;
      setGhost();
    };
    const button = h("button", { class: "chip trace-peek", type: "button" }, "ちらっと見る");
    button.addEventListener("pointerdown", (event) => {
      button.setPointerCapture(event.pointerId);
      set(true);
    });
    for (const name of ["pointerup", "pointercancel", "blur"]) button.addEventListener(name, () => set(false));
    // キーボード: 押している間
    button.addEventListener("keydown", (event) => {
      if (event.key === " " || event.key === "Enter") set(true);
    });
    button.addEventListener("keyup", () => set(false));
    button.addEventListener("contextmenu", (event) => event.preventDefault());
    return button;
  };

  const save = async () => {
    const before = await loadRecord(model.id);
    const record: TraceRecord = { times: (before?.times ?? 0) + (saved ? 0 : 1), right: checked.size, total: model.checks.length, at: nowIso() };
    saved = true;
    await db.settings.put({ key: traceKey(model.id), value: record, updatedAt: nowIso() });
  };
  const renderPanel = () => {
    const back = model.plate ? h("a", { class: "back-link", href: traceBack(model.plate) }, "この平面図を見る") : "";
    if (step < 3) {
      panel.replaceChildren(
        h("div", { class: "trace-head" }, h("h2", {}, model.title),
          h("button", { class: "primary", type: "button", disabled: !paper().length, onClick: () => go(step + 1) }, step === 2 ? "くらべる ›" : "次へ ›")),
        h("p", { class: "trace-lead" }, h("b", {}, `${step + 1}. ${STAGES[step].name}　`), STAGES[step].lead),
        h("h3", {}, "描く順"),
        h("ol", { class: "trace-steps" }, ...model.steps.map((text) => h("li", {}, text))),
        back);
      return;
    }
    const range = h("input", { type: "range", class: "embryo-range", min: "0", max: "100", value: String(Math.round(ghostLevel * 100)), "aria-label": "手本の濃さ" }) as HTMLInputElement;
    range.addEventListener("input", () => {
      ghostLevel = Number(range.value) / 100;
      setGhost();
    });
    const count = h("p", { class: "trace-count" }, "");
    const showCount = () => (count.textContent = `できた所 ${checked.size} / ${model.checks.length}${peeks ? `（途中で${peeks}回 手本を見た）` : ""}`);
    showCount();
    panel.replaceChildren(
      h("h2", {}, `${model.title}をくらべる`),
      h("p", {}, STAGES[3].lead),
      h("label", { class: "trace-ghost" }, "手本の濃さ", range),
      h("h3", {}, "自分で確かめる"),
      h("ul", { class: "trace-checks" }, ...model.checks.map((text, i) => {
        const box = h("input", { type: "checkbox", checked: checked.has(i) }) as HTMLInputElement;
        box.addEventListener("change", () => {
          if (box.checked) checked.add(i);
          else checked.delete(i);
          showCount();
          void save();
        });
        return h("li", {}, h("label", {}, box, h("span", {}, text)));
      })),
      count,
      h("div", { class: "nav-row" },
        h("button", {
          class: "primary", type: "button", onClick: () => {
            papers[2].length = 0;
            checked.clear();
            peeks = 0;
            saved = false;
            go(2);
          },
        }, "もう一度、手本なしで"),
        h("a", { class: "ghost-button", href: "#/trace" }, "ほかの図を描く")),
      back);
    void save();
  };

  go(0);
}

/** 平面図の画面（臓器の図）へ */
function traceBack(plate: string): string {
  const organ = organs.find((item) => item.plates.some((spec) => spec.id === plate));
  return organ ? `#/organs/${organ.id}/${plate}` : "#/organs";
}
