import { h } from "../dom";
import type { AppContext } from "./context";
import { itemRow } from "./study-hub";
import { tabIntro } from "./tab-intro";

/**
 * 遊ぶ（#/play）: 体の中を動かして・切って・進んで確かめる画面の入口。
 * 2026-12-04 に学ぶ（神経を切る・からだの旅）と調べる（動きの図鑑）から分けて、タブ（iPad・PC は左の帯）に足した。
 * 中の画面はそれぞれ別のファイル（開いたときに読む）なので、ここでは読まない
 */
export async function playHub(ctx: AppContext): Promise<void> {
  ctx.fold(true);
  ctx.hint("");
  void ctx.viewer.show({ systems: ["skeletal"], body: true });
  ctx.viewer.highlight([]);
  ctx.viewer.overview();
  const intro = await tabIntro("play");
  if (ctx.signal.aborted) return;
  ctx.panel.replaceChildren(h("div", { class: "home" },
    h("div", { class: "tab-head" }, h("h2", {}, "遊ぶ")),
    intro,
    h("ul", { class: "home-card home-list" },
      itemRow("#/journey", "journey", "#c2493a", "からだの旅", "血液の1滴・食べ物・痛みの信号になって、からだの中を進む。クイズで進むこともできる"),
      itemRow("#/cut", "cut", "#b8862b", "神経を切る", "神経を1本切ると、止まる筋が灰色に。下垂手・猿手などの形と、症状から神経を当てる問い"),
      itemRow("#/motions", "motion", "#7a4fb5", "動きの図鑑", "呼吸・心臓・循環・胎児循環・嚥下・筋の収縮・関節と筋の動き（歩行も）を、模型を動かして"),
    ),
  ));
}
