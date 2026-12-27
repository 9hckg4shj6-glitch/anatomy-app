import { autoSpeak } from "../audio";
import { loadPlateIndex, organById, organTerms, termById, unitById, type Organ, type OrganCore, type PlateIndex, type PlateLabel, type PlateSpec, type Term } from "../content";
import { organLessons } from "../course";
import { db, nowIso } from "../db";
import { h } from "../dom";
import type { Section } from "../viewer";
import { landmarkHomes, termAt, type AppContext } from "./context";
import { flowDiagram } from "./diagrams";
import { embryoHref } from "../embryo-stages";
import { drawPlate, labelLines, labelName, markElement, type LabelMode } from "./plate-view";
import { checkTip, checkTipDone, plateChecker, resultText, HIDE_KINDS } from "./plate-check";
import { stageTip } from "./stage-tip";
import { termCard } from "./term-card";
import { noteText } from "../en-notes";
import { MOTIONS } from "../motion-list";
import { fullOrganById } from "../organ-details";
import { alsoFigures, allFigures, figureHref, findFigures, ORGAN_GROUPS, organThumb, type Figure } from "../organ-figures";
import { figureCard, figureCards, figureThumbElement, termFigures, type FigureCard } from "./figure-strip";
import { PLATE_ROUTES, routeHref, type PlateRoute } from "../plate-routes";
import { routeLabels, routeOverlay, routePanel } from "./plate-routes";
import { sectionFindByPlate, sectionFindHref, type SectionFind } from "../section-finds";
import { loadSectionFindRecord, sectionFindScreen } from "./section-find";

export { ORGAN_GROUPS, organThumb };

/** 臓器の図から動きの図鑑へ（その臓器の動きがあれば） */
const ORGAN_MOTIONS: Record<string, string[]> = {
  heart: ["heartbeat", "conduction", "circulation"], vessels: ["circulation"], lung: ["breathing"], "lung-segments": ["breathing"],
  pleura: ["breathing"], mediastinum: ["breathing", "circulation"], diaphragms: ["breathing"], ear: ["head-turn"],
};

function motionLinks(organ: Organ): HTMLElement | string {
  const list = (ORGAN_MOTIONS[organ.id] ?? []).flatMap((id) => MOTIONS.find((motion) => motion.id === id) ?? []);
  // 平面図の通り道（呼吸と飲み込む など）と、3Dで見た場所を断面図で探す（src/plate-routes.ts・src/section-finds.ts）
  const routes = organ.plates.flatMap((plate) => {
    const config = PLATE_ROUTES[plate.id];
    return config ? [h("a", { class: "chip", href: routeHref(organ.id, plate.id, config.routes[0].id) }, `▶ ${config.title}`)] : [];
  });
  const finds = organ.plates.flatMap((plate) => {
    const find = sectionFindByPlate.get(plate.id);
    return find ? [h("a", { class: "chip", href: sectionFindHref(find) }, `▶ 3Dで見た場所を断面図で探す（${find.title}）`)] : [];
  });
  // 心臓は心電図（#/ecg）へも
  const ecg = organ.id === "heart" ? [h("a", { class: "chip", href: "#/ecg" }, "▶ 心電図")] : [];
  // 骨盤のある臓器の図は、男女の骨盤の比較（#/pelvis）へ
  if (["female", "male", "hip"].includes(organ.id)) finds.push(h("a", { class: "chip", href: "#/pelvis" }, "▶ 男女の骨盤をくらべる"));
  // 発生の図は、同じ時期の胚の3D（#/embryo）へ
  if (organ.id === "development") return h("div", { class: "chip-list motion-links" }, h("span", { class: "muted" }, "3Dで見る："), h("a", { class: "chip", href: "#/embryo" }, "▶ 胚の育ち（受精から4〜8週）"));
  return list.length || routes.length || finds.length ? h("div", { class: "chip-list motion-links" }, h("span", { class: "muted" }, list.length ? "動きで見る：" : "見比べる："),
    ...list.map((motion) => h("a", { class: "chip", href: `#/motions/${motion.id}` }, `▶ ${motion.ja}`)), ...ecg, ...routes, ...finds) : "";
}

/** 平面図の欄の「3Dで見た場所を断面図で探す」の札（前回の結果つき） */
function sectionFindCard(find: SectionFind, signal: AbortSignal): HTMLElement {
  const sub = h("p", { class: "muted" }, `${find.targets.length}問。3Dの切り口で場所を見てから、この断面図で同じ所を押します。`);
  void loadSectionFindRecord(find.id).then((record) => {
    if (record && !signal.aborted) sub.textContent = `${find.targets.length}問。前回 ${record.last} / ${record.total}問 正解（いちばん良い ${record.best}問）。`;
  });
  return h("div", { class: "pc-card sf-card" },
    h("div", { class: "pc-card-text" }, h("p", { class: "pc-card-title" }, "3Dで見た場所を、この断面図で探す"), sub),
    h("a", { class: "primary pc-card-start", href: sectionFindHref(find) }, "始める"));
}

