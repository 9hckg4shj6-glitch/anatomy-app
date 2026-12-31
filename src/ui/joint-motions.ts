import { joints, termById } from "../content";
import { h } from "../dom";
import {
  ACTIVE, baseTerm, bodyAt, CONTRACTION, frameAt, kindsOf, isAxial, jointQuestion, LEFT, leanAt, loadJointMotion, movesLeft, musclesAt, sceneMuscles, scenePose, shareAt, spanSummary,
  type Contraction, type JointMotionData, type JointMotionInfo,
} from "../joint-motions";
import { sceneOf } from "../joint-scenes";
import { spanAt, spanStart } from "../motions";
import { calloutLimit } from "../tag-layout";
import type { KineticBody, KineticLook, KineticStyle, SchematicTag } from "../viewer";
import type { AppContext } from "./context";
import { GUIDE_STOP, MotionCaption } from "./motion-caption";
import { motionCheck } from "./motion-check";
import { viewChips } from "./motion-models";
import { CHART_W, el, relatedTerms, toggle, type Player } from "./motions";
import { segmented } from "./settings-kit";

/**
 * 動きの図鑑の「関節と筋の動き」の画面（docs/動きの図鑑.md「関節と筋の動き」）。アプリの骨格を計算した角度で動かし、
 * 筋の形（筋の面を起始→停止の道すじに沿って曲げ、縮むと太る）と起始→停止の帯を、
 * 働き方（縮みながら＝赤・伸ばされながら＝青・長さを変えずに＝黄・休み＝灰）の色と、活動の大きさの濃さ・太さで見せる。
 * 内容と計算は src/joint-motions.ts、3Dは viewer の setKinetic・poseKinetic
 */

/** 筋の名前。左右で働き方の違う動き（体をひねる・横を向くなど）では（右）（左）を添える */
const nameOf = (term: string, sided = false) => {
  const base = baseTerm(term);
  const side = term !== base ? "（左）" : sided ? "（右）" : "";
  return `${termById.get(base)?.ja ?? base}${side}`;
};
/** 隠す左の手足の骨（右の手足の動きが奥の左に重ならないように） */
const ARM_BONES = ["humerus", "radius", "ulna", "carpal-bones", "metacarpals", "phalanges-hand", "sesamoid-bones-of-hand"];
const LEG_BONES = ["femur", "patella", "tibia", "fibula", "tarsal-bones", "metatarsals", "phalanges-foot", "sesamoid-bones-of-foot"];

/** 帯と筋の形の見え方。活動 0.5 で太さ・濃さがいっぱい。masked（問題の間）は働き方の色を伏せる */
function bandLook(kind: Contraction, act: number, peak: number, showRest: boolean, masked: boolean): KineticLook {
  if (kind === "rest") return { color: CONTRACTION.rest.color, width: 0.0022, opacity: showRest ? 0.42 : 0, level: 0, masked };
  const level = Math.min(1, act / Math.max(0.12, Math.min(0.5, peak)));
  // 筋の中を流れる光の縞: 縮みながら＝中央へ・伸ばされながら＝外へ・長さを変えずに＝その場で脈打つ
  const flow = kind === "concentric" ? 1 : kind === "eccentric" ? -1 : 0;
  return { color: masked ? "#e9e4da" : CONTRACTION[kind].color, width: 0.0025 + 0.0055 * Math.sqrt(level), opacity: 0.55 + 0.33 * level, level, masked, flow };
}

/** 働き方が変わったときに、色・縞の向き・太さ・濃さを移す速さ（秒。指数で近づく時定数） */
const LOOK_EASE = 0.16;

/**
 * 帯と筋の形の見え方を、筋ごとに前のコマの見え方から少しずつ移す（働き方が変わる境目で色・縞・太さが一瞬で切り替わらないように）。
 * 問題の間（masked）は色を伏せるので移さずにすぐ変える
 */
