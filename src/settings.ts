import { db, DEFAULT_STAMP, nowIso, type Facet } from "./db";
import { BASIC_FACETS, TERM_FACETS } from "./study";
import { isPurpose, type Purpose } from "./purposes";

/** 設定の画面（#/settings）で変えられる設定。db.settings に1つずつ保存し、起動したときに読む */
export interface Preferences {
  /**
   * 初心者モード（beginner）は初心者コース（content/beginner.json の約480語）と短い「覚えること」だけ、
   * 標準モード（standard）は必修と基礎の語（level 1・2）、詳細モード（detail）は全部の語と詳しい説明（src/course.ts）。
   * 保存が無ければ、まだ何も学んでいない人は初心者モード
   */
  mode: "beginner" | "standard" | "detail";
  /**
   * はじめに選ぶコース（#/start。docs/普段使い.md）。basic＝はじめての解剖（初心者モード）、standard＝標準（標準モード。docs/学びやすさ.md）、
   * free＝すべての語を授業に合わせて自分で選ぶ（詳細モード）。
   * 骨学試験の対策（exam）は 2026-11-17 にやめた。選んでいた人は起動したときに free へ移す（loadPreferences）。空ならまだ選んでいない（今までの人は mode から決まる。courseOf）
   */
  course: "" | "basic" | "standard" | "free";
  /**
   * 使う目的（はじめにの3枚目と、使い方・設定で選ぶ。src/purposes.ts）。コースのおすすめ・「あなたの使い方」・使い方のページの並びに使う。
   * 2026-11-18 に、学び方を使う時が来るまで隠す設定（showAllWays）をやめて、学ぶにはいつも全部の学び方を出すようにした
   */
  purposes: Purpose[];
  /** レッスン・図鑑・答え合わせで英語の発音を自動で鳴らす（🔊を押せばいつでも鳴る） */
  autoSpeak: boolean;
  /** 1日に新しく始める問い方の数（4つの問い方を別々に数える） */
  newPerDay: number;
  /** 正解したら1.5秒で次の問題へ進む（まちがえたときは自分で「次へ」） */
  autoNext: boolean;
  /** 復習の1回の区切り（0 は全部）。復習を始めるときに選んだものを覚える */
  reviewSize: number;
  /** 説明の欄の文字の大きさ（3Dはそのまま） */
  textSize: "small" | "medium" | "large";
  /** 骨学試験の日（"2027-02-04" の形。空なら決めていない）。ホームに残りの日数と1日の目安を出す */
  examDate: string;
  /** 最後に記録を書き出した日時（空ならまだ）。しばらく書き出していなければホームで知らせる */
  lastBackupAt: string;
  /** 学ぶ問い方（語の問い方。study.ts の TERM_FACETS から）。外した問い方は新しく始めず、復習にも出さない（記録は残る） */
  studyFacets: Facet[];
  /** レッスンの確認テストで出す問い方（基本の4つから。レッスンの始めに選んだものを覚える） */
  lessonFacets: Facet[];
  /** 3Dの右上に向きの目印（小さな人と上・下・前・後・右・左）を出す。骨や臓器だけを見るときに前後左右が分かるように */
  compass: boolean;
  /**
   * レッスンで語を見せるとき、前 → 横 → 見やすい向きの順に自動で回して見せる（src/term-angles.ts）。
   * 切っていても、3Dの下の「前から・横から・見やすい向き」はいつでも押せる
   */
  angleTour: boolean;
  /** 説明の中の解剖の語に英語を（）で添える（「脊柱（vertebral column）は…」）。ふだんは日本語だけ（src/en-notes.ts） */
  enNotes: boolean;
  /**
   * 3Dの体（男性・女性）。強調する語が片方の性の形だけ（前立腺・子宮など）なら、その語の間はその体になる（src/viewer.ts の sceneSex）。
   * 女性の骨盤の器官・乳房・女性の体の皮膚は HRA の形（content/sex.json）
   */
  body: "male" | "female";
}

export const NEW_PER_DAY_OPTIONS = [10, 20, 30, 40];
export const REVIEW_SIZE_OPTIONS = [10, 20, 0];
export const TEXT_SIZES: Record<Preferences["textSize"], { label: string; zoom: number }> = {
  small: { label: "小", zoom: 0.9 },
  medium: { label: "中", zoom: 1 },
  large: { label: "大", zoom: 1.15 },
};

