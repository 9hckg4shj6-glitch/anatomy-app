import fs from "node:fs";
import { joints, pins, termById } from "../src/content";
import {
  ACTIVE, baseTerm, CONTRACTION, contractionOf, JOINT_MOTIONS, jointQuestion, leanAt, LEFT, musclesAt, poseAt, sceneMuscles, scenePose, spanSummary,
  type Contraction, type JointMotionData,
} from "../src/joint-motions";
import { JOINT_SCENES, sceneOf } from "../src/joint-scenes";

/** 動きの図鑑の「関節と筋の動き」（docs/動きの図鑑.md「関節と筋の動き」）。データは scripts/joint-motions/solve.py が作る */

const data = new Map<string, JointMotionData>(JOINT_MOTIONS.map((info) => [info.id, JSON.parse(fs.readFileSync(`public/motions/joints/${info.id}.json`, "utf8"))]));
const own = JSON.parse(fs.readFileSync("content/attachments.json", "utf8")) as Record<string, { origin?: unknown[][]; insertion?: unknown[][] }>;
const za = JSON.parse(fs.readFileSync("public/models/attachments-za.json", "utf8")) as Record<string, { origin?: unknown[][]; insertion?: unknown[][] }>;

/** 起始・停止の点がある骨（src/viewer.ts の bandPaths と同じ集め方） */
const paths = JSON.parse(fs.readFileSync("content/motion-paths.json", "utf8")) as Record<string, [string, number, number, number][][]>;
function ends(term: string, kind: "origin" | "insertion"): string[] {
  // 道すじを別に決めてある筋（骨間筋・あごと眼の筋。scripts/joint-motions/paths.mjs）
  if (paths[term]) return paths[term].map((path) => path[kind === "origin" ? 0 : path.length - 1][0]);
  const t = termById.get(term)!;
  const bones = new Set<string>();
  for (const row of [...(za[term]?.[kind] ?? []), ...(own[term]?.[kind] ?? [])]) bones.add(String(row[0]));
  for (const id of (kind === "origin" ? t.originAt : t.insertionAt) ?? []) {
    const bone = termById.get(id)?.of;
    if (bone && pins[id]) bones.add(bone);
  }
  return [...bones];
}

const span = (id: string, key: string) => data.get(id)!.spans.find((s) => s.key === key)!;
const kindIn = (id: string, key: string, term: string): Contraction => spanSummary(data.get(id)!, span(id, key), term).kind;
const actIn = (id: string, key: string, term: string): number => spanSummary(data.get(id)!, span(id, key), term).act;

describe("関節と筋の動きのデータ", () => {
  it("10より多くの動きがあり、どれにもデータがある", () => {
    expect(JOINT_MOTIONS.length).toBeGreaterThanOrEqual(10);
    expect(new Set(JOINT_MOTIONS.map((m) => m.id)).size).toBe(JOINT_MOTIONS.length);
    for (const info of JOINT_MOTIONS) {
      const d = data.get(info.id)!;
      expect(d.id).toBe(info.id);
      expect(d.limb).toBe(info.limb);
      for (const m of d.muscles) {
        expect(m.act).toHaveLength(d.frames);
        expect(m.speed).toHaveLength(d.frames);
        for (const a of m.act) expect(a).toBeGreaterThanOrEqual(0), expect(a).toBeLessThanOrEqual(1);
      }
    }
  });

  it("区分は 0〜1 をすきまなく埋め、どの区分にも名前と一言がある", () => {
    for (const info of JOINT_MOTIONS) {
      const spans = data.get(info.id)!.spans;
      expect(spans[0].from).toBe(0);
      expect(spans[spans.length - 1].to).toBeCloseTo(1, 3);
      for (let i = 1; i < spans.length; i++) expect(spans[i].from).toBeCloseTo(spans[i - 1].to, 4);
      for (const s of spans) {
        expect(info.spans[s.key]?.ja, `${info.id} ${s.key}`).toBeTruthy();
        expect(info.spans[s.key]?.note, `${info.id} ${s.key}`).toBeTruthy();
      }
      expect(Object.keys(info.spans).sort()).toEqual(spans.map((s) => s.key).sort());
    }
  });

  it("関節はアプリの関節（content/joints.json）、筋は図鑑の語で、3Dの帯が引ける（起始と停止がある）", () => {
    for (const info of JOINT_MOTIONS) {
      const d = data.get(info.id)!;
      for (const joint of Object.keys(d.pose)) expect(joints[joint], `${info.id} ${joint}`).toBeTruthy();
      for (const joint of d.moving) expect(d.pose[joint], `${info.id} ${joint}`).toBeTruthy();
      if (info.plant) expect(joints[info.plant]).toBeTruthy();
      for (const m of d.muscles) expect(termById.get(baseTerm(m.term))?.system, `${info.id} ${m.term}`).toBe(info.id.startsWith("gaze") ? "sensory" : "muscular");
      // 主動作筋と、よく働く筋（活動の最大 10% 以上）は3Dに帯が出る。長掌筋は骨に付かない（手掌腱膜。scripts/pins/rules/attach.mjs は示さない）ので一覧だけ
      const shown = d.muscles.filter((m) => !/palmaris-longus/.test(m.term) && (info.main.includes(m.term) || Math.max(...m.act) >= 0.1));
      for (const m of shown) {
        expect(ends(baseTerm(m.term), "origin").length, `${m.term} の起始`).toBeGreaterThan(0);
        expect(ends(baseTerm(m.term), "insertion").length, `${m.term} の停止`).toBeGreaterThan(0);
      }
      for (const term of [...info.main, ...info.antagonists]) expect(termById.has(baseTerm(term)), `${info.id} ${term}`).toBe(true);
    }
  });

  it("主動作筋はモデルでも働く（活動の最大が 4% 以上）", () => {
    for (const info of JOINT_MOTIONS) {
      const d = data.get(info.id)!;
      for (const term of info.main) {
        const m = d.muscles.find((x) => x.term === term);
        expect(m, `${info.id} ${term}`).toBeTruthy();
        expect(Math.max(...m!.act), `${info.id} ${term}`).toBeGreaterThanOrEqual(0.04);
      }
    }
  });

  it("両脚で立つ動きだけが前傾を持つ", () => {
    for (const info of JOINT_MOTIONS) {
      const d = data.get(info.id)!;
      expect(!!d.lean, info.id).toBe(!!info.plant);
      if (!info.plant) expect(leanAt(d, 0.3)).toBe(0);
    }
    // しゃがむほど上体が前へ傾く
    const squat = data.get("squat")!;
    expect(leanAt(squat, (span("squat", "bottom").from + span("squat", "bottom").to) / 2)).toBeGreaterThan(leanAt(squat, 0.95) + 10);
  });
});

