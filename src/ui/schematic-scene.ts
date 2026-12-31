import type * as THREE from "three";
import { termById } from "../content";
import { h } from "../dom";
import { spanAt, spanStart } from "../motions";
import { tag as tagElement } from "../motion-models/common";
import type { SchematicModel, SchematicTagSpec } from "../motion-models/schematic";
import { schematicQuestion, type SchematicMotionInfo } from "../schematic-motions";
import type { SchematicTag } from "../viewer";
import type { AppContext } from "./context";
import { GUIDE_STOP, MotionCaption } from "./motion-caption";
import { motionCheck } from "./motion-check";
import { focusTags } from "./motion-lesson";
import { stageModel, viewChips } from "./motion-models";
import { axisLabel, chart, CHART_W, el, relatedTerms, type Player } from "./motions";
import { choice, organPanel, pickedBox, whyBox } from "./motion-panel";

/**
 * 動きの図鑑の新しい模型の動き（骨格筋の収縮・嚥下・胎児循環。docs/動きの図鑑.md「動きを増やす」）の共通の画面。
 * 模型（src/motion-models/ の SchematicModel）を1周の位置 u で動かし、字幕・学ぶ流れ（何が起きる・ここを見る・なぜ）・
 * グラフ・札・覚えること・確かめるを、内容（src/schematic-motions.ts）から作る。関節と筋の動きの画面と同じ並び
 */
