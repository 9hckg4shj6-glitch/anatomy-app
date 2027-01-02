import indexJson from "../../content/osteology/index.json";
import { pins, termById } from "../content";
import { fold, normalize, romajiToKana } from "../search";
import { VIEW_DIRECTIONS } from "../point-views";
import { STEP_VIEWS, type AltView, type BoneLook, type CatalogEntry, type Check, type CompareStep, type Frame, type Lesson, type QuestionStep, type Step, type WordStep } from "./types";
import { wordByChar } from "./words";

const FRAMES: Frame[] = ["body", "upper", "arms"];

/** 色分けして見せる骨の数の上限（src/osteology/scene.ts の PAINT の色の数） */
export const NAMES_MAX = 8;

/**
 * 骨学の学習の目次と授業の読み込み。目次（content/osteology/index.json）は小さいので一緒に読み、授業の本体は開いたときに読む。
 * 内容の検査（参照切れ・正解の欠け・向きの名前）は scripts/audit-osteology.mjs が build のときに行う。
 * ここでは開く前に、今の内容（語・ピン）で開けるかだけを確かめる（古いアドレス・消えた語で画面が壊れないように）
 */
export const catalog: CatalogEntry[] = (indexJson as { lessons: CatalogEntry[] }).lessons;

/**
 * 一覧の見出し（並びもこの順）。section が start の見出しは「はじめの一歩」、deepen の見出し（骨のことば・骨を見分ける）は「理解を深める」に、
 * medical の見出しは「医学へ進む」に、ほかは「全身をめぐる」に出す
 */
export interface Region {
  id: string;
  title: string;
  section?: "start" | "deepen" | "medical";
  /** 本数の多い見出しの中の小見出し（部位から選べるように。進む順は目次のまま） */
  parts?: { title: string; lessons: string[] }[];
}
export const regions: Region[] = (indexJson as { regions: Region[] }).regions;

/** 段（はじめの一歩 → 全身をめぐる → 理解を深める → 医学へ進む）。入口の切り替えの帯と同じ */
export type Shelf = "start" | "main" | "deepen" | "medical";
export const shelfOf = (entry: Pick<CatalogEntry, "region">): Shelf => regions.find((region) => region.id === entry.region)?.section ?? "main";

export const SHELF_IDS: Shelf[] = ["start", "main", "deepen", "medical"];
export const isShelf = (value: string): value is Shelf => (SHELF_IDS as string[]).includes(value);

/** 見出しのレッスンを小見出しごとに分ける（小見出しの無い見出しは1まとまり。どの小見出しにも無いレッスンは終わりに） */
export function partsOf(region: Region): { title: string; entries: CatalogEntry[] }[] {
  const mine = catalog.filter((entry) => entry.region === region.id);
  if (!region.parts) return [{ title: "", entries: mine }];
  const named = region.parts.map(({ title, lessons }) => ({ title, entries: lessons.flatMap((id) => mine.find((entry) => entry.id === id) ?? []) }));
  const rest = mine.filter((entry) => !named.some((part) => part.entries.includes(entry)));
  return [...named, { title: "", entries: rest }].filter((part) => part.entries.length);
}

/** 主の道すじ（はじめの一歩・全身の骨をめぐる）のレッスンか。理解を深める（目印・ことば・見分ける）と医学へ進むは false */
export const isMainEntry = (entry: CatalogEntry): boolean => ["start", "main"].includes(shelfOf(entry));

