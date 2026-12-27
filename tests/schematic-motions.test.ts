import type * as THREE from "three";
import { termById } from "../src/content";
import { MOTIONS } from "../src/motion-list";
import { buildFetal, birthState, FETAL_FLOWS } from "../src/motion-models/fetal";
import { buildSarcomere, sarcomereState } from "../src/motion-models/sarcomere";
import type { SchematicModel } from "../src/motion-models/schematic";
import { buildSwallow, SWALLOW_SPANS, SWALLOW_STEPS, swallowState, swallowWarp } from "../src/motion-models/swallow";
import { buildVestibular, canalDrive, cupula, headSpeed, TURNS } from "../src/motion-models/vestibular";
import { SCHEMATIC_MOTIONS, schematicQuestion } from "../src/schematic-motions";

/** 動きの図鑑の新しい模型（骨格筋の収縮・胎児循環・嚥下。docs/動きの図鑑.md「動きを増やす」） */

const BUILDERS: Record<string, () => SchematicModel> = { "muscle-contraction": buildSarcomere, "fetal-circulation": buildFetal, swallowing: buildSwallow, "head-turn": buildVestibular };

/** 粒を書きこむ入れ物（viewer の setDots の代わり） */
function dotsFor(model: SchematicModel) {
  const n = model.dots?.capacity ?? 0;
  return { capacity: n, position: new Float32Array(n * 3), color: new Float32Array(n * 3), size: new Float32Array(n), glow: new Float32Array(n) };
}

describe("新しい模型の動きの内容", () => {
  it("一覧にあり、模型を作る関数がある", () => {
    for (const info of SCHEMATIC_MOTIONS) {
      expect(MOTIONS.some((m) => m.id === info.id), info.id).toBe(true);
      expect(BUILDERS[info.id], info.id).toBeDefined();
    }
  });

  it("区分は 0〜1 をすきまなく埋め、どの区分にも名前・何が起きる・ここを見る・なぜがある", () => {
    for (const info of SCHEMATIC_MOTIONS) {
      const spans = info.spans;
      expect(spans[0].from).toBe(0);
      expect(spans[spans.length - 1].to).toBe(1);
      for (let i = 1; i < spans.length; i++) expect(spans[i].from).toBeCloseTo(spans[i - 1].to, 6);
      expect(Object.keys(info.text).sort()).toEqual(spans.map((s) => s.key).sort());
      for (const s of spans) {
        const t = info.text[s.key];
        for (const field of [t.ja, t.note, t.look, t.why]) expect(field, `${info.id} ${s.key}`).toBeTruthy();
      }
      expect(info.goals.length).toBeGreaterThanOrEqual(3);
      expect(info.points.length).toBeGreaterThanOrEqual(4);
    }
  });

  it("光らせる札は模型の札にあり、関係する語は図鑑の語", () => {
    for (const info of SCHEMATIC_MOTIONS) {
      const keys = new Set(BUILDERS[info.id]().tags.map((t) => t.key));
      for (const t of Object.values(info.text)) for (const key of t.focus ?? []) expect(keys.has(key), `${info.id} ${key}`).toBe(true);
      for (const id of info.related) expect(termById.has(id), `${info.id} ${id}`).toBe(true);
    }
  });

  it("確かめるの問題: 4択で選択肢が重ならず、正解の区分がある・止める時点はその区分の中", () => {
    let seed = 3;
    const rng = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
    for (const info of SCHEMATIC_MOTIONS) {
      for (const q of info.questions) {
        expect(q.choices).toHaveLength(4);
        expect(new Set(q.choices).size).toBe(4);
        expect(info.spans.some((s) => s.key === q.span), `${info.id} ${q.span}`).toBe(true);
      }
      for (let i = 0; i < 40; i++) {
        const q = schematicQuestion(rng, info);
        expect(q.choices).toHaveLength(4);
        expect(new Set(q.choices).size).toBe(4);
        expect(q.answer).toBeGreaterThanOrEqual(0);
        if (q.prompt === "止めた時点で起きていることは？") {
          const span = info.spans.find((s) => q.u! >= s.from && q.u! < s.to)!;
          expect(q.choices[q.answer]).toBe(info.text[span.key].ja);
        } else {
          const known = info.questions.find((x) => x.prompt === q.prompt)!;
          expect(q.choices[q.answer]).toBe(known.choices[0]);
          const span = info.spans.find((s) => s.key === known.span)!;
          expect(q.u!).toBeGreaterThanOrEqual(span.from);
          expect(q.u!).toBeLessThan(span.to);
        }
      }
    }
  });

  it("模型は1周どこでも動かせ、粒・札の位置がこわれない（数でない値が出ない）", () => {
    for (const info of SCHEMATIC_MOTIONS) {
      const model = BUILDERS[info.id]();
      const dots = dotsFor(model);
      for (const option of [model.options?.initial ?? "", ...(model.options?.values.map((v) => v.value) ?? [])]) {
        for (let i = 0; i < 60; i++) {
          const result = model.update(i / 60, 1 / 30, { dots, option, quiz: false }) ?? {};
          expect(result.count ?? 0).toBeLessThanOrEqual(dots.capacity);
          for (const v of dots.position) expect(Number.isFinite(v)).toBe(true);
          for (const t of model.tags) for (const v of t.at) expect(Number.isFinite(v), `${info.id} ${t.key}`).toBe(true);
        }
      }
      for (const s of info.series ?? []) for (let i = 0; i < 50; i++) expect(Number.isFinite(s.value(i / 50))).toBe(true);
    }
    // 嚥下の断面の模型（約 13 万頂点）を 180 回動かすので、ほかのテストと並ぶと 5 秒を越えることがある
  }, 30000);
});

