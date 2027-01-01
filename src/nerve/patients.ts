import { NERVE_CUTS, type CutRegion, type CutSite, type NerveCut } from "../nerve-cut";
import { FACE_EXAMS, FACE_FINDINGS, isFaceNerve, type FaceExamId } from "./face-exam";
import { examResult, gaitFor, limbExam, limbOf, patientExams, siteOf } from "./exams";

/**
 * 患者を診る（#/cut/patient）の患者: 訴えだけを聞き、検査（動かす・皮膚に触れる・歩く・顔を診る）を選んで、傷ついた神経と場所を当てる。
 * 訴えは切る所ごとの原因と困りごと。どの患者も、選べる検査だけで答えが決まることを tests/nerve-exam.test.ts で確かめる
 */
export const PATIENTS: Record<string, string> = {
  "axillary-nerve/neck": "肩を脱臼して、はめてもらったあとから、右腕が上がりにくいです。",
  "musculocutaneous-nerve/arm": "買い物袋を持つとき、右の肘に力が入りません。",
  "radial-nerve/groove": "ゆうべ腕を下にしたまま眠ってしまい、朝から右手がだらんとしています。",
  "radial-nerve/forearm": "右手の指が伸びなくなりました。手はしびれていません。",
  "median-nerve/elbow": "肘の前を深く切ってから、右手の親指と人さし指に力が入りません。",
  "median-nerve/forearm": "右手で小さい物をつまみにくくなりました。",
  "median-nerve/wrist": "夜中に右手がしびれて目が覚めます。ボタンもかけにくいです。",
  "ulnar-nerve/elbow": "机に肘をつく癖があります。右の小指がしびれて、細かい作業がしにくいです。",
  "ulnar-nerve/wrist": "自転車で長い旅をしてから、右の小指がしびれ、箸が使いにくいです。",
  "long-thoracic-nerve/chest": "重いリュックで山を歩いてから、右腕で物を前へ押しにくいです。",
  "suprascapular-nerve/notch": "バレーボールを続けています。右肩の奥が痛くて、力が入りません。",
  "superior-trunk-of-brachial-plexus/neck": "バイクで転んで、右肩から落ちました。それから右腕がほとんど動きません。",
  "inferior-trunk-of-brachial-plexus/neck": "木から落ちるとき、右手で枝につかまりました。それから右手が使えません。",
  "femoral-nerve/groin": "右の膝がかくんと折れるので、階段が怖いです。",
  "obturator-nerve/canal": "お産のあとから、右脚が外へ振れて歩きにくいです。",
  "superior-gluteal-nerve/notch": "お尻に注射をしてから、歩くと体が揺れると言われます。",
  "inferior-gluteal-nerve/notch": "股関節の手術のあと、いすから立つのと階段がつらいです。",
  "sciatic-nerve/buttock": "お尻に深いけがをしてから、右の膝から下がほとんど動きません。",
  "common-fibular-nerve/neck": "足を組む癖があります。最近、右足がよくつまずきます。",
  "common-fibular-nerve/deep": "右のすねを強く打ってから、つま先が引っかかります。",
  "common-fibular-nerve/superficial": "右の足首を何度も捻挫します。足の甲もしびれます。",
  "tibial-nerve/knee": "右の膝の裏をけがしてから、つま先立ちができません。",
  "tibial-nerve/ankle": "右の足の裏がしびれて、夜になると痛みます。",
  "facial-nerve/foramen": "朝起きたら、顔の右側が動きませんでした。水を飲むと右の口の端からこぼれます。",
  "mandibular-nerve/foramen": "右の奥歯でかむ力が弱くなりました。下唇もしびれています。",
  "oculomotor-nerve/skull": "急に右のまぶたが下がってきて、開きません。",
  "abducens-nerve/skull": "右の方を見ると、物が二つに見えます。",
  "trochlear-nerve/skull": "階段を下りるとき、段が二重に見えて怖いです。",
  "hypoglossal-nerve/neck": "舌がもつれて、話しにくくなりました。",
  "accessory-nerve/neck": "首のしこりを取る手術のあと、右肩が重くて、腕が上がりにくいです。",
};

/** 場所まで聞くと、選べる検査では決められない神経（神経だけを答える） */
export const NERVE_ONLY = new Set(["femoral-nerve"]);

