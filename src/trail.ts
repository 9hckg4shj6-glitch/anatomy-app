/**
 * 通ってきた道（上の帯の「‹」で、来た所へ戻るため。docs/整理-2026-12-30.md）。
 * 前は画面ごとに戻り先のタブを決めうちしていたので、調べる → 臓器の図 の「‹」が「学ぶ」になり、
 * 語 → 神経を切る と進むと元の語へ戻れなかった（ホーム画面のアプリにはブラウザの「戻る」も無い）。
 */
export interface Place {
  /** 画面の名前（"#/explore/femur" なら "explore"。調べるの系統のページは "look:system"） */
  key: string;
  hash: string;
  /** 戻るボタンの名前（「上腕二頭筋」「調べる」） */
  label: string;
  /** 離れたときのスクロールの位置（戻ったときに同じ所から続けられるように） */
  scroll?: number;
}

/** 覚えておく道の長さ */
const MAX = 20;

/** 戻り先にしない画面。解いている間の画面で、戻ると始めからになるので、その前の画面へ戻す */
const PASSING = new Set(["learn", "review", "start"]);

/** 途中の画面なら、その入口のアドレス（クイズ・演習・骨学の授業の途中へは戻さない） */
export function settledHash(hash: string): string {
  if (/^#\/drill\//.test(hash)) return "#/drill";
  if (/^#\/osteology\/(lesson|practice)\//.test(hash)) return "#/osteology";
  return hash.replace(/^(#\/(?:cut|embryo|pelvis|ecg))\/(?:quiz|drill)(?:\/.*)?$/, "$1");
}

/**
 * place へ移ったあとの道。タブの一番上（root）では始めからにし、通ってきた画面へ戻ったらそこまで縮める。
 * 同じ画面の中の移動（図鑑で別の語、次のレッスンなど）は足さずに置きかえる
 */
export function visit(trail: Place[], place: Place, root: boolean): Place[] {
  if (root) return [place];
  const back = trail.findLastIndex((item, i) => i < trail.length - 1 && item.hash === place.hash);
  if (back >= 0) return trail.slice(0, back + 1);
  const top = trail.at(-1);
  if (top?.key === place.key) return [...trail.slice(0, -1), place];
  const kept = trail.filter((item, i) => i < trail.length - 1 || !PASSING.has(item.key));
  const last = kept.at(-1);
  if (last && last !== top && last.hash === place.hash) return kept;
  const next = [...kept.map((item, i) => (i === kept.length - 1 ? { ...item, hash: settledHash(item.hash) } : item)), place];
  return next.length > MAX ? [next[0], ...next.slice(next.length - MAX + 1)] : next;
}
