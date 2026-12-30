import { h } from "../dom";
import type { Place } from "../trail";

/**
 * 元の項目へ戻る道（docs/元の項目へ戻る.md）。
 * - 上の帯の「‹」: 1つ前の画面へ（src/main.ts の showCrumbs）
 * - その右の「道」のボタン: 2つ以上前まであるとき、通ってきた道の一覧を開く。どこへでも1回で戻れる
 * - ページの終わりの「‹ ○○に戻る」: 読み終えた所から、上へ送り直さずに戻れる
 */

/** 戻る。履歴を置きかえるので、iPhone の端からのスワイプやブラウザの「戻る」で、いま離れた画面へ行きつ戻りつしない */
export function goBack(hash: string): void {
  location.replace(hash);
}

/** 戻るリンク（新しいタブで開くなどの操作はブラウザにまかせる） */
export function onBackClick(event: Event): void {
  const mouse = event as MouseEvent;
  if (mouse.metaKey || mouse.ctrlKey || mouse.shiftKey || mouse.button) return;
  event.preventDefault();
  goBack((event.currentTarget as HTMLAnchorElement).getAttribute("href")!);
}

/** どの画面かの札。名前と同じ（「調べる」「演習」）なら出さない */
const kindOf = (place: Place) => (place.kind && place.kind !== place.label ? h("small", {}, place.kind) : "");

const dialog = () => document.querySelector<HTMLDialogElement>("dialog.trail-list");

/** 通ってきた道の一覧。上から、はじめ → 今。押すとそこへ戻る */
export function openTrail(trail: Place[]): void {
  dialog()?.remove();
  const last = trail.length - 1;
  const box: HTMLDialogElement = h("dialog", { class: "key-help trail-list", "aria-label": "通ってきた道", onClose: () => box.remove() },
    h("h2", {}, "通ってきた道"),
    h("ol", {}, ...trail.map((place, i) => h("li", {}, i === last
      ? h("span", { class: "trail-row", "aria-current": "page" }, h("b", {}, place.label), kindOf(place), h("span", { class: "trail-here" }, "今ここ"))
      : h("a", { class: "trail-row", href: place.hash, onClick: (event: Event) => { box.close(); onBackClick(event); } }, h("b", {}, place.label), kindOf(place))))),
    h("form", { method: "dialog" }, h("button", { class: "ghost-button" }, "閉じる")),
  );
  // 外側を押しても閉じる
  box.addEventListener("click", (event) => {
    if (event.target === box) box.close();
  });
  document.body.append(box);
  box.showModal();
}

export const closeTrail = (): void => dialog()?.close();

/** 戻れる項目（タブの一番上は除く）のうち、いちばん近いものと、はじめのもの（同じなら無い） */
export function itemsBefore(trail: Place[], isRoot: (place: Place) => boolean): { from?: Place; origin?: Place } {
  const items = trail.slice(0, -1).filter((place) => !isRoot(place));
  return { from: items.at(-1), origin: items.length > 1 && items[0].hash !== items.at(-1)!.hash ? items[0] : undefined };
}

/**
 * ページの終わりの「‹ ○○に戻る」。項目から飛んできたときだけ（一覧から開いただけなら上の「‹」で足りる）。
 * 虫めがねで調べ直して来たとき（上の「‹」は「調べる」）も、元の項目へ1回で戻れる
 */
export function returnRow(trail: Place[], isRoot: (place: Place) => boolean): HTMLElement | null {
  const { from, origin } = itemsBefore(trail, isRoot);
  if (!from) return null;
  return h("nav", { class: "return-row", "aria-label": "元の項目へ戻る" },
    h("a", { class: "return-main", href: from.hash, onClick: onBackClick }, h("span", { class: "return-arrow", "aria-hidden": "true" }, "‹"), h("b", {}, from.label), h("span", {}, "に戻る")),
    origin ? h("a", { class: "return-origin", href: origin.hash, onClick: onBackClick }, `はじめに見ていた「${origin.label}」へ`) : "",
  );
}