describe("骨格筋の収縮: 滑走説のとおり", () => {
  it("弛緩 2.6 µm → 縮むと 2.0 µm。Ca²⁺ が出てから結合し、結合が外れてから元の長さへ戻る", () => {
    expect(sarcomereState(0.05).length).toBeCloseTo(26, 3);
    expect(sarcomereState(0.75).length).toBeCloseTo(20, 1);
    expect(sarcomereState(0.999).length).toBeGreaterThan(25.5);
    // 興奮 → Ca²⁺ → 結合の順
    expect(sarcomereState(0.15).excite).toBeGreaterThan(0.5);
    expect(sarcomereState(0.15).calcium).toBe(0);
    expect(sarcomereState(0.26).calcium).toBeGreaterThan(0.5);
    expect(sarcomereState(0.26).active).toBe(0);
    // 縮んでいる間は Ca²⁺ と結合がある。Ca²⁺ が戻ると結合も外れ、そのあとで長さが戻る
    expect(sarcomereState(0.6).active).toBe(1);
    expect(sarcomereState(0.84).calcium).toBe(0);
    expect(sarcomereState(0.84).active).toBe(0);
    expect(sarcomereState(0.84).length).toBeCloseTo(20, 1);
  });

  it("縮んだとき細いフィラメントの先が M線で出会い（H帯が消える）、A帯（太いフィラメント 1.6 µm）は変わらない", () => {
    const z = sarcomereState(0.75).length / 2;
    expect(z - 10).toBeCloseTo(0, 1); // 細いフィラメント 1.0 µm がちょうど中央まで
    expect(2 * z - 16).toBeGreaterThan(0); // I帯はまだ残る
  });
});