describe("教科書どおりの働き方", () => {
  it("肘を曲げる: 上腕筋・上腕二頭筋は持ち上げると縮み、下ろすと伸ばされながら働く。上腕三頭筋は休む", () => {
    for (const term of ["brachialis", "long-head-of-biceps-brachii"]) {
      expect(kindIn("elbow-flex", "lift", term)).toBe("concentric");
      expect(kindIn("elbow-flex", "hold", term)).toBe("isometric");
      expect(kindIn("elbow-flex", "lower", term)).toBe("eccentric");
    }
    expect(data.get("elbow-flex")!.muscles.some((m) => m.term.includes("triceps") && Math.max(...m.act) >= ACTIVE)).toBe(false);
  });

  it("あおむけで肘を伸ばす: 曲げて下ろすときも上腕三頭筋（遠心性）", () => {
    expect(kindIn("elbow-ext", "lift", "lateral-head-of-triceps-brachii")).toBe("concentric");
    expect(kindIn("elbow-ext", "lower", "lateral-head-of-triceps-brachii")).toBe("eccentric");
    expect(data.get("elbow-ext")!.muscles.some((m) => m.term === "brachialis")).toBe(false);
  });

  it("腕を横に上げる: 三角筋の肩峰部と前鋸筋が縮み、下ろすと伸ばされながら", () => {
    for (const term of ["acromial-part-of-deltoid", "serratus-anterior"]) {
      expect(kindIn("shoulder-abd", "raise", term)).toBe("concentric");
      expect(kindIn("shoulder-abd", "lower", term)).toBe("eccentric");
    }
  });

  it("肩をひねる: 外旋は棘下筋、内旋は肩甲下筋", () => {
    expect(kindIn("shoulder-rot", "er", "infraspinatus")).toBe("concentric");
    expect(actIn("shoulder-rot", "ir", "infraspinatus")).toBeLessThan(ACTIVE);
    expect(kindIn("shoulder-rot", "ir", "subscapularis")).toBe("concentric");
    expect(actIn("shoulder-rot", "ir", "subscapularis")).toBeGreaterThan(actIn("shoulder-rot", "er", "subscapularis"));
  });

  // 方形回内筋: 上肢の模型（Holzbaur 2005）では最大の力が 75 N と小さく、計算では円回内筋が回内を受け持つ（src/joint-motions.ts の説明にも書いた）
  it("前腕を回す: 回外は上腕二頭筋、回内は円回内筋。回外のとき回内筋は休む", () => {
    expect(kindIn("forearm-rot", "supinate", "long-head-of-biceps-brachii")).toBe("concentric");
    expect(kindIn("forearm-rot", "pronate", "pronator-teres")).toBe("concentric");
    expect(actIn("forearm-rot", "supinate", "pronator-teres")).toBeLessThan(ACTIVE);
    expect(actIn("forearm-rot", "supinate", "pronator-quadratus")).toBeLessThan(ACTIVE);
  });

  it("手首をそらす: 伸筋が持ち上げると縮み、下ろすと伸ばされながら。屈筋は働かない", () => {
    expect(kindIn("wrist-ext", "lift", "extensor-carpi-radialis-brevis")).toBe("concentric");
    expect(kindIn("wrist-ext", "lower", "extensor-carpi-radialis-brevis")).toBe("eccentric");
    expect(data.get("wrist-ext")!.muscles.some((m) => m.term.startsWith("flexor-carpi"))).toBe(false);
  });

  it("握る: 深指屈筋と同時に手根伸筋が働く（手首の固定）", () => {
    expect(kindIn("grip", "close", "flexor-digitorum-profundus")).toBe("concentric");
    expect(actIn("grip", "squeeze", "extensor-carpi-radialis-brevis")).toBeGreaterThan(0.1);
    expect(actIn("grip", "open", "flexor-digitorum-profundus")).toBeLessThan(ACTIVE);
  });

  it("腿を上げる・脚を横へ上げる: 大腰筋と中殿筋が縮みながら", () => {
    expect(kindIn("hip-flex", "raise", "psoas-major")).toBe("concentric");
    expect(kindIn("hip-flex", "lower", "psoas-major")).toBe("eccentric");
    expect(kindIn("hip-abd", "raise", "gluteus-medius")).toBe("concentric");
    expect(kindIn("hip-abd", "lower", "gluteus-medius")).toBe("eccentric");
  });

  it("しゃがむ: 広筋は伸ばされながら、立ち上がると縮みながら", () => {
    expect(kindIn("squat", "down", "vastus-lateralis")).toBe("eccentric");
    expect(kindIn("squat", "up", "vastus-lateralis")).toBe("concentric");
    expect(actIn("squat", "bottom", "gluteus-maximus")).toBeGreaterThan(ACTIVE);
  });

  it("膝を伸ばす・曲げる: 大腿四頭筋とハムストリング。拮抗筋は休む", () => {
    expect(kindIn("knee-ext", "lift", "vastus-lateralis")).toBe("concentric");
    expect(kindIn("knee-ext", "lower", "vastus-lateralis")).toBe("eccentric");
    expect(data.get("knee-ext")!.muscles.some((m) => ["semitendinosus", "semimembranosus", "long-head-of-biceps-femoris"].includes(m.term))).toBe(false);
    expect(kindIn("knee-flex", "lift", "semimembranosus")).toBe("concentric");
    expect(actIn("knee-flex", "hold", "semimembranosus")).toBeLessThan(ACTIVE);
  });

  it("つま先立ちと背屈: 下腿三頭筋と前脛骨筋", () => {
    expect(kindIn("heel-raise", "rise", "soleus")).toBe("concentric");
    expect(kindIn("heel-raise", "lower", "soleus")).toBe("eccentric");
    expect(data.get("heel-raise")!.muscles.some((m) => m.term === "tibialis-anterior")).toBe(false);
    expect(kindIn("ankle-df", "hold", "tibialis-anterior")).toBe("isometric");
    expect(data.get("ankle-df")!.muscles.some((m) => m.term === "soleus")).toBe(false);
  });
});

