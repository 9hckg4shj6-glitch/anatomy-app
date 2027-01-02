import { isPlateUnit, organs, systemById, type Unit } from "../content";
import { isBeginner } from "../course";
import { db } from "../db";
import { canUseExam } from "../profile";
import { h } from "../dom";
import { COURSES, courseOf } from "../settings";
import { sceneFor, type AppContext } from "./context";
import { lessonMinutes } from "./home";
import { nextLesson, pathUnits } from "./lessons";
import { tabIntro } from "./tab-intro";

/** 学び方の一覧の絵（線で描く。色は CSS の currentColor） */
export const ICONS = {
  bone: `<circle cx="5.9" cy="15.6" r="2.2"/><circle cx="8.4" cy="18.1" r="2.2"/><circle cx="15.6" cy="5.9" r="2.2"/><circle cx="18.1" cy="8.4" r="2.2"/><path d="m8.1 14.1 6-6M9.9 15.9l6-6"/>`,
  lessons: `<path d="M12 6.5C10 5 7.3 4.5 4 4.8v13.4c3.3-.3 6 .2 8 1.7 2-1.5 4.7-2 8-1.7V4.8c-3.3-.3-6 .2-8 1.7Z"/><path d="M12 6.5v13.4"/>`,
  drill: `<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4.2"/><circle cx="12" cy="12" r="1" fill="currentColor"/>`,
  exam: `<rect x="5" y="4" width="14" height="17" rx="2.2"/><path d="M9 3h6v2.5H9z"/><path d="m8.8 13.2 2.2 2.2 4.2-4.4"/>`,
  explore: `<circle cx="10.5" cy="10.5" r="6.2"/><path d="m15.2 15.2 5 5"/><path d="M8 10.5h5M10.5 8v5"/>`,
  organ: `<path d="M12 20s-7.5-4.6-7.5-10.2A4.2 4.2 0 0 1 12 7.2a4.2 4.2 0 0 1 7.5 2.6C19.5 15.4 12 20 12 20Z"/><path d="M12 7.2V4"/>`,
  motion: `<path d="M3 12h3.5l2-5 3 10 2.5-7 1.5 2H21"/>`,
  ecg: `<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M5 13h3l1.5-4 2 7 1.5-5 1 2H19"/>`,
  etym: `<rect x="2.5" y="7.5" width="6" height="7" rx="1.6"/><rect x="9" y="7.5" width="6" height="7" rx="1.6"/><rect x="15.5" y="7.5" width="6" height="7" rx="1.6"/><path d="M5.5 17.5v2h13v-2"/>`,
  roots: `<path d="M12 21v-8"/><path d="M12 13c0-4 2.5-6.5 7-6.5 0 4-2.5 6.5-7 6.5Z"/><path d="M12 13c0-3-2-5-5.5-5 0 3 2 5 5.5 5Z"/>`,
  progress: `<path d="M4 20h16"/><path d="M7 17v-5M12 17V7M17 17v-8"/>`,
  settings: `<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>`,
  star: `<path d="m12 3.8 2.5 5.2 5.7.8-4.1 4 1 5.7-5.1-2.7-5.1 2.7 1-5.7-4.1-4 5.7-.8z"/>`,
  credits: `<circle cx="12" cy="12" r="8"/><path d="M12 11v5M12 8h.01"/>`,
  guide: `<circle cx="12" cy="12" r="8"/><path d="M9.7 9.6a2.4 2.4 0 1 1 3.3 2.2c-.6.3-1 .8-1 1.4v.5"/><path d="M12 16.6h.01"/>`,
  model: `<path d="M12 3.2 19.6 7.6v8.8L12 20.8l-7.6-4.4V7.6Z"/><path d="M4.4 7.6 12 12l7.6-4.4M12 12v8.8"/>`,
  play: `<path d="M7.5 8h9a4 4 0 0 1 3.9 4.9l-.9 3.9a2.3 2.3 0 0 1-4 .9L13.9 16h-3.8l-1.6 1.7a2.3 2.3 0 0 1-4-.9l-.9-3.9A4 4 0 0 1 7.5 8Z"/><path d="M8.5 10.8v3.4M6.8 12.5h3.4M15.5 11.5h.01M17.3 13.5h.01"/>`,
  today: `<rect x="4" y="5" width="16" height="15" rx="3"/><path d="M8 3v4M16 3v4M4 10h16"/>`,
  again: `<path d="M4.5 11a7.5 7.5 0 0 1 13-4.6L19.5 8.5"/><path d="M19.5 4v4.5H15"/><path d="M19.5 13a7.5 7.5 0 0 1-13 4.6L4.5 15.5"/><path d="M4.5 20v-4.5H9"/>`,
  journey: `<path d="M12 3.5c3 4 5.5 7.2 5.5 10a5.5 5.5 0 0 1-11 0c0-2.8 2.5-6 5.5-10Z"/><path d="M9.5 14.5a2.5 2.5 0 0 0 2.5 2.5"/>`,
  embryo: `<path d="M8.2 4.6a5 5 0 1 1 1.3 9.6c-1.1 1.8-.4 4 2.2 4.4 2.2.3 4.2-.8 5.3-2.6"/><circle cx="13" cy="8.2" r=".9"/><path d="M8.2 4.6C6 6.5 4.8 9.3 5 12.4c.3 4.2 3.2 7.6 7.4 8.1"/>`,
  pelvis: `<path d="M12 8.2c-1.6-1.4-3-1.8-4.2-1.6C6.6 4.6 4.6 4 3 4.6c-.4 4 1 7.4 4 9.2-.6 2.6.6 5 3 5.8l2-4 2 4c2.4-.8 3.6-3.2 3-5.8 3-1.8 4.4-5.2 4-9.2-1.6-.6-3.6 0-4.8 2-1.2-.2-2.6.2-4.2 1.6z"/><path d="M8.6 11.5c.8 2 2 3.2 3.4 4.1 1.4-.9 2.6-2.1 3.4-4.1"/>`,
  cut: `<circle cx="6.5" cy="6.5" r="2.6"/><circle cx="6.5" cy="17.5" r="2.6"/><path d="M8.7 8.1 20 17M8.7 15.9 20 7"/>`,
  clinical: `<path d="M6 3.5v5a4 4 0 0 0 8 0v-5"/><path d="M10 12.5v2.5a4.5 4.5 0 0 0 9 0v-2"/><circle cx="19" cy="11" r="2"/>`,
  advance: `<path d="M9.5 3.5h5M10.5 3.5v6l-5 8.6a1.6 1.6 0 0 0 1.4 2.4h10.2a1.6 1.6 0 0 0 1.4-2.4l-5-8.6v-6"/><path d="M8 14.5h8"/>`,
  trace: `<path d="m14.5 5.5 4 4L8.5 19.5l-5 1 1-5Z"/><path d="m12.5 7.5 4 4"/><path d="M14 20.5h6.5"/>`,
  print: `<path d="M7 9V4h10v5"/><rect x="4" y="9" width="16" height="8" rx="2"/><path d="M7 14h10v6H7z"/>`,
  sync: `<path d="M7.2 18.5h9.6a3.9 3.9 0 0 0 .5-7.77A5.6 5.6 0 0 0 6.5 9.6a4.45 4.45 0 0 0 .7 8.9Z"/><path d="m10 14.2 1.6 1.6 3-3.2"/>`,
};

