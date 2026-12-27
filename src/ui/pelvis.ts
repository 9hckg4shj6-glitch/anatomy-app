import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { termById } from "../content";
import { db, nowIso } from "../db";
import { h } from "../dom";
import type { Vec3 } from "../landmarks";
import { clear, marker, tag, tube } from "../motion-models/common";
import { measureOf, PELVIS_POINTS, PELVIS_QUIZ, PELVIS_QUIZ_POINTS, PELVIS_VIEWS, pelvisPointById, SEXES, type PelvisLine, type PelvisRecord, type PelvisView, type Sex } from "../pelvis";
import { PELVIS_GLB, PELVIS_UNIT } from "../pelvis-file";
import type { AppContext } from "./context";

/**
 * 男女の骨盤をくらべる（#/pelvis・#/pelvis/<見る所>・#/pelvis/quiz。docs/使えそうな素材とUI.md の④）。
 * 同じやり方で撮った男性1人・女性1人の CT の骨を、並べる・重ねる・1つずつの3通りで見せ、見くらべる所に線を引く
 */
const BONE = "#e6dac0";
const LINE = "#ffd23f";
/** 1つの骨盤が入る箱（mm。幅・高さ・奥行き） */
const BOX: Vec3 = [300, 225, 215];
const GAP = 14;

type Mode = "pair" | "over" | Sex;

let loading: Promise<THREE.Group> | null = null;
function loadPelvis(): Promise<THREE.Group> {
  loading ??= new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(`${import.meta.env.BASE_URL}${PELVIS_GLB}`)
    .then((gltf) => gltf.scene)
    .catch((error) => {
      loading = null;
      throw error;
    });
  return loading;
}

interface PelvisStage {
  show: (options: { mode: Mode; view: PelvisView; line: PelvisLine | null; names: boolean; aim?: boolean }) => void;
}

