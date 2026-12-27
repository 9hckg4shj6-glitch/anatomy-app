import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { db, nowIso } from "../db";
import { h } from "../dom";
import { EMBRYO_GLB, EMBRYO_UNIT } from "../embryo-file";
import { EMBRYO_QUIZ, EMBRYO_STAGES, meanLength, type EmbryoRecord, type EmbryoStage } from "../embryo-stages";
import type { Vec3 } from "../landmarks";
import { tag } from "../motion-models/common";
import type { AppContext } from "./context";

/**
 * 胚の3D（#/embryo・#/embryo/<段階>）: 受精から4〜8週の本物の胚の形を、つまみで順に見る（docs/使えそうな素材とUI.md の⑤）。
 * 大きさは「同じ大きさで」（形の違いを見る）と「本当の大きさの比で」（育ち方を見る）。どちらも目盛りの棒を添える。
 * #/embryo/quiz は、名前と長さを隠して「第何週？」を当てる問い（全部の段階を1回ずつ）
 */
const SKIN = "#dba98d";
/** 「同じ大きさで」のときの、最大長の3Dでの長さ（いちばん大きい段階にそろえる） */
const SAME = meanLength(EMBRYO_STAGES.at(-1)!) * EMBRYO_UNIT;
const LEFT: Vec3 = [1, 0.05, 0.12];
const VIEWS: [string, Vec3][] = [["左から", LEFT], ["前から", [0.05, 0.05, 1]], ["右から", [-1, 0.05, 0.12]], ["後ろから", [0.05, 0.05, -1]]];

let loading: Promise<THREE.Group> | null = null;
function loadEmbryos(): Promise<THREE.Group> {
  loading ??= new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(`${import.meta.env.BASE_URL}${EMBRYO_GLB}`)
    .then((gltf) => gltf.scene)
    .catch((error) => {
      loading = null;
      throw error;
    });
  return loading;
}