/** 名前の出し方（見るとき）。隠して確かめるのは別のボタン（plate-check.ts） */
const LABEL_MODES: [LabelMode, string][] = [["both", "日本語と英語"], ["ja", "日本語だけ"], ["en", "英語だけ"]];
const LABEL_MODE = "plateLabelMode";

/**
 * 臓器の図（#/organs）。臓器の一覧（#/organs）・すべての図（#/organs/all）・図を探した結果（#/organs/find/<言葉>）と、臓器ごとの画面（#/organs/<臓器ID>）。
 * 立体（#/organs/<臓器ID>/3d/<語ID>）は臓器と大血管だけを、部屋の色分け・向き・切り口を選んで見る。
 * 平面図（#/organs/<臓器ID>/<図ID>/<語ID>）は教科書のような図に、名前を日本語と英語で添える（scripts/plates.mjs が元のイラストから作った図・形から描いた図と、手で描いた模式図）。
 * 語ID があれば、その名前を選んで開く（図鑑などの「この語が載っている図」から）
 */
export async function organScreen(ctx: AppContext, arg: string): Promise<void> {
  const [organId, mode, termId] = arg.split("/");
  if (organId === "all") return await organList(ctx, "figures");
  if (organId === "find") return await organList(ctx, "organs", arg.slice("find/".length));
  const organ = fullOrganById(organId);
  if (!organ) return await organList(ctx, "organs");
  await organPage(ctx, organ, mode ?? "", termId ?? "");
}

/** 一覧の札の小さな字（平面図の枚数と、図のレッスンの進み具合） */
export function organMeta(organ: OrganCore, lessons: number, done: number): string[] {
  const plates = organ.plates.length ? `平面図 ${organ.plates.length}枚` : "立体だけ";
  return lessons ? [plates, done ? `レッスン ${done} / ${lessons}` : `レッスン ${lessons}`] : [plates];
}

/** 図を探した結果の数（「さらに表示」で全部） */
const FIRST_FIGURES = 30;

/**
 * 臓器の図の一覧（docs/普段使い.md「画面の分かりにくさの見直し」「平面図の探しやすさの見直し」）。
 * 上に図を探す欄（図の題・図に載っている語の名前・臓器の名前で）と、「臓器から」「すべての図」の切りかえ。
 * 臓器からは系統のまとまりの見出しと絵つきの札を2列に、すべての図は臓器ごとに平面図の絵を並べる（どの臓器に入っているか分からなくても見つかる）。
 * 英語名は臓器の画面で出す。3Dは使わないので、スマホでは3Dごとたたむ
 */