async function pelvisStage(ctx: AppContext): Promise<PelvisStage | null> {
  const { viewer } = ctx;
  const source = await loadPelvis();
  if (ctx.signal.aborted) return null;
  const root = new THREE.Group();
  const bones = new THREE.MeshPhysicalMaterial({ color: BONE, vertexColors: true, roughness: 0.62, clearcoat: 0.12, clearcoatRoughness: 0.6 });
  const shell = clear(SEXES.m.color, 0.42, { side: THREE.FrontSide });
  const holders = Object.fromEntries((["m", "f"] as Sex[]).map((sex) => {
    const holder = new THREE.Group();
    const node = source.getObjectByName(sex)!.clone(true);
    const lines = new THREE.Group();
    holder.add(node, lines);
    root.add(holder);
    return [sex, { holder, node, lines }];
  })) as Record<Sex, { holder: THREE.Group; node: THREE.Object3D; lines: THREE.Group }>;
  const frame = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
  frame.visible = false;
  root.add(frame);
  viewer.setSchematic(root);
  ctx.signal.addEventListener("abort", () => {
    viewer.setTags(null);
    viewer.setSchematic(null);
    viewer.setStage(null);
  }, { once: true });

  const paint = (sex: Sex, material: THREE.Material, order: number) => holders[sex].node.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.material = material;
    mesh.renderOrder = order;
  });
  /** 見くらべる所の線。返すのは値の札を置く点 */
  const draw = (sex: Sex, line: PelvisLine, color: string): Vec3 => {
    const group = holders[sex].lines;
    const m = measureOf(sex).marks;
    const material = marker(color);
    const radius = 1.3 * PELVIS_UNIT;
    const add = (points: Vec3[], closed = false) => {
      const geometry = closed
        ? new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)), true, "centripetal"), 160, radius, 8, true)
        : tube(points, radius, 24, 8);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.renderOrder = 20;
      group.add(mesh);
      if (closed) return;
      for (const end of [points[0], points.at(-1)!]) {
        const ball = new THREE.Mesh(new THREE.SphereGeometry(radius * 1.9, 14, 10), material);
        ball.position.set(...end);
        ball.renderOrder = 20;
        group.add(ball);
      }
    };
    const middle = (a: Vec3, b: Vec3): Vec3 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
    if (line === "subpubic") {
      add([m.rami[0], m.apex]);
      add([m.apex, m.rami[1]]);
      const low = middle(m.rami[0], m.rami[1]);
      return [low[0], low[1] - 22 * PELVIS_UNIT, low[2]];
    }
    if (line === "inlet") {
      add(m.inlet, true);
      add([m.sides[0], m.sides[1]]);
      add([m.top, m.promontory]);
      // 値は横の径。くぼみの形を隠さないよう、恥骨の下に置く
      return [0, m.apex[1] - 46 * PELVIS_UNIT, m.apex[2]];
    }
    if (line === "spines") {
      add([m.spines[0], m.spines[1]]);
      const mid = middle(m.spines[0], m.spines[1]);
      return [mid[0], mid[1], mid[2] - 38 * PELVIS_UNIT]; // 下から見て線のすぐ下
    }
    if (line === "sacrum") {
      add([m.promontory, m.tail]);
      const mid = middle(m.promontory, m.tail);
      return [mid[0] + 34 * PELVIS_UNIT, mid[1], mid[2]]; // 線の横
    }
    add([m.notch[0], m.notch[1]]);
    add([m.notch[1], m.notch[2]]);
    const mouth = middle(m.notch[0], m.notch[2]);
    return [mouth[0], mouth[1], mouth[2] - 16 * PELVIS_UNIT];
  };

  return {
    show: ({ mode, view, line, names, aim = true }) => {
      const from = PELVIS_VIEWS[view].from;
      // 画面の右の向き（並べるときに、この向きへ左右に離す）
      const right = new THREE.Vector3(0, 1, 0).cross(new THREE.Vector3(...from)).normalize();
      const wide = (view === "left" ? BOX[2] : BOX[0]) + GAP;
      const tags: { element: HTMLElement; at: Vec3; object: THREE.Object3D; callout?: boolean }[] = [];
      paint("m", mode === "over" ? shell : bones, mode === "over" ? 5 : 0);
      paint("f", bones, 0);
      for (const sex of ["m", "f"] as Sex[]) {
        const { holder, lines } = holders[sex];
        for (const child of [...lines.children]) (child as THREE.Mesh).geometry.dispose();
        lines.clear();
        holder.visible = mode === "pair" || mode === "over" || mode === sex;
        const shift = mode === "pair" ? (sex === "m" ? -1 : 1) * (wide / 2) * PELVIS_UNIT : 0;
        holder.position.copy(right).multiplyScalar(shift);
        if (!holder.visible) continue;
        const point = line ? pelvisPointById.get(line)! : null;
        if (point) {
          const at = draw(sex, point.id, mode === "over" ? SEXES[sex].color : LINE);
          if (names && mode !== "over") tags.push({ element: tag(point.value(measureOf(sex)), "note measure"), at, object: holder });
        }
        if (names && mode !== "over") {
          const label = tag(SEXES[sex].ja, "note");
          label.style.borderColor = SEXES[sex].color;
          // 名前は骨盤の上（下から見るときは画面の上にくる前の側）。下は角度の札が使う
          const at: Vec3 = view === "below" ? [0, 0, BOX[2] * 0.5 * PELVIS_UNIT] : [0, BOX[1] * 0.56 * PELVIS_UNIT, 0];
          tags.push({ element: label, at, object: holder });
        }
      }
      viewer.setTags(tags);
      const span = mode === "pair" ? wide * 2 - GAP : wide - GAP;
      const side = view === "left";
      frame.scale.set((side ? 20 : span) * PELVIS_UNIT, BOX[1] * 1.2 * PELVIS_UNIT, (side ? span : view === "below" ? BOX[2] : 20) * PELVIS_UNIT);
      viewer.deformed();
      viewer.hideCompass(mode === "pair");
      if (aim) viewer.frameSchematic(from, mode === "pair" ? 1.02 : 1, frame);
    },
  };
}

