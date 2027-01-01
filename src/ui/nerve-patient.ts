import { h } from "../dom";
import { CUT_REGIONS, type CutRegion } from "../nerve-cut";
import { playExam, playGait, type Playing } from "../nerve/compare";
import { examResult, gaitFor, GAITS, limbExam } from "../nerve/exams";
import { faceExam, isFaceNerve, lesionFace, normalFace, type FaceExamId } from "../nerve/face-exam";
import { choosePatients, findingOf, nerveChoices, NERVE_ONLY, patientOf, siteChoices, testsFor, type TestId } from "../nerve/patients";
import { cleanup, cutScene, ja } from "../nerve/scene";
import type { AppContext } from "./context";
import { card, group } from "./settings-kit";

/**
 * 患者を診る（#/cut/patient[/<体の部分>]）: 訴えを聞き、検査を選んで3Dで左右を比べ、傷ついた神経と場所を答える。
 * 患者と検査の結果は src/nerve/patients.ts。「この神経を見る」で離れて戻ったら、続きの患者から（ctx.keep）
 */
const COUNT = 5;
const REGION_JA = Object.fromEntries(CUT_REGIONS.map((region) => [region.id, region.ja])) as Record<CutRegion, string>;
export interface PatientKept {
  keys: string[];
  index: number;
  marks: { key: string; nerve: boolean; site: boolean; tests: number }[];
}

