import { termById } from "../content";
import { h } from "../dom";
import { FACE_EXAMS, FACE_FINDINGS, FACE_ORDER, faceExam, isFaceNerve, lesionFace, normalFace, type FaceExamId, type FaceNerve, type LesionOptions } from "../nerve/face-exam";
import { examsFor, gaitFor, limbOf, type ExamResult, type GaitChange } from "../nerve/exams";
import { LOST, playExam, playGait, WEAK, type GaitPlaying, type Playing } from "../nerve/compare";
import { recoveryRows, spell, GROWTH_MM_PER_DAY, LATE_DAYS } from "../nerve/recovery";
import { CUT, cleanup, cutScene, ja, NERVE, overviewStage, type CutScene } from "../nerve/scene";
import { SKIN_JA } from "../nerve/skin";
import { CUT_REGIONS, cutById, NERVE_CUTS, type CutRegion, type CutSite, type NerveCut } from "../nerve-cut";
import { moveJa, nerveModel, siteModel, type SiteModel } from "../nerve-model";
import type { AppContext } from "./context";
import { patientScreen, type PatientKept } from "./nerve-patient";
import { quiz, QUIZ_COUNT, type QuizKept } from "./nerve-quiz";
import { card, group } from "./settings-kit";

/**
 * 神経を切ると何が起こる？（#/cut。学ぶ・調べるの一覧から。内容は src/nerve-cut.ts、作りは docs/神経を切る.md）
 * "#/cut" は神経の一覧、"#/cut/<神経ID>[/<切る所>]" は神経を切る画面、"#/cut/patient[/<体の部分>]" は患者を診る、"#/cut/quiz[/<体の部分>]" は4択。
 *
 * 神経を切る画面: 3Dの神経を信号の光が流れ、切ると切り口で止まり、先と筋が灰色になる。そのあと欄のタブで1つずつ見る。
 *   止まる筋 … 枝の地図（根元から枝の出る順。切り口より先が灰色）と、筋骨格モデルの残る力
 *   動かす … 声かけに左（ふつう）と右（切った側）が一緒に応じる（src/nerve/compare.ts）。下垂足などは歩き方も
 *   顔を診る … 頭の神経は、顔の3Dで表情・眼の動き・瞳孔・舌を見る（src/nerve/face.ts）
 *   しびれ … 皮膚の受け持ち（src/nerve/skin.ts）
 *   治るまで … 神経が1日約1 mm 伸びたときの、筋に信号が戻る順
 */
const REGION_JA = Object.fromEntries(CUT_REGIONS.map((region) => [region.id, region.ja])) as Record<CutRegion, string>;
type TabId = "muscles" | "move" | "face" | "voice" | "skin" | "heal";
const TAB_JA: Record<TabId, string> = { muscles: "止まる筋", move: "動かす", face: "顔を診る", voice: "声帯を見る", skin: "しびれ", heal: "治るまで" };
/** はじめの札 → 次に見るものの言葉 */
const TAB_NEXT: Record<TabId, string> = { muscles: "", move: "左右を比べて動かす", face: "顔を診る", voice: "声帯の動きを見る", skin: "しびれる所を見る", heal: "治るまでを見る" };

export async function nerveCutScreen(ctx: AppContext, arg: string): Promise<void> {
  const [first = "", second = ""] = arg.split("/");
  const region = CUT_REGIONS.some((item) => item.id === second) ? (second as CutRegion) : undefined;
  if (first === "quiz") return quiz(ctx, region, ctx.kept as QuizKept | undefined);
  if (first === "patient") return patientScreen(ctx, region, ctx.kept as PatientKept | undefined);
  const cut = cutById.get(first);
  if (!cut) return list(ctx);
  return nerveScreen(ctx, cut, cut.sites.find((site) => site.id === second) ?? cut.sites[0]);
}

// ---------------------------------------------------------------- 一覧