async function organList(ctx: AppContext, view: "organs" | "figures", startQuery = ""): Promise<void> {
  ctx.fold(true);
  ctx.viewer.highlight([]);
  ctx.viewer.overview();
  void ctx.viewer.show({ systems: ["skeletal"], body: true });
  const learnedIds = new Set((await db.learned.toArray()).map((item) => item.termId));
  const card = (organ: OrganCore) => {
    const lessons = organLessons(organ);
    const done = lessons.filter((unit) => unit.terms.every((term) => learnedIds.has(term.id))).length;
    const thumb = organThumb(organ);
    return h("li", {},
      h("a", { class: "organ-card", href: `#/organs/${organ.id}` },
        thumb
          ? h("img", { class: "organ-thumb", src: thumb, alt: "", loading: "lazy", decoding: "async", width: "360", height: "240" })
          : h("span", { class: "organ-thumb organ-thumb-3d", "aria-hidden": "true" }, "3D"),
        h("span", { class: "organ-name" }, organ.ja),
        h("span", { class: "organ-meta" }, ...organMeta(organ, lessons.length, done).map((text) => h("span", {}, text)))));
  };
  const groups = ORGAN_GROUPS.map((group) => ({ ...group, list: group.organs.flatMap((id) => (organById.has(id) ? [organById.get(id)!] : [])) })).filter((group) => group.list.length);
  const groupHead = (group: (typeof groups)[number]) => h("h3", { class: "organ-group" }, h("span", { class: "swatch", style: `background:${group.color}` }), group.title);
  const body = view === "figures"
    // すべての図: 系統のまとまり → 臓器の名前（押すと臓器の画面）→ その臓器の平面図の絵
    ? groups.flatMap((group) => [groupHead(group), ...group.list.filter((organ) => organ.plates.length).flatMap((organ) => [
      h("h4", { class: "fig-organ-head" }, h("a", { href: `#/organs/${organ.id}` }, organ.ja, h("span", { class: "muted" }, ` 平面図 ${organ.plates.length}枚 ›`))),
      figureCards(organ.plates.map((plate) => figureCard({ organ, plate })), { layout: "grid", label: `${organ.ja}の平面図` }),
    ])])
    : groups.flatMap((group) => [groupHead(group), h("ul", { class: "organ-grid" }, ...group.list.map(card))]);

  const results = h("div", { class: "fig-results", hidden: true });
  const rest = h("div", {},
    h("div", { class: "segments organ-view", role: "group", "aria-label": "一覧の見せ方" },
      h("a", { class: view === "organs" ? "segment on" : "segment", href: "#/organs", ...(view === "organs" ? { "aria-current": "page" } : {}) }, "臓器から"),
      h("a", { class: view === "figures" ? "segment on" : "segment", href: "#/organs/all", ...(view === "figures" ? { "aria-current": "page" } : {}) }, `すべての図（${allFigures.length}枚）`)),
    ...body);
  const search = h("input", {
    class: "search", type: "search", placeholder: "図や部位の名前で探す（例: 弁・膵管）", "aria-label": "平面図を探す", enterkeyhint: "search",
    autocomplete: "off", autocapitalize: "off", spellcheck: "false",
    onInput: () => show(),
  }) as HTMLInputElement;
  const show = (all = false) => {
    const query = search.value.trim();
    results.hidden = !query;
    rest.hidden = !!query;
    // 図を開いて戻ったとき、同じ結果から続けられるように（アドレスだけ変える。画面は作り直さない）
    const hash = query ? `#/organs/find/${encodeURIComponent(query)}` : view === "figures" ? "#/organs/all" : "#/organs";
    if (location.hash !== hash) history.replaceState(null, "", hash);
    if (!query) return;
    const hits = findFigures(query, { labels: true });
    if (!hits.length) {
      results.replaceChildren(
        h("p", { class: "look-count" }, `「${query}」の載っている図は見つかりませんでした。`),
        h("p", { class: "home-note" }, "図の題（「四腔断」「ネフロン」など）・図に載っている部位の名前（日本語・読み・英語）・臓器の名前で探せます。語そのものは「調べる」で。"),
      );
      return;
    }
    const shown = all ? hits : hits.slice(0, FIRST_FIGURES);
    results.replaceChildren(
      h("p", { class: "look-count" }, `${hits.length}枚`),
      h("ul", { class: "home-card look-list fig-rows" }, ...shown.map((hit) => figureRow(hit, hit.term, hit.label))),
      shown.length < hits.length ? h("button", { class: "ghost-button look-more", type: "button", onClick: () => show(true) }, `さらに ${hits.length - shown.length}枚を表示`) : "",
    );
  };

  ctx.panel.replaceChildren(
    h("h2", {}, "臓器の図"),
    h("p", { class: "muted" }, "臓器を立体（3D）と教科書のような平面図で見ます。平面図は「隠して確かめる」で名前を隠し、覚えたか確かめられます。見たい図がどの臓器にあるか分からないときは、図の名前や部位の名前で探すか「すべての図」から。"),
    search, results, rest,
  );
  if (startQuery) {
    search.value = startQuery;
    show();
  }
}

/** 図を探した結果の1行: 小さな絵・図の題・臓器の名前と、語で当たったときは「〇〇が載っている」 */
function figureRow(figure: Figure, term?: string, label?: string): HTMLElement {
  return h("li", {}, h("a", { class: "look-row fig-row", href: figureHref(figure, term) },
    figureThumbElement(figure.plate.id),
    h("span", { class: "look-text" },
      h("span", { class: "look-ja" }, figure.plate.title),
      h("span", { class: "look-where" }, `${figure.organ.ja}の図`, label ? ` ・ 「${label}」が載っている` : ""))));
}

/**
 * 臓器の画面の図の帯（名前のすぐ下）: 立体（3D）・この臓器の平面図・ほかの臓器の図（organs.json の also）を絵つきの札で。
 * 今の図は濃く、帯の真ん中に。前は「見方」の文字だけのボタンが説明とレッスンの下にあり、図に辿り着きにくかった
 */
function figureStrip(organ: Organ, current: string): HTMLElement {
  const own: FigureCard[] = [
    ...(organ.box ? [{ href: `#/organs/${organ.id}/3d`, title: "立体（3D）", kind: "3d" as const, current: current === "3d" }] : []),
    ...organ.plates.map((plate) => ({ ...figureCard({ organ, plate }), kind: plate.diagram ? ("diagram" as const) : undefined, current: plate.id === current })),
  ];
  const others = alsoFigures(organ.also);
  const count = organ.plates.length;
  return h("div", { class: "fig-strip-box" },
    h("p", { class: "fig-head" }, organ.box ? (count ? "立体と平面図" : "立体") : "平面図", count ? h("span", { class: "muted" }, `（平面図 ${count}枚${others.length ? `・ほかの臓器の図 ${others.length}枚` : ""}）`) : ""),
    figureCards([...own, ...(others.length ? [{ divider: "ほかの臓器の図" }, ...others.map((figure) => figureCard(figure, { showOrgan: true }))] : [])], { label: `${organ.ja}の図` }));
}

