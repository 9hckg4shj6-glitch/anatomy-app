import { termById, terms, type Term } from "../content";
import { beginnerUnits, pointOf } from "../course";
import { db, markLearned, nowIso, type Facet } from "../db";
import { h, until } from "../dom";
import { Rating, recordReview } from "../fsrs";
import { jointMotionById, loadJointMotion, musclesAt, scenePose } from "../joint-motions";
import { sceneOf } from "../joint-scenes";
import { cardiacTimeline, loadMotionData, type CardiacCycle, type HeartData } from "../motions";
import { profileComplete, loadProfile, START_TRIAL_KEY } from "../profile";
import { shuffle } from "../study";
import type { KineticLook, SchematicTag } from "../viewer";
import { canSpeak, speak } from "../audio";
import type { Vec3 } from "../landmarks";
import { termAt, type AppContext } from "./context";
import { beatingHeart, elementsOf, HeartSound } from "./motions";
import { tag as stageTag } from "../motion-models/common";
import { bodyLayers, LAYERS } from "./body-layers";

/**
 * はじめの体験「ひざから心臓へ」（#/start/tour。docs/最初の体験.md）。はじめて開いた人が、名前を入れる前に、自分の指で
 * さわる（膝蓋骨）→ 動かす（大腿四頭筋で膝を伸ばす）→ めくる（筋→骨→内臓→心臓と血管）→ 聞く（胸の中で打つ心臓・左心室）と進み、
 * 出会った3語を3問で確かめる。3語はそのまま最初に学んだ語になる（復習に入る）。
 * 開いたときに読む別のファイル（src/ui/start.ts から import()）。発音は自動では鳴らさない
 */

/** この体験で出会う3語（学んだ語に入れる順。最後の膝蓋骨の「脚の骨」が、次の「続きから」になる） */
export const TOUR_WORDS = ["left-ventricle", "quadriceps-femoris", "patella"] as const;
/** 大腿四頭筋の4つ（3Dで動かす筋） */
const QUADS = ["vastus-lateralis", "vastus-medialis", "vastus-intermedius", "rectus-femoris"];
/** 膝を伸ばす動き（動きの図鑑の「腰かけて膝を伸ばす」）のうち、曲げた所から伸ばしきるまで */
const KNEE = { id: "knee-ext", from: 0, to: 0.36 };
/** 心臓の場面で名前の札を付ける4つの部屋 */
const CHAMBERS = ["right-atrium", "left-atrium", "right-ventricle", "left-ventricle"];
/** 札を付ける所: 部屋の中心からこの向きへ離れた点にいちばん近い、部屋の表面（左心室は前からは縁だけ、左心房は左心耳だけが見える） */
const CHAMBER_SIDE: Record<string, Vec3> = { "right-atrium": [-0.08, 0, 0.12], "left-atrium": [0.12, 0.02, 0.1], "right-ventricle": [-0.03, -0.09, 0.2], "left-ventricle": [0.12, 0.01, 0.1] };
/** 3Dに先に読んでおく系統（めくる・心臓で使う順） */
const AHEAD = ["muscular", "cardiovascular", "respiratory", "digestive", "urogenital"];

/** 確かめる3問。選択肢は、この体験で名前を見た語だけ（まだ見ていない語でまちがえさせない） */
export const TOUR_QUESTIONS: { term: string; facet: Facet; prompt: string; choices?: string[] }[] = [
  { term: "patella", facet: "locate", prompt: "オレンジ色の骨の名前は？", choices: ["patella", "femur", "tibia"] },
  { term: "quadriceps-femoris", facet: "point", prompt: "ひざを伸ばす「大腿四頭筋」はどこ？" },
  { term: "left-ventricle", facet: "locate", prompt: "全身へ血液を送り出す、壁のいちばん厚い部屋は？", choices: CHAMBERS },
];

/** 初心者コースで、その語の入るレッスン（まだコースを選んでいないので） */
export const tourUnitOf = (termId: string): string => beginnerUnits.find((unit) => unit.terms.some((term) => term.id === termId))?.id ?? termById.get(termId)!.unit;

