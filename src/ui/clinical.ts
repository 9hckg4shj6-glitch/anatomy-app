import { clinicalCount, clinicalEntries, clinicalGroupOf, clinicalKindById, clinicalKinds, findClinical, type ClinicalEntry } from "../clinical";
import { advanceCount, advanceStatusById, advanceStatuses, advanceSystem, findAdvances, loadClinicalMore, type AdvanceStatus, type ClinicalMore } from "../clinical-more";
import { systemById, systems, termById } from "../content";
import { courseUnitOf } from "../course";
import { h } from "../dom";
import { foldKeep } from "../search";
import { advanceCard, MEDICAL_NOTE } from "./clinical-more";
import type { AppContext } from "./context";

/**
 * 臨床知識（#/clinical）: 調べるの中の1欄。臨床項目（content/clinical.json。語のカードでは閉じた欄の「臨床項目」）を読む画面。
 * 2つの切り口で分ける: 体の系統（循環器系など。中はレッスンのまとまり＝心臓・大きな血管…で見出し）と、
 * 病気の種類（心臓・血管／けが・骨折／がん・腫瘍…。content/clinical-kinds.json）。
 *
 * アドレス:
 * - #/clinical … 入口（系統のカードと種類のカード）
 * - #/clinical/<系統ID>[/<種類ID>] … 系統のページ（種類の札でしぼる）
 * - #/clinical/kind/<種類ID>[/<系統ID>] … 種類のページ（系統の札でしぼる）
 * - #/clinical/all[/<種類ID>] … 全部を系統の順に
 * - #/clinical/new[/<系統ID>][/<状況ID>] … 新しい医療（検査・治療・予防。content/clinical-advances.json）。主の語の系統と、日本での状況でしぼる
 * - 上のどれにも /find/<言葉> を付けると、その中を探す（#/clinical/find/<言葉> は全部から）
 *
 * 行を押すと図鑑でその語を開く。語のカードと違い、自分で開く画面なので、はじめての解剖のコースでも見られる。
 * 端末ごと: スマホは1列で、検索と札の帯を上に留める。iPad・PC は3Dを隠して画面を広く使い、カードを2〜3列に、
 * 広いときは左に系統と種類の目次を出す（styles.css の .clin。幅はコンテナクエリで決める）
 */
type Scope = { view: "home" | "system" | "kind" | "all" | "new"; system: string; kind: string; status?: AdvanceStatus };

