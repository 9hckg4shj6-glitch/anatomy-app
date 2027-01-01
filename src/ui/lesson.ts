import { autoSpeak } from "../audio";
import { isPlateUnit, organOfLesson, systemById, type Term, type Unit } from "../content";
import { courseLesson, isBeginner, organLessons, studyFacets } from "../course";
import { db, markLearned, type Facet } from "../db";
import { finishRow, todayCounts, todayPlan } from "./review";
import { h, onKeys, until } from "../dom";
import { preferences, setPreference } from "../settings";
import { askLabels, BASIC_FACETS, facetLabels, facetsFor, lessonFacet, shuffle, type QueueItem } from "../study";
import { motionPlayer, sceneFor, type AppContext } from "./context";
import { lessonMinutes } from "./home";
import { nextLesson } from "./lessons";
import { plateOverlay } from "./plate-view";
import { angleBar, clearAngles } from "./angle-bar";
import { ask, showPanel } from "./quiz";
import { termCard } from "./term-card";
import { noteText } from "../en-notes";

/**
 * レッスンの途中の様子。虫めがねで別の語を調べて「‹」で戻ったときに、同じ所から続ける（docs/元の項目へ戻る.md）。
 * 始めの画面（start）・1語ずつ見る（browse の i 語目）・確認テストと解き直し（test の asked の i 問目。i が asked の数なら終わりの画面）
 */
type LessonKept =
  | { unit: string; phase: "start" }
  | { unit: string; phase: "browse"; list: Term[]; i: number }
  | { unit: string; phase: "test"; list: Term[]; items: QueueItem[]; i: number; missed: QueueItem[]; round: number; asked: QueueItem[] };

/**
 * レッスン：①始めの画面で確認テストの問い方を選ぶ → ②3Dで1語ずつ見る → ③確認テスト（選んだ問い方を順に。初めはタップと名前当てを交互に） → ④復習に入る。
 * 確認テストで答えた語から1つずつ「学んだ」に入れるので、途中でやめても答えた語は復習に入り、次に開くと残りの語から続ける。
 */
