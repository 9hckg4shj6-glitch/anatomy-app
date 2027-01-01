import { readFileSync } from "node:fs";
import path from "node:path";
import { termById, terms, type ModelIndex } from "../src/content";
import { termAngles, tourOrder } from "../src/term-angles";
import { spreadNumbers } from "../src/ui/plate-view";
import { answeredChoices, promptName } from "../src/ui/quiz";
import { shortPoint, termCard } from "../src/ui/term-card";

const index = JSON.parse(readFileSync(path.resolve(__dirname, "../public/models/index.json"), "utf8")) as ModelIndex;

/** docs/レッスン画面.md */
describe("レッスン画面の見直し", () => {
  it("語のカードは英語を名前と同じ行に置き、語根は「くわしく」の中だけに出す", () => {
    const card = termCard(termById.get("clavicle")!);
    expect(card.querySelector(".term-line .term-ja")?.textContent).toBe("鎖骨");
    expect(card.querySelector(".term-line .term-en")?.textContent).toContain("clavicle");
    for (const roots of card.querySelectorAll(".root-chips")) expect(roots.closest(".term-more")).not.toBeNull();
  });

  it("まちがえた答え合わせは、正解・選んだ語の順に2つだけを、短い説明つきで並べる", () => {
    const note = (id: string) => shortPoint(termById.get(id)!);
    const list = answeredChoices(["ulna", "clavicle", "radius", "humerus"], (id) => termById.get(id)!.ja, "radius", "clavicle", { note });
    expect([...list.querySelectorAll(".answered-text")].map((e) => e.textContent)).toEqual(["橈骨", "鎖骨"]);
    expect([...list.querySelectorAll(".answered-note")].every((e) => e.textContent!.length > 3)).toBe(true);
    // 「わからない」なら正解だけ。note が無ければ今までどおり全部
    expect(answeredChoices(["ulna", "radius"], String, "radius", null, { note }).children.length).toBe(1);
    expect(answeredChoices(["ulna", "radius"], String, "radius", "ulna").children.length).toBe(2);
  });

  it("重なる番号は離し、離れている番号は動かさず、図の外へ出さない", () => {
    const box = { left: 14, top: 40, right: 376, bottom: 300 };
    const points: [number, number][] = [[100, 100], [104, 101], [100, 100], [102, 97], [300, 200], [374, 298], [376, 300]];
    const out = spreadNumbers(points, box);
    for (const [i, a] of out.entries()) {
      for (const b of out.slice(i + 1)) expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeGreaterThan(23);
      expect(a[0] >= box.left && a[0] <= box.right && a[1] >= box.top && a[1] <= box.bottom).toBe(true);
    }
    expect(out[4]).toEqual([300, 200]);
  });

  it("小さな語は「近くで」で終わり、まん中の近くで左右に並ぶ語は前から両方を映す", () => {
    const nerve = termById.get("vestibulocochlear-nerve")!;
    const angles = termAngles(nerve, index), near = angles.find((angle) => angle.key === "best")!;
    expect(near.label).toBe("近くで");
    expect(near.frame!.radius).toBeLessThan(angles[0].frame!.radius / 2);
    expect(tourOrder(nerve, angles).at(-1)).toBe("best");
    const front = termAngles(termById.get("clavicle")!, index)[0];
    const [x] = index.terms.clavicle.center;
    expect(front.frame!.center[0]).toBe(0);
    expect(front.frame!.radius).toBeGreaterThan(Math.abs(x) + index.terms.clavicle.radius);
  });

  it("問題の名前は、ふりがなを段落で包む", () => {
    const name = promptName(terms[0]);
    expect(name.tagName).toBe("P");
    expect(name.querySelector("ruby rt")?.textContent).toBe(terms[0].yomi);
  });
});
