/**
 * 画面の明るさ（明るい・暗い・端末に合わせる）。2026-12-01 に足した（App Store 版を見すえて）。
 * 端末ごとの好みなので localStorage に置く（記録の書き出し・同期には含めない）。
 * 開いた瞬間に白く光らないよう、index.html の小さなスクリプトが CSS より先に同じ規則で <html data-theme> を決める。
 * 色そのものは styles.css の :root と :root[data-theme="dark"] の変数。
 */
export type ThemeChoice = "auto" | "light" | "dark";

const KEY = "anatomy-theme";
const media = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null;

/** 上の帯の色（iOS のステータスバー・Android のアドレスバー）。styles.css の --surface と同じ */
const BAR_COLOR = { light: "#fffdf8", dark: "#1c1b19" } as const;

export function themeChoice(): ThemeChoice {
  try {
    const value = localStorage.getItem(KEY);
    return value === "light" || value === "dark" ? value : "auto";
  } catch {
    return "auto";
  }
}

export const isDark = (): boolean => document.documentElement.dataset.theme === "dark";

export function applyTheme(): void {
  const choice = themeChoice();
  const dark = choice === "dark" || (choice === "auto" && !!media?.matches);
  const root = document.documentElement;
  const before = root.dataset.theme;
  root.dataset.theme = dark ? "dark" : "light";
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", BAR_COLOR[dark ? "dark" : "light"]);
  // 色を JS で描く所（グラフなど）が描き直せるように
  if (before !== root.dataset.theme) window.dispatchEvent(new CustomEvent("anatomy:theme"));
}

export function setThemeChoice(choice: ThemeChoice): void {
  try {
    if (choice === "auto") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, choice);
  } catch {
    // 保存できなくても、今開いている間は切りかえる
  }
  applyTheme();
}

/** 起動したときに1回。端末の設定が変わったら（夜に自動で暗くなるなど）「端末に合わせる」のときだけ追う */
export function watchTheme(): void {
  applyTheme();
  media?.addEventListener("change", () => {
    if (themeChoice() === "auto") applyTheme();
  });
}

/** 起動画面（index.html の #splash）を消す。最初の画面を描き終えたときと、3Dを始められなかったときに呼ぶ */
export function hideSplash(): void {
  const splash = document.getElementById("splash");
  if (!splash || splash.classList.contains("leaving")) return;
  splash.classList.add("leaving");
  const remove = () => splash.remove();
  splash.addEventListener("transitionend", remove, { once: true });
  // 動きを減らす設定（transition が無い）や、タブが裏にあって transitionend が来ないときも消す
  setTimeout(remove, 600);
}
