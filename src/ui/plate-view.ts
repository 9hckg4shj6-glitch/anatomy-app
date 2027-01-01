import { loadPlateIndex, plateOfTerm, termById, type PlateIndex, type PlateLabel, type PlateRef, type Term } from "../content";
import { h } from "../dom";
import type { AppContext } from "./context";

/** 平面図の名前の出し方: 日本語と英語・日本語だけ・英語だけ（隠して確かめるのは plate-check.ts） */
export type LabelMode = "both" | "ja" | "en";

/** 隠して確かめるときに隠すもの: 名前を全部・日本語だけ（英語を見て日本語を）・英語だけ（日本語を見て英語を） */
export type HideKind = "all" | "ja" | "en";

/** 隠して確かめている間の図の様子 */
export interface CheckView {
  hide: HideKind;
  /** まだ名前を出していないラベル */
  hidden: Set<number>;
  /** ○（true）・×（false）をつけたラベル */
  marks: Map<number, boolean>;
}

export type PlateEntry = PlateIndex["plates"][string];

/** ラベルの名前（語があれば語の日本語・英語） */
export function labelName(label: PlateLabel): { ja: string; en: string; term: Term | undefined } {
  const term = label.term ? termById.get(label.term) : undefined;
  return { ja: label.ja ?? term?.ja ?? "", en: label.en ?? term?.en ?? "", term };
}

/** ラベルに書く1行（en は英語の行。mark は○×をつけた日本語の行） */
export interface LabelLine {
  text: string;
  en: boolean;
  mark?: boolean;
}

/**
 * ラベルに書く行。確かめている間は、隠した所を「？」に（numbered なら頭に番号）、名前を出した所は日本語と英語の両方。
 * 確かめていなければ名前の出し方のとおり
 */
export function labelLines(label: PlateLabel, i: number, mode: LabelMode, check: CheckView | null, numbered = true): LabelLine[] {
  const { ja, en } = labelName(label);
  if (check) {
    const head = numbered ? `${i + 1}　` : "";
    if (check.hidden.has(i)) {
      if (check.hide === "all") return [{ text: `${head}？`, en: false }];
      if (check.hide === "ja") return [{ text: `${head}？`, en: false }, { text: en, en: true }];
      return [{ text: `${head}${ja}`, en: false }, { text: "？", en: true }];
    }
    return [{ text: ja, en: false, mark: check.marks.get(i) }, { text: en, en: true }];
  }
  return [...(mode !== "en" ? [{ text: ja, en: false }] : []), ...(mode !== "ja" ? [{ text: en, en: true }] : [])];
}

/** ○×の印（色は styles.css の .mark-ok・.mark-ng） */
export function markElement(mark: boolean | undefined): HTMLElement | string {
  return mark === undefined ? "" : h("span", { class: mark ? "mark-ok" : "mark-ng", "aria-label": mark ? "わかった" : "まだ" }, mark ? "○" : "×");
}

export interface PlateDrawing {
  entry: PlateEntry;
  spec: PlateRef;
  labels: PlateLabel[];
  labelMode: LabelMode;
  /** 隠して確かめている間の様子（確かめていなければ null） */
  check: CheckView | null;
  /** 選んだ（光らせる）ラベル。確かめている間は今の問い */
  chosen: number | null;
  /** 図の上の端（名前の出し方のボタンの下） */
  top: number;
  /** 図の下にあける高さ（確かめるの欄） */
  bottom?: number;
  choose: (i: number) => void;
  /**
   * 図の上に重ねて描くもの（通り道の矢印など。src/ui/plate-routes.ts）。引き出し線より下に描く。
   * at は図の 0〜1 の座標を画面の位置に、box は図の置き場所（px）
   */
  overlay?: (svg: SVGSVGElement, at: (p: readonly [number, number]) => [number, number], box: { left: number; top: number; width: number; height: number }) => void;
  /**
   * 図の一部だけを大きく見せる（図の 0〜1 の [左, 上, 右, 下]）。外は切り取る。labels はこの中のものだけを渡す
   * （3Dで見た場所を断面図で探す。src/ui/section-find.ts）
   */
  view?: readonly [number, number, number, number];
  /** 切り替えて見せる絵（entry.layers の url）。無ければ1枚目の絵 */
  url?: string;
  /** 広い画面でも名前の列を作らず、図に番号だけを置く（図の上を指して答えるとき） */
  numbersOnly?: boolean;
}

/** 番号の丸どうしを、中心で最低これだけ離す（px。丸は24px） */
const NUMBER_GAP = 25;