/** 平面図の上の「前の図・次の図」（立体と平面図を帯の順に。ほかの臓器の図には行かない） */
function figureNav(organ: Organ, plate: PlateSpec): HTMLElement {
  const views = [...(organ.box ? [{ id: "3d", title: "立体（3D）" }] : []), ...organ.plates];
  const at = views.findIndex((view) => view.id === plate.id);
  const link = (view: { id: string; title: string } | undefined, text: string) => view
    ? h("a", { class: "fig-nav-button", href: `#/organs/${organ.id}/${view.id}`, title: view.title }, text)
    : h("span", { class: "fig-nav-button off", "aria-hidden": "true" }, text);
  return h("nav", { class: "fig-nav", "aria-label": "前の図・次の図" },
    link(views[at - 1], "‹ 前の図"),
    h("span", { class: "fig-nav-count" }, `平面図 ${organ.plates.indexOf(plate) + 1} / ${organ.plates.length}`),
    link(views[at + 1], "次の図 ›"));
}

/** 臓器の画面の「図で学ぶレッスン」の欄（無ければ空）。平面図を見ている間は、図の名前の一覧が下へ押し出されないようたたむ */
async function lessonBox(organ: Organ, folded = false): Promise<HTMLElement | string> {
  const lessons = organLessons(organ);
  if (!lessons.length) return "";
  const learnedIds = new Set((await db.learned.bulkGet(lessons.flatMap((unit) => unit.terms.map((term) => term.id)))).flatMap((item) => (item ? [item.termId] : [])));
  const done = lessons.filter((unit) => unit.terms.every((term) => learnedIds.has(term.id))).length;
  // 多い（細胞と組織の11レッスンなど）ときは、見方の切りかえが下へ押し出されないよう、初めはたたむ
  return h("details", { class: "path-group organ-lessons", open: !folded && lessons.length <= 4 },
    h("summary", {}, h("span", { class: "path-group-name" }, "図で学ぶレッスン"),
      h("span", { class: "muted" }, done ? `${done} / ${lessons.length} レッスン` : `${lessons.length}レッスン`)),
    h("ol", { class: "home-card lesson-path" }, ...lessons.map((unit, i) => {
      const n = unit.terms.filter((term) => learnedIds.has(term.id)).length;
      const state = n === unit.terms.length ? "done" : n ? "partial" : "todo";
      return h("li", {}, h("a", { class: `path-row ${state}`, href: `#/learn/${unit.id}` },
        h("span", { class: "path-mark", "aria-hidden": "true" }, state === "done" ? "✓" : String(i + 1)),
        h("span", { class: "path-text" },
          h("span", { class: "path-title" }, unit.title),
          h("span", { class: "path-sub" }, state === "done" ? `${unit.terms.length}語・済み` : n ? `${n} / ${unit.terms.length}語・途中` : `${unit.terms.length}語`))));
    })));
}

