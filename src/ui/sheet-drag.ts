/**
 * 下から出るシート（dialog.sheet）を、つまみと題の行（.sheet-head）を指で下げて閉じる（2026-12-15、docs/デザインの土台.md）。
 * emilkowalski/vaul と同じ考え方:
 * - 指に合わせて transform を直に動かす（CSS の変数を変えると、中の部品が全部計算し直しになって重い）
 * - 上へは抵抗をつけて少しだけ動く
 * - 離したとき、下げた距離をかかった時間で割った速さが 0.4px/ms より速い（はじいた）か、高さの 1/4 より下げたら閉じる。
 *   最後に上へ戻していたら閉じない。それ以外は元へ戻る（vaul の VELOCITY_THRESHOLD・CLOSE_THRESHOLD と同じ値）
 * - 戻る・閉じる動きは iOS のシートと同じ曲線（--ease-sheet）。閉じる方を短く
 * スマホの幅（759px まで）だけ。PC・iPad の広い画面では画面の中央に出るので使わない。動きを減らす設定では動かさずに閉じる
 */
const EASE_SHEET = "cubic-bezier(0.32, 0.72, 0, 1)";
const FLICK = 0.4;
const CLOSE_PART = 0.25;

export function sheetDrag(dialog: HTMLDialogElement, close: () => void): void {
  const handle = dialog.querySelector<HTMLElement>(".sheet-head");
  if (!handle || !matchMedia("(max-width: 759px)").matches) return;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let pointer: number | undefined;
  let startY = 0;
  let startT = 0;
  let lastY = 0;
  let lastT = 0;
  let velocity = 0;
  let moved = false;

  const offsetFor = (dy: number) => (dy >= 0 ? dy : -8 * (1 - Math.exp(dy / 40)));
  const settle = (to: number, after?: () => void) => {
    dialog.classList.remove("is-dragging");
    if (reduced) {
      dialog.style.transform = "";
      after?.();
      return;
    }
    const from = dialog.style.transform || "translateY(0px)";
    const animation = dialog.animate([{ transform: from }, { transform: `translateY(${to}px)` }], { duration: after ? 220 : 380, easing: EASE_SHEET, fill: "forwards" });
    animation.onfinish = () => {
      if (after) after();
      else {
        dialog.style.transform = "";
        animation.cancel();
      }
    };
  };

  handle.addEventListener("pointerdown", (event) => {
    // 「閉じる」などのボタンは押すだけ。2本目の指は使わない
    if (pointer !== undefined || (event.target as Element).closest("button, a, input")) return;
    pointer = event.pointerId;
    startY = lastY = event.clientY;
    startT = lastT = event.timeStamp;
    velocity = 0;
    moved = false;
  });
  handle.addEventListener("pointermove", (event) => {
    if (event.pointerId !== pointer) return;
    const dy = event.clientY - startY;
    if (!moved) {
      if (Math.abs(dy) < 4) return;
      moved = true;
      handle.setPointerCapture(event.pointerId);
      dialog.classList.add("is-dragging");
      dialog.getAnimations().forEach((animation) => animation.cancel());
    }
    const dt = Math.max(1, event.timeStamp - lastT);
    velocity = (event.clientY - lastY) / dt;
    lastY = event.clientY;
    lastT = event.timeStamp;
    dialog.style.transform = `translateY(${offsetFor(dy)}px)`;
  });
  const release = (event: PointerEvent) => {
    if (event.pointerId !== pointer) return;
    pointer = undefined;
    if (!moved) return;
    const dy = event.clientY - startY;
    const height = dialog.getBoundingClientRect().height;
    const speed = dy / Math.max(1, event.timeStamp - startT);
    if (event.type === "pointerup" && dy > 0 && velocity >= 0 && (speed > FLICK || dy > height * CLOSE_PART)) settle(height, close);
    else settle(0);
  };
  handle.addEventListener("pointerup", release);
  handle.addEventListener("pointercancel", release);
}