async function list(ctx: AppContext): Promise<void> {
  const { viewer } = ctx;
  ctx.hint("光っている神経を押すと、その神経へ");
  cleanup(ctx);
  ctx.panel.replaceChildren(h("div", { class: "home cut" },
    h("div", { class: "tab-head" }, h("h2", {}, "神経を切る")),
    h("section", { class: "home-card" },
      h("p", { class: "cut-lead" }, "神経を1本選んで「切る」と、流れていた信号が切り口で止まります。どの筋が止まるか、手足や顔がどう動かなくなるか、どこがしびれるかを3Dで確かめましょう。"),
      h("a", { class: "home-primary cut-quiz-go", href: "#/cut/patient" },
        h("span", { class: "home-primary-text" },
          h("span", { class: "home-primary-title" }, "患者を診る"),
          h("span", { class: "home-primary-sub" }, "声をかけて動かし、皮膚に触れて、傷ついた神経と場所を突き止める"))),
      h("p", { class: "home-note" }, h("a", { href: "#/cut/quiz" }, `文章の問いだけで当てる（${QUIZ_COUNT}問・4択）›`)),
    ),
    ...CUT_REGIONS.map((region) => group(`${region.ja}の神経`, {},
      card(...NERVE_CUTS.filter((cut) => cut.region === region.id).map((cut) => h("a", { class: "set-row cut-row", href: `#/cut/${cut.id}` },
        h("span", { class: "set-text" }, h("span", { class: "set-label" }, ja(cut.id)), h("span", { class: "set-sub" }, cut.sign)),
        h("span", { class: "set-value" }, cut.sites.length > 1 ? `切る所 ${cut.sites.length}` : "", " ›")))),
      h("p", { class: "set-foot" }, h("a", { href: `#/cut/patient/${region.id}` }, `${region.ja}の患者を診る ›`)))),
  ));
  const nerveOf = await overviewStage(ctx);
  if (!nerveOf) return;
  viewer.onHover = (element) => {
    const cut = nerveOf.get(element);
    return cut ? `${ja(cut.id)}（${cut.sign}）` : null;
  };
  viewer.onPick = (element) => {
    const cut = element ? nerveOf.get(element) : undefined;
    if (cut) location.hash = `#/cut/${cut.id}`;
  };
}

// ---------------------------------------------------------------- 残る力

/** 残る力が 90% より少ない運動を、少ない順に棒で。変わらない運動はたたむ。モデルに無い筋は書き添える */
function strengthCard(model: SiteModel): HTMLElement {
  const weak = model.strength.filter((row) => row.left < 0.9).sort((a, b) => a.left - b.left);
  const same = model.strength.filter((row) => row.left >= 0.9);
  const missing = model.missing.map(ja);
  if (!weak.length) {
    return h("details", { class: "home-card cut-more" }, h("summary", {}, "残る力（筋骨格モデル）"),
      h("p", { class: "home-note" }, missing.length
        ? `ここで止まる筋（${missing.join("・")}）は筋骨格モデルに無いので、力は計算していません。`
        : "筋骨格モデルの筋では、力の変わる動きはありません。"));
  }
  const level = (left: number) => (left < 0.3 ? "is-low" : left < 0.7 ? "is-mid" : "is-high");
  const source = nerveModel.source[nerveModel.moves[weak[0].move]?.limb ?? "upper"];
  return h("details", { class: "home-card cut-more" },
    h("summary", {}, "残る力（筋骨格モデル）", h("small", {}, `いちばん落ちるのは「${moveJa(weak[0].move).replace(/（.*）$/, "")}」${Math.round(weak[0].left * 100)}%`)),
    h("p", { class: "home-note" }, "切る前を 100% として、その動きに働く筋が全力で出せる力（トルク）がどれだけ残るか。"),
    h("ul", { class: "cut-forces" }, ...weak.map((row) => {
      const percent = Math.round(row.left * 100);
      return h("li", { class: `cut-force ${level(row.left)}` },
        h("span", { class: "cut-force-name" }, moveJa(row.move)),
        h("span", { class: "cut-force-bar", role: "img", "aria-label": `残る力 ${percent}%` }, h("span", { class: "cut-force-fill", style: `width:${Math.max(percent, 1)}%` })),
        h("b", { class: "cut-force-pct" }, `${percent}%`),
        row.lost.length ? h("small", { class: "cut-force-lost" }, `力を失った筋：${row.lost.map(ja).join("・")}`) : "");
    })),
    same.length ? h("details", { class: "cut-force-same" },
      h("summary", {}, `90% 以上残る動き ${same.length}`),
      h("p", {}, same.map((row) => moveJa(row.move).replace(/（.*）$/, "")).join("・"))) : "",
    h("p", { class: "cut-force-foot" },
      `${source.name}（${source.license}）の筋の力・長さ・モーメントアームから、3つの姿勢で平均した見積もり。`,
      missing.length ? `モデルに無い筋（${missing.join("・")}）の力は入っていません。` : ""));
}

/** 声かけと徴候の結びつき（徴候の名前の一部） */
const EXAM_SIGNS: Record<string, RegExp> = {
  "wrist-ext": /下垂手|下垂指/, fist: /祝福の手/, ok: /OKサイン/, oppose: /猿手/, pinch: /フロマン/, "straight-fingers": /鷲手/, wall: /翼状肩甲/, shrug: /肩が下がる/,
  "toes-up": /下垂足/, "toes-down": /踵足/, "sole-out": /内へ返り/, hang: /ウェイター/, "knee-ext": /膝くずれ/,
};
export const signOf = (examId: string, site: CutSite) => site.signs.find((sign) => EXAM_SIGNS[examId]?.test(sign.ja));

// ---------------------------------------------------------------- 神経を切る