export async function pelvisScreen(ctx: AppContext, arg: string): Promise<void> {
  const { viewer, panel } = ctx;
  ctx.hint("");
  viewer.highlight([]);
  viewer.setStage({ solid: [] });
  panel.replaceChildren(h("p", { class: "muted" }, "骨盤の3Dを読み込んでいます…"));
  const stage = await pelvisStage(ctx);
  if (!stage) return;
  if (arg === "quiz") {
    quiz(ctx, stage);
    return;
  }

  let point = pelvisPointById.get(arg as PelvisLine) ?? PELVIS_POINTS[0];
  let mode: Mode = "pair";
  let view: PelvisView = point.view;
  let line = true;
  const update = (aim = true) => {
    stage.show({ mode, view, line: line ? point.id : null, names: true, aim });
    render();
  };
  const chip = (label: string, on: boolean, click: () => void) => h("button", { class: on ? "chip on" : "chip", type: "button", "aria-pressed": String(on), onClick: click }, label);
  const points = h("div", { class: "pelvis-points", role: "group", "aria-label": "見くらべる所" }, ...PELVIS_POINTS.map((item) => h("button", {
    type: "button", onClick: () => {
      point = item;
      view = item.view;
      line = true;
      history.replaceState(null, "", `#/pelvis/${item.id}`);
      update();
    },
  }, item.ja)));
  const body = h("div", {});
  const render = () => {
    [...points.children].forEach((button, i) => {
      button.classList.toggle("on", PELVIS_POINTS[i] === point);
      button.setAttribute("aria-pressed", String(PELVIS_POINTS[i] === point));
    });
    const term = termById.get(point.term);
    body.replaceChildren(
      h("p", { class: "prompt" }, point.ja, h("span", { class: "en", lang: "en" }, `　${point.en}`)),
      h("div", { class: "pelvis-pair" }, ...(["m", "f"] as Sex[]).map((sex) => h("div", { style: `--sex:${SEXES[sex].color}` }, h("small", {}, SEXES[sex].ja), h("b", {}, point.short[sex])))),
      h("p", {}, point.note),
      h("p", {}, point.why),
      h("table", { class: "pelvis-table" },
        h("thead", {}, h("tr", {}, h("th", {}, "この2人で測った値"), h("th", {}, "男性"), h("th", {}, "女性"))),
        h("tbody", {}, ...point.rows.map((row) => h("tr", {}, h("th", {}, row.ja, row.book ? h("small", {}, `目安: ${row.book}`) : ""), h("td", {}, row.of(measureOf("m"))), h("td", {}, row.of(measureOf("f"))))))),
      term ? h("p", {}, h("a", { href: `#/explore/${term.id}` }, `図鑑で${term.ja}を見る ›`)) : "",
      h("h3", {}, "見せ方"),
      h("div", { class: "chip-list" },
        chip("並べる", mode === "pair", () => { mode = "pair"; update(); }),
        chip("重ねる", mode === "over", () => { mode = "over"; update(); }),
        chip("男性だけ", mode === "m", () => { mode = "m"; update(); }),
        chip("女性だけ", mode === "f", () => { mode = "f"; update(); })),
      mode === "over" ? h("p", { class: "muted" }, "青く透けているのが男性、骨の色が女性です。大きさは変えず、恥骨結合と坐骨の下の高さをそろえて重ねました。") : "",
      h("div", { class: "chip-list" },
        ...(Object.keys(PELVIS_VIEWS) as PelvisView[]).map((id) => chip(PELVIS_VIEWS[id].ja, view === id, () => { view = id; update(); })),
        chip(line ? "線を消す" : "線を出す", false, () => { line = !line; update(false); })),
      view === "inlet" ? h("p", { class: "muted" }, "立っているとき骨盤上口は水平から約60度も前へ傾いています。まっすぐのぞくには、上からではなく前の少し上から見ます。") : "",
      h("ul", { class: "pelvis-links" },
        h("li", {}, h("a", { href: "#/pelvis/quiz" }, h("b", {}, "確かめる"), `男性？ 女性？ を骨だけで当てる（${PELVIS_QUIZ_POINTS.length * 2}問） ›`)),
        h("li", {}, h("a", { href: "#/organs/female" }, h("b", {}, "中の臓器を見る"), "臓器の図：女性生殖器 ›"))),
      h("p", { class: "muted" }, "男性1人・女性1人の骨です。値は3Dの上で測ったもので、男女の平均ではありません。骨盤の形は人によって大きく違い、1か所だけでは見分けられないこともあります。"),
      h("p", { class: "plate-credit muted" }, "形: ",
        h("a", { href: "https://huggingface.co/datasets/BoneHub/visible-human-3d-models", target: "_blank", rel: "noopener" }, "BoneHub「Visible Human 3D models」"),
        "（", h("a", { href: "https://creativecommons.org/licenses/by/4.0/", target: "_blank", rel: "noopener" }, "CC BY 4.0"), "）。元は米国国立医学図書館の Visible Human Project の CT。寛骨と仙骨・尾骨を選び、立った姿勢の向きにそろえて軽くした。"),
    );
  };
  panel.replaceChildren(h("h2", {}, "男女の骨盤をくらべる"), points, body);
  update();
}

