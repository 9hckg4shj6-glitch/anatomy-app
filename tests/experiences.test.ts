import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import near from "../content/clinical-near.json";
import { clinicalNear, clinicalOf } from "../src/clinical";
import { termById } from "../src/content";
import { ECG_EXAMPLES } from "../src/ecg-examples";
import { experiencesOf, experienceTerms, findExperiences } from "../src/experiences";
import { JOINT_MOTIONS } from "../src/joint-motions";
import { JOURNEYS } from "../src/journeys";
import { MOTIONS } from "../src/motion-list";
import { catalog } from "../src/osteology/catalog";
import { termCard } from "../src/ui/term-card";

/** 語から体験への道（docs/精査-2026-12-27.md の2。content/experiences.json は npm run build:experiences） */
describe("語から体験への道", () => {
  it("語も行き先も、今あるもの", () => {
    const motions = new Set([...MOTIONS, ...JOINT_MOTIONS].map((item) => `#/motions/${item.id}`));
    const lessons = new Set(catalog.map((entry) => `#/osteology/lesson/${entry.id}`));
    const ecg = new Set(["#/ecg", ...ECG_EXAMPLES.map((example) => `#/ecg/${example.id}`)]);
    const journeys = new Set(JOURNEYS.flatMap((journey) => [`#/journey/${journey.id}`, ...journey.missions.map((mission) => `#/journey/${journey.id}/${mission.id}`)]));
    expect(experienceTerms().length).toBeGreaterThan(400);
    for (const [id, list] of experienceTerms()) {
      expect(termById.has(id), id).toBe(true);
      const items = experiencesOf(id, 99);
      expect(items.length, id).toBe(list.length);
      for (const { href } of items) expect(motions.has(href) || lessons.has(href) || ecg.has(href) || journeys.has(href) || href === "#/embryo", `${id} ${href}`).toBe(true);
    }
  });

  it("作ったあとに足した動き・旅・骨学のレッスンも入っている（無ければ npm run build:experiences）", () => {
    const { items } = JSON.parse(readFileSync("content/experiences.json", "utf8")) as { items: Record<string, [string, string]> };
    for (const motion of [...MOTIONS, ...JOINT_MOTIONS]) expect(items[`m:${motion.id}`]?.[0], motion.id).toBe(motion.ja);
    for (const journey of JOURNEYS) {
      expect(items[`j:${journey.id}`]?.[0], journey.id).toBe(journey.title);
      for (const stop of journey.stops) if (stop.term) expect(experiencesOf(stop.term, 99).some((item) => item.href.startsWith(`#/journey/${journey.id}`)), `${journey.id} ${stop.id}`).toBe(true);
    }
    for (const entry of catalog) expect(items[`o:${entry.id}`]?.[0], entry.id).toBe(entry.title);
    expect(existsSync("scripts/experiences.mjs")).toBe(true);
  });

  it("代表の動きが先に出る", () => {
    const first = (id: string) => experiencesOf(id)[0]?.href;
    expect(first("quadriceps-femoris")).toBe("#/motions/knee-ext");
    expect(first("biceps-brachii")).toBe("#/motions/elbow-flex");
    expect(first("gastrocnemius")).toBe("#/motions/heel-raise");
    expect(first("femur")).toBe("#/osteology/lesson/first-leg");
    expect(first("head-of-femur")).toBe("#/osteology/lesson/femur-upper");
  });

  it("調べるで、題の頭から当たるものが先に出る", () => {
    expect(findExperiences("歩く")[0].item.href).toBe("#/motions/gait");
    expect(findExperiences("嚥下")[0].item.href).toBe("#/motions/swallowing");
    expect(findExperiences("心電図")[0].strong).toBe(true);
    expect(findExperiences("膝関節").map((hit) => hit.item.href)).toContain("#/motions/knee-ext");
    expect(findExperiences("骨")).toHaveLength(0);
  });

  it("語のカードでは、語を調べているとき（open を渡す所）だけ出す", () => {
    const term = termById.get("quadriceps-femoris")!;
    expect(termCard(term).querySelector(".term-exp")).toBeNull();
    const links = [...termCard(term, { open: () => {} }).querySelectorAll<HTMLAnchorElement>(".term-exp-link")];
    expect(links.length).toBeGreaterThan(0);
    expect(links.length).toBeLessThanOrEqual(3);
  });
});

describe("関係する語の臨床項目", () => {
  it("自分の項目が無い語に、項目のある語をつなぐ", () => {
    for (const [id, list] of Object.entries(near as Record<string, string[]>)) {
      expect(termById.has(id), id).toBe(true);
      expect(clinicalOf(id), `${id} は自分の項目がある`).toBeUndefined();
      expect(clinicalNear(id)).toHaveLength(list.length);
    }
  });

  it("どの語の項目かを添えて出す", () => {
    const box = termCard(termById.get("intervertebral-disc")!).querySelector(".term-clinical")!;
    expect(box.textContent).toContain("髄核");
    expect(box.textContent).toContain("椎間板ヘルニア");
  });
});
