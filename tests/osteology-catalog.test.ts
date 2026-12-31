import { spawnSync } from "node:child_process";
import path from "node:path";
import indexJson from "../content/osteology/index.json";
import scapulaJson from "../content/osteology/upper/scapula.json";
import { pins, termById } from "../src/content";
import { catalog, checkBone, checksOf, entryOf, isLessonId, isMainEntry, lessonBones, lessonMatches, lessonProblems, loadLesson, NAMES_MAX, nextEntry, regions, shelfOf, stepTargets, targetBone, wordName } from "../src/osteology/catalog";
import { PAINT } from "../src/osteology/scene";
import { boneWords, charOf } from "../src/osteology/words";
import type { Lesson } from "../src/osteology/types";
import { EXTRA_VIEWS, VIEW_DIRECTIONS } from "../src/point-views";
// @ts-expect-error 型の無い node のスクリプト
import { audit, EXTRA_VIEW_NAMES, lessonProblems as scriptProblems, loadData, toTsv, VIEW_NAMES } from "../scripts/audit-osteology.mjs";

const ROOT = path.resolve(__dirname, "..");
const scapula = scapulaJson as unknown as Lesson;
const copy = (): Lesson => structuredClone(scapula);

// 骨学の学習の教材と目次（docs/骨学の学習.md）
describe("骨学の学習の教材", () => {
  it("目次の授業はすべて開け、今の語・ピンで問題が無い", async () => {
    expect(catalog.length).toBe(indexJson.lessons.length);
    for (const entry of catalog) {
      const { lesson, problems } = await loadLesson(entry.id);
      expect(problems).toEqual([]);
      expect(lesson?.id).toBe(entry.id);
      expect(lesson?.boneId).toBe(entry.boneId);
    }
  });

  it("肩甲骨の基本は前回の1問・途中の問い2つを入れて11の節と、3つの確認（肩甲棘・関節窩・下角）", () => {
    expect(scapula.steps.map((step) => step.id)).toEqual(["q-before", "where", "shape", "spine", "socket", "q-spine", "angle", "q-socket", "orient", "recall", "wrap"]);
    expect(checksOf(scapula).map((check) => [check.id, check.kind, check.targetId])).toEqual([
      ["find-spine", "point", "spine-of-scapula"],
      ["name-socket", "locate", "glenoid-cavity"],
      ["find-angle", "point", "inferior-angle-of-scapula"],
    ]);
    // 目印はすべて肩甲骨の部位で、ピンがある（3Dで押して確かめられる）
    for (const id of scapula.targetIds) {
      expect(termById.get(id)?.of).toBe("scapula");
      expect(pins[id]).toBeTruthy();
    }
    // 別の角度は授業の向きと違う向き
    for (const check of scapula.checks) {
      expect(check.practiceViews.length).toBeGreaterThan(0);
      expect(check.practiceViews).not.toContain(check.view);
    }
  });

  it("どの骨の授業も: 目印は授業で見せる骨の部位でピンがあり、目印ごとに見る節と問題が1つずつ。練習の向きは授業の向きと違う", async () => {
    for (const entry of catalog) {
      if (entry.primer || entry.kind) continue;
      const { lesson } = await loadLesson(entry.id);
      expect(lesson!.targetIds, entry.id).toEqual(entry.targetIds);
      expect(lesson!.targetIds.length, entry.id).toBeGreaterThanOrEqual(2);
      // 医学へ進むは、これまでの段を学んだ人の段なので5つまで（どれも、見せてすぐ名前を問う）
      expect(lesson!.targetIds.length, entry.id).toBeLessThanOrEqual(shelfOf(entry) === "medical" ? 5 : 4);
      for (const id of lesson!.targetIds) {
        expect(termById.get(id)?.of, id).toBeTruthy();
        expect(lessonBones(lesson!), id).toContain(targetBone(lesson!, id));
        expect(pins[id], id).toBeTruthy();
        expect(lesson!.steps.filter((step) => step.kind === "landmark" && step.targetId === id).length, id).toBe(1);
        expect(checksOf(lesson!).filter((check) => check.targetId === id).length, id).toBe(1);
      }
      for (const check of lesson!.checks) {
        expect(check.practiceViews.length, check.id).toBeGreaterThan(0);
        expect(check.practiceViews, `${entry.id} ${check.id}`).not.toContain(check.view);
      }
      // 最後はまとめ、その前に思い出す節
      expect(lesson!.steps.at(-1)?.kind).toBe("wrap");
      expect(lesson!.steps.at(-2)?.kind).toBe("recall");
    }
  });

  it("目次: 部位の見出しにみな入り、「次へ」は目次の順（主の道すじと理解を深めるはまたがない。最後は無し）", () => {
    for (const entry of catalog) expect(regions.some((region) => region.id === entry.region), entry.id).toBe(true);
    expect(catalog[0].id).toBe("first-core");
    expect(nextEntry("first-steps")?.id).toBe("first-review");
    expect(nextEntry("first-review")?.id).toBe("skeleton-map");
    // 全身めぐりの最後から、肩甲骨の目印のレッスンへは続けない
    expect(nextEntry("review-all")).toBeNull();
    expect(nextEntry("scapula-basics")?.id).toBe(catalog[catalog.findIndex((entry) => entry.id === "scapula-basics") + 1].id);
    expect(nextEntry(catalog.at(-1)!.id)).toBeNull();
    expect(nextEntry("nothing")).toBeNull();
  });

  it("骨から選ぶ: 骨・目印の名前、読み（ローマ字も）、英語で探せる", () => {
    const ids = (query: string) => catalog.filter((entry) => lessonMatches(entry, query)).map((entry) => entry.id);
    expect(ids("")).toEqual(catalog.map((entry) => entry.id));
    // 骨を見分けるのレッスン（肩甲棘と肩峰）も、目印の名前で出る（鎖骨の両端は「肩峰端」で当たる）
    expect(ids("肩峰")).toEqual(["scapula-processes", "clavicle-ends", "compare-scapula", "arm-marks-more", "joint-shoulder"]);
    expect(ids("けんぽう")).toEqual(["scapula-processes", "clavicle-ends", "compare-scapula", "arm-marks-more", "joint-shoulder"]);
    expect(ids("ケンポウ")).toEqual(["scapula-processes", "clavicle-ends", "compare-scapula", "arm-marks-more", "joint-shoulder"]);
    expect(ids("kenpou")).toEqual(["scapula-processes", "clavicle-ends", "compare-scapula", "arm-marks-more", "joint-shoulder"]);
    expect(ids("Acromion")).toEqual(["scapula-processes", "compare-scapula"]);
    // 関節のレッスンは、教える靱帯・関節の読みや英語でも出る
    expect(ids("しつがいじんたい")).toEqual(["joint-knee-sides"]);
    expect(ids("anterior cruciate")).toEqual(["joint-knee"]);
    // 寛骨の外形は「大腿骨を受けるくぼみ」で、紹介の言葉にも当たる。肩と股の頭とくぼみは目印の大腿骨頭で
    // 全身をめぐるレッスンは、色分けして見せる骨（凡例）の名前でも出る（目次の順なので先に）
    expect(ids("大腿骨")).toEqual(["first-leg", "first-review", "lower-limb", "leg-review", "limbs-compare", "review-all", "bone-joints", "words-ends", "femur-upper", "femur-lower", "hip-outer", "compare-joints", "hip-socket", "femur-line", "femur-muscles", "knee-back-lines", "knee-epicondyles", "lower-finish", "joint-hip"]);
    expect(ids("femur")).toEqual(["first-leg", "first-review", "lower-limb", "leg-review", "limbs-compare", "review-all", "bone-joints", "words-ends", "femur-upper", "femur-lower", "compare-joints", "femur-line", "femur-muscles", "knee-back-lines", "knee-epicondyles", "joint-hip"]);
    expect(ids("舟状骨")).toEqual(["hand-near", "hand", "arm-review", "foot-back", "foot", "leg-review", "hand-landmarks", "foot-edges", "carpal-tunnel"]);
    expect(ids("navicular")).toEqual(["foot-back", "foot", "leg-review", "foot-edges", "joint-arch", "joint-midfoot"]);
    // ことばのレッスンは字・目印の名前で出る。例に使う骨の名前（上腕骨）では出ない
    expect(ids("切痕")).toEqual(["words-hollows", "spine-arch", "sternum-marks", "spine-halves", "forearm-turn", "scapula-faces", "hip-rami", "hip-socket", "tibia-shaft", "jaw-joint", "skull-under-back", "frontal-parts", "skull-small-bones"]);
    expect(ids("上後腸骨棘")).toEqual(["words-read", "hip-spines"]);
    expect(ids("上腕骨").filter((id) => id.startsWith("words"))).toEqual([]);
    expect(ids("寛骨臼")).toEqual(["bone-joints", "hip-outer", "compare-joints", "hip-socket", "joint-hip-growth"]);
    expect(ids("存在しない骨")).toEqual([]);
  });

  it("初めての骨学: いちばん初めにあり、目印・確認の問題を持たず、問いの節で向きの言葉を確かめる", async () => {
    const entry = entryOf("first-steps")!;
    expect(entry.primer).toBe(true);
    expect(entry.region).toBe("intro");
    const { lesson, problems } = await loadLesson("first-steps");
    expect(problems).toEqual([]);
    expect(lesson!.primer).toBe(true);
    expect(lesson!.targetIds).toEqual([]);
    expect(lesson!.checks).toEqual([]);
    const questions = lesson!.steps.filter((step) => step.kind === "question");
    expect(questions.map((step) => step.id)).toEqual(["q-right", "q-back", "q-lateral", "q-proximal"]);
    // 本人の右は3Dのタップ、ほかは言葉を選ぶ（正解は解剖学的正位で決まる向き）
    expect(questions.map((step) => (step.kind === "question" ? step.tap?.termId ?? step.answer : ""))).toEqual(["humerus", "posterior", "lateral", "proximal"]);
    // 教える言葉は共通の語（右・左・上・下・前・後・内側・外側・近位・遠位）
    const words = lesson!.steps.flatMap((step) => ("words" in step ? step.words ?? [] : []));
    expect(words).toEqual(["right", "left", "superior", "inferior", "anterior", "posterior", "medial", "lateral", "proximal", "distal"]);
    for (const id of words) expect(termById.get(id)?.system, id).toBe("basics");
    // 問いの前に、その言葉を教える節がある（教えていない言葉を問わない）
    const at = (id: string) => lesson!.steps.findIndex((step) => step.id === id);
    expect(at("right")).toBeLessThan(at("q-right"));
    expect(at("updown")).toBeLessThan(at("q-back"));
    expect(at("medial")).toBeLessThan(at("q-lateral"));
    expect(at("proximal")).toBeLessThan(at("q-proximal"));
    expect(lesson!.steps.at(-1)?.kind).toBe("wrap");
    // 骨の名前で探しても出ない（例に使う上腕骨は骨のレッスンへ）。向きの言葉では出る
    expect(lessonMatches(entry, "上腕骨")).toBe(false);
    expect(lessonMatches(entry, "向き")).toBe(true);
  });

  it("問いの節の壊れ方も見つける（正解の欠け・タップと選択肢の両方・部位をタップ）", async () => {
    const primer = (await loadLesson("first-steps")).lesson!;
    const question = (l: Lesson) => l.steps.find((step) => step.kind === "question" && !!step.options)! as Extract<Lesson["steps"][number], { kind: "question" }>;
    const tapped = (l: Lesson) => l.steps.find((step) => step.kind === "question" && !!step.tap)! as Extract<Lesson["steps"][number], { kind: "question" }>;
    const cases: [string, (lesson: Lesson) => void, RegExp][] = [
      ["正解が無い", (l) => { question(l).answer = "nothing"; }, /正解がちょうど1つ無い/],
      ["両方", (l) => { tapped(l).options = [{ id: "a", label: "a" }]; }, /どちらか1つ/],
      ["部位をタップ", (l) => { tapped(l).tap = { termId: "greater-tubercle", side: "right" }; }, /タップで答える骨の語が無い/],
      ["言葉の語が無い", (l) => { const step = l.steps.find((s) => "words" in s && s.words); if (step && "words" in step) step.words = ["no-such-term"]; }, /言葉の語が無い: no-such-term/],
      ["目印を足す", (l) => l.targetIds.push("greater-tubercle"), /初めての骨学に目印/],
    ];
    const byId = new Map(loadData().terms.map((term: { id: string }) => [term.id, term]));
    for (const [name, broke, message] of cases) {
      const lesson = structuredClone(primer);
      broke(lesson);
      expect(lessonProblems(lesson).join("\n"), name).toMatch(message);
      expect(scriptProblems(lesson, byId, pins).join("\n"), name).toMatch(message);
    }
  });

  it("ことば・見分けるの授業: 目印は授業の骨の部位か骨1本で、目印ごとに教える節と問題が1つずつ。最後は思い出す節とまとめ", async () => {
    const deepen = catalog.filter((entry) => entry.kind === "words" || entry.kind === "compare");
    expect(deepen.map((entry) => entry.id)).toEqual(["bone-joints", "words-read", "words-ridges", "words-hollows", "words-holes", "words-ends", "words-bumps", "compare-scapula", "compare-joints", "compare-forearm", "compare-leg", "compare-vertebrae"]);
    for (const entry of deepen) {
      const { lesson } = await loadLesson(entry.id);
      expect(lesson!.kind, entry.id).toBe(entry.kind);
      expect(regions.find((region) => region.id === entry.region)?.section, entry.id).toBe("deepen");
      expect(lesson!.targetIds.length, entry.id).toBeGreaterThanOrEqual(2);
      // 医学へ進むは、これまでの段を学んだ人の段なので5つまで（どれも、見せてすぐ名前を問う）
      expect(lesson!.targetIds.length, entry.id).toBeLessThanOrEqual(shelfOf(entry) === "medical" ? 5 : 4);
      for (const id of lesson!.targetIds) {
        const term = termById.get(id)!;
        // 部位ならピンがあり、骨1本（橈骨・尺骨）は光らせて名前を選ぶ問題だけ
        if (term.of) expect(pins[id], id).toBeTruthy();
        expect(lessonBones(lesson!), id).toContain(term.of ?? id);
        expect(lesson!.steps.some((step) => stepTargets(step).includes(id)), `${entry.id} ${id}`).toBe(true);
        const checks = checksOf(lesson!).filter((check) => check.targetId === id);
        expect(checks.length, id).toBe(1);
        if (!term.of) expect(checks[0].kind).toBe("locate");
      }
      for (const check of lesson!.checks) {
        expect(lessonBones(lesson!), check.id).toContain(checkBone(check));
        expect(check.practiceViews, `${entry.id} ${check.id}`).not.toContain(check.view);
      }
      expect(lesson!.steps.at(-1)?.kind).toBe("wrap");
      expect(lesson!.steps.at(-2)?.kind).toBe("recall");
    }
  });

  it("名前を分けて読む: 字を入れかえた名前はみな語の名前で、上前腸骨棘から4つの腸骨棘になる", async () => {
    const lesson = (await loadLesson("words-read")).lesson!;
    const spines = lesson.steps.find((step) => step.id === "spines");
    if (spines?.kind !== "word") throw new Error("spines が名前を分ける節でない");
    expect(wordName(spines)).toBe("上前腸骨棘");
    expect(wordName(spines, [1, 1])).toBe("下後腸骨棘");
    expect(Object.values(spines.forms).map((form) => form.termId).sort()).toEqual([
      "anterior-inferior-iliac-spine", "anterior-superior-iliac-spine", "posterior-inferior-iliac-spine", "posterior-superior-iliac-spine",
    ]);
    for (const [name, form] of Object.entries(spines.forms)) expect(termById.get(form.termId)?.ja).toBe(name);
    // 英語の語順と結ぶ語は、その名前の英語の中にある
    for (const part of spines.parts) for (const choice of part.choices) expect(choice.en && /anterior|posterior|superior|inferior|iliac|spine/.test(choice.en)).toBe(true);
  });

  it("骨のことば: 字の実例はその字で終わる語で、名前の終わりの字を長い字から当てる", () => {
    for (const word of boneWords) {
      expect(word.instances.length, word.char).toBeGreaterThanOrEqual(2);
      for (const id of word.instances) expect(termById.get(id)?.ja.replace(/（[^）]*）$/, "").endsWith(word.char), `${word.char} ${id}`).toBe(true);
      if (word.lesson) expect(entryOf(word.lesson), word.char).toBeTruthy();
    }
    expect(charOf({ ja: "大坐骨切痕" })?.char).toBe("切痕");
    expect(charOf({ ja: "外側顆（大腿骨）" })?.char).toBe("顆");
    expect(charOf({ ja: "棘突起" })?.char).toBe("突起");
    expect(charOf({ ja: "肩甲骨" })).toBeUndefined();
    expect(charOf({ ja: "窩" })).toBeUndefined();
  });

  it("ことば・見分けるの壊れ方も見つける（入れかえの名前の欠け・見せる骨・骨1本をタップで問う）", async () => {
    const byId = new Map(loadData().terms.map((term: { id: string }) => [term.id, term]));
    const read = (await loadLesson("words-read")).lesson!;
    const forearm = (await loadLesson("compare-forearm")).lesson!;
    const cases: [string, Lesson, (lesson: Lesson) => void, RegExp][] = [
      ["名前の欠け", read, (l) => { const step = l.steps.find((s) => s.kind === "word" && s.id === "spines"); if (step?.kind === "word") delete step.forms["下後腸骨棘"]; }, /「下後腸骨棘」の語が forms に無い/],
      ["名前が違う", read, (l) => { const step = l.steps.find((s) => s.kind === "word" && s.id === "spines"); if (step?.kind === "word") step.forms["下後腸骨棘"].termId = "ischial-spine"; }, /「下後腸骨棘」の語の名前が違う/],
      ["授業に無い骨", read, (l) => { l.steps.find((s) => s.id === "intro")!.bone = "femur"; }, /見せる骨が授業の骨に無い: femur/],
      ["骨1本をタップで", forearm, (l) => { l.checks[0].kind = "point"; }, /骨1本の目印は名前を選ぶ問題/],
      ["共通点が無い", forearm, (l) => { const step = l.steps.find((s) => s.kind === "compare"); if (step?.kind === "compare") step.common = ""; }, /共通点1つと見分ける手がかり/],
    ];
    for (const [name, base, broke, message] of cases) {
      const lesson = structuredClone(base);
      broke(lesson);
      expect(lessonProblems(lesson).join("\n"), name).toMatch(message);
      expect(scriptProblems(lesson, byId, pins).join("\n"), name).toMatch(message);
    }
  });

  it("全身の骨をめぐる: はじめの一歩のすぐあとに、まとめて見る10本と、その前の骨に出会う14本、区切りのまとめ3本。目印は骨の語で、どのレッスンにも日本語と英語を結ぶ問題がある", async () => {
    const tour = catalog.filter((entry) => entry.kind === "tour" && !entry.starter);
    expect(tour.filter((entry) => !entry.meet && !entry.checkpoint).map((entry) => entry.id)).toEqual(["skeleton-map", "skull-bones", "spine", "thorax", "upper-limb", "hand", "lower-limb", "foot", "limbs-compare", "review-all"]);
    expect(tour.filter((entry) => entry.meet).map((entry) => entry.id)).toEqual(["skull-cover", "skull-face", "skull-deep", "skull-small", "spine-parts", "spine-top", "thorax-parts", "ribs-parts", "hand-near", "hand-far", "hand-fingers", "foot-back", "foot-front", "foot-toes"]);
    expect(tour.filter((entry) => entry.checkpoint).map((entry) => entry.id)).toEqual(["trunk-review", "arm-review", "leg-review"]);
    expect(catalog.slice(9, 36).map((entry) => entry.id)).toEqual(tour.map((entry) => entry.id));
    // 主の道すじは、はじめの一歩と全身めぐり。肩甲骨などの目印のレッスンは理解を深めるへ
    expect(catalog.filter(isMainEntry).map((entry) => entry.id)).toEqual([...catalog.slice(0, 9).map((entry) => entry.id), ...tour.map((entry) => entry.id)]);
    expect(isMainEntry(entryOf("scapula-basics")!)).toBe(false);
    expect(PAINT.length).toBe(NAMES_MAX);
    for (const entry of tour) {
      const { lesson } = await loadLesson(entry.id);
      expect(lesson!.kind, entry.id).toBe("tour");
      expect(["tour", "tour-arm", "tour-leg", "tour-all"], entry.id).toContain(entry.region);
      // 目次の names は本体の節の names と見くらべる2つを合わせたもの
      expect(entry.names, entry.id).toEqual([...new Set(lesson!.steps.flatMap((step) => [...("names" in step ? step.names ?? [] : []), ...(step.kind === "compare" ? step.pair.map((side) => side.termId) : [])]))]);
      for (const id of lesson!.targetIds) {
        // 目印は骨1本・骨の集まり（部位ではない）で、教える節（色分け・見くらべる）と問題がある
        expect(termById.get(id)?.of, `${entry.id} ${id}`).toBeUndefined();
        expect(termById.get(id)?.system, `${entry.id} ${id}`).toBe("skeletal");
        expect(lesson!.steps.some((step) => stepTargets(step).includes(id)), `${entry.id} ${id}`).toBe(true);
        expect(checksOf(lesson!).some((check) => check.targetId === id), `${entry.id} ${id}`).toBe(true);
      }
      for (const step of lesson!.steps) if ("names" in step && step.names) expect(step.names.length, `${entry.id} ${step.id}`).toBeLessThanOrEqual(NAMES_MAX);
      const checks = checksOf(lesson!);
      // 日→英・英→日の問題と、英語の名前で問う問題がどのレッスンにもある
      expect(checks.some((check) => check.kind === "ja2en" || check.kind === "en2ja"), entry.id).toBe(true);
      expect(checks.some((check) => check.lang === "en"), entry.id).toBe(true);
      for (const check of checks) {
        expect(check.scope, `${entry.id} ${check.id}`).toBe("whole");
        expect(check.practiceViews, `${entry.id} ${check.id}`).not.toContain(check.view);
      }
      expect(lesson!.steps.at(-1)?.kind).toBe("wrap");
      expect(lesson!.steps.at(-2)?.kind).toBe("recall");
    }
  });

  it("全身をめぐるレッスンの壊れ方も見つける（部位を目印に・色分けの語・英語の問い方）", async () => {
    const byId = new Map(loadData().terms.map((term: { id: string }) => [term.id, term]));
    const map = (await loadLesson("skeleton-map")).lesson!;
    const cases: [string, Lesson, (lesson: Lesson) => void, RegExp][] = [
      ["部位を目印に", map, (l) => l.targetIds.push("acromion"), /全身をめぐるレッスンの目印は骨の語/],
      ["色分けの語が目印に無い", map, (l) => { const step = l.steps.find((s) => "names" in s && s.names); if (step && "names" in step) step.names!.push("talus"); }, /色分けの語が目印・手がかりの語に無い: talus/],
      ["色分けが多すぎる", map, (l) => { const step = l.steps.find((s) => "names" in s && s.names); if (step && "names" in step) { step.names!.push("femur"); } }, /色分けは8つまで/],
      ["日→英に lang", map, (l) => { const c = l.checks.find((x) => x.kind === "ja2en")!; c.lang = "en"; }, /lang は/],
      ["日→英の正解が無い", map, (l) => { const c = l.checks.find((x) => x.kind === "ja2en")!; c.choices = c.choices!.filter((id) => id !== c.targetId); }, /正解がちょうど1つ無い/],
      ["骨のレッスンに色分け", copy(), (l) => { (l.steps[0] as { names?: string[] }).names = ["scapula"]; }, /色分け（names）は全身をめぐるレッスンと、骨を切った節だけ/],
    ];
    for (const [name, base, broke, message] of cases) {
      const lesson = structuredClone(base);
      broke(lesson);
      expect(lessonProblems(lesson).join("\n"), name).toMatch(message);
      expect(scriptProblems(lesson, byId, pins).join("\n"), name).toMatch(message);
    }
  });

  it("目次に無い授業・おかしなアドレスは開かない", async () => {
    expect(isLessonId("scapula-basics")).toBe(true);
    expect(isLessonId("../exam")).toBe(false);
    expect(isLessonId("<script>")).toBe(false);
    expect(entryOf("nothing")).toBeUndefined();
    expect((await loadLesson("nothing")).lesson).toBeNull();
    expect((await loadLesson("../../x")).lesson).toBeNull();
  });

  it("壊れた教材は理由つきで開かない（参照切れ・別の骨の部位・正解の欠け・向きの名前）", () => {
    const cases: [string, (lesson: Lesson) => void, RegExp][] = [
      ["語が無い", (l) => l.contextIds.push("no-such-term"), /語が無い: no-such-term/],
      ["別の骨の部位", (l) => l.targetIds.push("greater-trochanter"), /greater-trochanter は scapula の部位ではない/],
      ["向きの名前", (l) => (l.steps[0].view = "upside" as never), /向きの名前が無い: upside/],
      // 真上から（top）は見る節・切りかえだけ。問題の向きには使えない（押せる広さを測る向きに無い）
      ["問題の向きに真上から", (l) => (l.checks[0].view = "top" as never), /向きの名前が無い: top/],
      ["節の重複", (l) => (l.steps[2].id = "where"), /節の ID が重複: where/],
      ["問題が無い", (l) => { const recall = l.steps.find((s) => s.kind === "recall"); if (recall?.kind === "recall") recall.checks.push("missing"); }, /問題が無い: missing/],
      ["正解が無い選択肢", (l) => { const c = l.checks.find((x) => x.kind === "locate")!; c.choices = c.choices!.filter((id) => id !== c.targetId); }, /正解がちょうど1つ無い/],
      ["正解が2つ", (l) => { const c = l.checks.find((x) => x.kind === "locate")!; c.choices = [...c.choices!, c.targetId]; }, /正解がちょうど1つ無い/],
      ["まちがいの説明が別の骨", (l) => (l.checks[0].confusions = { "head-of-humerus": "x" }), /同じ骨の部位ではない: head-of-humerus/],
      ["まちがいの説明に正解", (l) => (l.checks[0].confusions = { [l.checks[0].targetId]: "x" }), /正解をまちがいの説明に入れている/],
    ];
    const byId = new Map(loadData().terms.map((term: { id: string }) => [term.id, term]));
    for (const [name, broke, message] of cases) {
      const lesson = copy();
      broke(lesson);
      expect(lessonProblems(lesson).join("\n"), name).toMatch(message);
      // build の検査（scripts/audit-osteology.mjs）も同じものを見つける
      expect(scriptProblems(lesson, byId, pins).join("\n"), name).toMatch(message);
    }
  });

  it("build の検査の向きの名前は 3D の向きと同じ", () => {
    expect([...VIEW_NAMES].sort()).toEqual(Object.keys(VIEW_DIRECTIONS).sort());
    expect(EXTRA_VIEW_NAMES).toEqual(Object.keys(EXTRA_VIEWS));
  });

  it("build の検査（--check）が通り、一覧は毎回同じ・560語を骨の数として数えない", () => {
    const run = spawnSync(process.execPath, [path.join(ROOT, "scripts/audit-osteology.mjs"), "--check"], { encoding: "utf8" });
    expect(run.status, run.stderr).toBe(0);
    const first = audit();
    expect(first.errors).toEqual([]);
    expect(toTsv(first.rows)).toBe(toTsv(audit().rows));
    const rows = first.rows as { termId: string; of: string; 入門unit: string; 確認状態: string; 対応レッスン: string }[];
    expect(rows.every((row) => ["利用可", "要視点調整", "要原典確認", "代替図が必要", "対象外"].includes(row.確認状態))).toBe(true);
    // 部位と、骨1本・骨の集まりを分ける。入門の語は骨格系の語の中にある
    expect(rows.filter((row) => row.of).length).toBeGreaterThan(rows.filter((row) => !row.of).length);
    expect(rows.filter((row) => row.入門unit).length).toBeLessThan(rows.length);
    for (const id of scapula.targetIds) expect(rows.find((row) => row.termId === id)?.対応レッスン).toContain("scapula-basics");
  });
});
