import { systems, termById, type Term } from "../content";
import { db, nowIso } from "../db";
import { h } from "../dom";
import type { Vec3 } from "../landmarks";
import { SAME_TAP, modelModeOf, nextLayer, type ModelMode } from "../model-state";
import { preferences, setPreference } from "../settings";
import { landmarkHomes, motionPlayer, sceneFor, termAt, type AppContext } from "./context";
import { freeModel } from "./model-free";
import { EXAMPLES, handOver, has3d, icon, layersRow, openSearch, remember, revealBelowStage, say, stageRail, takeHandoff } from "./model-kit";
import { segmented } from "./settings-kit";
import { systemPicker } from "./system-picker";
import { tabIntro } from "./tab-intro";
import { termCard } from "./term-card";

/** 前に選んだ使い方（見る・自由に操作）を残す db.settings のキー。下のタブの #/model はこれで開く */
const MODE_KEY = "modelMode";

const MODES: { id: ModelMode; label: string }[] = [
  { id: "look", label: "見る" },
  { id: "free", label: "自由に操作（上級）" },
];

/**
 * 3D模型（#/model。下のタブ）。使い方を2つに分ける（docs/普段使い.md「3D模型の2つの使い方」・docs/3D模型の使いやすさ.md）。
 * 見る（#/model/look）は部位をタップすると、その場に図鑑の説明が出る。
 * 自由に操作（#/model/free。src/ui/model-free.ts）は人体模型のように部品をいじる（上級者向け）。#/model は前に選んだほう（はじめは見る）
 */
export async function modelScreen(ctx: AppContext, arg = ""): Promise<void> {
  const saved = (await db.settings.get(MODE_KEY))?.value;
  const mode = modelModeOf(arg, saved);
  if (mode !== saved) void db.settings.put({ key: MODE_KEY, value: mode, updatedAt: nowIso() });
  const intro = await tabIntro("model");
  if (ctx.signal.aborted) return;
  ctx.signal.addEventListener("abort", () => (ctx.viewer.modelInset = { top: 0, bottom: 0 }), { once: true });
  if (mode === "free") await freeModel(ctx, (selected, find) => head(ctx, mode, selected, find), intro);
  else await lookModel(ctx, intro);
}

/**
 * 欄の頭: 使い方の切り替えの帯と「部位を探す」を1行に（スマホで3Dの下の空きが約180pxしかないので、見出しは読み上げだけに）。
 * selected は今選んでいる語（切り替えた先でも選んだままにする）
 */
function head(ctx: AppContext, mode: ModelMode, selected: () => string | null, find: (term: Term) => void): HTMLElement {
  return h("div", { class: "model-head" },
    h("h2", { class: "visually-hidden" }, "3D模型"),
    segmented("3D模型の使い方", MODES.map((item) => ({ value: item.id, label: item.label })), mode, (value) => {
      if (value === mode) return;
      handOver({ termId: selected(), view: ctx.viewer.view });
      // 札がすべるのを見せてから画面を作り直す
      setTimeout(() => (location.hash = `#/model/${value}`), 180);
    }),
    h("button", { class: "model-find", type: "button", "aria-haspopup": "dialog", "aria-label": "部位を探す", onClick: () => openSearch(ctx, find) }, icon("search"), h("span", {}, "探す")),
  );
}

/** 見るの系統の並びの終わりに置く、3Dの体を切り替えるボタン（押すと設定の「3Dの体」も変わる） */
function bodyChip(ctx: AppContext): HTMLElement {
  const label = () => (preferences.body === "male" ? "女性の体にする" : "男性の体にする");
  const chip: HTMLButtonElement = h("button", {
    class: "chip", type: "button", onClick: async () => {
      await setPreference("body", preferences.body === "male" ? "female" : "male");
      chip.textContent = label();
      ctx.viewer.bodyChanged();
    },
  }, label());
  return chip;
}

/** 見るで最後に見ていた系統・選んだ語・視点（アプリを開いている間。ほかのタブへ行って戻っても同じ所から） */
let lookKept: { system: string; termId: string | null; view: [Vec3, Vec3] } | null = null;

/** 3Dの下の系統のボタンの高さ（映すときに、足が隠れないように空ける） */
const PICKER_HEIGHT = 60;