/** 脈に合わせてたたいた時刻（ms）から、1分の拍の数。4回たたくまでと、間が空きすぎたときは null */
export function tappedRate(times: number[]): number | null {
  if (times.length < 4) return null;
  const gaps = times.slice(1).map((t, i) => t - times[i]).slice(-6).sort((a, b) => a - b);
  const middle = gaps.length % 2 ? gaps[(gaps.length - 1) / 2] : (gaps[gaps.length / 2 - 1] + gaps[gaps.length / 2]) / 2;
  const rate = Math.round(60000 / middle);
  return rate >= 35 && rate <= 200 ? rate : null;
}

const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

export async function firstTour(ctx: AppContext): Promise<void> {
  const { viewer, signal, panel } = ctx;
  const layout = panel.closest<HTMLElement>(".layout");
  const sound = new HeartSound();
  const clear = () => {
    viewer.onTick = null;
    viewer.onPick = null;
    viewer.setKinetic(null);
    viewer.setTags(null);
    viewer.restoreDeform();
    viewer.setStage(null);
    viewer.setLabel(null);
    ctx.tools.replaceChildren();
    ctx.hint("");
  };
  layout?.classList.add("is-tour");
  signal.addEventListener("abort", () => {
    clear();
    sound.enable(false);
    layout?.classList.remove("is-tour");
  }, { once: true });
  ctx.fold(false);
  viewer.spin(false);

  const steps = ["さわる", "動かす", "めくる", "心臓", "たしかめる"];
  /** 欄の上の「2 / 5 動かす」と進み具合の点、とばす */
  const head = (step: number, onSkip?: () => void, note = "", skipLabel = "とばす") => h("div", { class: "tour-head" },
    h("ol", { class: "tour-dots", "aria-label": `${steps.length}つのうち ${step + 1}つめ：${steps[step]}` },
      ...steps.map((_, i) => h("li", { class: i < step ? "done" : i === step ? "on" : "", "aria-hidden": "true" }))),
    h("span", { class: "tour-step" }, note ? `${steps[step]} ${note}` : steps[step]),
    onSkip ? h("button", { class: "tour-skip", type: "button", onClick: onSkip }, skipLabel) : "");
  /** 欄を書きかえる。最後のボタン（リンク）は画面の下に留める */
  const show = (...nodes: (Node | string)[]) => {
    const last = nodes.at(-1);
    const foot = last instanceof HTMLButtonElement || last instanceof HTMLAnchorElement ? last : null;
    panel.replaceChildren(h("div", { class: "tour" }, ...(foot ? nodes.slice(0, -1) : nodes)), foot ? h("div", { class: "panel-foot tour-foot" }, foot) : "");
    panel.scrollTop = 0;
    window.scrollTo(0, 0);
  };
  const button = (label: string, onClick: () => void, solid = true) =>
    h("button", { class: solid ? "primary" : "ghost-button", type: "button", onClick }, label);

  /** 両ひざが真ん中に入るように映す。half は中心から上下・左右に入れる長さ（m） */
  const viewKnees = (half: number) => {
    const [, y, z] = ctx.index.terms.patella.center;
    const canvas = panel.ownerDocument.querySelector<HTMLElement>("#stage")!;
    const distance = half / Math.tan((17.5 * Math.PI) / 180) / Math.min(1, canvas.clientWidth / Math.max(1, canvas.clientHeight));
    viewer.setView([[0, y, z], [distance * 0.1, y + distance * 0.06, z + distance]]);
  };

  // ---------------------------------------------------------------- 1 さわる
  // 骨格を読み終えるまで（はじめて開いた遅い回線では10秒ほど）も、これからすることを見せておく
  const ask = () => h("h2", { class: "tour-title" }, "ひざのお皿を、", h("wbr"), "さわってみてください");
  show(head(0), ask(), h("p", { class: "tour-lead", role: "status" }, "骨の3Dを読み込んでいます…"));
  await viewer.show({ systems: ["skeletal"], body: true });
  if (signal.aborted) return;
  void viewer.preload(AHEAD, signal);
  await until<void>(signal, (next) => {
    let found = false;
    let missed = 0;
    viewer.highlight([]);
    viewKnees(0.24);
    const said = h("p", { class: "tour-said", role: "status" });
    const find = () => {
      if (found) return;
      found = true;
      viewer.highlight(["patella"]);
      viewKnees(0.19);
      viewer.setLabel("patella", "膝蓋骨");
      // すぐ上と下の骨の名前も添える（たしかめるの選択肢に出るので）
      const [x, y, z] = ctx.index.terms.patella.center;
      viewer.setTags([["femur", 0.095], ["tibia", -0.105]].map(([id, dy]): SchematicTag =>
        ({ element: stageTag(termById.get(id as string)!.ja, "chamber"), at: [-Math.abs(x), y + (dy as number), z] })));
      show(head(0),
        h("p", { class: "tour-lead" }, "それが、解剖学の名前では"),
        wordCard("patella"),
        button("次へ：この骨を動かす", next));
    };
    viewer.onPick = (element, point) => {
      if (found) return;
      const term = termAt(ctx, element, point);
      if (!term) return;
      if (term.id === "patella" || term.of === "patella") {
        find();
        return;
      }
      // ちがう骨でも、名前はその場で分かる（調べる道具としても使えることが伝わる）
      missed++;
      const bone = term.of ? termById.get(term.of)! : term;
      viewer.setLabel(bone.id, bone.ja);
      said.replaceChildren("そこは", h("b", {}, bone.ja), missed > 1 ? "。ひざの前の、小さくて丸い骨です。" : "。さわった所の名前が出ます。お皿はどこでしょう。");
      if (missed > 1) viewer.highlight(["patella"]);
    };
    show(head(0, next),
      ask(),
      h("p", { class: "tour-lead" }, "3Dの骨をタップします。指で回す・2本指で大きくすることもできます。"),
      said,
      button("どこか分からない", find, false));
  });
  clear();

  // ---------------------------------------------------------------- 2 動かす
  const info = jointMotionById.get(KNEE.id)!;
  const [data] = await Promise.all([loadJointMotion(info.id), viewer.show({ systems: ["skeletal"] })]);
  if (signal.aborted) return;
  await until<void>(signal, (next) => {
    const scene = sceneOf(info.id);
    const uOf = (v: number) => KNEE.from + (KNEE.to - KNEE.from) * v;
    const start = scenePose(data, scene, KNEE.from);
    viewer.highlight([]);
    viewer.setKineticStyle("flesh");
    viewer.setKinetic({
      joints: Object.keys(start), muscles: QUADS, hideLeft: LEFT_LEG, focus: data.moving, props: scene.props?.filter((prop) => prop.kind === "stool"),
      hide: scene.hide, start: { angles: start, lean: 0 },
    });
    viewer.frameKinetic([-1, 0.16, 0.42], [0, 0.5, 1].map((v) => ({ angles: scenePose(data, scene, uOf(v)), lean: 0 })), 1);
    /** 4つの筋のまとまりの働き（いちばん働く外側広筋の割合で。実測の姿勢から計算した活動） */
    const peak = Math.max(...data.muscles.filter((m) => QUADS.includes(m.term)).flatMap((m) => m.act));
    const pose = (v: number) => {
      const u = uOf(v);
      const act = Math.max(...musclesAt(data, u).filter((m) => QUADS.includes(m.term)).map((m) => m.act)) / peak;
      const level = Math.min(1, act);
      const look: KineticLook = { color: "#ff4a3a", width: 0.003 + 0.004 * level, opacity: 0.6 + 0.3 * level, level: Math.max(0.05, level) };
      viewer.poseKinetic(scenePose(data, scene, u), Object.fromEntries(QUADS.map((id) => [id, look])));
    };
    // はじめに1回だけ自分で伸びて見せ、さわったら止まる
    let hand = calm();
    let t0 = 0;
    const slider = h("input", {
      class: "tour-slider", type: "range", min: "0", max: "100", value: "0", "aria-label": "ひざを伸ばす",
      onInput: () => {
        hand = true;
        slider.style.setProperty("--fill", `${slider.value}%`);
        pose(Number(slider.value) / 100);
        if (Number(slider.value) > 75) reveal();
      },
    }) as HTMLInputElement;
    const lead = h("p", { class: "tour-lead" }, "太ももの前の筋が縮んで、さっきの膝蓋骨ごと、すねを引き上げます。");
    const title = h("h2", { class: "tour-title" }, "つまみを動かして、", h("wbr"), "ひざを伸ばす");
    const card = h("div", { class: "tour-reveal", hidden: true });
    const reveal = () => {
      if (!card.hidden) return;
      card.append(wordCard("quadriceps-femoris"));
      card.hidden = false;
      lead.hidden = true;
      title.hidden = true;
      go.className = "primary";
    };
    viewer.onTick = (now) => {
      if (hand) return;
      t0 ||= now;
      const t = (now - t0) / 1000 - 0.7;
      const v = t < 0 ? 0 : t < 3.4 ? Math.sin((Math.PI * t) / 3.4) ** 2 : 0;
      if (t >= 3.4) hand = true;
      slider.value = String(Math.round(v * 100));
      slider.style.setProperty("--fill", `${v * 100}%`);
      pose(v);
    };
    pose(0);
    const go = button("次へ：からだをめくる", next, false);
    show(head(1, next),
      title,
      lead,
      h("div", { class: "tour-range" }, slider, h("div", { class: "tour-ends", "aria-hidden": "true" }, h("span", {}, "曲げる"), h("span", {}, "伸ばす"))),
      card, go);
  });
  clear();

  // ---------------------------------------------------------------- 3 めくる
  await until<void>(signal, (next) => {
    const layers = bodyLayers(viewer, signal);
    viewer.overview();
    const label = h("b", {});
    const note = h("span", {});
    const names = h("div", { class: "tour-ends tour-layers", "aria-hidden": "true" }, ...LAYERS.map((layer) => h("span", {}, layer.ja)));
    const set = (v: number) => {
      void layers.set(v);
      const at = Math.round(v);
      if (label.textContent !== LAYERS[at].ja) {
        label.textContent = LAYERS[at].ja;
        note.textContent = LAYERS[at].note;
        for (const [i, el] of [...names.children].entries()) el.classList.toggle("on", i === at);
      }
      slider.style.setProperty("--fill", `${(v / (LAYERS.length - 1)) * 100}%`);
      if (v > LAYERS.length - 1.25) go.className = "primary";
    };
    const slider = h("input", {
      class: "tour-slider", type: "range", min: "0", max: String(LAYERS.length - 1), step: "0.05", value: "0", "aria-label": "からだをめくる",
      onInput: () => set(Number(slider.value)),
      // 指を離したら、近い層にそろえる
      onChange: () => {
        slider.value = String(Math.round(Number(slider.value)));
        set(Number(slider.value));
      },
    }) as HTMLInputElement;
    const go = button("次へ：心臓へ", next, false);
    show(head(2, next),
      h("h2", { class: "tour-title" }, "つまみを右へ。", h("wbr"), "からだの奥が見えてきます"),
      h("div", { class: "tour-range" }, slider, names),
      h("p", { class: "tour-now", role: "status" }, label, note),
      go);
    set(0);
  });
  await viewer.setModel(null);
  clear();

  // ---------------------------------------------------------------- 4 心臓
  const [cycle, heartData] = await Promise.all([
    loadMotionData<CardiacCycle>("cardiac-cycle"), loadMotionData<HeartData>("heart"),
    viewer.show({ systems: ["cardiovascular"], context: ["skeletal"], body: true }),
  ]);
  if (signal.aborted) return;
  const beat = { rate: Math.round(60 / cycle.period), u: 0, last: 0, on: !calm() };
  const startHeart = (tags: string[], zoom = 0.72) => {
    const heart = beatingHeart(ctx, heartData);
    const timeline = cardiacTimeline(cycle);
    const colors: Record<string, string> = {};
    for (const [id, color] of [["left-ventricle", "#d8453f"], ["right-ventricle", "#5b7fc7"], ["left-atrium", "#e58a7c"], ["right-atrium", "#86a3da"]] as const) for (const el of elementsOf(ctx, [id])) colors[el] = color;
    const vessels = new Set(heart.vessels);
    for (const id of ["superior-vena-cava", "inferior-vena-cava", "pulmonary-trunk", "right-pulmonary-artery", "left-pulmonary-artery"]) for (const el of elementsOf(ctx, [id])) if (vessels.has(el)) colors[el] = "#4a67b0";
    viewer.setStage({
      solid: [...heart.walls, ...heart.vessels], ghost: elementsOf(ctx, ["ribs", "costal-cartilages", "sternum", "thoracic-vertebrae", "clavicle"]), body: true, colors,
    });
    // 心臓は胸の中で見せる（肋骨がうすく見えるくらい引く）
    viewer.frameStage([0.12, 0.06, 1], [...heart.walls], zoom);
    viewer.setTags(tags.flatMap((id): SchematicTag[] => {
      const elements = elementsOf(ctx, [id]);
      const center = viewer.partCenter(elements);
      const at = center && viewer.nearestPoint(elements, center.map((v, k) => v + CHAMBER_SIDE[id][k]) as Vec3);
      return at ? [{ element: stageTag(termById.get(id)!.ja, "chamber"), at }] : [];
    }));
    heart.apply(cycle, beat.u);
    beat.last = 0;
    viewer.onTick = (now) => {
      const dt = beat.last ? Math.min(0.1, (now - beat.last) / 1000) : 0;
      beat.last = now;
      if (!beat.on || !dt) return;
      const before = beat.u;
      beat.u = (beat.u + (dt * beat.rate) / 60) % 1;
      heart.apply(cycle, beat.u);
      sound.cross(before, beat.u, timeline);
    };
  };
  await until<void>(signal, (next) => {
    startHeart(CHAMBERS);
    let audible = false;
    const listen = h("button", {
      class: "chip", type: "button", "aria-pressed": "false",
      onClick: () => {
        audible = !audible;
        sound.enable(audible);
        listen.setAttribute("aria-pressed", String(audible));
        listen.classList.toggle("on", audible);
        listen.textContent = audible ? "♪ 心音を止める" : "♪ 心音を聞く";
      },
    }, "♪ 心音を聞く");
    const times: number[] = [];
    const pulse = h("button", {
      class: "chip tour-pulse", type: "button",
      onClick: () => {
        const now = performance.now();
        if (times.length && now - times.at(-1)! > 2500) times.length = 0;
        times.push(now);
        // 自分でたたいたら、動きを減らす設定でも動かす
        beat.on = true;
        const found = tappedRate(times);
        if (found) {
          beat.rate = found;
          // 欄の下に隠れないよう、3Dの上に出す
          ctx.hint(`あなたの脈：1分に約${found}回`);
        } else ctx.hint(times.length < 4 ? `手首か首の脈に合わせて、あと ${4 - times.length}回` : "もう少し、脈に合わせてたたいてください");
      },
    }, "♥ 自分の脈に合わせてたたく");
    // 欄の下に隠れないよう、3Dの上に置く
    ctx.tools.replaceChildren(h("div", { class: "start-models" }, listen, pulse));
    show(head(3, next),
      h("h2", { class: "tour-title" }, "胸の中で、", h("wbr"), "心臓が動いています"),
      wordCard("left-ventricle", "向かい合って見るので、画面では右。"),
      button("3問でたしかめる", next));
  });
  sound.enable(false);
  clear();

  // ---------------------------------------------------------------- 5 たしかめる
  const learnedBefore = new Set((await db.learned.bulkGet([...TOUR_WORDS])).flatMap((item) => (item ? [item.termId] : [])));
  // ここから先は「はじめての人」として、名前・所属のあとに目的とコースを聞く（src/profile.ts の needsStart）
  if (!learnedBefore.size) await db.settings.put({ key: START_TRIAL_KEY, value: true, updatedAt: nowIso() });
  let correct = 0;
  for (const [i, question] of TOUR_QUESTIONS.entries()) {
    const term = termById.get(question.term)!;
    const started = performance.now();
    if (question.term === "left-ventricle") {
      await viewer.show({ systems: ["cardiovascular"], context: ["skeletal"], body: true });
      if (signal.aborted) return;
      startHeart([]);
    } else {
      await viewer.show(question.facet === "point" ? { systems: ["muscular"], context: ["skeletal"], body: true } : { systems: ["skeletal"], body: true });
      if (signal.aborted) return;
      if (question.facet === "point") viewer.overview();
      else {
        viewer.highlight([term.id]);
        viewKnees(0.24);
      }
    }
    const right = question.choices ? await pick(question.prompt, question.choices, term, i) : await tap(question.prompt, term, i);
    if (right) correct++;
    // 前に学んだ語なら、体験をもう一度しても復習の予定は動かさない
    if (!learnedBefore.has(term.id)) {
      await recordReview(term.id, question.facet, right ? Rating.Good : Rating.Again, { durationMs: Math.round(performance.now() - started), source: "lesson" });
    }
    viewer.onPick = null;
    if (question.term === "left-ventricle") startHeart([term.id]);
    else {
      viewer.highlight([term.id]);
      if (term.id === "patella") viewKnees(0.19);
      else viewer.focus(term.id, 2.4, true, undefined, [0.2, 0.08, 1]);
      viewer.setLabel(term.id, term.ja);
    }
    await until<void>(signal, (next) => show(head(4, undefined, count(i)),
      h("p", { class: right ? "tour-result ok" : "tour-result", role: "status" }, right ? "正解！" : "ここで覚えれば大丈夫です"),
      wordCard(term.id),
      button(i < TOUR_QUESTIONS.length - 1 ? "次の問題" : "おわる", next)));
    clear();
  }
  // 最後に学んだ語のレッスンが「続きから」になるので、TOUR_WORDS の順に時刻をずらして入れる
  const base = Date.now();
  for (const [i, id] of TOUR_WORDS.entries()) {
    await markLearned([{ termId: id, unitId: tourUnitOf(id) }], new Date(base + i).toISOString());
  }
  void navigator.storage?.persist?.().catch(() => false);

  // ---------------------------------------------------------------- おわり: 覚えた3か所を、自分の体の中に光らせる
  await viewer.show({ systems: ["skeletal", "muscular", "cardiovascular"], body: true });
  if (signal.aborted) return;
  viewer.highlight([...TOUR_WORDS], { isolate: true });
  viewer.overview();
  // 体の3か所に名前の札（左右に振り分ける。x が負は本人の右＝画面の左）
  viewer.setTags(([["left-ventricle", 0.4], ["quadriceps-femoris", -0.4], ["patella", 0.4]] as const).flatMap(([id, x]): SchematicTag[] => {
    const elements = elementsOf(ctx, [id]);
    const center = viewer.partCenter(elements);
    const at = center && viewer.nearestPoint(elements, [x, center[1], center[2] + 0.2]);
    return at ? [{ element: stageTag(termById.get(id)!.ja, "chamber"), at }] : [];
  }));
  const registered = profileComplete(await loadProfile());
  if (signal.aborted) return;
  const rest = Math.floor((terms.length - TOUR_WORDS.length) / 100) * 100;
  show(
    h("p", { class: "start-eyebrow" }, correct === TOUR_QUESTIONS.length ? "3問とも正解" : correct ? `3問のうち ${correct}問 正解` : "体験おわり"),
    h("h2", { class: "tour-title" }, "からだの3か所に、", h("wbr"), "名前がつきました"),
    h("ul", { class: "tour-words" }, ...[...TOUR_WORDS].reverse().map((id) => {
      const term = termById.get(id)!;
      return h("li", {}, h("b", {}, term.ja), h("span", { lang: "en" }, term.en));
    })),
    // 前から学んでいた語は、復習の予定を変えていない
    learnedBefore.size ? "" : h("p", { class: "tour-lead" }, "明日の「今日の復習」に、この3語が出ます。"),
    h("h3", { class: "tour-more" }, `あと ${rest.toLocaleString("ja-JP")}語あまりと、動く人体が待っています`),
    showcaseStrip(),
    registered ? h("a", { class: "primary", href: "#/" }, "今日へ") : h("a", { class: "primary", href: "#/start" }, "続ける（名前を入れる）"),
  );

  // ---------------------------------------------------------------- 部品
  function count(i: number): string {
    return `${i + 1} / ${TOUR_QUESTIONS.length}`;
  }

  /** 名前を選ぶ */
  function pick(prompt: string, choices: string[], term: Term, i: number): Promise<boolean> {
    return until<boolean>(signal, (resolve) => {
      show(head(4, () => resolve(false), count(i), "わからない"), h("h2", { class: "tour-title" }, prompt),
        h("div", { class: choices.length === 3 ? "choices tour-choices three" : "choices tour-choices" }, ...shuffle(choices).map((id) =>
          h("button", { class: "choice", type: "button", onClick: () => resolve(id === term.id) }, termById.get(id)!.ja))));
    });
  }

  /** 3Dをタップして答える。1回目で選んで青く光らせ、「これで答える」か同じ所をもう一度で決まる（回そうとして触れただけで決まらないように） */
  function tap(prompt: string, term: Term, i: number): Promise<boolean> {
    return until<boolean>(signal, (resolve) => {
      let picked: string | null = null;
      const own = new Set(ctx.index.terms[term.id].elements);
      const lead = h("p", { class: "tour-lead", role: "status" }, "3Dの筋をタップしてください。");
      const go = button("わからない", () => resolve(!!picked && own.has(picked)), false);
      viewer.onPick = (element, point) => {
        if (!element || !point) return;
        const same = picked !== null && (picked === element || (own.has(picked) && own.has(element)));
        picked = element;
        if (same) {
          resolve(own.has(element));
          return;
        }
        viewer.select({ element, point }, own.has(element) ? term.id : viewer.termsOf(element)[0] ?? null);
        lead.textContent = "青い所でよければ「これで答える」。ちがえば、別の所をタップ。";
        go.textContent = "これで答える";
        go.className = "primary";
      };
      show(head(4, undefined, count(i)), h("h2", { class: "tour-title" }, prompt), lead, go);
    });
  }
}