export async function clinicalScreen(ctx: AppContext, arg = ""): Promise<void> {
  ctx.fold(true);
  ctx.hint("");
  void ctx.viewer.show({ systems: ["skeletal"], body: true });
  ctx.viewer.highlight([]);
  ctx.viewer.overview();

  const all = clinicalEntries();
  const systemIds = systems.map((system) => system.id).filter((id) => all.some((entry) => entry.term.system === id));
  const kindIds = clinicalKinds.map((kind) => kind.id).filter((id) => all.some((entry) => entry.kind === id));
  const { scope, query: startQuery } = parseClinicalArg(arg, systemIds, kindIds);

  const search = h("input", {
    class: "search clin-search", type: "search", "aria-label": "臨床知識を探す", enterkeyhint: "search",
    placeholder: scope.view === "home" ? "病名・症状・語の名前で探す" : `${scopeName(scope)}の中を探す`,
    autocomplete: "off", autocapitalize: "off", spellcheck: "false",
    onInput: () => show(),
  }) as HTMLInputElement;
  search.value = startQuery;
  const clear = h("button", {
    class: "clin-clear", type: "button", "aria-label": "探す言葉を消す", hidden: !startQuery,
    onClick: () => { search.value = ""; show(); search.focus({ preventScroll: true }); },
  }, "×");
  const chips = h("div", { class: "chip-list clin-chips", role: "group" });
  const head = h("div", { class: "clin-head" });
  const main = h("div", { class: "clin-main" });
  const nav = h("nav", { class: "clin-nav", "aria-label": "臨床知識の目次" });
  // 新しい医療の本文と論文は、画面を出してから読む（読めたら、もう一度出す）
  let more: ClinicalMore | undefined;
  let moreFailed = false;

  const show = () => {
    const query = search.value.trim();
    clear.hidden = !query;
    // 語を開いて戻ったとき、同じ所から続けられるように（アドレスだけ変える）
    const hash = clinicalHash(scope, query);
    if (location.hash !== hash) history.replaceState(null, "", hash);
    drawNav(nav, scope, all);
    root.classList.toggle("is-home", scope.view === "home");
    if (scope.view === "home" && !query) {
      chips.replaceChildren();
      chips.hidden = true;
      main.replaceChildren(...homeView(all, systemIds, kindIds));
      return;
    }
    if (scope.view === "new") return showNew(query);
    // その切り口の中の項目（系統のページなら系統の項目。もう1つの切り口の札は、この中の数で出す）
    const inPage = all.filter((entry) =>
      scope.view === "system" ? entry.term.system === scope.system : scope.view === "kind" ? entry.kind === scope.kind : true);
    const pool = query ? intersect(findClinical(query), inPage) : inPage;
    drawChips(pool);
    const found = pool.filter(passesFilter);
    const marks = query ? [foldKeep(query).replace(/\s+/g, "")] : [];
    head.replaceChildren(...pageHead(scope, inPage.length));
    const advances = query && more ? findAdvances(more.advances, query).length : 0;
    main.replaceChildren(
      advances ? h("a", { class: "ghost-button clin-all-link clin-new-link", href: `#/clinical/new/find/${encodeURIComponent(query)}` }, `「新しい医療」にも ${advances}件あります`) : "",
      ...listView(found, query, marks, scope.view !== "kind"));
  };

  /** 新しい医療のページ: 上に日本での状況の札、留める帯に系統の札。見出しは系統ごと（治療どうしなので、病気の種類では分かれにくい） */
  const showNew = (query: string) => {
    const marks = query ? [foldKeep(query).replace(/\s+/g, "")] : [];
    const pool = more ? (query ? findAdvances(more.advances, query) : more.advances) : [];
    const bySystem = pool.filter((item) => !scope.system || advanceSystem(item) === scope.system);
    const byStatus = pool.filter((item) => !scope.status || item.status === scope.status);
    const found = bySystem.filter((item) => !scope.status || item.status === scope.status);
    head.replaceChildren(
      h("div", { class: "clin-page-head", style: "--tile:var(--accent)" },
        h("a", { class: "clin-back", href: "#/clinical" }, "‹ 臨床知識"),
        h("h3", { class: "clin-page-title" }, "新しい医療", h("span", { class: "muted" }, ` ${advanceCount}件`)),
        h("p", { class: "clin-page-sub" }, "この20年ほどで広まった検査・治療・予防と、研究中のもの。効き目の数字は、PubMed で実在を確かめた論文から取りました。")),
      h("p", { class: "adv-note" }, MEDICAL_NOTE),
      h("div", { class: "chip-list adv-status-chips", role: "group", "aria-label": "日本での状況でしぼる" },
        ...advanceStatuses.map((status) => h("button", {
          class: scope.status === status.id ? "chip on" : "chip", type: "button", "aria-pressed": String(scope.status === status.id),
          onClick: () => { scope.status = scope.status === status.id ? undefined : status.id; show(); },
        }, h("span", { class: "clin-swatch", style: `--swatch:${status.color}`, "aria-hidden": "true" }), status.ja,
        h("span", { class: "chip-count" }, ` ${bySystem.filter((item) => item.status === status.id).length}`)))),
    );
    const chip = (id: string, label: string, count: number, color?: string) => h("button", {
      class: scope.system === id ? "chip on" : "chip", type: "button", "aria-pressed": String(scope.system === id),
      onClick: () => { scope.system = id; show(); chipsScrollIntoView(); },
    }, color ? h("span", { class: "clin-swatch", style: `--swatch:${color}`, "aria-hidden": "true" }) : "", label, h("span", { class: "chip-count" }, ` ${count}`));
    const groups = systems.map((system) => [system, found.filter((item) => advanceSystem(item) === system.id)] as const).filter(([, items]) => items.length);
    chips.hidden = false;
    chips.setAttribute("aria-label", "系統でしぼる");
    chips.replaceChildren(chip("", "すべて", byStatus.length), ...systems.flatMap((system) => {
      const count = byStatus.filter((item) => advanceSystem(item) === system.id).length;
      return count || scope.system === system.id ? [chip(system.id, system.ja, count, system.color)] : [];
    }));
    const mark = (text: string) => marked(text, marks);
    const cardsOf = (items: typeof found) => h("ul", { class: "clin-cards" }, ...items.map((item) => h("li", {}, advanceCard(item, more!, mark))));
    main.replaceChildren(...(!more
      ? [h("p", { class: "look-count" }, moreFailed ? "読みこめませんでした。電波の届く所で、もう一度開いてください。" : "読みこんでいます…")]
      : !found.length
        ? [h("p", { class: "look-count" }, query ? `「${query}」に当たる新しい医療は見つかりませんでした。` : "この組み合わせに入るものはありません。")]
        : query
          ? [h("p", { class: "look-count" }, `${found.length}件`), cardsOf(found)]
          : groups.map(([system, items]) => h("section", { class: "clin-group", "aria-label": system.ja },
            h("h4", { class: "clin-group-title", style: `--tile:${system.color}` }, system.ja, h("span", { class: "muted" }, ` ${items.length}`)),
            cardsOf(items)))));
  };

  /** 札でしぼる軸: 系統のページは種類、種類のページは系統、全部・入口から探すときは系統 */
  const chipAxis = (): "kind" | "system" => (scope.view === "system" || scope.view === "all" ? "kind" : "system");
  const passesFilter = (entry: ClinicalEntry) =>
    chipAxis() === "kind" ? !scope.kind || entry.kind === scope.kind : !scope.system || entry.term.system === scope.system;

  const drawChips = (pool: ClinicalEntry[]) => {
    const axis = chipAxis();
    const picked = axis === "kind" ? scope.kind : scope.system;
    const ids = axis === "kind" ? kindIds : systemIds;
    const counts = ids.map((id) => [id, pool.filter((entry) => (axis === "kind" ? entry.kind : entry.term.system) === id).length] as const);
    const chip = (id: string, label: string, count: number, color?: string) => h("button", {
      class: picked === id ? "chip on" : "chip", type: "button", "aria-pressed": String(picked === id),
      onClick: () => {
        if (axis === "kind") scope.kind = id;
        else scope.system = id;
        show();
        chipsScrollIntoView();
      },
    }, color ? h("span", { class: "clin-swatch", style: `--swatch:${color}`, "aria-hidden": "true" }) : "", label, h("span", { class: "chip-count" }, ` ${count}`));
    chips.hidden = false;
    chips.setAttribute("aria-label", axis === "kind" ? "病気の種類でしぼる" : "系統でしぼる");
    chips.replaceChildren(
      chip("", "すべて", pool.length),
      ...counts.filter(([id, count]) => count || id === picked).map(([id, count]) => axis === "kind"
        ? chip(id, clinicalKindById.get(id)?.ja ?? id, count, clinicalKindById.get(id)?.color)
        : chip(id, systemById.get(id)?.ja ?? id, count, systemById.get(id)?.color)));
  };
  /** 札を押したあと、一覧の頭が札の帯の下に見えるように（長い一覧の途中で押したとき） */
  const chipsScrollIntoView = () => {
    const top = main.getBoundingClientRect().top;
    if (top < 0) main.scrollIntoView({ block: "start" });
  };

  const root = h("div", { class: "clin" },
    // 系統・種類のページでは、上の帯の「臨床知識」とページの見出し（‹ 臨床知識）があるので、大きな見出しは出さない
    scope.view === "home" ? h("div", { class: "tab-head" }, h("h2", {}, "臨床知識"), h("span", { class: "muted" }, `${clinicalCount}項目`)) : "",
    scope.view === "home" ? h("p", { class: "home-note clin-note" }, "国家試験によく出る病気・症状・検査を、語ごとに1文で。体の系統からも、病気の種類からも探せます。押すと図鑑でその語を開きます。") : "",
    h("div", { class: "clin-body" },
      nav,
      h("div", { class: "clin-content" },
        head,
        h("div", { class: "clin-bar" }, h("div", { class: "clin-search-box" }, search, clear), chips),
        main,
      ),
    ),
  );
  ctx.panel.replaceChildren(root);
  show();
  loadClinicalMore().then((loaded) => { more = loaded; }, () => { moreFailed = true; }).then(() => {
    // 入口を開いただけなら出し直さなくてよい（押そうとしたカードが動かないように）
    if (!ctx.signal?.aborted && (scope.view === "new" || search.value.trim())) show();
  });
  if (startQuery && matchMedia("(hover: hover) and (pointer: fine)").matches) search.focus({ preventScroll: true });
}

