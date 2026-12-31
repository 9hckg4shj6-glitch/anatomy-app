import { extentOf } from "../areas";
import { pins, systemById, termById } from "../content";
import type { Vec3 } from "../landmarks";
import { VIEW_DIRECTIONS } from "../point-views";
import type { AppContext } from "../ui/context";
import { checkBone } from "./catalog";
import { STEP_VIEWS, isStepOnlyView, type AltView, type BoneCut, type BoneLook, type Check, type Frame, type Scope, type StepView } from "./types";

/**
 * 骨学の学習の3D（今ある1つの viewer に表示を頼むだけ。描画の仕組み・模型の複製は作らない）。
 * 右の骨（本人の右＝モデルの −X。ピンも右側に打ってある）を、全身・周囲の骨・この骨だけの3つの範囲で見せる。
 * 節をすばやく移ったとき、前の節の読み込みが後から終わって上書きしないよう、頼んだ順の番号で古い頼みを捨てる
 */

export interface StageState {
  /** 見せる骨（書かなければ osteologyStage に渡した骨。ことば・見分けるのレッスンで別の骨を見せるとき） */
  bone?: string | null;
  scope: Scope;
  frame?: Frame;
  view: StepView;
  /** 光らせる語（骨なら骨ごと、部位ならその所） */
  glow: string[];
  /** 光らせる骨を本人の右の1本だけに（全身・周囲の骨で。この骨だけの範囲はもともと右の1本） */
  side?: "right" | null;
  /** 重ねて薄く見せる骨（関節窩に上腕骨） */
  overlay?: string | null;
  /** 寄せて映す語（そのピンがみな入るように寄る。無ければ骨全体） */
  closeUp?: string[] | null;
  /** 全身・周囲の骨で寄せて映す語（その語の部品がみな入るように。side が right でなければ左右とも入れる） */
  focus?: string[] | null;
  /** 骨ごとの色（全身をめぐるレッスンの色分け。glow の語は強調の色のまま） */
  paint?: [string, string][] | null;
  /** 答え合わせ: 正解（橙）と、まちがえて選んだ所（青）・タップした点。isolate なら、ほかの骨を薄くして2つを見くらべる */
  reveal?: { correct: string; wrong: string | null; tap: { element: string; point: Vec3 } | null; isolate?: boolean } | null;
  /** 3Dに出す名前の札（答えを問う間は出さない） */
  label?: { termId: string; text: string } | null;
  /** 向きの目印を隠す（向きを問う間） */
  hideCompass?: boolean;
  /**
   * 選んだ骨へ寄る（全身・周囲の骨で。名前を押したとき）。その骨を中心に、まわりの骨が入る広さ（nearSphere）で映す。
   * fade なら、ほかの骨を薄くする（外から見えにくい篩骨や、重なる豆状骨と三角骨）。確かめる問題では使わない（正解の場所が分かるので）
   */
  near?: { id: string; fade?: boolean } | null;
  /** 寄せる広さの倍率（focus の球の半径にかける。1より小さいと近くへ。手根骨のような小さい骨を押せる大きさに） */
  zoom?: number | null;
  /** 薄くして透かす語（豆状骨を薄くして三角骨を見る） */
  faded?: string[] | null;
  /** 全身で、光らせた骨のほかを薄くする（外から見えない篩骨を、周りの骨との関係のまま見せる問題。Check の seeThrough） */
  isolate?: boolean;
  /** 骨を切って中を見せる（この骨だけの範囲で。切り口に cut.show の語の部品を見せる） */
  cut?: BoneCut | null;
  /** 骨の集まりから外す所（書かなければレッスンの look。null なら外さない） */
  look?: BoneLook | null;
  /** この骨だけの範囲で、一緒に見せる語（書かなければレッスンの together。関節の相手の骨と靱帯） */
  together?: string[];
}

/**
 * 問題で見せる範囲（全身をめぐるレッスンは全身で寄せる。書かなければ「この骨だけ」）。glow は光らせる語（位置→名前なら正解の語）。
 * specimen なら、その骨1本だけを光らせずに見せる（種類を選ぶ問題）。seeThrough なら光らせた骨のほかを薄くする。
 * 授業の画面と scripts/osteology-views.mjs（押せる広さを測る）で同じものを使う
 */
export function checkState(check: Check, view: StepView, glow: string[]): StageState {
  if (check.specimen) return { bone: check.specimen, scope: "single", view, glow: [], label: null };
  return {
    bone: checkBone(check), scope: check.scope ?? "single", frame: check.frame, view, glow, side: check.side ?? null,
    focus: check.focus ?? null, closeUp: check.closeUp ?? null, zoom: check.zoom ?? null, label: null,
    ...(check.seeThrough && glow.length ? { isolate: true } : {}),
  };
}

