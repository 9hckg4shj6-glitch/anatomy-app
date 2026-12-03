import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

// 公開に備えて、説明の中に参考にした本の名前を書かない（「『解剖学講義』では…」は「〜とする説もある」の形に）。
// 平面図の出典（OpenStax・Gray's Anatomy など）はライセンスの表示なので対象にしない
const BOOK_NAMES = /解剖学講義|骨学実習の手びき|手びき|手引き/;

const jsonFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const file = join(dir, name);
    if (statSync(file).isDirectory()) return jsonFiles(file);
    return name.endsWith(".json") ? [file] : [];
  });

const strings = (value: unknown, path: string): [string, string][] => {
  if (typeof value === "string") return [[path, value]];
  if (Array.isArray(value)) return value.flatMap((v, i) => strings(v, `${path}[${i}]`));
  if (value && typeof value === "object") return Object.entries(value).flatMap(([k, v]) => strings(v, `${path}.${k}`));
  return [];
};

describe("説明に本の名前を書かない", () => {
  it("content の中のどの文にも『解剖学講義』『骨学実習の手びき』が出てこない", () => {
    const files = jsonFiles("content");
    expect(files.length).toBeGreaterThan(10);
    const found = files.flatMap((file) =>
      strings(JSON.parse(readFileSync(file, "utf8")), file).filter(([, text]) => BOOK_NAMES.test(text)),
    );
    expect(found.map(([where, text]) => `${where}: ${text.slice(0, 60)}`)).toEqual([]);
  });
});