async function organPage(ctx: AppContext, organ: Organ, mode: string, startTerm: string): Promise<void> {
  const { viewer, panel } = ctx;
  const stage = document.getElementById("stage")!;
  const [plateIndex, modeSetting] = await Promise.all([loadPlateIndex().catch((): PlateIndex => ({ plates: {} })), db.settings.get(LABEL_MODE)]);
  let labelMode: LabelMode = LABEL_MODES.some(([key]) => key === modeSetting?.value) ? (modeSetting!.value as LabelMode) : "both";
  const ids = new Set(organTerms(organ));
  // 3Dの無い臓器（皮膚）は平面図だけ（初めは最初の図）
  const plate = organ.plates.find((item) => item.id === mode) ?? (organ.box ? null : organ.plates[0]);
  // 3Dで見た場所を断面図で探す（#/organs/<臓器>/<図>/@find。src/ui/section-find.ts）
  const find = plate && startTerm === "@find" ? sectionFindByPlate.get(plate.id) : undefined;
  if (plate && find) return await sectionFindScreen(ctx, organ, plate, find, plateIndex);

  // 平面図は3Dの上に重ねる紙（画面を離れたら外す）
  const layer = h("div", { class: "plate-layer", hidden: true });
  stage.insertBefore(layer, stage.querySelector("canvas")?.nextSibling ?? null);
  ctx.signal.addEventListener("abort", () => layer.remove(), { once: true });

  const head = h("div", { class: "organ-head" },
    h("a", { class: "back-link", href: "#/organs" }, "臓器の図"),
    h("h2", {}, h("ruby", {}, organ.ja, h("rt", {}, organ.yomi)), h("span", { class: "organ-en", lang: "en" }, organ.en)),
  );
  const about = [h("p", { class: "muted organ-about" }, noteText(organ.about)), motionLinks(organ)];
  const body = h("div", {});
  const lessonList = await lessonBox(organ, !!plate);

  if (plate) {
    // 平面図: 名前 → 図の帯 → 図で学ぶレッスン（たたむ）→ 前の図・次の図と図の題・名前の一覧 → 臓器の説明
    panel.replaceChildren(head, figureStrip(organ, plate.id), lessonList, figureNav(organ, plate), body,
      h("div", { class: "organ-about-end" }, h("h3", {}, `${organ.ja}について`), ...about));
    viewer.highlight([]);
    // 3Dの向きの目印は図のラベルに重なるので隠す（画面を移ると main.ts が戻す）
    viewer.hideCompass(true);
    layer.hidden = false;
    showPlate(ctx, organ, plate, plateIndex, layer, body, labelMode, (next) => {
      labelMode = next;
      void db.settings.put({ key: LABEL_MODE, value: next, updatedAt: nowIso() });
    }, startTerm);
    return;
  }
  // 立体: 名前 → 図の帯 → 臓器の説明・動きで見る → 図で学ぶレッスン → 向き・切り口・語
  panel.replaceChildren(head, figureStrip(organ, "3d"), ...about, lessonList, body);
  // 右上の ⤢・?・向きの目印の説明は立体のときだけ（平面図では向きの目印を出さず、代わりに隠して確かめるの案内）
  void stageTip(stage, ctx.signal);

  // 立体: 臓器と大血管だけを見せ、部屋・葉の色分け・向き・切り口を選ぶ
  const colorable = Object.keys(organ.colors).length > 0;
  let colored = colorable;
  let cut: number | null = null;
  let selected: Term | null = null;
  // ほかの系統の器官の上のピンの語（耳管咽頭口・肛門など）は、その器官の系統も読み込む
  const systems = organTerms(organ).flatMap((id) => { const term = termById.get(id); return term ? [term.system, ...landmarkHomes(term)] : []; });
  await viewer.show({ systems: [...new Set(systems)], organ: organ.id });
  const paint = () => {
    viewer.colorTerms(colored ? new Map(Object.entries(organ.colors)) : null);
    // 隠れた部位（弁など）は、周りをガラスのように透かして見せる（切っているときは切り口で見える）
    viewer.highlight(selected ? [selected.id] : [], { isolate: cut === null && (!!selected?.xray || !!selected?.of) });
    viewer.setLabel(selected?.id ?? null, selected?.ja ?? "");
  };
  const applyCut = () => {
    const spec = cut === null ? null : organ.cuts[cut];
    const section: Section | null = spec
      ? { axis: "y", keep: 1, normal: spec.normal, at: spec.normal.reduce((sum, v, k) => sum + v * spec.point[k], 0) / Math.hypot(...spec.normal), from: spec.from }
      : null;
    viewer.setSection(section);
    viewer.setPeel(spec?.hide ?? [], []);
    if (section) viewer.viewSection(true, spec?.zoom ? spec.point : undefined, spec?.zoom);
    else viewer.viewOrgan(organ.views[0]?.from ?? [0, 0, 1]);
    paint();
  };
  const select = (term: Term | null, move = true) => {
    selected = term;
    paint();
    if (term && move && cut === null) viewer.focus(term.id, 2.2);
    if (term) autoSpeak(term);
    const hash = `#/organs/${organ.id}/3d${term ? `/${term.id}` : ""}`;
    if (location.hash !== hash) history.replaceState(null, "", hash);
    render();
  };
  viewer.onPick = (elementId, point) => select(termAt(ctx, elementId, point, ids), false);
  viewer.onHover = (elementId, point) => termAt(ctx, elementId, point, ids)?.ja ?? null;
  ctx.hint("タップで名前を表示");

  const legend = () => h("div", { class: "organ-legend" },
    ...Object.entries(organ.colors).map(([id, color]) => {
      const term = termById.get(id);
      return h("button", { type: "button", class: "legend-item", onClick: () => term && select(term) },
        h("span", { class: "swatch", style: `background:${color}` }), term?.ja ?? id, h("span", { class: "en", lang: "en" }, term?.en ?? ""));
    }),
  );
  const lessons = organ.units.flatMap((id) => unitById.get(id) ?? []);
  const inLessons = new Set(lessons.flatMap((unit) => unit.terms.map((term) => term.id)));
  const withTerms = organ.with.filter((id) => !inLessons.has(id)).flatMap((id) => termById.get(id) ?? []);
  const aroundTerms = organ.aroundTitle ? (organ.around ?? []).filter((id) => !inLessons.has(id)).flatMap((id) => termById.get(id) ?? []) : [];
  const render = () => {
    body.replaceChildren(
      h("h3", {}, "向き"),
      h("div", { class: "chip-list" }, ...organ.views.map((view) => h("button", {
        class: "chip", type: "button",
        onClick: () => {
          if (cut !== null) {
            cut = null;
            applyCut();
            render();
          }
          viewer.viewOrgan(view.from);
        },
      }, view.label))),
      h("h3", {}, "切って中を見る"),
      h("div", { class: "chip-list" },
        h("button", { class: cut === null ? "chip on" : "chip", type: "button", onClick: () => { cut = null; applyCut(); render(); } }, "切らない"),
        ...organ.cuts.map((item, i) => h("button", {
          class: cut === i ? "chip on" : "chip", type: "button",
          onClick: () => { cut = i; applyCut(); render(); },
        }, item.label)),
      ),
      colorable ? h("label", { class: "switch-row" },
        h("input", { type: "checkbox", checked: colored, onChange: (event: Event) => { colored = (event.target as HTMLInputElement).checked; paint(); render(); } }),
        organ.colorLabel ?? "色を分ける") : "",
      colored ? legend() : "",
      organ.colorNote ? h("p", { class: "muted" }, noteText(organ.colorNote)) : "",
      selected ? h("div", { class: "detail" },
        termCard(selected, { open: (word) => (ids.has(word.id) ? select(word) : (location.hash = `#/explore/${word.id}`)) }),
        termFigures(selected.id, { prefer: organ.id }),
        h("div", { class: "nav-row" },
          h("a", { class: "ghost-button", href: `#/explore/${selected.id}` }, "図鑑で開く"),
          h("button", { class: "ghost-button", type: "button", onClick: () => select(null) }, "選択をやめる"),
        ),
      ) : h("p", { class: "muted" }, "3Dの部位をタップするか、下の語を選んでください。"),
      ...[...lessons.map((unit) => [unit.title, unit.terms] as const), ["いっしょに見せる語", withTerms] as const, [organ.aroundTitle ?? "", aroundTerms] as const].filter(([, list]) => list.length).flatMap(([title, list]) => [
        h("h3", {}, title),
        h("div", { class: "chip-list" }, ...list.map((term) => h("button", {
          class: term === selected ? "chip on" : "chip", type: "button", onClick: () => select(term),
        }, term.ja))),
      ]),
    );
  };
  applyCut();
  select(termById.get(startTerm) && ids.has(startTerm) ? termById.get(startTerm)! : null);
}