export class LookEase {
  private readonly now = new Map<string, { rgb: [number, number, number]; width: number; opacity: number; level: number; flow: number }>();
  private last = 0;

  step(target: Record<string, KineticLook>, time = performance.now() / 1000): Record<string, KineticLook> {
    const dt = this.last ? Math.min(0.25, Math.max(0, time - this.last)) : 0;
    this.last = time;
    const a = dt > 0 ? 1 - Math.exp(-dt / LOOK_EASE) : 1;
    const out: Record<string, KineticLook> = {};
    for (const [term, look] of Object.entries(target)) {
      const rgb = hexRgb(look.color);
      let s = this.now.get(term);
      if (!s || look.masked) {
        s = { rgb, width: look.width, opacity: look.opacity, level: look.level ?? 0, flow: look.flow ?? 0 };
        this.now.set(term, s);
      } else {
        for (let k = 0; k < 3; k++) s.rgb[k] += (rgb[k] - s.rgb[k]) * a;
        s.width += (look.width - s.width) * a;
        s.opacity += (look.opacity - s.opacity) * a;
        s.level += ((look.level ?? 0) - s.level) * a;
        s.flow += ((look.flow ?? 0) - s.flow) * a;
      }
      // 休みへ移り終えたら休みの見え方に（level 0）。縞の向きが無い見え方（休み）でも、移る間は縞を弱めながら残す
      const level = s.level < 0.002 ? 0 : s.level;
      out[term] = { ...look, color: rgbHex(s.rgb), width: s.width, opacity: s.opacity, level, flow: look.flow === undefined && level === 0 ? undefined : s.flow };
    }
    return out;
  }
}

const hexRgb = (hex: string): [number, number, number] => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const rgbHex = ([r, g, b]: [number, number, number]): string =>
  `#${[r, g, b].map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("")}`;

const STYLES: { value: KineticStyle; label: string }[] = [
  { value: "flesh", label: "筋の形" },
  { value: "both", label: "透かして帯も" },
  { value: "bands", label: "帯だけ" },
];
/** 見せ方（画面を開き直しても同じに） */
let style: KineticStyle = "flesh";