export async function embryoScreen(ctx: AppContext, arg: string): Promise<void> {
  const { viewer, panel } = ctx;
  ctx.hint("");
  viewer.highlight([]);
  viewer.setStage({ solid: [] });
  panel.replaceChildren(h("p", { class: "muted" }, "胚の3Dを読み込んでいます…"));
  const source = await loadEmbryos();
  if (ctx.signal.aborted) return;
  const quiz = arg === "quiz";
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;

  // ---------------------------------------------------------------- 3D
  const root = new THREE.Group();
  const holders = EMBRYO_STAGES.map((item) => {
    const holder = new THREE.Group();
    const node = source.getObjectByName(`stage-${item.stage}`)!.clone(true);
    node.traverse((child) => {
      const mesh = child as THREE.Mesh;
      // 頂点の色（くぼみの暗さ）で指の間・まぶたのひだを見えるようにする。標本は切り口が開いているので裏も描く
      if (mesh.isMesh) mesh.material = new THREE.MeshPhysicalMaterial({ color: SKIN, vertexColors: true, roughness: 0.55, clearcoat: 0.25, clearcoatRoughness: 0.5, side: THREE.DoubleSide });
    });
    holder.add(node);
    holder.visible = false;
    root.add(holder);
    return holder;
  });
  // 目盛りの棒（長さは mm から）。両端に短い縦の線
  const bar = new THREE.Group();
  const barMaterial = new THREE.MeshBasicMaterial({ color: "#faf7f1" });
  const rod = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), barMaterial);
  const ends = [-1, 1].map(() => new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), barMaterial.clone()));
  bar.add(rod, ...ends);
  root.add(bar);
  // 映す範囲（見えない箱）: 段階を替えてもカメラが動かないよう、いつも同じ大きさの箱に合わせる
  const frame = new THREE.Mesh(new THREE.BoxGeometry(SAME * 0.62, SAME * 1.12, SAME * 0.62), new THREE.MeshBasicMaterial());
  frame.visible = false;
  root.add(frame);
  viewer.setSchematic(root);
  ctx.signal.addEventListener("abort", () => {
    viewer.onTick = null;
    viewer.setTags(null);
    viewer.setSchematic(null);
    viewer.setStage(null);
    viewer.setFrameInset(0);
  }, { once: true });

  let index = Math.max(0, EMBRYO_STAGES.findIndex((item) => String(item.stage) === arg));
  let real = false;
  let row = false;
  let view = 0;
  let playing = false;
  let timer = 0;

  const scaleOf = (item: EmbryoStage) => (real || row ? 1 : SAME / (meanLength(item) * EMBRYO_UNIT));
  const lengthText = (item: EmbryoStage) => `${item.length[0]}〜${item.length[1]}mm`;
  /** 目盛りの棒を置く（mm の長さ・3Dの中の倍率・下の高さ） */
  const setBar = (mm: number, scale: number, y: number): Vec3 => {
    const length = mm * EMBRYO_UNIT * scale;
    const thick = SAME * 0.007;
    // どの向きから見ても読めるよう、棒はカメラの向き（左・前など）に合わせて寝かせる
    const across = Math.abs(VIEWS[view][1][0]) > 0.5;
    const size = (long: number, tall: number): Vec3 => (across ? [thick, tall, long] : [long, tall, thick]);
    rod.scale.set(...size(length, thick));
    ends.forEach((end, k) => {
      end.scale.set(...size(thick, thick * 5));
      const at = (k ? 1 : -1) * length / 2;
      end.position.set(across ? 0 : at, 0, across ? at : 0);
    });
    bar.position.set(0, y, 0);
    return [0, y - SAME * 0.07, 0];
  };

  /** 今の段階を3Dに出す。大きさは前の段階から滑らかに変える */
  let shown = -1;
  const show = (animate = true) => {
    const item = EMBRYO_STAGES[index];
    const target = scaleOf(item);
    const tags: { element: HTMLElement; at: Vec3; callout?: boolean; rank?: number }[] = [];
    if (row) {
      // 左から見て、若い順に左から右へ（左から見ると画面の右は体の後ろ＝z の小さい方）
      let z = 0;
      const gap = SAME * 0.07;
      const widths = EMBRYO_STAGES.map((_, i) => new THREE.Box3().setFromObject(holders[i].children[0]).getSize(new THREE.Vector3()).z / holders[i].scale.z);
      const total = widths.reduce((sum, w) => sum + w + gap, -gap);
      z = total / 2;
      holders.forEach((holder, i) => {
        holder.visible = true;
        holder.scale.setScalar(1);
        const tall = meanLength(EMBRYO_STAGES[i]) * EMBRYO_UNIT;
        holder.position.set(0, (tall - SAME) / 2, z - widths[i] / 2);
        tags.push({ element: tag(EMBRYO_STAGES[i].week.replace("の終わり", "末"), i === index ? "tracer" : "note"), at: [0, tall - SAME / 2 + SAME * 0.06 + (i % 2) * SAME * 0.07, z - widths[i] / 2] });
        z -= widths[i] + gap;
      });
      view = 0;
      frame.geometry.dispose();
      frame.geometry = new THREE.BoxGeometry(0.01, SAME * 1.1, total);
      tags.push({ element: tag("5mm", "note"), at: setBar(5, 1, -SAME / 2 - SAME * 0.08) });
    } else {
      holders.forEach((holder, i) => {
        holder.visible = i === index;
        holder.position.set(0, 0, 0);
      });
      frame.geometry.dispose();
      frame.geometry = new THREE.BoxGeometry(SAME * 0.62, SAME * 1.12, SAME * 0.62);
      const mm = real ? 5 : meanLength(item) > 12 ? 5 : 1;
      const y = -SAME / 2 - SAME * 0.09;
      tags.push({ element: tag(quiz ? "" : `${mm}mm`, "note"), at: setBar(mm, target, y) });
      bar.visible = !quiz;
      // 名前は形の横に並べて線で結ぶ（眼や指の上に重ねない）。本当の大きさの比では、小さい胚が名前で隠れるので出さない
      if (!quiz && !real) for (const mark of item.marks) tags.push({ element: tag(mark.ja, "note"), at: mark.at.map((v) => v * target) as Vec3, callout: true });
      if (quiz) tags.length = 0;
    }
    if (row) bar.visible = true;
    viewer.setTags(tags.map((item) => ({ ...item, object: root })));
    const holder = holders[index];
    const from = shown >= 0 && !row && real ? (meanLength(EMBRYO_STAGES[shown]) / meanLength(item)) : 1;
    shown = index;
    if (row) return;
    if (!animate || reduced || from === 1) {
      holder.scale.setScalar(target);
      viewer.onTick = null;
      viewer.deformed();
      return;
    }
    let start = 0;
    viewer.onTick = (now) => {
      start ||= now;
      const t = Math.min(1, (now - start) / 600);
      holder.scale.setScalar(target * (from + (1 - from) * (1 - (1 - t) ** 3)));
      viewer.deformed();
      if (t === 1) viewer.onTick = null;
    };
  };
  const aim = () => {
    // 並べたときは横に広く使うので、右上の向きの目印は隠す（画面を移ると main.ts が戻す）
    viewer.hideCompass(row);
    viewer.frameSchematic(VIEWS[view][1], row ? 0.95 : 1, frame);
  };

  // ---------------------------------------------------------------- 欄
  const stopPlay = () => {
    playing = false;
    clearTimeout(timer);
  };
  ctx.signal.addEventListener("abort", stopPlay, { once: true });
  const go = (i: number) => {
    index = Math.min(EMBRYO_STAGES.length - 1, Math.max(0, i));
    history.replaceState(null, "", `#/embryo/${EMBRYO_STAGES[index].stage}`);
    show();
    render();
  };
  const play = () => {
    if (playing) {
      stopPlay();
      render();
      return;
    }
    playing = true;
    if (row) {
      row = false;
      aim();
    }
    if (index === EMBRYO_STAGES.length - 1) index = -1;
    const step = () => {
      go(index + 1);
      if (index === EMBRYO_STAGES.length - 1) {
        playing = false;
        render();
      } else timer = window.setTimeout(step, 2600);
    };
    step();
  };

  const slider = h("input", { type: "range", class: "embryo-range", min: "0", max: String(EMBRYO_STAGES.length - 1), step: "1", "aria-label": "胚の時期" }) as HTMLInputElement;
  slider.addEventListener("input", () => {
    stopPlay();
    go(Number(slider.value));
  });
  const ticks = h("div", { class: "embryo-ticks" }, ...EMBRYO_STAGES.map((item, i) => h("button", {
    type: "button", onClick: () => {
      stopPlay();
      go(i);
    },
  }, item.week.replace("第", "").replace("の終わり", "末"))));
  const body = h("div", {});
  const render = () => {
    const item = EMBRYO_STAGES[index];
    slider.value = String(index);
    slider.setAttribute("aria-valuetext", `受精から${item.week}`);
    [...ticks.children].forEach((button, i) => button.classList.toggle("on", i === index));
    const chip = (label: string, on: boolean, click: () => void) => h("button", { class: on ? "chip on" : "chip", type: "button", "aria-pressed": String(on), onClick: click }, label);
    body.replaceChildren(
      h("div", { class: "embryo-now" },
        h("p", { class: "embryo-week" }, `受精から${item.week}`, h("small", {}, `（${item.days}）`)),
        h("p", { class: "embryo-size" }, "長さ ", h("b", {}, lengthText(item)), h("small", {}, `　Carnegie 段階${item.stage}`)),
        h("p", { class: "prompt" }, item.title),
        h("p", {}, item.lead)),
      h("div", { class: "nav-row" },
        h("button", { class: "primary", type: "button", onClick: play }, playing ? "❚❚ 止める" : "▶ 順に見る"),
        h("a", { class: "ghost-button", href: "#/embryo/quiz" }, "第何週か当てる")),
      h("h3", {}, "見せ方"),
      h("div", { class: "chip-list" },
        chip("同じ大きさで", !real && !row, () => { real = false; row = false; show(false); aim(); render(); }),
        chip("本当の大きさの比で", real && !row, () => { real = true; row = false; show(false); aim(); render(); }),
        chip("6つを並べる", row, () => { stopPlay(); row = true; view = 0; show(false); aim(); render(); })),
      row ? "" : h("div", { class: "chip-list" }, ...VIEWS.map(([label], i) => chip(label, view === i, () => { view = i; show(false); aim(); render(); }))),
      h("h3", {}, "この時期に見えるもの"),
      h("dl", { class: "embryo-marks" }, ...item.marks.flatMap((mark) => [
        h("dt", {}, mark.ja, h("span", { class: "en", lang: "en" }, mark.en)), h("dd", {}, mark.note)])),
      h("h3", {}, "中では何が起きているか（発生の平面図）"),
      h("ul", { class: "embryo-plates" }, ...item.plates.map(([id, title]) => h("li", {}, h("a", { href: `#/organs/development/${id}` }, `${title} ›`)))),
      h("p", { class: "muted" }, "6つは別々の標本で、1人が育つ様子ではありません。大きさはその段階の標準の長さに合わせました。日数の見積もりは資料で数日違います。妊娠週数（最終月経から）は、これより約2週大きくなります。"),
      h("p", { class: "plate-credit muted" }, "形: ",
        h("a", { href: `https://3d.nih.gov/entries/${ENTRY[item.stage]}`, target: "_blank", rel: "noopener" }, `NIH 3D「Carnegie Human Embryo Stage ${item.stage}」`),
        "（", h("a", { href: "https://creativecommons.org/licenses/by/4.0/", target: "_blank", rel: "noopener" }, "CC BY"), "）。カーネギー発生学コレクションの標本から。向きと大きさをそろえ、軽くした。"),
    );
  };

  // ---------------------------------------------------------------- 週を当てる
  if (quiz) {
    await quizScreen(ctx, { set: (i) => { index = i; show(false); }, aim: (i) => { view = i; aim(); } });
    return;
  }
  panel.replaceChildren(
    h("h2", {}, "胚の育ち（受精から4〜8週）"),
    h("div", { class: "embryo-slider" }, slider, ticks),
    body,
  );
  show(false);
  aim();
  render();
}

