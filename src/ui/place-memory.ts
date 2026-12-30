/**
 * 画面を離れるときの見え方を覚え、戻ったときに元どおりにする（docs/元の項目へ戻る.md）。
 * 画面は戻るたびに作り直すので、開いていた欄（details）・スクロールの位置・押した所を、見出しの文字で探して戻す
 */

/** 押したボタン・リンク（同じ文字のものが並ぶことがあるので、何番目かも） */
export interface Pressed {
  tag: string;
  href: string;
  text: string;
  nth: number;
}

export interface Snap {
  /** 欄（details）の見出しと、開いていたか */
  open: [key: string, open: boolean][];
  pressed?: Pressed;
}

const textOf = (element: Element) => (element.textContent ?? "").trim().slice(0, 80);

const matching = (root: Element, tag: string, href: string, text: string) =>
  [...root.querySelectorAll<HTMLElement>(tag)].filter((item) => (item.getAttribute("href") ?? "") === href && textOf(item) === text);

/** 押したもの（欄の中のボタン・リンク）。欄の外なら undefined */
export function pressedIn(root: Element, target: EventTarget | null): Pressed | undefined {
  const hit = target instanceof Element ? target.closest<HTMLElement>("a, button") : null;
  if (!hit || !root.contains(hit)) return undefined;
  const [tag, href, text] = [hit.tagName.toLowerCase(), hit.getAttribute("href") ?? "", textOf(hit)];
  return { tag, href, text, nth: Math.max(0, matching(root, tag, href, text).indexOf(hit)) };
}

/** 欄の見出しと、同じ見出しの中で何番目か。図鑑の系統のフォルダー（.folder・.subfolder）は、開いたものを図鑑が自分で覚えている */
function boxes(root: Element): [string, HTMLDetailsElement][] {
  const seen = new Map<string, number>();
  return [...root.querySelectorAll<HTMLDetailsElement>("details:not(.folder, .subfolder)")].map((box) => {
    const title = textOf(box.querySelector("summary") ?? box);
    const nth = seen.get(title) ?? 0;
    seen.set(title, nth + 1);
    return [`${title}#${nth}`, box];
  });
}

export function takeSnap(root: Element, pressed?: Pressed): Snap {
  return { open: boxes(root).map(([key, box]) => [key, box.open]), pressed };
}

/** 覚えておいた欄を開き直す（閉じていたものは閉じる） */
export function reopen(root: Element, snap: Snap): void {
  const saved = new Map(snap.open);
  for (const [key, box] of boxes(root)) {
    const open = saved.get(key);
    if (open !== undefined && open !== box.open) box.open = open;
  }
}

export const findPressed = (root: Element, pressed: Pressed): HTMLElement | undefined =>
  matching(root, pressed.tag, pressed.href, pressed.text)[pressed.nth];

/** 中身があとから届く画面（語の一覧・図）のために、少し待って位置を合わせ直す間（ミリ秒） */
const RETRIES = [0, 120, 400, 1000];

/**
 * 戻った画面を、離れたときの見え方にする: 欄を開き直し、同じ位置まで送り、押した所に少しの間だけ色を付ける。
 * 途中で自分で動かしたら（指・ホイール・キー）、そこでやめる
 */
export function restorePlace(root: HTMLElement, place: { scroll?: number; snap?: Snap }, signal: AbortSignal): void {
  const { scroll = 0, snap } = place;
  const stop = new AbortController();
  signal.addEventListener("abort", () => stop.abort(), { once: true, signal: stop.signal });
  for (const type of ["pointerdown", "wheel", "keydown"]) window.addEventListener(type, () => stop.abort(), { once: true, passive: true, signal: stop.signal });
  let marked = false;
  const step = (i: number) => {
    if (stop.signal.aborted) return;
    if (snap) reopen(root, snap);
    root.scrollTop = scroll;
    window.scrollTo(0, scroll);
    const from = snap?.pressed && !marked ? findPressed(root, snap.pressed) : undefined;
    if (from && from.getClientRects().length) {
      marked = true;
      // 3Dや下のタブに隠れていたら、見える所（タブのすぐ上。styles.css の scroll-margin）まで送る
      const box = from.getBoundingClientRect();
      const front = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      if (!front || !(from.contains(front) || front.contains(from))) from.scrollIntoView({ block: "end" });
      from.classList.add("came-from");
      setTimeout(() => from.classList.remove("came-from"), 2600);
    }
    const reached = Math.max(root.scrollTop, window.scrollY) >= scroll - 2;
    if (i + 1 < RETRIES.length && !(reached && (marked || !snap?.pressed))) setTimeout(() => step(i + 1), RETRIES[i + 1] - RETRIES[i]);
    else stop.abort();
  };
  step(0);
}