describe("足した動きも教科書どおり（2026-12-04）", () => {
  it("ベンチプレス: 三角筋の前部・上腕三頭筋は下ろすと伸ばされながら、押し上げると縮みながら。大胸筋も押し上げると縮む", () => {
    for (const term of ["clavicular-part-of-deltoid", "lateral-head-of-triceps-brachii"]) {
      expect(kindIn("bench-press", "press", term), term).toBe("concentric");
      expect(kindIn("bench-press", "lower", term), term).toBe("eccentric");
    }
    expect(kindIn("bench-press", "press", "sternocostal-part-of-pectoralis-major")).toBe("concentric");
    expect(actIn("bench-press", "bottom", "sternocostal-part-of-pectoralis-major")).toBeGreaterThan(0.15);
    expect(actIn("bench-press", "press", "latissimus-dorsi")).toBeLessThan(actIn("bench-press", "press", "sternocostal-part-of-pectoralis-major"));
  });

  it("ロウ: 引くと大円筋・上腕筋が働き、肘を伸ばす上腕三頭筋の外側頭は休む", () => {
    // 広背筋: 上肢の模型（Seth 2019）では腕を体の前で引くときのてこが小さく、計算では大円筋が受け持つ（src/joint-motions.ts の説明にも書いた）
    expect(actIn("row", "hold", "brachialis")).toBeGreaterThan(0.15);
    expect(actIn("row", "hold", "teres-major")).toBeGreaterThan(0.1);
    expect(kindIn("row", "pull", "brachialis")).toBe("concentric");
    expect(kindIn("row", "return", "brachialis")).toBe("eccentric");
    expect(data.get("row")!.muscles.some((m) => m.term === "lateral-head-of-triceps-brachii")).toBe(false);
  });

  it("手首を曲げる: 手根屈筋が縮み・伸ばされながら働き、手根伸筋は持ち上げる間ほとんど休む", () => {
    for (const term of ["flexor-carpi-radialis", "flexor-carpi-ulnaris"]) {
      expect(kindIn("wrist-flex", "lift", term), term).toBe("concentric");
      expect(kindIn("wrist-flex", "lower", term), term).toBe("eccentric");
    }
    expect(actIn("wrist-flex", "lift", "flexor-carpi-ulnaris")).toBeGreaterThan(actIn("wrist-flex", "lift", "extensor-carpi-radialis-longus") * 2);
  });

  it("橈屈は橈側の伸筋と屈筋、尺屈は尺側手根伸筋（反対の側は休む）", () => {
    for (const term of ["extensor-carpi-radialis-longus", "flexor-carpi-radialis"]) {
      expect(actIn("wrist-dev", "radial", term), term).toBeGreaterThan(0.1);
      expect(actIn("wrist-dev", "ulnar", term), term).toBeLessThan(ACTIVE);
    }
    expect(kindIn("wrist-dev", "radial", "extensor-carpi-radialis-longus")).toBe("concentric");
    expect(kindIn("wrist-dev", "ulnar", "extensor-carpi-ulnaris")).toBe("concentric");
    expect(actIn("wrist-dev", "radial", "extensor-carpi-ulnaris")).toBeLessThan(ACTIVE);
  });

  it("脚を内へ寄せる: 長内転筋・短内転筋が縮み、戻すと伸ばされながら。中殿筋は働かない", () => {
    for (const term of ["adductor-longus", "adductor-brevis"]) {
      expect(kindIn("hip-add", "pull", term), term).toBe("concentric");
      expect(kindIn("hip-add", "return", term), term).toBe("eccentric");
    }
    expect(data.get("hip-add")!.muscles.some((m) => m.term === "gluteus-medius" && Math.max(...m.act) >= ACTIVE)).toBe(false);
  });

  it("内がえしは後脛骨筋・前脛骨筋、外がえしは長・短腓骨筋（反対は休む）", () => {
    expect(kindIn("foot-inv", "invert", "tibialis-posterior")).toBe("concentric");
    expect(actIn("foot-inv", "invert", "tibialis-anterior")).toBeGreaterThan(ACTIVE);
    expect(actIn("foot-inv", "invert", "fibularis-longus")).toBeLessThan(ACTIVE);
    expect(kindIn("foot-inv", "evert", "fibularis-longus")).toBe("concentric");
    expect(actIn("foot-inv", "evert", "fibularis-brevis")).toBeGreaterThan(ACTIVE);
    expect(actIn("foot-inv", "evert", "tibialis-posterior")).toBeLessThan(ACTIVE);
  });

  it("片脚で立つ: 体重が右脚に移るほど中殿筋が働き、片脚の間はいちばん強く働く筋", () => {
    const d = data.get("single-leg")!;
    expect(d.share![0]).toBeCloseTo(0.5, 2);
    expect(Math.max(...d.share!)).toBeCloseTo(1, 2);
    expect(actIn("single-leg", "hold", "gluteus-medius")).toBeGreaterThan(actIn("single-leg", "shift", "gluteus-medius") * 1.5);
    const mid = (span("single-leg", "hold").from + span("single-leg", "hold").to) / 2;
    expect([...musclesAt(d, mid)].sort((a, b) => b.act - a.act)[0].term).toBe("gluteus-medius");
    // 左脚を上げる・骨盤は水平のまま体全体が右へ寄る（右の股関節がわずかに内転＝アプリの外転が負）
    expect(Math.max(...d.pose["hip-flex-l"])).toBeGreaterThan(40);
    expect(Math.min(...d.pose["hip-abd"])).toBeLessThan(-1);
  });

  it("歩行: 立脚期は約 6 割。時期ごとに教科書の筋が働く", () => {
    const d = data.get("gait")!;
    expect(d.toeOff!).toBeGreaterThan(0.58);
    expect(d.toeOff!).toBeLessThan(0.66);
    // 踵が着く: 前脛骨筋が伸ばされながら（足の裏をゆっくり下ろす）
    expect(kindIn("gait", "loading", "tibialis-anterior")).toBe("eccentric");
    // 立脚中期: 中殿筋（骨盤を水平に）
    expect(actIn("gait", "midstance", "gluteus-medius")).toBeGreaterThan(0.15);
    expect(actIn("gait", "midstance", "gluteus-medius")).toBeGreaterThan(actIn("gait", "midswing", "gluteus-medius") * 5);
    // 立脚終期は下腿三頭筋が伸ばされながら、前遊脚期（蹴り出し）は縮みながら
    expect(kindIn("gait", "terminal-stance", "medial-head-of-gastrocnemius")).toBe("eccentric");
    expect(kindIn("gait", "preswing", "soleus")).toBe("concentric");
    // 振り出し: 腸骨筋が縮みながら。遊脚期は下腿三頭筋が休む
    expect(kindIn("gait", "initial-swing", "iliacus")).toBe("concentric");
    expect(actIn("gait", "midswing", "soleus")).toBeLessThan(ACTIVE);
    // 左脚は半周期ずれた同じ動き
    const k = 10;
    expect(d.pose["knee-l"][(k + d.frames / 2) % d.frames]).toBeCloseTo(d.pose.knee[k], 0);
    expect(d.body!.roll).toHaveLength(d.frames);
  });
});

