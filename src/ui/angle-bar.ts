import type { Term } from "../content";
import { h } from "../dom";
import { preferences } from "../settings";
import { termAngles, tourOrder, type AngleKey, type TermAngle } from "../term-angles";
import type { AppContext } from "./context";

/** 順に見せるときに、1つの向きで止まる時間（カメラが移る時間を含む。ms） */
const HOLD = 1700;

let current: { element: HTMLElement; stop: () => void } | null = null;

/** 3Dの上に出した向きのボタンを片づけ、順に見せるのも止める */
export function clearAngles(): void {
  current?.stop();
  current?.element.remove();
  current = null;
}

function turnTo(ctx: AppContext, term: Term, angle: TermAngle): void {
  if (angle.frame) ctx.viewer.closeIn(angle.frame.center, angle.frame.radius, true, angle.from);
  else ctx.viewer.focus(term.id, 3.2, true, undefined, angle.from);
}

const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** 向きのボタンの列。押した向きに印を付ける。図で示す語などでは null */
export function angleChips(ctx: AppContext, term: Term, onTurn?: () => void): HTMLElement | null {
  const angles = termAngles(term, ctx.index);
  if (!angles.length) return null;
  const bar = h("div", { class: "angle-bar", role: "group", "aria-label": "見る向き" }, ...angles.map((angle) => h("button", {
    class: "chip", type: "button", "data-angle": angle.key, "aria-pressed": "false",
    onClick: () => {
      onTurn?.();
      turnTo(ctx, term, angle);
      markAngle(bar, angle.key);
    },
  }, angle.label)));
  return bar;
}

function markAngle(bar: HTMLElement, key: AngleKey | null): void {
  for (const chip of bar.querySelectorAll<HTMLElement>("[data-angle]")) {
    const on = chip.dataset.angle === key;
    chip.classList.toggle("on", on);
    chip.setAttribute("aria-pressed", String(on));
  }
}

/**
 * 3Dの下に「前から・横から・見やすい向き」を出す（レッスン・復習・演習。ctx.tools の中）。押すとカメラが体のまわりを滑って移る。
 * 指で回すのは今までどおりで、回したら印を消す。onTurn は向きを変える前に呼ぶ（まわりを半透明にして、隠れた所も見えるように）。
 * tour なら、前 → 横 → 見やすい向きの順に自動で見せる。3Dに触れる・ボタンを押す・画面を進めると止まる。
 * 設定で切ったときと、動きを減らす設定の端末では、初めから見やすい向きにする。出せない語（図で示す語など）では false
 */
export function angleBar(ctx: AppContext, term: Term, options: { tour?: boolean; onTurn?: () => void } = {}): boolean {
  clearAngles();
  const angles = termAngles(term, ctx.index);
  const bar = angleChips(ctx, term, options.onTurn);
  if (!bar) return false;
  let timer = 0;
  const stop = () => window.clearTimeout(timer);
  const byKey = (key: AngleKey) => angles.find((angle) => angle.key === key)!;
  const go = (key: AngleKey) => {
    turnTo(ctx, term, byKey(key));
    markAngle(bar, key);
  };
  bar.addEventListener("click", stop, true);
  ctx.tools.append(bar);
  const stage = ctx.tools.parentElement;
  const touched = (event: Event) => {
    if (bar.contains(event.target as Node)) return;
    stop();
    markAngle(bar, null);
  };
  stage?.addEventListener("pointerdown", touched);
  stage?.addEventListener("wheel", touched, { passive: true });
  current = {
    element: bar,
    stop: () => {
      stop();
      stage?.removeEventListener("pointerdown", touched);
      stage?.removeEventListener("wheel", touched);
    },
  };
  ctx.signal.addEventListener("abort", clearAngles, { once: true });
  if (options.tour) {
    const order = tourOrder(term, angles);
    if (!preferences.angleTour || reduced()) go(order.at(-1)!);
    else {
      let i = 0;
      const step = () => {
        go(order[i]);
        if (++i < order.length) timer = window.setTimeout(step, HOLD);
      };
      step();
    }
  }
  return true;
}
