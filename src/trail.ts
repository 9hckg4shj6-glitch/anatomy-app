import type { Snap } from "./ui/place-memory";

/**
 * 通ってきた道（上の帯の「‹」で、来た所へ戻るため。docs/整理-2026-12-30.md・docs/元の項目へ戻る.md）。
 * 前は画面ごとに戻り先のタブを決めうちしていたので、調べる → 臓器の図 の「‹」が「学ぶ」になり、
 * 語 → 神経を切る と進むと元の語へ戻れなかった（ホーム画面のアプリにはブラウザの「戻る」も無い）。
 */
export interface Place {
  /** 画面の名前（"#/explore/femur" なら "explore"。調べるの系統のページは "look:system"） */
  key: string;
  hash: string;
  /** 戻るボタンの名前（「上腕二頭筋」「調べる」） */
  label: string;
  /** どの画面か（「図鑑」「臓器の図」）。通ってきた道の一覧に添える */
  kind?: string;
  /** 解いている途中の画面なら、その入口（途中の様子 state が無いときは、こちらへ戻す） */
  entry?: { key: string; hash: string; label: string };
  /** 離れたときのスクロールの位置（戻ったときに同じ所から続けられるように） */
  scroll?: number;
  /** 離れたときに開いていた欄と、押した所（src/ui/place-memory.ts） */
  snap?: Snap;
  /** 離れたときの途中の様子（何問目か・旅のどこか。画面が ctx.keep で渡す）。アプリを読み直すと消える */
  state?: unknown;
}

/** 覚えておく道の長さ */
const MAX = 20;

/** 途中の様子が無ければ戻り先にしない画面。戻ると始めからになるので、その前の画面へ戻す */
const PASSING = new Set(["learn", "review", "start"]);

/** 続けて解く画面どうし（レッスンの終わり → 復習 など）では、終えた画面を道に残さない */
const SOLVING = new Set(["learn", "review", "drill"]);

/** 途中の画面なら、その入口のアドレス（クイズ・演習・骨学の授業の途中へは戻さない） */
export function settledHash(hash: string): string {
  if (/^#\/drill\//.test(hash)) return "#/drill";
  if (/^#\/osteology\/(lesson|practice)\//.test(hash)) return "#/osteology";
  return hash.replace(/^(#\/(?:cut|embryo|pelvis|ecg))\/(?:quiz|drill)(?:\/.*)?$/, "$1");
}

/** 離れたあとも戻り先として残せる形に。残せなければ null */
function settle(place: Place): Place | null {
  if (place.state !== undefined) return place;
  if (PASSING.has(place.key)) return null;
  if (place.entry) return { ...place.entry, kind: place.kind };
  return { ...place, hash: settledHash(place.hash) };
}

/** 道の途中（終わりのほかの所）を残せる形にし、同じ所が続いたら1つにする */
function settleAll(places: Place[]): Place[] {
  const out: Place[] = [];
  for (const place of places) {
    const kept = settle(place);
    if (kept && out.at(-1)?.hash !== kept.hash) out.push(kept);
  }
  return out;
}

/**
 * 移り方。
 * - auto: ふつうの移動。通ってきた画面へ戻ったらそこまで縮め、同じ画面の中の移動（次のレッスンなど）は足さずに置きかえる
 * - follow: 同じ画面の中でも、項目から別の項目へ飛んだ（図鑑の語の「つながり」など）。元の項目を道に残す
 * - detour: 虫めがねで寄り道した。前に「調べる」を通っていても縮めず、今の項目を道に残す
 */
export type Move = "auto" | "follow" | "detour";

/** place へ移ったあとの道。root なら始めから */
export function visit(trail: Place[], place: Place, root: boolean, move: Move = "auto"): Place[] {
  if (root) return [place];
  const top = trail.at(-1);
  if (move !== "detour") {
    const back = trail.findLastIndex((item, i) => i < trail.length - 1 && item.hash === place.hash);
    if (back >= 0) return trail.slice(0, back + 1);
  }
  if (top && (top.hash === place.hash || (move === "auto" && top.key === place.key))) return [...trail.slice(0, -1), place];
  const kept = settleAll(top && SOLVING.has(place.key) && SOLVING.has(top.key) && top.key !== "drill" ? trail.slice(0, -1) : trail);
  if (kept.at(-1)?.hash === place.hash) return kept;
  const next = [...kept, place];
  return next.length > MAX ? [next[0], ...next.slice(next.length - MAX + 1)] : next;
}

const isText = (value: unknown): value is string => typeof value === "string";

/** 保存しておいた道（アプリを読み直したとき）。途中の様子は残らないので、解いている途中の画面は外す */
export function reviveTrail(raw: string | null): Place[] {
  let list: unknown;
  try {
    list = JSON.parse(raw ?? "[]");
  } catch {
    return [];
  }
  if (!Array.isArray(list)) return [];
  const places = list.filter((item): item is Place => !!item && isText(item.key) && isText(item.hash) && item.hash.startsWith("#/") && isText(item.label));
  const top = places.at(-1);
  return top ? [...settleAll(places.slice(0, -1)).filter((item) => item.hash !== top.hash), top] : [];
}

/** 保存する形（途中の様子は持たない） */
export const storeTrail = (trail: Place[]): string => JSON.stringify(trail.map(({ state: _state, ...place }) => place));
