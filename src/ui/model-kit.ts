import { systemById, termById, type Term } from "../content";
import { h } from "../dom";
import type { Vec3 } from "../landmarks";
import { lookup, suggest } from "../search";
import type { AppContext } from "./context";
import { sheetDrag } from "./sheet-drag";

/**
 * 3D模型（src/ui/model.ts・src/ui/model-free.ts）の2つの使い方で共通の部品。docs/3D模型の使いやすさ.md
 * - 3Dの左の縦のボタン（向き・全体。自由に操作では戻す・やり直す）
 * - 部位を探すシート（打つと候補が出て、選ぶとその部位が3Dに出る）
 * - 重なっている部位の列（手前から奥へ）
 */

/** ボタンの絵（24×24 の線画） */
const ICONS = {
  turn: '<path d="M4.5 12a7.5 3.4 0 1 0 4-3"/><path d="M8.8 5.6 8.4 9.2l3.5.6"/><path d="M12 3.5v2.5M12 18v2.5"/>',
  whole: '<path d="M4.5 9V4.5H9M15 4.5h4.5V9M19.5 15v4.5H15M9 19.5H4.5V15"/>',
  undo: '<path d="M8.5 5 4.5 9l4 4"/><path d="M4.5 9H14a5.2 5.2 0 0 1 0 10.4H9"/>',
  redo: '<path d="m15.5 5 4 4-4 4"/><path d="M19.5 9H10a5.2 5.2 0 0 0 0 10.4h5"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.2"/><path d="m15.2 15.2 5 5"/>',
  hide: '<path d="M4 4l16 16"/><path d="M9.8 5.9A9.8 9.8 0 0 1 12 5.6c5 0 8.2 4.2 9 6.4a11.5 11.5 0 0 1-2.7 3.7M6.4 7.7A11.8 11.8 0 0 0 3 12c.8 2.2 4 6.4 9 6.4a9.4 9.4 0 0 0 4-.9"/><path d="M9.9 10.1a2.9 2.9 0 0 0 4 4"/>',
  thin: '<circle cx="12" cy="12" r="8"/><path d="M12 4v16" /><path d="M14.5 7.5h3M14.5 12h5M14.5 16.5h3"/>',
  solo: '<circle cx="12" cy="12" r="3.2"/><path d="M12 3.5v3M12 17.5v3M3.5 12h3M17.5 12h3"/>',
  out: '<path d="M13 5H6.5A1.5 1.5 0 0 0 5 6.5v11A1.5 1.5 0 0 0 6.5 19H13"/><path d="M10.5 12H20M16.5 8.5 20 12l-3.5 3.5"/>',
  back: '<path d="M11 5h6.5A1.5 1.5 0 0 1 19 6.5v11a1.5 1.5 0 0 1-1.5 1.5H11"/><path d="M14 12H4.5M8 8.5 4.5 12 8 15.5"/>',
  move: '<path d="M12 3.5v17M3.5 12h17M9.5 6 12 3.5 14.5 6M9.5 18l2.5 2.5 2.5-2.5M6 9.5 3.5 12 6 14.5M18 9.5l2.5 2.5-2.5 2.5"/>',
  near: '<circle cx="10.5" cy="10.5" r="6.2"/><path d="m15.2 15.2 5 5M10.5 8v5M8 10.5h5"/>',
} as const;
export type IconName = keyof typeof ICONS;

export function icon(name: IconName): HTMLElement {
  const box = h("span", { class: "model-icon", "aria-hidden": "true" });
  box.innerHTML = `<svg viewBox="0 0 24 24">${ICONS[name]}</svg>`;
  return box;
}

/** 一言を出しておく時間（ms） */
const SAY_MS = 3500;
let sayTimer = 0;
/** 3Dの左上の一言。頭や顔にかぶるので、少したったら消す */
export function say(ctx: AppContext, text: string): void {
  window.clearTimeout(sayTimer);
  ctx.hint(text);
  if (!text) return;
  sayTimer = window.setTimeout(() => { if (!ctx.signal.aborted) ctx.hint(""); }, SAY_MS);
}

/** 見る向き（カメラを置く向き。本人の右は -x） */
export const VIEWS: [label: string, from: Vec3][] = [
  ["前", [0, 0, 1]], ["後ろ", [0, 0, -1]], ["右", [-1, 0, 0]], ["左", [1, 0, 0]], ["上", [0, 1, 0]], ["下", [0, -1, 0]],
];

