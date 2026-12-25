import scapulaJson from "../content/osteology/upper/scapula.json";
import { pins } from "../src/content";
import type { Vec3 } from "../src/landmarks";
import { choiceOrder, hintSteps, judgeBoneTap, judgeTap, nameable, wrongText } from "../src/osteology/answer";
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
    const fossa = center("infraspinous-fossa");
    const judged = judgeTap({ element: RIGHT, point: fossa, normal: pins["infraspinous-fossa"].n as Vec3 }, spine.targetId, bone, names);
    expect(judged).toEqual({ kind: "wrong", picked: "infraspinous-fossa" });
    expect(wrongText(spine, "infraspinous-fossa")).toBe(spine.confusions!["infraspinous-fossa"]);
    // まだ教えていない肩峰は、押しても名前を言わない（形を見直す一言だけ）
    expect(judgeTap({ element: RIGHT, point: center("acromion"), normal: pins["acromion"].n as Vec3 }, spine.targetId, bone, names)).toEqual({ kind: "wrong", picked: null });
    // 下角は肩甲棘の問題でも名前を言ってよい（授業の目印）
    const angle = judgeTap({ element: RIGHT, point: center("inferior-angle-of-scapula") }, spine.targetId, bone, names);
    expect(angle).toEqual({ kind: "wrong", picked: "inferior-angle-of-scapula" });
  });

  it("棘上窩のピンは肩甲棘と重ならない（2026-12-16 に肩甲棘の上のくぼみの底へ置き直した）", () => {
    const supra = pins["supraspinous-fossa"];
    const spinePin = pins["spine-of-scapula"];
    for (const a of supra.at) for (const b of spinePin.at) {
      expect(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])).toBeGreaterThan(supra.r + spinePin.r); // 球どうしは重ならない（前は中心が 8〜10mm で重なっていた）
    }
  });

  it("範囲の中でも、面の向きが合わなければ名前を言い切らない（うすい板の裏の面）", () => {
    const supra = pins["supraspinous-fossa"];
    const point = supra.at[0] as Vec3;
    expect(judgeTap({ element: RIGHT, point, normal: supra.n as Vec3 }, spine.targetId, bone, names)).toEqual({ kind: "wrong", picked: "supraspinous-fossa" });
    // 前の面（胸側）から押した所は、ピンの球の中でも棘上窩とは言わない
    expect(judgeTap({ element: RIGHT, point, normal: [0, 0, 1] }, spine.targetId, bone, names)).toEqual({ kind: "wrong", picked: null });
    // 言い切れなければ、形を見直す一言
    expect(wrongText(spine, null)).toBe(spine.generic);
  });

  it("facing の問題は、ピンの球の中でも裏の面を正解にしない（肩甲下窩と棘下窩）", () => {
    const at = center("subscapular-fossa");
    const others = ["infraspinous-fossa", "supraspinous-fossa"];
    expect(judgeTap({ element: RIGHT, point: at, normal: [0, 0, 1] }, "subscapular-fossa", bone, others, true).kind).toBe("correct");
    expect(judgeTap({ element: RIGHT, point: at, normal: [0, 0, -1] }, "subscapular-fossa", bone, others, true)).toEqual({ kind: "wrong", picked: "infraspinous-fossa" });
    // facing でない問題は今までどおり（向きを見ない）
    expect(judgeTap({ element: RIGHT, point: at, normal: [0, 0, -1] }, "subscapular-fossa", bone, others).kind).toBe("correct");
    // 面の向きが分からないタップ（キーボードなど）は、範囲だけで決める
    expect(judgeTap({ element: RIGHT, point: at }, "subscapular-fossa", bone, others, true).kind).toBe("correct");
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

describe("骨1本のタップ（全身をめぐるレッスン）", () => {
  it("その骨の部品なら左右どちらでも正解。ほかの骨は押した骨の名前、背景は答えにしない", () => {
    const humerus = ["humerus-r", "humerus-l"];
    expect(judgeBoneTap("humerus-l", humerus, ["humerus"])).toEqual({ kind: "correct" });
    expect(judgeBoneTap("humerus-r", humerus, [])).toEqual({ kind: "correct" });
    expect(judgeBoneTap("ulna-r", humerus, ["ulna", "bones-of-free-upper-limb"])).toEqual({ kind: "wrong", picked: "ulna" });
    expect(judgeBoneTap("x", humerus, [])).toEqual({ kind: "wrong", picked: null });
    expect(judgeBoneTap(null, humerus, [])).toEqual({ kind: "none" });
  });
});