export async function schematicScene(ctx: AppContext, player: Player, info: SchematicMotionInfo, build: () => SchematicModel | Promise<SchematicModel>): Promise<void> {
  const { viewer } = ctx;
  ctx.hint("読み込み中…");
  const model = await build();
  if (ctx.signal.aborted) return;
  ctx.hint("");
  const root = stageModel(ctx, model.root);
  const period = () => info.period;
  player.defaultSpeed(info.speed);
  let option = model.options?.initial ?? "";
  let quiz = false;

  // ---------------------------------------------------------------- 字幕と学ぶ流れ
  const spans = info.spans;
  const caption = new MotionCaption(ctx, player, (i) => player.seek(spanStart(spans, i, player.guided ? GUIDE_STOP : undefined), period()),
    spans.map((span) => ({ label: info.text[span.key]?.ja ?? span.key, width: span.to - span.from, share: span.to - span.from })), period);
  const frame = (from = model.views[0][1], only?: THREE.Object3D, zoom?: number) => viewer.frameSchematic(from, zoom ?? model.zoom ?? 1, only);
  // 初めは見る向きの1つめ（寄せて映す部品があればそれを）
  const first = () => frame(model.views[0][1], model.views[0][2], model.views[0][3]);
  first();
  // おまかせの向き: 区分が変わるたびに、その区分で見る所へ寄る。指で動かすか、ほかの向きを選ぶと止まる
  let auto = !!model.follow;
  let shown = 0;
  const show = (index: number) => {
    shown = index;
    const [, from, only, zoom] = model.views[index];
    frame(from, only, zoom);
  };
  const views = viewChips([...(model.follow ? [["おまかせ", () => {
    setAuto(true);
    show(model.follow![Math.max(0, stepNow)]);
  }] as [string, () => void]] : []), ...model.views.map(([label], i): [string, () => void] => [label, () => {
    setAuto(false);
    show(i);
  }])]);
  let stepNow = 0;
  const setAuto = (on: boolean) => {
    auto = on;
    if (model.follow) views.firstElementChild!.classList.toggle("on", on);
    if (model.follow) views.firstElementChild!.setAttribute("aria-pressed", String(on));
  };
  setAuto(auto);
  if (model.follow) {
    const moved = () => setAuto(false);
    viewer.onViewMoved = moved;
    ctx.signal.addEventListener("abort", () => {
      if (viewer.onViewMoved === moved) viewer.onViewMoved = null;
    });
  }
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (!ctx.signal.aborted) show(shown);
  }));

  // ---------------------------------------------------------------- 札
  const tags = new Map<SchematicTagSpec, { element: HTMLElement; text: string; note: HTMLElement; noteText: string | undefined }>();
  const list: SchematicTag[] = model.tags.map((spec) => {
    const element = tagElement(spec.text, spec.kind);
    // 初めは字の無い札（あとで字が出る）にも字の置き場を作る（無いと、毎コマ書き換える字が小さい字〈note〉の方に入った）
    if (!element.firstChild) element.append(document.createTextNode(""));
    if (spec.minor) element.classList.add("minor");
    const note = h("small", {}, spec.note ?? "");
    note.hidden = !spec.note;
    element.append(note);
    tags.set(spec, { element, text: spec.text, note, noteText: spec.note });
    return { element, at: spec.at, object: root };
  });
  viewer.setTags(list);
  viewer.setTagClear(model.clear ?? null);
  const byKey = () => [...tags].map(([spec, t]): [{ text: string }, HTMLElement] => [{ text: spec.key }, t.element]);

  // ---------------------------------------------------------------- 粒
  const dots = model.dots ? viewer.setDots(model.dots.capacity, model.dots.radius, model.dots.style) : null;

  // ---------------------------------------------------------------- 今の時期
  const nowName = h("strong", { class: "motion-now-name" });
  const nowNote = h("p", { class: "motion-now-note" });
  const nowWhy = whyBox();
  const flow = h("ol", { class: "motion-steps motion-flow joint-flow" }, ...spans.map((span, i) => h("li", {},
    h("button", { type: "button", class: "motion-flow-item", onClick: () => caption.go(i) }, info.text[span.key]?.ja ?? span.key))));
  let focus: string[] | undefined;
  caption.onStep((index) => {
    stepNow = index;
    if (auto && model.follow![index] !== shown) show(model.follow![index]);
    const text = info.text[spans[index].key];
    nowName.textContent = text?.ja ?? "";
    nowNote.textContent = text?.note ?? "";
    nowWhy.set(text?.why);
    for (const [i, li] of [...flow.children].entries()) {
      li.classList.toggle("on", i === index);
      li.classList.toggle("done", i < index);
    }
    focus = text?.focus;
    focusTags(byKey(), quiz ? undefined : focus);
  });

  // ---------------------------------------------------------------- 番号つきの動きの一覧（嚥下の咽頭期の ①〜⑥ など）
  const stepItems = info.steps?.items ?? [];
  const stepRows = stepItems.map((item) => h("li", {}, h("button", { type: "button", onClick: () => player.seek(item.at, period()) },
    h("b", { class: "motion-numbered-mark" }, item.mark), h("span", {}, h("strong", {}, item.label), h("small", {}, item.note)))));
  const stepBox = info.steps ? h("section", { class: "motion-numbered", "aria-label": info.steps.title }, h("h3", {}, info.steps.title),
    info.steps.lead ? h("p", { class: "motion-numbered-lead" }, info.steps.lead) : "", h("ol", {}, ...stepRows)) : "";

  // ---------------------------------------------------------------- グラフ
  const series = info.series ?? [];
  const rowH = 64;
  const graph = series.length ? chart(24 + series.length * (rowH + 12), series.map((s, k) => ({
    values: Array.from({ length: 96 }, (_, i) => s.value(i / 96)), color: s.color, min: s.min, max: s.max, top: 24 + k * (rowH + 12), height: rowH, width: 2.4,
  })), (svg, x) => {
    for (const span of spans) {
      svg.append(el("line", { x1: x(span.from), x2: x(span.from), y1: 0, y2: 24 + series.length * (rowH + 12), stroke: "#e3ddd2", "stroke-width": 1 }));
      // 名前は区分の幅に入る字数だけ（となりと重ならないように）
      const room = Math.floor((x(span.to) - x(span.from)) / 10.5);
      if (room >= 3) svg.append(el("text", { x: (x(span.from) + x(span.to)) / 2, y: 14, class: "motion-band", "text-anchor": "middle" }, (info.text[span.key]?.ja ?? span.key).split("（")[0].slice(0, Math.min(7, room))));
    }
    series.forEach((s, k) => {
      axisLabel(svg, s.label, 24 + k * (rowH + 12) + rowH / 2 + 4, s.color);
      svg.append(el("text", { x: CHART_W - 10, y: 24 + k * (rowH + 12) + 12, class: "motion-legend", "text-anchor": "end", fill: s.color }, s.legend));
    });
  }, (u) => player.seek(u, period()), `${info.ja}の1周のグラフ`) : null;

  // ---------------------------------------------------------------- 毎コマ
  const narrow = matchMedia("(max-width: 720px)");
  const values = h("p", { class: "motion-volume" });
  player.onFrame((time, dt) => {
    const u = (time / period()) % 1;
    const result = model.update(u, dt, { dots, option, quiz }) ?? {};
    if (dots) viewer.dotsChanged(result.count ?? dots.capacity);
    const at = spanAt(spans, u);
    const text = info.text[spans[at.index].key];
    caption.update(at.index, at.frac, text?.ja ?? "", text?.note ?? "", text?.look);
    graph?.cursor(u);
    let latest = -1;
    for (const [i, item] of stepItems.entries()) {
      const on = item.value(u) > 0.5;
      if (on) latest = i;
      if (stepRows[i].classList.contains("on") !== on) stepRows[i].classList.toggle("on", on);
    }
    for (const [i, row] of stepRows.entries()) if (row.classList.contains("now") !== (i === latest)) row.classList.toggle("now", i === latest);
    // 動く所をよける模型は、再生している間は札を名前だけに（説明は字幕にある）。止めると説明も出す
    const quiet = !!model.clear && player.playing;
    // スマホ（3Dが小さい）で再生している間は、今の時期で光らせる札・番号・旅をするものだけ（引き出し線がのどの上に増えないように）
    const few = quiet && narrow.matches;
    for (const [k, [spec, t]] of [...tags].entries()) {
      // 模型は札の位置を新しい配列に置きかえることがあるので、毎コマ渡し直す
      list[k].at = spec.at;
      // 置き場が足りないときに残す順: 今の時期で光らせる札 → 番号・旅をするもの → ほか → スマホで出さない札
      list[k].rank = t.element.classList.contains("focus") ? 0 : spec.kind === "step" || spec.kind === "tracer" ? 1 : spec.minor ? 3 : 2;
      const hidden = !spec.text || (!!spec.only && spec.only !== option) || (few && list[k].rank! > 1);
      if (t.element.hidden !== hidden) t.element.hidden = hidden;
      if (spec.text !== t.text) {
        t.text = spec.text;
        t.element.firstChild!.textContent = spec.text;
      }
      const note = quiet && spec.kind !== "step" ? undefined : spec.note;
      if (note !== t.noteText) {
        t.noteText = note;
        t.note.textContent = note ?? "";
        t.note.hidden = !note;
      }
    }
  });

  // ---------------------------------------------------------------- 欄
  const picked = pickedBox();
  viewer.onSchematicPick = (id) => {
    const found = id ? model.picks[id] : null;
    if (!found) return;
    const [ja, termId] = found;
    const term = termId ? termById.get(termId) : undefined;
    picked.replaceChildren("タップした所：", h("b", {}, ja), ...(term ? [h("span", { class: "muted", lang: "en" }, ` ${term.en} `), h("a", { href: `#/explore/${term.id}` }, "図鑑で見る ›")] : []));
  };
  const related = info.related.filter((id) => termById.has(id));
  organPanel(ctx, caption, {
    title: info.ja,
    en: info.en,
    now: [nowName, nowNote, nowWhy.element, values],
    see: [
      stepBox,
      // 3Dで動く流れ・点の色の意味（嚥下の空気の流れなど）
      info.marks ? h("section", { class: "motion-marks", "aria-label": "3Dの色の意味" }, h("h3", {}, "3Dの色の意味"),
        h("ul", {}, ...info.marks.map((mark) => h("li", { class: mark.color ? "" : "plain" },
          mark.color ? h("i", { style: `background:${mark.color}`, "aria-hidden": "true" }) : "", mark.label)))) : "",
      model.options ? choice(model.options.label, model.options.values, option, (value) => {
        option = value;
      }) : "",
      graph?.svg ?? "",
    ],
    goals: info.goals,
    flowTitle: "流れ",
    flow,
    points: info.points,
    check: motionCheck(ctx, {
      make: (rng) => schematicQuestion(rng, info),
      show: (q) => player.seek(q.u ?? 0, period()),
      mask: (on) => {
        quiz = on;
        caption.mask(on);
        focusTags(byKey(), on ? undefined : focus);
      },
    }),
    views,
    period,
    unit: info.unit,
    about: info.setup,
    more: [
      ...(info.facts?.length ? [h("h3", { class: "list-title" }, "数値の目安"), h("dl", { class: "motion-facts" }, ...info.facts.flatMap(([k, v]) => [h("dt", {}, k), h("dd", {}, v)]))] : []),
      ...(related.length ? [h("h3", { class: "list-title" }, "関係する語"), relatedTerms(related)] : []),
      h("p", { class: "plate-credit muted" }, info.credit),
    ],
  }, picked);
}