/** 「隠して確かめる」のボタンの印（目に斜線） */
function hideIcon(): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", "pc-icon");
  svg.innerHTML = '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/><path d="M4 4l16 16"/>';
  return svg;
}

/**
 * 平面図を紙（layer）に描く（plate-view.ts の drawPlate）。図の上の帯に「隠して確かめる」と名前の出し方、
 * 欄（body）には図の題・要点・隠して確かめるの札・名前の一覧と、選んだ語の説明
 */
function showPlate(ctx: AppContext, organ: Organ, spec: PlateSpec, index: PlateIndex, layer: HTMLElement, body: HTMLElement, startMode: LabelMode, saveMode: (mode: LabelMode) => void, startTerm = ""): void {
  let labelMode = startMode;
  const entry = index.plates[spec.id];
  const diagram = spec.diagram === "flow" ? flowDiagram() : null;
  const labels: PlateLabel[] = diagram ? diagram.labels : entry?.labels ?? [];
  const nameOf = labelName;
  // 図鑑などの「この語が載っている図」から来たときは、その語の名前を選んでおく
  const start = startTerm ? labels.findIndex((label) => label.term === startTerm) : -1;
  let chosen: number | null = start >= 0 ? start : null;
  ctx.hint("");
  // 通り道（呼吸と飲み込む など。src/plate-routes.ts）。"@<道ID>" で開くとその道を出しておく。確かめるの間（routeMasked）は伏せる
  const routes = PLATE_ROUTES[spec.id];
  let route: PlateRoute | null = routes && startTerm.startsWith("@") ? routes.routes.find((item) => item.id === startTerm.slice(1)) ?? null : null;
  let routeMasked = false;
  // 同じ所を写した絵（写真・CT・色分け）の切り替え。隠して確かめている間も選べる（CT で名前を当てる、など）
  const views = entry?.layers?.length ? [{ id: "", ja: spec.art?.firstLayer ?? "写真", url: entry.url }, ...entry.layers] : [];
  let view = views[0]?.url;
  // 切り替えたときに待たないよう、ほかの絵も先に取っておく
  for (const item of views.slice(1)) new Image().src = `${import.meta.env.BASE_URL}${item.url}`;

  const paper = h("div", { class: "plate-paper" });
  const toolbar = h("div", { class: "plate-tools" });
  // 確かめるの欄（隠し方を選ぶ・問い・答え・終わり）。図の下に重ね、問うている間は図をその上に縮める
  const bar = h("div", { class: "plate-check", hidden: true, role: "region", "aria-label": "隠して確かめる" });
  layer.replaceChildren(paper, toolbar, bar);

  const speak = (i: number) => {
    const term = nameOf(labels[i]).term;
    if (term) autoSpeak(term);
  };
  const checker = plateChecker({
    plateId: spec.id, labels, signal: ctx.signal, bar,
    changed: (keep) => {
      if (!keep) chosen = null;
      refresh();
    },
    revealed: speak,
    started: () => {
      layer.querySelector(".pc-tip")?.remove();
      void checkTipDone();
    },
  });
  const openCheck = () => {
    layer.querySelector(".pc-tip")?.remove();
    checker.open();
  };
  const checkButton = h("button", { class: "pc-start", type: "button", onClick: openCheck }, hideIcon(), "隠して確かめる");
  /** 今、図に出す通り道（隠して確かめている間と、通り道の確かめるの問いの間は出さない） */
  const shownRoute = () => (route && !routeMasked && !checker.active() ? route : null);
  const setRoute = (id: string | null) => {
    route = routes?.routes.find((item) => item.id === id) ?? null;
    chosen = null;
    const hash = `#/organs/${organ.id}/${spec.id}${route ? `/@${route.id}` : ""}`;
    if (location.hash !== hash) history.replaceState(null, "", hash);
    refresh();
  };
  const viewChips = () => (views.length ? [h("span", { class: "plate-views", role: "group", "aria-label": "図の絵" }, ...views.map((item) => h("button", {
    class: item.url === view ? "chip on" : "chip", type: "button", "aria-pressed": String(item.url === view),
    onClick: () => {
      view = item.url;
      refresh();
    },
  }, item.ja)))] : []);
  const renderTools = () => {
    toolbar.classList.toggle("pc-tools", checker.active());
    toolbar.replaceChildren(...viewChips(), ...(checker.active() ? checker.tools() : [
      // 通り道の切りかえは帯の先頭に（スマホでは帯が横にすべるので、見える所に）。押した道をもう一度押すと消す
      ...(routes ? [h("span", { class: "route-tools-label" }, "通り道"), ...routes.routes.map((item) => h("button", {
        class: item.id === route?.id ? "chip route-chip on" : "chip route-chip", type: "button", style: `--route:${item.color}`, "aria-pressed": String(item.id === route?.id),
        onClick: () => setRoute(item.id === route?.id ? null : item.id),
      }, h("span", { class: "route-dot", "aria-hidden": "true" }), item.label))] : []),
      checkButton,
      ...LABEL_MODES.map(([key, text]) => h("button", {
        class: key === labelMode ? "chip on" : "chip", type: "button", "aria-pressed": String(key === labelMode),
        onClick: () => {
          labelMode = key;
          saveMode(key);
          refresh();
        },
      }, text)),
    ]));
  };

  const choose = (i: number | null) => {
    if (i !== null && checker.active()) {
      // 確かめている間: まだ問うていない名前なら、それを先に問う。名前を出した所なら説明を出す
      if (checker.tap(i)) return;
      if (checker.view()?.hidden.has(i)) return;
    }
    chosen = i;
    refresh();
    if (i !== null) speak(i);
  };
  /** 光らせる名前（確かめている間は今の問い） */
  const marked = () => (checker.view() ? checker.current() ?? chosen : chosen);

  const draw = () => {
    const check = checker.view();
    // 図は帯の下から（狭い画面では帯が2行になる）。問うている間は、下の欄の上まで
    const top = Math.max(52, toolbar.offsetTop + toolbar.offsetHeight + 8);
    const bottom = !bar.hidden && !bar.classList.contains("pc-picking") ? bar.offsetHeight + 16 : 0;
    if (diagram) {
      const svg = diagram.svg((i) => choose(i), (i) => labelLines(labels[i], i, labelMode, check), marked());
      svg.style.top = `${top - 4}px`;
      svg.style.height = `calc(100% - ${top + Math.max(4, bottom)}px)`;
      paper.replaceChildren(svg);
      return;
    }
    if (!entry) {
      paper.replaceChildren(h("p", { class: "muted" }, "この図はまだ作られていません（node scripts/plates.mjs）。"));
      return;
    }
    const path = shownRoute();
    if (path) {
      // 通り道: 名前は道の所だけ（通る順の番号）。矢印とふさがる所を図に重ねる
      const order = routeLabels(path, labels);
      const k = chosen === null ? -1 : order.indexOf(chosen);
      drawPlate(layer, paper, {
        entry, spec, labels: order.map((i) => labels[i]), labelMode, check: null, chosen: k >= 0 ? k : null,
        choose: (j) => choose(order[j]), top, bottom, url: view, overlay: routeOverlay(path),
      });
      return;
    }
    drawPlate(layer, paper, { entry, spec, labels, labelMode, check, chosen: marked(), choose, top, bottom, url: view });
  };

  const listBox = h("div", {});
  const renderList = () => {
    const check = checker.view();
    // 確かめている間は、答えを出した名前だけ説明を出す（今の問いは「答えを見る」のあと）
    const shownIndex = check ? (checker.shown() ? checker.current() : chosen) : chosen;
    const chosenLabel = shownIndex !== null && !check?.hidden.has(shownIndex) ? labels[shownIndex] : null;
    const chosenTerm = chosenLabel ? nameOf(chosenLabel).term : undefined;
    const results = checker.results();
    const last = HIDE_KINDS.flatMap(([kind, name]) => (results[kind] ? [`${name} ${resultText(results[kind]!).replace("前回 ", "")}`] : []));
    listBox.replaceChildren(
      check || checker.active() ? h("div", { class: "pc-card pc-card-on" },
        h("p", { class: "pc-card-title" }, "隠して確かめています"),
        h("p", { class: "muted" }, "図の下の欄で「答えを見る」→ ○か×。図の番号を押すと、その名前から問います。「やめる」で元に戻ります。"))
        : h("div", { class: "pc-card" },
          h("div", { class: "pc-card-text" },
            h("p", { class: "pc-card-title" }, `この図の${labels.length}の名前を覚えたか確かめる`),
            h("p", { class: "muted" }, last.length ? `前回: ${last.join("・")}` : "名前を隠して1つずつ思い出します。日本語だけ・英語だけを隠すことも。")),
          h("button", { class: "primary pc-card-start", type: "button", onClick: openCheck }, hideIcon(), "隠して確かめる")),
      chosenLabel ? h("div", { class: "detail" },
        chosenTerm ? termCard(chosenTerm, { open: (word) => (location.hash = `#/explore/${word.id}`) }) : h("article", { class: "term-card" },
          h("div", { class: "term-head" }, h("span", { class: "term-ja" }, nameOf(chosenLabel).ja)),
          h("div", { class: "term-en" }, h("span", { lang: "en" }, nameOf(chosenLabel).en)),
          chosenLabel.note ? h("p", {}, noteText(chosenLabel.note)) : ""),
        chosenTerm ? termFigures(chosenTerm.id, { prefer: organ.id, except: spec.id, title: "この語が載っているほかの図" }) : "",
        chosenTerm ? h("div", { class: "nav-row" },
          organ.box && (organTerms(organ).includes(chosenTerm.id) || chosenTerm.of) ? h("a", { class: "ghost-button", href: `#/organs/${organ.id}/3d/${chosenTerm.id}` }, "立体で見る") : null,
          h("a", { class: "ghost-button", href: `#/explore/${chosenTerm.id}` }, "図鑑で開く"),
        ) : "",
      ) : check ? "" : h("p", { class: "muted" }, "名前を押すと説明が出ます。"),
      h("h3", {}, `この図の名前（${labels.length}）`),
      h("ol", { class: "plate-list" }, ...labels.map((label, i) => {
        const rows = labelLines(label, i, labelMode, check, false);
        const ja = rows.find((row) => !row.en);
        const en = rows.find((row) => row.en);
        return h("li", {}, h("button", { type: "button", class: i === marked() ? "term-row on" : "term-row", onClick: () => choose(i) },
          h("span", {}, ...(ja ? [markElement(ja.mark), ja.text] : [en?.text ?? ""])), h("span", { class: "en", lang: "en" }, ja && en ? en.text : "")));
      })),
    );
  };
  const routeBox = routes ? routePanel(ctx, routes, labels, {
    current: () => route,
    set: setRoute,
    pick: (i) => choose(i),
    mask: (on) => {
      routeMasked = on;
      draw();
    },
  }) : null;
  const find = sectionFindByPlate.get(spec.id);
  const refresh = () => {
    renderTools();
    draw();
    renderList();
    routeBox?.render();
  };

  const art = spec.art;
  body.replaceChildren(
    h("h3", { class: "plate-title" }, spec.title, h("span", { class: "en", lang: "en" }, `　${spec.en}`)),
    spec.note ? h("p", { class: "muted" }, noteText(spec.note)) : "",
    // 通り道の見比べと「3Dで見た場所を断面図で探す」は、要点より先に（図の帯からすぐ見えるように）
    routeBox?.element ?? "",
    find ? sectionFindCard(find, ctx.signal) : "",
    organ.id === "development" && spec.id !== "implantation" ? h("a", { class: "ghost-button embryo-link", href: embryoHref(spec.id) }, "このころの胚を3Dで見る ›") : "",
    spec.points?.length ? h("div", { class: "plate-points" }, h("h3", {}, "この図の要点"), h("ul", {}, ...spec.points.map((point) => h("li", {}, noteText(point))))) : "",
    listBox,
    // 紙のプリント（名前を番号の空欄に。src/ui/print.ts）。手で描いた模式図（血液の流れ）は紙にしない
    entry && !diagram ? h("a", { class: "ghost-button plate-print", href: `#/print/plate/${spec.id}` }, "この図を印刷する（書き込みプリント）") : "",
    entry && !diagram ? h("a", { class: "ghost-button plate-print", href: `#/trace/${spec.id}` }, "この図をなぞって描く") : "",
    art ? h("p", { class: "plate-credit muted" }, "図: ",
      h("a", { href: art.page, target: "_blank", rel: "noopener" }, art.author), "（",
      h("a", { href: art.licenseUrl, target: "_blank", rel: "noopener" }, art.license), `）。${art.changes}`) : "",
  );
  renderTools();
  renderList();
  routeBox?.render();
  // 3Dの欄の大きさ（境目のつまみ・⤢）が変わったら描き直す
  const observer = new ResizeObserver(() => draw());
  observer.observe(layer);
  ctx.signal.addEventListener("abort", () => observer.disconnect(), { once: true });
  draw();
  // 通り道を出して開いたとき（からだの旅などから）は、隠して確かめるの案内を出さない（図に重なる）
  if (labels.length && !route) void checkTip(layer, checkButton, ctx.signal, openCheck);
}
