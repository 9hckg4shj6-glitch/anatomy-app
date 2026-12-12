import { h } from "../dom";
import type { AppContext } from "./context";
import { playRows } from "./study-hub";

/**
 * しくみを体験（#/play）: 体の中を動かして・切って・進んで確かめる画面の一覧。
 * 2026-12-04 に「遊ぶ」のタブとして分け、2026-12-12 にタブを5つにしたときに学ぶの中へ移して名前を変えた
 * （学ぶの一番下にも同じ3つを並べる。このページは前のリンクと使い方から開く）。
 * 中の画面はそれぞれ別のファイル（開いたときに読む）なので、ここでは読まない
 */
export async function playHub(ctx: AppContext): Promise<void> {
  ctx.fold(true);
  ctx.hint("");
  void ctx.viewer.show({ systems: ["skeletal"], body: true });
  ctx.viewer.highlight([]);
  ctx.viewer.overview();
  ctx.panel.replaceChildren(h("div", { class: "home" },
    h("div", { class: "tab-head" }, h("h2", {}, "しくみを体験")),
    h("p", { class: "muted" }, "体の中を進む・神経を切る・模型を動かして、はたらきを確かめます。"),
    h("ul", { class: "home-card home-list" }, ...playRows()),
  ));
}