describe("胎児循環: 流れがつり合い、生まれると短絡が閉じる", () => {
  const sum = (keys: string[], k: 0 | 1) => keys.reduce((s, key) => s + FETAL_FLOWS[key][k], 0);
  it("どの合流・分かれ目でも入る量と出る量が同じ（胎児と生まれた後）", () => {
    for (const k of [0, 1] as const) {
      expect(sum(["dv", "liver", "ivc-low"], k)).toBe(FETAL_FLOWS.ivc[k]); // 下大静脈
      expect(sum(["ivc", "svc"], k)).toBe(sum(["tv", "fo"], k)); // 右心房
      expect(FETAL_FLOWS.tv[k]).toBe(FETAL_FLOWS.pt[k]); // 右心室
      expect(FETAL_FLOWS.pt[k]).toBe(sum(["da", "pa-r", "pa-l"], k)); // 肺動脈の分かれ目
      expect(sum(["fo", "pv-r", "pv-l"], k)).toBe(FETAL_FLOWS.mv[k]); // 左心房
      expect(FETAL_FLOWS.mv[k]).toBe(FETAL_FLOWS.aao[k]); // 左心室
      expect(FETAL_FLOWS.aao[k]).toBe(sum(["head", "isthmus"], k)); // 大動脈弓
      expect(sum(["isthmus", "da"], k)).toBe(FETAL_FLOWS.dao[k]); // 下行大動脈
      expect(FETAL_FLOWS.dao[k]).toBe(sum(["ua-r", "ua-l", "legs"], k));
      expect(sum(["ua-r", "ua-l"], k)).toBe(FETAL_FLOWS.uv[k]); // 胎盤
      expect(FETAL_FLOWS.head[k]).toBe(FETAL_FLOWS.svc[k]);
      expect(FETAL_FLOWS.legs[k]).toBe(FETAL_FLOWS["ivc-low"][k] + (k ? FETAL_FLOWS.liver[1] : 0));
    }
  });

  it("胎児では胎盤 約 40%・動脈管 約 45%・卵円孔 約 30%・肺 約 10%。生まれた後は短絡が 0 で肺へ右心室の全部", () => {
    expect(FETAL_FLOWS.uv[0]).toBe(40);
    expect(FETAL_FLOWS.da[0]).toBe(45);
    expect(FETAL_FLOWS.fo[0]).toBe(30);
    expect(sum(["pa-r", "pa-l"], 0)).toBe(10);
    for (const key of ["uv", "dv", "fo", "da", "ua-r", "ua-l"]) expect(FETAL_FLOWS[key][1], key).toBe(0);
    expect(sum(["pa-r", "pa-l"], 1)).toBe(FETAL_FLOWS.tv[1]);
  });

  it("生まれるとき: 臍帯 → 肺 → 卵円孔 → 動脈管 の順に変わり、胎児の区分の間は変わらない", () => {
    expect(birthState(0.7)).toEqual({ cord: 0, lungs: 0, foramen: 0, ductus: 0, after: 0 });
    const order = (f: (u: number) => number) => [0.76, 0.78, 0.8, 0.82, 0.84, 0.86, 0.88, 0.9].findIndex((u) => f(u) > 0.5);
    const b = (key: keyof ReturnType<typeof birthState>) => order((u) => birthState(u)[key]);
    expect(b("cord")).toBeLessThanOrEqual(b("lungs"));
    expect(b("lungs")).toBeLessThan(b("foramen"));
    expect(b("foramen")).toBeLessThan(b("ductus"));
    expect(birthState(0.95)).toEqual({ cord: 1, lungs: 1, foramen: 1, ductus: 1, after: 1 });
  });
});

