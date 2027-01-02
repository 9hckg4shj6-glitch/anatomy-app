import { canSpeak, speak, stopSpeaking } from "../audio";
import { termById, type Term } from "../content";
import { h } from "../dom";
import { catalog, loadLesson } from "../osteology/catalog";
import { guideGroups, guideLessons, guideMatches, guideOf, guidePlaces, type GuidePlace } from "../osteology/guide";
import { osteologyStage, type StageState } from "../osteology/scene";
import type { Lesson } from "../osteology/types";
import type { AppContext } from "./context";
import { etymLine, guideBox, labelOf, rubyName } from "./osteology-lesson";

/**
 * 骨の説明の一覧（#/osteology/bones。#/osteology/bones/<語ID> はその骨を開いて出す）。docs/骨学の学習.md の「骨の説明の一覧」。
 * 地域（content/osteology/bone-guide.json の groups）を札で選び、その地域の骨だけを出す（82語を1列に並べない）。名前・読み・英語では全部の地域から探せる。名前を押すと3Dでその骨が光り、
 * 説明（どこ・形と目印・はたらき）・語源と、その骨を扱うレッスンへのリンクを出す。3Dの骨を押しても開く。
 * 読むだけの画面なので、記録（進み具合・学んだ語・復習）には何も書かない
 */
export async function bonesScreen(ctx: AppContext, openId: string): Promise<void> {
  ctx.hint("");
  const tours = await loadTours();
  if (ctx.signal.aborted) return;
  const hidden = seeThroughBones(tours);
  const stage = osteologyStage(ctx, "vertebral-column", []);
  ctx.signal.addEventListener("abort", () => stage.clear());
  const whole: StageState = { scope: "whole", view: "front", glow: [], label: null };
  void stage.apply(whole);

  let opened: string | null = null;
  const rows = new Map<string, { item: HTMLElement; button: HTMLElement; detail: HTMLElement }>();
  const groups = guideGroups.map((group) => {
    const items = group.bones.flatMap((id) => {
      const term = termById.get(id);
      if (!term || !guideOf(id)) return [];
      const detail = h("div", { class: "ost-bone-detail", hidden: true });
      const button = h("button", { class: "ost-bone-row", type: "button", "aria-expanded": "false", onClick: () => open(opened === id ? null : id) },
        rubyName(term, "ost-bone-ja"),
        h("span", { class: "ost-bone-en", lang: "en" }, term.en));
      const item = h("li", {}, button, detail);
      rows.set(id, { item, button, detail });
      return [item];
    });
    const title = h("h3", { class: "list-title", id: `ost-bones-${group.id}` }, group.title);
    const list = h("ul", { class: "home-card ost-bone-list" }, ...items);
    return { group, title, list };
  });

  /** その骨を開く（ほかは閉じる）。null で閉じて全身に戻す */
  const open = (id: string | null, scroll = false) => {
    if (opened && rows.has(opened)) {
      const row = rows.get(opened)!;
      row.button.setAttribute("aria-expanded", "false");
      row.detail.hidden = true;
      row.detail.replaceChildren();
    }
    opened = id;
    const row = id ? rows.get(id) : undefined;
    const term = id ? termById.get(id) : undefined;
    if (!id || !row || !term) {
      void stage.apply(whole);
      return;
    }
    const places = guidePlaces(tours, id);
    row.button.setAttribute("aria-expanded", "true");
    row.detail.hidden = false;
    row.detail.replaceChildren(
      sayButton(term),
      guideBox(term),
      etymLine(term),
      lessonLinks(id, places),
    );
    void stage.apply(boneState(id, places, hidden.has(id)));
    // 3Dの骨・アドレスから開いたときは、その行を3Dのすぐ下へ（一度に送ってから、説明の頭が入るか確かめる）
    if (scroll) scrollUnderStage(row.item, true);
    revealUnderStage(row.button, row.detail);
  };

  // 3Dの骨を押したら、その骨の説明を開く（重なる語は部品の少ない語＝いちばん細かい語。第7肋骨なら胸郭・肋骨ではなく真肋）
  ctx.viewer.onPick = (element) => {
    if (!element) return;
    const hits = [...rows.keys()].filter((id) => ctx.index.terms[id]?.elements.includes(element));
    hits.sort((a, b) => ctx.index.terms[a].elements.length - ctx.index.terms[b].elements.length);
    const id = hits[0];
    if (!id) return;
    reveal(id);
    open(id, true);
  };

  const empty = h("p", { class: "muted", hidden: true, role: "status" }, "見つかりませんでした。骨の名前（ひらがな・英語でも）で探せます。");
  const input = h("input", {
    class: "search", type: "search", placeholder: "骨の名前で探す（読み・英語でも）", "aria-label": "骨の説明を探す", enterkeyhint: "search",
  }) as HTMLInputElement;
  /** いま出している地域（探しているあいだは全部の地域から） */
  let area = guideGroups[0].id;
  /** その骨の行が見えるように、地域を選び直す */
  const reveal = (id: string) => {
    const group = guideGroups.find((item) => item.bones.includes(id));
    if (!rows.get(id)?.item.hidden || !group) return;
    input.value = "";
    area = group.id;
    filter();
  };
  const filter = () => {
    const query = input.value.trim();
    let shown = 0;
    for (const { group, title, list } of groups) {
      let any = false;
      for (const id of group.bones) {
        const row = rows.get(id);
        if (!row) continue;
        const hit = query ? guideMatches(id, query) : group.id === area;
        row.item.hidden = !hit;
        any ||= hit;
        if (hit) shown++;
      }
      // 見出しは探しているあいだだけ（ふだんは選んだ札が見出しの代わり）
      title.hidden = !any || !query;
      list.hidden = !any;
    }
    empty.hidden = shown > 0;
    for (const [id, chip] of chips) {
      const on = !query && id === area;
      chip.classList.toggle("on", on);
      chip.setAttribute("aria-pressed", String(on));
    }
  };
  input.addEventListener("input", filter);
  const chips = new Map(guideGroups.map((group) => [group.id, h("button", {
    class: "chip", type: "button",
    onClick: () => {
      input.value = "";
      area = group.id;
      filter();
      if (opened) open(null);
    },
  }, group.title)]));
  filter();

  ctx.panel.replaceChildren(h("div", { class: "home ost-top ost-bones" },
    h("div", { class: "tab-head" }, h("h2", {}, "骨の説明")),
    h("p", { class: "muted ost-lead" }, `骨${rows.size}語の、場所・形・はたらき。名前か、3Dの骨を押すと出ます。`),
    input,
    h("div", { class: "ost-bone-jumps", role: "group", "aria-label": "地域を選ぶ" }, ...chips.values()),
    empty,
    ...groups.flatMap(({ title, list }) => [title, list]),
  ));
  ctx.panel.scrollTop = 0;
  window.scrollTo({ top: 0 });
  if (openId && rows.has(openId)) {
    reveal(openId);
    open(openId, true);
  }
}

