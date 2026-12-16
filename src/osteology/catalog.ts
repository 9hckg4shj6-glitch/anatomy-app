import indexJson from "../../content/osteology/index.json";
import { pins, termById } from "../content";
import { fold, normalize, romajiToKana } from "../search";
import { VIEW_DIRECTIONS } from "../point-views";
import type { AltView, CatalogEntry, Check, Frame, Lesson, QuestionStep, Step } from "./types";

const FRAMES: Frame[] = ["body", "upper", "arms"];

/**
 * 骨学の学習の目次と授業の読み込み。目次（content/osteology/index.json）は小さいので一緒に読み、授業の本体は開いたときに読む。
 * 内容の検査（参照切れ・正解の欠け・向きの名前）は scripts/audit-osteology.mjs が build のときに行う。
 * ここでは開く前に、今の内容（語・ピン）で開けるかだけを確かめる（古いアドレス・消えた語で画面が壊れないように）
 */
export const catalog: CatalogEntry[] = (indexJson as { lessons: CatalogEntry[] }).lessons;

/** 骨から選ぶ一覧の見出し（並びもこの順） */
export const regions: { id: string; title: string }[] = (indexJson as { regions: { id: string; title: string }[] }).regions;

/** 授業を探す言葉（授業の名前と、骨・目印の名前・読み・別名・英語。表記ゆれをそろえた形） */
const searchTexts = new Map<string, string>();
function searchText(entry: CatalogEntry): string {
  let text = searchTexts.get(entry.id);
  if (text === undefined) {
    const words = [entry.title, entry.summary];
    // 初めての骨学は、例に使う骨（上腕骨）の名前では出さない（骨の名前で探す人には骨のレッスンを）
    for (const id of entry.primer ? [] : [entry.boneId, ...entry.targetIds]) {
      const term = termById.get(id);
      if (term) words.push(term.ja, term.yomi, term.en, ...(term.jaAlt ?? []), ...(term.enAlt ?? []));
    }
    text = words.map(fold).join("\n");
    searchTexts.set(entry.id, text);
  }
  return text;
}

/** 骨から選ぶ一覧の検索（空なら全部。ひらがな・カタカナ・英語・ローマ字の読み） */
export function lessonMatches(entry: CatalogEntry, query: string): boolean {
  const raw = query.trim();
  if (!raw) return true;
  const kana = romajiToKana(normalize(raw));
  return [fold(raw), kana ? fold(kana) : ""].some((key) => !!key && searchText(entry).includes(key));
}

/** 目次で次の授業（無ければ null） */
export function nextEntry(lessonId: string): CatalogEntry | null {
  const i = catalog.findIndex((entry) => entry.id === lessonId);
  return i >= 0 ? catalog[i + 1] ?? null : null;
}

/** 授業の本体（vite が content/osteology/<領域>/<骨>.json を別のファイルに分ける） */
const files = import.meta.glob<{ default: Lesson }>("../../content/osteology/*/*.json");

export const entryOf = (lessonId: string): CatalogEntry | undefined => catalog.find((entry) => entry.id === lessonId);

/** アドレスの授業ID として受けるか（英小文字・数字・ハイフンだけ。画面に出す前に確かめる） */
export const isLessonId = (text: string): boolean => /^[a-z0-9-]{1,60}$/.test(text);

/** 授業を読む。目次に無い・ファイルが無い・今の内容で開けないときは null（理由は problems） */
export async function loadLesson(lessonId: string): Promise<{ lesson: Lesson | null; problems: string[] }> {
  const entry = isLessonId(lessonId) ? entryOf(lessonId) : undefined;
  if (!entry) return { lesson: null, problems: [`目次に無い授業: ${lessonId.slice(0, 60)}`] };
  const load = files[`../../content/osteology/${entry.file}.json`];
  if (!load) return { lesson: null, problems: [`授業のファイルが無い: ${entry.file}`] };
  const lesson = (await load()).default;
  const problems = lessonProblems(lesson);
  return { lesson: problems.length ? null : lesson, problems };
}