/** 授業を探す言葉（授業の名前と、骨・目印の名前・読み・別名・英語。表記ゆれをそろえた形） */
const searchTexts = new Map<string, string>();
function searchText(entry: CatalogEntry): string {
  let text = searchTexts.get(entry.id);
  if (text === undefined) {
    const words = [entry.title, entry.summary];
    // 初めての骨学は、例に使う骨（上腕骨）の名前では出さない（骨の名前で探す人には骨のレッスンを）。
    // ことば・見分けるのレッスンは、目印の名前で出す（例に使う骨の名前では出さない）
    // 全身をめぐるレッスンは、凡例に出す骨（手がかりの語）でも出す（「舟状骨」で手の骨）
    // 関節のレッスンは、教える関節・靱帯の名前（names）で出す
    const ids = entry.primer ? entry.names ?? [] : entry.kind === "words" || entry.kind === "compare" ? entry.targetIds
      : entry.kind === "tour" ? [entry.boneId, ...entry.targetIds, ...(entry.names ?? [])] : [entry.boneId, ...entry.targetIds];
    for (const id of ids) {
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

/**
 * 目次で次の授業（無ければ null）。主の道すじ（全身の骨をめぐる）と理解を深めるのあいだはまたがない
 * （全身めぐりの最後から、肩甲骨の目印のレッスンへ続けない）
 */
export function nextEntry(lessonId: string): CatalogEntry | null {
  const i = catalog.findIndex((entry) => entry.id === lessonId);
  const next = i >= 0 ? catalog[i + 1] : undefined;
  return next && isMainEntry(next) === isMainEntry(catalog[i]) ? next : null;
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

/** 語の骨（部位なら親の骨、骨1本の語ならその語） */
export const boneOfTerm = (id: string): string => termById.get(id)?.of ?? id;

/** 授業で見せる骨（boneId と bones） */
export const lessonBones = (lesson: Lesson): string[] => [lesson.boneId, ...(lesson.bones ?? [])];

/** 問題で見せて押す骨（目印の骨。骨1本の語の問題はその骨。問題に bone があればその骨） */
export const checkBone = (check: Check): string => check.bone ?? boneOfTerm(check.targetId);

/** 授業でその目印を見せる骨（問題と同じ骨。第3腰椎で見せる椎体、頭蓋の中で見せる外耳孔） */
export function targetBone(lesson: Lesson, id: string): string {
  const check = lesson.checks.find((other) => other.targetId === id);
  return check ? checkBone(check) : boneOfTerm(id);
}

/** 前回の1問（レッスンの先頭で、前のレッスンで教えたものを1つ思い出す問いの節。docs/骨学の教え方.md） */
export const isBefore = (step: Step): boolean => step.kind === "question" && step.id === "q-before";

/** 節で見せる骨 */
export const stepBone = (lesson: Lesson, step: Step): string => step.bone ?? lesson.boneId;

/**
 * 節で教える語（目印の節の語・名前を分ける節の名前・見くらべる2つ・切りかえた先の実例）。まとめの「見た目印」と、
 * 確かめる語を教えたかの検査に使う
 */
export function stepTargets(step: Step): string[] {
  const ids: string[] = [];
  if ("targetId" in step && step.targetId) ids.push(step.targetId);
  if ("names" in step) ids.push(...(step.names ?? []));
  if (step.kind === "word") ids.push(...Object.values(step.forms).map((form) => form.termId));
  if (step.kind === "compare") ids.push(...step.pair.map((side) => side.termId));
  for (const alt of "alt" in step ? step.alt ?? [] : []) if (alt.termId) ids.push(alt.termId);
  return ids;
}

/** 今の語・ピンで授業を開けるか（開けない理由の一覧。空なら開ける） */
export function lessonProblems(lesson: Lesson): string[] {
  const out: string[] = [];
  const known = (id: string) => termById.has(id);
  const bones = lessonBones(lesson);
  for (const id of bones) if (!known(id) || termById.get(id)?.of) out.push(`骨の語が無い: ${id}`);
  for (const id of [...lesson.targetIds, ...lesson.contextIds]) if (!known(id)) out.push(`語が無い: ${id}`);
  const tour = lesson.kind === "tour";
  for (const id of lesson.targetIds) {
    const term = termById.get(id);
    if (!term) continue;
    // 全身をめぐるレッスンの目印は骨1本・骨の集まり（部品で判定する。部位の語は使わない）
    if (tour) {
      if (term.of) out.push(`${id}: 全身をめぐるレッスンの目印は骨の語（部位ではない）`);
      continue;
    }
    // 目印は見せる骨の部位か、骨1本（見分けるレッスンの「橈骨」）。骨1本は光らせて名前を選ぶ問題だけ
    if (term.of ? !bones.includes(targetBone(lesson, id)) : !bones.includes(id)) out.push(`${id} は ${bones.join("・")} の部位ではない`);
    else if (term.of && !pins[id]) out.push(`${id} にピンが無い`);
    if (!term.of && lesson.checks.some((check) => check.targetId === id && check.kind === "point")) out.push(`${id}: 骨1本の目印は名前を選ぶ問題だけ`);
  }
  const steps = new Set<string>();
  for (const step of lesson.steps) {
    if (steps.has(step.id)) out.push(`節の ID が重複: ${step.id}`);
    steps.add(step.id);
    // 見る節・切りかえは真上から（top）も使える。問題の向きは VIEW_DIRECTIONS だけ
    for (const view of viewsOf(step)) if (!(view in VIEW_DIRECTIONS) && !(view in STEP_VIEWS)) out.push(`${step.id}: 向きの名前が無い: ${view}`);
    for (const frame of [step.frame, ...altsOf(step).map((alt) => alt.frame)]) if (frame && !FRAMES.includes(frame)) out.push(`${step.id}: 映す広さの名前が無い: ${frame}`);
    for (const id of [...(step.glow ?? []), ...altsOf(step).flatMap((alt) => alt.glow ?? [])]) if (!known(id)) out.push(`${step.id}: 光らせる語が無い: ${id}`);
    for (const id of "words" in step ? step.words ?? [] : []) if (!known(id)) out.push(`${step.id}: 言葉の語が無い: ${id}`);
    // 全身をめぐるレッスンは、骨の語なら何でも取り出して見せられる（頭蓋の中の篩骨、典型的な椎骨としての第3腰椎）
    for (const bone of [step.bone, ...altsOf(step).map((alt) => alt.bone), ...(step.kind === "compare" ? step.pair.map((side) => side.bone) : [])]) {
      if (!bone) continue;
      // 前回の1問（q-before）は、前のレッスンの骨を見せられる（上腕骨のレッスンの初めに、肩甲骨の上角を問う）
      if (tour || isBefore(step) ? !known(bone) || !!termById.get(bone)?.of : !bones.includes(bone)) out.push(`${step.id}: 見せる骨が授業の骨に無い: ${bone}`);
    }
    for (const id of stepTargets(step)) if (!known(id)) out.push(`${step.id}: 語が無い: ${id}`);
    for (const id of [...(step.focus ?? []), ...altsOf(step).flatMap((alt) => alt.focus ?? [])]) if (!known(id)) out.push(`${step.id}: 寄せる語が無い: ${id}`);
    for (const id of altsOf(step).flatMap((alt) => alt.fade ?? [])) if (!known(id)) out.push(`${step.id}: 薄くする語が無い: ${id}`);
    if ("names" in step && step.names) {
      // 骨を切った節（長骨の中）は、切り口に見せる語の凡例（色分けはせず語の色のまま）
      if (!tour && !step.cut) out.push(`${step.id}: 色分け（names）は全身をめぐるレッスンと、骨を切った節だけ`);
      if (step.cut) for (const id of step.names) if (!step.cut.show.includes(id)) out.push(`${step.id}: 凡例の語が切り口に見せる語に無い: ${id}`);
      if (step.names.length > NAMES_MAX) out.push(`${step.id}: 色分けは${NAMES_MAX}つまで`);
      for (const id of step.names) if (![...lesson.targetIds, ...lesson.contextIds].includes(id)) out.push(`${step.id}: 色分けの語が目印・手がかりの語に無い: ${id}`);
    }
    if ("char" in step && step.char && !wordByChar(step.char)) out.push(`${step.id}: ことばの字が無い: ${step.char}`);
    out.push(...cutProblems(step), ...lookProblems(step.look, step.id));
    for (const id of step.together ?? []) if (!known(id) || termById.get(id)?.of) out.push(`${step.id}: 一緒に見せる語が無い: ${id}`);
    if (step.kind === "question") out.push(...questionProblems(step));
    if (step.kind === "word") out.push(...wordProblems(step));
    if (step.kind === "compare") out.push(...compareProblems(lesson, step));
    for (const id of closeUpsOf(step)) if (!pins[id]) out.push(`${step.id}: 寄せる語にピンが無い: ${id}`);
    if (step.kind === "recall") for (const id of step.checks) if (!lesson.checks.some((check) => check.id === id)) out.push(`${step.id}: 問題が無い: ${id}`);
  }
  out.push(...lookProblems(lesson.look, "look"));
  for (const id of lesson.together ?? []) if (!known(id) || termById.get(id)?.of) out.push(`一緒に見せる語が無い: ${id}`);
  if (lesson.look && !bones.includes(lesson.look.bone)) out.push(`look: 見せる骨が授業の骨に無い: ${lesson.look.bone}`);
  if (lesson.starter && !tour) out.push("はじめの一歩は全身をめぐるレッスンの形（kind: tour）で書く");
  if (lesson.meet && !tour) out.push("骨に出会うレッスンは全身をめぐるレッスンの形（kind: tour）で書く");
  if (lesson.primer && (lesson.targetIds.length || lesson.checks.length)) out.push("初めての骨学に目印・確認の問題がある");
  if (lesson.primer && !lesson.steps.some((step) => step.kind === "question")) out.push("初めての骨学に問いの節が無い");
  const checks = new Set<string>();
  for (const check of lesson.checks) {
    if (checks.has(check.id)) out.push(`問題の ID が重複: ${check.id}`);
    checks.add(check.id);
    out.push(...checkProblems(lesson, check));
  }
  if (lesson.practiceBank) out.push(...bankProblems(lesson, checks));
  out.push(...skipProblems(lesson));
  return out;
}

/**
 * 骨を切る面（長骨の中）: この骨だけの範囲で（全身で切ると、ほかの骨の切り口も出る）。面の向きは長さ 1、
 * 切り口に見せる語は部品を持つ語（部位のピンではない）
 */
function cutProblems(step: Step): string[] {
  const out: string[] = [];
  const cuts = [{ cut: step.cut, scope: step.scope }, ...altsOf(step).map((alt) => ({ cut: alt.cut, scope: alt.scope ?? step.scope }))];
  for (const { cut, scope } of cuts) {
    if (!cut) continue;
    if (scope !== "single") out.push(`${step.id}: 骨を切るのは「この骨だけ」の範囲だけ`);
    if (Math.abs(Math.hypot(...cut.normal) - 1) > 0.01) out.push(`${step.id}: 切る面の向きの長さが 1 でない`);
    if (!cut.show.length) out.push(`${step.id}: 切り口に見せる語が無い`);
    for (const id of cut.show) {
      const term = termById.get(id);
      if (!term) out.push(`${step.id}: 切り口に見せる語が無い: ${id}`);
      else if (term.of || !term.parts?.length) out.push(`${step.id}: 切り口に見せる語は部品を持つ語だけ: ${id}`);
    }
  }
  return out;
}

/** 外して見せる（look）: 骨の集まりから、切って外す所か、外す骨のどちらかがある。外す骨は骨の語 */
function lookProblems(look: BoneLook | null | undefined, where: string): string[] {
  if (!look) return [];
  const out: string[] = [];
  if (!look.cut && !look.hide?.length) out.push(`${where}: 外す所（cut・hide）が無い`);
  if (look.cut && Math.abs(Math.hypot(...look.cut.normal) - 1) > 0.01) out.push(`${where}: 切る面の向きの長さが 1 でない`);
  for (const id of [look.bone, ...(look.hide ?? [])]) if (!termById.has(id) || termById.get(id)?.of) out.push(`${where}: 骨の語が無い: ${id}`);
  return out;
}

/** 節から開くほかの画面（臓器の図の平面図・動きの図鑑）のアドレスの形。開く先があるかはテストで確かめる */
export const LINK_PATTERN = /^#\/(organs\/[a-z0-9-]+\/[a-z0-9-]+|motions\/[a-z0-9-]+)$/;

/** 先の節へとぶボタン（skipTo）は、この節より後の節へ。全範囲から復習（range）は全身をめぐるレッスンだけで、1〜5問 */
function skipProblems(lesson: Lesson): string[] {
  const out: string[] = [];
  const ids = lesson.steps.map((step) => step.id);
  for (const [i, step] of lesson.steps.entries()) {
    const skip = "skipTo" in step ? step.skipTo : undefined;
    if (!skip) continue;
    if (!skip.label) out.push(`${step.id}: とぶボタンの名前が無い`);
    if (ids.indexOf(skip.to) <= i) out.push(`${step.id}: とぶ先がこの節より後の節に無い: ${skip.to}`);
  }
  for (const step of lesson.steps) for (const link of "links" in step ? step.links ?? [] : []) {
    if (!link.label || !LINK_PATTERN.test(link.href)) out.push(`${step.id}: 開く先の名前が無いか、アドレスの形がちがう: ${link.href}`);
  }
  if (lesson.range) {
    if (lesson.kind !== "tour") out.push("全範囲から復習は全身をめぐるレッスンだけ");
    if (!lesson.range.title || !(lesson.range.size >= 1 && lesson.range.size <= 5)) out.push("全範囲から復習の title が無いか、size が1〜5でない");
  }
  return out;
}

/** 練習で使ってよい向きの倍率（寄りすぎて手根骨の列が画面から出ないように） */
const ZOOM_RANGE = [0.5, 1.5];

/**
 * 追加練習の問題集: 語は授業で教えた語（節の names・目印。手がかりの語にあるだけの語は除く）。語ごとに名前→模型と模型→名前。
 * 問題の ID は初回の問題と重ならない。英語の問題は入れない（位置を確かめる練習。翻訳は別の力として初回の問題で）。1回は1〜5問
 */
function bankProblems(lesson: Lesson, lessonChecks: Set<string>): string[] {
  const bank = lesson.practiceBank!;
  const out: string[] = [];
  const taught = new Set([...lesson.steps.flatMap(stepTargets), ...lesson.targetIds]);
  if (!bank.id || !bank.title || !bank.goal) out.push("練習の問題集に id・title・goal が無い");
  if (!(bank.size >= 1 && bank.size <= 5)) out.push("練習の問題集の size は1〜5");
  if (new Set(bank.terms).size !== bank.terms.length) out.push("練習の問題集の語が重複");
  for (const id of bank.terms) {
    if (!termById.has(id)) out.push(`練習の語が無い: ${id}`);
    else if (!taught.has(id)) out.push(`練習の語は授業で教えた語だけ: ${id}`);
    const kinds = new Set(bank.checks.filter((check) => check.targetId === id).map((check) => check.kind));
    // 押せない語（tapless に理由を書いた語）は模型→名前だけ。ほかは名前→模型と模型→名前の両方
    if (bank.tapless?.[id]) {
      if (kinds.has("point")) out.push(`押さない語に名前→模型がある: ${id}`);
      if (!kinds.has("locate")) out.push(`練習の語に模型→名前が無い: ${id}`);
    } else if (!kinds.has("point") || !kinds.has("locate")) out.push(`練習の語に名前→模型と模型→名前の両方が無い: ${id}`);
  }
  for (const [id, why] of Object.entries(bank.tapless ?? {})) {
    if (!bank.terms.includes(id)) out.push(`押さない理由の語が練習の語に無い: ${id}`);
    if (!why) out.push(`押さない理由が無い: ${id}`);
  }
  const ids = new Set<string>();
  for (const check of bank.checks) {
    if (ids.has(check.id) || lessonChecks.has(check.id)) out.push(`練習の問題の ID が重複: ${check.id}`);
    ids.add(check.id);
    if (!bank.terms.includes(check.targetId)) out.push(`${check.id}: 対象が練習の語に無い: ${check.targetId}`);
    if (check.kind !== "point" && check.kind !== "locate") out.push(`${check.id}: 練習は名前→模型か模型→名前だけ`);
    if (check.lang) out.push(`${check.id}: 練習に英語の問題は入れない`);
    if (!check.practiceViews.length) out.push(`${check.id}: 別の向き（practiceViews）が無い`);
    if (check.zoom !== undefined && !(check.zoom >= ZOOM_RANGE[0] && check.zoom <= ZOOM_RANGE[1])) out.push(`${check.id}: zoom は ${ZOOM_RANGE.join("〜")}`);
    for (const view of [check.view, ...check.practiceViews]) if (!(view in VIEW_DIRECTIONS)) out.push(`${check.id}: 向きの名前が無い: ${view}`);
    for (const id of check.focus ?? []) if (!termById.has(id)) out.push(`${check.id}: 寄せる語が無い: ${id}`);
    if (!check.hint || !check.feedback || !check.generic) out.push(`${check.id}: ヒント・正解の根拠・まちがいの説明のどれかが無い`);
    out.push(...showProblems(check));
    if (check.kind === "locate") {
      const choices = check.choices ?? [];
      if (choices.filter((id) => id === check.targetId).length !== 1) out.push(`${check.id}: 選択肢に正解がちょうど1つ無い`);
      if (new Set(choices).size !== choices.length) out.push(`${check.id}: 選択肢が重複`);
      for (const id of choices) if (!termById.has(id)) out.push(`${check.id}: 選択肢の語が無い: ${id}`);
    }
    for (const id of Object.keys(check.confusions ?? {})) {
      if (id === check.targetId) out.push(`${check.id}: 正解をまちがいの説明に入れている`);
      else if (!termById.has(id)) out.push(`${check.id}: まちがいの説明の語が無い: ${id}`);
      else if (check.kind === "locate" && !check.choices?.includes(id)) out.push(`${check.id}: まちがいの説明の語が選択肢に無い: ${id}`);
    }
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
  if (step.kind === "compare") for (const side of step.pair) ids.push(...(side.closeUp ?? []));
  return ids;
}

function viewsOf(step: Step): string[] {
  const views = [step.view];
  if (step.kind === "orient") views.push(step.askView, ...step.options.map((option) => option.view));
  if (step.kind === "word") for (const form of Object.values(step.forms)) if (form.view) views.push(form.view);
  if (step.kind === "compare") for (const side of step.pair) if (side.view) views.push(side.view);
  for (const alt of altsOf(step)) if (alt.view) views.push(alt.view);
  return views;
}

/** 名前を分ける節で、今の字をつないだ名前（choices は各字で選んだ番号。無ければ初めの字） */
export const wordName = (step: WordStep, choices: number[] = []): string =>
  step.parts.map((part, i) => part.choices[choices[i] ?? 0]?.text ?? "").join("");

/** 名前を分ける節: 字を入れかえてできる名前がみな forms にあり、その語の名前と同じ。光らせる語がある */
function wordProblems(step: WordStep): string[] {
  const out: string[] = [];
  if (!step.parts.length || step.parts.some((part) => !part.choices.length)) out.push(`${step.id}: 字が無い`);
  // 入れかえの組み合わせ（2つ以上の字が入れかわっても、みな名前になる）
  let names = [""];
  for (const part of step.parts) names = names.flatMap((head) => part.choices.map((choice) => head + choice.text));
  for (const name of names) {
    const form = step.forms[name];
    if (!form) out.push(`${step.id}: 「${name}」の語が forms に無い`);
    else if (termById.get(form.termId) && termById.get(form.termId)!.ja.replace(/（[^）]*）$/, "") !== name) out.push(`${step.id}: 「${name}」の語の名前が違う: ${form.termId}`);
  }
  for (const name of Object.keys(step.forms)) if (!names.includes(name)) out.push(`${step.id}: forms の「${name}」は字の組み合わせにない`);
  for (const choice of step.parts.flatMap((part) => part.choices)) {
    if (!choice.meaning) out.push(`${step.id}: 「${choice.text}」の意味が無い`);
    for (const id of choice.glow ?? []) if (!termById.has(id)) out.push(`${step.id}: 光らせる語が無い: ${id}`);
  }
  return out;
}

/** 見くらべる節: 2つは別の語。共通点が1つ、手がかりが1〜2つ */
function compareProblems(lesson: Lesson, step: CompareStep): string[] {
  const out: string[] = [];
  if (step.pair.length !== 2 || step.pair[0].termId === step.pair[1].termId) out.push(`${step.id}: 見くらべる2つが無い`);
  if (!step.common || !step.clues.length || step.clues.length > 2) out.push(`${step.id}: 共通点1つと見分ける手がかり1〜2つ`);
  for (const side of step.pair) {
    for (const id of side.glow ?? []) if (!termById.has(id)) out.push(`${step.id}: 光らせる語が無い: ${id}`);
    if (!side.cue) out.push(`${step.id}: ${side.termId} の説明が無い`);
    // この骨だけの範囲では、その語の骨を見せる（授業の骨にあるもの）
    if (step.scope === "single" && !lessonBones(lesson).includes(side.bone ?? boneOfTerm(side.termId))) out.push(`${step.id}: ${side.termId} の骨が授業の骨に無い`);
  }
  return out;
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

/**
 * 骨1本を見せて種類を選ぶ（specimen）・周りを薄くする（seeThrough）は、模型→名前（locate）だけ。specimen は骨の語
 * （部品が正解の語に含まれることは scripts/audit-osteology.mjs が模型の索引で確かめる）
 */
function showProblems(check: Check): string[] {
  const out: string[] = [];
  if ((check.specimen || check.seeThrough) && check.kind !== "locate") out.push(`${check.id}: specimen・seeThrough は模型→名前（locate）だけ`);
  if (check.specimen && (!termById.has(check.specimen) || termById.get(check.specimen)?.of)) out.push(`${check.id}: 見せる骨の語が無い: ${check.specimen}`);
  if (check.specimen && !check.prompt) out.push(`${check.id}: 骨1本を見せる問題に問い（prompt）が無い`);
  return out;
}

function checkProblems(lesson: Lesson, check: Check): string[] {
  const out: string[] = [];
  out.push(...showProblems(check));
  if (!lesson.targetIds.includes(check.targetId)) out.push(`${check.id}: 対象が授業の目印に無い: ${check.targetId}`);
  const bone = checkBone(check);
  for (const view of [check.view, ...check.practiceViews]) if (!(view in VIEW_DIRECTIONS) && !(lesson.look && view in STEP_VIEWS)) out.push(`${check.id}: 向きの名前が無い: ${view}`);
  for (const id of check.closeUp ?? []) if (!pins[id]) out.push(`${check.id}: 寄せる語にピンが無い: ${id}`);
  // 見せる骨は授業の骨（目印の骨と部品が重なることは scripts/audit-osteology.mjs が模型の索引で確かめる）
  if (check.bone && (lesson.kind === "tour" || !lessonBones(lesson).includes(check.bone))) out.push(`${check.id}: 見せる骨が授業の骨に無い: ${check.bone}`);
  if (check.facing && !pins[check.targetId]?.n) out.push(`${check.id}: 面の向きで判定するが、ピンに向きが無い`);
  for (const id of check.focus ?? []) if (!termById.has(id)) out.push(`${check.id}: 寄せる語が無い: ${id}`);
  if (check.lang && check.kind !== "point" && check.kind !== "locate") out.push(`${check.id}: lang は名前→位置・位置→名前だけ`);
  if (check.kind !== "point") {
    const choices = check.choices ?? [];
    if (choices.filter((id) => id === check.targetId).length !== 1) out.push(`${check.id}: 選択肢に正解がちょうど1つ無い`);
    if (new Set(choices).size !== choices.length) out.push(`${check.id}: 選択肢が重複`);
    for (const id of choices) if (!termById.has(id)) out.push(`${check.id}: 選択肢の語が無い: ${id}`);
  }
  for (const id of Object.keys(check.confusions ?? {})) {
    if (id === check.targetId) out.push(`${check.id}: 正解をまちがいの説明に入れている`);
    // 選択肢の語（橈骨と尺骨）と、全身をめぐるレッスンの押しやすい別の骨は、骨1本の説明も書ける
    else if (check.choices?.includes(id)) continue;
    else if (lesson.kind === "tour" ? !termById.has(id) : check.bone || lesson.bones ? !termById.get(id)?.of : termById.get(id)?.of !== bone) out.push(`${check.id}: まちがいの説明の語が同じ骨の部位ではない: ${id}`);
  }
  return out;
}

/** 授業の確認の問題（recall の節に書いた順） */
export function checksOf(lesson: Lesson): Check[] {
  const recall = lesson.steps.find((step) => step.kind === "recall");
  const ids = recall?.kind === "recall" ? recall.checks : [];
  return ids.flatMap((id) => lesson.checks.find((check) => check.id === id) ?? []);
}
