import { calloutLimit } from "../src/tag-layout";

/** 関節と筋の動きの吹き出しの札（docs/動きの図鑑.md「見せ方」） */
describe("吹き出しの札の数", () => {
  it("使える高さに収まる分だけ、2〜5 つ", () => {
    expect(calloutLimit(500)).toBe(5);
    expect(calloutLimit(209)).toBe(5);
    expect(calloutLimit(208)).toBe(4);
    expect(calloutLimit(130)).toBe(3);
    expect(calloutLimit(0)).toBe(2);
    for (const room of [130, 170, 209]) expect(calloutLimit(room) * 43 - 6).toBeLessThanOrEqual(room);
  });
});