async function nerveScreen(ctx: AppContext, cut: NerveCut, first: CutSite): Promise<void> {
  const { viewer, signal } = ctx;
  cleanup(ctx);
  const nerve = termById.get(cut.id)!;
  const faceNerve: FaceNerve | null = isFaceNerve(cut.id) ? cut.id : null;
  let site = first;
  let done = false;
  let tab: TabId = "muscles";
  let showAround = true;
  let scene: CutScene | null = null;
  let playing: Playing | null = null;
  /** 3Dを頼んだ順（あとから頼んだ場面だけを置く） */
  let turn = 0;
  let timer = 0;
  signal.addEventListener("abort", () => clearInterval(timer), { once: true });
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;

  const body = h("div", { class: "cut-body" });
  const picked = h("div", { class: "cut-picked", "aria-live": "polite" });
  const head = h("section", { class: "home-card cut-head" });
  const tabBar = h("div", { class: "cut-tabs", role: "tablist", "aria-label": "見るもの" });
  const aroundChip = h("button", { class: "chip on", type: "button", "aria-pressed": "true", onClick: () => {
    showAround = !showAround;
    aroundChip.className = showAround ? "chip on" : "chip";
    aroundChip.setAttribute("aria-pressed", String(showAround));
    if (tab === "muscles") scene?.apply(done ? 1 : 0, showAround);
  } }, "まわりの筋");

  ctx.panel.replaceChildren(h("div", { class: "home cut" },
    h("div", { class: "tab-head" }, h("h2", {}, "神経を切る")),
    head, tabBar, picked, body,
    h("p", { class: "footer-link" },
      h("a", { href: `#/explore/${cut.id}` }, `${nerve.ja}を図鑑で見る`), "・",
      h("a", { href: `#/cut/patient/${cut.region}` }, "患者を診る"), "・",
      h("a", { href: "#/cut" }, "ほかの神経")),
  ));

  const tabs = (): TabId[] => {
    const out: TabId[] = ["muscles"];
    if (faceNerve) out.push("face");
    if (cut.id === "recurrent-laryngeal-nerve") out.push("voice");
    if (examsFor(cut, site).length || gaitFor(cut, site)) out.push("move");
    if (cut.region !== "head") out.push("skin");
    if (site.lost.length && !["oculomotor-nerve", "trochlear-nerve", "abducens-nerve"].includes(cut.id)) out.push("heal");
    return out;
  };

  const renderHead = () => {
    const sites = cut.sites.length > 1 ? h("div", { class: "cut-sites", role: "radiogroup", "aria-label": "切る所" }, ...cut.sites.map((item) => h("button", {
      class: item === site ? "chip on" : "chip", type: "button", role: "radio", "aria-checked": String(item === site),
      onClick: () => void chooseSite(item),
    }, item.ja))) : "";
    const button = h("button", { class: done ? "cut-button is-done" : "cut-button", type: "button", onClick: () => void setDone(!done) },
      h("span", { class: "cut-button-mark", "aria-hidden": "true" }, done ? "↺" : "✂"),
      h("span", { class: "cut-button-text" },
        h("b", {}, done ? "つなぎ直す" : `${site.ja.replace(/（.*）$/, "")}で切る`),
        done ? "" : h("small", {}, "信号が切り口で止まり、その先の筋が灰色になります")));
    head.className = done ? "home-card cut-head is-done" : "home-card cut-head";
    head.replaceChildren(
      h("p", { class: "home-kicker" }, `${REGION_JA[cut.region]}の神経・${cut.roots}`),
      h("p", { class: "cut-name" }, h("b", {}, nerve.ja), h("span", { lang: "en" }, nerve.en)),
      sites ? h("p", { class: "cut-label" }, "どこで切る？") : "", sites,
      done ? "" : h("p", { class: "cut-cause" }, h("span", { class: "cut-cause-label" }, "よくある原因"), site.cause),
      button);
    tabBar.hidden = !done;
    tabBar.replaceChildren(...tabs().map((id) => h("button", { class: id === tab ? "cut-tab on" : "cut-tab", type: "button", role: "tab", "aria-selected": String(id === tab), onClick: () => void openTab(id) }, TAB_JA[id])));
  };

  // ---------------------------------------------------------------- 止まる筋（枝の地図）

  /** 押した筋の名前（3Dで寄って札を出す） */
  const showTerm = (id: string, role: "lost" | "weak" | "nerve" | "other", move = true) => {
    const term = termById.get(id);
    if (!term || !scene) return;
    const elements = scene.rightOf(id);
    if (move && elements.length) viewer.frameStage(site.from, elements, 0.55);
    viewer.setPartLabel(elements.length ? elements : null, term.ja);
    const state = role === "lost" ? (done ? "止まった筋" : "切ると止まる筋") : role === "weak" ? (done ? "弱まった筋（ほかの神経も来る）" : "ほかの神経と一緒に動かす筋")
      : role === "nerve" ? "切る神経" : "動く";
    picked.replaceChildren(h("section", { class: "home-card cut-pick" },
      h("p", { class: "home-kicker" }, "選んだ所"),
      h("b", { class: "cut-pick-name" }, term.ja, h("small", { lang: "en" }, ` ${term.en}`)),
      h("span", { class: "cut-pick-state" }, state, term.nerve ? `・神経：${term.nerve}` : ""),
      term.action ? h("span", { class: "muted" }, `作用：${term.action}`) : "",
      h("a", { href: `#/explore/${term.id}` }, "図鑑で見る ›")));
  };

  /** 枝の地図: この神経の枝を、切り口より上（残る）と先（止まる）に分け、3Dの神経の道のりの順に並べる */
  const branchMap = () => {
    const all = cut.sites[0];
    const affected = new Set([...site.lost, ...(site.weak ?? [])]);
    const byReach = (ids: string[]) => ids.map((id) => ({ id, d: scene?.reach(id) ?? null })).sort((a, b) => (a.d ?? 9) - (b.d ?? 9)).map(({ id }) => id);
    const kept = [...all.lost, ...(all.weak ?? [])].filter((id) => !affected.has(id));
    const gone = byReach([...site.lost, ...(site.weak ?? [])]);
    const keptSkin = (all.skin ?? []).filter((id) => !(site.skin ?? []).includes(id));
    const row = (id: string, state: "live" | "lost" | "weak") => h("li", { class: `cut-branch is-${done || state === "live" ? state : "next"}` },
      h("button", { type: "button", onClick: () => showTerm(id, state === "live" ? "other" : state) }, h("i", { "aria-hidden": "true" }), ja(id), state === "weak" ? h("small", {}, "（弱まる）") : ""));
    const skin = (id: string, off: boolean) => h("li", { class: `cut-branch is-skin ${off && done ? "is-numb" : ""}` }, h("span", {}, h("i", { "aria-hidden": "true" }), `皮膚：${SKIN_JA[id]?.replace(/^.*（(.*)）$/, "$1") ?? id}`));
    return h("ol", { class: "cut-map" },
      kept.length || keptSkin.length ? h("li", { class: "cut-map-head" }, "切り口より上で出る枝・別の枝（残る）") : "",
      ...kept.map((id) => row(id, "live")), ...keptSkin.map((id) => skin(id, false)),
      h("li", { class: done ? "cut-map-cut is-done" : "cut-map-cut" }, h("span", {}, `✂ ${site.ja}`)),
      ...gone.map((id) => row(id, site.lost.includes(id) ? "lost" : "weak")), ...(site.skin ?? []).map((id) => skin(id, true)));
  };
  const nextTab = (from: TabId) => {
    const order = tabs();
    const next = order[order.indexOf(from) + 1];
    return next ? h("button", { class: "primary cut-next", type: "button", onClick: () => void openTab(next) }, `次へ：${TAB_NEXT[next]} ›`)
      : h("a", { class: "primary cut-next", href: `#/cut/patient/${cut.region}` }, "覚えたか試す：患者を診る ›");
  };
  const renderMuscles = () => {
    const model = siteModel(cut.id, site.id);
    if (!done) {
      body.replaceChildren(h("section", { class: "home-card" },
        h("p", { class: "home-kicker" }, "この神経の枝"),
        h("p", { class: "home-note cut-guess" }, "✂より先の筋が止まります。押す前に、どの動きができなくなるか考えてみましょう。名前を押すと3Dでその筋に寄ります。"),
        branchMap()));
      return;
    }
    body.replaceChildren(
      h("section", { class: "home-card" },
        h("p", { class: "home-kicker" }, `止まった筋 ${site.lost.length}${site.weak?.length ? `・弱まった筋 ${site.weak.length}` : ""}`),
        branchMap(),
        h("ul", { class: "legend cut-legend" }, ...([[NERVE, "信号が流れる神経"], [LOST, "止まった神経と筋"], ...(site.weak?.length ? [[WEAK, "弱まった筋"]] : []), [CUT, "切った所"]] as [string, string][])
          .map(([color, text]) => h("li", {}, h("span", { class: "swatch", style: `background:${color}` }), text)))),
      h("section", { class: "home-card" },
        h("p", { class: "home-kicker" }, "できなくなること"),
        h("ul", { class: "cut-cannot" }, ...site.cannot.map((move) => h("li", {}, move.text))),
        site.spared ? h("p", { class: "cut-spared" }, h("b", {}, "残ること "), site.spared) : ""),
      nextTab("muscles"),
      model ? strengthCard(model) : "");
  };

  // ---------------------------------------------------------------- 動かす

  const soundness = (result: ExamResult) => (result.how === "model"
    ? result.exam.id === "spread" ? "筋骨格モデルの計算で残った力の割合に合わせて、指の広がりを小さくした形です。" : result.angle ? "筋骨格モデルの計算。左でふだん出す力と同じ力の入れ方をしたとき、残った筋でどこまで動くか。強く力を入れれば、もっと動くこともあります。"
      : "筋骨格モデルの計算。同じように動かそうとしたとき、残った筋と重力でどこに落ち着くか。"
    : "筋骨格モデルに無い動きなので、教科書の徴候に合わせて手で作った模式の形です。");
  const renderMove = (choice: string | null = null) => {
    const results = examsFor(cut, site);
    const gait = gaitFor(cut, site);
    const items = [...results.map((result) => ({ id: result.exam.id, label: signOf(result.exam.id, site)?.ja ?? result.exam.ja })), ...(gait ? [{ id: "gait", label: "歩く" }] : [])];
    const active = choice ?? items[0]?.id;
    const detail = h("section", { class: "home-card cut-exam", "aria-live": "polite" });
    const chips = h("div", { class: "chip-list cut-exam-list" }, ...items.map((item) => h("button", {
      class: item.id === active ? "chip on" : "chip", type: "button", "aria-pressed": String(item.id === active), onClick: () => renderMove(item.id),
    }, item.label)));
    body.replaceChildren(h("section", { class: "home-card" }, h("p", { class: "home-kicker" }, "同じ声かけに、左（ふつう）と右（切った側）が応じます"), chips), detail, nextTab("move"));
    const mine = ++turn;
    const alive = () => mine === turn && tab === "move";
    playing?.stop();
    if (active === "gait" && gait) {
      ctx.hint("右の神経を切った人の歩き方");
      const buttons = (["切ったあと", "ふつうの歩き方"] as const).map((label, i) => h("button", { class: i ? "chip" : "chip on", type: "button", onClick: () => {
        (playing as GaitPlaying | null)?.affected(!i);
        buttons.forEach((button, k) => { button.className = k === i ? "chip on" : "chip"; });
        ctx.hint(i ? "ふつうの歩き方" : "右の神経を切った人の歩き方");
      } }, label));
      detail.replaceChildren(h("p", { class: "cut-call" }, "「いつものように歩いてください」"), h("b", { class: "cut-sign-name" }, gait.ja), h("p", {}, gait.text),
        h("div", { class: "chip-list" }, ...buttons), h("p", { class: "cut-pose-note" }, gait.how));
      void playGait(ctx, gait as GaitChange, site, alive).then((made) => { if (alive()) playing = made; });
      return;
    }
    const result = results.find((item) => item.exam.id === active);
    if (!result) return;
    const sign = signOf(result.exam.id, site);
    ctx.hint(`「${result.exam.call}」`);
    detail.replaceChildren(
      h("p", { class: "cut-call" }, `「${result.exam.call}」`),
      sign ? h("b", { class: "cut-sign-name" }, sign.ja) : "",
      result.angle ? angleBars(result) : "",
      h("p", {}, sign?.text ?? cannotText(site, result)),
      h("p", { class: "cut-pose-note" }, soundness(result)));
    void playExam(ctx, result, site, alive).then((made) => { if (alive()) playing = made; });
  };

  // ---------------------------------------------------------------- 顔・声帯

  const renderFace = async (choice?: FaceExamId, options: LesionOptions = {}) => {
    if (!faceNerve) return;
    const order = FACE_ORDER[faceNerve];
    const active = choice ?? order[0];
    const others = FACE_EXAMS.filter((exam) => !order.includes(exam.id));
    const chip = (id: FaceExamId) => h("button", { class: id === active ? "chip on" : "chip", type: "button", "aria-pressed": String(id === active), onClick: () => void renderFace(id, options) }, faceExam(id)!.ja);
    const exam = faceExam(active)!;
    const finding = FACE_FINDINGS[faceNerve][active];
    const option = (on: boolean, label: string, next: LesionOptions) => h("button", { class: on ? "chip on" : "chip", type: "button", "aria-pressed": String(on), onClick: () => void renderFace(active, next) }, label);
    body.replaceChildren(
      h("section", { class: "home-card" }, h("p", { class: "home-kicker" }, "声をかけて、左右を比べます（画面の左が本人の右）"),
        h("div", { class: "chip-list cut-exam-list" }, ...order.map(chip)),
        others.length ? h("details", { class: "cut-other" }, h("summary", {}, "ほかの声かけ"), h("div", { class: "chip-list" }, ...others.map(({ id }) => chip(id)))) : ""),
      h("section", { class: "home-card cut-exam", "aria-live": "polite" },
        h("p", { class: "cut-call" }, `「${exam.call}」`),
        h("p", {}, options.central && faceNerve === "facial-nerve" ? centralText(active) : finding ?? "左右とも同じように動く（この神経の仕事ではない）。"),
        faceNerve === "facial-nerve" ? h("div", { class: "chip-list" }, option(!options.central, "神経が切れたとき（末梢性）", {}), option(!!options.central, "脳の障害のとき（中枢性）", { central: true })) : "",
        faceNerve === "oculomotor-nerve" ? h("div", { class: "chip-list" }, option(!!options.lifted, "垂れたまぶたを指で持ち上げる", { lifted: !options.lifted })) : "",
        faceNerve === "trochlear-nerve" ? h("div", { class: "chip-list" }, option(!!options.tilted, "首を左へ傾けてもらう", { tilted: !options.tilted })) : "",
        faceNerve === "mandibular-nerve" ? h("p", { class: "cut-numb-key" }, h("span", { class: "swatch", style: "background:#4f86d9" }), site.numb) : "",
        h("p", { class: "cut-pose-note" }, "多くの人の顔を平均した3Dの顔（ICT-FaceKit）に、止まる筋に合わせて手で付けた模式の動きです。特定の人の顔ではありません。")),
      h("section", { class: "home-card" }, h("p", { class: "home-kicker" }, "出てくる徴候"), h("ul", { class: "cut-signs" }, ...site.signs.map((sign) => h("li", {}, h("b", {}, sign.ja), sign.text)))),
      nextTab("face"));
    ctx.hint(`「${exam.call}」`);
    const mine = ++turn;
    const alive = () => mine === turn && tab === "face";
    const { faceStage } = await import("../nerve/face-stage");
    if (!alive()) return;
    await faceStage(ctx, {
      seconds: exam.seconds, alive, numb: faceNerve === "mandibular-nerve", close: ["side", "updown", "light"].includes(active) || (["oculomotor-nerve", "abducens-nerve", "trochlear-nerve"].includes(faceNerve) && active === "rest") ? "eyes" : "face",
      state: (u) => lesionFace(active, u, faceNerve, options), normal: (u) => normalFace(active, u),
    });
  };

  const renderVoice = async () => {
    const { glottis } = await import("../nerve/glottis");
    const mine = ++turn;
    if (tab !== "voice") return;
    const view = glottis(signal);
    body.replaceChildren(
      h("section", { class: "home-card" }, h("p", { class: "home-kicker" }, "のどを上からのぞいた図（模式。上が前）"), view),
      h("section", { class: "home-card" }, h("ul", { class: "cut-signs" }, ...site.signs.map((sign) => h("li", {}, h("b", {}, sign.ja), sign.text)))),
      nextTab("voice"));
    void mine;
    scene?.place("切った所");
    scene?.apply(1, showAround);
  };

  // ---------------------------------------------------------------- しびれ

  const renderSkin = async () => {
    const skins = site.skin ?? [];
    const note = h("p", { class: "cut-touch", "aria-live": "polite" }, skins.length ? "3Dの皮膚を押すと、触れたときの感じ方が出ます。" : "この切り方では、皮膚のしびれは出ません。");
    body.replaceChildren(
      h("section", { class: "home-card" }, h("p", { class: "home-kicker" }, "しびれる所"), h("p", { class: "cut-numb-text" }, site.numb),
        skins.length ? h("ul", { class: "legend cut-legend" }, h("li", {}, h("span", { class: "swatch", style: "background:#6f97dc" }), "感覚が鈍い"), h("li", {}, h("span", { class: "swatch", style: "background:#1d4ca3" }), "とくに鈍い（この神経だけが受け持つ）")) : "",
        note,
        skins.length ? h("ul", { class: "cut-skins" }, ...skins.map((id) => h("li", {}, SKIN_JA[id] ?? id))) : "",
        site.note ? h("p", { class: "cut-spared" }, h("b", {}, "見分け方 "), site.note) : "",
        h("p", { class: "cut-pose-note" }, "受け持ちの境は、教科書の図に合わせた目安です。となりの神経と重なり、人によっても違います。")),
      nextTab("skin"));
    const mine = ++turn;
    const alive = () => mine === turn && tab === "skin";
    const limb = limbOf(cut);
    if (!limb) return;
    ctx.hint(skins.length ? "皮膚を押して、触れてみましょう" : "しびれる所はありません");
    const { skinStage } = await import("../nerve/skin-stage");
    if (!alive()) return;
    await skinStage(ctx, { limb, numb: skins, from: SKIN_VIEW[`${cut.id}/${site.id}`] ?? site.from, alive, touched: (text) => { note.textContent = text; } });
  };

  // ---------------------------------------------------------------- 治るまで

  const renderHeal = () => {
    const rows = recoveryRows(site.lost.flatMap((term) => { const meters = scene?.reach(term); return meters === null || meters === undefined ? [] : [{ term, meters }]; }));
    const last = Math.max(30, ...rows.map((row) => row.days));
    const now = h("b", { class: "cut-day" }, "切った日");
    const items = rows.map((row) => h("li", { class: "cut-heal-row" }, h("button", { type: "button", onClick: () => set(row.days) },
      h("i", { "aria-hidden": "true" }), h("span", {}, ja(row.term)), h("small", {}, `${row.mm} mm・${spell(row.days)}`))));
    const slider = h("input", { type: "range", min: "0", max: String(Math.ceil(last * 1.04)), value: "0", step: "1", class: "cut-slider", "aria-label": "縫い合わせてからの日数" }) as HTMLInputElement;
    const set = (days: number) => {
      slider.value = String(days);
      now.textContent = days < 1 ? "手術の日" : spell(days);
      slider.setAttribute("aria-valuetext", now.textContent);
      items.forEach((item, i) => item.classList.toggle("is-back", days >= rows[i].days));
      scene?.heal((days * GROWTH_MM_PER_DAY) / 1000, new Set(rows.filter((row) => days >= row.days).map((row) => row.term)));
    };
    slider.addEventListener("input", () => { clearInterval(timer); set(Number(slider.value)); });
    const play = h("button", { class: "ghost-button", type: "button", onClick: () => {
      clearInterval(timer);
      let day = Number(slider.value) >= last ? 0 : Number(slider.value);
      timer = window.setInterval(() => {
        day = Math.min(last * 1.03, day + last / 150);
        set(Math.round(day));
        if (day >= last * 1.03 || tab !== "heal") clearInterval(timer);
      }, 60);
    } }, "▶ 早送りで見る");
    const late = rows.filter((row) => row.days > LATE_DAYS);
    body.replaceChildren(
      h("section", { class: "home-card" },
        h("p", { class: "home-kicker" }, "神経を縫い合わせてから"),
        h("div", { class: "cut-day-row" }, now, play), slider,
        h("p", { class: "home-note" }, "切れた神経は、切り口から先へ1日に約 1 mm ずつ伸びます。だから切り口に近い筋から順に戻ります。"),
        h("ol", { class: "cut-heal" }, ...items)),
      h("section", { class: "home-card" },
        late.length ? h("p", {}, h("b", {}, "間に合わないことがある筋 "), `${late.map((row) => ja(row.term)).join("・")}。神経が来ないまま1年半ほどたつと、筋は線維や脂肪に置きかわって戻りにくくなります。`) : "",
        h("p", {}, "圧迫だけで神経がつながっているときは、数日から数か月で戻ることが多い。"),
        h("p", { class: "cut-pose-note" }, "日数は、3Dの神経の道のりを1日 1 mm で割った目安。年齢・傷の大きさ・手術までの時間で大きく変わり、もとどおりにならないこともあります。")),
      nextTab("heal"));
    ctx.hint("緑の先が、伸びていく神経の先");
    set(0);
  };

  // ---------------------------------------------------------------- 切り替え

  /** 欄をタブの所へ送る。スマホは欄が短いので、いつもタブを上端に（中身がすぐ見える） */
  const toTabs = () => {
    if (signal.aborted || !done) return;
    const at = tabBar.getBoundingClientRect().top - ctx.panel.getBoundingClientRect().top;
    if (at < 0 || matchMedia("(max-width: 760px)").matches) tabBar.scrollIntoView({ block: "start", behavior: "instant" });
  };
  const openTab = async (next: TabId) => {
    if (tab === next && next !== "muscles") return;
    leave();
    tab = next;
    renderHead();
    picked.replaceChildren();
    viewer.setPartLabel(null);
    ctx.tools.replaceChildren(...(tab === "muscles" ? [aroundChip] : []));
    ctx.hint("");
    if (tab === "move") renderMove();
    else if (tab === "face") await renderFace();
    else if (tab === "voice") renderVoice();
    else if (tab === "skin") await renderSkin();
    else {
      await still();
      if (tab === "heal") renderHeal();
      else renderMuscles();
      scene?.frame();
    }
    // 中身を入れてから送る（空のうちは欄が短くて送れない）
    if (tab === next) requestAnimationFrame(toTabs);
  };
  /** 今の見せ方を片づける */
  const leave = () => {
    turn++;
    clearInterval(timer);
    playing?.stop();
    playing = null;
    viewer.onTick = null;
    viewer.onSchematicPick = null;
    viewer.setKinetic(null);
    viewer.hideCompass(false);
  };
  /** 止まった場面（筋と神経）を置き直す */
  const still = async () => {
    const mine = ++turn;
    await viewer.show({ systems: ["skeletal", "muscular", "nervous"] });
    if (signal.aborted || mine !== turn) return;
    scene?.heal(null);
    scene?.place(done ? "切った所" : "ここで切る");
    scene?.apply(done ? 1 : 0, showAround);
  };

  /** 切る・つなぎ直す（信号を止めて、筋の色をなめらかに変える） */
  const setDone = async (next: boolean) => {
    const back = tab !== "muscles";
    leave();
    done = next;
    tab = "muscles";
    renderHead();
    renderMuscles();
    picked.replaceChildren();
    viewer.setPartLabel(null);
    ctx.hint("");
    requestAnimationFrame(toTabs);
    ctx.tools.replaceChildren(aroundChip);
    if (back) {
      await still();
      scene?.frame();
      return;
    }
    if (!scene) return;
    const from = done ? 0 : 1;
    scene.place(done ? "切った所" : "ここで切る");
    if (reduced) return scene.apply(1 - from, showAround);
    scene.apply(from, showAround);
    let step = 0;
    timer = window.setInterval(() => {
      step++;
      const t = Math.min(1, step / 12);
      scene?.apply(done ? t : 1 - t, showAround);
      if (t >= 1) clearInterval(timer);
    }, 70);
  };

  const chooseSite = async (next: CutSite) => {
    if (next === site && scene) return;
    leave();
    site = next;
    done = false;
    tab = "muscles";
    scene = null;
    const hash = `#/cut/${cut.id}${site === cut.sites[0] ? "" : `/${site.id}`}`;
    if (location.hash !== hash) history.replaceState(null, "", hash);
    renderHead();
    renderMuscles();
    picked.replaceChildren();
    viewer.setPartLabel(null);
    ctx.tools.replaceChildren(aroundChip);
    const mine = turn;
    const made = await cutScene(ctx, cut, site, () => mine === turn);
    if (!made || signal.aborted || mine !== turn) return;
    scene = made;
    scene.place("ここで切る");
    scene.apply(0, showAround);
    // 枝の順は3Dの道のりから決めるので、置いてから並べ直す
    renderMuscles();
    scene.frame();
  };

  viewer.onPick = (element) => {
    if (tab !== "muscles" || !element || !scene) return;
    const hit = scene.pick(element);
    if (hit) showTerm(hit.term, hit.role, false);
  };
  viewer.onHover = (element) => {
    if (tab !== "muscles" || !scene) return null;
    const hit = scene.pick(element);
    return hit ? ja(hit.term) : null;
  };
  // ブラウザの「戻る」「進む」で切る所だけが変わったときは、作り直さずに選び直す
  ctx.stay((arg) => {
    const [id, siteId = ""] = arg.split("/");
    if (id !== cut.id) return false;
    void chooseSite(cut.sites.find((item) => item.id === siteId) ?? cut.sites[0]);
    return true;
  });
  await chooseSite(first);
}