/** 3Dの左の縦のボタンの1つ */
export function railButton(name: IconName, label: string, onClick: () => void): HTMLButtonElement {
  return h("button", { class: "model-rail-button", type: "button", "aria-label": label, title: label, onClick }, icon(name));
}

/**
 * 3Dの左の縦のボタン。向き（押すと 前・後ろ・右・左・上・下 と回し続けるが開く）と全体。extra は下に足すボタン（戻す・やり直す）。
 * 3Dを大きくしているときも、欄を見ずに押せる。画面を移ると消える
 */
export function stageRail(ctx: AppContext, options: { view: (from: Vec3) => void; whole: () => void; extra?: HTMLElement[] }): void {
  const stage = document.getElementById("stage")!;
  const { viewer, signal } = ctx;
  const spin = h("button", { class: "model-dir wide", type: "button", "aria-pressed": "false", onClick: () => {
    viewer.spin(!viewer.spinning);
    open(false);
  } }, "回し続ける");
  const menu = h("div", { class: "model-dirs", role: "group", "aria-label": "見る向き", hidden: true },
    ...VIEWS.map(([label, from]) => h("button", { class: "model-dir", type: "button", "aria-label": `${label}から見る`, onClick: () => {
      viewer.spin(false);
      options.view(from);
      open(false);
    } }, label)), spin);
  const turn = railButton("turn", "見る向き", () => open(menu.hidden));
  turn.setAttribute("aria-expanded", "false");
  const open = (on: boolean) => {
    menu.hidden = !on;
    turn.setAttribute("aria-expanded", String(on));
    spin.setAttribute("aria-pressed", String(viewer.spinning));
    spin.textContent = viewer.spinning ? "回すのを止める" : "回し続ける";
  };
  const rail = h("div", { class: "model-rail" }, turn, menu,
    railButton("whole", "全体を見る", () => { viewer.spin(false); options.whole(); }), ...(options.extra ?? []));
  stage.append(rail);
  // ほかの所を押したら、向きの一覧は閉じる
  document.addEventListener("pointerdown", (event) => {
    if (!menu.hidden && !rail.contains(event.target as Node)) open(false);
  }, { signal, capture: true });
  signal.addEventListener("abort", () => rail.remove(), { once: true });
}

/** 最近見た部位（新しい順。アプリを開いている間。見る・自由に操作で共通） */
const recent: string[] = [];
const RECENT_MAX = 8;
export function remember(termId: string): void {
  const at = recent.indexOf(termId);
  if (at >= 0) recent.splice(at, 1);
  recent.unshift(termId);
  recent.length = Math.min(recent.length, RECENT_MAX);
}

/** はじめての人に見せる例（系統をまたいで、場所を知りたくなる部位） */
export const EXAMPLES = ["heart", "pancreas", "femur", "sciatic-nerve", "pectoralis-major", "spleen"];

/** 3Dに部品のある語か（方向・面や、平面図だけの語は無い） */
export const has3d = (ctx: AppContext, term: Term): boolean => !!ctx.index.terms[term.id]?.elements.length && !!ctx.index.systems[term.system];

/** 候補に出す数 */
const RESULT_MAX = 30;

/**
 * 部位を探すシート。スマホではキーボードが画面の下半分を覆うので、3Dの下の欄ではなく、画面の上から出す。
 * 打つ前は、最近見た部位と例を出す。Enter で一番上の候補を選ぶ
 */
