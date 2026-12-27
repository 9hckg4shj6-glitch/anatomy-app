import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { organs } from "../src/content";
import { SECTION_FINDS } from "../src/section-finds";

// 利用者の決まり（2026-12-27）: 遺体の断面の写真と、専門の人の確認が済んでいないものは公開しない（src/held.ts、docs/使えそうな素材とUI.md）
const HELD_PLATES = ["thigh-midsection", "knee-section", "calf-midsection"];
const HELD_FILES = /(thigh|knee|calf)-(midsection|section|photo|map|ct)|^histology|^heart-sounds/;
const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((item) => (item.isDirectory() ? walk(path.join(dir, item.name)) : [path.join(dir, item.name)]));

describe("公開を止めているもの", () => {
  it("遺体の断面の写真（Visible Human）が、平面図・断面図で探すに無い", () => {
    for (const plate of organs.flatMap((organ) => organ.plates)) expect(HELD_PLATES, plate.id).not.toContain(plate.id);
    for (const find of SECTION_FINDS) expect(HELD_PLATES, find.id).not.toContain(find.plate);
    expect(readFileSync("content/organs.json", "utf8")).not.toMatch(/Visible-Human|visible_human/);
    const index = JSON.parse(readFileSync("public/plates/index.json", "utf8")) as { plates: Record<string, unknown> };
    for (const id of HELD_PLATES) expect(index.plates[id], id).toBeUndefined();
  });

  it("絵・標本・心音のファイルが、公開するフォルダーに無い", () => {
    expect(walk("public").map((file) => path.relative("public", file)).filter((file) => HELD_FILES.test(file) || HELD_FILES.test(path.basename(file)))).toEqual([]);
    expect(existsSync("content/sections")).toBe(false);
  });

  it("止めている画面への行き先が、公開する画面に無い", () => {
    for (const file of walk("src")) expect(readFileSync(file, "utf8"), file).not.toMatch(/#\/(histology|auscultation)/);
  });

  it("held/ は git に入っていない", () => {
    expect(readFileSync(".gitignore", "utf8")).toMatch(/^held\/$/m);
    expect(execFileSync("git", ["ls-files", "held"], { encoding: "utf8" })).toBe("");
  });
});
