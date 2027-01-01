import { organOfUnit, organTerms, pins, regionSystems, termById, terms, type ModelIndex, type Term } from "../content";
import { beginnerOrgan, courseLesson, inCourse } from "../course";
import { landmarkAt, type Vec3 } from "../landmarks";
import type { AnatomyViewer, SceneSpec } from "../viewer";

export interface AppContext {
  viewer: AnatomyViewer;
  index: ModelIndex;
  panel: HTMLElement;
  /** 3Dの上に出す一言（空文字で消す）。inPanel は欄にも同じ文があるとき: 欄をたたんで3Dを大きくしている間だけ出す */
  hint: (text: string, inPanel?: boolean) => void;
  /** 3Dの右下に置くボタン類 */
  tools: HTMLElement;
  /**
   * スマホの縦向きで3Dをたたむ（false で戻す）。画面を移ると戻る。true は3Dごと隠す（調べる・記録・設定など3Dを使わない画面）。
   * 文字を渡すと、その文字の細い帯（「3Dで見る：次のレッスンの語」など）を残し、押すと3Dを出す（3Dにその画面の語が光っている画面）
   */
  fold: (on: boolean | string) => void;
  /** 説明をたたんで3Dを大きくする（false で戻す。3Dの右上の ⤢ と同じ）。changed は ⤢ でも変わったときに呼ばれる（画面を移ると外れる） */
  expand: (on: boolean, changed?: (on: boolean) => void) => void;
  /** 画面を離れると abort される */
  signal: AbortSignal;
  /** ほかの画面へ移る前に確かめる文（null でやめる）。レッスンの途中で、うっかりタブを押して進み具合を失わないように */
  guard: (message: string | null) => void;
  /**
   * 同じ画面の中でアドレスが変わったとき（図鑑で語を選んで「戻る」を押したなど）に呼ぶ関数。true を返せば画面を作り直さない。
   * 画面を移ると消える
   */
  stay: (handler: ((arg: string) => boolean) | null) => void;
  /**
   * 画面を離れるときに覚えておく途中の様子（何問目か・旅のどこかなど）を渡す関数。戻ったときに kept で受け取る。
   * アプリを開いている間だけ残る（docs/元の項目へ戻る.md）
   */
  keep: (state: () => unknown) => void;
  /** 「‹」などでこの画面へ戻ってきたとき、離れたときに keep で渡したもの。はじめて開いたときは undefined */
  kept?: unknown;
  /** 画面を描き終えてから呼ぶ関数（戻ったときの時期・位置合わせなど） */
  after: (run: () => void) => void;
  /** 同じ画面の中で、項目から別の項目へ飛ぶ（図鑑の「つながり」の語など）。元の項目を道に残し、「‹」で戻れるようにする */
  step: (change: () => void) => void;
}

/** レッスンの途中で画面を離れるときの確認 */
export const LEAVE_LESSON = "レッスンの途中です。ここでやめると、このレッスンは学んだことにならず、復習にも入りません。やめますか？";

/**
 * 3Dでタップした部品のその点にある語。骨・器官の部位（ピン）の上なら、骨・器官ではなく部位。
 * within があれば、その語（臓器の図の語など）を先に選ぶ。初心者モードでは、初心者コースの外の部位は選ばない（骨・器官になる）
 */
export function termAt(ctx: AppContext, elementId: string | null, point: Vec3 | null, within?: Set<string>): Term | null {
  const ids = elementId ? ctx.viewer.termsOf(elementId) : [];
  const termId = (within && ids.find((id) => within.has(id))) ?? ids[0];
  const parts = elementId && point
    ? terms.filter((term) => term.of && (within ? within.has(term.id) : inCourse(term.id)) && pins[term.id] && ctx.index.terms[term.id]?.elements.includes(elementId))
    : [];
  const part = point ? landmarkAt(point, parts, 0.002) : null;
  return part ?? (termId ? termById.get(termId) ?? null : null);
}

/**
 * 筋の「動きを見る」（term-card の motion）。骨を動かし、起始〜停止の距離の文を返す。やめたら筋に寄り直す。
 * before は動かす前の用意（図鑑で骨格を表示に加える、など）。そのときは読み込んでから文を返す。
 */