export async function lesson(ctx: AppContext, arg: string): Promise<void> {
  const [unitId] = arg.split("/");
  const unit = courseLesson(unitId);
  if (!unit) {
    ctx.panel.replaceChildren(h("p", {}, "レッスンが見つかりません。"), h("a", { href: "#/lessons" }, "レッスンの一覧へ"));
    return;
  }
  const { viewer, signal } = ctx;
  await viewer.show(sceneFor(unit.system, unit.id));

  // 始めの画面: レッスンの初めの説明（基本の用語の「解剖学的正位」など）、確認テストの問い方、
  // 途中まで学んだレッスン（並べ直しで語が加わったレッスンも）なら残りの語から続けるか
  const learnedIds = new Set((await db.learned.bulkGet(unit.terms.map((term) => term.id))).flatMap((item) => (item ? [item.termId] : [])));
  const rest = unit.terms.filter((term) => !learnedIds.has(term.id));
  const partial = rest.length > 0 && rest.length < unit.terms.length;
  viewer.highlight((partial ? rest : unit.terms).map((term) => term.id), { isolate: !unit.terms.some((term) => term.figure) });
  viewer.overview();
  // 平面図の語（皮膚の層など）と、3Dでは点にしか見えない小さい語は、3Dの上に図を重ねて示す
  const plates = plateOverlay(ctx);
  const firstOnPlate = unit.terms.find((term) => term.plate || term.seePlate);
  // 図には、このレッスンの語の番号だけを出す
  const own = new Set(unit.terms.map((term) => term.id));
  if (firstOnPlate) void plates.show(firstOnPlate, { names: true, mark: false, only: own });
  // 平面図には図の題が同じ所に出るので、レッスンの題は重ねない（題は欄にもある）
  ctx.hint(firstOnPlate ? "" : unit.title);
  let now: LessonKept = { unit: unit.id, phase: "start" };
  ctx.keep(() => now);
  const kept = ctx.kept as LessonKept | undefined;
  const resume = kept?.unit === unit.id && kept.phase !== "start" ? kept : null;
  const { list, browse } = resume ? { list: resume.list, browse: resume.phase === "browse" } : await startScreen(ctx, unit, partial ? rest : null);

  for (let i = resume?.phase === "browse" ? resume.i : 0; browse && i < list.length; ) {
    now = { unit: unit.id, phase: "browse", list, i };
    const term = list[i];
    // 学ぶ語を強調し、まわりは半透明にする（基本の用語の図は骨格を手がかりに見るので、まわりも見せる）
    viewer.highlight([term.id], { isolate: !term.figure });
    viewer.setLabel(term.id, term.ja);
    // 前 → 横 → 見やすい向きの順に見せる（3Dに触れるか、向きのボタンを押すと止まる。src/ui/angle-bar.ts）
    if (!angleBar(ctx, term, { tour: true })) viewer.focus(term.id, 3.2);
    if (term.plate || term.seePlate) void plates.show(term, { names: true, mark: true, only: own });
    else plates.hide();
    ctx.hint("");
    autoSpeak(term);
    const back = h("button", { class: "ghost-button", type: "button", disabled: i === 0 }, "前へ");
    const next = h("button", { class: "primary", type: "button" }, i === list.length - 1 ? "確認テストへ" : "次へ");
    // 知っている語ばかりなら、残りをめくらずに確認テストへ。下の「次へ」の帯に隠れないよう、見出しの行に置く
    const skip = i < list.length - 1
      ? h("button", { class: "head-skip", type: "button", title: "残りの語を飛ばして確認テストへ" }, "確認テストへ ›")
      : null;
    showPanel(ctx,
      h("div", { class: "quiz-head" }, h("span", { class: "facet" }, unit.title), h("span", { class: "count" }, skip ?? "", `${i + 1} / ${list.length}`)),
      termCard(term, { motion: motionPlayer(ctx, term) }),
      h("div", { class: "nav-row" }, back, next),
    );
    next.focus({ preventScroll: true });
    const step = await turnPage(signal, back, next, skip);
    clearAngles();
    if (step === 0) break;
    i += step;
  }

  viewer.setLabel(null);
  // 確認テストは、選んだ問い方を語ごとに順に回す（初めは位置→名前と名前→位置を交互に）
  const chosen = testFacets();
  const back = resume?.phase === "test" ? resume : null;
  const items: QueueItem[] = back?.items ?? shuffle(list).map((term, i) => ({ termId: term.id, facet: lessonFacet(facetsFor(term, false, studyFacets()), chosen, i), isNew: true }));
  let missed: QueueItem[] = back ? [...back.missed] : [];
  /** 0 は確認テスト、1 からはまちがえた問題の解き直し */
  let round = back?.round ?? 0;
  let asked = back?.asked ?? items;
  let i = back?.i ?? 0;
  const mark = () => (now = { unit: unit.id, phase: "test", list, items, i, missed: [...missed], round, asked });
  for (;;) {
    for (; i < asked.length; i++, mark()) {
      mark();
      const item = asked[i];
      const outcome = round
        ? await ask(ctx, { ...item, isNew: false }, "practice", `もう一度 ${i + 1} / ${asked.length}`)
        : await ask(ctx, item, "lesson", `確認 ${i + 1} / ${asked.length}`);
      if (outcome !== "correct") missed.push(item);
      // 答えた語から「学んだ」に入れる（途中でやめても、答えた語は復習に出る。前に学んだ語は初めに学んだ日時のまま）
      if (!round) await markLearned([{ termId: item.termId, unitId: unit.id }]);
    }
    mark();
    // 学習の記録を、端末の空きが減ったときなどにブラウザが消さないようにする（ホーム画面に追加した PWA は多くが自動で認められる）
    if (!round) void navigator.storage?.persist?.().catch(() => false);
    // 終わりの画面。まちがえた問題があれば、解き直すのをいちばん大きなボタンに（前は 2 / 9 でも「次のレッスン」だけだった）。
    // 解き直しても、残っていればもう一度すすめる
    if (!await endScreen(ctx, unit, plates.hide, `${round ? "解き直し" : "確認テスト"} ${items.length - missed.length} / ${items.length}`, missed.length)) return;
    asked = missed;
    missed = [];
    i = 0;
    round++;
  }
}