/** 別の向き・範囲・光らせる語へ切りかえる（見る節の alt・問いの節の compare） */
export function switchTo(state: StageState, alt: AltView): StageState {
  return {
    ...state, bone: alt.bone ?? state.bone, view: alt.view ?? state.view, scope: alt.scope ?? state.scope, frame: alt.frame ?? state.frame, overlay: null,
    closeUp: alt.closeUp !== undefined ? alt.closeUp : state.closeUp, glow: alt.glow ?? state.glow,
    focus: alt.focus !== undefined ? alt.focus : state.focus,
    ...(alt.zoom !== undefined ? { zoom: alt.zoom } : alt.focus !== undefined ? { zoom: null } : {}),
    // 薄くする骨は切りかえごと（書かなければ薄くしない。「元の表示に戻す」で戻る）
    faded: alt.fade ?? null,
    cut: alt.cut !== undefined ? alt.cut : state.cut,
    // 光らせる語を替えたら・色を消す切りかえ（plain）なら色分けをやめる（浮遊肋を光らせるとき・色なしで思い出すとき）
    paint: alt.glow || alt.plain ? null : state.paint,
  };
}

/** 骨の色（強調しない骨を重ねるときの色） */
const BONE = systemById.get("skeletal")?.color ?? "#e9dfc9";

/** 動きを減らす設定なら、カメラは動かさずに切りかえる */
export const animateCamera = (): boolean => !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/**
 * モデルの右側（x < 0）の部品だけ。読み込んでいない部品は数えない（片側のピンを反対側へ写したりはしない）。
 * 右側の部品が無い正中の骨（胸骨・仙骨・脊柱など）は、正中の部品
 */
export function rightParts(ctx: AppContext, termId: string): string[] {
  const elements = ctx.index.terms[termId]?.elements ?? [];
  const right = elements.filter((element) => ctx.viewer.sideOf(element) === -1);
  return right.length ? right : elements.filter((element) => ctx.viewer.sideOf(element) === 0);
}

/**
 * この骨だけの範囲で見せる部品。右の骨（rightParts）。右の部品と正中の部品の両方がある集まり（頭蓋・脳頭蓋）は、
 * 半分だけにならないよう左の部品も
 */
export function shownParts(ctx: AppContext, termId: string): string[] {
  const elements = ctx.index.terms[termId]?.elements ?? [];
  const sides = new Set(elements.map((element) => ctx.viewer.sideOf(element)));
  return sides.has(-1) && sides.has(0) ? elements.filter((element) => ctx.viewer.sideOf(element) !== null) : rightParts(ctx, termId);
}

/** 全身をめぐるレッスンの色分けの色（強調の橙・まちがいの青・骨の色と見分けられる8色。凡例の点にも使う） */
export const PAINT = ["#d1495b", "#2a9d8f", "#8e6bd1", "#d4a017", "#4c9a2a", "#d65db1", "#3f51b5", "#5c7c99"];

/**
 * 全身で寄せて映す球（語の部品の中心と半径がみな入る球。索引の中心は本人の右の部品なので、both なら左右に写して両側を入れる）
 */
export function focusSphere(terms: Record<string, { center: Vec3; radius: number }>, ids: string[], both: boolean): { center: Vec3; radius: number } | null {
  const spheres = ids.flatMap((id) => {
    const term = terms[id];
    if (!term) return [];
    const mirrored: Vec3 = [-term.center[0], term.center[1], term.center[2]];
    return both && Math.abs(term.center[0]) > 0.01 ? [{ at: term.center, r: term.radius }, { at: mirrored, r: term.radius }] : [{ at: term.center, r: term.radius }];
  });
  if (!spheres.length) return null;
  const lo = [0, 1, 2].map((k) => Math.min(...spheres.map((s) => s.at[k] - s.r)));
  const hi = [0, 1, 2].map((k) => Math.max(...spheres.map((s) => s.at[k] + s.r)));
  const center = [0, 1, 2].map((k) => (lo[k] + hi[k]) / 2) as Vec3;
  const radius = Math.max(...spheres.map((s) => Math.hypot(s.at[0] - center[0], s.at[1] - center[1], s.at[2] - center[2]) + s.r));
  return { center, radius: Math.max(0.06, radius * 1.18) };
}

/**
 * 選んだ骨のまわりを映す球（その骨を中心に、骨の大きさの 2.4 倍・4cm 以上。有頭骨なら手根骨8個と中手骨の底、軸椎なら環椎と第3頚椎、篩骨なら眼窩と鼻腔のまわり）
 */
export function nearSphere(term: { center: Vec3; radius: number }): { center: Vec3; radius: number } {
  return { center: term.center, radius: Math.max(0.04, term.radius * 2.4) };
}

