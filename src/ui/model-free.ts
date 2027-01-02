import { systemById, systems, termById, type Term } from "../content";
import { db, nowIso } from "../db";
import { h } from "../dom";
import type { Vec3 } from "../landmarks";
import {
  CUT_LEVELS, History, PRESETS, SAME_TAP, SKIN, STARTERS, cloneState, initialState, isChanged, nextLayer, partAt, partName, presetOf, readSaves, revealed,
  saveName, starterState, toSpec, toggleSystem, toggleThin, veilOf, withOffset, withPart, withPreset, withoutOffset, withoutPart,
  type ModelState, type Part, type SavedModel, type Starter,
} from "../model-state";
import { preferences, setPreference } from "../settings";
import type { PickTap, Section, Sex } from "../viewer";
import { landmarkHomes, type AppContext } from "./context";
import { icon, layersRow, railButton, remember, revealBelowStage, say, stageRail, takeHandoff, type IconName } from "./model-kit";
import { card, foot, group, row, segmented, toggleRow } from "./settings-kit";
import { shortSystemName } from "./system-picker";
import { shortPoint } from "./term-card";

/**
 * 自由に操作（#/model/free。上級者向け）: 人体模型のように、自由に回し・取り外し・透かし・分解し・切って見る。docs/3D模型の使いやすさ.md。
 * よく使う操作は3Dの上に置く（スマホで欄まで送らずに、3Dを大きくしたままでも使えるように）:
 * - 下: 何も選んでいなければ系統の組み合わせ、部品を選ぶとその部品の操作（隠す・薄く・これだけ・外へ・動かす・寄る）
 * - 左: 見る向き・全体・戻す・やり直す
 * 欄は4つの札（部品・系統・切る／分ける・保存）に分け、長く送らなくてよいようにする。
 * 3Dはふだん回すだけで、選んだ部品の「動かす」を押したときだけ、その部品をドラッグで動かせる（「動かし終える」まで。うっかり動かさないように）。
 * 模型の状態はアプリを開いている間は残る（ほかのタブへ行って戻っても、取り外したまま）。名前を付けて残すこともできる
 */

type Tab = "part" | "system" | "cut" | "save";
const TABS: [id: Tab, label: string][] = [["part", "部品"], ["system", "系統"], ["cut", "切る・分ける"], ["save", "保存"]];

/** 離れても残す状態・元に戻す履歴・視点・開いていた札（アプリを開いている間） */
let kept: { state: ModelState; history: History; view: [Vec3, Vec3] | null; tab: Tab } | null = null;

/** 名前を付けて残した模型を入れる db.settings のキー */
const SAVES_KEY = "modelSaves";
const SAVES_MAX = 30;

/** 3Dの体の選び方（設定の「3Dの体」と同じ） */
const BODIES: { value: Sex; label: string }[] = [{ value: "male", label: "男性" }, { value: "female", label: "女性" }];

const SECTION_AXES: { axis: Section["axis"]; label: string; keep: Section["keep"] }[] = [
  { axis: "y", label: "水平断", keep: 1 },
  { axis: "x", label: "矢状断", keep: -1 },
  { axis: "z", label: "前頭断", keep: -1 },
];

/** 3Dを読み込む系統（局所解剖など3Dの部品を持たない系統は除く）と皮膚 */
function modelSystems(ctx: AppContext): { id: string; ja: string; short: string; color: string }[] {
  return [
    ...systems.filter((system) => ctx.index.systems[system.id]).map((system) => ({ id: system.id, ja: system.ja, short: shortSystemName(system.ja), color: system.color })),
    ...(ctx.index.systems[SKIN] ? [{ id: SKIN, ja: "皮膚", short: "皮膚", color: "#e8c9a8" }] : []),
  ];
}

interface Selection {
  /** 押した部品 */
  element: string;
  /** まとまりの大きさ（0 が一番細かい） */
  level: number;
  part: Part;
}

