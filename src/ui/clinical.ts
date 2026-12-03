import { clinicalCount, clinicalEntries, findClinical, type ClinicalEntry } from "../clinical";
import { systemById, systems, termById } from "../content";
import { courseUnitOf } from "../course";
import { h } from "../dom";
import { foldKeep } from "../search";
import type { AppContext } from "./context";

/**
 * 臨床知識（#/clinical）: 調べるの中の1欄。臨床項目（content/clinical.json。語のカードでは閉じた欄の「臨床項目」）を、
 * 系統ごとに全部並べて読めるようにする。系統の札でしぼり（#/clinical/<系統ID>）、語の名前と文の中の言葉で探せる（#/clinical/find/<言葉>）。
 * 行を押すと図鑑でその語を開く。語のカードと違い、自分で開く画面なので、はじめての解剖のコースでも見られる
 */
export async function clinicalScreen(ctx: AppContext, arg = ""): Promise<void> {
  ctx.fold(true);
  ctx.hint("");
  void ctx.viewer.show({ systems: ["skeletal"], body: true });
  ctx.viewer.highlight([]);
  ctx.viewer.overview();

  const all = clinicalEntries();
  const systemIds = systems.map((system) => system.id).filter((id) => all.some((entry) => entry.term.system === id));
  let picked = systemIds.includes(arg) ? arg : "";
  const startQuery = arg.startsWith("find/") ? arg.slice("find/".length) : "";

  const search = h("input", {
    class: "search", type: "search", placeholder: "病名・症状・語の名前で探す", "aria-label": "臨床知識を探す", enterkeyhint: "search",
    autocomplete: "off", autocapitalize: "off", spellcheck: "false",
    onInput: () => show(),
  }) as HTMLInputElement;
  search.value = startQuery;
  const chips = h("div", { class: "chip-list clin-systems", role: "group", "aria-label": "系統でしぼる" });
  const list = h("div", { class: "clin-list" });

  /** 系統の札（探しているときは、当たった数。0 の系統は出さない） */
  const drawChips = (pool: ClinicalEntry[]) => {
    const chip = (id: string, label: string, count: number) => h("button", {
      class: picked === id ? "chip on" : "chip", type: "button", "aria-pressed": String(picked === id),
      onClick: () => { picked = id; show(); },
    }, label, h("span", { class: "chip-count" }, ` ${count}`));
    const counts = systemIds.map((id) => [id, pool.filter((entry) => entry.term.system === id).length] as const);
    chips.replaceChildren(
      chip("", "すべて", pool.length),
      ...counts.filter(([id, count]) => count || id === picked).map(([id, count]) => chip(id, systemById.get(id)?.ja ?? id, count)));
  };

  const show = () => {
    const query = search.value.trim();
    // 語を開いて戻ったとき、同じ所から続けられるように（アドレスだけ変える）
    const hash = query ? `#/clinical/find/${encodeURIComponent(query)}` : picked ? `#/clinical/${picked}` : "#/clinical";
    if (location.hash !== hash) history.replaceState(null, "", hash);
    const pool = query ? findClinical(query) : all;
    drawChips(pool);
    const found = pool.filter((entry) => !picked || entry.term.system === picked);
    const marks = query ? [foldKeep(query).replace(/\s+/g, "")] : [];
    if (!found.length) {
      list.replaceChildren(
        h("p", { class: "look-count" }, query ? `「${query}」に当たる臨床知識は見つかりませんでした。` : "この系統の臨床知識はまだありません。"),
        query && picked ? h("button", { class: "ghost-button look-more", type: "button", onClick: () => { picked = ""; show(); } }, "すべての系統から探す") : "",
      );
      return;
    }
    if (query) {
      list.replaceChildren(
        h("p", { class: "look-count" }, `${found.length}項目`),
        h("ul", { class: "home-card look-list" }, ...found.map((entry) => clinicalRow(entry, marks))));
      return;
    }
    // 探していないときは系統ごとに見出しを付けて
    const groups = (picked ? [picked] : systemIds).map((id) => [id, found.filter((entry) => entry.term.system === id)] as const);
    list.replaceChildren(...groups.flatMap(([id, entries]) => {
      const system = systemById.get(id);
      return [
        h("h3", { class: "list-title clin-system-title", style: `--system:${system?.color ?? "#999"}` }, system?.ja ?? id, h("span", { class: "muted" }, ` ${entries.length}項目`)),
        h("ul", { class: "home-card look-list" }, ...entries.map((entry) => clinicalRow(entry, marks, false))),
      ];
    }));
  };

  ctx.panel.replaceChildren(h("div", { class: "home look clin" },
    h("div", { class: "tab-head" }, h("h2", {}, "臨床知識"), h("span", { class: "muted" }, `${clinicalCount}項目`)),
    h("p", { class: "home-note" }, "国家試験によく出る病気・症状・検査を、語ごとに1文で。押すと図鑑でその語を開きます。"),
    search, chips, list,
  ));
  show();
  if (startQuery && matchMedia("(hover: hover) and (pointer: fine)").matches) search.focus({ preventScroll: true });
}

/** 臨床知識の1行: 系統の色の点・語の名前（日本語と英語）・臨床項目の文（全部）・場所 */
export function clinicalRow({ term, text }: ClinicalEntry, marks: string[], where = true): HTMLElement {
  const system = systemById.get(term.system);
  const parent = term.of ? termById.get(term.of)?.ja : undefined;
  const place = [where ? system?.ja ?? "" : "", parent ? `${parent}の部位` : courseUnitOf(term.id)?.title ?? ""].filter(Boolean).join(" › ");
  return h("li", {}, h("a", { class: "look-row clin-row", href: `#/explore/${term.id}` },
    h("span", { class: "look-dot", style: `background:${system?.color ?? "#999"}`, "aria-hidden": "true" }),
    h("span", { class: "look-text" },
      h("span", { class: "look-ja" }, ...marked(term.ja, marks), h("span", { class: "look-en", lang: "en" }, term.en)),
      h("span", { class: "clin-text" }, ...marked(text, marks)),
      place ? h("span", { class: "look-where" }, place) : "",
    ),
  ));
}

/** text の中の、探した言葉に当たる所を <mark> に（表記をそろえても字数の変わらないときだけ） */
function marked(text: string, marks: string[]): (Node | string)[] {
  const folded = foldKeep(text);
  if (folded.length !== text.length) return [text];
  for (const mark of marks) {
    const at = mark ? folded.indexOf(mark) : -1;
    if (at >= 0) return [text.slice(0, at), h("mark", {}, text.slice(at, at + mark.length)), text.slice(at + mark.length)];
  }
  return [text];
}
