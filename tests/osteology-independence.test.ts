import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "..");
const read = (file: string) => fs.readFileSync(path.join(ROOT, file), "utf8");

/** 入口から静的・動的に読むファイル（相対の import をたどる） */
function reachable(entry: string): Set<string> {
  const seen = new Set<string>();
  const stack = [entry];
  while (stack.length) {
    const file = stack.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const text = read(file);
    for (const match of text.matchAll(/(?:import|export)[^"';]*?from\s*["'](\.[^"']+)["']|import\(\s*["'](\.[^"']+)["']\s*\)/g)) {
      const target = path.join(path.dirname(file), match[1] ?? match[2]);
      for (const candidate of [target, `${target}.ts`]) {
        const full = path.join(ROOT, candidate);
        if (fs.existsSync(full) && fs.statSync(full).isFile()) {
          if (candidate.endsWith(".ts")) stack.push(candidate);
          break;
        }
      }
    }
  }
  return seen;
}

// 骨学の学習は骨学試験（#/exam・content/exam.json・canUseExam）に頼らない。試験を外しても動く（docs/骨学の学習.md）
describe("骨学の学習は骨学試験から独立している", () => {
  const files = reachable("src/ui/osteology.ts");

  it("骨学の学習の画面から、骨学試験のファイルを読まない", () => {
    expect(files.has("src/ui/osteology-lesson.ts")).toBe(true);
    expect([...files].filter((file) => /exam/.test(file))).toEqual([]);
  });

  it("骨学の学習のコードと教材に、試験のデータ・画面・使える人の判定が出てこない", () => {
    const own = [...files].filter((file) => /osteology/.test(file));
    expect(own.length).toBeGreaterThanOrEqual(8);
    // 説明のコメント（「試験には頼らない」など）は除く
    const code = (file: string) => read(file).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    for (const file of own) expect(code(file), file).not.toMatch(/canUseExam|exam\.json|#\/exam|loadExam|examLoaded/);
    for (const file of fs.readdirSync(path.join(ROOT, "content/osteology"), { recursive: true }) as string[]) {
      if (file.endsWith(".json")) expect(read(`content/osteology/${file}`), file).not.toMatch(/exam|骨学試験/);
    }
  });

  it("入口は学ぶの項目で、どのコースでも出る（名前による制限なし）", () => {
    const hub = read("src/ui/study-hub.ts");
    const line = hub.split("\n").find((l) => l.includes('"#/osteology"'));
    expect(line).toContain("骨学の学習");
    expect(line).not.toMatch(/canUseExam|isBeginner|isStandard|\?/);
    const main = read("src/main.ts");
    expect(main).toMatch(/name === "osteology"\) await \(await import\("\.\/ui\/osteology"\)\)/);
    // 骨学試験の画面と記録はそのまま残す
    expect(main).toMatch(/name === "exam"\) await \(await loadExam\(\)\)/);
    expect(fs.existsSync(path.join(ROOT, "content/exam.json"))).toBe(true);
  });
});