// ------------------------------------------------------------------ 男性？ 女性？
export interface PelvisQuestion { sex: Sex; point: PelvisLine }
/** 見る所ごとに男女を1回ずつ。同じ見る所が続かないように混ぜる */
export function pelvisQuestions(random = Math.random): PelvisQuestion[] {
  const half = (flip: boolean) => {
    const order = [...PELVIS_QUIZ_POINTS];
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    return order.map((point) => ({ point, sex: (first.get(point)! !== flip ? "m" : "f") as Sex }));
  };
  const first = new Map(PELVIS_QUIZ_POINTS.map((point) => [point, random() < 0.5]));
  const a = half(false);
  const b = half(true);
  if (a.at(-1)!.point === b[0].point) b.push(b.shift()!);
  return [...a, ...b];
}

function quiz(ctx: AppContext, stage: PelvisStage): void {
  const { panel } = ctx;
  const questions = pelvisQuestions();
  const results: boolean[] = [];
  let at = 0;
  const fill = (...nodes: (Node | string)[]) => {
    panel.replaceChildren(...nodes);
    panel.scrollTop = 0;
    window.scrollTo({ top: 0 });
  };
  const ask = () => {
    const { sex, point } = questions[at];
    const item = pelvisPointById.get(point)!;
    stage.show({ mode: sex, view: item.view, line: null, names: false });
    fill(
      h("p", { class: "prompt" }, h("span", { class: "muted" }, `${at + 1} / ${questions.length}　`), "この骨盤は、男性？ 女性？"),
      h("p", {}, h("b", {}, `見る所：${item.ja}`), `（${PELVIS_VIEWS[item.view].ja}）`),
      h("div", { class: "choices" }, ...(["m", "f"] as Sex[]).map((one) => h("button", { class: "choice", type: "button", onClick: () => reply(one) }, SEXES[one].ja))),
      h("p", { class: "muted" }, "3Dを回して見てかまいません。"));
  };
  const reply = (picked: Sex) => {
    const { sex, point } = questions[at];
    const item = pelvisPointById.get(point)!;
    const ok = picked === sex;
    results.push(ok);
    // 答えのあとは2つを並べて、同じ所に線を引く
    stage.show({ mode: "pair", view: item.view, line: point, names: true });
    fill(
      h("p", { class: "muted" }, `${at + 1} / ${questions.length}`),
      h("p", { class: ok ? "motion-check-ok" : "motion-check-ng" }, ok ? `✓ 正解：${SEXES[sex].ja}` : `✕ 選んだのは${SEXES[picked].ja}。正しくは${SEXES[sex].ja}`),
      h("div", { class: "pelvis-pair" }, ...(["m", "f"] as Sex[]).map((one) => h("div", { style: `--sex:${SEXES[one].color}` }, h("small", {}, SEXES[one].ja), h("b", {}, item.short[one])))),
      h("p", {}, item.note),
      h("div", { class: "nav-row" }, h("button", {
        class: "primary", type: "button", onClick: () => {
          at++;
          if (at < questions.length) ask();
          else void finish();
        },
      }, at + 1 < questions.length ? "次へ ›" : "結果を見る")));
  };
  const finish = async () => {
    const right = results.filter(Boolean).length;
    const before = (await db.settings.get(PELVIS_QUIZ))?.value as PelvisRecord | undefined;
    const record: PelvisRecord = { best: Math.max(right, before?.best ?? 0), last: right, total: questions.length, at: nowIso() };
    await db.settings.put({ key: PELVIS_QUIZ, value: record, updatedAt: nowIso() });
    if (ctx.signal.aborted) return;
    fill(
      h("p", { class: "prompt" }, h("b", {}, `${questions.length}問中 ${right}問 正解`), right === questions.length ? "　全問正解です。" : ""),
      h("ol", { class: "sf-results" }, ...questions.map((question, i) => h("li", { class: results[i] ? "ok" : "ng" }, h("b", {}, results[i] ? "✓ " : "✕ "),
        `${pelvisPointById.get(question.point)!.ja}：${SEXES[question.sex].ja}`))),
      h("p", { class: "muted" }, "この問いの骨は2人分だけです。ほかの人の骨では、1か所で決めずにいくつかの所を合わせて判断します。"),
      h("div", { class: "nav-row" },
        h("button", { class: "primary", type: "button", onClick: () => quiz(ctx, stage) }, "もう一度"),
        h("a", { class: "ghost-button", href: "#/pelvis" }, "骨盤の比較に戻る")));
  };
  ask();
}