const ENTRY: Record<number, string> = { 12: "3DPX-016955", 14: "3DPX-016954", 16: "3DPX-016953", 18: "3DPX-016952", 20: "3DPX-016951", 23: "3DPX-016950" };

/** 名前と長さを隠した胚を見て、第何週かを3つから選ぶ（6問。どの段階も1回ずつ、大きさは同じにして形だけで答える） */
async function quizScreen(ctx: AppContext, stage: { set: (i: number) => void; aim: (view: number) => void }): Promise<void> {
  const { panel } = ctx;
  const order = EMBRYO_STAGES.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const results: boolean[] = [];
  let at = 0;
  /** 欄を入れ替えて上へ戻す（スマホでは前の問いの下の方が見えたままになる） */
  const fill = (...nodes: (Node | string)[]) => {
    panel.replaceChildren(...nodes);
    panel.scrollTop = 0;
    window.scrollTo({ top: 0 });
  };
  /** 答えの前後の時期から選ぶ（遠い時期は形が違いすぎて問いにならない） */
  const choicesOf = (answer: number) => {
    const first = Math.min(Math.max(0, answer - Math.floor(Math.random() * 3)), EMBRYO_STAGES.length - 3);
    return [first, first + 1, first + 2];
  };
  const ask = () => {
    const answer = order[at];
    stage.set(answer);
    stage.aim(0);
    const buttons = choicesOf(answer).map((i) => h("button", { class: "choice", type: "button", onClick: () => reply(i) }, `${EMBRYO_STAGES[i].week}（${EMBRYO_STAGES[i].days}）`));
    fill(
      h("p", { class: "prompt" }, h("span", { class: "muted" }, `${at + 1} / ${order.length}　`), "この胚は、受精から第何週ごろ？"),
      h("div", { class: "choices" }, ...buttons),
      h("p", { class: "muted" }, "3Dを回して見てかまいません。大きさはどれも同じにしてあります。"));
  };
  const reply = (picked: number) => {
    const answer = order[at];
    const ok = picked === answer;
    results.push(ok);
    const item = EMBRYO_STAGES[answer];
    fill(
      h("p", { class: "muted" }, `${at + 1} / ${order.length}`),
      h("p", { class: ok ? "motion-check-ok" : "motion-check-ng" }, ok ? `✓ 正解：${item.week}（${item.days}）` : `✕ 選んだのは${EMBRYO_STAGES[picked].week}。正しくは${item.week}（${item.days}）`),
      h("p", {}, h("b", {}, "決め手："), item.clue),
      ok ? "" : h("p", { class: "muted" }, `${EMBRYO_STAGES[picked].week}なら：${EMBRYO_STAGES[picked].clue}`),
      h("div", { class: "nav-row" }, h("button", {
        class: "primary", type: "button", onClick: () => {
          at++;
          if (at < order.length) ask();
          else void finish();
        },
      }, at + 1 < order.length ? "次へ ›" : "結果を見る")));
  };
  const finish = async () => {
    const right = results.filter(Boolean).length;
    const before = (await db.settings.get(EMBRYO_QUIZ))?.value as EmbryoRecord | undefined;
    const record: EmbryoRecord = { best: Math.max(right, before?.best ?? 0), last: right, at: nowIso() };
    await db.settings.put({ key: EMBRYO_QUIZ, value: record, updatedAt: nowIso() });
    if (ctx.signal.aborted) return;
    fill(
      h("p", { class: "prompt" }, h("b", {}, `${order.length}問中 ${right}問 正解`), right === order.length ? "　全問正解です。" : ""),
      h("ol", { class: "sf-results" }, ...order.map((i, k) => h("li", { class: results[k] ? "ok" : "ng" }, h("b", {}, results[k] ? "✓ " : "✕ "), EMBRYO_STAGES[i].week, h("span", { class: "muted" }, `　${EMBRYO_STAGES[i].title}`)))),
      h("div", { class: "nav-row" },
        h("button", { class: "primary", type: "button", onClick: () => void quizScreen(ctx, stage) }, "もう一度"),
        h("a", { class: "ghost-button", href: "#/embryo" }, "胚の育ちに戻る")));
  };
  ask();
}