/** アドレスの後ろ（#/clinical/ のあと）を、切り口と探す言葉に */
export function parseClinicalArg(arg: string, systemIds: string[], kindIds: string[]): { scope: Scope; query: string } {
  const found = /^(?:(.*?)\/)?find\/(.*)$/.exec(arg);
  const query = found ? found[2] : "";
  const [first = "", second = "", third = ""] = (found ? found[1] ?? "" : arg).split("/");
  const sys = (id: string) => (systemIds.includes(id) ? id : "");
  const kind = (id: string) => (kindIds.includes(id) ? id : "");
  if (first === "kind" && kind(second)) return { scope: { view: "kind", kind: second, system: sys(third) }, query };
  if (first === "new") {
    const rest = [second, third];
    const status = rest.find((id) => advanceStatusById.has(id as AdvanceStatus)) as AdvanceStatus | undefined;
    return { scope: { view: "new", kind: "", system: rest.find((id) => systems.some((system) => system.id === id)) ?? "", ...(status ? { status } : {}) }, query };
  }
  if (first === "all") return { scope: { view: "all", kind: kind(second), system: "" }, query };
  if (sys(first)) return { scope: { view: "system", system: first, kind: kind(second) }, query };
  return { scope: { view: "home", system: "", kind: "" }, query };
}