/** 今の語・ピンで授業を開けるか（開けない理由の一覧。空なら開ける） */
export function lessonProblems(lesson: Lesson): string[] {
  const out: string[] = [];
  const known = (id: string) => termById.has(id);
  if (!known(lesson.boneId)) out.push(`骨の語が無い: ${lesson.boneId}`);
  for (const id of [...lesson.targetIds, ...lesson.contextIds]) if (!known(id)) out.push(`語が無い: ${id}`);
  for (const id of lesson.targetIds) {
    const term = termById.get(id);
    if (term && term.of !== lesson.boneId) out.push(`${id} は ${lesson.boneId} の部位ではない`);
    if (!pins[id]) out.push(`${id} にピンが無い`);
  }
  const steps = new Set<string>();
  for (const step of lesson.steps) {
    if (steps.has(step.id)) out.push(`節の ID が重複: ${step.id}`);
    steps.add(step.id);
    for (const view of viewsOf(step)) if (!(view in VIEW_DIRECTIONS)) out.push(`${step.id}: 向きの名前が無い: ${view}`);
    for (const frame of [step.frame, ...altsOf(step).map((alt) => alt.frame)]) if (frame && !FRAMES.includes(frame)) out.push(`${step.id}: 映す広さの名前が無い: ${frame}`);
    for (const id of [...(step.glow ?? []), ...altsOf(step).flatMap((alt) => alt.glow ?? [])]) if (!known(id)) out.push(`${step.id}: 光らせる語が無い: ${id}`);
    for (const id of "words" in step ? step.words ?? [] : []) if (!known(id)) out.push(`${step.id}: 言葉の語が無い: ${id}`);
    if (step.kind === "question") out.push(...questionProblems(step));
    for (const id of closeUpsOf(step)) if (!pins[id]) out.push(`${step.id}: 寄せる語にピンが無い: ${id}`);
    if (step.kind === "recall") for (const id of step.checks) if (!lesson.checks.some((check) => check.id === id)) out.push(`${step.id}: 問題が無い: ${id}`);
  }
  if (lesson.primer && (lesson.targetIds.length || lesson.checks.length)) out.push("初めての骨学に目印・確認の問題がある");
  if (lesson.primer && !lesson.steps.some((step) => step.kind === "question")) out.push("初めての骨学に問いの節が無い");
  const checks = new Set<string>();
  for (const check of lesson.checks) {
    if (checks.has(check.id)) out.push(`問題の ID が重複: ${check.id}`);
    checks.add(check.id);
    out.push(...checkProblems(lesson, check));
  }
  return out;
}

/** 節の中で切りかえる別の向き（見る節の alt・問いの節の compare） */
function altsOf(step: Step): AltView[] {
  if (step.kind === "question") return step.compare ?? [];
  return "alt" in step ? step.alt ?? [] : [];
}

function closeUpsOf(step: Step): string[] {
  const ids = [...(step.closeUp ?? [])];
  for (const alt of altsOf(step)) ids.push(...(alt.closeUp ?? []));
  return ids;
}

function viewsOf(step: Step): string[] {
  const views = [step.view];
  if (step.kind === "orient") views.push(step.askView, ...step.options.map((option) => option.view));
  for (const alt of altsOf(step)) if (alt.view) views.push(alt.view);
  return views;
}

/** 問いの節: タップか選ぶかのどちらか1つ。選ぶなら正解がちょうど1つ。タップは骨の語（ピンの部位ではない） */
function questionProblems(step: QuestionStep): string[] {
  const out: string[] = [];
  if (!!step.tap === !!step.options) out.push(`${step.id}: タップ（tap）か選択肢（options）のどちらか1つにする`);
  if (step.tap && (!termById.has(step.tap.termId) || termById.get(step.tap.termId)?.of)) out.push(`${step.id}: タップで答える骨の語が無い: ${step.tap.termId}`);
  if (step.options) {
    if (step.options.filter((option) => option.id === step.answer).length !== 1) out.push(`${step.id}: 選択肢に正解がちょうど1つ無い`);
    if (new Set(step.options.map((option) => option.id)).size !== step.options.length) out.push(`${step.id}: 選択肢が重複`);
  }
  if (!step.question || !step.why || !step.wrong || !step.label) out.push(`${step.id}: 問い・根拠・まちがいの説明・名前のどれかが無い`);
  return out;
}

function checkProblems(lesson: Lesson, check: Check): string[] {
  const out: string[] = [];
  if (!lesson.targetIds.includes(check.targetId)) out.push(`${check.id}: 対象が授業の目印に無い: ${check.targetId}`);
  for (const view of [check.view, ...check.practiceViews]) if (!(view in VIEW_DIRECTIONS)) out.push(`${check.id}: 向きの名前が無い: ${view}`);
  for (const id of check.closeUp ?? []) if (!pins[id]) out.push(`${check.id}: 寄せる語にピンが無い: ${id}`);
  if (check.facing && !pins[check.targetId]?.n) out.push(`${check.id}: 面の向きで判定するが、ピンに向きが無い`);
  if (check.kind === "locate") {
    const choices = check.choices ?? [];
    if (choices.filter((id) => id === check.targetId).length !== 1) out.push(`${check.id}: 選択肢に正解がちょうど1つ無い`);
    if (new Set(choices).size !== choices.length) out.push(`${check.id}: 選択肢が重複`);
    for (const id of choices) if (!termById.has(id)) out.push(`${check.id}: 選択肢の語が無い: ${id}`);
  }
  for (const id of Object.keys(check.confusions ?? {})) {
    if (id === check.targetId) out.push(`${check.id}: 正解をまちがいの説明に入れている`);
    else if (termById.get(id)?.of !== lesson.boneId) out.push(`${check.id}: まちがいの説明の語が同じ骨の部位ではない: ${id}`);
  }
  return out;
}

/** 授業の確認の問題（recall の節に書いた順） */
export function checksOf(lesson: Lesson): Check[] {
  const recall = lesson.steps.find((step) => step.kind === "recall");
  const ids = recall?.kind === "recall" ? recall.checks : [];
  return ids.flatMap((id) => lesson.checks.find((check) => check.id === id) ?? []);
}
