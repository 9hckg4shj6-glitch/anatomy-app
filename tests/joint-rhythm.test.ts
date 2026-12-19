import * as THREE from "three";
import jointsJson from "../content/joints.json";
import pinsJson from "../content/pins.json";
import { elevationOf, expandRhythm, withFollowers, type FollowJoint } from "../src/joint-rhythm";

// 骨の動きの見直し（docs/動きの図鑑.md「骨の動きの見直し」）: 連動（肩甲上腕リズム・膝蓋骨・頚椎）で骨が外れたり
// 離れたりしないことを、骨の部位のピン（content/pins.json）を動かして確かめる。
type Joint = FollowJoint & { moves: string[]; slide?: boolean; side?: "left"; mid?: boolean; only?: string[] };
const joints = jointsJson as unknown as Record<string, Joint>;
const pins = pinsJson as unknown as Record<string, { at: [number, number, number][] }>;
const pin = (id: string) => new THREE.Vector3(...pins[id].at[0]);

/** アプリ（src/viewer.ts）と同じく、骨（語）の右側の点を、その骨を動かす関節で根元から順に動かす（only のある関節は除く） */
function place(bone: string, point: THREE.Vector3, raw: Record<string, number>): THREE.Vector3 {
  const angles = expandRhythm(joints, raw);
  const matrix = new THREE.Matrix4();
  for (const [id, joint] of Object.entries(joints)) {
    if (!joint.moves.includes(bone) || joint.side === "left" || joint.only) continue;
    const angle = angles[id] ?? 0;
    if (!angle) continue;
    const axis = new THREE.Vector3(...(joint.axis as [number, number, number])).normalize();
    if (joint.slide) {
      matrix.multiply(new THREE.Matrix4().makeTranslation(axis.multiplyScalar(angle / 1000)));
      continue;
    }
    const pivot = new THREE.Vector3(...(joint.pivot as [number, number, number]));
    matrix.multiply(new THREE.Matrix4().makeTranslation(pivot)).multiply(new THREE.Matrix4().makeRotationAxis(axis, THREE.MathUtils.degToRad(angle)))
      .multiply(new THREE.Matrix4().makeTranslation(pivot.clone().negate()));
  }
  return point.clone().applyMatrix4(matrix);
}

describe("肩甲上腕リズム（鎖骨・肩甲骨・上腕骨）", () => {
  // 肩鎖関節の回す中心（骨の形から当てはめた所。scripts/joints.mjs）
  const ac = new THREE.Vector3(...(joints["scap-r3"].pivot as [number, number, number]));
  const poses: Record<string, number>[] = [
    ...[30, 60, 90, 120, 150].map((a) => ({ "shoulder-abd": a })),
    ...[45, 90, 135, 160].map((a) => ({ "shoulder-flex": a })),
    { "shoulder-flex": 60, "shoulder-abd": 40 },
    { girdle: 25 }, { girdle: -6 }, { "girdle-protract": 15 }, { "scapula-rot": 25, "shoulder-abd": -25 },
  ];

  it("肩鎖関節が外れない（鎖骨の外側端と肩甲骨の肩峰の端が一緒に動く）", () => {
    for (const pose of poses) {
      const clavicle = place("clavicle", ac, pose), scapula = place("scapula", ac, pose);
      expect(clavicle.distanceTo(scapula), JSON.stringify(pose)).toBeLessThan(0.001);
    }
  });

  it("肩関節が外れない（上腕骨頭の中心は肩甲骨の関節窩について行く）", () => {
    const head = new THREE.Vector3(...(joints["shoulder-flex"].pivot as [number, number, number]));
    for (const pose of poses) expect(place("humerus", head, pose).distanceTo(place("scapula", head, pose)), JSON.stringify(pose)).toBeLessThan(0.001);
  });

  it("肩関節の角度は胸郭に対する上腕の角度（外転 90° で上腕が水平、前方挙上 90° で前を向く）", () => {
    const head = new THREE.Vector3(...(joints["shoulder-flex"].pivot as [number, number, number]));
    const elbow = new THREE.Vector3(...(joints.elbow.pivot as [number, number, number]));
    const shaft = (pose: Record<string, number>) => place("humerus", elbow, pose).sub(place("humerus", head, pose)).normalize();
    const rest = shaft({});
    const abducted = shaft({ "shoulder-abd": 90 });
    expect(THREE.MathUtils.radToDeg(abducted.angleTo(rest))).toBeCloseTo(90, 0);
    expect(abducted.x).toBeLessThan(-0.9); // 外側（本人の右）へ水平
    const flexed = shaft({ "shoulder-flex": 90 });
    expect(flexed.z).toBeGreaterThan(0.9);
  });

  it("腕を上げると肩甲骨が上方回旋（下角が外へ）・後傾し、鎖骨が挙上する（Holzbaur 2005 の模型の係数）", () => {
    const angle = pin("inferior-angle-of-scapula");
    const up = place("scapula", angle, { "shoulder-abd": 150 });
    expect(up.x).toBeLessThan(angle.x - 0.05); // 下角が外側へ 5cm 以上
    expect(place("clavicle", ac, { "shoulder-abd": 150 }).y).toBeGreaterThan(ac.y + 0.02);
    // 上方回旋の角度: 挙上の約 0.4 倍
    expect(expandRhythm(joints, { "shoulder-abd": 150 })["scap-r3"]).toBeCloseTo(150 * 0.396, 0);
  });

  // 胸郭は前後に平たい楕円なので、下角が側面へ回り込むと中心からの距離は少し変わる。骨の面のすき間は scripts/joint-check/audit.mjs で測る
  it("腕を上げても肩甲骨の下角と上角は胸郭から離れない（胸の中心〈正中・前後の中ほど〉からの水平の距離が 3.5cm 以上変わらない）", () => {
    const center = (p: THREE.Vector3) => new THREE.Vector2(p.x, p.z - 0.09).length();
    for (const id of ["inferior-angle-of-scapula", "superior-angle-of-scapula"]) {
      const p = pin(id);
      for (const pose of poses.slice(0, 9)) expect(Math.abs(center(place("scapula", p, pose)) - center(p)), `${id} ${JSON.stringify(pose)}`).toBeLessThan(0.035);
    }
  });

  it("挙上の角度は伸展（後ろ）と体に寄せる内転では肩甲骨を回さない", () => {
    expect(elevationOf(joints, { "shoulder-abd": 90 })).toBeCloseTo(90, 0);
    // 安静位の上腕骨は少し外へ開いているので、屈曲の軸のまわりに回すと挙上の角度は少し小さい
    expect(elevationOf(joints, { "shoulder-flex": 120 })).toBeGreaterThan(112);
    expect(elevationOf(joints, { "shoulder-flex": -40 })).toBeLessThan(1);
    expect(elevationOf(joints, { "shoulder-abd": -25 })).toBeLessThan(1);
    expect(elevationOf(joints, { "shoulder-flex-l": 90 }, "-l")).toBeCloseTo(elevationOf(joints, { "shoulder-flex": 90 }), 5); // 左右で同じ
  });

  it("連動する関節は先導する関節があるときだけ出てくる", () => {
    expect(withFollowers(joints, ["elbow"])).toEqual(["elbow"]);
    expect(withFollowers(joints, ["shoulder-abd"])).toEqual(expect.arrayContaining(["sc-elevate", "scap-r3", "hum-un-r3"]));
    expect(withFollowers(joints, ["shoulder-flex-l"])).toEqual(expect.arrayContaining(["scap-r3-l", "hum-un-r1-l"]));
    expect(withFollowers(joints, ["shoulder-flex-l"])).not.toContain("scap-r3");
    expect(withFollowers(joints, ["knee"])).toEqual(expect.arrayContaining(["patella", "patella-y", "patella-z"]));
  });
});