/** 今の切り口と探す言葉のアドレス */
export function clinicalHash(scope: Scope, query = ""): string {
  const base = scope.view === "system" ? [scope.system, scope.kind]
    : scope.view === "kind" ? ["kind", scope.kind, scope.system]
    : scope.view === "all" ? ["all", scope.kind]
    : scope.view === "new" ? ["new", scope.system, scope.status ?? ""]
    : [];
  const path = base.filter(Boolean);
  if (query) path.push("find", encodeURIComponent(query));
  return path.length ? `#/clinical/${path.join("/")}` : "#/clinical";
}

function scopeName(scope: Scope): string {
  if (scope.view === "system") return systemById.get(scope.system)?.ja ?? "";
  if (scope.view === "kind") return clinicalKindById.get(scope.kind)?.ja ?? "";
  return scope.view === "new" ? "新しい医療" : "すべて";
}

/** 探した結果のうち、このページの中のもの（findClinical の並び＝名前で当たったものが先、を保つ） */
function intersect(hits: ClinicalEntry[], inPage: ClinicalEntry[]): ClinicalEntry[] {
  const keep = new Set(inPage.map((entry) => entry.term.id));
  return hits.filter((entry) => keep.has(entry.term.id));
}

/** 入口: 体の系統のカードと、病気の種類のカード */
function homeView(all: ClinicalEntry[], systemIds: string[], kindIds: string[]): Node[] {
  const systemTile = (id: string) => {
    const system = systemById.get(id);
    const mine = all.filter((entry) => entry.term.system === id);
    // 系統の中の種類の割合を細い帯で（種類のカードの色と同じ）。多い種類を2つまで字でも
    const byKind = kindIds.map((kind) => [kind, mine.filter((entry) => entry.kind === kind).length] as const).filter(([, count]) => count);
    const top = [...byKind].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([kind]) => clinicalKindById.get(kind)?.ja).join("、");
    return h("a", { class: "clin-tile", href: `#/clinical/${id}`, style: `--tile:${system?.color ?? "#999"}` },
      h("span", { class: "clin-tile-name" }, system?.ja ?? id, h("span", { class: "clin-tile-count" }, `${mine.length}`)),
      h("span", { class: "clin-tile-hint" }, `多いのは ${top}`),
      h("span", { class: "clin-mix", "aria-hidden": "true" },
        ...byKind.map(([kind, count]) => h("span", { style: `flex:${count};background:${clinicalKindById.get(kind)?.color}` }))),
    );
  };
  const kindTile = (id: string) => {
    const kind = clinicalKindById.get(id)!;
    const count = all.filter((entry) => entry.kind === id).length;
    return h("a", { class: "clin-tile is-kind", href: `#/clinical/kind/${id}`, style: `--tile:${kind.color}` },
      h("span", { class: "clin-tile-name" }, kind.ja, h("span", { class: "clin-tile-count" }, `${count}`)),
      h("span", { class: "clin-tile-hint" }, kind.hint),
    );
  };
  return [
    h("a", { class: "clin-new-card", href: "#/clinical/new" },
      h("span", { class: "clin-tile-name" }, "新しい医療", h("span", { class: "clin-tile-count" }, `${advanceCount}`)),
      h("span", { class: "clin-tile-hint" }, "TAVI・iPS細胞・遺伝子の治療・新しいワクチンなど。日本で使えるかと、根拠の論文も")),
    h("h3", { class: "clin-section-title" }, "体の系統から"),
    h("div", { class: "clin-tiles" }, ...systemIds.map(systemTile)),
    h("h3", { class: "clin-section-title" }, "病気の種類から"),
    h("div", { class: "clin-tiles" }, ...kindIds.map(kindTile)),
    h("a", { class: "ghost-button clin-all-link", href: "#/clinical/all" }, `全部を系統の順に読む（${all.length}項目）`),
  ];
}

