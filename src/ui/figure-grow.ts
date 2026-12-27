/**
 * 画面のつなぎ: 押した平面図の小さな絵が、そのまま3Dの所の大きな図になる（docs/使えそうな素材とUI.md 4章）。
 * 図の帯・すべての図・探した結果・図鑑の「この語が載っている図」で同じ。
 *
 * View Transitions ではなく自前で動かす。開いた先の図は読み込みのあとに出るので、View Transitions では待つ間に画面
 * （回っている3D・読み込みの表示）がまるごと止まる。小さな絵の写しを1枚だけ動かすので、3Dの枠は動かず、どのブラウザでも同じ。
 * 動きを減らす設定の端末では何もしない（今までどおり切り替わる）
 */
const MOVE_MS = 380;
/** 図がこの時間のうちに出なければやめる（回線が遅いとき。小さな絵が宙に残らないように） */
const WAIT_MS = 2500;
/** 小さな絵の余白（scripts/organ-thumbs.mjs: 幅 240 のうち左右に 6） */
const THUMB_EDGE = 6 / 240;

export interface Box { left: number; top: number; width: number; height: number }

/**
 * 小さな絵（3:2）を、大きな図の中に同じ絵柄が重なる大きさで置く位置。小さな絵は図の余白を詰めて枠に収めたものなので、
 * 余白の分だけずれることがある（そのあと大きな図へ溶けて入れ替わる）
 */
export function thumbTarget(image: Box): Box {
  const inner = 1 - THUMB_EDGE * 2;
  const aspect = 3 / 2;
  const scale = image.width / image.height > aspect ? image.width : image.height * aspect;
  const width = scale / inner, height = width / aspect;
  return { left: image.left + (image.width - width) / 2, top: image.top + (image.height - height) / 2, width, height };
}

/** from の箱を to に重ねる transform（左上を基準に） */
export function growTransform(from: Box, to: Box): string {
  return `translate(${(to.left - from.left).toFixed(1)}px, ${(to.top - from.top).toFixed(1)}px) scale(${(to.width / from.width).toFixed(4)}, ${(to.height / from.height).toFixed(4)})`;
}

let cancel: (() => void) | null = null;

function grow(img: HTMLImageElement, stage: HTMLElement): void {
  cancel?.();
  const rect = img.getBoundingClientRect();
  if (!rect.width || !img.naturalWidth) return;
  const before = stage.querySelector(".plate-image");
  const from: Box = { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
  const copy = document.createElement("img");
  copy.src = img.currentSrc || img.src;
  copy.alt = "";
  copy.setAttribute("aria-hidden", "true");
  copy.className = "figure-grow";
  Object.assign(copy.style, { left: `${from.left}px`, top: `${from.top}px`, width: `${from.width}px`, height: `${from.height}px` });
  document.body.append(copy);
  let ended = false;
  const end = () => {
    if (ended) return;
    ended = true;
    observer.disconnect();
    window.clearTimeout(timer);
    window.removeEventListener("pointerdown", end);
    copy.remove();
    if (cancel === end) cancel = null;
  };
  cancel = end;
  const timer = window.setTimeout(end, WAIT_MS);
  const observer = new MutationObserver(() => {
    const image = stage.querySelector<HTMLImageElement>("img.plate-image");
    if (!image || image === before) return;
    const box = image.getBoundingClientRect();
    if (!box.width) return;
    observer.disconnect();
    // 小さな絵の余白（図より広い所）は動きながら切り落とす。図の外の欄やタブにかからないように
    const target = thumbTarget(box);
    const cut = (outer: number, inner: number) => `${Math.max(0, (1 - inner / outer) * 50).toFixed(2)}%`;
    const clip = `inset(${cut(target.height, box.height)} ${cut(target.width, box.width)} round 2px)`;
    const move = copy.animate([{ transform: "none", clipPath: "inset(0% 0% round 2px)" }, { transform: growTransform(from, target), clipPath: clip, offset: 1 }],
      { duration: MOVE_MS, easing: "cubic-bezier(0.32, 0.72, 0, 1)", fill: "forwards" });
    const ready = image.complete ? Promise.resolve() : image.decode().catch(() => undefined);
    void Promise.all([move.finished, ready]).then(() => copy.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, fill: "forwards" }).finished).then(end, end);
  });
  observer.observe(stage, { childList: true, subtree: true });
  // 動いている間に次の所を押したら、すぐ片づける（押した所の邪魔をしない）
  window.addEventListener("pointerdown", end);
}

/** 起動したときに1回だけ呼ぶ（src/main.ts）。平面図の札（href が臓器の図の1枚）を押したときだけ働く */
export function watchFigureLinks(stage: HTMLElement): void {
  document.addEventListener("click", (event) => {
    if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const link = (event.target as Element | null)?.closest?.<HTMLAnchorElement>('a[href^="#/organs/"]');
    const img = link?.querySelector<HTMLImageElement>(".fig-thumb img");
    // 臓器の札（#/organs/<臓器>）は立体を開くので、図の札（#/organs/<臓器>/<図>…）だけ
    if (!link || !img || link.classList.contains("on") || !/^#\/organs\/[^/]+\/(?!3d(\/|$))[^/]+/.test(link.getAttribute("href") ?? "")) return;
    grow(img, stage);
  });
}