/** 英語の発音（名前は押した行に出ているので、ここは発音だけ。聞けない端末では出さない） */
export function sayButton(term: Term): HTMLElement {
  const button = h("button", { class: "ghost-button ost-bone-say", type: "button", hidden: true, onClick: () => { stopSpeaking(); void speak(term); } },
    h("span", { "aria-hidden": "true" }, "🔊 "), "英語の発音を聞く");
  void canSpeak(term).then((ok) => { button.hidden = !ok; });
  return button;
}

/** 全身めぐりのレッスン（骨が出る節と向き・外から見えない骨を知るため。小さい JSON を開いたときに読む） */
export async function loadTours(): Promise<Lesson[]> {
  return (await Promise.all(catalog.filter((entry) => entry.kind === "tour" && !entry.starter).map((entry) => loadLesson(entry.id))))
    .flatMap(({ lesson }) => (lesson ? [lesson] : []));
}

/** 外から見えない骨（全身めぐりで、周りを薄くして名前を選ぶ問題の骨＝篩骨・涙骨・口蓋骨・鋤骨・下鼻甲介）。一覧でも周りを薄くして光らせる */
export function seeThroughBones(lessons: Lesson[]): Set<string> {
  return new Set(lessons.flatMap((lesson) => lesson.checks.filter((check) => check.seeThrough).map((check) => check.targetId)));
}

/** 手と足・腕と脚の骨は、本人の右の1本に寄せる（左右の両方を入れると小さくなる） */
const RIGHT_ONLY = new Set(guideGroups.filter((group) => ["upper", "hand", "lower", "foot"].includes(group.id)).flatMap((group) => group.bones));