describe("肩甲骨の動きも教科書どおり（2026-12-19。上肢の模型〈Seth 2019〉の肩甲骨の筋）", () => {
  it("肩をすくめる: 肩甲挙筋・僧帽筋の下行部が縮み、下ろすと伸ばされながら。下げる筋は休む", () => {
    for (const term of ["levator-scapulae", "descending-part-of-trapezius"]) {
      expect(kindIn("shrug", "lift", term), term).toBe("concentric");
      expect(kindIn("shrug", "lower", term), term).toBe("eccentric");
    }
    for (const term of ["pectoralis-minor", "ascending-part-of-trapezius"]) expect(actIn("shrug", "hold", term), term).toBeLessThan(ACTIVE);
  });

  it("体を持ち上げる: 小胸筋・広背筋・僧帽筋の上行部が縮み、すくめる筋は休む", () => {
    for (const term of ["pectoralis-minor", "latissimus-dorsi", "ascending-part-of-trapezius"]) {
      expect(kindIn("depress", "push", term), term).toBe("concentric");
      expect(kindIn("depress", "lower", term), term).toBe("eccentric");
    }
    expect(actIn("depress", "hold", "descending-part-of-trapezius")).toBeLessThan(ACTIVE);
  });

  it("前へ突き出すは前鋸筋、寄せるは僧帽筋の横部。互いに反対の筋は休む", () => {
    expect(kindIn("protract", "punch", "serratus-anterior")).toBe("concentric");
    expect(kindIn("protract", "return", "serratus-anterior")).toBe("eccentric");
    for (const term of ["rhomboid-major", "transverse-part-of-trapezius"]) expect(actIn("protract", "hold", term), term).toBeLessThan(ACTIVE);
    expect(kindIn("retract", "squeeze", "transverse-part-of-trapezius")).toBe("concentric");
    expect(kindIn("retract", "return", "transverse-part-of-trapezius")).toBe("eccentric");
    expect(actIn("retract", "hold", "pectoralis-minor")).toBeLessThan(ACTIVE);
  });
});