/** どこまで動いたか（左右の角度の棒） */
export function angleBars(result: ExamResult): HTMLElement {
  const { start, normal, cut } = result.angle!;
  const span = Math.abs(normal - start) || 1;
  const row = (side: string, value: number, tone: string) => {
    const part = Math.round((Math.abs(value - start) / span) * 100);
    return h("li", { class: tone }, h("span", {}, side), h("span", { class: "cut-angle-bar" }, h("i", { style: `width:${Math.max(part, 2)}%` })), h("b", {}, part < 4 ? "動かない" : `${Math.round(Math.abs(value - start))}°`));
  };
  return h("ul", { class: "cut-angles", "aria-label": "動いた角度" }, row("左", normal, "is-ok"), row("右", cut, result.differs ? "is-cut" : "is-ok"));
}
/** 徴候の無い声かけは、「できなくなること」の中から、主役の筋が同じものを */
function cannotText(site: CutSite, result: ExamResult): string {
  const terms = new Set(result.exam.muscles.map(([, term]) => term));
  const move = site.cannot.find((item) => item.by && terms.has(item.by));
  const lost = [...terms].filter((term) => site.lost.includes(term));
  return move ? `${move.text}${/。$/.test(move.text) ? "" : "ことができない・弱い。"}` : `${(lost.length ? lost : [...terms]).slice(0, 3).map(ja).join("・")}が${lost.length ? "働かない" : "弱い"}ので、右は左ほど動かない。`;
}
const centralText = (exam: FaceExamId): string => (exam === "brow" ? "右の額にもしわが寄る。額を動かす神経核には、左右両方の大脳から命令が来るため。"
  : exam === "close" ? "右の目も閉じられる。" : exam === "rest" ? "右の口角は下がるが、眉とまばたきは左右とも同じ。" : "口のまわりは右だけ動かない。額と目が残るかどうかで、神経の障害と見分ける。");
