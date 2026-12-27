import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { termById } from "../src/content";
import { BLOOD_PACE, motionAt, paceScales, realSegments, speedContext, type RealJourneyData } from "../src/journey-real";
import { JOURNEYS, stopOf } from "../src/journeys";
import type { CardiacCycle } from "../src/motions";
import { shortestRoute } from "../src/motion-models/route";

/** からだの旅の実際の形（public/journeys/<旅>.json・src/journey-real.ts）: 道のつながり・語・速さ */

const load = (id: string): RealJourneyData => JSON.parse(readFileSync(`public/journeys/${id}.json`, "utf8"));
const cycle: CardiacCycle = JSON.parse(readFileSync("public/motions/cardiac-cycle.json", "utf8"));

describe("からだの旅の実際の形", () => {
  for (const journey of JOURNEYS) {
    const data = load(journey.id);
    const segments = realSegments(data);
    const next = (id: string) => segments.get(id)?.data.to ?? [];

    it(`${journey.title}: 所の道があり、選択肢の先まで道がつながる`, () => {
      for (const stop of journey.stops) {
        expect(segments.has(stop.at), `${stop.id}: 道 ${stop.at}`).toBe(true);
        for (const option of stop.fork?.options ?? []) {
          if (!option.to) continue;
          const to = stopOf(journey, option.to);
          expect(shortestRoute(next, stop.at, to.at), `${stop.id}（${stop.at}）→ ${to.id}（${to.at}）`).not.toBeNull();
        }
      }
    });

    it(`${journey.title}: 道の終わりと次の道の初めがつながり、語が図鑑にある`, () => {
      for (const [id, segment] of segments) {
        if (segment.data.term) expect(termById.has(segment.data.term), `${id}: ${segment.data.term}`).toBe(true);
        const p = segment.data.p;
        const end = p.slice(-3).map((v) => v / 10000);
        for (const to of segment.data.to) {
          const q = segments.get(to);
          expect(q, `${id} → ${to}`).toBeTruthy();
          const start = q!.data.p.slice(0, 3).map((v) => v / 10000);
          expect(Math.hypot(end[0] - start[0], end[1] - start[1], end[2] - start[2]), `${id} → ${to} の継ぎ目（m）`).toBeLessThan(0.006);
        }
      }
    });

    it(`${journey.title}: 速さの区切りが道の長さを覆い、速さが決まる`, () => {
      const speed = speedContext(data, journey.id === "blood" ? cycle : undefined);
      for (const [id, segment] of segments) {
        const list = segment.data.speed;
        expect(list.length, id).toBeGreaterThan(0);
        expect(list[0][0], `${id} の初め`).toBeCloseTo(0, 3);
        expect(list[list.length - 1][1], `${id} の終わり`).toBeCloseTo(segment.line.length, 2);
        for (const [, , spec] of list) if ("wave" in spec) expect(data.waves?.[spec.wave], `${id}: ${spec.wave}`).toBeTruthy();
        // 1拍のどこかでは前へ進む（止まったままの所が無い）
        let forward = 0;
        for (let i = 0; i < 40; i++) forward = Math.max(forward, motionAt(speed, segment, segment.line.length / 2, i / 40).velocity);
        if (segment.line.length > 0.001) expect(forward, `${id} が進む`).toBeGreaterThan(0);
      }
    });
  }

  it("血液: 大腿動脈は拍動の途中で一瞬逆流し、腎動脈はいつも前へ流れる（ADAN56）", () => {
    const data = load("blood");
    const waves = data.waves!;
    expect(Math.min(...waves.femoral_L_I)).toBeLessThan(-0.1);
    expect(Math.min(...waves.renal_R)).toBeGreaterThan(0.1);
  });

  it("血液: 心室の中は弁が開いている間だけ進む（心周期の弁の流れ）", () => {
    const data = load("blood");
    const speed = speedContext(data, cycle);
    const tv = realSegments(data).get("tv")!;
    const v = Array.from({ length: 100 }, (_, i) => motionAt(speed, tv, 0.001, (i / 100) * cycle.period).body);
    expect(Math.min(...v)).toBe(0);
    expect(Math.max(...v)).toBeGreaterThan(0.3);
  });

  it("痛みの信号: 触った感じ（Aβ線維）は速い痛み（Aδ線維）より速く大脳に届く", () => {
    const data = load("pain");
    const total = (ids: string[], mission: string) => {
      const speed = speedContext(data, undefined, mission);
      const segments = realSegments(data);
      return ids.reduce((sum, id) => {
        const segment = segments.get(id)!;
        return sum + segment.data.speed.reduce((s, [a, b]) => {
          const m = motionAt(speed, segment, (a + b) / 2, 0);
          return s + (m.body > 0 ? (b - a) / m.body : 0);
        }, 0);
      }, 0);
    };
    const pain = total(["skin", "median", "posterior-root", "horn", "stt", "stt-thal", "thalamus", "cortex"], "pain");
    const touch = total(["skin", "median", "posterior-root", "dc", "nucleus", "ml", "ml-thal", "thalamus", "cortex"], "touch");
    expect(touch).toBeLessThan(0.04);
    expect(pain).toBeGreaterThan(0.06);
    expect(pain).toBeLessThan(0.12);
  });

  it("膝蓋腱反射: たたいてから筋に戻るまで 0.02〜0.035 秒", () => {
    const data = load("reflex");
    const speed = speedContext(data);
    const segments = realSegments(data);
    const time = ["stretch", "spindle", "afferent", "posterior-root", "horn", "anterior-root", "efferent"].reduce((sum, id) => {
      const segment = segments.get(id)!;
      return sum + segment.data.speed.reduce((s, [a, b]) => s + (b - a) / motionAt(speed, segment, (a + b) / 2, 0).body, 0);
    }, 0);
    expect(time).toBeGreaterThan(0.02);
    expect(time).toBeLessThan(0.035);
  });

  it("光: 右の視野の道は体の左へ渡り、左の視野の道は右にとどまる。前（眼）から後ろ（後頭葉）へ進む", () => {
    const segments = realSegments(load("light"));
    const end = (id: string) => segments.get(id)!.data.p.slice(-3).map((v) => v / 10000);
    // 体の左が +x、前が +z
    expect(end("cortex-l")[0]).toBeGreaterThan(0);
    expect(end("cortex-r")[0]).toBeLessThan(0);
    expect(end("retina-n")[0]).toBeGreaterThan(end("lens")[0]);
    expect(end("retina-t")[0]).toBeLessThan(end("lens")[0]);
    for (const [a, b] of [["lens", "retina-n"], ["retina-n", "nerve"], ["nerve", "tract-l"], ["tract-l", "cortex-l"]]) expect(end(b)[2], `${a} → ${b}`).toBeLessThan(end(a)[2]);
  });

  it("食べ物: 体の中の時間は早送りで、小腸と大腸に長くとどまる", () => {
    const data = load("food");
    const time = (id: string) => data.segments[id].speed.reduce((sum, [, , spec]) => sum + ("time" in spec ? spec.time : 0), 0);
    expect(time("esophagus")).toBeLessThan(30);
    expect(time("stomach")).toBeGreaterThan(3600);
    expect(time("jejunum") + time("ileum")).toBeGreaterThan(3 * 3600);
  });
  it("血液の1滴: 心臓と動脈はスロー再生で、画面の上で目に見える長さをかけて進む（どの区間も実際より速くはしない）", () => {
    const data = load("blood");
    const segments = realSegments(data);
    const speed = speedContext(data, cycle, "r-leg");
    const scales = paceScales(BLOOD_PACE, speed, segments);
    for (const [id, scale] of scales) {
      expect(scale, id).toBeGreaterThanOrEqual(BLOOD_PACE.slowest);
      expect(scale, id).toBeLessThanOrEqual(1);
    }
    // 画面の秒数（旅の画面と同じく 1/120 秒ずつ進める）
    let body = 0;
    const show = (ids: string[]) => ids.reduce((sum, id) => {
      const segment = segments.get(id)!;
      const k = scales.get(id)!;
      let s = 0;
      let t = 0;
      while (s < segment.line.length - 1e-9 && t < 60) {
        const m = motionAt(speed, segment, s, body);
        s = Math.max(0, s + (m.velocity * k) / 120);
        body += (m.clock * k) / 120;
        t += 1 / 120;
      }
      return sum + t;
    }, 0);
    // 上大静脈から右心房へ流れこむ・右心房から右心室・右心室から肺動脈幹・大動脈弓: どれも1秒より長く見える
    expect(show(["svc"])).toBeGreaterThan(1);
    expect(show(["tv", "rv"])).toBeGreaterThan(1);
    expect(show(["pv", "pt"])).toBeGreaterThan(1);
    expect(show(["av", "aorta"])).toBeGreaterThan(1);
    // 右脚へ行って戻る1周は、2分より短い
    const loop = ["svc", "tv", "rv", "pv", "pt", "rpa", "r-lung-c", "rpv", "mv", "lv", "av", "aorta", "desc", "aorta-1", "aorta-2", "aorta-3", "r-leg-a", "r-leg-c", "r-leg-v", "ivc-3", "ivc-2", "ivc-1"];
    expect(show(loop)).toBeLessThan(120);
  });
});
