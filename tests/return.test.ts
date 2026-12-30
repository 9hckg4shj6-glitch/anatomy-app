// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { reviveTrail, storeTrail, visit, type Move, type Place } from "../src/trail";
import { findPressed, pressedIn, reopen, takeSnap } from "../src/ui/place-memory";
import { itemsBefore, returnRow } from "../src/ui/trail-bar";

const place = (hash: string, extra: Partial<Place> = {}): Place => ({ key: hash.split("/")[1] ?? "", hash, label: hash, ...extra });
const isRoot = (item: Place) => ["", "study", "look", "play"].includes(item.key);
const walk = (...steps: [string, Move?][]) => steps.reduce<Place[]>((trail, [hash, move]) => visit(trail, place(hash), !trail.length, move), []);
const hashes = (trail: Place[]) => trail.map((item) => item.hash);

describe("語から語へ飛んだときの道（docs/元の項目へ戻る.md）", () => {
  it("「つながり」で飛ぶと、元の語が道に残る", () => {
    const trail = walk(["#/look"], ["#/explore/biceps-brachii"], ["#/explore/musculocutaneous-nerve", "follow"], ["#/explore/coracobrachialis", "follow"]);
    expect(hashes(trail)).toEqual(["#/look", "#/explore/biceps-brachii", "#/explore/musculocutaneous-nerve", "#/explore/coracobrachialis"]);
    expect(itemsBefore(trail, isRoot).origin?.hash).toBe("#/explore/biceps-brachii");
  });
  it("3Dでのタップなどの選び直しは足さない", () => expect(hashes(walk(["#/look"], ["#/explore/a"], ["#/explore/b"]))).toEqual(["#/look", "#/explore/b"]));
  it("元の語へ戻ったら、そこまで縮む", () => expect(hashes(walk(["#/look"], ["#/explore/a"], ["#/explore/b", "follow"], ["#/explore/a"]))).toEqual(["#/look", "#/explore/a"]));
  it("虫めがねの寄り道は、前に調べるを通っていても今の項目を残す", () => {
    expect(hashes(walk(["#/look"], ["#/explore/a"], ["#/look", "detour"], ["#/explore/b"]))).toEqual(["#/look", "#/explore/a", "#/look", "#/explore/b"]);
  });
});

describe("解いている途中の画面", () => {
  const leaveLesson = (state?: unknown) => visit([place("#/study"), place("#/learn/x", { state })], place("#/look"), false, "detour");
  it("途中の様子を覚えていれば戻り先になり、無ければ前の画面へ", () => {
    expect(hashes(leaveLesson({ i: 3 }))).toEqual(["#/study", "#/learn/x", "#/look"]);
    expect(hashes(leaveLesson())).toEqual(["#/study", "#/look"]);
  });
  it("演習の結果から語を見ても、結果へ戻れる", () => {
    const trail = visit([place("#/study"), place("#/drill/weak", { state: {} })], place("#/explore/a"), false);
    expect(trail.at(-2)?.hash).toBe("#/drill/weak");
  });
  it("途中の様子が無ければ、入口の名前とアドレスになる", () => {
    const quiz = place("#/cut/quiz/upper", { key: "cut:quiz", label: "神経を当てる", entry: { key: "cut", hash: "#/cut", label: "神経を切る" } });
    expect(visit([place("#/play"), quiz], place("#/explore/a"), false).at(-2)).toMatchObject({ hash: "#/cut", label: "神経を切る" });
    expect(hashes(visit([place("#/play"), place("#/cut"), quiz], place("#/explore/a"), false))).toEqual(["#/play", "#/cut", "#/explore/a"]);
  });
  it("続けて解くときは、終えた画面を道に残さない", () => {
    expect(hashes(visit([place("#/study"), place("#/learn/x", { state: {} })], place("#/review/now"), false))).toEqual(["#/study", "#/review/now"]);
  });
});

describe("アプリを読み直したとき", () => {
  it("道は残り、途中の様子の無くなった画面は外れる", () => {
    const trail = [place("#/study"), place("#/learn/x", { state: { i: 1 } }), place("#/explore/a", { scroll: 120 }), place("#/organs/heart")];
    expect(hashes(reviveTrail(storeTrail(trail)))).toEqual(["#/study", "#/explore/a", "#/organs/heart"]);
    expect(reviveTrail(storeTrail(trail))[1].scroll).toBe(120);
  });
  it("壊れた記録は捨てる", () => {
    for (const raw of [null, "", "{", "{}", '[{"hash":"https://example.com"}]', "[null]"]) expect(reviveTrail(raw)).toEqual([]);
  });
});

describe("戻ったときの見え方", () => {
  const html = `<details><summary>起こる筋</summary><button>上腕筋</button></details><details open><summary>部位</summary><a href="#/explore/a">上腕筋</a><button>上腕筋</button></details>`;
  let root: HTMLElement;
  beforeEach(() => {
    root = document.createElement("section");
    root.innerHTML = html;
  });
  it("開いていた欄を開き、閉じていた欄を閉じる", () => {
    const [first, second] = root.querySelectorAll("details");
    first.open = true;
    second.open = false;
    const snap = takeSnap(root);
    root.innerHTML = html;
    reopen(root, snap);
    expect([...root.querySelectorAll("details")].map((box) => box.open)).toEqual([true, false]);
  });
  it("同じ名前のボタンが並んでいても、押した方が分かる", () => {
    const pressed = pressedIn(root, root.querySelectorAll("button")[1])!;
    root.innerHTML = html;
    expect(findPressed(root, pressed)).toBe(root.querySelectorAll("button")[1]);
    expect(pressedIn(root, document.body)).toBeUndefined();
  });
});

describe("ページの終わりの「戻る」", () => {
  it("項目から飛んできたときだけ出し、はじめの項目へも戻れる", () => {
    expect(returnRow(walk(["#/look"], ["#/explore/a"]), isRoot)).toBeNull();
    const row = returnRow(walk(["#/look"], ["#/explore/a"], ["#/cut/n"], ["#/explore/b"]), isRoot)!;
    expect([...row.querySelectorAll("a")].map((link) => link.getAttribute("href"))).toEqual(["#/cut/n", "#/explore/a"]);
    expect(returnRow(walk(["#/look"], ["#/explore/a"], ["#/cut/n"]), isRoot)!.querySelectorAll("a")).toHaveLength(1);
  });
  it("虫めがねで調べ直した語からも、元の語へ1回で戻れる", () => {
    const row = returnRow(walk(["#/look"], ["#/explore/a"], ["#/look", "detour"], ["#/explore/b"]), isRoot)!;
    expect([...row.querySelectorAll("a")].map((link) => link.getAttribute("href"))).toEqual(["#/explore/a"]);
  });
});