/** コースを変えると使える学び方の行き先（設定のコースの所） */
const COURSE_SETTING: [string, string] = ["#/settings/course", "設定でコースを変える"];

/** 鍵（まだ使えない学び方の印） */
const LOCK = `<rect x="5.5" y="10.5" width="13" height="9.5" rx="2"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/>`;

/** 一覧の1行（絵・題・説明・›） */
export function itemRow(href: string, icon: keyof typeof ICONS, color: string, title: string, sub: string, meta = ""): HTMLElement {
  const mark = h("span", { class: "home-item-icon", style: `--item:${color}`, "aria-hidden": "true" });
  mark.innerHTML = `<svg viewBox="0 0 24 24">${ICONS[icon]}</svg>`;
  return h("li", {}, h("a", { class: "home-item", href },
    mark,
    h("span", { class: "home-item-text" }, h("span", { class: "home-item-title" }, title), h("span", { class: "home-item-sub" }, sub)),
    meta ? h("span", { class: "home-item-meta" }, meta) : "",
  ));
}

/**
 * まだ使えない学び方の行（絵・題・どうすれば使えるか・鍵）。学ぶの一覧に全部の学び方を見せるため。
 * 設定を変えれば使えるもの（覚える量を「標準」に）は、go に [行き先, 押したときの言葉] を渡すと、押してその設定へ行ける
 */
