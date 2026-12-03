import { h, type Child } from "../dom";
import { segmented } from "./settings-kit";

/**
 * 心電図の画面の「やさしく｜くわしく」（docs/心電図の作り直し.md）。
 * やさしく は大事な1つだけ、くわしく は今までの中身をみな出す。画面を作り直さずに切り替えられるよう、
 * くわしく だけのものは .ecg-detail-only、やさしく だけのものは .ecg-easy-only の箱に入れ、外枠の class で隠す
 */

export type EcgLevel = "easy" | "detail";

const KEY = "ecg-level";

export function ecgLevel(): EcgLevel {
  try {
    return localStorage.getItem(KEY) === "detail" ? "detail" : "easy";
  } catch {
    return "easy";
  }
}

function saveLevel(level: EcgLevel): void {
  try {
    localStorage.setItem(KEY, level);
  } catch {
    // 保存できなくても、開いている間は選んだとおりに見せる
  }
}

export interface LevelScreen {
  /** 欄の外枠（中身はここへ） */
  root: HTMLElement;
  /** 見出しの下に置く切り替え */
  switcher: HTMLElement;
  level: () => EcgLevel;
}

export function levelScreen(onChange?: (level: EcgLevel) => void): LevelScreen {
  let level = ecgLevel();
  const root = h("div", { class: `ecg-screen ecg-level-${level}` });
  const note = h("p", { class: "ecg-level-note" });
  const describe = () => {
    note.textContent = level === "easy" ? "大事な所だけを出しています。" : "12誘導・計測値・見方の切り替えなども出しています。";
  };
  describe();
  const switcher = h("div", { class: "ecg-level" },
    segmented<EcgLevel>("見せ方", [{ value: "easy", label: "やさしく" }, { value: "detail", label: "くわしく" }], level, (value) => {
      level = value;
      saveLevel(value);
      root.classList.toggle("ecg-level-easy", value === "easy");
      root.classList.toggle("ecg-level-detail", value === "detail");
      describe();
      onChange?.(value);
    }),
    note,
  );
  return { root, switcher, level: () => level };
}

/** くわしく だけで出す */
export function detailOnly(...children: Child[]): HTMLElement {
  return h("div", { class: "ecg-detail-only" }, ...children);
}

/** やさしく だけで出す */
export function easyOnly(...children: Child[]): HTMLElement {
  return h("div", { class: "ecg-easy-only" }, ...children);
}