export async function patientScreen(ctx: AppContext, region?: CutRegion, kept?: PatientKept): Promise<void> {
  const { viewer, signal } = ctx;
  cleanup(ctx);
  const keys = kept?.keys ?? choosePatients(COUNT, Math.random, region);
  const marks = kept?.marks ?? [];
  let index = kept?.index ?? 0;
  ctx.keep((): PatientKept => ({ keys, marks, index: marks.length }));
  let turn = 0;
  let playing: Playing | null = null;
  const box = h("div", { class: "home cut cut-patient" });
  ctx.panel.replaceChildren(box);
  const leave = () => {
    turn++;
    playing?.stop();
    playing = null;
    viewer.onTick = null;
    viewer.onPick = null;
    viewer.onHover = null;
    viewer.onSchematicPick = null;
    viewer.hideCompass(false);
  };

  const see = () => {
    const patient = patientOf(keys[index])!;
    const { cut, site } = patient;
    const tests = testsFor(cut.region);
    const done = new Map<TestId, string>();
    const buttons = new Map<TestId, HTMLButtonElement>();
    const chart = h("ul", { class: "cut-chart" });
    const now = h("p", { class: "cut-call", "aria-live": "polite" }, "検査を1つ選んでください");
    const answer = h("div", { class: "cut-answer" });
    const write = (id: TestId, text: string, differs: boolean) => {
      const name = tests.find((test) => test.id === id)!.ja;
      done.set(id, text);
      chart.replaceChildren(...[...done].map(([key, value]) => h("li", { class: key === id ? "is-now" : "" }, h("b", {}, tests.find((test) => test.id === key)!.ja), h("span", {}, value))));
      buttons.get(id)!.classList.add(differs ? "is-found" : "is-same");
      now.textContent = `${name}：${text}`;
    };
    const run = async (id: TestId) => {
      leave();
      const mine = turn;
      const alive = () => mine === turn;
      for (const [key, button] of buttons) button.classList.toggle("on", key === id);
      const { text, differs } = findingOf(patient, id);
      const [kind, name] = id.split(":");
      if (kind === "limb") {
        const exam = limbExam(name)!;
        ctx.hint(`「${exam.call}」`);
        write(id, text, differs);
        playing = await playExam(ctx, examResult(exam, cut, site), site, alive, true);
      } else if (kind === "face") {
        const exam = faceExam(name)!;
        const face = name as FaceExamId;
        ctx.hint(`「${exam.call}」`);
        write(id, text, differs);
        const { faceStage } = await import("../nerve/face-stage");
        if (!alive()) return;
        const nerve = isFaceNerve(cut.id) ? cut.id : null;
        await faceStage(ctx, {
          seconds: exam.seconds, alive, numb: false, plain: true, close: ["side", "updown", "light"].includes(name) ? "eyes" : "face",
          state: (u) => (nerve ? lesionFace(face, u, nerve) : normalFace(face, u)), normal: (u) => normalFace(face, u),
        });
      } else if (id === "gait") {
        const gait = gaitFor(cut, site);
        ctx.hint("「いつものように歩いてください」");
        write(id, text, differs);
        const made = await playGait(ctx, gait ?? { ...GAITS[0], from: [-1, 0.1, 0.35] }, site, alive, true);
        if (!alive()) return;
        playing = made;
        if (!gait) made?.affected(false);
      } else {
        ctx.hint("3Dの皮膚を、いろいろな所で押してください");
        now.textContent = "3Dの皮膚を押すと、触れたときの感じ方が出ます";
        const { skinStage } = await import("../nerve/skin-stage");
        if (!alive()) return;
        const felt = new Set<string>();
        await skinStage(ctx, {
          limb: cut.region as "upper" | "lower", numb: site.skin ?? [], from: cut.region === "upper" ? [-0.35, 0.1, 1] : [-0.6, 0.3, 1], alive, hide: true,
          touched: (said, hit) => {
            if (hit.numb) felt.add(AREA_JA[hit.skin] ?? hit.skin);
            write("skin", felt.size ? `鈍い所：${[...felt].join("・")}` : "まだ鈍い所は見つからない", felt.size > 0);
            now.textContent = `${AREA_JA[hit.skin] ?? ""}に${said}`;
          },
        });
      }
    };
    for (const test of tests) buttons.set(test.id, h("button", { class: "chip cut-test", type: "button", onClick: () => void run(test.id) }, test.ja) as HTMLButtonElement);
    const decide = h("button", { class: "primary cut-next", type: "button", onClick: () => {
      decide.hidden = true;
      askNerve();
    } }, "診断する ›");

    const askNerve = () => {
      const choices = nerveChoices(patient, Math.random);
      answer.replaceChildren(h("section", { class: "home-card" }, h("p", { class: "home-kicker" }, "傷ついた神経は？"),
        h("div", { class: "choices" }, ...choices.map((choice) => h("button", { class: "choice long", type: "button", onClick: () => {
          const right = choice === cut;
          const sites = siteChoices(cut);
          if (right && sites.length > 1) askSite();
          else finish(right, right);
        } }, ja(choice.id))))));
      answer.scrollIntoView({ block: "nearest", behavior: "smooth" });
    };
    const askSite = () => {
      answer.replaceChildren(h("section", { class: "home-card" }, h("p", { class: "home-kicker" }, `○ ${ja(cut.id)}。では、どこで傷ついた？`),
        h("div", { class: "choices" }, ...siteChoices(cut).map((item) => h("button", { class: "choice long", type: "button", onClick: () => finish(true, item === site) }, item.ja)))));
    };
    const finish = (nerve: boolean, place: boolean) => {
      marks.push({ key: patient.key, nerve, site: place, tests: done.size });
      const last = index === keys.length - 1;
      const key = tests.filter((test) => findingOf(patient, test.id).differs);
      answer.replaceChildren(h("section", { class: nerve && place ? "home-card cut-result is-right" : "home-card cut-result is-wrong" },
        h("b", { class: "cut-result-mark" }, nerve && place ? "○ 正解" : nerve ? `△ 神経は正解。場所は ${site.ja}` : `× 正解は ${ja(cut.id)}`),
        h("p", {}, h("b", {}, `${ja(cut.id)}${NERVE_ONLY.has(cut.id) ? "" : `・${site.ja}`}`), site.signs.length ? `。${site.signs.map((sign) => sign.ja).join("・")}。` : "。"),
        key.length ? h("p", {}, h("b", {}, "決め手になる検査 "), key.slice(0, 4).map((test) => test.ja).join("・")) : "",
        site.spared ? h("p", { class: "muted" }, site.spared) : "",
        h("p", { class: "muted" }, `しびれ：${site.numb}`),
        h("div", { class: "nav-row" },
          h("a", { class: "ghost-button", href: `#/cut/${cut.id}${site === cut.sites[0] ? "" : `/${site.id}`}` }, "この神経を切って確かめる"),
          h("button", { class: "primary", type: "button", onClick: () => {
            index++;
            if (last) results();
            else see();
          } }, last ? "結果を見る" : "次の患者へ"))));
      answer.scrollIntoView({ block: "nearest", behavior: "smooth" });
      leave();
      const mine = turn;
      ctx.hint("3Dで、止まった神経と筋が灰色になっています");
      void cutScene(ctx, cut, site, () => mine === turn).then((scene) => {
        if (!scene || signal.aborted || mine !== turn) return;
        scene.apply(1);
        scene.place("切れた所");
        scene.frame();
      });
    };
    box.replaceChildren(
      h("div", { class: "tab-head" }, h("h2", {}, region ? `患者を診る（${REGION_JA[region]}）` : "患者を診る")),
      h("p", { class: "cut-quiz-count" }, `患者 ${index + 1} / ${keys.length}`),
      h("section", { class: "home-card cut-ask" }, h("p", { class: "home-kicker" }, "患者さんの話"), h("p", { class: "cut-ask-text" }, `「${patient.says}」`)),
      h("section", { class: "home-card" }, h("p", { class: "home-kicker" }, "検査を選ぶ"), h("div", { class: "chip-list cut-tests" }, ...buttons.values()), now),
      h("section", { class: "home-card cut-chart-card" }, h("p", { class: "home-kicker" }, "カルテ"), chart),
      decide, answer);
    ctx.panel.scrollTop = 0;
    window.scrollTo(0, 0); // スマホは欄ではなくページが動く
    // はじめは、あいさつ代わりの1つ目の検査の形を見せておく（結果は書かない）
    void greet();
  };
  const greet = async () => {
    leave();
    const mine = turn;
    ctx.hint("検査を選ぶと、3Dの患者さんが応じます");
    await viewer.show({ systems: ["skeletal", "muscular"], body: true });
    if (signal.aborted || mine !== turn) return;
    viewer.setKinetic(null);
    viewer.setSchematic(null);
    viewer.setTags(null);
    viewer.setStage(null);
    viewer.overview();
  };

  const results = () => {
    leave();
    void greet();
    ctx.hint("");
    const full = marks.filter((mark) => mark.nerve && mark.site).length;
    box.replaceChildren(
      h("div", { class: "tab-head" }, h("h2", {}, "患者を診る")),
      h("section", { class: "home-card cut-score" }, h("p", { class: "home-kicker" }, "結果"),
        h("p", { class: "cut-score-count" }, h("b", {}, String(full)), h("span", {}, ` / ${marks.length}人`)),
        h("p", { class: "home-note" }, `神経だけ当たり ${marks.filter((mark) => mark.nerve && !mark.site).length}人・使った検査は1人あたり ${(marks.reduce((sum, mark) => sum + mark.tests, 0) / Math.max(1, marks.length)).toFixed(1)} つ`)),
      group("診た患者", {}, card(...marks.map((mark) => {
        const { cut, site, says } = patientOf(mark.key)!;
        return h("a", { class: "set-row cut-row", href: `#/cut/${cut.id}${site === cut.sites[0] ? "" : `/${site.id}`}` },
          h("span", { class: "set-text" }, h("span", { class: "set-label" }, `${mark.nerve && mark.site ? "○" : mark.nerve ? "△" : "×"} ${ja(cut.id)}`), h("span", { class: "set-sub" }, says)), h("span", { class: "set-value" }, "›"));
      }))),
      h("div", { class: "nav-row" }, h("a", { class: "ghost-button", href: "#/cut" }, "神経の一覧へ"),
        h("button", { class: "primary", type: "button", onClick: () => void patientScreen(ctx, region) }, "もう一度")));
    ctx.panel.scrollTop = 0;
    window.scrollTo(0, 0); // スマホは欄ではなくページが動く
  };
  if (index < keys.length) see();
  else results();
}

/** 触れた所の名前（神経の名前は答えになるので、場所の名前で） */
export const AREA_JA: Record<string, string> = {
  supraclavicular: "肩の上", axillary: "上腕の外側の上", "radial-arm": "上腕の外側の下", "radial-arm-back": "上腕の後ろ", "medial-brachial": "上腕の内側", musculocutaneous: "前腕の外側",
  "radial-forearm": "前腕の後ろ", "medial-antebrachial": "前腕の内側", "radial-hand": "手の甲の母指側", "median-palm": "手のひらの母指側", "median-digits": "母指〜環指の手のひら側", "ulnar-palmar": "小指の側の手のひら", "ulnar-dorsal": "手の甲の小指側",
  "lateral-femoral": "太ももの外側", femoral: "太ももの前", obturator: "太ももの内側", "posterior-femoral": "太ももの後ろ", saphenous: "すねの内側", "lateral-sural": "すねの外側の上", "superficial-fibular": "すねの外側の下と足の甲",
  "deep-fibular": "母趾と第2趾の間", sural: "ふくらはぎの下と足の外側", calcaneal: "かかと", "medial-plantar": "足の裏の内側", "lateral-plantar": "足の裏の外側",
};
