import { h } from "../dom";
import { stepLesson, type MotionId } from "../motion-lessons";
import type { MotionCaption } from "./motion-caption";
import { whyBox } from "./motion-panel";

/**
 * 動きの図鑑の学ぶ流れの欄（docs/動きの図鑑.md「学ぶ目当てと1つずつ」）。
 * - LessonSteps: 学ぶ流れ（区分の一覧。今の区分を目立たせ、押すとそこへ）と、今の区分の「なぜ」。3Dの札も光らせる
 * 目当て・覚えることは欄の「覚える」のタブ（src/ui/motion-panel.ts）
 * 内容は src/motion-lessons.ts
 */

export interface StepItem {
  key: string;
  title: string;
}

/** 札（文字 → 札の要素）のうち、focus の文字の札を光らせる */
export function focusTags(tags: Iterable<[{ text: string }, HTMLElement]>, focus: string[] | undefined): void {
  for (const [tag, element] of tags) element.classList.toggle("focus", !!focus?.includes(tag.text));
}

export class LessonSteps {
  /** 今の区分の「なぜ」（押すと開く。今の時期の欄の中に置く。「ここを見る」は3Dの下の字幕に出す） */
  readonly detail: HTMLElement;
  /** 学ぶ流れ（区分の一覧） */
  readonly list = h("ol", { class: "motion-steps motion-flow" });
  private items: StepItem[] = [];
  private current = -1;
  private readonly why = whyBox();

  constructor(private readonly id: MotionId, caption: MotionCaption, private readonly go: (index: number) => void, items: StepItem[], private readonly tags?: Iterable<[{ text: string }, HTMLElement]>) {
    this.detail = this.why.element;
    this.setItems(items);
    caption.onStep((index) => this.show(index));
  }

  setItems(items: StepItem[]): void {
    this.items = items;
    this.list.replaceChildren(...items.map((item, i) => h("li", { "data-key": item.key },
      h("button", { type: "button", class: "motion-flow-item", onClick: () => this.go(i) }, item.title))));
    const index = this.current;
    this.current = -1;
    if (index >= 0 && index < items.length) this.show(index);
  }

  show(index: number): void {
    if (index === this.current || !this.items[index]) return;
    this.current = index;
    for (const [i, li] of [...this.list.children].entries()) {
      li.classList.toggle("on", i === index);
      li.classList.toggle("done", i < index);
    }
    const lesson = stepLesson(this.id, this.items[index].key);
    this.why.set(lesson?.why);
    if (this.tags) focusTags(this.tags, lesson?.focus);
  }
}