/**
 * 選んだ骨へ寄る必要があるか。今の映す範囲（注視点と半径）にその骨がみな入り、骨が範囲の 25% 以上の大きさなら寄らない
 * （すでに手根骨に寄っているときに、名前を押すたびにカメラが動かないように）
 */
export function zoomNeeded(view: { target: Vec3; radius: number }, term: { center: Vec3; radius: number }): boolean {
  const d = Math.hypot(term.center[0] - view.target[0], term.center[1] - view.target[1], term.center[2] - view.target[2]);
  return !(term.radius / view.radius >= 0.25 && d + term.radius <= view.radius);
}

/**
 * 寄せて映す球（ピンの点と半径がみな入る球）。ピンは右側に打ってあるので、右の骨にそのまま使える。
 * 半径は少し余白を足し、小さすぎない（指で回せる広さ 3.5cm 以上）
 */
export function closeUpSphere(ids: string[]): { center: Vec3; radius: number } | null {
  const spheres = ids.flatMap((id) => {
    const pin = pins[id];
    if (!pin) return [];
    const area = extentOf(id);
    if (area) return [{ at: area.c, r: area.r }];
    return pin.region ? [{ at: pin.region.c, r: pin.region.r }] : pin.at.map((at) => ({ at, r: pin.r }));
  });
  if (!spheres.length) return null;
  const lo = [0, 1, 2].map((k) => Math.min(...spheres.map((s) => s.at[k] - s.r)));
  const hi = [0, 1, 2].map((k) => Math.max(...spheres.map((s) => s.at[k] + s.r)));
  const center = [0, 1, 2].map((k) => (lo[k] + hi[k]) / 2) as Vec3;
  const radius = Math.max(...spheres.map((s) => Math.hypot(s.at[0] - center[0], s.at[1] - center[1], s.at[2] - center[2]) + s.r));
  return { center, radius: Math.max(0.035, radius * 1.25) };
}

export type ApplyResult = "ok" | "stale" | "missing";

export interface OsteologyStage {
  /** 表示する。ok＝見せた、stale＝あとの頼みに替わった、missing＝右の骨の部品が無い（読み込めないときは例外） */
  apply: (state: StageState, moveCamera?: boolean) => Promise<ApplyResult>;
  /** 今の state の向きへ戻す（「視点を戻す」と同じ） */
  current: () => StageState | null;
  /** 画面を離れるとき・節を移るときの片付け（共有の viewer は壊さない） */
  clear: () => void;
}

/**
 * boneId の骨を見せる3D（state.bone で節ごとに替えられる）。neighbors は周囲の骨（周囲の範囲でふだんの色で見せる骨）。
 * look はレッスンの「じゃまな所を外す」見せ方（頭蓋冠・下顎骨）。その骨を「この骨だけ」で見せる間、いつも同じように外す
 * together はレッスンの「一緒に見せる語」（関節の相手の骨と靱帯）。boneId を「この骨だけ」で見せる間、いつも添える
 */
