import guideJson from "../../content/osteology/bone-guide.json";
import { termById } from "../content";
import { fold, normalize, romajiToKana } from "../search";
import type { StepView } from "./types";
import type { CatalogEntry, Lesson } from "./types";

/**
 * 骨の説明（content/osteology/bone-guide.json）。全身の骨をめぐるレッスンの凡例で骨を押すと、
 * 名前・語源と並べて「どこ」「形と目印」「はたらき」の3文を出す。初学者向けの短い説明で、語のカードの説明（note）とは別。
 * 一覧（#/osteology/bones）は groups の地域と並びで出す。docs/骨学の学習.md の「骨の説明」
 */
export interface BoneGuide {
  where: string;
  look: string;
  role: string;
}

/** 一覧の地域（全身・頭・脊柱・胸郭・上肢・手・下肢・足）。どの骨も1回ずつ */
export interface GuideGroup {
  id: string;
  title: string;
  bones: string[];
}

export const GUIDE_LABELS: [keyof BoneGuide, string][] = [["where", "どこ"], ["look", "形と目印"], ["role", "はたらき"]];

const data = guideJson as { bones: Record<string, BoneGuide>; groups: GuideGroup[] };

export const boneGuides: Record<string, BoneGuide> = data.bones;

export const guideGroups: GuideGroup[] = data.groups;

export const guideOf = (id: string): BoneGuide | undefined => boneGuides[id];

/** 全身をめぐるレッスンの中で、その骨が出る所（凡例の名前か、切りかえ［○○を光らせる］）と、そこで映す向き */
export interface GuidePlace {
  lessonId: string;
  stepId: string;
  stepTitle: string;
  view: StepView;
}

/**
 * その骨が出る全身めぐりの節（目次の順）。凡例（names）に出る節と、切りかえでその語を光らせる節（胸郭・骨盤など）。
 * 向きは切りかえの向き（無ければ節の向き）
 */
export function guidePlaces(lessons: Lesson[], id: string): GuidePlace[] {
  const places: GuidePlace[] = [];
  for (const lesson of lessons) {
    if (lesson.kind !== "tour") continue;
    for (const step of lesson.steps) {
      if (step.kind !== "intro" && step.kind !== "shape" && step.kind !== "landmark") continue;
      const alt = step.alt?.find((a) => a.termId === id && a.glow?.includes(id));
      if (step.names?.includes(id) || alt) places.push({ lessonId: lesson.id, stepId: step.id, stepTitle: step.title, view: alt?.view ?? step.view });
    }
  }
  return places;
}

/**
 * その骨を扱うレッスン（目次の順）。全身めぐりは骨が出るレッスン（places）、理解を深めるは目印を学ぶ骨（boneId）か、目印の語がその骨・その骨の部位のもの。
 * 初めての骨学・骨の形と内部構造（primer）は骨ごとのレッスンではないので出さない
 */
export function guideLessons(catalog: CatalogEntry[], places: GuidePlace[], id: string): CatalogEntry[] {
  return catalog.filter((entry) => (entry.kind === "tour"
    ? places.some((place) => place.lessonId === entry.id)
    : !entry.primer && (entry.boneId === id || entry.targetIds.some((target) => target === id || termById.get(target)?.of === id))));
}

/** 一覧の検索（空なら全部。名前・読み・別名・英語。ひらがな・カタカナ・ローマ字の読みでも） */
export function guideMatches(id: string, query: string): boolean {
  const raw = query.trim();
  if (!raw) return true;
  const term = termById.get(id);
  if (!term) return false;
  const text = [term.ja, term.yomi, term.en, ...(term.jaAlt ?? []), ...(term.enAlt ?? [])].map(fold).join("\n");
  const kana = romajiToKana(normalize(raw));
  return [fold(raw), kana ? fold(kana) : ""].some((key) => !!key && text.includes(key));
}
