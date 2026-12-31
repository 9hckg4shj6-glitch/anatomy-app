import { pins, termById } from "../content";
import { catalog, loadLesson, stepBone } from "../osteology/catalog";
import { itemOf, placeLessons } from "../osteology/english";
import { guideOf, guidePlaces } from "../osteology/guide";
import { checkState, type StageState } from "../osteology/scene";
import { STEP_VIEWS, type Lesson, type Step, type StepView } from "../osteology/types";
import { measuredViewName, VIEW_DIRECTIONS } from "../point-views";
import { boneState, loadTours, seeThroughBones } from "./osteology-bones";
import { labelOf } from "./osteology-lesson";

/**
 * 日英クイズの語を3Dで見せる所。骨は骨の説明の一覧と同じ見せ方、部位と関節・靱帯は、それを教えたレッスンの
 * 確認の問題か目印の節の見せ方（向き・寄せ方・外す骨・添える靱帯）を借りる。クイズだけの向きの表は作らない
 */
export interface Place {
  state: StageState;
  /** その語だけが光る（「光った所の英語は？」と問える） */
  exact: boolean;
  /** 見せ方を借りたレッスン */
  lessonId?: string;
}

/** 光る所が、ほかの骨の名前でも正しく読めてしまう語（頭蓋と脳頭蓋、種子骨と膝蓋骨など）。「光った所の英語は？」では問わない */
const VAGUE = new Set(["skull", "vertebral-column", "thoracic-cage", "pectoral-girdle", "bones-of-free-upper-limb", "pelvis", "bones-of-free-lower-limb", "neurocranium", "viscerocranium", "calvaria", "sesamoid-bones", "costal-arch", "vertebra-prominens", "floating-ribs", "false-ribs", "obturator-foramen"]);

const lessonOf = (id: string) => {
  const entries = catalog.filter((entry) => entry.id === placeLessons[id] || entry.targetIds.includes(id) || entry.names?.includes(id));
  return entries.find((entry) => entry.kind !== "tour") ?? entries[0];
};

/** 「光った所の英語は？」で問える語か（読み込む前に分かる範囲で。開いて exact でなければ、別の問い方に替える） */
export function canLook(id: string): boolean {
  if (VAGUE.has(id) || itemOf(id)?.part) return false;
  return !!guideOf(id) || (!!termById.get(id)?.of ? !!pins[id] && !!lessonOf(id) : termById.get(id)?.system === "joints" && !!lessonOf(id));
}

let tours: Promise<{ lessons: Lesson[]; hidden: Set<string> }> | null = null;
const loadGuide = () => (tours ??= loadTours().then((lessons) => ({ lessons, hidden: seeThroughBones(lessons) })));

/** 語の見せ方（名前の部品は、例の1つめの語を見せる）。見せられなければ null */
export async function placeOf(id: string): Promise<Place | null> {
  const part = itemOf(id)?.part;
  if (part) return placeOf(part.instances[0]);
  const term = termById.get(id);
  if (!term) return null;
  if (guideOf(id)) {
    const { lessons, hidden } = await loadGuide();
    return { state: boneState(id, guidePlaces(lessons, id), hidden.has(id)), exact: true };
  }
  const entry = lessonOf(id);
  const { lesson } = entry ? await loadLesson(entry.id) : { lesson: null };
  const found = lesson && inLesson(lesson, id);
  if (found) return { ...found, lessonId: lesson.id, state: { ...found.state, label: labelOf(term) } };
  if (!term.of && term.system !== "joints") return null;
  // レッスンに見せ方の無い部位は、ふだんの出題と同じ向きで、その骨だけを
  const name = measuredViewName(id) ?? "front";
  const view = (name in VIEW_DIRECTIONS || name in STEP_VIEWS ? name : "front") as StepView;
  const state: StageState = term.of
    ? { bone: term.of, scope: "single", view, glow: [id], label: labelOf(term), look: null, together: [] }
    : { scope: "whole", view: "frontRight", glow: [id], focus: [id], side: "right", label: labelOf(term) };
  return { state, exact: !!term.of, lessonId: lesson?.id };
}

function inLesson(lesson: Lesson, id: string): Omit<Place, "lessonId"> | null {
  // 見せ方のうち、レッスン全体に効くもの（外す骨・添える靱帯）を、この画面の3Dにも渡す
  const whole = (state: StageState, step?: Step): StageState => ({
    ...state,
    look: step?.look !== undefined ? step.look : lesson.look ?? null,
    together: step?.together ?? ((state.bone ?? lesson.boneId) === lesson.boneId ? lesson.together ?? [] : []),
  });
  const check = lesson.checks.find((other) => other.targetId === id && !other.specimen && (other.kind === "point" || other.kind === "locate"));
  if (check) return { state: whole(checkState(check, check.view, [id])), exact: true };
  for (const step of lesson.steps) {
    if (step.kind === "question" || step.kind === "recall" || step.kind === "wrap" || step.kind === "orient") continue;
    const base: StageState = {
      bone: stepBone(lesson, step), scope: step.scope, frame: step.frame, view: step.view, glow: [id], closeUp: step.closeUp ?? null,
      focus: step.focus ?? null, zoom: step.zoom ?? null, side: step.side ?? null, cut: step.cut ?? null, label: null,
    };
    if (step.glow?.includes(id) || ("targetId" in step && step.targetId === id)) return { state: whole(base, step), exact: true };
    const alt = "alt" in step ? step.alt?.find((other) => other.termId === id || other.glow?.includes(id)) : undefined;
    if (alt) {
      return {
        state: whole({ ...base, bone: alt.bone ?? base.bone, view: alt.view ?? base.view, scope: alt.scope ?? base.scope, closeUp: alt.closeUp !== undefined ? alt.closeUp : base.closeUp, focus: alt.focus ?? base.focus }, step),
        exact: true,
      };
    }
    // 関節の名前（球関節など）は、関節をつくる骨を光らせて教えている
    if ("words" in step && step.words?.includes(id)) return { state: whole({ ...base, glow: step.glow ?? [] }, step), exact: false };
  }
  return null;
}