/** 一覧で骨を開いたときの3D（全身のまま、その骨に寄せて光らせる。向きは全身めぐりでその骨を見せた向き） */
export function boneState(id: string, places: GuidePlace[], seeThrough: boolean): StageState {
  const view = places.find((place) => place.view !== "top")?.view ?? "frontRight";
  const right = RIGHT_ONLY.has(id);
  const term = termById.get(id)!;
  return {
    scope: "whole", view, glow: [id], focus: [id], side: right ? "right" : null, label: labelOf(term),
    ...(seeThrough ? { isolate: true } : {}),
  };
}

/** その骨を扱うレッスン（全身めぐりは出る節の名前を添える。理解を深めるのレッスンは要約を） */
function lessonLinks(id: string, places: GuidePlace[]): HTMLElement | string {
  const entries = guideLessons(catalog, places, id);
  if (!entries.length) return "";
  return h("div", { class: "ost-bone-lessons" },
    h("p", { class: "ost-bone-lessons-title" }, "この骨を扱うレッスン"),
    h("ul", { class: "home-list ways" }, ...entries.map((entry) => {
      const steps = places.filter((place) => place.lessonId === entry.id).map((place) => `「${place.stepTitle}」`);
      return h("li", {}, h("a", { class: "home-item", href: `#/osteology/lesson/${entry.id}` },
        h("span", { class: "home-item-icon ost-mark", style: "--item:#8a6d3b", "aria-hidden": "true" }, entry.mark ?? (termById.get(entry.boneId)?.ja ?? "").slice(0, 1)),
        h("span", { class: "home-item-text" },
          h("span", { class: "home-item-title" }, entry.title),
          h("span", { class: "home-item-sub" }, steps.length ? `${steps.join("")}の節` : entry.summary))));
    })));
}

/** 上に留まる3Dの下の端（3Dの下の境目の帯を含む。3Dが上に留まっていなければ 0） */
function stageBottom(): number {
  const stage = document.getElementById("stage")?.getBoundingClientRect();
  if (!stage || stage.top >= 80 || stage.bottom >= innerHeight / 2 + 100) return 0;
  const splitter = document.querySelector(".splitter")?.getBoundingClientRect();
  return splitter && splitter.height > 0 && Math.abs(splitter.top - stage.bottom) < 4 ? splitter.bottom : stage.bottom;
}

/** 下のタブ（見えていれば）の上の端 */
function footTop(): number {
  const bar = document.getElementById("tabbar")?.getBoundingClientRect();
  return bar && bar.height > 0 && bar.top < innerHeight ? bar.top : innerHeight;
}

/** 欄だけが流れる画面（PC など）なら欄、そうでなければページを送る */
function scroller(el: HTMLElement): HTMLElement | Window {
  const panel = el.closest<HTMLElement>(".panel");
  return panel && panel.scrollHeight > panel.clientHeight && getComputedStyle(panel).overflowY !== "visible" ? panel : window;
}

const still = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** 見出し・行を3Dの下へ送る（instant なら一度に） */
function scrollUnderStage(el: HTMLElement, instant = false): void {
  const target = scroller(el);
  const top = target === window ? stageBottom() : (target as HTMLElement).getBoundingClientRect().top;
  target.scrollBy({ top: el.getBoundingClientRect().top - top - 8, behavior: instant || still() ? "auto" : "smooth" });
}

/**
 * 開いた説明が下のタブに隠れていれば、押した行が3Dの下に残る範囲で送る（src/ui/osteology-lesson.ts の revealBelow と同じ考え）
 */
function revealUnderStage(row: HTMLElement, box: HTMLElement): void {
  requestAnimationFrame(() => {
    const target = scroller(box);
    const rect = box.getBoundingClientRect();
    const top = target === window ? stageBottom() : (target as HTMLElement).getBoundingClientRect().top;
    const bottom = target === window ? footTop() : (target as HTMLElement).getBoundingClientRect().bottom;
    const below = rect.bottom + 8 - bottom;
    const room = row.getBoundingClientRect().top - top - 8;
    const need = below > 0 ? Math.min(below, room) : 0;
    if (need > 0) target.scrollBy({ top: need, behavior: still() ? "auto" : "smooth" });
  });
}