export async function jointMotionScene(ctx: AppContext, player: Player, info: JointMotionInfo): Promise<void> {
  const { viewer, panel } = ctx;
  ctx.hint("読み込み中…");
  const [data] = await Promise.all([loadJointMotion(info.id), viewer.show({ systems: ["skeletal", ...(sceneOf(info.id).systems ?? [])] })]);
  if (ctx.signal.aborted) return;
  ctx.hint("");
  viewer.setStage(null);
  viewer.highlight([]);
  // 奥の左の手足は隠す（右の手足の動きに重ならないように）。左の手足も動かす動き（歩行・片脚立ち）は隠さない
  // 両手・両足で動く動き（scene.both）と体幹・首の動きでは、左の手足も見せる
  const scene = sceneOf(info.id);
  const sided = !scene.both && isAxial(info.limb);
  const name = (term: string) => nameOf(term, sided);
  const hideLeft = movesLeft(data) || scene.both || sided ? [] : info.limb === "upper" ? ARM_BONES : info.plant ? LEG_BONES : [];
  // 歩行: トレッドミルのベルト（床に着いている足と一緒に流れる。縞の間隔 16 cm）
  const belt = data.ground ? { width: 0.52, length: 1.9, spacing: 0.16 } : undefined;
  viewer.setKineticStyle(style);
  const muscles = sceneMuscles(data, info);
  const start = scenePose(data, scene, 0);
  const focus = [...data.moving, ...(scene.both ? data.moving.map((id) => `${id}-l`) : []), ...Object.keys(scene.follow ?? {}), ...(scene.bright ?? [])].filter((id) => joints[id]);
  viewer.setKinetic({
    joints: Object.keys(start).filter((id) => joints[id]), muscles, plant: scene.plant ?? info.plant, hideLeft, focus, ground: data.ground, belt,
    posture: scene.posture, props: scene.props, extra: scene.extra, hide: scene.hide, glass: scene.glass, veil: scene.veil, start: { angles: start, lean: leanAt(data, 0), body: bodyAt(data, 0) ?? undefined },
  });
  const bodyOf = (u: number): KineticBody | undefined => bodyAt(data, u) ?? undefined;
  const drawn = new Set(viewer.kineticMuscles);
  const peak = new Map(data.muscles.map((m) => [m.term, Math.max(...m.act)]));
  const period = () => data.period;
  player.defaultSpeed(0.5);

  // ---------------------------------------------------------------- 字幕と学ぶ流れ
  const spans = data.spans;
  const caption = new MotionCaption(ctx, player, (i) => player.seek(spanStart(spans, i, player.guided ? GUIDE_STOP : undefined), period()),
    spans.map((span) => ({ label: info.spans[span.key]?.ja ?? span.key, width: span.to - span.from, share: span.to - span.from })), period);
  const poses = Array.from({ length: 12 }, (_, i) => ({ angles: scenePose(data, scene, i / 12), lean: leanAt(data, i / 12), body: bodyOf(i / 12) }));
  // 左右の手足を動かす動き（歩行・片脚立ち）は、体全体の釣り合いを見るので頭から足まで映す
  const frame = (from = info.view) => viewer.frameKinetic(from, poses, 0.9, movesLeft(data) || scene.whole);
  frame();
  // 字幕の高さが決まってから映し直す（はじめは字幕の分を少なく見積もることがある）
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (!ctx.signal.aborted) frame();
  }));

  const nowName = h("strong", { class: "motion-now-name" });
  const nowNote = h("p", { class: "motion-now-note" });
  const nowLook = h("p", { class: "motion-look" });
  const nowWhy = h("p", { class: "motion-why" });
  // 片脚立ち: 右脚にかかる体重。歩行: 右脚・左脚が床に着いているか（立脚期・遊脚期）
  const nowState = h("p", { class: "motion-volume joint-state" });
  const flow = h("ol", { class: "motion-steps motion-flow joint-flow" }, ...spans.map((span, i) => h("li", {},
    h("button", { type: "button", class: "motion-flow-item", onClick: () => caption.go(i) }, info.spans[span.key]?.ja ?? span.key))));
  caption.onStep((index) => {
    const text = info.spans[spans[index].key];
    nowName.textContent = text?.ja ?? "";
    nowNote.textContent = text?.note ?? "";
    nowLook.replaceChildren(...(text?.look ? [h("b", {}, "ここを見る"), text.look] : []));
    nowWhy.replaceChildren(...(text?.why ? [h("b", {}, "なぜ"), text.why] : []));
    for (const [i, li] of [...flow.children].entries()) {
      li.classList.toggle("on", i === index);
      li.classList.toggle("done", i < index);
    }
  });

  // ---------------------------------------------------------------- 3Dの札（今働いている筋のうち大きい順に5つ）
  const tags = new Map<string, { tag: SchematicTag; state: HTMLElement }>();
  for (const m of data.muscles) {
    if (!drawn.has(m.term)) continue; // 左右とも同じに働く動きの札は右の筋だけ
    const state = h("b", { class: "stage-tag-state" });
    const element = h("div", { class: `stage-tag joint-tag${info.main.includes(m.term) ? " main" : ""}` }, name(m.term), state);
    element.hidden = true;
    tags.set(m.term, { tag: { element, at: [0, 0, 0], callout: true }, state });
  }
  viewer.setTags([...tags.values()].map((t) => t.tag));
  let showTags = true;
  let showRest = true;
  let masked = false;

  // ---------------------------------------------------------------- 今働いている筋
  const live = h("ul", { class: "joint-live", "aria-live": "off" });
  const liveRows = new Map<string, { li: HTMLElement; bar: HTMLElement; state: HTMLElement }>();
  for (const m of data.muscles) {
    const bar = h("i", { class: "joint-live-bar" });
    const state = h("span", { class: "joint-live-state" });
    const li = h("li", {}, h("a", { href: `#/explore/${baseTerm(m.term)}`, class: "joint-live-name" }, name(m.term), info.main.includes(m.term) ? h("small", {}, " 主") : ""),
      h("span", { class: "joint-live-meter" }, bar), state);
    liveRows.set(m.term, { li, bar, state });
  }
  const showLive = (now: ReturnType<typeof musclesAt>) => {
    const order = [...now].sort((a, b) => b.act - a.act);
    const shown = order.filter((m) => m.act >= ACTIVE).slice(0, 7);
    live.replaceChildren(...(shown.length ? shown.map((m) => {
      const row = liveRows.get(m.term)!;
      row.bar.style.width = `${Math.min(100, m.act * 100 / 0.6)}%`;
      row.bar.style.background = CONTRACTION[m.kind].color;
      row.state.textContent = `${CONTRACTION[m.kind].short} ${Math.round(m.act * 100)}%`;
      row.state.style.color = CONTRACTION[m.kind].color;
      return row.li;
    }) : [h("li", { class: "muted" }, "どの筋もほとんど働いていない")]));
  };

  // ---------------------------------------------------------------- グラフ（角度と、筋ごとの働き方の帯）
  const graph = timeline(data, info, name, (u) => player.seek(u, period()));

  // 計算で働きの小さかった筋（主な筋・拮抗筋）は、休みの見え方で出しておく
  const measured = new Set(data.muscles.map((m) => m.term));
  const mirrored = scene.both || !!data.toeOff;
  const idle = muscles.filter((term) => !measured.has(term) && !(mirrored && term.endsWith(LEFT) && measured.has(baseTerm(term))));
  let lastK = -1;
  const ease = new LookEase();
  let shownTags = new Set<string>();
  let tagSpan = -1;
  // 札の列に使える高さ: 3Dの枠から、上の案内と下の字幕を除いた所（区分や画面の大きさで変わるので、0.4 秒ごとに測り直す）
  let room = { at: -Infinity, limit: 5 };
  const tagRoom = (): number => {
    const now = performance.now();
    if (now - room.at < 400) return room.limit;
    const stage = document.getElementById("stage");
    const height = stage?.clientHeight ?? 0;
    if (!height) return room.limit;
    const hint = document.getElementById("stage-hint")?.offsetHeight ?? 0;
    const captionHeight = stage!.querySelector<HTMLElement>(".motion-caption")?.offsetHeight ?? 0;
    room = { at: now, limit: calloutLimit(height - hint - captionHeight - 34) };
    return room.limit;
  };
  player.onFrame((time) => {
    const u = (time / period()) % 1;
    const pose = scenePose(data, scene, u);
    const now = musclesAt(data, u);
    const looks: Record<string, KineticLook> = {};
    for (const m of now) looks[m.term] = bandLook(m.kind, m.act, peak.get(m.term) ?? 1, showRest, masked);
    for (const term of idle) looks[term] = bandLook("rest", 0, 1, showRest, masked);
    // 左の筋: 両手・両足の動きは右と同じ、歩行は半周期ずらす
    if (mirrored) for (const m of data.toeOff ? musclesAt(data, u + 0.5) : now) looks[`${m.term}${LEFT}`] = bandLook(m.kind, m.act, peak.get(m.term) ?? 1, showRest, masked);
    viewer.poseKinetic(pose, ease.step(looks), leanAt(data, u), bodyOf(u));
    const share = shareAt(data, u);
    const state = share !== null ? `右脚にかかる体重 ${Math.round(share * 100)}%（${Math.round(share * 70)} kg）`
      : data.toeOff ? `右脚 ${stanceOf(u, data.toeOff)}・左脚 ${stanceOf(u - 0.5, data.toeOff)}` : "";
    if (nowState.textContent !== state) nowState.textContent = state;
    const at = spanAt(spans, u);
    const text = info.spans[spans[at.index].key];
    viewer.setKineticStage(spans[at.index].key);
    caption.update(at.index, at.frac, text?.ja ?? "", text?.note ?? "", text?.look);
    graph.cursor(u);
    // 札: 大きい順に5つ（小さい画面では収まる数だけ）（問題の間は出さない）。順位が入れかわる境目で札が出たり消えたりをくり返さないよう、
    // 出ている札は 上から（出す数＋2）番目までにいるうちは残し（活動 3% 以上）、空いた所に大きい順に足す
    if (at.index !== tagSpan) {
      // 区分が変わったら選び直す（前の区分の筋を引きずらない）
      tagSpan = at.index;
      shownTags = new Set();
    }
    const limit = tagRoom();
    // 説明に出てくる主な筋を先に（ひねる動きの大腰筋のような、支えるだけの筋より）
    const weight = (m: { term: string; act: number }) => m.act * (info.main.includes(m.term) ? 2 : 1);
    const ranked = masked || !showTags ? [] : [...now].filter((m) => m.act >= ACTIVE && tags.has(m.term)).sort((a, b) => weight(b) - weight(a));
    const top = new Set(ranked.slice(0, limit + 2).filter((m) => shownTags.has(m.term)).slice(0, limit).map((m) => m.term));
    for (const m of ranked) {
      if (top.size >= limit) break;
      if (m.act >= 0.04) top.add(m.term);
    }
    shownTags = top;
    for (const m of now) {
      const t = tags.get(m.term);
      if (!t) continue;
      const on = top.has(m.term);
      if (t.tag.element.hidden === on) t.tag.element.hidden = !on;
      if (!on) continue;
      t.tag.at = viewer.kineticPoint(m.term) ?? t.tag.at;
      const label = `${CONTRACTION[m.kind].short}`;
      if (t.state.textContent !== label) t.state.textContent = label;
      t.tag.element.style.setProperty("--joint", CONTRACTION[m.kind].color);
    }
    const { k } = frameAt(data, u);
    if (k !== lastK) {
      lastK = k;
      showLive(now);
    }
  });

  // ---------------------------------------------------------------- 欄
  const main = info.main.filter((term) => termById.has(baseTerm(term)));
  const legend = h("ul", { class: "joint-legend", "aria-label": "帯の色" }, ...(["concentric", "eccentric", "isometric", "rest"] as Contraction[]).map((kind) =>
    h("li", {}, h("i", { style: `background:${CONTRACTION[kind].color}` }), CONTRACTION[kind].ja)));
  const roles = h("div", { class: "joint-roles" },
    h("p", {}, h("b", {}, "主に動かす筋（主動作筋）"), " ", ...main.map((term) => h("a", { class: "chip", href: `#/explore/${baseTerm(term)}` }, name(term)))),
    info.antagonists.length ? h("p", {}, h("b", {}, "反対に動かす筋（拮抗筋）"), " ", ...info.antagonists.map((term) => h("a", { class: "chip", href: `#/explore/${baseTerm(term)}` }, name(term)))) : "",
    h("p", { class: "home-note" }, spanTable(data, info, name)),
  );
  const views: [string, () => void][] = [
    ["はじめの向き", () => frame()],
    ["右から", () => frame([-1, 0.12, 0.05])],
    ["前から", () => frame([-0.15, 0.12, 1])],
    ["後ろから", () => frame([-0.2, 0.2, -1])],
    ["上から", () => frame([-0.2, 1, 0.35])],
  ];
  panel.replaceChildren(
    h("div", { class: "motion-head" }, h("h2", {}, info.ja), h("span", { class: "muted", lang: "en" }, info.en)),
    h("p", { class: "motion-lead" }, info.setup),
    h("section", { class: "motion-goals", "aria-label": "この動きで学ぶこと" }, h("h3", {}, "この動きで学ぶこと"), h("ol", {}, ...info.goals.map((goal) => h("li", {}, goal)))),
    player.controls(period, "1回"),
    h("div", { class: "motion-now" }, nowName, nowNote, h("div", { class: "motion-lesson" }, nowLook, nowWhy), nowState),
    h("h3", { class: "list-title" }, "今働いている筋"),
    live,
    legend,
    h("p", { class: "home-note" }, "3Dの筋の形は、筋の面を起始→停止の道すじに沿って曲げたもの。縮むと太く短く、伸ばされると細く長くなる（体積は変わらない）。色が濃いほど強く働いている（活動＝その筋が出せる力の何%を出しているか）。奥の筋は「透かして帯も」で見える。"),
    graph.svg,
    h("h3", { class: "list-title" }, "学ぶ流れ"),
    flow,
    h("h3", { class: "list-title" }, "この動きの筋"),
    roles,
    h("h3", { class: "list-title" }, "覚えること"),
    h("ul", { class: "motion-points" }, ...info.points.map((point) => h("li", {}, point))),
    h("h3", { class: "list-title" }, "確かめる"),
    motionCheck(ctx, {
      make: (rng) => jointQuestion(rng, info, data, name),
      show: (q) => player.seek(q.u ?? 0, period()),
      mask: (on) => {
        masked = on;
        caption.mask(on);
      },
    }),
    h("h3", { class: "list-title" }, "見方"),
    h("div", { class: "joint-style" }, segmented("3Dの見せ方", STYLES, style, (value) => {
      style = value;
      viewer.setKineticStyle(value);
    })),
    h("p", { class: "home-note" }, "筋の形＝本物の筋の形を動きに合わせて曲げる。透かして帯も＝筋を透かして、奥の筋も起始→停止の帯で。帯だけ＝起始と停止を結んだ帯。"),
    viewChips(views),
    toggle("筋の名前の札を出す", showTags, (on) => {
      showTags = on;
    }),
    toggle("働いていない筋も出す", showRest, (on) => {
      showRest = on;
    }),
    toggle("動く関節のほかの骨を透かす", viewer.kineticFaded, (on) => viewer.setKineticFade(on)),
    h("h3", { class: "list-title" }, "関係する語"),
    relatedTerms([...new Set([...main, ...info.antagonists].map(baseTerm))]),
    data.toeOff ? h("p", { class: "plate-credit muted" },
      `歩き方（関節の角度と関節のトルク）は、C. A. Fukuchi・R. K. Fukuchi・M. Duarte「A public dataset of overground and treadmill walking kinematics and kinetics in healthy individuals」（PeerJ 2018、データ figshare doi:10.6084/m9.figshare.5722711、CC BY 4.0）の若い成人 ${data.subjects ?? 24} 人が地面をふつうの速さで歩いたときの平均。トルクは床反力と体の部分の重さ・加速度から求めた値（逆動力学）。`) : "",
    h("p", { class: "plate-credit muted" },
      `筋の働きは ${modelCredit(data)}で動かし、重さ・持った物・床からの力につり合う筋の力を、活動の2乗の和がいちばん小さくなるように求めた値（静的最適化）。筋の力は長さと速さで変わる（伸ばされながらの方が少ない活動で同じ力が出る${data.limb === "lower" && data.source.startsWith("MyoSuite") ? "" : "。伸ばされて出る受動の張力は入れていない"}）。実際の筋電図とは違うことがある。筋の形は BodyParts3D（© ライフサイエンス統合データベースセンター、CC BY 4.0）・Z-Anatomy（CC BY-SA 4.0）の筋の面を、同じ起始・停止の道すじに沿って曲げたもの（腱の滑りや筋どうしの押し合いは入れていない）。`),
  );
  player.startHint();
}