export function openSearch(ctx: AppContext, onPick: (term: Term) => void): void {
  const dialog = h("dialog", { class: "sheet model-search", "aria-label": "3Dで部位を探す" });
  const close = () => {
    if (dialog.open) dialog.close();
    dialog.remove();
  };
  dialog.addEventListener("close", () => dialog.remove());
  dialog.addEventListener("click", (event) => { if (event.target === dialog) close(); });
  ctx.signal.addEventListener("abort", close, { once: true });
  const choose = (term: Term) => {
    close();
    onPick(term);
  };
  const input = h("input", {
    class: "search", type: "search", placeholder: "例：膵臓・すいぞう・pancreas", "aria-label": "3Dで探す部位の名前", enterkeyhint: "search", autocomplete: "off",
  });
  const results = h("div", { class: "model-search-results" });
  let first: Term | undefined;
  const line = (term: Term) => h("button", { class: "sheet-option", type: "button", onClick: () => choose(term) },
    h("span", { class: "model-swatch", style: `--swatch:${systemById.get(term.system)?.color ?? "#999"}`, "aria-hidden": "true" }),
    h("span", { class: "sheet-option-text" }, h("b", {}, term.ja), h("small", { lang: "en" }, term.en)),
    h("small", { class: "model-search-system" }, systemById.get(term.system)?.ja ?? ""));
  const block = (title: string, list: Term[]) => (list.length ? [h("p", { class: "sheet-group" }, title), ...list.map(line)] : []);
  const render = () => {
    const query = input.value.trim();
    first = undefined;
    if (!query) {
      const of = (ids: string[]) => ids.map((id) => termById.get(id)).filter((term): term is Term => !!term && has3d(ctx, term));
      results.replaceChildren(...block("最近見た部位", of(recent)), ...block("たとえば", of(EXAMPLES.filter((id) => !recent.includes(id)))));
      return;
    }
    const all = lookup(query, { all: true }).map((hit) => hit.term);
    const hits = all.filter((term) => has3d(ctx, term));
    first = hits[0];
    const near = hits.length ? [] : suggest(query).filter((term) => has3d(ctx, term));
    results.replaceChildren(...hits.slice(0, RESULT_MAX).map(line),
      ...(hits.length ? [] : [
        h("p", { class: "sheet-note" }, all.length ? `「${query}」は、3Dの模型にはない語です。` : `「${query}」に当たる部位は見つかりませんでした。`, " ",
          h("a", { class: "text-link", href: all.length ? `#/explore/${all[0].id}` : "#/look" }, all.length ? `${all[0].ja}を図鑑で見る ›` : "調べるで探す ›")),
        ...block("もしかして", near),
      ]));
    results.scrollTop = 0;
  };
  input.addEventListener("input", render);
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.isComposing && first) {
      event.preventDefault();
      choose(first);
    }
  });
  dialog.append(
    h("div", { class: "sheet-head" },
      h("span", { class: "sheet-grip", "aria-hidden": "true" }),
      h("div", { class: "sheet-title-row" },
        h("h2", { class: "sheet-title" }, "部位を探す"),
        h("button", { class: "sheet-close", type: "button", onClick: close }, "閉じる")),
      input),
    results,
  );
  document.body.append(dialog);
  dialog.showModal();
  sheetDrag(dialog, close);
  render();
  input.focus();
}

/**
 * 重なっている部位の列（手前から奥へ）。1つだけなら何も出さない。押すとその部位を選ぶ。
 * 同じ所を続けてタップしても1つずつ奥へ進む
 */
export function layersRow(names: string[], current: number, onPick: (index: number) => void): HTMLElement | "" {
  if (names.length < 2) return "";
  const chips = names.map((name, i) => h("button", { class: i === current ? "chip on" : "chip", type: "button", "aria-pressed": String(i === current), onClick: () => onPick(i) }, name));
  const list = h("div", { class: "model-layers-list" }, ...chips);
  // 選んだものが列の外に隠れていたら見える所へ
  requestAnimationFrame(() => {
    const on = chips[current];
    if (on) list.scrollLeft = Math.max(0, on.offsetLeft - list.offsetLeft - 40);
  });
  return h("div", { class: "model-layers", role: "group", "aria-label": "ここに重なっている部位（手前から奥へ）" }, h("span", { class: "model-layers-label", "aria-hidden": "true" }, "手前→奥"), list);
}

/** 使い方を切り替えるとき、選んでいた語と視点を次の使い方へ渡す */
export let handoff: { termId: string | null; view: [Vec3, Vec3] } | null = null;
export function handOver(value: typeof handoff): void {
  handoff = value;
}
/** 受け取る（1回だけ） */
export function takeHandoff(): typeof handoff {
  const value = handoff;
  handoff = null;
  return value;
}

/** 欄（detail）の頭が下のタブの上に見える所まで送る。3Dはなるべく残す（src/ui/model.ts から） */
export function revealBelowStage(panel: HTMLElement, detail: HTMLElement, height = 260): void {
  const rect = detail.getBoundingClientRect();
  const bottom = document.getElementById("tabbar")?.getBoundingClientRect().top || innerHeight;
  // 3Dの下の空きが説明より小さい画面では、名前（説明の頭）が3Dの後ろへ隠れない所まで
  const stage = document.getElementById("stage")!.getBoundingClientRect();
  const beside = stage.bottom >= bottom || stage.right <= rect.left;
  const need = Math.min(rect.top + Math.min(rect.height, height) - bottom, beside ? Infinity : rect.top - stage.bottom - 20);
  if (need <= 0) return;
  const scroller = panel.scrollHeight > panel.clientHeight && getComputedStyle(panel).overflowY !== "visible" ? panel : window;
  scroller.scrollBy({ top: need, behavior: "smooth" });
}