describe("体幹・首・股関節・肩の足した動きも教科書どおり（2026-12-24）", () => {
  const cases: [string, string, string, string[]][] = [
    ["overhead-press", "press", "lower", ["clavicular-part-of-deltoid", "lateral-head-of-triceps-brachii", "serratus-anterior"]],
    ["pulldown", "pull", "return", ["latissimus-dorsi", "teres-major", "rhomboid-major"]],
    ["hip-rot", "er", "er-back", ["quadratus-femoris", "piriformis"]],
    ["bridge", "lift", "lower", ["gluteus-maximus", "semimembranosus", "long-head-of-biceps-femoris"]],
    ["trunk-curl", "curl", "lower", ["rectus-abdominis", "external-oblique"]],
    ["trunk-ext", "lift", "lower", ["iliocostalis-lumborum", "longissimus-thoracis", "multifidus"]],
    ["neck-flex", "lift", "lower", ["sternocleidomastoid"]],
    ["neck-ext", "lift", "lower", ["splenius-capitis", "semispinalis-capitis"]],
    ["neck-side", "lift", "lower", ["anterior-scalene", "sternocleidomastoid"]],
    ["neck-rot", "turn", "return", ["obliquus-capitis-inferior@l", "descending-part-of-trapezius"]],
  ];
  it.each(cases)("%s: 主な筋は縮みながら働き、戻すと伸ばされながら", (id, up, down, terms) => {
    for (const term of terms) {
      expect(kindIn(id, up, term), term).toBe("concentric");
      expect(kindIn(id, down, term), term).toBe("eccentric");
    }
  });

  it("体を起こすと背中の筋は休み、反らすとお腹の筋は休む", () => {
    expect(actIn("trunk-curl", "hold", "longissimus-thoracis")).toBeLessThan(ACTIVE);
    expect(actIn("trunk-ext", "hold", "rectus-abdominis")).toBeLessThan(ACTIVE);
    // 奥の頭長筋は長さをほとんど変えずに、あごを引いたまま支える
    expect(actIn("neck-flex", "lift", "longus-capitis")).toBeGreaterThan(0.2);
    expect(actIn("neck-flex", "hold", "splenius-capitis")).toBeLessThan(ACTIVE);
    expect(actIn("bridge", "hold", "iliacus")).toBeLessThan(ACTIVE);
  });

  it("右手におもりを持って右へ倒すと、左の筋が伸ばされながら働き、起こすと縮む", () => {
    for (const term of ["iliocostalis-lumborum@l", "external-oblique@l"]) {
      expect(kindIn("trunk-side", "bend", term), term).toBe("eccentric");
      expect(kindIn("trunk-side", "raise", term), term).toBe("concentric");
      expect(actIn("trunk-side", "hold", term), term).toBeGreaterThan(actIn("trunk-side", "hold", baseTerm(term)) * 3);
    }
  });

  it("左へひねるのは、左の内腹斜筋と右の外腹斜筋（反対の組は休む）", () => {
    expect(kindIn("trunk-rot", "turn", "internal-oblique@l")).toBe("concentric");
    expect(kindIn("trunk-rot", "return", "internal-oblique@l")).toBe("eccentric");
    expect(actIn("trunk-rot", "hold", "external-oblique")).toBeGreaterThan(0.1);
    for (const term of ["internal-oblique", "external-oblique@l"]) expect(actIn("trunk-rot", "hold", term), term).toBeLessThan(ACTIVE);
  });

  it("腿の外旋と内旋では、働く筋が入れかわる", () => {
    expect(actIn("hip-rot", "ir", "quadratus-femoris")).toBeLessThan(ACTIVE);
    expect(actIn("hip-rot", "ir", "gluteus-medius")).toBeGreaterThan(actIn("hip-rot", "er", "gluteus-medius"));
  });
});