describe("嚥下: 守りの順番", () => {
  it("軟口蓋が鼻咽頭をふさぎ、喉頭が上がってから喉頭蓋が倒れ、そのあと食道入口部が開く", () => {
    const first = (f: (u: number) => number) => {
      for (let u = 0; u < 1; u += 0.002) if (f(u) > 0.5) return u;
      return 1;
    };
    const s = (key: keyof ReturnType<typeof swallowState>) => first((u) => swallowState(u)[key] as number);
    expect(s("velum")).toBeLessThan(s("epiglottis"));
    expect(s("elevate")).toBeLessThan(s("epiglottis"));
    expect(s("glottis")).toBeLessThan(s("ues"));
    expect(s("epiglottis")).toBeLessThan(s("ues"));
  });

  it("咽頭期の6つの動き（①鼻咽腔閉鎖〜⑥食道入口部開大）が番号の順に始まり、どれも咽頭期（嚥下反射のあと）に起こる", () => {
    const first = (f: (u: number) => number) => {
      for (let u = 0; u < 1; u += 0.001) if (f(u) > 0.5) return u;
      return 1;
    };
    const onsets = SWALLOW_STEPS.map((step) => first((u) => swallowState(u)[step.key]));
    for (let i = 1; i < onsets.length; i++) expect(onsets[i], SWALLOW_STEPS[i].label).toBeGreaterThan(onsets[i - 1]);
    const from = SWALLOW_SPANS.find((span) => span.key === "trigger")!.from;
    const to = SWALLOW_SPANS.find((span) => span.key === "pharyngeal")!.to;
    for (const [i, step] of SWALLOW_STEPS.entries()) {
      expect(onsets[i], step.label).toBeGreaterThan(from - 0.02);
      expect(onsets[i], step.label).toBeLessThan(to);
      // 一覧を押して移る所では、その動きが起きている
      expect(swallowState(step.at)[step.key], step.label).toBeGreaterThan(0.5);
    }
  });

  it("食道入口部が開いている間と、喉頭蓋が倒れている間は、息が止まっている（嚥下性無呼吸）。そのあとは吐くことから", () => {
    for (let u = 0; u < 1; u += 0.005) {
      const s = swallowState(u);
      if (s.ues > 0.1 || s.epiglottis > 0.1) expect(s.apnea, `u=${u}`).toBeGreaterThan(0.9);
    }
    // 無呼吸が終わったすぐあとは吐く（breath が負）
    expect(swallowState(0.63).breath).toBeLessThan(0);
    expect(swallowState(0.95).breath).toBeGreaterThan(0);
  });

  // 断面は1つの場でずらす。どこかで面積が負（ヤコビアンの行列式が 0 以下）になると、面が裏返って裂けたように見える
  it.each(["normal", "aspiration"])("断面をずらす場が、1周のどの時点でも折れ返らない（%s）", (option) => {
    // 差分の幅は小さく（食道入口部では道すじの両側を細いすき間から広げるので、道すじをまたぐ大きな幅だと見かけの裏返りが出る）
    const h = 0.01;
    const grid: [number, number][] = [];
    for (let a = -2.5; a <= 9; a += 0.15) for (let y = -12; y <= 5.6; y += 0.15) grid.push([a, y], [a + h, y], [a, y + h]);
    const warp = swallowWarp(grid, option);
    let worst = Infinity;
    let at = "";
    for (let u = 0; u < 1; u += 0.01) {
      const q = warp(u);
      for (let i = 0; i < q.length; i += 3) {
        const [p, pa, py] = [q[i], q[i + 1], q[i + 2]];
        const det = ((pa[0] - p[0]) * (py[1] - p[1]) - (pa[1] - p[1]) * (py[0] - p[0])) / (h * h);
        if (det < worst) {
          worst = det;
          at = `u=${u.toFixed(2)} a=${grid[i][0].toFixed(2)} y=${grid[i][1].toFixed(2)}`;
        }
      }
    }
    expect(worst, at).toBeGreaterThan(0.05);
  }, 120000);

  it("嚥下の空気の流れ: 吸うと下へ・吐くと上へ流れ、飲み込んでいる間（嚥下性無呼吸）は消える。筋は空気の道（咽頭）の幅の中", () => {
    const model = buildSwallow();
    const flow = model.root.getObjectByName("air-flow") as THREE.Mesh;
    const pos = flow.geometry.getAttribute("position");
    const col = flow.geometry.getAttribute("color");
    /** 咽頭（y が 3〜-2）にある筋の頭の、y の平均と見えている量 */
    const look = () => {
      let y = 0;
      let n = 0;
      let alpha = 0;
      for (let v = 0; v < pos.count; v += 16) {
        alpha += col.getW(v);
        if (pos.getY(v) < 3 && pos.getY(v) > -2) {
          y += pos.getY(v);
          n++;
        }
      }
      return { y: y / Math.max(1, n), alpha };
    };
    // 頭（v）と尾（v + 14）の y の差で向きを見る: 吸う（下へ）なら頭が尾より下
    const heading = () => {
      let down = 0;
      let up = 0;
      for (let v = 0; v < pos.count; v += 16) {
        if (col.getW(v) < 0.05 || pos.getX(v) > 1.6) continue;
        const dy = pos.getY(v) - pos.getY(v + 14);
        if (dy < -0.05) down++;
        if (dy > 0.05) up++;
      }
      return { down, up };
    };
    const run = (u: number) => {
      for (let k = 0; k < 30; k++) model.update(u, 1 / 60, { dots: null, option: "normal", quiz: false });
    };
    // 吸う（呼吸に戻るの終わり）
    const inhaleU = [...Array(100)].map((_, i) => 0.86 + i * 0.0014).find((u) => swallowState(u).breath > 0.6 && swallowState(u).apnea < 0.05)!;
    run(inhaleU);
    const inhale = heading();
    expect(inhale.down).toBeGreaterThan(inhale.up * 3);
    // 吐く
    const exhaleU = [...Array(400)].map((_, i) => 0.58 + i * 0.001).find((u) => swallowState(u).breath < -0.6 && swallowState(u).apnea < 0.05)!;
    run(exhaleU);
    const exhale = heading();
    expect(exhale.up).toBeGreaterThan(exhale.down * 3);
    expect(look().alpha).toBeGreaterThan(1);
    // 嚥下性無呼吸（咽頭期）は消える
    run(0.4);
    expect(swallowState(0.4).apnea).toBeGreaterThan(0.9);
    expect(look().alpha).toBeLessThan(0.01);
    expect(flow.visible).toBe(false);
  });
});