export function lockedRow(icon: keyof typeof ICONS, color: string, title: string, sub: string, go?: [href: string, label: string]): HTMLElement {
  const mark = h("span", { class: "home-item-icon", style: `--item:${color}`, "aria-hidden": "true" });
  mark.innerHTML = `<svg viewBox="0 0 24 24">${ICONS[icon]}</svg>`;
  const lock = h("span", { class: "home-item-lock", "aria-hidden": "true" });
  lock.innerHTML = `<svg viewBox="0 0 24 24">${LOCK}</svg>`;
  const text = h("span", { class: "home-item-text" },
    h("span", { class: "home-item-title" }, title, h("span", { class: "visually-hidden" }, "（まだ使えません）")),
    h("span", { class: "home-item-sub wrap" }, sub),
    go ? h("span", { class: "home-item-go" }, `${go[1]} ›`) : "");
  return h("li", {}, go
    ? h("a", { class: "home-item locked can-unlock", href: go[0] }, mark, text, lock)
    : h("div", { class: "home-item locked", "aria-disabled": "true" }, mark, text, lock));
}

/** 学び方の小さな札（絵・題・短い説明）。ときどき使う学び方を、行より小さく2列に。lock なら鍵を付け、押すと使えるようにする所へ */
function wayTile(href: string, icon: keyof typeof ICONS, color: string, title: string, sub: string, lock = false): HTMLElement {
  const mark = h("span", { class: "home-item-icon", style: `--item:${color}`, "aria-hidden": "true" });
  mark.innerHTML = `<svg viewBox="0 0 24 24">${lock ? LOCK : ICONS[icon]}</svg>`;
  return h("li", {}, h("a", { class: lock ? "way-tile locked" : "way-tile", href }, mark,
    h("span", { class: "way-tile-title" }, title, lock ? h("span", { class: "visually-hidden" }, "（まだ使えません）") : ""),
    h("span", { class: "way-tile-sub" }, sub)));
}

/** 遊ぶの一覧（遊ぶのタブ #/play。学ぶからは「しくみを体験」の1行で開く） */
export function playRows(): HTMLElement[] {
  return [
    itemRow("#/journey", "journey", "#c2493a", "からだの旅", "赤血球や食べ物といっしょに、血管や腸の中を進む"),
    itemRow("#/cut", "cut", "#b8862b", "神経を切る", "切ると止まる筋・動かない手や顔・しびれる所。患者を診て当てる問いも"),
    itemRow("#/motions", "motion", "#7a4fb5", "動きの図鑑", "呼吸・心臓・嚥下・歩行など。模型を動かして1つずつ"),
    itemRow("#/ecg", "ecg", "#c8323c", "心電図", "流れる波形と、心臓の光る所を合わせて見る"),
    itemRow("#/embryo", "embryo", "#c77a55", "胚の育ち", "受精から4〜8週の本物の胚。手足の芽が指になるまで"),
    itemRow("#/pelvis", "pelvis", "#4f7f8f", "男女の骨盤をくらべる", "本物の骨盤を並べて、形の違いを見る"),
  ];
}