/**
 * はじめて使う人の学ぶ問い方（docs/学びやすさ.md の案5）: 位置→名前・名前→位置・日本語→英語の3つ。
 * 英語→日本語・筋の起始停止など・通るもの・向き・ホルモンは、コース「すべての語」を選んだときか、設定で足したとき
 */
export const FIRST_FACETS: Facet[] = ["locate", "point", "ja2en"];

export const preferences: Preferences = {
  mode: "detail", course: "", purposes: [], autoSpeak: true, newPerDay: 20, autoNext: false, reviewSize: 20, textSize: "medium", examDate: "", lastBackupAt: "",
  studyFacets: [...FIRST_FACETS], lessonFacets: ["locate", "point"], compass: true, angleTour: true, enNotes: false, body: "male",
};

/** 学ぶ問い方を保存したときにあった問い方を覚えておく設定のキー。あとから増えた問い方（向き・ホルモン）を学ぶ側に入れるため */
const SEEN_FACETS = "seenFacets";
/** 初めの問い方を3つにした版で、今まで使っていた人の問い方を確かめたか（docs/学びやすさ.md の案5） */
const FIRST_FACETS_CHECKED = "firstFacetsChecked";
/** SEEN_FACETS を覚え始める前からあった問い方 */
const OLD_FACETS: Facet[] = TERM_FACETS.filter((facet) => facet !== "relation" && facet !== "hormone");

/** 問い方の並び。基本の問い方を1つは含む（どれも外すと何も学べないので） */
const facetList = (allowed: Facet[]) => (value: unknown): value is Facet[] =>
  Array.isArray(value) && value.every((facet) => allowed.includes(facet)) && value.some((facet) => BASIC_FACETS.includes(facet));

const valid: { [K in keyof Preferences]: (value: unknown) => value is Preferences[K] } = {
  mode: (value): value is Preferences["mode"] => value === "beginner" || value === "standard" || value === "detail",
  course: (value): value is Preferences["course"] => value === "" || value === "basic" || value === "standard" || value === "free",
  purposes: (value): value is Purpose[] => Array.isArray(value) && value.every(isPurpose),
  autoSpeak: (value): value is boolean => typeof value === "boolean",
  newPerDay: (value): value is number => typeof value === "number" && NEW_PER_DAY_OPTIONS.includes(value),
  autoNext: (value): value is boolean => typeof value === "boolean",
  reviewSize: (value): value is number => typeof value === "number" && REVIEW_SIZE_OPTIONS.includes(value),
  textSize: (value): value is Preferences["textSize"] => typeof value === "string" && value in TEXT_SIZES,
  examDate: (value): value is string => typeof value === "string" && (value === "" || /^\d{4}-\d{2}-\d{2}$/.test(value)),
  lastBackupAt: (value): value is string => typeof value === "string",
  studyFacets: facetList(TERM_FACETS),
  lessonFacets: facetList(BASIC_FACETS),
  compass: (value): value is boolean => typeof value === "boolean",
  angleTour: (value): value is boolean => typeof value === "boolean",
  enNotes: (value): value is boolean => typeof value === "boolean",
  body: (value): value is Preferences["body"] => value === "male" || value === "female",
};