/** レッスンの終わり。まちがえた問題を解き直すなら true で終わる（ほかはリンクで離れる） */
async function endScreen(ctx: AppContext, unit: Unit, hidePlate: () => void, score: string, missed: number): Promise<boolean> {
  const { viewer, signal } = ctx;
  clearAngles();
  viewer.setLabel(null);
  viewer.highlight(unit.terms.map((term) => term.id), { isolate: !unit.terms.some((term) => term.figure) });
  viewer.overview();
  hidePlate();
  ctx.hint("");
  const learnedNow = await db.learned.toArray();
  // 図のレッスンのあとは、同じ臓器の図のまだ終えていないレッスンへ（無ければ臓器の図へ戻る）。
  // 初心者コースは図のレッスンも学ぶの道すじにあるので、次は道すじの次のレッスン（臓器の図へのボタンは残す）
  const organ = isPlateUnit(unit) ? organOfLesson(unit) : undefined;
  const doneNow = new Set(learnedNow.map((item) => item.termId));
  const next = organ && !isBeginner()
    ? organLessons(organ).find((other) => other !== unit && other.terms.some((term) => !doneNow.has(term.id)))
    : nextLesson(learnedNow);
  // 今日学んだ語は明日から今日の復習に出る。今日のうちに解き直すなら仕上げ（やらなくてよい。src/ui/review.ts）
  const counts = await todayCounts();
  const plan = await todayPlan(counts.review + counts.fresh);
  if (signal.aborted) return false;
  const back = organ ? h("a", { class: next || missed ? "ghost-button" : "primary", href: `#/organs/${organ.id}` }, `${organ.ja}の図へ`)
    : h("a", { class: next || missed ? "ghost-button" : "primary", href: "#/study" }, "学ぶへ");
  const later = [
    unit.terms.some((term) => term.nerve) && studies("attach") ? "筋の起始・停止・支配神経・作用" : "",
    unit.terms.some((term) => term.passes) && studies("passage") ? "孔・溝を通るもの" : "",
    unit.terms.some((term) => term.toward) && studies("relation") ? "部位どうしの向き" : "",
  ].filter(Boolean);
  return until<boolean>(signal, (resolve) => {
    const retry = h("button", { class: "primary", type: "button", onClick: () => resolve(true) }, `まちがえた${missed}問を解き直す`);
    showPanel(ctx,
      h("h2", {}, `「${unit.title}」おわり`),
      h("p", { class: "today-count" }, score),
      h("p", {}, "学んだ語は、明日から「今日」の復習に出ます。復習では ", reviewKinds(unit), " が出ます。",
        later.length ? `${later.join("と、")}は、場所を覚えたころに出ます。` : ""),
      missed && next ? h("p", {}, h("a", { class: "text-link", href: `#/learn/${next.id}` }, `次のレッスン「${next.title}」へ ›`)) : "",
      plan.left ? h("p", {}, h("a", { class: "text-link", href: "#/review/now" }, `今日の復習へ（${plan.left}問） ›`)) : "",
      counts.finish && !missed ? finishRow(counts.finish) : "",
      h("div", { class: "nav-row" }, back,
        missed ? retry : next ? h("a", { class: "primary", href: `#/learn/${next.id}` }, `次のレッスン「${next.title}」`) : ""),
    );
  });
}

/** 確認テストで出す問い方（レッスンの始めに選んだもの）。設定の「学ぶ問い方」で外したものは除く */
function testFacets(): Facet[] {
  const study = studyFacets().filter((facet) => BASIC_FACETS.includes(facet));
  const chosen = preferences.lessonFacets.filter((facet) => study.includes(facet));
  return chosen.length ? chosen : study.slice(0, 1);
}

const studies = (facet: Facet) => studyFacets().includes(facet);

/** 復習で出る問い方の名前（このレッスンの語に出せて、学ぶ問い方に選んだ基本の問い方） */
function reviewKinds(unit: Unit): string {
  const facets = BASIC_FACETS.filter((facet) => unit.terms.some((term) => facetsFor(term, false, studyFacets()).includes(facet)));
  return facets.map((facet) => `「${askLabels[facet] ?? facetLabels[facet]}」`).join("");
}