describe("動きの種類を広げた12も教科書どおり（2026-12-25。scripts/joint-motions/whole.py・head.mjs）", () => {
  const cases: [string, string, string, string[]][] = [
    ["sit-stand", "rise", "sit", ["gluteus-maximus", "vastus-lateralis"]],
    ["step-up", "up", "down", ["gluteus-maximus", "vastus-lateralis"]],
    ["lift", "lift", "lower", ["gluteus-maximus", "semimembranosus", "vastus-lateralis"]],
    ["seated-calf", "rise", "lower", ["soleus"]],
    ["leg-raise", "raise", "lower", ["psoas-major", "rectus-femoris"]],
    ["toes", "curl", "curl-back", ["flexor-hallucis-longus", "flexor-digitorum-longus"]],
    ["toes", "extend", "extend-back", ["extensor-digitorum-longus", "extensor-hallucis-longus"]],
    ["finger-ext", "open", "back", ["extensor-digitorum", "extensor-indicis"]],
    ["finger-spread", "spread", "spread-back", ["abductor-digiti-minimi-of-hand"]],
    ["jaw-side", "left", "left-back", ["lateral-pterygoid"]],
    ["jaw-side", "right", "right-back", ["lateral-pterygoid@l"]],
  ];
  it.each(cases)("%s: %s で縮みながら、%s で伸ばされながら", (id, up, down, terms) => {
    for (const term of terms) {
      expect(kindIn(id, up, term), term).toBe("concentric");
      expect(kindIn(id, down, term), term).toBe("eccentric");
    }
  });

  it("物を持ち上げる: 背中の筋は、倒す間も起こす間も長さを変えずに働き、立つと休む", () => {
    for (const term of ["iliocostalis-lumborum", "longissimus-thoracis", "multifidus"]) {
      for (const key of ["lower", "bottom", "lift"]) expect(kindIn("lift", key, term), `${term} ${key}`).toBe("isometric");
      expect(actIn("lift", "stand", term), term).toBeLessThan(actIn("lift", "bottom", term) / 4);
    }
  });

  it("段の上で片脚で立つ間は中殿筋がいちばん働く", () => {
    const top = data.get("step-up")!.muscles.map((m) => [m.term, actIn("step-up", "top", m.term)] as const).sort((a, b) => b[1] - a[1])[0];
    expect(top[0]).toBe("gluteus-medius");
  });

  it("膝を曲げて踵を上げると、ヒラメ筋が主で腓腹筋は小さい（立ってのつま先立ちより差が開く）", () => {
    const ratio = (id: string) => actIn(id, "hold", "medial-head-of-gastrocnemius") / actIn(id, "hold", "soleus");
    expect(ratio("seated-calf")).toBeLessThan(0.5);
    expect(ratio("seated-calf")).toBeLessThan(ratio("heel-raise"));
  });

  it("足の指を曲げる筋と反らす筋は、互いに反対の間は休む", () => {
    expect(actIn("toes", "extend", "flexor-hallucis-longus")).toBeLessThan(ACTIVE);
    expect(actIn("toes", "curl", "extensor-digitorum-longus")).toBeLessThan(ACTIVE);
  });

  it("指を伸ばす間、手根屈筋が手首を止める。指を開くのは背側・閉じるのは掌側の骨間筋", () => {
    expect(kindIn("finger-ext", "hold", "flexor-carpi-radialis")).toBe("isometric");
    expect(actIn("finger-spread", "spread-hold", "dorsal-interossei-of-hand")).toBeGreaterThan(ACTIVE);
    expect(actIn("finger-spread", "close-hold", "dorsal-interossei-of-hand")).toBeLessThan(ACTIVE);
    expect(actIn("finger-spread", "close-hold", "palmar-interossei")).toBeGreaterThan(0.2);
    expect(actIn("finger-spread", "spread-hold", "palmar-interossei")).toBeLessThan(ACTIVE);
  });

  it("口を開けるのは外側翼突筋と舌骨の上の筋、閉じるのは咬筋・側頭筋・内側翼突筋", () => {
    const closers = ["masseter", "temporalis", "medial-pterygoid"];
    for (const term of ["lateral-pterygoid", "geniohyoid"]) {
      expect(kindIn("jaw-open", "open", term), term).toBe("concentric");
      expect(actIn("jaw-open", "clench", term), term).toBeLessThan(ACTIVE);
    }
    for (const term of closers) {
      expect(actIn("jaw-open", "open", term), term).toBeLessThan(ACTIVE);
      expect(kindIn("jaw-open", "close", term), term).toBe("concentric");
      expect(kindIn("jaw-open", "clench", term), term).toBe("isometric");
    }
    // あごを左へ動かすのは右（反対側）の外側翼突筋
    expect(actIn("jaw-side", "left", "lateral-pterygoid@l")).toBeLessThan(ACTIVE);
  });

  it("眼: 右を見るのは右の外側直筋と左の内側直筋の組。上は上直筋と下斜筋、下は下直筋と上斜筋", () => {
    for (const term of ["lateral-rectus", "medial-rectus@l"]) {
      expect(kindIn("gaze-side", "right", term), term).toBe("concentric");
      expect(actIn("gaze-side", "left-hold", term), term).toBeLessThan(ACTIVE);
    }
    for (const term of ["superior-rectus", "inferior-oblique"]) {
      expect(actIn("gaze-updown", "up-hold", term), term).toBeGreaterThan(0.15);
      expect(actIn("gaze-updown", "down-hold", term), term).toBeLessThan(ACTIVE);
    }
    for (const term of ["inferior-rectus", "superior-oblique"]) {
      expect(actIn("gaze-updown", "down-hold", term), term).toBeGreaterThan(0.15);
      expect(actIn("gaze-updown", "up-hold", term), term).toBeLessThan(ACTIVE);
    }
  });
});

describe("3Dの場面（器具・姿勢・左右の筋。src/joint-scenes.ts）", () => {
  it("場面は実在する動き・関節・区分・筋だけを使う", () => {
    for (const [id, scene] of Object.entries(JOINT_SCENES)) {
      const info = JOINT_MOTIONS.find((m) => m.id === id)!;
      expect(info, id).toBeTruthy();
      for (const joint of [...Object.keys(scene.hold ?? {}), ...Object.keys(scene.follow ?? {}), ...Object.values(scene.follow ?? {}).map(([from]) => from), ...(scene.bright ?? [])]) expect(joints[joint], `${id} ${joint}`).toBeTruthy();
      for (const term of [...(scene.extra ?? []), ...(scene.hide ?? []), ...(scene.veil ?? [])]) expect(termById.has(term), `${id} ${term}`).toBe(true);
      if (scene.plant) expect(joints[scene.plant], id).toBeTruthy();
      for (const prop of scene.props ?? []) for (const key of prop.during ?? []) expect(info.spans[key], `${id} ${key}`).toBeTruthy();
      for (const term of scene.omit ?? []) {
        expect(termById.has(baseTerm(term)), `${id} ${term}`).toBe(true);
        expect(info.main, `${id} ${term}`).not.toContain(term);
      }
    }
  });

  it("手足の関節はどれも、左の相手がある（両手・両足の動きが左右対称になる）", () => {
    for (const info of JOINT_MOTIONS.filter((m) => sceneOf(m.id).both)) {
      const pose = scenePose(data.get(info.id)!, sceneOf(info.id), 0.3);
      for (const [joint, value] of Object.entries(pose)) {
        if (/^(trunk|neck|jaw)|-l$/.test(joint)) continue;
        expect(joints[`${joint}-l`], `${info.id} ${joint}`).toBeTruthy();
        expect(pose[`${joint}-l`], `${info.id} ${joint}`).toBeCloseTo(value, 6);
      }
    }
  });

  it("両側で働く動きは左の筋も出し、片手・片足の動きは右だけ。はがす筋は出さない", () => {
    const of = (id: string) => sceneMuscles(data.get(id)!, JOINT_MOTIONS.find((m) => m.id === id)!);
    expect(of("squat")).toContain(`vastus-lateralis${LEFT}`);
    expect(of("elbow-flex").some((term) => term.endsWith(LEFT))).toBe(false);
    expect(of("trunk-rot")).toContain(`internal-oblique${LEFT}`);
    expect(of("trunk-rot")).not.toContain(`external-oblique${LEFT}`);
    for (const info of JOINT_MOTIONS) for (const term of info.main) expect(of(info.id), `${info.id} ${term}`).toContain(term);
  });
});

