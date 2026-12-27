import { autoSpeak } from "../audio";
import { regionSystems, termById, type Organ, type PlateIndex, type PlateLabel, type PlateSpec } from "../content";
import { db, nowIso } from "../db";
import { h } from "../dom";
import { sectionFindKey, type SectionFind } from "../section-finds";
import { termAt, type AppContext } from "./context";
import { drawPlate, type CheckView } from "./plate-view";

/**
 * 3Dで見た場所を断面図で探す（src/section-finds.ts。docs/追加・改訂案.md の⑥）。#/organs/<臓器>/<図>/@find。
 * 1問ずつ、① 3Dの切り口で探す語をオレンジ色に見る → ② 断面図（名前を隠して番号だけ）でその語を押す →
 * ③ 答えたら、3Dと断面図（右下に小さく）の両方で同じ所を示す。終わったら正解の数を残す（db.settings の sectionFind.<ID>）
 */

// 探す語はオレンジ、間違えて選んだ語は青。境界（骨・屈筋支帯）と中を通る語は淡い色にして、オレンジが目立つように
const TARGET = "#ff7a1a";
const PICKED = "#3d7bd9";
const BOUND = "#e8dcc0";
const CONTENT = "#d9b8b0";

export interface SectionFindRecord {
  best: number;
  last: number;
  total: number;
  at: string;
}

export async function loadSectionFindRecord(id: string): Promise<SectionFindRecord | null> {
  const value = (await db.settings.get(sectionFindKey(id)))?.value as SectionFindRecord | undefined;
  return value && typeof value.best === "number" && typeof value.last === "number" ? value : null;
}