export function osteologyStage(ctx: AppContext, boneId: string, neighbors: string[], lessonLook: BoneLook | null = null, lessonTogether: string[] = []): OsteologyStage {
  const { viewer } = ctx;
  let generation = 0;
  let shown: StageState | null = null;

  /** この骨だけの範囲で、一緒に見せる語（節に書けばそれ。書かなければ、レッスンの骨を見せる間はレッスンのもの） */
  const companions = (state: StageState): string[] =>
    state.scope !== "single" ? [] : state.together ?? ((state.bone ?? boneId) === boneId ? lessonTogether : []);

  const camera = (state: StageState, parts: string[]) => {
    const from = [...(isStepOnlyView(state.view) ? STEP_VIEWS[state.view] : VIEW_DIRECTIONS[state.view])] as Vec3;
    const animate = animateCamera();
    const term = ctx.index.terms[state.bone ?? boneId];
    const center = viewer.partCenter(parts) ?? term.center;
    // 3Dの上の端には向きの言葉・?・⤢・向きの目印が重なるので、少し引いて、映す物を少し下へ寄せる（注視点を上へずらす）
    const frame = (at: Vec3, radius: number) => viewer.closeIn([at[0], at[1] + radius * 0.1, at[2]], radius, animate, from);
    const picked = state.scope !== "single" && state.near ? ctx.index.terms[state.near.id] : undefined;
    if (picked) {
      const near = nearSphere(picked);
      frame(near.center, near.radius);
      return;
    }
    const joined = companions(state).length > 0;
    const focus = (state.scope !== "single" || joined) && state.focus?.length ? focusSphere(ctx.index.terms, state.focus, !joined && state.side !== "right") : null;
    if (focus) {
      frame(focus.center, focus.radius * (state.zoom ?? 1));
      return;
    }
    if (state.scope === "whole") {
      const [lo, hi] = ctx.index.bounds;
      const arm = ctx.index.terms.humerus;
      const forearm = ctx.index.terms.radius;
      if (state.frame === "arms" && arm && forearm) {
        // 上腕骨の上の端から橈骨の下の端まで（左右の腕が入る広さ）
        const top = arm.center[1] + arm.radius;
        const bottom = forearm.center[1] - forearm.radius;
        frame([0, (top + bottom) / 2 - 0.03, (arm.center[2] + forearm.center[2]) / 2], Math.max(0.3, (top - bottom) * 0.62));
      } else if (state.frame === "upper") frame([0, center[1] - 0.06, center[2] * 0.5], 0.36);
      else frame([(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2], (hi[1] - lo[1]) * 0.57);
      return;
    }
    const near = state.closeUp?.length ? closeUpSphere(state.closeUp) : null;
    if (near) frame(near.center, state.scope === "around" ? near.radius * 1.6 : near.radius);
    else frame(center, term.radius * (state.scope === "around" ? 1.9 : 1.12));
  };

  const apply = async (state: StageState, moveCamera = true): Promise<ApplyResult> => {
    const mine = ++generation;
    viewer.teethAsJaw = true;
    const beside = companions(state);
    // 靱帯・半月は関節の系統、骨に付く筋は筋の系統の部品（一緒に見せる節でだけ読み込む）
    const systems = ["skeletal", ...["joints", "muscular"].filter((system) => beside.some((id) => termById.get(id)?.system === system))];
    await viewer.show(state.scope === "whole" ? { systems: ["skeletal"], body: true } : { systems });
    if (mine !== generation || ctx.signal.aborted) return "stale";
    const main = state.bone ?? boneId;
    const wanted = state.look !== undefined ? state.look : lessonLook;
    const look = wanted && state.scope === "single" && wanted.bone === main ? wanted : null;
    const removed = new Set((look?.hide ?? []).flatMap((id) => ctx.index.terms[id]?.elements ?? []));
    const bone = shownParts(ctx, main).filter((element) => !removed.has(element));
    if (!bone.length) return "missing";
    const overlay = state.overlay ? rightParts(ctx, state.overlay) : [];
    // 切って中を見せるのは、この骨だけの範囲で（全身で切ると、ほかの骨の切り口も出る）
    const cut = state.scope === "single" ? state.cut ?? (look?.cut ? { ...look.cut, show: [] } : null) : null;
    const inside = cut ? cut.show.flatMap((id) => rightParts(ctx, id)) : [];
    viewer.setVisibleParts(state.scope === "single" ? [...bone, ...beside.flatMap((id) => shownParts(ctx, id)), ...overlay, ...inside] : null);
    viewer.setSection(cut ? { axis: "z", at: cut.at, keep: 1, normal: cut.normal } : null);
    if (state.reveal) {
      viewer.reveal(state.reveal.correct, state.reveal.wrong, !!state.reveal.isolate, state.reveal.tap);
    } else if (state.scope === "whole") {
      // 薄くする語は塗り分けから外す（塗った骨は強調の扱いになり、薄くならない）
      const marks = (state.paint ?? []).filter(([id]) => !state.glow.includes(id) && !state.faded?.includes(id));
      viewer.highlight(state.glow, { side: state.side === "right" ? -1 : undefined, marks: marks.length ? marks : undefined, ...(state.near?.fade || state.isolate ? { isolate: true } : {}) });
    } else {
      viewer.highlight(state.glow, {
        side: state.side === "right" ? -1 : undefined,
        isolate: state.scope === "around",
        keep: state.scope === "around" ? [main, ...neighbors] : [main],
        // 重ねる骨は骨の色で半透明に（関節窩が透けて見える）
        marks: state.overlay ? [[state.overlay, BONE]] : undefined,
        seeThrough: !!state.overlay,
      });
    }
    viewer.setLabel(state.label?.termId ?? null, state.label?.text ?? "");
    viewer.setPeel([], state.faded ?? []);
    viewer.hideCompass(!!state.hideCompass);
    if (moveCamera) camera(state, bone);
    shown = state;
    return "ok";
  };

  return {
    apply,
    current: () => shown,
    clear: () => {
      generation++;
      shown = null;
      viewer.onPick = null;
      viewer.teethAsJaw = false;
      viewer.onViewMoved = null;
      viewer.select(null);
      viewer.setLabel(null);
      viewer.setVisibleParts(null);
      viewer.setSection(null);
      viewer.setPeel([], []);
      viewer.highlight([]);
      viewer.hideCompass(false);
      viewer.setFrameInset(0);
    },
  };
}
