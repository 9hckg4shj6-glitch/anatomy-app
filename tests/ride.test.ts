import { readFileSync } from "node:fs";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { realSegments, rideRate, speedContext, type RealJourneyData } from "../src/journey-real";
import { JOURNEYS, rightPath, stopOf } from "../src/journeys";
import { shortestRoute } from "../src/motion-models/route";
import type { CardiacCycle } from "../src/motions";
import { gaugesOf, looksOf } from "../src/ride/looks";
import { branchHoles, buildPath, LEAD, MAX_BEND, readPath, spanAt, STEP } from "../src/ride/path";

/** からだの旅の「中から見る」（src/ride/）: どの旅も、初めから終わりまで、なめらかな管の道になり、数値と進み方が決まる */

const load = (id: string): RealJourneyData => JSON.parse(readFileSync(`public/journeys/${id}.json`, "utf8"));
const cycle: CardiacCycle = JSON.parse(readFileSync("public/motions/cardiac-cycle.json", "utf8"));
/** 中から見る場面が無い（外から見る）区間 */
const OUTSIDE: Record<string, RegExp> = { reflex: /^(hammer|stretch)/ };

describe("からだの旅の中", () => {
  for (const journey of JOURNEYS) {
    const data = load(journey.id);
    const segments = realSegments(data);
    const next = (id: string) => segments.get(id)?.data.to ?? [];

    it(`${journey.title}: どの区間にも中から見る場面があり、途中に切れ目が無い`, () => {
      for (const id of segments.keys()) {
        const parts = looksOf(journey.id, id);
        if (OUTSIDE[journey.id]?.test(id)) continue;
        expect(parts, id).toBeTruthy();
        expect(parts![0].from, id).toBe(0);
        expect(parts![parts!.length - 1].to, id).toBe(1);
        for (let i = 1; i < parts!.length; i++) expect(parts![i].from, id).toBe(parts![i - 1].to);
        for (const { look } of parts!) expect(look.see.length, `${id} の説明`).toBeGreaterThan(6);
      }
    });

    for (const mission of journey.missions) it(`${journey.title}・${mission.label}: 道が急に曲がらず、枠がねじれない`, () => {
      const stops = rightPath(journey, mission).map((id) => stopOf(journey, id).at);
      for (let i = 1; i < stops.length; i++) {
        const ids = shortestRoute(next, stops[i - 1], stops[i])!;
        const route = ids.flatMap((id) => segments.get(id)!.line.length < 1e-4 && ids.length > 1 ? [] : (looksOf(journey.id, id) ?? []).map((part) => ({ segment: segments.get(id)!, ...part })));
        if (!route.length) continue;
        const path = buildPath(route);
        expect(path.spans[0].q0).toBe(LEAD);
        const t = new THREE.Vector3();
        const u = new THREE.Vector3();
        let worst = 0;
        for (let k = 1; k < path.count; k++) {
          t.fromArray(path.t, k * 3);
          u.fromArray(path.t, k * 3 - 3);
          worst = Math.max(worst, (t.angleTo(u) / STEP) * Math.max(1, path.base[k]));
          expect(Math.abs(t.dot(u.fromArray(path.n, k * 3)))).toBeLessThan(0.02);
        }
        expect(worst, `${ids.join(" → ")} の曲がり`).toBeLessThan(MAX_BEND * 1.4);
        // カメラから主役が見える向きにある（先を見る向きと 45° 以内）
        const at = (q: number) => { const v = new THREE.Vector3(); readPath(path, path.c, q, v); return v; };
        for (let q = path.spans[0].q0; q < path.spans[path.spans.length - 1].q1; q += 0.5) {
          const eye = at(q - 2.6);
          const to = at(q + 4).lerp(at(q + 0.8), 0.45).sub(eye);
          expect(to.angleTo(at(q).sub(eye)), `${spanAt(path, q).id} の主役の向き`).toBeLessThan(0.6);
        }
        for (const hole of branchHoles(path, ids, segments)) expect(Number.isFinite(hole.angle) && hole.q > 0 && hole.q < path.length, hole.id).toBe(true);
      }
    });

    it(`${journey.title}: 数値が出て、画面で見せる秒数が長すぎない`, () => {
      const speed = speedContext(data, journey.id === "blood" ? cycle : undefined);
      for (const [id, segment] of segments) {
        for (const f of [0, 0.5, 1]) for (const g of gaugesOf(journey.id, id, f, journey.missions[0].id)) {
          expect(g.text, `${id} ${g.label}`).not.toMatch(/NaN|undefined/);
          if (g.level !== undefined) expect(g.level, `${id} ${g.label}`).toSatisfy((v: number) => v >= 0 && v <= 1);
        }
        for (const { from, to, look } of looksOf(journey.id, id) ?? []) {
          const rate = rideRate(speed, segment, from, to, look.seconds, !!look.valve);
          expect(Number.isFinite(rate.clock) && rate.clock > 0, `${id} の進み方`).toBe(true);
          expect(look.seconds, id).toBeLessThan(20);
        }
      }
    });
  }
});