export async function sectionFindScreen(ctx: AppContext, organ: Organ, spec: PlateSpec, find: SectionFind, index: PlateIndex): Promise<void> {
  const { viewer, panel } = ctx;
  const entry = index.plates[spec.id];
  const region = termById.get(find.region);
  const targets = find.targets.filter((target) => termById.has(target.term) && entry?.labels.some((label) => label.term === target.term));
  const back = `#/organs/${organ.id}/${spec.id}`;
  if (!entry || !region?.region || !targets.length) {
    panel.replaceChildren(h("p", { class: "muted" }, "この図ではまだ使えません。"), h("a", { class: "ghost-button", href: back }, "図に戻る"));
    return;
  }
  const labels: PlateLabel[] = entry.labels;
  // 断面図で選べる名前: 大きく見せる所（view）の中のもの。局所解剖の語そのもの（手根管）は答えにならないので外す
  const [vx0, vy0, vx1, vy1] = find.view;
  const choices = labels.flatMap((label, i) => (label.term !== find.region && label.at[0] >= vx0 && label.at[0] <= vx1 && label.at[1] >= vy0 && label.at[1] <= vy1 ? [i] : []));
  const stage = document.getElementById("stage")!;

  // 断面図は3Dの上に重ねる紙。答えたあとは右下に小さく（sf-inset）
  const layer = h("div", { class: "plate-layer sf-layer", hidden: true });
  const paper = h("div", { class: "plate-paper" });
  const caption = h("p", { class: "plate-caption" }, find.caption);
  layer.append(paper, caption);
  stage.insertBefore(layer, stage.querySelector("canvas")?.nextSibling ?? null);
  ctx.signal.addEventListener("abort", () => layer.remove(), { once: true });

  type Phase = "look" | "find" | "answer" | "end";
  let phase: Phase = "look";
  let at = 0;
  let picked: number | null = null;
  let big = false;
  let tapped = "";
  const results: boolean[] = [];

  const target = () => targets[at];
  const targetTerm = () => termById.get(target().term)!;
  const targetIndex = () => labels.findIndex((label) => label.term === target().term);

  // 3D: 局所解剖の切り口（境界は薄い黄、探す語はオレンジ、間違えて選んだ語は青）
  const systems = [...new Set(["skeletal", ...regionSystems(region.region), ...(find.contents ?? []).flatMap((id) => termById.get(id)?.system ?? []), ...targets.map((item) => termById.get(item.term)!.system)])];
  await viewer.show({ systems, body: true });
  if (ctx.signal.aborted) return;
  const paint3d = () => {
    const wrong = picked !== null && picked !== targetIndex() ? labels[picked].term : undefined;
    const contents: [string, string][] = (find.contents ?? region.region!.contents).map((id) => [id, CONTENT]);
    const marks: [string, string][] = phase === "end" ? [] : [[target().term, TARGET], ...(wrong && termById.has(wrong) ? [[wrong, PICKED] as [string, string]] : [])];
    viewer.highlight([find.region], { color: BOUND, marks: [...contents, ...marks] });
    // 断面図で探している間は3Dの名前の札を出さない（図の上に重なり、答えが見える）
    const label = phase === "look" || phase === "answer";
    viewer.setLabel(label ? target().term : null, label ? targetTerm().ja : "");
  };
  viewer.onPick = (elementId, point) => {
    const term = termAt(ctx, elementId, point);
    tapped = term?.ja ?? "";
    renderPanel();
  };
  viewer.onHover = (elementId, point) => termAt(ctx, elementId, point)?.ja ?? null;

  const draw = () => {
    if (layer.hidden) return;
    const inset = layer.classList.contains("sf-inset");
    if (phase === "find") {
      // 名前は全部隠して番号だけ（押して答える）
      const check: CheckView = { hide: "all", hidden: new Set(choices.map((_, k) => k)), marks: new Map() };
      drawPlate(layer, paper, { entry, spec, labels: choices.map((i) => labels[i]), labelMode: "both", check, chosen: null, top: 44, view: find.view, numbersOnly: true, choose: (k) => answer(choices[k]) });
      return;
    }
    // 答えたあと: 探した語（と間違えて選んだ語）だけに名前を付けて示す
    const shown = [targetIndex(), ...(picked !== null && picked !== targetIndex() ? [picked] : [])];
    drawPlate(layer, paper, {
      entry, spec, labels: shown.map((i) => labels[i]), labelMode: "both", check: null, chosen: 0, top: inset ? 8 : 44, view: find.view, numbersOnly: true,
      url: entry.layers?.find((item) => item.id === find.answerLayer)?.url,
      choose: () => {},
    });
  };
  const observer = new ResizeObserver(() => draw());
  observer.observe(layer);
  ctx.signal.addEventListener("abort", () => observer.disconnect(), { once: true });

  const showLayer = (mode: "hidden" | "full" | "inset") => {
    layer.hidden = mode === "hidden";
    layer.classList.toggle("sf-inset", mode === "inset");
    caption.hidden = mode === "inset";
    // 向きの目印は図に重なるので、図を大きく出している間は隠す
    viewer.hideCompass(mode === "full");
    draw();
  };

  const look = () => {
    phase = "look";
    picked = null;
    tapped = "";
    big = false;
    showLayer("hidden");
    paint3d();
    viewer.focus(find.region);
    autoSpeak(targetTerm());
    ctx.hint("3Dを回して、まわりとの位置を見ておきましょう");
    renderPanel();
  };
  const findIt = () => {
    phase = "find";
    paint3d();
    showLayer("full");
    ctx.hint("");
    renderPanel();
  };
  const answer = (i: number) => {
    if (phase !== "find") return;
    picked = i;
    results[at] = i === targetIndex();
    phase = "answer";
    big = false;
    showLayer("inset");
    paint3d();
    viewer.focus(find.region, 3.2, true);
    renderPanel();
  };
  const next = () => {
    if (at + 1 < targets.length) {
      at++;
      look();
      return;
    }
    void finish();
  };
  const finish = async () => {
    phase = "end";
    showLayer("hidden");
    paint3d();
    const right = results.filter(Boolean).length;
    const before = await loadSectionFindRecord(find.id);
    const record: SectionFindRecord = { best: Math.max(right, before?.best ?? 0), last: right, total: targets.length, at: nowIso() };
    await db.settings.put({ key: sectionFindKey(find.id), value: record, updatedAt: nowIso() });
    if (ctx.signal.aborted) return;
    renderPanel();
  };

  const head = () => [
    h("a", { class: "back-link", href: back }, spec.title),
    h("h2", {}, `3Dで見た場所を断面図で探す：${find.title}`),
  ];
  let shownPhase = "";
  const renderPanel = () => {
    // 次の段に進んだら欄を上へ戻す（スマホでは前の段の下の方が見えたままになる）
    if (shownPhase !== `${phase}${at}`) {
      shownPhase = `${phase}${at}`;
      requestAnimationFrame(() => {
        panel.scrollTop = 0;
        window.scrollTo({ top: 0 });
      });
    }
    const term = targetTerm();
    const count = h("p", { class: "sf-count muted" }, `${find.title}　${at + 1} / ${targets.length}`);
    if (phase === "look") {
      panel.replaceChildren(...head(),
        at === 0 ? h("p", { class: "muted" }, find.lead) : "",
        count,
        h("p", { class: "prompt" }, "3Dのオレンジ色は ", h("b", {}, term.ja), "。まわりの骨・腱・神経との位置を見ておきましょう。"),
        h("p", { class: "sf-orient" }, find.orient),
        h("p", { class: "sf-legend muted" }, h("span", { class: "swatch", style: `background:${TARGET}` }), "探す所　", h("span", { class: "swatch", style: `background:${BOUND}` }), find.boundLabel ?? `${region.ja}の壁と屋根`),
        tapped ? h("p", { class: "sf-tapped" }, `タップした所：${tapped}`) : h("p", { class: "muted" }, "3Dの部位をタップすると名前が出ます。"),
        h("button", { class: "primary sf-go", type: "button", onClick: findIt }, "断面図で探す ›"),
      );
      return;
    }
    if (phase === "find") {
      panel.replaceChildren(
        count,
        h("p", { class: "prompt" }, "3Dで見た ", h("b", {}, term.ja), " は、断面図のどれ？"),
        h("p", { class: "muted" }, "図の番号を押して答えます。向きは3Dと同じです。"),
        h("button", { class: "ghost-button", type: "button", onClick: look }, "‹ 3Dをもう一度見る"),
      );
      return;
    }
    if (phase === "answer") {
      const ok = results[at];
      const wrongLabel = picked !== null && !ok ? labels[picked] : null;
      const wrongName = wrongLabel ? (wrongLabel.term ? termById.get(wrongLabel.term)?.ja : wrongLabel.ja) ?? "" : "";
      panel.replaceChildren(
        count,
        h("p", { class: ok ? "motion-check-ok" : "motion-check-ng" }, ok ? `✓ 正解：${term.ja}` : `✕ 選んだのは「${wrongName}」（青）。${term.ja}はオレンジ色の所`),
        h("p", {}, target().where),
        h("p", { class: "muted" }, big ? "断面図を大きく出しています。" : "3Dと、右下の断面図の同じ所を見比べましょう。"),
        h("div", { class: "nav-row" },
          h("button", {
            class: "ghost-button", type: "button",
            onClick: () => {
              big = !big;
              showLayer(big ? "full" : "inset");
              renderPanel();
            },
          }, big ? "3Dを大きく" : "断面図を大きく"),
          h("button", { class: "primary", type: "button", onClick: next }, at + 1 < targets.length ? "次へ ›" : "結果を見る")),
      );
      return;
    }
    const right = results.filter(Boolean).length;
    panel.replaceChildren(...head(),
      h("p", { class: "prompt" }, h("b", {}, `${targets.length}問中 ${right}問 正解`), right === targets.length ? "　全問正解です。" : ""),
      h("ol", { class: "sf-results" }, ...targets.map((item, i) => h("li", { class: results[i] ? "ok" : "ng" },
        h("b", {}, results[i] ? "✓ " : "✕ "), termById.get(item.term)?.ja ?? "", h("span", { class: "muted" }, `　${item.where.split("。")[0]}。`)))),
      h("div", { class: "nav-row" },
        h("button", {
          class: "primary", type: "button",
          onClick: () => {
            at = 0;
            results.length = 0;
            look();
          },
        }, "もう一度"),
        h("a", { class: "ghost-button", href: back }, "断面図に戻る"),
        h("a", { class: "ghost-button", href: `#/explore/${find.region}` }, `図鑑で${region.ja}を見る`)),
    );
  };

  look();
}
