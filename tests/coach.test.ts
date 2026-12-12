import { describe, expect, it } from "vitest";
import { coachTurn } from "../src/ui/coach";

describe("3Dの上の案内は1つずつ（src/ui/coach.ts）", () => {
  it("前の案内が消えるまで、次の案内は待つ", async () => {
    const signal = new AbortController().signal;
    const first = coachTurn(signal);
    const second = coachTurn(signal);
    const order: string[] = [];
    void second.ready.then(() => order.push("second"));
    expect(await first.ready).toBe(true);
    order.push("first");
    await Promise.resolve();
    expect(order).toEqual(["first"]);
    first.done();
    expect(await second.ready).toBe(true);
    expect(order).toEqual(["first", "second"]);
    second.done();
  });

  it("出さないと決めた案内は、すぐ次へ回す。画面を移ったら待っていた案内は出さない", async () => {
    const page = new AbortController();
    const tip = coachTurn(page.signal);
    const nudge = coachTurn(page.signal);
    tip.done();
    expect(await nudge.ready).toBe(true);
    const waiting = coachTurn(page.signal);
    page.abort();
    expect(await waiting.ready).toBe(false);
    // 次の画面の案内は、前の画面の残りに止められない
    const next = coachTurn(new AbortController().signal);
    nudge.done();
    expect(await next.ready).toBe(true);
  });
});