/** 計算に使った筋骨格モデル（出典） */
function modelCredit(data: JointMotionData): string {
  if (data.limb === "upper") return "上肢の筋骨格モデル（Seth ら 2019 の肩〈CC BY 4.0〉・Holzbaur ら 2005 の肘〈BSD 3-Clause〉・Lee ら 2015 の手〈MIT〉。肩甲骨と鎖骨も筋で動く）を MuJoCo ";
  if (data.limb === "head") return "アプリの骨と筋の形から作った簡単な模型（筋の出せる力は形の体積と長さから、てこは骨を動かしたときの筋の長さの変わり方から）";
  if (data.limb === "trunk") return "MyoSuite の体幹の筋骨格モデル（myo_sim の MyoTorso：Christophy ら 2012・Bruno ら 2015 の腰の模型から、Apache License 2.0。筋の強さは実測の最大の力に合わせて 1.8 倍）を MuJoCo ";
  if (data.limb === "neck") return "頭と首の筋骨格モデル（HYOID：Mortensen・Vasavada・Merryweather 2018、MIT）を OpenSim ";
  if (data.source.startsWith("OpenSim")) return "OpenSim の下肢の筋骨格モデル（gait2392：Delp ら 1990 から、CC BY 3.0）を OpenSim ";
  return "MyoSuite の筋骨格モデル（myo_sim の MyoLeg：Rajagopal ら 2016 から、Apache License 2.0）を MuJoCo ";
}