/**
 * 図に置く番号の位置（px）。近すぎる番号は互いに離し（動かした番号は、指す点と線で結ぶ）、box の外へは出さない。
 * 離れている番号は動かさない
 */
export function spreadNumbers(points: readonly (readonly [number, number])[], box: { left: number; top: number; right: number; bottom: number }, gap = NUMBER_GAP): [number, number][] {
  const out = points.map(([x, y]): [number, number] => [x, y]);
  for (let round = 0; round < 200; round++) {
    let moved = false;
    for (let i = 0; i < out.length; i++) {
      for (let j = i + 1; j < out.length; j++) {
        let dx = out[j][0] - out[i][0], dy = out[j][1] - out[i][1];
        const d = Math.hypot(dx, dy);
        if (d >= gap - 0.01) continue;
        // 同じ点に重なっていたら、番号ごとに決まった向きへ離す
        if (d < 0.01) [dx, dy] = [Math.cos(i * 2.4 + j), Math.sin(i * 2.4 + j)];
        const push = (gap - d) / 2 / (d < 0.01 ? 1 : d);
        out[i] = [out[i][0] - dx * push, out[i][1] - dy * push];
        out[j] = [out[j][0] + dx * push, out[j][1] + dy * push];
        moved = true;
      }
    }
    for (const p of out) {
      p[0] = Math.min(box.right, Math.max(box.left, p[0]));
      p[1] = Math.min(box.bottom, Math.max(box.top, p[1]));
    }
    if (!moved) break;
  }
  return out;
}

/**
 * 平面図を紙（paper）に描き、名前のラベルを左右に並べて引き出し線で指す。
 * 狭い画面（ラベルを並べる幅が無い）では図に番号だけを置き、選んだ番号の名前を吹き出しで出す（名前の一覧は欄に）
 */