export function motionPlayer(ctx: AppContext, term: Term, before?: () => Promise<void>): ((on: boolean) => string | Promise<string>) | undefined {
  if (!term.motion) return undefined;
  const play = () => {
    const lengths = ctx.viewer.playAction(term.id);
    ctx.hint("緑＝起始・紫＝停止。帯が縮むと骨が動く");
    if (!lengths) return "筋が縮むと、起始（緑）と停止（紫）が近づいて骨が動く。";
    const cm = (m: number) => (m * 100).toFixed(1);
    return `起始〜停止の距離 ${cm(lengths.from)}cm → ${cm(lengths.to)}cm（${Math.round((1 - lengths.to / lengths.from) * 100)}%縮む）`;
  };
  return (on) => {
    if (!on) {
      ctx.viewer.playAction(null);
      ctx.viewer.focus(term.id, 3.2);
      ctx.hint("");
      return "";
    }
    return before ? before().then(play) : play();
  };
}

/**
 * 系統を見せるときの既定の組み合わせ。骨格以外は骨格を半透明で添えて、体のどこにあるかを分かりやすくする。
 * 基本の用語（方向・面・運動）は骨格の上に図を描く。関節・靱帯は、どの骨をつなぐかが分かるよう骨を少し濃く添える。
 * 局所解剖は、そのレッスン（無ければ系統全体）の語の境界と中を通る語の系統を読み込む（ほかの語は隠して見せる）。
 * 基本の用語の体の部位（region の語のレッスン）も同じく、目安の骨・筋と中の器官の系統を読み込む。
 * 臓器の場面のレッスン（心臓など。content/organs.json）は、その臓器と大血管だけを見せる（体の中の血管に埋もれないように）。
 * 臓器の図の立体と同じく、臓器の語の系統はみな読み込む（膝関節のレッスンで骨も、縦隔で気管・食道も見えるように）。
 * 初心者コースのレッスンも、語がみな1つの臓器のものなら同じ（beginnerOrgan）。
 */
export function sceneFor(system: string, unitId?: string): SceneSpec {
  const organ = organOfUnit(unitId) ?? beginnerOrgan(unitId);
  if (organ) {
    const ids = organTerms(organ);
    const others = [...ids, ...(unitId ? (courseLesson(unitId)?.terms ?? []).map((term) => term.id) : [])]
      .flatMap((id) => { const term = termById.get(id); return term ? [term.system, ...landmarkHomes(term)] : []; })
      .filter((id) => id && id !== system);
    return { systems: [system, ...new Set(others)], organ: organ.id };
  }
  if (system === "basics") {
    const unit = unitId ? courseLesson(unitId) : undefined;
    const regions = (unit?.terms ?? []).flatMap((term) => (term.region ? [term.region] : []));
    if (!regions.length) return { systems: ["skeletal"], body: true };
    const needed = [...new Set(regions.flatMap(regionSystems))];
    return { systems: needed.length ? needed : ["skeletal"], context: needed.length ? ["skeletal"] : [], body: true, contextOpacity: 0.3 };
  }
  if (system === "joints") return { systems: ["joints"], context: ["skeletal"], body: true, contextOpacity: 0.34 };
  if (system === "regional") {
    const unit = unitId ? courseLesson(unitId) : undefined;
    const regions = (unit?.terms ?? []).flatMap((term) => (term.region ? [term.region] : []));
    const needed = regions.length ? [...new Set(regions.flatMap(regionSystems))] : ["muscular", "nervous", "cardiovascular", "joints", "lymphatic"];
    return { systems: needed, context: ["skeletal"], body: true, contextOpacity: 0.3 };
  }
  // ほかの系統の器官の上のピンの語（舌の上の舌乳頭・腕頭静脈の静脈角など）があれば、その器官の系統を添える（その語の部品はタップで選べる。viewer の borrowed）
  const homes = unitId ? [...new Set((courseLesson(unitId)?.terms ?? []).flatMap((term) => landmarkHomes(term)))].filter((id) => id !== system && id !== "skeletal") : [];
  return { systems: [system], context: [...(system === "skeletal" ? [] : ["skeletal"]), ...homes], body: true };
}

let specSystem: Map<string, string> | null = null;
/**
 * 骨・器官の部位（of のある語）の部品が入る、語の系統のほかの系統: 親の器官の系統と、parts に書いたほかの器官の系統
 * （部品はその部品を使う語の系統の GLB に入り、部位の語は置き場を決めない。scripts/build-models.mjs）
 */
export function landmarkHomes(term: Term): string[] {
  if (!term.of) return [];
  if (!specSystem) {
    specSystem = new Map();
    for (const other of terms) if (!other.of) for (const spec of other.parts ?? []) if (!specSystem.has(spec)) specSystem.set(spec, other.system);
  }
  const out = new Set<string>();
  const host = termById.get(term.of);
  if (host) out.add(host.system);
  for (const spec of term.parts ?? []) { const system = specSystem.get(spec); if (system) out.add(system); }
  out.delete(term.system);
  return [...out];
}
