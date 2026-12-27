import clinicalJson from "../content/clinical.json";
import nearJson from "../content/clinical-near.json";
import kindsJson from "../content/clinical-kinds.json";
import { systems, termById, terms, unitById, type Term } from "./content";
import { foldKeep } from "./search";

/**
 * 語の「臨床項目」（content/clinical.json。語ID → なぜ大事かの1文）。
 * 説明（note）とは別の欄で、語のカードでは折りたたんで出す。はじめての解剖（初心者コース）では出さない。
 * 説明に同じ話がすでにある語には書かず、書くときは説明の一歩先（症状・検査・処置）を書く
 */
const clinical = new Map(Object.entries(clinicalJson as Record<string, string>));

/** その語の臨床項目（無ければ undefined） */
export function clinicalOf(termId: string): string | undefined {
  return clinical.get(termId);
}

/**
 * 関係する語の臨床項目（content/clinical-near.json。椎間円板 ← 髄核 など）。1文は1つの語にだけ書いてあるので、
 * 調べる人が先に開きそうな語（まとまりの語・相手の語）のカードにも、どの語の項目かを添えて出す
 */
const near = new Map(Object.entries(nearJson as Record<string, string[]>));
export function clinicalNear(termId: string): { term: Term; text: string }[] {
  return (near.get(termId) ?? []).flatMap((id) => {
    const term = termById.get(id);
    const text = clinical.get(id);
    return term && text ? [{ term, text }] : [];
  });
}

/** 臨床項目のある語の数（使い方ガイドなどで使う） */
export const clinicalCount = clinical.size;

/**
 * 臨床項目の種類（病気・場面の分け方。content/clinical-kinds.json で項目ごとに1つ）。
 * 調べるの「臨床知識」で、体の系統とは別の切り口として使う。並びは画面に出す順
 */
export interface ClinicalKind {
  id: string;
  ja: string;
  /** 何が入るか（入口のカードの小さな字） */
  hint: string;
  color: string;
}

export const clinicalKinds: ClinicalKind[] = [
  { id: "vascular", ja: "心臓・血管", hint: "梗塞・出血・動脈瘤・不整脈", color: "#c8323c" },
  { id: "nerve", ja: "脳・神経・感覚", hint: "麻痺・しびれ・失語・視野・めまい", color: "#c9a227" },
  { id: "injury", ja: "けが・骨折", hint: "骨折・脱臼・腱や靱帯の断裂・スポーツ障害", color: "#9a6b3f" },
  { id: "infection", ja: "炎症・感染・免疫", hint: "炎症・感染症・自己免疫", color: "#e07a2e" },
  { id: "tumor", ja: "がん・腫瘍", hint: "がん・良性の腫瘍・転移", color: "#7b5aa6" },
  { id: "structural", ja: "ヘルニア・結石・変形", hint: "ヘルニア・結石・ねじれ・すり減り", color: "#3f7fb0" },
  { id: "hormone", ja: "ホルモン・代謝・血液", hint: "内分泌・糖尿病・痛風・貧血", color: "#3fa37a" },
  { id: "congenital", ja: "先天・妊娠・子ども", hint: "生まれつきの病気・お産・子どもの病気", color: "#d0679a" },
  { id: "exam", ja: "診察・検査", hint: "脈・聴診・反射・徴候・検査値・画像", color: "#2e8b9e" },
  { id: "procedure", ja: "処置・手術・薬", hint: "注射・穿刺・麻酔・カテーテル・手術・薬", color: "#5f6f80" },
  { id: "other", ja: "そのほか", hint: "上のどれにも入らないもの", color: "#8a8a8a" },
];

export const clinicalKindById = new Map(clinicalKinds.map((kind) => [kind.id, kind]));
const kindOfTerm = new Map(Object.entries(kindsJson as Record<string, string>));

/** 臨床知識の一覧の1項目（語と、その臨床項目の1文と種類） */
export interface ClinicalEntry {
  term: Term;
  text: string;
  /** 種類（clinicalKinds の id。書いていなければ other） */
  kind: string;
}

/** 系統の中のまとまり（循環器系なら「心臓」「大きな血管」など。レッスンの group。無い系統は空） */
export function clinicalGroupOf(term: Term): string {
  return unitById.get(term.unit ?? "")?.group ?? "";
}

let entriesCache: ClinicalEntry[] | undefined;

/** 臨床項目のある語を、系統の順・その中は語の順に（調べるの「臨床知識」#/clinical の一覧） */
export function clinicalEntries(): ClinicalEntry[] {
  if (entriesCache) return entriesCache;
  const order = new Map(systems.map((system, index) => [system.id, index]));
  const termOrder = new Map(terms.map((term, index) => [term.id, index]));
  entriesCache = [...clinical].flatMap(([id, text]) => {
    const term = termById.get(id);
    const kind = kindOfTerm.get(id);
    return term ? [{ term, text, kind: kind && clinicalKindById.has(kind) ? kind : "other" }] : [];
  }).sort((a, b) =>
    (order.get(a.term.system) ?? 99) - (order.get(b.term.system) ?? 99) || (termOrder.get(a.term.id) ?? 0) - (termOrder.get(b.term.id) ?? 0));
  return entriesCache;
}

/**
 * 臨床知識を探す: 語の名前（日本語・読み・英語・別名）と臨床項目の文から。
 * 語の名前に当たったものを先に、文の中に当たったものを後に（どちらも一覧の順）
 */
export function findClinical(query: string): ClinicalEntry[] {
  const key = foldKeep(query).replace(/\s+/g, "");
  if (!key) return [];
  const byName: ClinicalEntry[] = [];
  const byText: ClinicalEntry[] = [];
  for (const entry of clinicalEntries()) {
    const { term } = entry;
    const names = [term.ja, term.yomi, term.en, ...(term.jaAlt ?? []), ...(term.enAlt ?? [])];
    if (names.some((name) => foldKeep(name).replace(/\s+/g, "").includes(key))) byName.push(entry);
    else if (foldKeep(entry.text).includes(key)) byText.push(entry);
  }
  return [...byName, ...byText];
}