/** しびれを見る向き（切る所を見る向きと違うもの） */
const SKIN_VIEW: Record<string, [number, number, number]> = {
  "radial-nerve/axilla": [-0.75, 0.15, -0.9], "radial-nerve/groove": [-0.6, 0.2, -0.9], "radial-nerve/forearm": [-0.6, 0.2, -0.9], "axillary-nerve/neck": [-1, 0.15, 0.2],
  "median-nerve/elbow": [-0.15, 0.1, 1], "median-nerve/wrist": [-0.15, 0.1, 1], "median-nerve/forearm": [-0.15, 0.1, 1], "ulnar-nerve/elbow": [0.35, 0.1, 1], "ulnar-nerve/wrist": [0.35, 0.1, 1],
  "tibial-nerve/knee": [-0.3, -0.9, -0.5], "tibial-nerve/ankle": [-0.15, -1, 0.15], "sciatic-nerve/buttock": [-1, 0.1, 0.5], "common-fibular-nerve/neck": [-0.8, 0.45, 1], "common-fibular-nerve/deep": [-0.4, 0.8, 1], "common-fibular-nerve/superficial": [-0.8, 0.45, 1],
  "obturator-nerve/canal": [0.8, 0.1, 0.8], "femoral-nerve/pelvis": [0.15, 0.1, 1], "femoral-nerve/groin": [0.15, 0.1, 1],
};