/**
 * レッスンの始めの画面（1画面で始められる）。系統とまとまり・題・語の数と目安の分、語の一覧、初めの説明（スマホでは1行にたたみ、押すと開く）。
 * 下に留める帯に、確認テストで覚えること（今の選び方を1行で。押すと 場所から・日→英・英→日・ぜんぶ、詳細モードでは1つずつも）と、
 * 「見ないでテストだけ」と「始める」（どれも画面の下に隠れないように）。
 * rest（途中まで学んだレッスンのまだの語）があれば「続きから」か「はじめから」を選ぶ。学ぶ語と、3Dで1語ずつ見るかを返す
 */
async function startScreen(ctx: AppContext, unit: Unit, rest: Term[] | null): Promise<{ list: Term[]; browse: boolean }> {
  const study = BASIC_FACETS.filter((facet) => studies(facet));
  // このレッスンの語のどれにも出せない問い方（基本の用語の図の「名前→位置」など）は並べない
  const usable = study.filter((facet) => unit.terms.some((term) => facetsFor(term, false, studyFacets()).includes(facet)));
  const beginner = isBeginner();
  const learning = new Set((rest ?? unit.terms).map((term) => term.id));
  let note = "";
  // 左右に並ぶ広い画面では場所があるので、説明は開いておく
  let introOpen = typeof matchMedia === "function" && matchMedia("(min-width: 768px)").matches;
  let pickOpen = false;
  return until<{ list: Term[]; browse: boolean }>(ctx.signal, (resolve) => {
    const render = (focusKey?: string) => {
      // このレッスンで出せるものだけを見せる（名前→位置を選んでいても、基本の用語の図のレッスンでは出ない）
      const chosen = testFacets().filter((facet) => usable.includes(facet));
      const chip = (facet: Facet) => h("button", {
        class: chosen.includes(facet) ? "chip on" : "chip", type: "button", "data-key": facet, "aria-pressed": String(chosen.includes(facet)),
        onClick: async () => {
          note = "";
          const saved = testFacets();
          const next = saved.includes(facet) ? saved.filter((f) => f !== facet) : BASIC_FACETS.filter((f) => f === facet || saved.includes(f));
          if (!next.some((f) => usable.includes(f))) note = "少なくとも1つは選んでおきます。ほかを選んでから外してください。";
          else await setPreference("lessonFacets", next);
          render(facet);
        },
      }, facetLabels[facet]);
      const preset = (label: string, facets: Facet[]) => {
        const picked = facets.filter((facet) => usable.includes(facet));
        if (!picked.length) return "";
        const on = picked.length === chosen.length && picked.every((facet) => chosen.includes(facet));
        return h("button", {
          class: on ? "segment on" : "segment", type: "button", "data-key": label, "aria-pressed": String(on),
          onClick: async () => {
            note = "";
            await setPreference("lessonFacets", picked);
            // 選び終えたら閉じて、1行に選んだものを見せる
            pickOpen = false;
            render("pick");
          },
        }, label);
      };
      const list = rest ?? unit.terms;
      const start = h("button", { class: "primary", type: "button", "data-key": "start" }, rest ? `続きから（残り ${rest.length}語）` : "始める");
      const restart = rest ? h("button", { class: "ghost-button", type: "button" }, `はじめから（${unit.terms.length}語）`) : null;
      const testOnly = h("button", { class: "text-button test-only", type: "button", title: "知っている語なら、1語ずつ見るのを飛ばして確認テストへ" }, "見ないでテストだけ ›");
      start.addEventListener("click", () => resolve({ list, browse: true }), { once: true });
      restart?.addEventListener("click", () => resolve({ list: unit.terms, browse: true }), { once: true });
      testOnly.addEventListener("click", () => resolve({ list, browse: false }), { once: true });
      const skipped = study.filter((facet) => !chosen.includes(facet));
      const system = systemById.get(unit.system)?.ja ?? "";
      const texts = (unit.intro ?? []).map((text) => noteText(text));
      const intro = texts.length && !rest ? h("details", { class: "intro intro-fold", open: introOpen, ontoggle: (event: Event) => (introOpen = (event.currentTarget as HTMLDetailsElement).open) },
        h("summary", {}, h("b", {}, "はじめに"), h("span", { class: "intro-peek" }, texts[0])),
        ...texts.map((text) => h("p", {}, text))) : "";
      // 確認テストの選び方。今の選び方の名前（場所から など。1つずつ選んだときは問い方の名前）を1行で見せ、押すと開く
      const presets: [string, Facet[]][] = [["場所から", ["locate", "point"]], ["日→英", ["ja2en"]], ["英→日", ["en2ja"]], ["ぜんぶ", usable]];
      const now = presets.find(([, facets]) => {
        const picked = facets.filter((facet) => usable.includes(facet));
        return picked.length === chosen.length && picked.every((facet) => chosen.includes(facet));
      })?.[0] ?? (chosen.length === 1 ? askLabels[chosen[0]] ?? facetLabels[chosen[0]] : `${chosen.length}つの問い方`);
      const pick = usable.length > 1 ? h("details", { class: "test-pick", open: pickOpen, ontoggle: (event: Event) => (pickOpen = (event.currentTarget as HTMLDetailsElement).open) },
        h("summary", { "data-key": "pick" }, "確認テスト：", h("b", {}, now)),
        h("div", { class: "test-pick-body" },
          h("div", { class: "segments", role: "group", "aria-label": "確認テストで覚えること" }, ...presets.map(([label, facets]) => preset(label, facets))),
          // 詳細モードでは、問い方を1つずつ選べる
          !beginner ? h("div", { class: "facet-more" },
            h("p", { class: "setting-label" }, "問い方を1つずつ選ぶ"),
            h("div", { class: "chip-list" }, ...usable.map(chip)),
            h("p", { class: "muted" },
              skipped.length ? `選ばなかった${skipped.map((facet) => `「${facetLabels[facet]}」`).join("")}は、あとで復習に新しい問題として出ます。` : "",
              "問い方そのものを外すときは ", h("a", { href: "#/settings" }, "設定の「学ぶ問い方」"), "で。")) : "",
          note ? h("p", { class: "drill-note" }, note) : "")) : h("span", { class: "test-pick-one" }, "確認テスト：", h("b", {}, usable[0] ? askLabels[usable[0]] ?? facetLabels[usable[0]] : ""));
      showPanel(ctx,
        h("div", { class: "lesson-start" },
          h("p", { class: "lesson-where" }, unit.group ? `${system} › ${unit.group}` : system),
          h("div", { class: "lesson-title" }, h("h2", {}, unit.title),
            h("span", { class: "muted" }, rest ? `${unit.terms.length - rest.length} / ${unit.terms.length}語 学んだ・残り約${lessonMinutes(rest.length)}分` : `${unit.terms.length}語・約${lessonMinutes(unit.terms.length)}分`)),
          h("div", { class: "word-chips" }, ...unit.terms.map((term) => h("span", { class: learning.has(term.id) ? "word-chip" : "word-chip learned" }, term.ja))),
          rest ? h("p", { class: "muted" }, "このレッスンは途中です。✓ の語は学んだ語です。") : "",
          intro,
        ),
        h("div", { class: "nav-row lesson-foot" }, pick, testOnly, restart ?? "", start),
      );
      ctx.panel.querySelector<HTMLElement>(`[data-key="${focusKey ?? "start"}"]`)?.focus({ preventScroll: true });
    };
    render();
  });
}

/** 「前へ」「次へ」を待つ（PC では ← → キーでも）。進む数を返す。skip（確認テストへ飛ぶ）なら 0 */
export function turnPage(signal: AbortSignal, back: HTMLButtonElement, next: HTMLButtonElement, skip?: HTMLButtonElement | null): Promise<number> {
  return until<number>(signal, (resolve) => {
    const stop = onKeys(signal, (key) => {
      if (key === "ArrowRight") next.click();
      else if (key === "ArrowLeft" && !back.disabled) back.click();
      else return false;
      return true;
    });
    back.addEventListener("click", () => { stop(); resolve(-1); }, { once: true });
    next.addEventListener("click", () => { stop(); resolve(1); }, { once: true });
    skip?.addEventListener("click", () => { stop(); resolve(0); }, { once: true });
  });
}
