import scapulaJson from "../content/osteology/upper/scapula.json";
import { pins } from "../src/content";
import { hitsPin, type Vec3 } from "../src/landmarks";
import { choiceOrder, hintSteps, judgeTap, nameable, wrongText } from "../src/osteology/answer";
import type { Lesson } from "../src/osteology/types";

const lesson = scapulaJson as unknown as Lesson;
const check = (id: string) => lesson.checks.find((c) => c.id === id)!;
const center = (id: string): Vec3 => {
  const pin = pins[id];
  if (pin.region) return pin.region.c as Vec3;
  return [0, 1, 2].map((k) => pin.at.reduce((s, p) => s + p[k], 0) / pin.at.length) as Vec3;
};
const RIGHT = "FJ3384";
const LEFT = "FJ3279";
const bone = [RIGHT, LEFT];

describe("骨学の学習の答え合わせ", () => {
  const spine = check("find-spine");
  const names = nameable(spine, lesson.targetIds);

  it("背景・骨の外のタップはまちがいにしない", () => {
    expect(judgeTap(null, spine.targetId, bone, names).kind).toBe("none");
    expect(judgeTap({ element: "FJ3368", point: center("spine-of-scapula") }, spine.targetId, bone, names).kind).toBe("none");
  });

  it("ピンの範囲（通常の問題と同じ許す幅）は正解。左の肩甲骨は折り返して比べる", () => {
    const at = pins["spine-of-scapula"].at[2] as Vec3;
    expect(judgeTap({ element: RIGHT, point: at }, spine.targetId, bone, names).kind).toBe("correct");
    expect(judgeTap({ element: LEFT, point: [-at[0], at[1], at[2]] }, spine.targetId, bone, names).kind).toBe("correct");
  });

  it("押した所が別の目印だと言い切れるときだけ名前を出し、その説明を見せる", () => {
    const acromion = center("acromion");
    const judged = judgeTap({ element: RIGHT, point: acromion, normal: pins["acromion"].n as Vec3 }, spine.targetId, bone, names);
    expect(judged).toEqual({ kind: "wrong", picked: "acromion" });
    expect(wrongText(spine, "acromion")).toBe(spine.confusions!["acromion"]);
    // 下角は肩甲棘の問題でも名前を言ってよい（授業の目印）
    const angle = judgeTap({ element: RIGHT, point: center("inferior-angle-of-scapula") }, spine.targetId, bone, names);
    expect(angle).toEqual({ kind: "wrong", picked: "inferior-angle-of-scapula" });
  });

  it("棘上窩と肩甲棘のように範囲が重なる所は、面の向きが合わなければ言い切らない", () => {
    // 棘上窩のピンの中で、肩甲棘の正解の範囲の外の点
    const supra = pins["supraspinous-fossa"];
    let point: Vec3 | null = null;
    const steps = [-0.015, -0.01, -0.005, 0, 0.005, 0.01, 0.015];
    for (const base of supra.at) for (const dx of steps) for (const dy of steps) for (const dz of steps) {
      const p: Vec3 = [base[0] + dx, base[1] + dy, base[2] + dz];
      if (!point && hitsPin(p, supra, 0) && !hitsPin(p, pins["spine-of-scapula"])) point = p;
    }
    expect(point).not.toBeNull();
    const backOfSpine = pins["spine-of-scapula"].n as Vec3; // 肩甲棘の後ろの面の向き
    expect(judgeTap({ element: RIGHT, point: point!, normal: backOfSpine }, spine.targetId, bone, names)).toEqual({ kind: "wrong", picked: null });
    const fossaFloor = supra.n as Vec3; // 棘上窩の底の向き
    expect(judgeTap({ element: RIGHT, point: point!, normal: fossaFloor }, spine.targetId, bone, names)).toEqual({ kind: "wrong", picked: "supraspinous-fossa" });
    // 言い切れなければ、形を見直す一言
    expect(wrongText(spine, null)).toBe(spine.generic);
  });

  it("どこか言い切れないタップ（肩甲骨の真ん中の広い面）は一般の説明", () => {
    const judged = judgeTap({ element: RIGHT, point: center("subscapular-fossa"), normal: [0, 0, 1] }, spine.targetId, bone, names);
    expect(judged.kind).toBe("wrong");
    if (judged.kind === "wrong") expect(judged.picked).toBeNull();
  });

  it("選択肢は毎回まぜ、正解を必ず含む", () => {
    const socket = check("name-socket");
    let seed = 0.13;
    const random = () => (seed = (seed * 9301 + 0.49297) % 1);
    const order = choiceOrder(socket, random);
    expect([...order].sort()).toEqual([...socket.choices!].sort());
    expect(order.filter((id) => id === socket.targetId)).toHaveLength(1);
  });

  it("ヒントは形から。別の角度で出しているときだけ、授業の向きへ戻すヒントがある", () => {
    expect(hintSteps(spine, spine.view)).toEqual(["shape"]);
    expect(hintSteps(spine, spine.practiceViews[0])).toEqual(["shape", "view"]);
  });
});
