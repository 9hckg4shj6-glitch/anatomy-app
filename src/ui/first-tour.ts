import { pins, termById, terms } from "../content";
import { beginnerUnits, pointOf } from "../course";
import { db, markLearned, nowIso } from "../db";
import { h, until } from "../dom";
import { loadJointMotion, musclesAt, scenePose } from "../joint-motions";
import { sceneOf } from "../joint-scenes";
import { cardiacTimeline, loadMotionData, type CardiacCycle, type HeartData } from "../motions";
import { profileComplete, loadProfile, START_TRIAL_KEY } from "../profile";
import type { KineticLook, SchematicTag } from "../viewer";
import { canSpeak, speak } from "../audio";
import { pinCenter, type Vec3 } from "../landmarks";
import type { AppContext } from "./context";
import { beatingHeart, elementsOf, HeartSound } from "./motions";
import { tag as stageTag } from "../motion-models/common";

/**
 * はじめの体験「どこにある？」（#/start/tour。docs/最初の体験.md）。はじめて開いた人が、名前を入れる前に約1分で通る。
 * 機能は紹介しない。自分の体のことなのに外しやすい2つだけを、先に予想してもらってから3Dで見せる:
 * ① 心臓の場所（胸をタップ → ほぼ真ん中で打ち始める。自分の脈にも合わせられる）
 * ② 指を曲げる筋の場所（手ではなく前腕。自分のこぶしと前腕で確かめられる）
 * 出会った2語（心尖・前腕）は、最初に学んだ語になる。予想は採点せず、復習の記録にも入れない（習う前なので）。
 * 開いたときに読む別のファイル（src/ui/start.ts から import()）。発音は自動では鳴らさない
 */

/** この体験で出会う語（学んだ語に入れる順。最後の心尖の「心臓」が、次の「続きから」になる） */
export const TOUR_WORDS = ["forearm", "apex-of-heart"] as const;
type TourWord = (typeof TOUR_WORDS)[number];
/** 指を曲げる筋（3Dで見せる筋）。はじめのものに名前の札を付ける */
export const FINGER_FLEXORS = ["flexor-digitorum-superficialis", "flexor-digitorum-profundus", "flexor-pollicis-longus"];

/** 指を曲げる筋の予想の選択肢 */
export const FLEXOR_CHOICES = [
  { id: "finger", ja: "指の中" },
  { id: "palm", ja: "手のひら" },
  { id: "forearm", ja: "ひじから手首" },
] as const;

/** 初心者コースで、その語の入るレッスン（まだコースを選んでいないので） */
export const tourUnitOf = (termId: string): string => beginnerUnits.find((unit) => unit.terms.some((term) => term.id === termId))?.id ?? termById.get(termId)!.unit;

/** 心臓の左右の端と上下の端（体の座標。m。x は正が本人の左） */
export interface HeartBox { x: [number, number]; y: [number, number] }

/** 3Dの心臓の壁（2つの心房と2つの心室）の端。形から測った値 */
const HEART_BOX: HeartBox = { x: [-0.036, 0.079], y: [1.174, 1.279] };

/** 予想した点が、正面から見て心臓の中に入っているか（端に接する楕円で。四角だと、心臓の外の角も当たりになる） */
export function inHeart([x, y]: Vec3, box: HeartBox): boolean {
  const off = (v: number, [lo, hi]: [number, number]) => (v - (lo + hi) / 2) / ((hi - lo) / 2);
  return off(x, box.x) ** 2 + off(y, box.y) ** 2 <= 1;
}

/** 脈に合わせてたたいた時刻（ms）から、1分の拍の数。4回たたくまでと、間が空きすぎたときは null */
export function tappedRate(times: number[]): number | null {
  if (times.length < 4) return null;
  const gaps = times.slice(1).map((t, i) => t - times[i]).slice(-6).sort((a, b) => a - b);
  const middle = gaps.length % 2 ? gaps[(gaps.length - 1) / 2] : (gaps[gaps.length / 2 - 1] + gaps[gaps.length / 2]) / 2;
  const rate = Math.round(60000 / middle);
  return rate >= 35 && rate <= 200 ? rate : null;
}

const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
/** 握る動きの、手のひらの向き（動きの図鑑の「こぶしを握る」は下向き）。上へ向けて、前腕の筋のふくらみと指先への腱を見せる */
const PALM_UP = { forearm: 0 };
/** 奥で重なる左の腕の骨は隠す */
const LEFT_ARM = ["humerus", "radius", "ulna", "carpal-bones", "metacarpals", "phalanges-hand", "sesamoid-bones-of-hand"];