describe("2026-12-31 に足した動きも教科書どおり", () => {
  const cases: [string, string, string, string[]][] = [
    // 動き・縮みながら働く区分・伸ばされながら働く区分・筋
    ["shoulder-add", "pull", "return", ["teres-major", "sternocostal-part-of-pectoralis-major", "latissimus-dorsi"]],
    ["reach-out", "out", "back", ["clavicular-part-of-deltoid", "serratus-anterior"]],
    ["reach-out", "back", "out", ["brachialis", "short-head-of-biceps-brachii"]],
    ["finger-tip", "tip", "tip-back", ["flexor-digitorum-profundus"]],
    ["finger-tip", "middle", "middle-back", ["flexor-digitorum-superficialis"]],
    ["thumb-up", "up", "back", ["extensor-pollicis-longus", "extensor-pollicis-brevis", "abductor-pollicis-longus"]],
    ["thumb-up", "bend", "bend-back", ["flexor-pollicis-longus"]],
    ["cross-leg", "lift", "lower", ["sartorius", "psoas-major"]],
    ["hip-hike", "hike", "drop", ["gluteus-medius", "gluteus-minimus"]],
    ["bow", "up", "bow", ["iliocostalis-lumborum", "longissimus-thoracis", "multifidus"]],
    ["bow", "arch-back", "arch", ["rectus-abdominis"]],
    ["plank", "lift", "sag", ["rectus-abdominis", "external-oblique"]],
    ["side-plank", "lift", "sag", ["external-oblique", "iliocostalis-lumborum"]],
    ["jaw-forward", "forward", "back", ["lateral-pterygoid"]],
    ["gaze-near", "in", "out", ["medial-rectus"]],
  ];
  it.each(cases)("%s: %s で縮みながら、%s で伸ばされながら", (id, up, down, terms) => {
    for (const term of terms) {
      expect(kindIn(id, up, term), term).toBe("concentric");
      expect(kindIn(id, down, term), term).toBe("eccentric");
    }
  });

  it("腕を横から引き下ろす: 外転の筋（三角筋の肩峰部・棘上筋）は休む", () => {
    for (const term of ["acromial-part-of-deltoid", "supraspinatus"]) expect(actIn("shoulder-add", "pull", term), term).toBeLessThan(ACTIVE);
  });

  it("物を遠くへ差し出すと、同じ重さでも上腕筋の働きが 3 倍より大きくなる", () => {
    expect(actIn("reach-out", "far", "brachialis")).toBeGreaterThan(actIn("reach-out", "near", "brachialis") * 3);
  });

  it("手首の分回し: 屈筋 → 橈側 → 伸筋 → 尺側 の順に受け持つ", () => {
    const act = (key: string, term: string) => actIn("wrist-circle", key, term);
    expect(act("flex", "flexor-carpi-radialis")).toBeGreaterThan(0.3);
    expect(act("extend", "flexor-carpi-radialis")).toBeLessThan(ACTIVE);
    expect(act("radial", "extensor-carpi-radialis-longus")).toBeGreaterThan(act("ulnar", "extensor-carpi-radialis-longus"));
    expect(act("radial", "flexor-carpi-radialis")).toBeGreaterThan(act("ulnar", "flexor-carpi-radialis"));
    expect(act("extend", "extensor-carpi-radialis-brevis")).toBeGreaterThan(act("flex", "extensor-carpi-radialis-brevis"));
    expect(act("ulnar", "extensor-carpi-ulnaris")).toBeGreaterThan(act("radial", "extensor-carpi-ulnaris") + 0.1);
    expect(act("ulnar", "flexor-carpi-ulnaris")).toBeGreaterThan(ACTIVE);
  });

  it("指先は深指屈筋、指の中ほどは浅指屈筋だけで曲げる", () => {
    expect(actIn("finger-tip", "tip-hold", "flexor-digitorum-superficialis")).toBeLessThan(ACTIVE);
    expect(actIn("finger-tip", "middle-hold", "flexor-digitorum-profundus")).toBeLessThan(ACTIVE);
  });

  it("あぐらの形: 縫工筋がいちばん強く働く", () => {
    expect(data.get("cross-leg")!.muscles[0].term).toBe("sartorius");
  });

  it("前へ傾くとヒラメ筋、後ろへ傾くと前脛骨筋。まっすぐ立つ間は前脛骨筋が休む", () => {
    expect(actIn("sway", "forward-hold", "soleus")).toBeGreaterThan(actIn("sway", "middle", "soleus") * 2);
    expect(actIn("sway", "forward-hold", "tibialis-anterior")).toBeLessThan(ACTIVE);
    expect(actIn("sway", "backward-hold", "tibialis-anterior")).toBeGreaterThan(0.1);
    expect(actIn("sway", "backward-hold", "soleus")).toBeLessThan(ACTIVE);
    expect(actIn("sway", "middle", "tibialis-anterior")).toBeLessThan(ACTIVE);
    // 前では体が前（正）、後ろでは後ろ（負）へ傾く
    const lean = (key: string) => leanAt(data.get("sway")!, (span("sway", key).from + span("sway", key).to) / 2);
    expect(lean("forward-hold")).toBeGreaterThan(2);
    expect(lean("backward-hold")).toBeLessThan(-2);
  });

  it("骨盤の上げ下げ: 左が下がると右の股関節は内転し、胸郭は腰椎で立て直す", () => {
    const d = data.get("hip-hike")!;
    const k = Math.round(((span("hip-hike", "drop-hold").from + span("hip-hike", "drop-hold").to) / 2) * d.frames);
    expect(d.body!.roll[k]).toBeCloseTo(-12, 0);
    expect(d.pose["trunk-side"][k]).toBeCloseTo(12, 0);
    expect(d.pose["hip-abd"][k]).toBeLessThan(-10);
    expect(d.muscles[0].term).toBe("gluteus-medius");
  });

  it("立って前へ曲げるときお腹は休み、反るとき背中は休む（あおむけの上体起こしと反対）", () => {
    expect(actIn("bow", "bow", "rectus-abdominis")).toBeLessThan(ACTIVE);
    expect(actIn("bow", "arch-hold", "iliocostalis-lumborum")).toBeLessThan(ACTIVE);
    // 外腹斜筋は反りが深くなってから加わる
    expect(actIn("bow", "arch-hold", "external-oblique")).toBeGreaterThan(0.1);
    expect(actIn("trunk-curl", "curl", "rectus-abdominis")).toBeGreaterThan(ACTIVE);
  });

  it("プランク: まっすぐ保つ間は長さを変えずに。背中の筋・上の側の筋は休む", () => {
    expect(kindIn("plank", "hold", "rectus-abdominis")).toBe("isometric");
    expect(actIn("plank", "hold", "longissimus-thoracis")).toBeLessThan(ACTIVE);
    expect(kindIn("side-plank", "hold", "external-oblique")).toBe("isometric");
    expect(actIn("side-plank", "hold", "external-oblique@l")).toBeLessThan(ACTIVE);
  });

  it("寄り目: 両眼が内へ寄り、内側直筋が増えて外側直筋が減る", () => {
    expect(Math.min(...data.get("gaze-near")!.pose["eye-yaw"])).toBeCloseTo(-14, 0);
    expect(actIn("gaze-near", "near", "medial-rectus")).toBeGreaterThan(actIn("gaze-near", "far", "medial-rectus") * 1.5);
    expect(actIn("gaze-near", "near", "lateral-rectus")).toBeLessThan(actIn("gaze-near", "far", "lateral-rectus") / 2);
  });
});

