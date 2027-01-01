import { isDrawn, pins, type ModelIndex, type Term } from "./content";
import type { Vec3 } from "./landmarks";
import { hasMeasuredView, questionView } from "./point-views";

/**
 * 語を見せる「代表の向き」（docs/使えそうな素材とUI.md 組み合わせ2）: 前から・横から・見やすい向きの2〜3つ。
 * 自由に回すだけだと、空間の把握が苦手な人は成績が下がったという研究があるので、決まった向きから順に見せる。
 *
 * 前から・横からは「体（骨・器官）のどこにあるか」を見る向きなので、骨・器官の部位では骨・器官の全体が入る広さで映す。
 * 見やすい向きは、部位なら面の正面から寄った所、ほかの語なら測った見える向き（content/point-views.json）か語に書いた向き。
 * それが前からと同じ語では出さない（前から・横からの2つ）。
 * 前から・横からでは点にしか見えない小さな語（SMALL）では、見やすい向きから寄る「近くで」にし、体のどこかを見せたあと形を見せて終わる
 */
export type AngleKey = "front" | "side" | "best";

export interface TermAngle {
  key: AngleKey;
  label: string;
  /** カメラを置く向き。best の部位（ピン）では無し（viewer.focus がピンの向きから映す） */
  from?: Vec3;
  /** 前から・横からで映す所（中心と、画面に入れる半径） */
  frame?: { center: Vec3; radius: number };
}

/** 体のまん中とみなす幅（m）。それより外なら、その側の横から見る（右の語は右から。反対側からだと体の向こうになる） */
const MIDLINE = 0.012;

/** 前から・横からでは点にしか見えない語の大きさ（半径 m） */
const SMALL = 0.03;
/** 「近くで」で映す広さの下限（半径 m。まわりの形も少し入るように） */
const CLOSEST = 0.022;

/**
 * 前から映す所。左右の形が体のまん中の近くで並ぶ語（鎖骨・腎臓など）は、体のまん中を中心に両方が入る広さで映す
 * （右だけを中心にすると、iPad の縦のように幅の狭い3Dで、左の形が端で切れる）
 */
function frontFrame(center: Vec3, size: number, radius: number): { center: Vec3; radius: number } {
  const x = Math.abs(center[0]);
  if (x <= MIDLINE || x >= size) return { center, radius };
  return { center: [0, center[1], center[2]], radius: Math.max(radius, (x + size) * 1.15) };
}

export function termAngles(term: Term, index: Pick<ModelIndex, "terms">): TermAngle[] {
  const shape = index.terms[term.id];
  // 図・境界で示す語と、図を重ねて見せる語は、3Dの向きを変えても見えるものが変わらない
  if (!shape || isDrawn(term) || term.seePlate) return [];
  const center = shape.center as Vec3;
  const pin = !!pins[term.id];
  const radius = pin ? Math.max(0.06, shape.radius * 1.25) : Math.max(0.12, shape.radius * 2.4);
  const frame = { center, radius };
  const side: Vec3 = center[0] > MIDLINE ? [1, 0, 0] : [-1, 0, 0];
  const angles: TermAngle[] = [
    { key: "front", label: "前から", from: [0, 0, 1], frame: pin ? frame : frontFrame(center, shape.radius, radius) },
    { key: "side", label: "横から", from: side, frame },
  ];
  if (pin) angles.push({ key: "best", label: "見やすい向き" });
  else {
    const best = hasMeasuredView(term.id) || term.from ? questionView(term) : null;
    const length = best ? Math.hypot(...best) : 1;
    const same = (v: Vec3) => !best || (best[0] * v[0] + best[1] * v[1] + best[2] * v[2]) / length > 0.97;
    if (shape.radius < SMALL) {
      angles.push({ key: "best", label: "近くで", from: best ?? [0, 0, 1], frame: { center, radius: Math.max(CLOSEST, shape.radius * 2.2) } });
    } else if (best && !same([0, 0, 1]) && !same(side)) angles.push({ key: "best", label: "見やすい向き", from: best });
  }
  return angles;
}

/** レッスンで順に見せる並び。見やすい向きがあればそれで終わり、無ければ前へ戻る（横が見やすい語は横で終わる） */
export function tourOrder(term: Term, angles: TermAngle[]): AngleKey[] {
  if (!angles.length) return [];
  if (angles.some((angle) => angle.key === "best")) return ["front", "side", "best"];
  const best = hasMeasuredView(term.id) || term.from ? questionView(term) : null;
  return best && Math.abs(best[0]) > Math.abs(best[2]) ? ["front", "side"] : ["front", "side", "front"];
}