/** 起動したときと、記録を読み込んだときに呼ぶ */
export async function loadPreferences(): Promise<void> {
  const keys = Object.keys(valid) as (keyof Preferences)[];
  const records = await db.settings.bulkGet(keys);
  keys.forEach((key, i) => {
    const value = records[i]?.value;
    if (valid[key](value)) (preferences as unknown as Record<string, unknown>)[key] = value;
  });
  const learnedBefore = await db.learned.count();
  // ここでアプリが自分で入れる初めの値は古い日時で残す（Google でログインしたとき、ほかの端末で選んだ値に負けるように。src/sync.ts）
  const putDefault = async <K extends keyof Preferences>(key: K, value: Preferences[K]) => {
    preferences[key] = value;
    await db.settings.put({ key, value, updatedAt: DEFAULT_STAMP });
  };
  // モードを一度も選んでいなければ、今までに学んだ人は詳細モード（これまでどおり）、はじめての人は初心者モードにして覚える
  if (!valid.mode(records[keys.indexOf("mode")]?.value)) await putDefault("mode", learnedBefore ? "detail" : "beginner");
  // 初めの問い方を3つにした版をはじめて開いたとき、学ぶ問い方を一度も選んでいない人のうち、すでに学んだ人は
  // 今までの初めの値（すべての問い方）のまま続ける。確かめたことを残し、2回目からは見ない（新しく始めた人が学んだあとで全部にならないように）
  if (!(await db.settings.get(FIRST_FACETS_CHECKED))) {
    if (!valid.studyFacets(records[keys.indexOf("studyFacets")]?.value) && learnedBefore) await putDefault("studyFacets", [...TERM_FACETS]);
    await db.settings.put({ key: FIRST_FACETS_CHECKED, value: true, updatedAt: DEFAULT_STAMP });
  }
  // やめたコース「骨学試験の対策」を選んでいた人は「自分で選ぶ」へ（同じ詳細モード。骨学試験は学ぶからそのまま使える）
  if (records[keys.indexOf("course")]?.value === "exam") await setPreference("course", "free");
  // 学ぶ問い方を選んで保存したあとに増えた問い方は、学ぶ側に入れる（外したければ設定で外す）
  const seen = (await db.settings.get(SEEN_FACETS))?.value;
  const added = TERM_FACETS.filter((facet) => !(Array.isArray(seen) ? seen : OLD_FACETS).includes(facet));
  if (added.length) {
    if (valid.studyFacets(records[keys.indexOf("studyFacets")]?.value)) await setPreference("studyFacets", [...new Set([...preferences.studyFacets, ...added])]);
    await db.settings.put({ key: SEEN_FACETS, value: TERM_FACETS, updatedAt: DEFAULT_STAMP });
  }
  applyTextSize();
}

export async function setPreference<K extends keyof Preferences>(key: K, value: Preferences[K]): Promise<void> {
  preferences[key] = value;
  if (key === "textSize") applyTextSize();
  await db.settings.put({ key, value, updatedAt: nowIso() });
}

/** コース（はじめに選ぶ。#/start と設定） */
export const COURSES: { id: Exclude<Preferences["course"], "">; title: string; sub: string; short: string }[] = [
  { id: "basic", title: "はじめての解剖", sub: "まず覚える語だけを、短い説明で。医療系の1年生に。", short: "はじめての解剖" },
  { id: "standard", title: "標準（必修と基礎）", sub: "授業と試験でよく出る語。細かすぎる発展の語は外す。", short: "標準" },
  { id: "free", title: "すべての語（授業に合わせて自分で選ぶ）", sub: "発展の語まで、すべての系統とレッスンから授業の範囲を選ぶ。", short: "すべての語" },
];

/** 今のコース。まだ選んでいなければモードから（初心者モードは「はじめての解剖」、標準モードは「標準」、詳細モードは「すべての語」） */
export function courseOf(): Exclude<Preferences["course"], ""> {
  return preferences.course || (preferences.mode === "beginner" ? "basic" : preferences.mode === "standard" ? "standard" : "free");
}

/**
 * コースを選ぶ。はじめての解剖は初心者モード、標準は標準モード、すべての語は詳細モード。
 * すべての語を選んだときは、学ぶ問い方をまだ自分で選んでいなければ、すべての問い方にする（ほかのコースは初めの3つのまま）
 */
export async function setCourse(course: Exclude<Preferences["course"], "">): Promise<void> {
  await setPreference("course", course);
  await setPreference("mode", course === "basic" ? "beginner" : course === "standard" ? "standard" : "detail");
  if (course === "free" && !(await db.settings.get("studyFacets"))) await setPreference("studyFacets", [...TERM_FACETS]);
}

/** 説明の欄の文字の大きさ（CSS の --panel-zoom） */
export function applyTextSize(): void {
  document.documentElement.style.setProperty("--panel-zoom", String(TEXT_SIZES[preferences.textSize].zoom));
}

/** 試験の日まであと何日か（今日なら 0、決めていないか過ぎていれば null） */
export function daysUntilExam(now = new Date()): number | null {
  if (!preferences.examDate) return null;
  const [y, m, d] = preferences.examDate.split("-").map(Number);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.round((new Date(y, m - 1, d).getTime() - today.getTime()) / 86_400_000);
  return days >= 0 ? days : null;
}