/**
 * 見る（#/model/look）: 系統を1つ選んで3Dを回し、部位をタップすると、欄にその語の図鑑の説明（語のカード）が出る。
 * 3Dではその語を光らせ、名前の札を付ける。同じ所をもう一度タップすると1つ奥の部位を選び、手前は透かす。
 * 寄って見る・図鑑で開く（関係する語・演習などはそちら）。隠す・取り外すなどは「自由に操作で開く」から
 */
async function lookModel(ctx: AppContext, intro: HTMLElement | ""): Promise<void> {
  const { viewer, panel, tools, index, signal } = ctx;
  const passed = takeHandoff();
  const bodySystems = systems.filter((system) => index.systems[system.id]);
  const keptTerm = termById.get((passed ? passed.termId : lookKept?.termId) ?? "") ?? null;
  let selected: Term | null = keptTerm && has3d(ctx, keptTerm) ? keptTerm : null;
  let shown = (passed && selected?.system) || (lookKept && bodySystems.some((system) => system.id === lookKept!.system) ? lookKept.system : "skeletal");
  const view = passed?.view ?? lookKept?.view;
  /** 最後にタップした所と、そこに重なっている語（手前から） */
  let tapped: { x: number; y: number; eye: Vec3; terms: Term[] } | null = null;
  signal.addEventListener("abort", () => {
    viewer.playAction(null);
    lookKept = { system: shown, termId: selected?.id ?? null, view: viewer.view };
  }, { once: true });

  const depth = () => (tapped && selected ? tapped.terms.indexOf(selected) : -1);
  const paint = () => {
    // 奥の語を選んだら、手前に重なっている語を透かす
    viewer.setPeel([], depth() > 0 ? tapped!.terms.slice(0, depth()).map((term) => term.id) : []);
    viewer.highlight(selected ? [selected.id] : []);
    viewer.setLabel(selected?.id ?? null, selected?.ja ?? "");
  };

  // ───── 3Dの下の系統のボタン・重なっている部位・（3Dを大きくしている間の）名前 ─────
  const picker = systemPicker(bodySystems, shown, (systemId) => void choose(systemId), signal, [bodyChip(ctx)]);
  const float = h("div", { class: "model-float" });
  document.getElementById("stage")!.append(float);
  signal.addEventListener("abort", () => float.remove(), { once: true });
  tools.replaceChildren(picker.element);
  /** 選んだ語にどの系統まで出すか（ほかの系統の器官の上の部位は、その器官の系統も） */
  const scene = (systemId: string) => {
    const base = sceneFor(systemId);
    const homes = selected?.system === systemId ? landmarkHomes(selected).filter((id) => id !== systemId && !base.context?.includes(id)) : [];
    return homes.length ? { ...base, context: [...(base.context ?? []), ...homes] } : base;
  };
  const choose = async (systemId: string) => {
    shown = systemId;
    picker.mark(systemId);
    // ほかの系統の語を選んでいたら、選ぶのをやめる（光らせる部品が出ていないので）
    if (selected && selected.system !== systemId) select(null);
    await viewer.show(scene(systemId));
    if (signal.aborted) return;
    paint();
  };

  const detail = h("div", { class: "model-look" });
  const select = (term: Term | null) => {
    viewer.playAction(null);
    selected = term;
    if (!term || !tapped?.terms.includes(term)) tapped = null;
    if (term) remember(term.id);
    paint();
    render();
    say(ctx, term ? "" : "部位をタップ");
  };
  const near = (term: Term, from?: Vec3) => (from ? viewer.frameModel(from, index.terms[term.id]?.elements) : viewer.focus(term.id, 3.2));
  /** 探した部位・説明の中の用語の「3Dで見る」: 3Dのある語はここで（系統が違えば出し直して）選ぶ。無い語（方向・面など）は図鑑で */
  const open = async (word: Term) => {
    if (!has3d(ctx, word)) {
      location.hash = `#/explore/${word.id}`;
      return;
    }
    tapped = null;
    selected = word;
    await choose(word.system);
    if (signal.aborted || selected !== word) return;
    select(word);
    near(word);
    reveal();
  };
  const reveal = () => revealBelowStage(panel, detail);

  function render(): void {
    const at = depth();
    float.replaceChildren(
      selected ? h("div", { class: "model-namebar" },
        h("span", {}, h("b", {}, selected.ja), h("small", { lang: "en" }, selected.en)),
        h("button", { class: "chip", type: "button", onClick: () => { ctx.expand(false); reveal(); } }, "説明を読む")) : "",
      at >= 0 ? layersRow(tapped!.terms.map((term) => term.ja), at, (i) => select(tapped!.terms[i])) : "",
    );
    if (!selected) {
      const examples = EXAMPLES.map((id) => termById.get(id)).filter((term): term is Term => !!term && has3d(ctx, term));
      detail.replaceChildren(h("div", { class: "model-empty" },
        h("p", {}, h("b", {}, "部位をタップすると、説明が出ます")),
        h("p", { class: "muted" }, "同じ所をもう一度タップすると、1つ奥の部位へ。筋・心臓・内臓・神経などは、3Dの下のボタンで切り替えます。"),
        h("div", { class: "chip-list model-examples", role: "group", "aria-label": "部位の例" }, ...examples.map((term) => h("button", { class: "chip", type: "button", onClick: () => void open(term) }, term.ja))),
      ), h("p", { class: "model-more" }, h("a", { class: "text-link", href: "#/explore" }, "系統を重ねて見る・保存した見え方（図鑑） ›")));
      return;
    }
    const term = selected;
    detail.replaceChildren(
      termCard(term, { open: (word) => void open(word), motion: motionPlayer(ctx, term) }),
      h("div", { class: "model-look-actions" },
        h("button", { class: "ghost-button", type: "button", onClick: () => near(term) }, "寄って見る"),
        h("a", { class: "ghost-button", href: `#/explore/${term.id}` }, "図鑑で開く ›"),
        h("button", { class: "ghost-button", type: "button", onClick: () => {
          handOver({ termId: term.id, view: viewer.view });
          location.hash = "#/model/free";
        } }, "自由に操作で開く ›"),
        h("button", { class: "ghost-button", type: "button", onClick: () => { select(null); whole(); } }, "選ぶのをやめる"),
      ),
    );
  }

  viewer.onPick = (elementId, point, _normal, tap) => {
    const eye = viewer.view[1];
    // 同じ所を続けてタップ（視点もそのまま）: 1つ奥へ
    if (tap && tapped && selected && tapped.terms.length > 1 && Math.hypot(tap.x - tapped.x, tap.y - tapped.y) < SAME_TAP && tapped.eye.every((v, k) => Math.abs(v - eye[k]) < 1e-4)) {
      select(tapped.terms[nextLayer(tapped.terms.map((term) => term.id), selected.id)]);
      reveal();
      return;
    }
    const term = termAt(ctx, elementId, point);
    const layers = (tap?.layers ?? []).map((layer) => termAt(ctx, layer.element, layer.point)).filter((item): item is Term => !!item);
    tapped = tap && term ? { x: tap.x, y: tap.y, eye, terms: [...new Set([term, ...layers])] } : null;
    select(term);
    if (term) reveal();
  };
  viewer.onHover = (elementId, point) => {
    const term = termAt(ctx, elementId, point);
    return term && term !== selected ? term.ja : null;
  };
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && selected && !document.querySelector("dialog[open]") && !(event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement)) select(null);
  }, { signal });

  viewer.modelInset = { top: 8, bottom: PICKER_HEIGHT };
  const whole = (from: Vec3 = [0, 0, 1], animate = true) => viewer.frameModel(from, undefined, { whole: true, animate });
  stageRail(ctx, { view: (from) => (selected ? near(selected, from) : whole(from)), whole: () => whole() });

  // 説明はタブの1行の説明より上に（スマホでタップしたとき、3Dのすぐ下に出るように）
  panel.replaceChildren(h("div", { class: "set-page model-page" }, head(ctx, "look", () => selected?.id ?? null, (term) => void open(term)), detail, intro));
  render();
  say(ctx, selected ? "" : "部位をタップ");
  await choose(shown);
  if (signal.aborted) return;
  if (view) viewer.setView(view, false);
  else whole(undefined, false);
  if (passed && selected) reveal();
}
