import { h } from "../dom";
import type { AppContext } from "./context";
import { playRows } from "./study-hub";
import { tabIntro } from "./tab-intro";

/**
 * 遊ぶ（#/play）: 体の中を動かして・切って・進んで確かめる画面の入口。
 * 2026-12-04 にタブとして分け、2026-12-12 にタブを5つにしたときに学ぶの「しくみを体験」へ移したが、
 * 見つからないとの声で 2026-12-28 にタブを戻した（学ぶの一番下の「しくみを体験」にも同じものを並べる。playRows）。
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
    h("ul", { class: "home-card home-list ways" }, ...playRows()),
  ));
}
