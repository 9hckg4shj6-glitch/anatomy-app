import { termById } from "../content";
import { inCourse } from "../course";
import { db } from "../db";
import { h } from "../dom";
import { termsOfExperience } from "../experiences";
import { cutById } from "../nerve-cut";
import { PELVIS_TERMS } from "../pelvis";
import type { AppContext } from "./context";

/** はじめに出す語の数（残りは「ほか N語」で開く） */
const FIRST = 8;

/** その体験の画面（しくみの画面）に出てくる語。無ければ空 */
export function screenTerms(name: string, arg: string): string[] {
  const [id = "", sub = ""] = arg.split("/");
  const quiz = id === "quiz" || id === "drill" || sub === "quiz";
  if (quiz) return [];
  if (name === "motions") return id ? termsOfExperience(`m:${id}`) : [];
  if (name === "journey") return id ? termsOfExperience(`j:${id}`) : [];
  if (name === "embryo") return termsOfExperience("b:");
  if (name === "pelvis") return [...PELVIS_TERMS.keys()];
  if (name === "ecg") return ["", "monitor", "vector"].includes(id) ? termsOfExperience("e:", true) : termsOfExperience(`e:${id}`);
  const cut = name === "cut" ? cutById.get(id) : undefined;
  return cut ? [cut.id, ...new Set(cut.sites.flatMap((site) => [...site.lost, ...(site.weak ?? [])]))] : [];
}

/**
 * しくみの画面（動きの図鑑・からだの旅・神経を切る・心電図・胚の育ち・男女の骨盤）の終わりに出す「ここに出てくる語」。
 * 語を押すと図鑑へ、ボタンでその語だけを演習で解ける（見て分かったことを、そのまま覚えられるように。docs/整理-2026-12-30.md）。
 * 演習に出すのは今のコースの語だけ
 */
export function appendTermFooter(ctx: AppContext, name: string, arg: string): void {
  const ids = screenTerms(name, arg).filter((id) => termById.has(id));
  if (!ids.length) return;
  const own = ids.filter(inCourse);
  const chips = h("div", { class: "chip-list" });
  const box = h("section", { class: "home-card term-footer" },
    h("h3", {}, "ここに出てくる語"),
    chips,
    own.length ? h("a", { class: "ghost-button", href: `#/drill/terms/${own.join(",")}` }, own.length > 1 ? `この${own.length}語を解く ›` : `「${termById.get(own[0])!.ja}」を解く ›`) : "");
  void db.learned.bulkGet(ids).then((rows) => {
    const learned = new Set(rows.flatMap((row) => (row ? [row.termId] : [])));
    const fill = (all: boolean) => chips.replaceChildren(
      ...(all ? ids : ids.slice(0, FIRST)).map((id) => h("a", { class: "chip", href: `#/explore/${id}` },
        learned.has(id) ? h("span", { class: "term-footer-done", title: "学んだ語", "aria-label": "学んだ語" }, "✓") : "", termById.get(id)!.ja)),
      !all && ids.length > FIRST ? h("button", { class: "chip", type: "button", onClick: () => fill(true) }, `ほか ${ids.length - FIRST}語`) : "");
    fill(false);
  });
  ctx.panel.append(box);
}