describe("計算の道具", () => {
  it("使い方ガイドに書いた動きの数が合う", () => {
    expect(fs.readFileSync("src/ui/guide.ts", "utf8")).toContain(`など ${JOINT_MOTIONS.length}）`);
  });

  it("働き方の分け方", () => {
    expect(contractionOf(0.01, -0.05)).toBe("rest");
    expect(contractionOf(0.2, -0.05)).toBe("concentric");
    expect(contractionOf(0.2, 0.05)).toBe("eccentric");
    expect(contractionOf(0.2, 0)).toBe("isometric");
    expect(Object.keys(CONTRACTION)).toHaveLength(4);
  });

  it("1周の初めと終わりはつながる（くり返しても飛ばない）", () => {
    for (const d of data.values()) {
      const a = poseAt(d, 0.0001);
      const b = poseAt(d, 0.9999);
      for (const joint of Object.keys(a)) expect(Math.abs(a[joint] - b[joint]), `${d.id} ${joint}`).toBeLessThan(2);
    }
  });

  it("確かめるの問題は、止めた時点の答えと合う", () => {
    let seed = 7;
    const rng = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
    // 画面と同じく、左右で働く筋が違う動きでは（左）（右）を付ける
    const name = (term: string) => `${termById.get(baseTerm(term))?.ja ?? term}${term.endsWith(LEFT) ? "（左）" : ""}`;
    for (const info of JOINT_MOTIONS) {
      const d = data.get(info.id)!;
      for (let i = 0; i < 30; i++) {
        const q = jointQuestion(rng, info, d, name);
        expect(q.choices.length, `${info.id} ${q.prompt}`).toBeGreaterThanOrEqual(4);
        expect(new Set(q.choices).size).toBe(q.choices.length);
        const now = musclesAt(d, q.u!);
        if (q.prompt.includes("いちばん強く")) {
          const top = [...now].sort((a, b) => b.act - a.act)[0];
          expect(q.choices[q.answer]).toBe(name(top.term));
        } else {
          const term = info.main.find((t) => q.prompt.includes(`、${name(t)}は`))!;
          expect(q.choices[q.answer]).toBe(CONTRACTION[now.find((m) => m.term === term)!.kind].ja);
        }
      }
    }
  });
});
