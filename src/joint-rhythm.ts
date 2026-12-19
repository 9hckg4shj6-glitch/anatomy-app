/**
 * 関節の連動（content/joints.json の follow。docs/動きの図鑑.md「骨の動きの見直し」）。
 * 運動の用語・筋の作用・関節と筋の動きで決めた角度（腕を上げる角度・膝を曲げる角度など）から、一緒に動く関節の角度を足す。
 * - 肩甲上腕リズム: 腕を上げると鎖骨が挙上・後退し、肩甲骨が上方回旋・後傾する（Holzbaur ら 2005 の模型〈BSD 3-Clause〉の
 *   de Groot & Brand 2001 の回帰。筋の計算〈scripts/upper-limb/arm.py〉も同じ回帰に合わせる）。肩関節の角度は胸郭に対する上腕の角度（上肢の挙上の角度）
 * - 膝蓋骨: 膝を曲げると大腿骨の膝蓋面の上を滑りながら回る（回る角度は MyoLeg〈Rajagopal ら 2016〉、位置は骨の形から）
 * - 頚椎: 首を回す・横に倒すのを環軸関節と下の頚椎に分ける
 * follow は { 先導する関節: 多項式の係数 }。先導する関節の角度 x（ラジアン）から Σ c_k x^k（ラジアン。slide の関節は m）を足す。
 * 先導する関節に "elevation"（左は "elevation-l"）と書くと、肩関節の屈曲・外転の角度から求めた上肢の挙上の角度を使う。
 * 型だけを読むので、scripts/joint-check/pose.mjs からもそのまま読める（ほかのファイルを import しない）
 */

type Vec = [number, number, number];

export interface FollowJoint {
  pivot: Vec | number[];
  axis: Vec | number[];
  slide?: boolean;
  follow?: Record<string, number[]>;
}

const RAD = Math.PI / 180;

function rotate(v: number[], axis: number[], deg: number): number[] {
  const l = Math.hypot(axis[0], axis[1], axis[2]);
  const [x, y, z] = [axis[0] / l, axis[1] / l, axis[2] / l];
  const t = deg * RAD, c = Math.cos(t), s = Math.sin(t), C = 1 - c;
  return [
    (x * x * C + c) * v[0] + (x * y * C - z * s) * v[1] + (x * z * C + y * s) * v[2],
    (y * x * C + z * s) * v[0] + (y * y * C + c) * v[1] + (y * z * C - x * s) * v[2],
    (z * x * C - y * s) * v[0] + (z * y * C + x * s) * v[1] + (z * z * C + c) * v[2],
  ];
}

/** 先導する関節が姿勢に入っているか（肩の挙上は肩関節の屈曲・外転のどちらか） */
function present(leader: string, angles: Record<string, number>): boolean {
  if (leader === "elevation" || leader === "elevation-l") {
    const s = leader === "elevation" ? "" : "-l";
    return `shoulder-flex${s}` in angles || `shoulder-abd${s}` in angles;
  }
  return leader in angles;
}

/**
 * 上肢の挙上の角度（°）: 上腕骨の長軸が安静位からどれだけ上がったか。後ろへ上げる（伸展）ときは肩甲骨はほとんど上方回旋しないので、
 * 挙上の面が後ろ（伸展）へ向くほど 0 に近づける（真横から前は 1、後ろ 20° から 60° で 1 → 0。真横を 0°・前を 90° とした挙上の面の角度）
 */
export function elevationOf(joints: Record<string, FollowJoint>, angles: Record<string, number>, side: "" | "-l" = ""): number {
  const flex = joints[`shoulder-flex${side}`], abd = joints[`shoulder-abd${side}`], rot = joints[`shoulder-rot${side}`];
  if (!flex || !abd || !rot) return 0;
  // 安静位の上腕骨の向き（肩関節の回旋の軸。左の関節は折り返しで軸の向きが反対になっているので戻す）
  const rest = (rot.axis as number[]).map((v) => (side ? -v : v));
  const d = rotate(rotate(rest, abd.axis as number[], angles[`shoulder-abd${side}`] ?? 0), flex.axis as number[], angles[`shoulder-flex${side}`] ?? 0);
  const cos = Math.max(-1, Math.min(1, (d[0] * rest[0] + d[1] * rest[1] + d[2] * rest[2]) / Math.hypot(...d) / Math.hypot(...rest)));
  const elevation = Math.acos(cos) / RAD;
  // 挙上の面: 外側（右腕は -x、左腕は +x）と前（+z）
  const lateral = side ? d[0] : -d[0];
  const forward = d[2];
  if (Math.hypot(lateral, forward) < 1e-6) return elevation;
  const plane = Math.atan2(forward, lateral) / RAD;
  // 体の前を内へ横切る向き（135° より内側）も、腕を体に寄せるだけ（筋の作用の図で肩甲骨を回したときに腕を下げたままにする内転など）なので 0 へ
  const weight = plane < -60 || plane > 165 ? 0 : plane < -20 ? (plane + 60) / 40 : plane > 135 ? (165 - plane) / 30 : 1;
  return elevation * weight;
}

/** 姿勢の角度に、連動する関節の角度を足したもの（元の角度は変えない） */
export function expandRhythm(joints: Record<string, FollowJoint>, angles: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = { ...angles };
  const elevation: Record<string, number> = {};
  const lead = (leader: string): number => {
    if (leader === "elevation" || leader === "elevation-l") {
      elevation[leader] ??= elevationOf(joints, angles, leader === "elevation" ? "" : "-l");
      return elevation[leader];
    }
    return angles[leader] ?? 0;
  };
  for (const [id, joint] of Object.entries(joints)) {
    if (!joint.follow) continue;
    let value = 0;
    let any = false;
    for (const [leader, poly] of Object.entries(joint.follow)) {
      if (!present(leader, angles)) continue;
      any = true;
      const x = lead(leader) * RAD;
      let power = 1;
      for (const c of poly) {
        value += c * power;
        power *= x;
      }
    }
    if (!any) continue;
    out[id] = (angles[id] ?? 0) + (joint.slide ? value * 1000 : value / RAD);
  }
  return out;
}

/** ids の関節と、それに連動する関節（動きに出てくる関節を集めるとき用） */
export function withFollowers(joints: Record<string, FollowJoint>, ids: Iterable<string>): string[] {
  return Object.keys(expandRhythm(joints, Object.fromEntries([...ids].map((id) => [id, 0]))));
}