/**
 * 学ぶ（#/study）: いちばん上にコースの次の1つ（続きから／次のレッスン）。はじめての人には「このあと」の3つ。
 * その下に学び方を、することごとに分けて（docs/整理-2026-12-30.md）: 覚える（レッスン・骨学の学習・臓器の図）→ 確かめる（演習・骨学試験）→
 * 分かる（しくみを体験。遊ぶのタブと同じ一覧へ）は行で、ときどき使うほかの学び方（語源で単語・語根カード・なぞって描く・印刷する）は小さな札で。
 * 前は13行が同じ大きさで並び、どれを選べばよいか分からなかった。どれも隠さずに出す。
 * まだ使えないもの（何も学んでいないときの演習、はじめての解剖の骨学試験・語源で単語）は鍵を付け、どうすれば使えるかを書く。
 * 語根カードは、はじめての解剖でも使える（部品の意味が分かると、初めて見る英語名も読める）
 * （docs/普段使い.md「はじめての人への案内」）。全部で何語・何レッスンといった大きな数は出さない
 */
export async function studyHub(ctx: AppContext): Promise<void> {
  ctx.hint("");
  const [learned, intro] = await Promise.all([db.learned.toArray(), tabIntro("study")]);
  const learnedIds = new Set(learned.map((item) => item.termId));
  const next = nextLesson(learned);
  const course = courseOf();
  const fresh = !learned.length;
  const beginner = isBeginner();

  // 3Dには次のレッスンの語を光らせて見せる（スマホは3Dをたたみ、何が見えるかの帯だけを残す）。
  // 図のレッスン（初心者コースで道すじにある）は語が平面図にあり、3Dに光らせる形が無いので見せない
  const on3d = !!next && !isPlateUnit(next);
  ctx.fold(on3d ? "3Dで見る：次のレッスンの語" : true);
  if (next && on3d) {
    void ctx.viewer.show(sceneFor(next.system, next.id)).then(() => {
      if (ctx.signal.aborted) return;
      ctx.viewer.highlight(next.terms.map((term) => term.id), { isolate: !next.terms.some((term) => term.figure) });
      ctx.viewer.overview();
    });
    ctx.hint(next.title);
  }

  const units = pathUnits();
  const where = (unit: Unit) => {
    const inGroup = units.filter((item) => item.system === unit.system && item.group === unit.group);
    const done = inGroup.filter((item) => item.terms.every((term) => learnedIds.has(term.id))).length;
    const name = systemById.get(unit.system)?.ja ?? "";
    return unit.group ? `${name} › ${unit.group}（${done} / ${inGroup.length}）` : name;
  };
  const nextCard = next ? (() => {
    const done = next.terms.filter((term) => learnedIds.has(term.id)).length;
    const rest = next.terms.length - done;
    return h("section", { class: "home-card study-next" },
      h("p", { class: "home-kicker" }, h("span", {}, fresh ? `最初のレッスン・${systemById.get(next.system)?.ja ?? ""}` : `${done ? "続きから" : "次に学ぶ"}・${where(next)}`)),
      h("div", { class: "study-next-title" }, h("b", {}, next.title), h("span", {}, done ? `${done} / ${next.terms.length}語` : `約${lessonMinutes(next.terms.length)}分`)),
      h("div", { class: "home-meter", "aria-hidden": "true" }, h("span", { style: `width:${(done / next.terms.length) * 100}%;background:var(--accent)` })),
      h("a", { class: "home-primary", href: `#/learn/${next.id}` },
        h("span", { class: "home-primary-text" }, h("span", { class: "home-primary-title" }, done ? `続ける（残り ${rest}語・約${lessonMinutes(rest)}分）` : "始める"))),
    );
  })() : h("section", { class: "home-card" }, h("p", { class: "home-note" }, "このコースのレッスンはすべて終えました。復習と演習で仕上げましょう。"));

  // はじめての人には、このあとのレッスンを3つ（何を学ぶかの見通し。全部の一覧は「すべてのレッスン」）
  const ahead = fresh && next ? units.slice(units.indexOf(next) + 1, units.indexOf(next) + 4) : [];
  const plates = organs.reduce((sum, organ) => sum + organ.plates.length, 0);
  const learn = [
    itemRow("#/lessons", "lessons", "#a8572f", fresh ? "すべてのレッスン" : "レッスン", "新しい語を3Dで1語ずつ。系統から選ぶ"),
    // 骨学の学習（docs/骨学の学習.md）: どのコースでも出す。骨学試験（名前で使える人を絞る）とは別
    itemRow("#/osteology", "bone", "#8a6d3b", "骨学の学習", "骨だけをゼロから。骨を覚えるならここから"),
    itemRow("#/organs", "organ", "#c2493a", "臓器の図", `心臓・肺・脳など。立体と平面図 ${plates}枚`),
  ];
  const check = [
    fresh
      ? lockedRow("drill", "#6b5fb5", "演習", "レッスンを1つ学ぶと使えます")
      : itemRow("#/drill", "drill", "#6b5fb5", "演習", "学んだ範囲を選んで、試験の前に解き直す"),
    // 骨学試験は一旦、名前に「シマエナガ」を含む人だけ（src/profile.ts）
    !canUseExam() ? null : beginner
      ? lockedRow("exam", "#b07d10", "骨学試験", "コースを「標準」にすると使えます", COURSE_SETTING)
      : itemRow("#/exam", "exam", "#b07d10", "骨学試験", "骨学実習の試験の前に。A〜D の形式で"),
  ];
  const others = [
    // 語源で単語は名前ごと（胸鎖乳突筋＝sterno＋cleido＋mastoid）、語根カードは部品ごと（brachi-＝腕）に覚える
    beginner
      ? wayTile(COURSE_SETTING[0], "etym", "#3a6ea5", "語源で単語", "コースを「標準」にすると使えます", true)
      : wayTile("#/etym", "etym", "#3a6ea5", "語源で単語", "英語名を部品に分けて読む"),
    wayTile("#/roots", "roots", "#2f8f55", "語根カード", "部品の意味。brachi-＝腕"),
    wayTile("#/trace", "trace", "#b0567a", "なぞって描く", "図を手で描いて覚える"),
    wayTile("#/print", "print", "#4f6d8f", "印刷する", "書き込みプリントとテスト"),
  ];
  const section = (title: string, rows: (HTMLElement | null)[]) => [h("h3", { class: "list-title" }, title), h("ul", { class: "home-card home-list ways" }, ...rows)];

  ctx.panel.replaceChildren(h("div", { class: "home" },
    h("div", { class: "tab-head" },
      h("h2", {}, "学ぶ"),
      h("a", { class: "course-chip", href: "#/settings", title: "コースを変える（設定）" }, `コース：${COURSES.find((item) => item.id === course)?.short ?? ""} ›`)),
    intro,
    nextCard,
    ahead.length ? h("h3", { class: "list-title" }, "このあと") : "",
    ahead.length ? h("ol", { class: "home-card home-list ahead-list" }, ...ahead.map((unit, i) => h("li", {},
      h("span", { class: "ahead-mark", "aria-hidden": "true" }, String(i + 2)), h("span", {}, unit.title)))) : "",
    ...section("覚える", learn),
    ...section("確かめる", check),
    // 遊ぶのタブ（src/ui/play.ts）と同じ一覧へ
    ...section("分かる", [itemRow("#/play", "play", "#7a4fb5", "しくみを体験", "からだの旅・神経を切る・動き・心電図など6つ")]),
    h("h3", { class: "list-title" }, "ほかの学び方"),
    h("ul", { class: "way-tiles" }, ...others),
  ));
}