/** 系統・種類のページの見出し（‹ 臨床知識 と、ページの名前・数） */
function pageHead(scope: Scope, count: number): Node[] {
  if (scope.view === "home") return [];
  const color = scope.view === "system" ? systemById.get(scope.system)?.color : scope.view === "kind" ? clinicalKindById.get(scope.kind)?.color : undefined;
  const sub = scope.view === "kind" ? clinicalKindById.get(scope.kind)?.hint : scope.view === "system" ? "体の系統" : "系統の順";
  return [h("div", { class: "clin-page-head", style: color ? `--tile:${color}` : "" },
    h("a", { class: "clin-back", href: "#/clinical" }, "‹ 臨床知識"),
    h("h3", { class: "clin-page-title" }, scope.view === "all" ? "すべての臨床知識" : scopeName(scope), h("span", { class: "muted" }, ` ${count}項目`)),
    sub ? h("p", { class: "clin-page-sub" }, sub) : "",
  )];
}

/** 一覧: 探しているときは当たった順に1つの束。探していないときは見出しで分ける（系統のページはまとまり、ほかは系統） */
function listView(found: ClinicalEntry[], query: string, marks: string[], showKind: boolean): Node[] {
  if (!found.length) {
    return [h("p", { class: "look-count" }, query ? `「${query}」に当たる臨床知識は見つかりませんでした。` : "ここに入る臨床知識はまだありません。")];
  }
  if (query) return [h("p", { class: "look-count" }, `${found.length}項目`), cards(found, marks, { system: true, kind: showKind })];
  const bySystem = new Set(found.map((entry) => entry.term.system)).size > 1;
  const groups = new Map<string, ClinicalEntry[]>();
  for (const entry of found) {
    const key = bySystem ? entry.term.system : clinicalGroupOf(entry.term);
    groups.set(key, [...(groups.get(key) ?? []), entry]);
  }
  // まとまりが1つだけ（または無い）なら見出しは付けない
  if (groups.size === 1 && !bySystem) return [cards(found, marks, { system: false, kind: showKind })];
  return [...groups].flatMap(([key, entries]) => {
    const system = bySystem ? systemById.get(key) : undefined;
    return [h("section", { class: "clin-group", "aria-label": system?.ja ?? key ?? "そのほか" },
      h("h4", { class: "clin-group-title", style: system ? `--tile:${system.color}` : "" },
        system?.ja ?? (key || "そのほか"), h("span", { class: "muted" }, ` ${entries.length}`)),
      cards(entries, marks, { system: false, kind: showKind, group: bySystem ? undefined : key }),
    )];
  });
}

/** カードに出すもの: 系統の名前・種類の札（そのページの切り口なら出さない）。group はその見出し（場所が同じ名前なら出さない） */
type CardShow = { system: boolean; kind: boolean; group?: string };

function cards(entries: ClinicalEntry[], marks: string[], show: CardShow): HTMLElement {
  return h("ul", { class: "clin-cards" }, ...entries.map((entry) => h("li", {}, clinicalCard(entry, marks, show))));
}