describe("頭を回すと（半規管）", () => {
  it("回した側の外側半規管が興奮し、反対側は同じだけ抑制される", () => {
    expect(canalDrive(TURNS.left.axis, "left", "lateral")).toBeGreaterThan(0.8);
    expect(canalDrive(TURNS.left.axis, "right", "lateral")).toBeCloseTo(-canalDrive(TURNS.left.axis, "left", "lateral"), 6);
    expect(canalDrive(TURNS.right.axis, "right", "lateral")).toBeGreaterThan(0.8);
  });
  it("うなずく向きは左右の前半規管が興奮・後半規管が抑制、首を左へかしげる向きは左の前・後が興奮", () => {
    for (const side of ["left", "right"] as const) {
      expect(canalDrive(TURNS.forward.axis, side, "anterior")).toBeGreaterThan(0.5);
      expect(canalDrive(TURNS.forward.axis, side, "posterior")).toBeLessThan(-0.5);
    }
    for (const canal of ["anterior", "posterior"] as const) {
      expect(canalDrive(TURNS.tilt.axis, "left", canal)).toBeGreaterThan(0.5);
      expect(canalDrive(TURNS.tilt.axis, "right", canal)).toBeLessThan(-0.5);
    }
  });
  it("同じ速さで回り続けるとクプラは戻り、止まると反対へ曲がる", () => {
    expect(cupula(0.2)).toBeGreaterThan(0.8);
    expect(headSpeed(0.54)).toBe(1);
    expect(cupula(0.54)).toBeLessThan(0.1);
    expect(cupula(0.67)).toBeLessThan(-0.7);
    expect(Math.abs(cupula(1))).toBeLessThan(0.08);
  });
});
