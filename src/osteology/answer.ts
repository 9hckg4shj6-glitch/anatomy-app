import { pins } from "../content";
import { hitsPin, type Vec3 } from "../landmarks";
import { shuffle } from "../study";
import type { Check } from "./types";

/**
 * 骨学の学習の答え合わせ（画面から切り離した純粋な判定。tests/osteology-answer.test.ts）。
 * タップの当たり外れは通常の問題（src/ui/quiz.ts の名前→位置）と同じ hitsPin（ピンの範囲＋許す幅 TAP_TOLERANCE）で決める
 */

export type TapResult =
  /** 背景・骨の外（まちがいにしない） */
  | { kind: "none" }
  | { kind: "correct" }
  /** picked は押した所の部位（1つに決まるときだけ。境目・入れ子で決まらなければ null） */
  | { kind: "wrong"; picked: string | null };

/**
 * タップを判定する。bone はその骨の部品（右と左。ピンは右側にあり、左は折り返して比べる）。
 * 骨の外のタップは none。正解の範囲（通常の問題と同じ許す幅）の中を最優先する。
 * 外なら names（名前を言ってよい同じ骨の部位）のうち、押した所がその部位だと言い切れるものがちょうど1つのときだけ、その部位を押したとみなす。
 * 言い切れる＝許す幅なしでピンの範囲の中にあり、押した面の向き（normal）がピンの面の向きと大きく違わない（内積 0.7 より大。棘上窩と肩甲棘の後ろの面のように、
 * 点と半径だけでは境目で重なる部位を、別の部位だと断定しないため）。
 * facing（問題の facing）なら、正解にも面の向きを求める（ピンの向きと逆向きの面＝内積 0.2 以下は正解にしない。うすい板の裏の面）
 */
export function judgeTap(
  tap: { element: string; point: Vec3; normal?: Vec3 | null } | null,
  targetId: string,
  bone: string[],
  names: string[],
  facing = false,
): TapResult {
  if (!tap || !bone.includes(tap.element)) return { kind: "none" };
  // ピンは右側にあるので、左側（x > 0）のタップは向きも折り返して比べる
  const normal: Vec3 | null = tap.normal ? (tap.point[0] > 0 ? [-tap.normal[0], tap.normal[1], tap.normal[2]] : tap.normal) : null;
  const along = (id: string): number | null => {
    const n = pins[id]?.n;
    return n && normal ? n[0] * normal[0] + n[1] * normal[1] + n[2] * normal[2] : null;
  };
  const pin = pins[targetId];
  if (pin && hitsPin(tap.point, pin) && (!facing || (along(targetId) ?? 1) > 0.2)) return { kind: "correct" };
  const hits = names.filter((id) => id !== targetId && pins[id] && hitsPin(tap.point, pins[id], 0) && (along(id) ?? 1) > 0.7);
  return { kind: "wrong", picked: hits.length === 1 ? hits[0] : null };
}

/**
 * 骨1本・骨の集まりのタップを判定する（全身をめぐるレッスン。ピンではなく3Dの部品で決める）。
 * target はその語の部品（左右とも。どちらの側でも正解）。背景（element が null）は none。
 * まちがいなら、押した部品を含む骨の語（termsOf。細かい順）の初めのものを押した骨とする（「そこは尺骨です」）
 */
export function judgeBoneTap(element: string | null, target: string[], termsOf: string[]): TapResult {
  if (!element) return { kind: "none" };
  if (target.includes(element)) return { kind: "correct" };
  return { kind: "wrong", picked: termsOf[0] ?? null };
}

/** まちがえたときの説明（押した所が分かればその説明、分からなければ形を見直す一言） */
export function wrongText(check: Check, picked: string | null): string {
  return (picked && check.confusions?.[picked]) || check.generic;
}

/** 英語で答える・英語を見て答える問題か（日→英・英→日・英語の名前で問う名前→位置・位置→名前） */
export const usesEnglish = (check: Check): boolean => check.kind === "ja2en" || check.kind === "en2ja" || check.lang === "en";

/**
 * 英語の問題をまちがえたときの「日本語で確かめる」問題（位置と日本語の名前が結びついているか。講座の中にも残さない）。
 * 日→英・英→日は、光った所の名前を日本語で選ぶ問題に、英語の名前で問う名前→位置・位置→名前は日本語の名前で問う問題にする。
 * 英語を使わない問題は null
 */
export function japaneseCheck(check: Check): Check | null {
  if (!usesEnglish(check)) return null;
  const kind = check.kind === "point" ? "point" : "locate";
  const { lang: _lang, prompt: _prompt, ...rest } = check;
  return { ...rest, kind, ...(kind === "locate" ? { prompt: "光ったところの名前は？（日本語で）" } : {}) };
}

/** 名前を言ってよい部位（この問題のまちがいの説明がある部位と、授業の目印） */
export function nameable(check: Check, targetIds: string[]): string[] {
  return [...new Set([...Object.keys(check.confusions ?? {}), ...targetIds])].filter((id) => id !== check.targetId);
}

/** 選択肢の並び（毎回まぜる。位置で覚えないように） */
export function choiceOrder(check: Check, random: () => number = Math.random): string[] {
  return shuffle(check.choices ?? [], random);
}

/**
 * ヒントの段（形のヒント → 見やすい向き）。答えの場所は「見本を見る」。
 * 練習で別の向き（shownView）から出しているときだけ、授業で見た向き（check.view）へ戻すヒントがある
 */
export function hintSteps(check: Check, shownView: string): ("shape" | "view")[] {
  return shownView !== check.view ? ["shape", "view"] : ["shape"];
}