export async function freeModel(ctx: AppContext, head: (selected: () => string | null, find: (term: Term) => void) => HTMLElement, intro: HTMLElement | ""): Promise<void> {
  const { viewer, panel, tools, index, signal } = ctx;
  const passed = takeHandoff();
  const available = modelSystems(ctx);
  const elementsOf = (term: string) => index.terms[term]?.elements ?? [];
  let state: ModelState = kept ? cloneState(kept.state) : initialState();
  const history = kept?.history ?? new History();
  let tab: Tab = kept?.tab ?? "part";
  let saves = readSaves((await db.settings.get(SAVES_KEY))?.value, (id) => viewer.partTerms(id).length > 0);
  if (signal.aborted) return;
  let selection: Selection | null = null;
  /** 最後にタップした所と、そこに重なっている部品（手前から。同じまとまりは1つに） */
  let tapped: { x: number; y: number; eye: Vec3; parts: { element: string; part: Part }[] } | null = null;
  /** 選んだ部品を動かしているか（ふだんは false＝回すだけ） */
  let moving = false;
  /** つまみで細かく濃さを変えるか（ふだんは 出す・透かす・なし のボタンだけ） */
  let fine = false;
  /** スライダーを動かし始める前の状態（離したときに「元に戻す」へ入れる） */
  let editing: ModelState | null = null;

  signal.addEventListener("abort", () => {
    kept = { state: cloneState(state), history, view: viewer.view, tab };
  }, { once: true });

  const nameOf = (part: Part) => partName(part, (id) => termById.get(id)?.ja ?? id);
  const sync = () => {
    viewer.setSection(state.section);
    const done = viewer.setModel(toSpec(state, selection?.part ?? null));
    viewer.setPartLabel(selection?.part.elements ?? null, selection ? nameOf(selection.part) : "");
    return done;
  };

  /** 状態を変える（元に戻せるように前の状態を残す） */
  const change = (next: ModelState, options: { redraw?: boolean } = {}) => {
    if (next === state) return Promise.resolve();
    history.push(state);
    state = next;
    const done = sync();
    if (options.redraw !== false) render();
    return done;
  };
  const travel = (next: ModelState | undefined, hint: string) => {
    if (!next) return;
    state = next;
    if (selection && state.hidden.some((part) => part.elements.includes(selection!.element))) {
      selection = null;
      if (moving) setMoving(false);
    }
    void sync();
    render();
    say(ctx, hint);
  };
  const undo = () => travel(history.undo(state), "1つ戻した");
  const redo = () => travel(history.redo(state), "やり直した");
  /** スライダー: 動かしている間は描き直さず、離したときに1回だけ元に戻す一覧に入れる */
  const slide = (update: (draft: ModelState) => void) => {
    editing ??= cloneState(state);
    const next = cloneState(state);
    update(next);
    state = next;
    void sync();
  };
  const endSlide = () => {
    if (!editing) return;
    history.push(editing);
    editing = null;
    // 組み合わせの見本の印なども合わせて描き直す。キーボードで動かしていたら、同じつまみに戻す
    const focused = document.activeElement instanceof HTMLInputElement ? document.activeElement.getAttribute("aria-label") : null;
    render();
    if (focused) body.querySelector<HTMLInputElement>(`input[aria-label="${focused}"]`)?.focus();
  };

  // ───── 部品を選ぶ ─────
  const makeSelection = (element: string, level = 0): Selection => {
    const terms = viewer.partTerms(element);
    return { element, level: Math.min(level, Math.max(terms.length - 1, 0)), part: partAt(element, level, terms, elementsOf, (id) => viewer.sideOf(id)) };
  };
  const setSelection = (next: Selection | null) => {
    // 選び直したら、動かすのは終える（ほかの部品をうっかり動かさないように）
    if (moving) setMoving(false);
    selection = next;
    if (!next) {
      tapped = null;
      if (state.solo) state = { ...cloneState(state), solo: false };
    } else if (next.part.term) remember(next.part.term);
    void sync();
    render();
    say(ctx, next ? "" : "部品をタップ");
  };
  const select = (element: string | null, level = 0) => setSelection(element ? makeSelection(element, level) : null);

  /** 探した部位・「見る」から渡された部位を、隠れていても出して選ぶ */
  const reach = async (term: Term, move = true) => {
    const ids = elementsOf(term.id);
    if (!ids.length) return;
    // 片方の体にしかない部品（子宮・前立腺など）は、その体にする
    const sex = (["male", "female"] as const).find((value) => value !== preferences.body && ids.every((id) => index.sex?.[value]?.includes(id)));
    if (sex) {
      await setPreference("body", sex);
      viewer.bodyChanged();
    }
    // 部品の入っている系統を読む（ほかの系統の器官の上の部位は、その器官の系統に入っている）
    for (const system of [term.system, ...landmarkHomes(term)]) {
      if (viewer.systemOfPart(ids[0])) break;
      say(ctx, "読み込み中…");
      await viewer.preload([system], signal);
      if (signal.aborted) return;
    }
    await change(revealed(state, ids, viewer.systemOfPart(ids[0]) ?? term.system), { redraw: false });
    if (signal.aborted) return;
    // 左右のあるものは本人の右を選ぶ
    const element = ids.find((id) => viewer.sideOf(id) === -1) ?? ids[0];
    tapped = null;
    setSelection(makeSelection(element, Math.max(0, viewer.partTerms(element).indexOf(term.of ?? term.id))));
    if (sex) say(ctx, `${sex === "female" ? "女性" : "男性"}の体にした`);
    // まわりに何があるかも分かるように、少し引いて映す
    if (move) viewer.frameModel(undefined, selection!.part.elements, { margin: 1.9 });
    openTab("part");
  };

  viewer.onPick = (element, _point, _normal, tap) => {
    // 動かしている間は、動かしている部品と何も無い所のタップでは何もしない（終えるのは「動かし終える」）
    if (moving && (!element || selection?.part.elements.includes(element))) return;
    const eye = viewer.view[1];
    // 同じ所を続けてタップ（視点もそのまま）: 1つ奥へ
    if (tap && tapped && selection && tapped.parts.length > 1 && Math.hypot(tap.x - tapped.x, tap.y - tapped.y) < SAME_TAP && tapped.eye.every((v, k) => Math.abs(v - eye[k]) < 1e-4)) {
      const now = selection.element;
      const next = tapped.parts[nextLayer(tapped.parts.map((item) => item.element), now)];
      select(next.element);
      return;
    }
    tapped = element && tap ? { x: tap.x, y: tap.y, eye, parts: layersOf(tap) } : null;
    select(element);
    if (element && tap) clearDock(tap.y);
    revealBelowStage(panel, content, 200);
  };
  /** タップした所に重なっている部品（手前から）を、一番細かいまとまりごとに */
  const layersOf = (tap: PickTap) => {
    const parts: { element: string; part: Part }[] = [];
    for (const { element } of tap.layers) {
      const { part } = makeSelection(element);
      // 真ん中の部品から集めた「回腸」と、左の部品から集めた「左の回腸」のように、片方がもう片方を含むものは手前だけ
      const same = (item: { part: Part }) => item.part.term === part.term && (item.part.elements.includes(element) || part.elements.includes(item.part.elements[0]));
      if (part.term && !parts.some(same)) parts.push({ element, part });
    }
    return parts;
  };
  /** 選んだ所が、下から出る操作のボタンに隠れるなら、3Dを上へずらす */
  const clearDock = (y: number) => {
    const over = y - (dock.getBoundingClientRect().top - 28);
    if (over > 0) viewer.nudge(over + 20);
  };
  viewer.onHover = (element) => {
    const terms = viewer.partTerms(element);
    if (selection?.part.elements.includes(element)) return null;
    return terms[0] ? termById.get(terms[0])?.ja ?? null : null;
  };
  viewer.partDrag = {
    enabled: () => moving,
    start: (element) => {
      // 動かせるのは、「動かす」を押した部品だけ。ほかの部品と何も無い所をドラッグしたら回す
      if (!selection?.part.elements.includes(element)) return null;
      editing = cloneState(state);
      return selection.part.elements;
    },
    end: (elements, delta) => {
      const before = editing ?? cloneState(state);
      editing = null;
      history.push(before);
      state = withOffset(before, elements, delta);
      void sync();
      render();
    },
  };

  const stage = document.getElementById("stage");
  const setMoving = (on: boolean) => {
    moving = on && !!selection;
    stage?.classList.toggle("is-moving", moving);
  };
  const stopMoving = () => {
    setMoving(false);
    render();
  };
  signal.addEventListener("abort", () => stage?.classList.remove("is-moving"), { once: true });

  // ───── 部品の操作 ─────
  const put = (part: Part, kind: "hidden" | "faded") => {
    void change(withPart(state, part, kind), { redraw: false });
    select(null);
    say(ctx, `${nameOf(part)}を${kind === "hidden" ? "隠した" : "薄くした"}`);
  };
  const isMoved = (part: Part) => part.elements.some((id) => state.offsets[id]);
  const takeOut = (part: Part) => {
    if (isMoved(part)) {
      void change(withoutOffset(state, part.elements));
      return;
    }
    // 画面の横（部品のある側）へ、体の外まで出す
    const center = viewer.partCenter(part.elements);
    const [target] = viewer.view;
    const right = viewer.screenRight;
    const away = center ? (center[0] - target[0]) * right[0] + (center[1] - target[1]) * right[1] + (center[2] - target[2]) * right[2] : 1;
    const distance = 0.32 * (away < 0 ? -1 : 1);
    void change(withOffset(state, part.elements, [right[0] * distance, right[1] * distance, right[2] * distance]));
    if (!viewer.inView(part.elements)) viewer.frameModel();
  };
  const solo = (part: Part) => {
    void change({ ...cloneState(state), solo: !state.solo });
    if (state.solo) viewer.frameModel(undefined, part.elements);
  };
  const applyStarter = async (starter: Starter) => {
    const { state: next, part } = starterState(starter, elementsOf);
    history.push(state);
    state = next;
    tapped = null;
    if (moving) setMoving(false);
    selection = part && part.elements.length ? { element: part.elements[0], level: Math.max(0, viewer.partTerms(part.elements[0]).indexOf(part.term!)), part } : null;
    const done = sync();
    render();
    say(ctx, starter.label);
    await done;
    if (signal.aborted || state !== next) return;
    viewer.frameModel(starter.from, starter.focus?.flatMap(elementsOf));
  };
  const rebuild = () => {
    const next = cloneState(state);
    Object.assign(next, { hidden: [], faded: [], offsets: {}, explode: 0, section: null, side: "both", solo: false });
    void change(next);
    viewer.frameModel([0, 0, 1]);
    say(ctx, "組み立て直した（系統はそのまま）");
  };

  // ───── 3Dの上 ─────
  const undoButton = railButton("undo", "元に戻す（⌘Z・Ctrl+Z）", undo);
  const redoButton = railButton("redo", "やり直す（⌘⇧Z・Ctrl+Shift+Z）", redo);
  const dock = h("div", { class: "model-dock" });
  tools.replaceChildren(dock);
  stageRail(ctx, {
    view: (from) => viewer.frameModel(from, selection?.part.elements),
    whole: () => viewer.frameModel(),
    extra: [undoButton, redoButton],
  });

  const act = (name: IconName, label: string, onClick: () => void, options: { on?: boolean; title?: string } = {}) =>
    h("button", {
      class: options.on ? "model-act on" : "model-act", type: "button", title: options.title ?? label,
      "aria-pressed": options.on === undefined ? undefined : String(options.on), onClick,
    }, icon(name), h("span", {}, label));

  const presetRow = h("div", { class: "system-row", role: "group", "aria-label": "系統の組み合わせ" });
  const renderDock = () => {
    undoButton.hidden = !history.size;
    redoButton.hidden = !history.redoSize;
    dock.classList.toggle("has-part", !!selection);
    if (!selection) {
      const preset = presetOf(state);
      const at = presetRow.scrollLeft;
      presetRow.replaceChildren(...PRESETS.map((item) => h("button", {
        class: preset === item.id ? "chip on" : "chip", type: "button", "aria-pressed": String(preset === item.id),
        onClick: () => {
          void change(withPreset(state, item.id));
          say(ctx, item.id === "all" ? "全部の系統を読み込みます（はじめは約28MB。少し待ってください）" : `${item.label}にした`);
        },
      }, item.label)));
      dock.replaceChildren(presetRow);
      presetRow.scrollLeft = at;
    } else if (moving) {
      dock.replaceChildren(h("div", { class: "model-card is-moving", role: "status" },
        h("p", {}, h("b", {}, `${nameOf(selection.part)}を動かしています`), h("span", {}, "この部品をドラッグ。ほかの所は回ります。")),
        h("button", { class: "model-done", type: "button", onClick: stopMoving }, "✓ 終える")));
    } else {
      const { part, element, level } = selection;
      const term = part.term ? termById.get(part.term) : undefined;
      const count = viewer.partTerms(element).length;
      dock.replaceChildren(
        h("div", { class: "model-card" },
          h("div", { class: "model-card-head" },
            h("div", { class: "model-card-name" }, h("b", {}, nameOf(part)), term ? h("span", { lang: "en" }, term.en) : ""),
            count > 1 ? h("button", { class: "model-step", type: "button", disabled: level <= 0, "aria-label": "細かいまとまりにする", onClick: () => select(element, level - 1) }, "細かく") : "",
            count > 1 ? h("button", { class: "model-step", type: "button", disabled: level >= count - 1, "aria-label": "大きなまとまりにする", onClick: () => select(element, level + 1) }, "大きく") : "",
            h("button", { class: "model-close", type: "button", "aria-label": "選ぶのをやめる", onClick: () => select(null) }, "×")),
          h("div", { class: "model-acts" },
            act("hide", "隠す", () => put(part, "hidden")),
            act("thin", "薄く", () => put(part, "faded")),
            act("solo", "これだけ", () => solo(part), { on: state.solo, title: state.solo ? "まわりも見る" : "これだけ見る" }),
            isMoved(part) ? act("back", "元へ", () => takeOut(part), { title: "元の位置へ戻す" }) : act("out", "外へ", () => takeOut(part), { title: "体の外へ出す" }),
            act("move", "動かす", () => { setMoving(true); render(); }, { title: "この部品をドラッグで動かす" }),
            act("near", "寄る", () => viewer.frameModel(undefined, part.elements, { margin: 1.15 }), { title: "寄って見る" }))),
      );
    }
    viewer.modelInset = { top: 8, bottom: dock.offsetHeight + 14 };
  };

  // ───── 欄 ─────
  const tabButtons = new Map(TABS.map(([id, label]) => [id, h("button", {
    class: "model-tab", type: "button", role: "tab", id: `model-tab-${id}`, "aria-controls": "model-tabpanel", onClick: () => openTab(id),
  }, label)]));
  const tabs = h("div", { class: "model-tabs", role: "tablist", "aria-label": "自由に操作の道具", onKeydown: (event: KeyboardEvent) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    openTab(TABS[(TABS.findIndex(([id]) => id === tab) + step + TABS.length) % TABS.length][0]);
    tabButtons.get(tab)!.focus();
  } }, ...tabButtons.values());
  const body = h("div", { class: "set-groups", role: "tabpanel", id: "model-tabpanel" });
  const content = h("div", { class: "model-free" }, tabs, body);
  function openTab(next: Tab): void {
    tab = next;
    render();
    revealBelowStage(panel, content, 420);
  }

  /** 札の頭の欄。スマホで中身がすぐ見えるように、見出しは読み上げだけに */
  const plain = (title: string, ...children: (Node | string)[]) => h("section", { class: "set-group", "aria-label": title }, ...children);
  /** 隠した・薄くした部品と、組み立て直す */
  const removedGroup = () => {
    const items = [...state.hidden.map((part) => ({ part, faded: false })), ...state.faded.map((part) => ({ part, faded: true }))];
    if (!items.length && !isChanged(state)) return "";
    return group(items.length ? `隠した・薄くした部品（${items.length}）` : "模型を元に", {},
      card(h("div", { class: "set-row stack" },
        items.length ? h("div", { class: "chip-list" }, ...items.map(({ part, faded }) => h("button", {
          class: faded ? "chip peeled faded" : "chip peeled", type: "button", "aria-label": `${nameOf(part)}を戻す`, title: "押すと戻す",
          onClick: () => void change(withoutPart(state, part.key)),
        }, nameOf(part)))) : "",
        h("div", { class: "model-buttons" },
          items.length ? h("button", { class: "ghost-button", type: "button", onClick: () => void change(withoutPart(state)) }, "全部戻す") : "",
          h("button", { class: "ghost-button", type: "button", onClick: rebuild }, "組み立て直す")))),
      foot(items.length ? "名前を押すと、その部品だけ戻ります。点線は薄くした部品。「組み立て直す」は、動かした部品・分解・断面も戻します。" : "動かした部品・分解・断面・片側をまとめて戻します。"));
  };

  const partTab = (): (Node | string)[] => {
    if (!selection) {
      return [
        removedGroup(),
        plain("見本の場面",
          h("div", { class: "model-starters" }, ...STARTERS.map((starter) => h("button", { class: "model-starter", type: "button", onClick: () => void applyStarter(starter) },
            h("b", {}, starter.label), h("small", {}, starter.note)))),
          foot("押すとその形になります。3Dの左の戻る矢印で、前の模型に戻れます。")),
        group("自分で組み立てる", {},
          h("p", { class: "model-how" }, "部品をタップして選ぶと、3Dの下に操作のボタンが出ます。同じ所をもう一度タップすると、1つ奥の部品を選べます。")),
      ];
    }
    const { part, element, level } = selection;
    const term = part.term ? termById.get(part.term) : undefined;
    const terms = viewer.partTerms(element);
    const layer = tapped ? tapped.parts.findIndex((item) => item.element === element) : -1;
    return [
      layer >= 0 ? layersRow(tapped!.parts.map((item) => nameOf(item.part)), layer, (i) => select(tapped!.parts[i].element)) : "",
      h("div", { class: "model-about" },
        h("p", { class: "model-about-meta" }, [term?.yomi, systemById.get(term?.system ?? "")?.ja, `部品 ${part.elements.length}`].filter(Boolean).join("・")),
        term ? h("p", { class: "model-about-text" }, shortPoint(term)) : "",
        term ? h("a", { class: "text-link", href: `#/explore/${term.id}` }, `${term.ja}を図鑑で見る ›`) : ""),
      terms.length > 1 ? group("まとまり", {},
        h("div", { class: "chip-list", role: "group", "aria-label": "まとまりの大きさ（細かい順）" }, ...terms.map((id, i) => h("button", {
          class: i === level ? "chip on" : "chip", type: "button", "aria-pressed": String(i === level), onClick: () => select(element, i),
        }, termById.get(id)?.ja ?? id))),
        foot("左が細かく、右ほど大きなまとまり。選んだまとまりごと、隠したり外へ出したりできます。")) : "",
      removedGroup(),
    ];
  };

  const systemTab = (): (Node | string)[] => {
    const cells = available.map((system) => {
      const veil = veilOf(state, system.id);
      return h("div", { class: `model-cell is-${veil}`, style: `--swatch:${system.color}` },
        h("button", { class: "model-cell-name", type: "button", "aria-pressed": String(veil !== "off"), onClick: () => void change(toggleSystem(state, system.id)) },
          h("span", { class: "model-swatch", "aria-hidden": "true" }), system.short),
        veil === "off" ? "" : h("button", {
          class: "model-cell-thin", type: "button", "aria-pressed": String(veil === "thin"), "aria-label": `${system.ja}を透かす`, onClick: () => void change(toggleThin(state, system.id)),
        }, "透かす"));
    });
    const sliders = () => card(...available.map((system) => {
      const value = state.opacity[system.id] ?? 0;
      const text = (n: number) => (n ? `${Math.round(n * 100)}%` : "なし");
      const percent = h("span", { class: "model-percent" }, text(value));
      const slider = h("input", {
        type: "range", min: "0", max: "100", step: "5", value: String(Math.round(value * 100)), "aria-label": `${system.ja}の濃さ`,
        onInput: () => {
          const next = Number(slider.value) / 100;
          percent.textContent = text(next);
          slide((draft) => {
            draft.opacity[system.id] = next;
          });
        },
        onChange: endSlide,
      });
      return h("div", { class: "set-row model-system-row" }, h("span", { class: "model-row-label" }, system.short), slider, percent);
    }));
    return [
      plain("出す系統",
        h("div", { class: "model-cells" }, ...cells),
        foot("名前を押すと、出す・しまう。「透かす」にすると、奥の部品をタップできます。")),
      card(
        toggleRow("つまみで細かく", "系統ごとの濃さを 5% きざみで", fine, (on) => {
          fine = on;
          render();
        }),
        row("体", "", segmented("体", BODIES, preferences.body, async (value) => {
          await setPreference("body", value);
          viewer.bodyChanged();
        })),
      ),
      fine ? group("濃さ", {}, sliders()) : "",
    ];
  };

  const cutTab = (): (Node | string)[] => {
    const current = state.section;
    const [lo, hi] = index.bounds;
    const middle = (k: number) => {
      const center = selection ? viewer.partCenter(selection.part.elements) : null;
      return center ? center[k] : k === 1 ? CUT_LEVELS[2][1] : k === 2 ? 0.1 : 0;
    };
    const cutAt = (section: Section | null) => {
      void change({ ...cloneState(state), section });
      if (section) viewer.viewSection(true);
      else viewer.frameModel();
    };
    const pick = segmented("断面", [{ value: "", label: "なし" }, ...SECTION_AXES.map((axis) => ({ value: axis.axis as string, label: axis.label }))], current?.axis ?? "", (value) => {
      const axis = SECTION_AXES.find((item) => item.axis === value);
      cutAt(axis ? { axis: axis.axis, at: middle("xyz".indexOf(axis.axis)), keep: axis.keep } : null);
    });
    const rows: HTMLElement[] = [];
    if (!current) rows.push(h("div", { class: "set-row stack" }, pick));
    else {
      const k = "xyz".indexOf(current.axis);
      const ends = { y: ["足", "頭"], x: ["右", "左"], z: ["後ろ", "前"] }[current.axis];
      const slider = h("input", {
        type: "range", min: String(lo[k]), max: String(hi[k]), step: "0.002", value: String(current.at), "aria-label": "切る位置",
        onInput: () => slide((draft) => {
          draft.section = { ...current, at: Number(slider.value) };
        }),
        onChange: endSlide,
      });
      rows.push(h("div", { class: "set-row stack" }, pick,
        h("label", { class: "section-slider model-range" }, h("span", {}, ends[0]), slider, h("span", {}, ends[1])),
        current.axis === "y" ? h("div", { class: "chip-list", role: "group", "aria-label": "切る高さのめやす" }, ...CUT_LEVELS.map(([label, at]) => h("button", {
          class: Math.abs(current.at - at) < 0.003 ? "chip on" : "chip", type: "button", onClick: () => cutAt({ ...current, at }),
        }, label))) : "",
        h("div", { class: "model-buttons" },
          h("button", { class: "ghost-button", type: "button", onClick: () => cutAt({ ...current, keep: current.keep === 1 ? -1 : 1 }) }, "反対側を残す"),
          h("button", { class: "ghost-button", type: "button", onClick: () => viewer.viewSection(true) }, "切り口を正面に"))));
    }
    const percent = h("span", { class: "model-percent" }, state.explode ? `${Math.round(state.explode * 100)}%` : "なし");
    const spread = h("input", {
      type: "range", min: "0", max: "100", step: "1", value: String(Math.round(state.explode * 100)), "aria-label": "分解の度合い",
      onInput: () => {
        const value = Number(spread.value) / 100;
        percent.textContent = value ? `${Math.round(value * 100)}%` : "なし";
        slide((draft) => {
          draft.explode = value;
        });
      },
      onChange: () => {
        endSlide();
        viewer.frameModel(undefined, state.solo ? selection?.part.elements : undefined);
      },
    });
    return [
      plain("切って見る", card(...rows),
        foot(selection ? `はじめは${nameOf(selection.part)}の真ん中で切ります。` : "部品を選んでから切ると、その部品の真ん中で切れます。")),
      group("分解する", {}, card(h("div", { class: "set-row model-system-row" }, h("span", { class: "model-row-label" }, "離す"), spread, percent)),
        foot("部品を真ん中から外へ離します。「これだけ」で見ているときは、その部品の中で離れます。")),
      group("片側だけ", {}, card(h("div", { class: "set-row stack" },
        segmented("片側だけ", [{ value: "both", label: "両側" }, { value: "right", label: "右だけ" }, { value: "left", label: "左だけ" }], state.side, (value) => {
          void change({ ...cloneState(state), side: value as ModelState["side"] }, { redraw: false });
          renderDock();
        }))),
        foot("本人の右・左です（前から見ると、本人の右は画面の左）。")),
    ];
  };

  const storeSaves = () => db.settings.put({ key: SAVES_KEY, value: saves, updatedAt: nowIso() });
  const saveTab = (): (Node | string)[] => {
    const input = h("input", { class: "sheet-input", type: "text", maxlength: "40", "aria-label": "模型の名前", value: saveName(state, (id) => termById.get(id)?.ja ?? id, saves.length) });
    const save = async () => {
      const name = input.value.trim();
      if (!name) {
        input.focus();
        return;
      }
      saves = [{ id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, name, state: cloneState(state), view: viewer.view, savedAt: nowIso() }, ...saves].slice(0, SAVES_MAX);
      await storeSaves();
      if (signal.aborted) return;
      render();
      say(ctx, `「${name}」を保存した`);
    };
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.isComposing) void save();
    });
    const openSave = async (item: SavedModel) => {
      const next = cloneState(item.state);
      if (moving) setMoving(false);
      selection = null;
      tapped = null;
      await change(next);
      if (signal.aborted || state !== next) return;
      if (item.view) viewer.setView(item.view);
      else viewer.frameModel();
      say(ctx, `「${item.name}」を開いた`);
    };
    return [
      plain("今の模型を保存",
        card(h("div", { class: "set-row stack" }, h("div", { class: "model-save" }, input, h("button", { class: "primary", type: "button", onClick: () => void save() }, "保存")))),
        foot(saves.length >= SAVES_MAX ? `保存は${SAVES_MAX}個まで。次に保存すると、一番古いものが消えます。` : "隠した部品・動かした部品・系統・断面・見ている向きを、名前を付けて残します。")),
      saves.length ? group(`保存した模型（${saves.length}）`, {}, card(...saves.map((item) => h("div", { class: "set-row model-saved" },
        h("button", { class: "model-saved-open", type: "button", onClick: () => void openSave(item) }, h("b", {}, item.name), h("small", {}, item.savedAt.slice(0, 10).replaceAll("-", "/"))),
        h("button", { class: "model-close", type: "button", "aria-label": `「${item.name}」を消す`, onClick: () => {
          if (!window.confirm(`「${item.name}」を消しますか？`)) return;
          saves = saves.filter((other) => other.id !== item.id);
          void storeSaves();
          render();
        } }, "×"))))) : "",
    ];
  };

  const render = () => {
    renderDock();
    const removed = state.hidden.length + state.faded.length;
    for (const [id, button] of tabButtons) {
      const on = id === tab;
      button.setAttribute("aria-selected", String(on));
      button.tabIndex = on ? 0 : -1;
      if (id === "part") button.replaceChildren("部品", removed ? h("span", { class: "model-badge", "aria-label": `隠した・薄くした部品 ${removed}` }, String(removed)) : "");
    }
    body.setAttribute("aria-labelledby", `model-tab-${tab}`);
    body.replaceChildren(...{ part: partTab, system: systemTab, cut: cutTab, save: saveTab }[tab]());
  };

  // キーボード: Delete で隠す・Esc で動かし終える／選ぶのをやめる・⌘Z / Ctrl+Z で元に戻す・⇧も押すとやり直す
  document.addEventListener("keydown", (event) => {
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || event.isComposing || document.querySelector("dialog[open]")) return;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") {
      event.preventDefault();
      if (event.shiftKey) redo();
      else undo();
    } else if (event.metaKey || event.ctrlKey || event.altKey) {
      return;
    } else if (event.key === "Escape" && moving) {
      stopMoving();
    } else if ((event.key === "Delete" || event.key === "Backspace") && selection && !moving) {
      event.preventDefault();
      put(selection.part, "hidden");
    } else if (event.key === "Escape" && selection) {
      select(null);
    }
  }, { signal });

  panel.replaceChildren(h("div", { class: "set-page model-page" }, head(() => selection?.part.term ?? null, (term) => void reach(term)), content, intro));
  say(ctx, "部品をタップ");
  render();
  const view = passed?.view ?? kept?.view;
  if (view) viewer.setView(view, false);
  await sync();
  if (signal.aborted) return;
  // はじめて開いたときは、読み込んでから模型の全体を前から映す
  if (!view) viewer.frameModel([0, 0, 1], undefined, { animate: false });
  const word = passed?.termId ? termById.get(passed.termId) : undefined;
  if (word) await reach(word, false);
}