describe("膝蓋骨", () => {
  it("膝を曲げても膝蓋靱帯（膝蓋骨尖〜脛骨粗面）の長さが変わらない", () => {
    const apex = pin("apex-of-patella"), tuberosity = pin("tibial-tuberosity");
    const rest = apex.distanceTo(tuberosity);
    for (const knee of [15, 30, 60, 90, 120, 140]) {
      const length = place("patella", apex, { knee }).distanceTo(place("tibia", tuberosity, { knee }));
      expect(Math.abs(length - rest) * 1000, `${knee}°`).toBeLessThan(1.5);
    }
  });

  it("膝蓋骨は大腿骨について行き、膝を曲げると下へ滑りながら前を向いたまま回る（MyoLeg の角度）", () => {
    const base = pin("base-of-patella");
    const bent = place("patella", base, { knee: 90 });
    expect(bent.y).toBeLessThan(base.y - 0.02);
    expect(expandRhythm(joints, { knee: 90 }).patella).toBeGreaterThan(65);
    expect(expandRhythm(joints, { knee: 90 }).patella).toBeLessThan(80);
    // 股関節で動かしても膝蓋骨と大腿骨は一緒
    expect(joints["hip-flex"].moves).toContain("patella");
    expect(joints.knee.moves).not.toContain("patella");
  });
});

describe("頚椎", () => {
  it("首を回すのは環軸関節が半分・下の頚椎が半分、横に倒すのは頚椎の高さごとに分ける", () => {
    const turn = expandRhythm(joints, { neck: 60 });
    expect(turn["neck-c1"]).toBeCloseTo(30, 5);
    const lower = ["neck-rot-c2", "neck-rot-c3", "neck-rot-c4", "neck-rot-c5", "neck-rot-c6"].reduce((s, id) => s + turn[id], 0);
    expect(lower).toBeCloseTo(30, 5);
    const side = expandRhythm(joints, { "neck-side": 24 });
    const total = ["neck-c0", "neck-side-c2", "neck-side-c3", "neck-side-c4", "neck-side-c5", "neck-side-c6"].reduce((s, id) => s + side[id], 0);
    expect(total).toBeCloseTo(24, 5);
    for (const id of ["neck-side-c2", "neck-side-c3", "neck-side-c4", "neck-side-c5", "neck-side-c6"]) expect(side[id], id).toBeLessThan(6);
  });
});