/** 画面の1枚: 語の名前（日本語と英語）・臨床項目の文（全部）・種類と場所 */
function clinicalCard({ term, text, kind }: ClinicalEntry, marks: string[], show: CardShow): HTMLElement {
  const system = systemById.get(term.system);
  const kindInfo = clinicalKindById.get(kind);
  const parent = term.of ? termById.get(term.of)?.ja : undefined;
  const lesson = parent ? `${parent}の部位` : courseUnitOf(term.id)?.title ?? "";
  const place = [show.system ? system?.ja ?? "" : "", lesson === show.group ? "" : lesson].filter(Boolean).join(" › ");
  return h("a", { class: "clin-card", href: `#/explore/${term.id}`, style: `--system:${system?.color ?? "#999"}` },
    h("span", { class: "clin-card-name" }, h("span", { class: "clin-ja" }, ...marked(term.ja, marks)), h("span", { class: "look-en", lang: "en" }, term.en)),
    h("span", { class: "clin-text" }, ...marked(text, marks)),
    h("span", { class: "clin-meta" },
      show.kind && kindInfo ? h("span", { class: "clin-kind", style: `--swatch:${kindInfo.color}` }, kindInfo.ja) : "",
      place ? h("span", { class: "clin-place" }, place) : ""),
  );
}

/** 広い画面の左の目次: 系統と種類（今のページに印） */
function drawNav(nav: HTMLElement, scope: Scope, all: ClinicalEntry[]): void {
  const link = (href: string, label: string, count: number, color: string, current: boolean) => h("a", {
    class: current ? "clin-nav-link on" : "clin-nav-link", href, style: `--swatch:${color}`, "aria-current": current ? "page" : undefined,
  }, h("span", { class: "clin-swatch", "aria-hidden": "true" }), h("span", { class: "clin-nav-name" }, label), h("span", { class: "clin-nav-count" }, `${count}`));
  const systemIds = systems.map((system) => system.id).filter((id) => all.some((entry) => entry.term.system === id));
  nav.replaceChildren(
    h("a", { class: scope.view === "home" ? "clin-nav-link on is-top" : "clin-nav-link is-top", href: "#/clinical" }, "入口"),
    h("a", { class: scope.view === "new" ? "clin-nav-link on is-top" : "clin-nav-link is-top", href: "#/clinical/new" }, "新しい医療"),
    h("p", { class: "clin-nav-title" }, "体の系統"),
    ...systemIds.map((id) => link(`#/clinical/${id}`, systemById.get(id)?.ja ?? id, all.filter((entry) => entry.term.system === id).length,
      systemById.get(id)?.color ?? "#999", scope.view === "system" && scope.system === id)),
    h("p", { class: "clin-nav-title" }, "病気の種類"),
    ...clinicalKinds.filter((kind) => all.some((entry) => entry.kind === kind.id)).map((kind) => link(`#/clinical/kind/${kind.id}`, kind.ja,
      all.filter((entry) => entry.kind === kind.id).length, kind.color, scope.view === "kind" && scope.kind === kind.id)),
    h("a", { class: scope.view === "all" ? "clin-nav-link on is-top" : "clin-nav-link is-top", href: "#/clinical/all" }, "すべて（系統の順）"),
  );
}

/** 臨床知識の1行（調べるの検索の結果の上に出す）: 系統の色の点・語の名前（日本語と英語）・臨床項目の文（全部）・種類と場所 */
export function clinicalRow({ term, text, kind }: ClinicalEntry, marks: string[], where = true): HTMLElement {
  const system = systemById.get(term.system);
  const parent = term.of ? termById.get(term.of)?.ja : undefined;
  const place = [clinicalKindById.get(kind)?.ja ?? "", where ? system?.ja ?? "" : "", parent ? `${parent}の部位` : courseUnitOf(term.id)?.title ?? ""].filter(Boolean).join(" › ");
  return h("li", {}, h("a", { class: "look-row clin-row", href: `#/explore/${term.id}` },
    h("span", { class: "look-dot", style: `background:${system?.color ?? "#999"}`, "aria-hidden": "true" }),
    h("span", { class: "look-text" },
      h("span", { class: "look-ja" }, ...marked(term.ja, marks), h("span", { class: "look-en", lang: "en" }, term.en)),
      h("span", { class: "clin-text" }, ...marked(text, marks)),
      place ? h("span", { class: "look-where" }, place) : "",
    ),
  ));
}

/** text の中の、探した言葉に当たる所を <mark> に（表記をそろえても字数の変わらないときだけ） */
function marked(text: string, marks: string[]): (Node | string)[] {
  const folded = foldKeep(text);
  if (folded.length !== text.length) return [text];
  for (const mark of marks) {
    const at = mark ? folded.indexOf(mark) : -1;
    if (at >= 0) return [text.slice(0, at), h("mark", {}, text.slice(at, at + mark.length)), text.slice(at + mark.length)];
  }
  return [text];
}