/** 区分ごとの主動作筋の働き方（例: 持ち上げる＝縮みながら／下ろす＝伸ばされながら） */
function spanTable(data: JointMotionData, info: JointMotionInfo, name: (term: string) => string): string {
  const term = info.main.find((t) => data.muscles.some((m) => m.term === t)) ?? data.muscles[0]?.term;
  if (!term) return "";
  const parts = data.spans.filter((span) => span.to - span.from > 0.08).map((span) => {
    const { kind } = spanSummary(data, span, term);
    return `${info.spans[span.key]?.ja ?? span.key}＝${CONTRACTION[kind].short}`;
  });
  return `${name(term)}の働き方: ${parts.join("／")}`;
}

/** 角度（いちばん大きく動く関節）と、筋ごとの働き方の帯（色＝働き方・濃さ＝活動）。押すとその時点へ */
function timeline(data: JointMotionData, info: JointMotionInfo, name: (term: string) => string, seek: (u: number) => void): { svg: SVGSVGElement; cursor: (u: number) => void } {
  const labelW = 150;
  const x = (u: number) => labelW + u * (CHART_W - labelW - 8);
  const rows = [
    ...info.main.filter((t) => data.muscles.some((m) => m.term === t)),
    ...data.muscles.map((m) => m.term).filter((t) => !info.main.includes(t)),
  ].map((t) => data.muscles.find((m) => m.term === t)!).filter((m) => Math.max(...m.act) >= 0.05).slice(0, 10);
  // 歩行: いちばん上に右脚・左脚の立脚期（床に着いている間）の帯
  const feet = data.toeOff ? 30 : 0;
  const top = 22 + feet;
  const angleH = 56;
  const rowH = 17;
  const height = top + angleH + 10 + rows.length * rowH + 8;
  const svg = el("svg", { viewBox: `0 0 ${CHART_W} ${height}`, class: "motion-chart joint-chart", role: "img", "aria-label": "角度と筋の働き方の時間の流れ" });
  // 区分
  for (const span of data.spans) {
    svg.append(el("line", { x1: x(span.from), x2: x(span.from), y1: 0, y2: height, stroke: "#e3ddd2", "stroke-width": 1 }));
    if (span.to - span.from > 0.07) svg.append(el("text", { x: (x(span.from) + x(span.to)) / 2, y: 14, class: "motion-band", "text-anchor": "middle" }, info.spans[span.key]?.ja ?? span.key));
  }
  if (data.toeOff) {
    const toeOff = data.toeOff;
    [["右脚", 0], ["左脚", 0.5]].forEach(([label, shift], row) => {
      const y0 = 22 + row * 14;
      svg.append(el("text", { x: 4, y: y0 + 10, class: "motion-axis", fill: "#2b2a27" }, `${label}（立脚期）`));
      // 立脚期: shift 〜 shift + toeOff（1 を越えた分は頭へ）
      const from = Number(shift);
      const parts: [number, number][] = from + toeOff <= 1 ? [[from, from + toeOff]] : [[from, 1], [0, from + toeOff - 1]];
      for (const [a, b] of parts) svg.append(el("rect", { x: x(a), y: y0 + 2, width: x(b) - x(a), height: 10, rx: 3, fill: "#5b6573", "fill-opacity": 0.75 }));
    });
  }
  // 角度
  const joint = data.moving.filter((id) => !id.endsWith("-l") && !/^(shoulder|elbow|forearm)/.test(id))
    .sort((a, b) => range(data.pose[b]) - range(data.pose[a]))[0];
  if (joint) {
    const values = data.pose[joint];
    const lo = Math.min(...values);
    const hi = Math.max(...values);
    const y = (v: number) => top + angleH * (1 - (v - lo) / (hi - lo || 1));
    const n = values.length;
    const d = values.map((v, i) => `${i ? "L" : "M"}${x(i / n).toFixed(1)} ${y(v).toFixed(1)}`).join(" ") + ` L${x(1).toFixed(1)} ${y(values[0]).toFixed(1)}`;
    svg.append(el("path", { d, fill: "none", stroke: "#2b2a27", "stroke-width": 2.2, "stroke-linejoin": "round" }));
    svg.append(el("text", { x: 4, y: top + 14, class: "motion-axis", fill: "#2b2a27" }, "関節の角度"),
      el("text", { x: 4, y: top + 30, class: "motion-axis", fill: "#77736a" }, `${Math.round(lo)}°〜${Math.round(hi)}°`));
  }
  // 筋ごとの帯
  rows.forEach((m, r) => {
    const y0 = top + angleH + 10 + r * rowH;
    svg.append(el("text", { x: 4, y: y0 + 12, class: "motion-axis", fill: info.main.includes(m.term) ? "#2b2a27" : "#77736a" }, name(m.term).slice(0, 13)));
    const peakAct = Math.max(...m.act);
    const kinds = kindsOf(data, m);
    for (let k = 0; k < data.frames; k++) {
      const kind = kinds[k];
      const opacity = kind === "rest" ? 0.12 : 0.25 + 0.75 * Math.min(1, m.act[k] / Math.max(0.12, Math.min(0.5, peakAct)));
      svg.append(el("rect", { x: x(k / data.frames), y: y0 + 2, width: (CHART_W - labelW - 8) / data.frames + 0.4, height: rowH - 4, fill: CONTRACTION[kind as Contraction].color, "fill-opacity": opacity.toFixed(2) }));
    }
  });
  const line = el("line", { x1: x(0), x2: x(0), y1: 0, y2: height, class: "motion-cursor" });
  svg.append(line);
  svg.addEventListener("click", (event) => {
    const box = svg.getBoundingClientRect();
    const px = ((event.clientX - box.left) / box.width) * CHART_W;
    seek(Math.min(0.999, Math.max(0, (px - labelW) / (CHART_W - labelW - 8))));
  });
  return { svg, cursor: (u) => { const v = x(((u % 1) + 1) % 1).toFixed(1); line.setAttribute("x1", v); line.setAttribute("x2", v); } };
}

const range = (values: number[] | undefined) => (values ? Math.max(...values) - Math.min(...values) : 0);

/** 歩行周期の位置 u（右の踵が着いた時が 0）で、その脚が床に着いているか */
function stanceOf(u: number, toeOff: number): string {
  return (((u % 1) + 1) % 1) < toeOff ? "立脚期" : "遊脚期";
}