export async function firstTour(ctx: AppContext): Promise<void> {
  const { viewer, signal, panel } = ctx;
  const layout = panel.closest<HTMLElement>(".layout");
  const sound = new HeartSound();
  /** 答えを見た語（とばした場面の語は、学んだことにしない） */
  const seen = new Set<TourWord>();
  const clear = () => {
    viewer.onTick = null;
    viewer.onAim = null;
    viewer.setKinetic(null);
    viewer.setTags(null);
    viewer.restoreDeform();
    viewer.setStage(null);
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
  viewer.highlight([]);

  /** 欄の上の進み具合の点と、とばす */
  const head = (step: number, onSkip?: () => void) => h("div", { class: "tour-head" },
    h("ol", { class: "tour-dots", "aria-label": `2つのうち ${step + 1}つめ` },
      ...[0, 1].map((i) => h("li", { class: i < step ? "done" : i === step ? "on" : "", "aria-hidden": "true" }))),
    onSkip ? h("button", { class: "tour-skip", type: "button", onClick: onSkip }, "とばす") : "");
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

  // ---------------------------------------------------------------- 1 心臓はどこ？
  const askHeart = () => h("h2", { class: "tour-title" }, "心臓は、", h("wbr"), "どこにある？");
  show(head(0), askHeart(), h("p", { class: "tour-lead", role: "status" }, "3Dを読み込んでいます…"));
  const apex = pinCenter(pins["apex-of-heart"]);
  await viewer.show({ systems: ["skeletal"], body: true });
  if (signal.aborted) return;
  // 予想している間に、答えで見せる心臓を読む。次の場面の筋はそのあと
  void viewer.preload(["cardiovascular", "muscular"], signal);
  const heartFiles = Promise.all([loadMotionData<CardiacCycle>("cardiac-cycle"), loadMotionData<HeartData>("heart")]);
  heartFiles.catch(() => undefined);
  const heartBox = ctx.index.terms.heart;
  // 胸の全体（肩まで）を正面から
  const canvas = panel.ownerDocument.querySelector<HTMLElement>("#stage")!;
  const viewChest = (half: number, x = 0, covered = 0) => {
    const height = Math.max(1, canvas.clientHeight);
    const tall = half / Math.min(1, canvas.clientWidth / height);
    // covered は3Dの下の端のボタンが隠す高さ（px）。その分だけ上に映す
    const y = heartBox.center[1] + 0.03 - (covered / height) * tall;
    const distance = tall / Math.tan((17.5 * Math.PI) / 180);
    viewer.setView([[x, y, 0.05], [x, y, 0.05 + distance]]);
  };
  viewChest(0.24);
  const sides = (): SchematicTag[] => ([["本人の右", -0.2], ["本人の左", 0.2]] as const).map(([ja, x]) => ({ element: stageTag(ja, "note"), at: [x, heartBox.center[1] + 0.21, 0.05] as Vec3 }));
  viewer.setTags(sides());
  const guess = await until<Vec3 | null | "skip">(signal, (answer) => {
    viewer.onAim = { z: heartBox.center[2], at: answer };
    show(head(0, () => answer("skip")),
      askHeart(),
      h("p", { class: "tour-lead" }, "自分の胸に手を当ててから、3Dの胸の同じ所をタップしてください。"),
      button("わからない", () => answer(null), false));
  });
  viewer.onAim = null;

  if (guess !== "skip") {
    seen.add("apex-of-heart");
    const mark = (): SchematicTag[] => (guess ? [{ element: stageTag("あなたの予想", "tracer"), at: guess }] : []);
    viewer.setTags(mark());
    show(head(0), askHeart(), h("p", { class: "tour-lead", role: "status" }, "答えの心臓を読み込んでいます…"));
    const [[cycle, heartData]] = await Promise.all([heartFiles, viewer.show({ systems: ["cardiovascular"], context: ["skeletal"], body: true })]);
    if (signal.aborted) return;
    await until<void>(signal, (next) => {
      const beat = { rate: Math.round(60 / cycle.period), u: 0, last: 0, on: !calm() };
      const heart = beatingHeart(ctx, heartData);
      const timeline = cardiacTimeline(cycle);
      const colors: Record<string, string> = {};
      for (const [id, color] of [["left-ventricle", "#d8453f"], ["right-ventricle", "#5b7fc7"], ["left-atrium", "#e58a7c"], ["right-atrium", "#86a3da"]] as const) for (const el of elementsOf(ctx, [id])) colors[el] = color;
      const vessels = new Set(heart.vessels);
      for (const id of ["superior-vena-cava", "inferior-vena-cava", "pulmonary-trunk", "right-pulmonary-artery", "left-pulmonary-artery"]) for (const el of elementsOf(ctx, [id])) if (vessels.has(el)) colors[el] = "#4a67b0";
      viewer.setStage({
        solid: [...heart.walls, ...heart.vessels], ghost: elementsOf(ctx, ["ribs", "costal-cartilages", "sternum", "thoracic-vertebrae", "clavicle"]), body: true, colors,
      });
      viewer.setTags([...mark(), { element: stageTag("心尖", "chamber"), at: apex }]);
      heart.apply(cycle, 0);
      viewer.onTick = (now) => {
        const dt = beat.last ? Math.min(0.1, (now - beat.last) / 1000) : 0;
        beat.last = now;
        if (!beat.on || !dt) return;
        const before = beat.u;
        beat.u = (beat.u + (dt * beat.rate) / 60) % 1;
        heart.apply(cycle, beat.u);
        sound.cross(before, beat.u, timeline);
      };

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
      const chips = h("div", { class: "start-models" }, listen, pulse);
      ctx.tools.replaceChildren(chips);
      // 予想の印も心臓も入るくらいに、少しだけ寄る
      viewChest(0.15, 0.015, Math.max(0, canvas.getBoundingClientRect().bottom - chips.getBoundingClientRect().top));
      show(head(0),
        h("h2", { class: "tour-title" }, guess && inHeart(guess, HEART_BOX) ? "そのとおり。" : guess ? "じつは、" : "ここです。", h("wbr"), "胸のほぼ真ん中です"),
        wordCard("apex-of-heart", `${pointOf("apex-of-heart")}だから、心臓は左にあるように感じます。`),
        button("次へ：もう1つ", next));
    });
    sound.enable(false);
  }
  clear();

  // ---------------------------------------------------------------- 2 指を曲げる筋はどこ？
  const askFist = () => h("h2", { class: "tour-title" }, "指を曲げる筋は、", h("wbr"), "どこにある？");
  show(head(1), askFist(), h("p", { class: "tour-lead", role: "status" }, "3Dを読み込んでいます…"));
  const [grip] = await Promise.all([loadJointMotion("grip"), viewer.show({ systems: ["skeletal"] })]);
  if (signal.aborted) return;
  await until<void>(signal, (next) => {
    const scene = sceneOf("grip");
    const angles = (u: number) => ({ ...scenePose(grip, scene, u), ...PALM_UP });
    const start = angles(0);
    viewer.setKineticStyle("flesh");
    viewer.setKinetic({
      joints: Object.keys(start), muscles: FINGER_FLEXORS, hideLeft: LEFT_ARM, focus: [...grip.moving, "wrist-flex"], props: scene.props, start: { angles: start, lean: 0 },
    });
    const squeeze = grip.spans.find((span) => span.key === "squeeze")!;
    const poses = [0, squeeze.from].map((u) => ({ angles: angles(u), lean: 0 }));
    viewer.frameKinetic([-1, 1.1, 0.3], poses, 1.05);
    const peak = new Map(FINGER_FLEXORS.map((id) => [id, Math.max(0.01, ...grip.muscles.filter((m) => m.term === id).flatMap((m) => m.act))]));
    const nameTag: SchematicTag = { element: stageTag(termById.get(FINGER_FLEXORS[0])!.ja, "chamber"), at: [0, 0, 0] };
    let revealed = false;
    const pose = (u: number) => {
      const now = new Map(musclesAt(grip, u).map((m) => [m.term, m.act]));
      viewer.poseKinetic(angles(u), Object.fromEntries(FINGER_FLEXORS.map((id): [string, KineticLook] => {
        const level = Math.min(1, (now.get(id) ?? 0) / peak.get(id)!);
        return [id, { color: "#ff4a3a", width: 0.003, opacity: revealed ? 1 : 0, level: Math.max(0.05, level) }];
      })));
      const belly = revealed && viewer.kineticPoint(FINGER_FLEXORS[0]);
      // 札は筋の少し上に（筋と腱を隠さない）
      if (belly) nameTag.at = [belly[0], belly[1] + 0.045, belly[2]];
    };
    let t0 = 0;
    // 動きを減らす設定では、握った形で止めておく
    if (calm()) pose(squeeze.from);
    else {
      pose(0);
      viewer.onTick = (now) => {
        t0 ||= now;
        pose(((now - t0) / 1000 / grip.period) % 1);
      };
    }
    const reveal = (choice: (typeof FLEXOR_CHOICES)[number]["id"] | null) => {
      revealed = true;
      seen.add("forearm");
      if (calm()) pose(squeeze.from);
      viewer.setTags([nameTag]);
      show(head(1),
        h("h2", { class: "tour-title" }, choice === "forearm" ? "そのとおり。" : "じつは、", h("wbr"), "手ではなく前腕です"),
        wordCard("forearm", "ひじから手首まで。ここの筋が、長い腱で指先を引く。"),
        h("p", { class: "tour-lead" }, "前腕をつかんでこぶしを握ると、かたくなります。"),
        button("おわる", next));
    };
    show(head(1, next),
      askFist(),
      h("p", { class: "tour-lead" }, "自分の手を、握って開いてみてください。力を出しているのは？"),
      h("div", { class: "tour-choices" }, ...FLEXOR_CHOICES.map(({ id, ja }) => h("button", { class: "choice", type: "button", onClick: () => reveal(id) }, ja))),
      button("わからない", () => reveal(null), false));
  });
  clear();

  // ---------------------------------------------------------------- おわり
  const count = await db.learned.count();
  const before = new Set((await db.learned.bulkGet([...TOUR_WORDS])).flatMap((item) => (item ? [item.termId] : [])));
  // ここから先は「はじめての人」として、名前・所属のあとに目的とコースを聞く（src/profile.ts の needsStart）
  if (!count) await db.settings.put({ key: START_TRIAL_KEY, value: true, updatedAt: nowIso() });
  // 最後に学んだ語のレッスンが「続きから」になるので、TOUR_WORDS の順に時刻をずらして入れる
  const words = TOUR_WORDS.filter((id) => seen.has(id));
  const base = Date.now();
  for (const [i, id] of words.entries()) await markLearned([{ termId: id, unitId: tourUnitOf(id) }], new Date(base + i).toISOString());
  void navigator.storage?.persist?.().catch(() => false);
  const registered = profileComplete(await loadProfile());
  if (signal.aborted) return;
  // 2つともとばしたら、まとめるものが無い
  if (!words.length) {
    location.hash = registered ? "#/" : "#/start";
    return;
  }
  // 出会った所を、自分の体の中に光らせる
  await viewer.show({ systems: ["skeletal", "muscular", "cardiovascular"], body: true });
  if (signal.aborted) return;
  viewer.highlight([...(seen.has("forearm") ? FINGER_FLEXORS : []), ...(seen.has("apex-of-heart") ? ["heart"] : [])], { isolate: true });
  viewer.overview();
  const forearmAt = viewer.partCenter(elementsOf(ctx, [FINGER_FLEXORS[0]]).filter((el) => (viewer.partCenter([el])?.[0] ?? 0) < 0));
  viewer.setTags(words.flatMap((id): SchematicTag[] => {
    const at = id === "forearm" ? forearmAt : apex;
    return at ? [{ element: stageTag(termById.get(id)!.ja, "chamber"), at }] : [];
  }));
  const rest = Math.floor((terms.length - words.length) / 100) * 100;
  show(
    h("h2", { class: "tour-title" }, `からだの${words.length}か所に、`, h("wbr"), "名前がつきました"),
    h("ul", { class: "tour-words" }, ...[...words].reverse().map((id) => {
      const term = termById.get(id)!;
      return h("li", {}, h("b", {}, term.ja), h("span", { lang: "en" }, term.en));
    })),
    h("p", { class: "tour-lead" }, `こうして、からだの名前と場所を1つずつ覚えていきます（収録 ${rest.toLocaleString("ja-JP")}語あまり）。`,
      // 前から学んでいた語は、復習の予定を変えていない
      before.size ? "" : `明日の「今日の復習」に、この${words.length}語が出ます。`),
    registered ? h("a", { class: "primary", href: "#/" }, "今日へ") : h("a", { class: "primary", href: "#/start" }, "続ける（名前を入れる）"),
  );
}

/** 体験の中の語のカード: 読み・名前・英語と発音・1〜2文だけ */
function wordCard(termId: string, text: string): HTMLElement {
  const term = termById.get(termId)!;
  const listen = h("button", { class: "speak", type: "button", hidden: true, "aria-label": `${term.en} の発音を聞く`, onClick: () => void speak(term) }, "🔊");
  void canSpeak(term).then((ok) => (listen.hidden = !ok));
  return h("article", { class: "tour-card" },
    h("p", { class: "tour-yomi" }, term.yomi),
    h("div", { class: "tour-name" }, h("b", {}, term.ja), h("span", { lang: "en" }, term.en), listen),
    h("p", { class: "tour-point" }, text));
}
