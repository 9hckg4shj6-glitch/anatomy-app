import handJson from "../content/osteology/tour/hand.json";
// @ts-expect-error 型の無い node のスクリプト
import { audit, loadData } from "../scripts/audit-osteology.mjs";
import { lessonProblems } from "../src/osteology/catalog";
import { checkState, switchTo, type StageState } from "../src/osteology/scene";
import { answerBank, bankConfirmed, newProgress, type Attempt } from "../src/osteology/session";
import type { Check, Lesson } from "../src/osteology/types";

/** 骨学の学習の追加改訂 E（残りの授業への展開）。docs/骨学の学習.md「未出題31語の扱い」 */

const hand = handJson as unknown as Lesson;
const at = (minute: number) => new Date(Date.UTC(2026, 11, 17, 2, minute)).toISOString();
const self = (when: string): Attempt => ({ outcome: "correct", assisted: false, at: when });

describe("E 見せ方の部品", () => {
  const base: StageState = { bone: "skull", scope: "whole", view: "front", glow: [], paint: [["maxilla", "#d1495b"]] };

  it("切りかえの bone で骨を替える（ことばのレッスンの「肩甲棘を見る」・頭蓋の「篩骨を取り出す」）。書かなければ節の骨のまま", () => {
    expect(switchTo(base, { id: "x", label: "篩骨を取り出す", scope: "single", bone: "ethmoid-bone", cue: "" })).toMatchObject({ bone: "ethmoid-bone", scope: "single" });
    expect(switchTo(base, { id: "y", label: "後ろから", view: "back", cue: "" })).toMatchObject({ bone: "skull", view: "back" });
  });

  it("色を消す切りかえ（plain）は色分けをやめ、向きだけの切りかえは色分けのまま", () => {
    expect(switchTo(base, { id: "plain", label: "色を消す", plain: true, cue: "" }).paint).toBeNull();
    expect(switchTo(base, { id: "back", label: "後ろから", view: "back", cue: "" }).paint).toEqual(base.paint);
  });

  it("骨1本を見せる問題は、その骨だけを光らせずに見せる。周りを薄くする問題は、光らせたときだけ薄くする", () => {
    const specimen = { id: "p", kind: "locate", targetId: "cervical-vertebrae", specimen: "fifth-cervical-vertebra", scope: "whole", focus: ["vertebral-column"], view: "above" } as unknown as Check;
    expect(checkState(specimen, "above", ["cervical-vertebrae"])).toMatchObject({ bone: "fifth-cervical-vertebra", scope: "single", glow: [] });
    const hidden = { id: "q", kind: "locate", targetId: "ethmoid-bone", seeThrough: true, scope: "whole", focus: ["skull"], view: "front" } as unknown as Check;
    expect(checkState(hidden, "front", ["ethmoid-bone"])).toMatchObject({ bone: "ethmoid-bone", scope: "whole", glow: ["ethmoid-bone"], isolate: true });
    // 答えのあとの見せ方（glow なし）は薄くしない
    expect(checkState(hidden, "front", []).isolate).toBeUndefined();
  });

  it("specimen・seeThrough は模型→名前だけ。骨1本を見せる問題には問いの文がいる", () => {
    const point = { ...hand.practiceBank!.checks.find((c) => c.kind === "point")!, seeThrough: true };
    const locate = { ...hand.practiceBank!.checks.find((c) => c.kind === "locate")!, specimen: "lunate" };
    const bad = { ...hand, practiceBank: { ...hand.practiceBank!, checks: hand.practiceBank!.checks.map((c) => (c.id === point.id ? point : c.id === locate.id ? locate : c)) } };
    const problems = lessonProblems(bad).join("\n");
    expect(problems).toContain(`${point.id}: specimen・seeThrough は模型→名前（locate）だけ`);
    expect(problems).toContain(`${locate.id}: 骨1本を見せる問題に問い（prompt）が無い`);
  });
});

describe("E 押せない語（tapless）", () => {
  const bank = hand.practiceBank!;
  // 豆状骨を「押せない語」にした問題集（検査と数え方を確かめるための作り物。教材は手根骨8個とも押せる）
  const tapless = {
    ...hand,
    practiceBank: { ...bank, tapless: { pisiform: "三角骨の手のひら側に重なり、押せる面が狭い" }, checks: bank.checks.filter((c) => !(c.targetId === "pisiform" && c.kind === "point")) },
  } as Lesson;

  it("理由を書いた語は模型→名前だけでよい。名前→模型を残したり、理由が空・練習の語に無いと検査で落ちる", () => {
    expect(lessonProblems(tapless)).toEqual([]);
    const withPoint = { ...tapless, practiceBank: { ...tapless.practiceBank!, checks: bank.checks } };
    expect(lessonProblems(withPoint).join("\n")).toContain("押さない語に名前→模型がある: pisiform");
    const empty = { ...tapless, practiceBank: { ...tapless.practiceBank!, tapless: { pisiform: "", radius: "x" } } };
    expect(lessonProblems(empty).join("\n")).toContain("押さない理由が無い: pisiform");
    expect(lessonProblems(empty).join("\n")).toContain("押さない理由の語が練習の語に無い: radius");
  });

  it("押せない語は、模型→名前を自力で正解したら確かめた数に入る。ほかの語は今までどおり名前→模型だけ", () => {
    let p = newProgress(tapless, new Date(at(0)));
    const locate = (term: string) => tapless.practiceBank!.checks.find((c) => c.targetId === term && c.kind === "locate")!;
    p = answerBank(tapless, p, locate("pisiform"), self(at(1)));
    p = answerBank(tapless, p, locate("lunate"), self(at(2)));
    expect(bankConfirmed(tapless, p)).toEqual(["pisiform"]);
  });
});

describe("E 監査の数え方", () => {
  const { gaps, errors } = audit(loadData());

  it("変更前と同じ数え方（初回の確認だけ）の数は 31 のまま。初回の問題を変えていない", () => {
    expect(errors).toEqual([]);
    expect(gaps.unasked).toHaveLength(31);
    expect(gaps.ways.bank.length + gaps.ways.parts.length + gaps.ways.none.length).toBe(31);
  });

  it("手根骨5語は追加の練習で問う。大きな集まりに入っているだけの語（尾骨と脊柱）は構成する骨を問うに数えない", () => {
    for (const id of ["lunate", "triquetrum", "pisiform", "trapezium", "trapezoid"]) expect(gaps.ways.bank.some((g: string) => g.includes(`: ${id}（`))).toBe(true);
    expect(gaps.ways.parts.some((g: string) => g.includes(": coccyx（"))).toBe(false);
  });
});