/** 左の脚の骨（右の脚の動きに重ならないように隠す） */
const LEFT_LEG = ["femur", "patella", "tibia", "fibula", "tarsal-bones", "metatarsals", "phalanges-foot", "sesamoid-bones-of-foot"];

/** 体験の中の語のカード: 読み・名前・英語と発音・覚えること1文だけ */
function wordCard(termId: string, note = ""): HTMLElement {
  const term = termById.get(termId)!;
  const listen = h("button", { class: "speak", type: "button", hidden: true, "aria-label": `${term.en} の発音を聞く`, onClick: () => void speak(term) }, "🔊");
  void canSpeak(term).then((ok) => (listen.hidden = !ok));
  return h("article", { class: "tour-card" },
    h("p", { class: "tour-yomi" }, term.yomi),
    h("div", { class: "tour-name" }, h("b", {}, term.ja), h("span", { lang: "en" }, term.en), listen),
    h("p", { class: "tour-point" }, `${pointOf(termId) ?? ""}${note}`));
}

/** この先に待っているもの（絵だけ。名前と所属を入れたあとは今日の「見どころ」から開ける。src/ui/showcase.ts） */
function showcaseStrip(): HTMLElement {
  const items: [string, string][] = [["heartbeat", "心臓の1拍"], ["gait", "歩く筋"], ["breathing", "呼吸"], ["conduction", "心臓の電気"], ["swallowing", "飲み込む"], ["circulation", "血液の循環"]];
  return h("ul", { class: "tour-strip", "aria-label": "動きの図鑑の一部" }, ...items.map(([id, ja]) => h("li", {},
    h("img", { src: `${import.meta.env.BASE_URL}motions/thumbs/${id}.webp`, alt: "", loading: "lazy", decoding: "async", width: "360", height: "240" }),
    h("span", {}, ja))));
}