export function drawPlate(layer: HTMLElement, paper: HTMLElement, d: PlateDrawing): void {
  const { entry, spec, labels, labelMode, check, chosen, choose } = d;
  const width = layer.clientWidth, height = layer.clientHeight;
  if (!width || !height) return;
  const top = d.top, pad = 10, bottom = Math.max(pad, d.bottom ?? 0);
  // ラベルを並べる列の幅。狭い画面では列を作らず番号だけにする
  const wide = width >= 560 && !d.numbersOnly;
  layer.classList.toggle("plate-wide", wide);
  const column = wide ? Math.min(230, Math.max(130, width * 0.24)) : 0;
  const areaW = width - 2 * column - 2 * pad, areaH = Math.max(40, height - top - bottom);
  const [x0, y0, x1, y1] = d.view ?? [0, 0, 1, 1];
  const scale = Math.min(areaW / (entry.w * (x1 - x0)), areaH / (entry.h * (y1 - y0)));
  const imgW = entry.w * scale, imgH = entry.h * scale;
  // 見せる所（view）を真ん中に置く。外は clip-path で切り取る
  const left = (width - imgW * (x1 - x0)) / 2 - x0 * imgW, imgTop = top + (areaH - imgH * (y1 - y0)) / 2 - y0 * imgH;
  const clip = d.view ? `;clip-path:inset(${y0 * imgH}px ${(1 - x1) * imgW}px ${(1 - y1) * imgH}px ${x0 * imgW}px round 6px);box-shadow:none` : "";
  const box = `left:${left}px;top:${imgTop}px;width:${imgW}px;height:${imgH}px${clip}`;
  // 平面図は開いたときに保存する（はじめに全部は保存しない。vite.config.ts）。まだ保存していない図をオフラインで開いたときは、そう伝える
  const img = h("img", {
    class: "plate-image", src: `${import.meta.env.BASE_URL}${d.url ?? entry.url}`, alt: spec.title, style: box,
    onError: () => img.replaceWith(h("div", { class: "plate-image plate-missing", style: box }, "図を読み込めませんでした。オフラインのときは、一度開いた図だけを見られます")),
  });
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "plate-lines");
  svg.setAttribute("width", String(width));
  svg.setAttribute("height", String(height));
  d.overlay?.(svg, (p) => [left + p[0] * imgW, imgTop + p[1] * imgH], { left, top: imgTop, width: imgW, height: imgH });
  const nodes: Node[] = [img, svg];
  const points = labels.map((label) => [left + label.at[0] * imgW, imgTop + label.at[1] * imgH] as const);
  const markClass = (i: number) => {
    const mark = check && !check.hidden.has(i) ? check.marks.get(i) : undefined;
    return mark === undefined ? "" : mark ? " ok" : " ng";
  };
  const line = (x1: number, y1: number, x2: number, y2: number, on: boolean) => {
    const element = document.createElementNS("http://www.w3.org/2000/svg", "line");
    for (const [key, value] of Object.entries({ x1, y1, x2, y2 })) element.setAttribute(key, String(value));
    element.setAttribute("class", on ? "on" : "");
    svg.append(element);
    const dot = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    for (const [key, value] of Object.entries({ cx: x2, cy: y2, r: on ? 4 : 2.6 })) dot.setAttribute(key, String(value));
    dot.setAttribute("class", on ? "on" : "");
    svg.append(dot);
  };
  if (!wide) {
    // 番号だけ（名前は、選んだ番号の吹き出しと欄の一覧で）
    const spots = spreadNumbers(points, { left: 14, top: Math.min(top, height - 28) + 2, right: width - 14, bottom: height - bottom - 2 });
    for (const [i, [x, y]] of spots.entries()) {
      if (Math.hypot(x - points[i][0], y - points[i][1]) > 3) line(x, y, points[i][0], points[i][1], i === chosen);
      nodes.push(h("button", {
        class: `plate-num${i === chosen ? " on" : ""}${markClass(i)}`, type: "button", style: `left:${x}px;top:${y}px`,
        "aria-label": `${i + 1}番`, onClick: () => choose(i),
      }, String(i + 1)));
    }
    // 確かめている間は、答えを図の下の欄に出すので吹き出しは出さない
    if (chosen !== null && points[chosen] && !check) nodes.push(nameBubble(labelLines(labels[chosen], chosen, labelMode, check), spots[chosen], { width, top, bottom: height - bottom }));
    paper.replaceChildren(...nodes);
    return;
  }
  /** 名前の札の中身（隠した所は番号と「？」） */
  const labelText = (i: number) => labelLines(labels[i], i, labelMode, check).map((row) => row.en
    ? h("span", { class: "plate-en", lang: "en" }, row.text)
    : h("span", { class: "plate-ja" }, markElement(row.mark), row.text));
  // 左右の列: 指す点が図の真ん中より左なら左の列。片方に寄りすぎたら、真ん中に近いものから反対の列へ移す。
  // 列の中は指す点の高さの順に並べ、重ならないように押し下げ（はみ出したら押し上げ）る。英語は2行まで折り返す。
  // 確かめている間は、名前を出しても札が動かないよう、はじめから日本語と英語の高さにしておく
  const center = left + imgW * (x0 + x1) / 2;
  const enLines = (i: number) => Math.min(2, Math.ceil((labelName(labels[i]).en.length * 6.1) / (column - 14)));
  const rowOf = (i: number) => {
    if (check) return 21 + 14 * enLines(i);
    return labelMode === "en" ? 8 + 14 * Math.max(1, enLines(i)) : 21 + 14 * (labelMode === "ja" ? 0 : enLines(i));
  };
  const sides = points.map((p) => (p[0] < center ? "left" : "right"));
  for (let guard = 0; guard < labels.length; guard++) {
    const count = (side: string) => sides.filter((item) => item === side).length;
    const heavy = count("left") - count("right") > 2 ? "left" : count("right") - count("left") > 2 ? "right" : null;
    if (!heavy) break;
    const move = sides.map((side, i) => ({ side, i })).filter(({ side }) => side === heavy)
      .sort((a, b) => Math.abs(points[a.i][0] - center) - Math.abs(points[b.i][0] - center))[0];
    sides[move.i] = heavy === "left" ? "right" : "left";
  }
  for (const side of ["left", "right"] as const) {
    const list = points.map((p, i) => ({ i, y: p[1] })).filter(({ i }) => sides[i] === side).sort((a, b) => a.y - b.y);
    const hs = list.map(({ i }) => rowOf(i));
    const ys = list.map((item, k) => item.y - hs[k] / 2);
    // 右の列は、右上の ⤢・? のボタンの下から
    const first = side === "right" ? Math.max(92, top) : top;
    const last = height - bottom;
    for (let k = 0; k < ys.length; k++) ys[k] = Math.max(ys[k], k ? ys[k - 1] + hs[k - 1] + 2 : first);
    for (let k = ys.length - 1; k >= 0; k--) ys[k] = Math.min(ys[k], k === ys.length - 1 ? last - hs[k] : ys[k + 1] - hs[k] - 2);
    for (let k = 0; k < ys.length; k++) ys[k] = Math.max(ys[k], k ? ys[k - 1] + hs[k - 1] + 2 : first);
    for (const [k, { i }] of list.entries()) {
      const y = ys[k];
      const x = side === "left" ? pad : width - pad - column;
      const on = i === chosen;
      nodes.push(h("button", {
        class: `plate-label ${side}${on ? " on" : ""}${check?.hidden.has(i) ? " hidden-name" : ""}${markClass(i)}`, type: "button",
        style: `left:${x}px;top:${y}px;width:${column}px;height:${hs[k]}px`, onClick: () => choose(i),
      }, ...labelText(i)));
      line(side === "left" ? x + column : x, y + hs[k] / 2, points[i][0], points[i][1], on);
    }
  }
  paper.replaceChildren(...nodes);
}

