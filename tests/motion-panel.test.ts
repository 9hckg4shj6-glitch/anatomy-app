import { readFileSync } from "node:fs";
import { h } from "../src/dom";
import { schematicMotionById } from "../src/schematic-motions";
import type { AppContext } from "../src/ui/context";
import { MotionCaption } from "../src/ui/motion-caption";
import { organPanel, pickedBox, whyBox } from "../src/ui/motion-panel";
import type { Player } from "../src/ui/motions";

/** 動きの図鑑の臓器の模型の欄（docs/動きの図鑑.md「見やすく・操作しやすく」） */
describe("臓器の模型の欄", () => {
  const build = () => {
    const controller = new AbortController();
    const panel = h("div", {});
    const ctx = { panel, signal: controller.signal } as unknown as AppContext;
    const caption = { element: h("div", { class: "motion-caption" }), addModes: () => {} } as unknown as MotionCaption;
    organPanel(ctx, caption, {
      title: "心臓の拍動と心周期", en: "cardiac cycle",
      now: [h("strong", {}, "等容性収縮期")], see: [h("svg" as "div", {})],
      goals: ["目当て"], flowTitle: "流れ", flow: h("ol", {}), points: ["要点"], check: h("div", { class: "motion-check" }),
      views: h("div", {}), period: () => 1, unit: "1拍", about: "模型の説明", more: [],
    }, pickedBox());
    return { controller, panel, caption };
  };

  it("欄に再生のボタンを置かない（操作は3Dの下の字幕だけ）。タブは 見る・覚える・見方・資料 で、はじめは見るだけ", () => {
    const { panel, caption, controller } = build();
    expect(panel.querySelector(".motion-controls, .motion-play")).toBeNull();
    expect([...panel.querySelectorAll(".motion-tabs .seg-item")].map((b) => b.textContent)).toEqual(["見る", "覚える", "見方・資料"]);
    const panes = [...panel.querySelectorAll<HTMLElement>(".motion-pane")];
    expect(panes.map((pane) => pane.hidden)).toEqual([false, true, true]);
    // 覚えるを押すと、覚えるだけ
    panel.querySelectorAll<HTMLButtonElement>(".motion-tabs .seg-item")[1].click();
    expect(panes.map((pane) => pane.hidden)).toEqual([true, false, true]);
    expect(panes[1].textContent).toContain("この動きで学ぶこと");
    expect(panes[1].textContent).toContain("確かめる");
    // 字幕は名前とここを見るだけ
    expect(caption.element.classList.contains("compact")).toBe(true);
    controller.abort();
  });

  it("名前の札はふだん大事な所だけ。画面を離れると元に戻す", () => {
    const { panel, controller } = build();
    expect(document.body.classList.contains("motion-names-key")).toBe(true);
    const none = [...panel.querySelectorAll<HTMLButtonElement>(".seg-item")].find((b) => b.textContent === "出さない")!;
    none.click();
    expect(document.body.classList.contains("motion-names-none")).toBe(true);
    expect(document.body.classList.contains("motion-names-key")).toBe(false);
    controller.abort();
    expect(document.body.classList.contains("motion-names-none")).toBe(false);
    // 選んだ出し方は、アプリを開いている間は次の動きでも同じ（戻しておく）
    const again = build();
    expect(document.body.classList.contains("motion-names-none")).toBe(true);
    [...again.panel.querySelectorAll<HTMLButtonElement>(".seg-item")].find((b) => b.textContent === "大事な所だけ")!.click();
    again.controller.abort();
  });

  it("大事な所だけのときに隠す札は、血管・注・小さい札で、今の時期で見る所（focus）は隠さない", () => {
    const css = readFileSync("src/styles.css", "utf8");
    expect(css).toContain("body.motion-names-key .stage-tag:is(.vessel, .note:not(.phase, .keep), .minor):not(.focus) { display: none; }");
  });

  it("1つずつ止まる／続けて見ると速さは、字幕（▶ のすぐ下）にある。続けて見るを選ぶとそのまま流れ、速さは − ＋ で言葉が変わる", () => {
    const listeners: (() => void)[] = [];
    const player = {
      playing: false, guided: true, speed: 0.25, stepped: false, spanSeconds: null, brake: 1,
      onChange: (listener: () => void) => listeners.push(listener),
      set(playing: boolean) { this.playing = playing; listeners.forEach((l) => l()); },
      setGuided(guided: boolean) { this.guided = guided; listeners.forEach((l) => l()); },
      setSpeed(speed: number) { this.speed = speed; listeners.forEach((l) => l()); },
    };
    const tools = h("div", {});
    const ctx = { tools, viewer: { setFrameInset: () => {} }, keep: () => {}, after: () => {} } as unknown as AppContext;
    const caption = new MotionCaption(ctx, player as unknown as Player, () => {}, [{ label: "a", width: 1 }], () => 1);
    caption.addModes(() => 1, "1拍");
    const modes = caption.element.querySelector(".motion-caption-modes")!;
    const [one, run] = [...modes.querySelectorAll<HTMLButtonElement>(".motion-caption-mode-item")];
    expect(one.getAttribute("aria-checked")).toBe("true");
    run.click();
    expect(player.guided).toBe(false);
    expect(player.playing).toBe(true);
    expect(run.getAttribute("aria-checked")).toBe("true");
    const word = modes.querySelector(".motion-caption-speed-word")!;
    expect(word.textContent).toBe("ゆっくり");
    const [slower, faster] = [...modes.querySelectorAll<HTMLButtonElement>(".motion-caption-speed-step")];
    slower.click();
    expect(player.speed).toBe(0.125);
    expect(word.textContent).toBe("とてもゆっくり");
    expect(slower.disabled).toBe(true);
    faster.click();
    faster.click();
    faster.click();
    expect(word.textContent).toBe("本当の速さ");
    expect(faster.disabled).toBe(true);
    expect(word.getAttribute("title")).toBe("1拍 約1.0秒");
  });

  it("嚥下の空気の流れは、何かがわかるように「空気の流れ」の札をいつも出し、見るのタブに色の意味を書く", () => {
    expect(readFileSync("src/motion-models/swallow.ts", "utf8")).toContain('tag("breath", "空気の流れ", "note keep"');
    const marks = schematicMotionById.get("swallowing")!.marks!;
    expect(marks.map((mark) => mark.label).join("")).toContain("吸う空気");
    expect(marks.map((mark) => mark.label).join("")).toContain("吐く空気");
  });

  it("「なぜ」は押すと開く。無い時期は出さない", () => {
    const why = whyBox();
    expect(why.element.tagName).toBe("DETAILS");
    why.set(undefined);
    expect(why.element.hidden).toBe(true);
    why.set("弁は圧の差で開く");
    expect(why.element.hidden).toBe(false);
    expect(why.element.textContent).toContain("弁は圧の差で開く");
  });
});
