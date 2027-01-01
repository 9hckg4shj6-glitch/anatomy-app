import { cutQuestions, CUT_REGIONS, type CutQuestion, type CutRegion, type NerveCut } from "../nerve-cut";
import { h } from "../dom";
import { cleanup, cutScene, ja, overviewStage } from "../nerve/scene";
import type { AppContext } from "./context";
import { card, group } from "./settings-kit";

/** 症状から神経を当てる4択（#/cut/quiz[/<体の部分>]。src/ui/nerve-cut.ts から） */
export const QUIZ_COUNT = 10;
const REGION_JA = Object.fromEntries(CUT_REGIONS.map((region) => [region.id, region.ja])) as Record<CutRegion, string>;

/** 問いの途中の様子。「くわしく見る」でその神経を見て「‹」で戻ったとき、続きの問い（終わりならその結果）を出す（docs/元の項目へ戻る.md） */
export interface QuizKept {
  questions: CutQuestion[];
  wrong: CutQuestion[];
  index: number;
  score: number;
}

export async function quiz(ctx: AppContext, region?: CutRegion, kept?: QuizKept): Promise<void> {
  const { viewer, signal } = ctx;
  cleanup(ctx);
  const questions = kept?.questions ?? cutQuestions(QUIZ_COUNT, Math.random, region);
  const wrong: CutQuestion[] = kept?.wrong ?? [];
  let index = kept?.index ?? 0;
  let score = kept?.score ?? 0;
  /** 今の問いに答えたか（答えたあとで離れたら、戻ったときは次の問いから） */
  let answered = false;
  ctx.keep((): QuizKept => ({ questions, wrong, index: index + (answered ? 1 : 0), score }));
  /** 3Dの場面の頼んだ順（あとから頼んだ場面だけを置く） */
  let stageSeq = 0;
  const latest = () => {
    const mine = ++stageSeq;
    return () => mine === stageSeq;
  };
  const box = h("div", { class: "home cut cut-quiz" });
  ctx.panel.replaceChildren(box);
  const ask = () => {
    const question = questions[index];
    ctx.hint("");
    void overviewStage(ctx, latest());
    viewer.onPick = null;
    viewer.onHover = null;
    const feedback = h("div", { class: "cut-feedback", "aria-live": "polite" });
    const buttons = question.choices.map((choice) => h("button", {
      class: "choice long", type: "button",
      onClick: () => answer(choice),
    }, ja(choice.id), h("small", { class: "cut-choice-roots" }, `　${choice.roots}`)));
    const answer = async (choice: NerveCut) => {
      const right = choice === question.cut;
      answered = true;
      if (right) score++;
      else wrong.push(question);
      for (const [k, button] of buttons.entries()) {
        button.disabled = true;
        const item = question.choices[k];
        if (item === question.cut) button.classList.add("right");
        else if (item === choice) button.classList.add("wrong");
      }
      const site = question.site;
      const last = index === questions.length - 1;
      feedback.replaceChildren(h("section", { class: right ? "home-card cut-result is-right" : "home-card cut-result is-wrong" },
        h("b", { class: "cut-result-mark" }, right ? "○ 正解" : `× 正解は ${ja(question.cut.id)}`),
        h("p", {}, h("b", {}, `${ja(question.cut.id)}・${site.ja}`), "で傷ついたとき。",
          site.signs.length ? `${site.signs.map((sign) => sign.ja).join("・")}。` : ""),
        site.spared ? h("p", { class: "muted" }, site.spared) : "",
        h("p", { class: "muted" }, "3Dで、止まった筋が灰色になっています。"),
        h("div", { class: "nav-row" },
          h("a", { class: "ghost-button", href: `#/cut/${question.cut.id}${site === question.cut.sites[0] ? "" : `/${site.id}`}` }, "くわしく見る"),
          h("button", { class: "primary", type: "button", onClick: () => {
            index++;
            answered = false;
            if (last) finish();
            else ask();
          } }, last ? "結果を見る" : "次へ"))));
      feedback.querySelector<HTMLButtonElement>(".primary")?.focus({ preventScroll: true });
      const scene = await cutScene(ctx, question.cut, site, latest());
      if (!scene || signal.aborted) return;
      scene.apply(1);
      scene.place("切った所");
      scene.frame();
    };
    box.replaceChildren(
      h("div", { class: "tab-head" }, h("h2", {}, region ? `症状から神経を当てる（${REGION_JA[region]}）` : "症状から神経を当てる")),
      h("p", { class: "cut-quiz-count" }, `${index + 1} / ${questions.length}`),
      h("section", { class: "home-card cut-ask" },
        h("p", { class: "home-kicker" }, "どの神経が傷ついた？"),
        h("p", { class: "cut-ask-text" }, question.ask)),
      h("div", { class: "choices" }, ...buttons),
      feedback,
    );
    ctx.panel.scrollTop = 0;
    window.scrollTo(0, 0); // スマホは欄ではなくページが動く
  };

  const finish = () => {
    ctx.hint("");
    void overviewStage(ctx, latest());
    box.replaceChildren(
      h("div", { class: "tab-head" }, h("h2", {}, "症状から神経を当てる")),
      h("section", { class: "home-card cut-score" },
        h("p", { class: "home-kicker" }, "結果"),
        h("p", { class: "cut-score-count" }, h("b", {}, String(score)), h("span", {}, ` / ${questions.length}問`)),
        h("p", { class: "home-note" }, score === questions.length ? "全問正解です。徴候と神経がつながっています。" : "まちがえた神経は、3Dで切って止まる筋を確かめておきましょう。")),
      wrong.length ? group("まちがえた問い", {}, card(...wrong.map((question) => h("a", {
        class: "set-row cut-row", href: `#/cut/${question.cut.id}${question.site === question.cut.sites[0] ? "" : `/${question.site.id}`}`,
      }, h("span", { class: "set-text" }, h("span", { class: "set-label" }, `${ja(question.cut.id)}・${question.site.ja}`), h("span", { class: "set-sub" }, question.ask)), h("span", { class: "set-value" }, "›"))))) : "",
      h("div", { class: "nav-row" },
        h("a", { class: "ghost-button", href: "#/cut" }, "神経の一覧へ"),
        h("button", { class: "primary", type: "button", onClick: () => void quiz(ctx, region) }, "もう一度")),
    );
    ctx.panel.scrollTop = 0;
    window.scrollTo(0, 0); // スマホは欄ではなくページが動く
  };
  if (index < questions.length) ask();
  else finish();
}