export interface Patient {
  key: string;
  cut: NerveCut;
  site: CutSite;
  says: string;
}
export const patientOf = (key: string): Patient | null => {
  const found = siteOf(key);
  return found && PATIENTS[key] ? { key, ...found, says: PATIENTS[key] } : null;
};
const shuffled = <T>(list: T[], rng: () => number): T[] => {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
};
/** count 人（同じ神経は続けて出さない） */
export function choosePatients(count: number, rng: () => number, region?: CutRegion): string[] {
  const keys = shuffled(Object.keys(PATIENTS).filter((key) => !region || siteOf(key)?.cut.region === region), rng);
  const seen = new Set<string>();
  const first = keys.filter((key) => {
    const nerve = key.split("/")[0];
    if (seen.has(nerve)) return false;
    seen.add(nerve);
    return true;
  });
  return [...first, ...keys.filter((key) => !first.includes(key))].slice(0, count);
}
/** 神経の選択肢（正解＋同じ体の部分から3つ） */
export function nerveChoices(patient: Patient, rng: () => number): NerveCut[] {
  const pool = NERVE_CUTS.filter((cut) => cut !== patient.cut && cut.region === patient.cut.region && Object.keys(PATIENTS).some((key) => key.startsWith(`${cut.id}/`)));
  return shuffled([patient.cut, ...shuffled(pool, rng).slice(0, 3)], rng);
}
/** 場所の選択肢（患者のいる切り方だけ。1つなら聞かない） */
export const siteChoices = (cut: NerveCut): CutSite[] => (NERVE_ONLY.has(cut.id) ? [] : cut.sites.filter((site) => PATIENTS[`${cut.id}/${site.id}`]));

export type TestId = `limb:${string}` | `face:${FaceExamId}` | "skin" | "gait";
export interface Test {
  id: TestId;
  ja: string;
}
/** 体の部分ごとに選べる検査 */
export function testsFor(region: CutRegion): Test[] {
  if (region === "head") return [...FACE_EXAMS.map((exam): Test => ({ id: `face:${exam.id}`, ja: exam.ja })), { id: "limb:shrug", ja: "肩をすくめる" }];
  return [...patientExams(region).map((exam): Test => ({ id: `limb:${exam.id}`, ja: exam.ja })), { id: "skin", ja: "皮膚に触れる" }, ...(region === "lower" ? [{ id: "gait", ja: "歩く" } as Test] : [])];
}
/** 検査の結果の一言（カルテ）。違いが無ければ「左右とも同じ」 */
export function findingOf(patient: Patient, test: TestId): { text: string; differs: boolean } {
  const { cut, site } = patient;
  const same = { text: "左右とも同じ", differs: false };
  if (test === "skin") return site.skin?.length ? { text: "鈍い所がある", differs: true } : { text: "どこも左右とも同じに感じる", differs: false };
  if (test === "gait") {
    const gait = gaitFor(cut, site);
    return gait ? { text: { drop: "右のつま先が垂れ、膝を高く上げて歩く", medius: "右脚で立つたびに左の骨盤が下がり、体が右へ倒れる", maximus: "右の踵が着くたびに体を後ろへ反らす" }[gait.id], differs: true } : { text: "ふつうに歩ける", differs: false };
  }
  const [kind, id] = test.split(":");
  if (kind === "face") {
    const text = isFaceNerve(cut.id) ? FACE_FINDINGS[cut.id][id as FaceExamId] : undefined;
    // 筋や神経の名前は答えになるので、かっこの中と、名前の出てくる文は出さない（見えたことだけを書く）
    if (!text) return same;
    const seen = text.replace(/（[^）]*）/g, "").split(/(?<=。)/).filter((sentence) => !/神経|筋/.test(sentence)).join("");
    return { text: seen || "左右で違う", differs: true };
  }
  const exam = limbExam(id);
  if (!exam || limbOf(cut) !== exam.limb) return same;
  const result = examResult(exam, cut, site);
  if (!result.differs) return same;
  if (!result.angle) return { text: SHAPES[id] ?? "右は形が違う", differs: true };
  const part = Math.abs(result.angle.cut - result.angle.start) / Math.abs(result.angle.normal - result.angle.start);
  return { text: part < 0.06 ? "右は動かない" : `右は左の${Math.round(part * 10) || 1}割ほどしか動かない`, differs: true };
}
const SHAPES: Record<string, string> = {
  "wrist-ext": "右の手首か指が垂れる", fist: "右の指が曲がりきらない", spread: "右の指がほとんど広がらない", "straight-fingers": "右の指の関節が曲がったまま残る", ok: "右の丸がつぶれる",
  oppose: "右の母指が小指へ届かない", pinch: "右の母指の先が曲がる", wall: "右の肩甲骨が浮き上がる", hang: "右腕が内へひねられ、手のひらが後ろを向く", shrug: "右の肩が上がらない",
};