/**
 * 狭い画面で、選んだ番号の上（入らなければ下）に出す名前の吹き出し。横は画面からはみ出さないように寄せる
 */
function nameBubble(lines: LabelLine[], [x, y]: readonly [number, number], area: { width: number; top: number; bottom: number }): HTMLElement {
  const half = Math.min(120, area.width / 2 - 8);
  const cx = Math.min(Math.max(x, 8 + half), area.width - 8 - half);
  const above = y - 18 - 44 >= area.top;
  const below = !above && y + 18 + 44 <= area.bottom;
  const at = above || !below ? `top:${y - 16}px;transform:translate(-50%,-100%)` : `top:${y + 16}px;transform:translate(-50%,0)`;
  return h("div", { class: "plate-bubble", style: `left:${cx}px;max-width:${half * 2}px;${at}`, "aria-live": "polite" },
    ...lines.map((row) => row.en
      ? h("span", { class: "plate-en", lang: "en" }, row.text)
      : h("span", { class: "plate-ja" }, markElement(row.mark), row.text)));
}

export interface PlateOverlay {
  /**
   * 平面図の語の図を3Dの上に重ねる。names が false なら名前を隠して番号だけ（押すと出る）、mark ならその語のラベルを光らせる。
   * 図の上の題は図の名前（名前を隠している間は、答えの手がかりになるので出さない）。
   * only を渡すと、その語のラベルだけを出す（レッスンと問題では、そのレッスンの語だけ。習わない語の番号で図が埋まらないように）
   */
  show(term: Term, options: { names: boolean; mark: boolean; only?: Set<string> }): Promise<void>;
  hide(): void;
}

const overlays = new WeakMap<AbortSignal, PlateOverlay>();

/** 画面（ctx.signal）ごとの、3Dの上に重ねる平面図（レッスン・問題・図鑑で平面図の語を示す）。画面を離れたら外す */
export function plateOverlay(ctx: AppContext): PlateOverlay {
  const found = overlays.get(ctx.signal);
  if (found) return found;
  const stage = document.getElementById("stage")!;
  const layer = h("div", { class: "plate-layer", hidden: true });
  const paper = h("div", { class: "plate-paper" });
  const caption = h("p", { class: "plate-caption" });
  layer.append(paper, caption);
  stage.insertBefore(layer, stage.querySelector("canvas")?.nextSibling ?? null);
  let drawing: PlateDrawing | null = null;
  const draw = () => {
    if (drawing && !layer.hidden) drawPlate(layer, paper, drawing);
  };
  const observer = new ResizeObserver(draw);
  observer.observe(layer);
  ctx.signal.addEventListener("abort", () => {
    observer.disconnect();
    layer.remove();
  }, { once: true });

  const overlay: PlateOverlay = {
    async show(term, { names, mark, only }) {
      const found = plateOfTerm(term);
      const entry = found && (await loadPlateIndex().catch(() => null))?.plates[found.plate.id];
      if (!found || !entry || ctx.signal.aborted) return overlay.hide();
      const labels = only ? entry.labels.filter((label) => label.term && (label.term === term.id || only.has(label.term))) : entry.labels;
      const index = labels.findIndex((label) => label.term === term.id);
      layer.classList.toggle("plate-over", !!only);
      drawing = {
        entry, spec: found.plate, labels, labelMode: "both",
        check: names ? null : { hide: "all", hidden: new Set(labels.map((_, i) => i)), marks: new Map() },
        chosen: mark && index >= 0 ? index : null, top: 44,
        // 押したラベルを光らせる。名前を隠しているとき（問題の間）は何もしない（押して名前が出ると答えになる）
        choose: (i) => {
          if (!names || !drawing) return;
          drawing.chosen = i;
          draw();
        },
      };
      caption.hidden = !names;
      caption.textContent = `${found.organ.ja}・${found.plate.title}`;
      // 3Dの向きの目印は図のラベルに重なり、図には意味が無いので隠す
      ctx.viewer.hideCompass(true);
      layer.hidden = false;
      draw();
    },
    hide() {
      if (layer.hidden) return;
      drawing = null;
      layer.hidden = true;
      ctx.viewer.hideCompass(false);
    },
  };
  overlays.set(ctx.signal, overlay);
  return overlay;
}
