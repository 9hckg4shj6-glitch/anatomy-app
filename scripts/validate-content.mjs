// 内容（content/）の検査と、docs/要確認用語.md の生成。npm run build の最初に走る。
// - 全語に日本語・読み・英語・説明があるか、ID・日本語名が重複していないか、読みがひらがなだけか
// - 基本の用語（figure）の選択肢（foils）と関節（content/joints.json）の参照先、筋の動き（motion）の関節
// - 局所解剖の語（region）の境界・中を通る語が、部品を持つ語か
// - 語根カード（content/roots.json）の形と、例の語があるか
// - 語源で単語（content/etym-words.json）の形、語の参照先、部品をつなぐと英語名になるか、部品の字が日本語名にあるか
// - 骨学試験（content/exam.json）の形と、空欄・語・3Dで示す語の参照先
// - 臓器の図（content/organs.json）の形と語・レッスンの参照先、平面図（public/plates/index.json）が作られているか
// - 向きの問い方（content/directions.json）の語と、答えの向きが3D（ピンと部品の中心、臓器・血管などは at）で見た向きと合うか
// - public/models/index.json が今の内容から作られているか（語を足したら npm run build:models が要る）
// - 説明の解剖の語に英語が添えてあるか（説明を書いたら npm run build:en-notes が要る）
// - 骨学の学習の授業の参照と正解のデータ（scripts/audit-osteology.mjs --check）
// - check: true の語と、Wikidata（data-raw/wikidata.json があれば）と表記が違う語を一覧にする
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { SIDES } from "./point-sides.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const errors = [];

const word = z.string().regex(/^[a-z][a-z' -]*[a-z]$/, "英語は小文字の英字・空白・ハイフンだけ");
const vec = z.tuple([z.number(), z.number(), z.number()]);
const FigurePlane = z.strictObject({ axis: z.enum(["x", "y", "z"]), at: z.number() });
const Motion = z.strictObject({ from: z.record(z.string(), z.number()).optional(), to: z.record(z.string(), z.number()), via: z.array(z.string()).min(1).optional(), view: z.literal("back").optional() });
const View = z.strictObject({ target: vec, from: vec, size: z.number().positive() });
const Figure = z.strictObject({
  arrows: z.array(z.tuple([vec, vec])).min(1).optional(),
  plane: FigurePlane.optional(),
  guide: FigurePlane.optional(),
  motion: Motion.optional(),
  view: View,
}).refine((figure) => figure.arrows || figure.plane || figure.motion, "figure には arrows・plane・motion のどれかが要る");
const Region = z.strictObject({
  bounds: z.array(z.string()).min(1),
  contents: z.array(z.string()),
  outline: z.array(vec).min(2).optional(),
  open: z.literal(true).optional(),
  both: z.literal(true).optional(),
  section: z.strictObject({ axis: z.enum(["x", "y", "z"]), at: z.number(), keep: z.union([z.literal(1), z.literal(-1)]) }).optional(),
  view: View,
  boundsLabel: z.string().min(1).optional(),
  contentsLabel: z.string().min(1).optional(),
  prompt: z.string().min(1).optional(),
});
const Term = z.strictObject({
  id: z.string().regex(/^[a-z0-9-]+$/),
  ja: z.string().min(1),
  jaAlt: z.array(z.string().min(2)).min(1).optional(),
  yomi: z.string().regex(/^[ぁ-ゖー]+$/, "読みはひらがなだけ"),
  en: word,
  enAlt: z.array(word).optional(),
  la: z.string().min(1).optional(),
  parts: z.array(z.string().min(1)).min(1).optional(),
  of: z.string().optional(),
  fma: z.string().regex(/^FMA\d+$/).optional(),
  level: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  kanji: z.string().min(1).optional(),
  etym: z.string().min(1).optional(),
  note: z.string().min(10),
  color: z.string().regex(/^#[0-9a-f]{6}$/).optional(),
  tissue: z.enum(["clear", "sclera", "iris", "retina", "tooth", "mucosa", "tongue", "gland", "ligament"]).optional(),
  xray: z.literal(true).optional(),
  veil: z.literal(true).optional(),
  tuck: z.literal(true).optional(),
  check: z.literal(true).optional(),
  origin: z.string().min(2).optional(),
  insertion: z.string().min(2).optional(),
  originAt: z.array(z.string()).min(1).optional(),
  insertionAt: z.array(z.string()).min(1).optional(),
  nerve: z.string().min(2).optional(),
  action: z.string().min(2).optional(),
  passes: z.string().min(2).optional(),
  hormones: z.string().min(2).optional(),
  figure: Figure.optional(),
  foils: z.array(z.string()).min(2).optional(),
  motion: Motion.optional(),
  region: Region.optional(),
  from: vec.optional(),
  placing: z.string().min(10).optional(),
  plate: z.string().regex(/^[a-z0-9-]+$/).optional(),
  schematic: z.literal(true).optional(),
}).refine((term) => [term.parts || term.of, term.figure, term.region, term.plate].filter(Boolean).length === 1, "parts か of（3Dの部品）か figure（基本の用語の図）か region（局所解剖）か plate（平面図の語）のどれかが要る")
  .refine((term) => !term.motion || term.nerve, "motion（作用の動き）は筋の語だけに書く")
  .refine((term) => !term.veil || term.xray, "veil（ほかの構造をおおう形）はタップで答えられないので xray も付ける")
  .refine((term) => !term.tuck || term.veil, "tuck（強調したときだけ描く形）は veil と一緒に付ける");
const TermFile = z.strictObject({
  system: z.string(),
  units: z.array(z.strictObject({ id: z.string().regex(/^[a-z0-9-]+$/), title: z.string().min(1), group: z.string().min(1).optional(), intro: z.array(z.string().min(1)).min(1).optional(), terms: z.array(Term).min(1) })).min(1),
});

const systems = JSON.parse(fs.readFileSync(path.join(ROOT, "content/systems.json"), "utf8"));
const terms = [];
/** レッスンと語ID（図のレッスンが臓器の図に入るかを確かめる） */
const lessonTerms = [];
const unitIds = new Set();
for (const system of systems) {
  const file = path.join(ROOT, `content/terms/${system.id}.json`);
  if (!fs.existsSync(file)) continue;
  const parsed = TermFile.safeParse(JSON.parse(fs.readFileSync(file, "utf8")));
  if (!parsed.success) {
    for (const issue of parsed.error.issues) errors.push(`${system.id}.json ${issue.path.join(".")}: ${issue.message}`);
    continue;
  }
  if (parsed.data.system !== system.id) errors.push(`${system.id}.json: system が ${parsed.data.system} になっています`);
  // まとまり（group）は系統のすべてのレッスンに付けるか、どれにも付けない。同じまとまりのレッスンは続けて並べる
  const groups = parsed.data.units.map((unit) => unit.group);
  if (groups.some(Boolean) && !groups.every(Boolean)) errors.push(`${system.id}.json: group が無いレッスンがある（${parsed.data.units.filter((unit) => !unit.group).map((unit) => unit.id).join(" ")}）`);
  const closed = new Set();
  groups.forEach((group, i) => {
    if (group && group !== groups[i - 1] && closed.has(group)) errors.push(`${system.id}.json: まとまり「${group}」のレッスンが離れている`);
    if (group) closed.add(group);
  });
  if (system.id === "skeletal" && groups.some((group) => !["総論", "体幹", "上肢", "下肢", "頭蓋"].includes(group))) errors.push("skeletal.json: 骨格系のまとまりは骨学試験の区分（総論・体幹・上肢・下肢・頭蓋）にそろえる");
  for (const unit of parsed.data.units) {
    if (unitIds.has(unit.id)) errors.push(`レッスンIDが重複: ${unit.id}`);
    unitIds.add(unit.id);
    for (const term of unit.terms) terms.push({ ...term, system: system.id, unit: unit.id });
    lessonTerms.push({ id: unit.id, terms: unit.terms.map((term) => term.id) });
  }
}

const seen = new Map();
for (const term of terms) {
  if (seen.has(term.id)) errors.push(`語IDが重複: ${term.id}`);
  seen.set(term.id, term);
}
for (const system of systems) {
  const names = new Map();
  for (const term of terms.filter((t) => t.system === system.id)) {
    if (names.has(term.ja)) errors.push(`${system.ja}で日本語名が重複: ${term.ja}（${names.get(term.ja)} と ${term.id}）`);
    names.set(term.ja, term.id);
  }
}
// 日本語の別名（jaAlt。検索で引く「第7頚椎」「頭蓋骨」など）は、どの語の日本語名とも、ほかの語の別名とも重ならない
const allJa = new Map(terms.map((term) => [term.ja, term.id]));
const altSeen = new Map();
for (const term of terms) {
  for (const alt of term.jaAlt ?? []) {
    if (alt === term.ja) errors.push(`${term.id}: 別名「${alt}」が日本語名と同じ`);
    else if (allJa.has(alt)) errors.push(`${term.id}: 別名「${alt}」はほかの語（${allJa.get(alt)}）の日本語名`);
    if (altSeen.has(alt) && altSeen.get(alt) !== term.id) errors.push(`${term.id}: 別名「${alt}」が ${altSeen.get(alt)} と重複`);
    altSeen.set(alt, term.id);
  }
}

// 骨・器官の部位（of）と筋の起始・停止（originAt / insertionAt）の参照先、ピン（content/pins.json）
const pins = JSON.parse(fs.readFileSync(path.join(ROOT, "content/pins.json"), "utf8"));
const point = z.tuple([z.number(), z.number(), z.number()]);
// region: 骨の端や突起の区域（scripts/pins/regions.mjs）。切る面は4枚まで（src/viewer.ts のシェーダー）
const PinRegion = z.strictObject({ c: point, r: z.number().min(0.003).max(0.08), cut: z.array(z.tuple([z.number(), z.number(), z.number(), z.number()])).min(1).max(4), face: point.optional() });
const Pin = z.strictObject({ at: z.array(point).min(1), r: z.number().min(0.002).max(0.06), n: point.optional(), v: point.optional(), cam: point.optional(), one: z.literal(true).optional(), region: PinRegion.optional() });
for (const term of terms) {
  if (term.of) {
    const parent = seen.get(term.of);
    if (!parent || parent.of) errors.push(`${term.id}: of「${term.of}」が骨・器官の語ではありません`);
    const pin = Pin.safeParse(pins[term.id]);
    if (!pin.success) errors.push(`${term.id}: content/pins.json のピンが無いか形が違います（#/admin のピン打ちツールで打つ）`);
  }
  for (const id of [...(term.originAt ?? []), ...(term.insertionAt ?? [])]) {
    if (!seen.get(id)?.of) errors.push(`${term.id}: 起始・停止の「${id}」が骨の部位の語ではありません`);
  }
  if ((term.origin || term.insertion || term.nerve || term.action) && !(term.origin && term.insertion && term.nerve && term.action)) {
    errors.push(`${term.id}: 起始・停止・支配神経・作用は4つそろえて書く`);
  }
}
for (const id of Object.keys(pins)) if (!seen.get(id)?.of) errors.push(`content/pins.json: 「${id}」は骨・器官の部位の語ではありません`);

// 基本の用語の図: 選択肢（foils）は同じ系統の図のある語、関節の動きは content/joints.json の関節（scripts/joints.mjs が作る）
const joints = JSON.parse(fs.readFileSync(path.join(ROOT, "content/joints.json"), "utf8"));
for (const [id, joint] of Object.entries(joints)) {
  for (const bone of joint.moves) {
    // 骨のほかに一緒に動くもの: 下顎と動く歯・眼球（scripts/joints.mjs）
    if (["incisors", "canines", "premolars", "molars", "eyeball"].includes(bone)) continue;
    if (seen.get(bone)?.system !== "skeletal" || seen.get(bone).of) errors.push(`content/joints.json: ${id} の「${bone}」は骨の語ではありません`);
  }
}
for (const term of terms) {
  for (const id of term.foils ?? []) {
    const foil = seen.get(id);
    if (!foil?.figure || foil.system !== term.system || id === term.id) errors.push(`${term.id}: foils の「${id}」は同じ系統の基本の用語ではありません`);
  }
  if (term.foils && !term.figure) errors.push(`${term.id}: foils は図のある語（figure）だけに書く`);
  for (const motion of [term.figure?.motion, term.motion]) {
    for (const id of Object.keys({ ...motion?.from, ...motion?.to })) if (!joints[id]) errors.push(`${term.id}: 関節「${id}」が content/joints.json にありません`);
  }
  for (const id of term.motion?.via ?? []) if (!seen.get(id)?.of || !pins[id]) errors.push(`${term.id}: 帯が通る「${id}」はピンのある骨の部位ではありません`);
  // 局所解剖: 境界・中を通る語は、部品を持つ語（骨の部位も可）。同じ語を両方に書かない
  if (term.region) {
    const { bounds, contents } = term.region;
    for (const id of [...bounds, ...contents]) {
      const member = seen.get(id);
      if (!member || member.figure || member.region) errors.push(`${term.id}: 局所解剖の「${id}」は部品を持つ語ではありません`);
    }
    for (const id of bounds) if (contents.includes(id)) errors.push(`${term.id}: 「${id}」が境界と中を通る語の両方にあります`);
  }
}

// 筋の付着面（scripts/za/attachments.mjs と scripts/pins/rules/attach.mjs が作る）。筋と骨の語IDが今の内容にあるか
for (const file of ["public/models/attachments-za.json", "content/attachments.json"]) {
  const attachmentsFile = path.join(ROOT, file);
  if (!fs.existsSync(attachmentsFile)) continue;
  const name = path.basename(file);
  for (const [id, entry] of Object.entries(JSON.parse(fs.readFileSync(attachmentsFile, "utf8")))) {
    if (!seen.get(id)?.nerve) errors.push(`${name}: 「${id}」は筋の語ではありません`);
    for (const [on] of [...(entry.origin ?? []), ...(entry.insertion ?? [])]) {
      const bone = seen.get(on);
      if (!bone || bone.system !== "skeletal" || bone.of) errors.push(`${name}: ${id} の「${on}」は骨の語ではありません`);
    }
  }
}

// 付着面の範囲（scripts/areas/attach.py・pack_attach.py が作る）: 上の付着のすべてに範囲があり、ファイルがそろっているか
{
  const areas = JSON.parse(fs.readFileSync(path.join(ROOT, "content/attach-areas.json"), "utf8"));
  const wanted = new Set();
  for (const file of ["public/models/attachments-za.json", "content/attachments.json"]) {
    for (const [id, entry] of Object.entries(JSON.parse(fs.readFileSync(path.join(ROOT, file), "utf8")))) {
      for (const kind of ["origin", "insertion"]) if (entry[kind]?.length) wanted.add(`${id}@${kind}`);
    }
  }
  for (const key of wanted) if (!areas.of[key]) errors.push(`attach-areas.json: 「${key}」の範囲がありません（scripts/areas/attach.py・pack_attach.py を実行）`);
  for (const [key, [part, ...hidden]] of Object.entries(areas.of)) {
    if (!wanted.has(key)) errors.push(`attach-areas.json: 「${key}」の付着がありません`);
    if (!areas.files[part]) errors.push(`attach-areas.json: 「${key}」のファイル「${part}」がありません`);
    for (const id of hidden) if (!seen.get(id)?.of) errors.push(`attach-areas.json: ${key} の「${id}」は骨の部位の語ではありません`);
  }
  for (const { url, bytes } of Object.values(areas.files)) {
    const file = path.join(ROOT, "public", url);
    if (!fs.existsSync(file) || fs.statSync(file).size !== bytes) errors.push(`attach-areas.json: ${url} が無いか、大きさが違います`);
  }
}

// 語根カード（content/roots.json）: ID の重複、match が正規表現として読めるか、例の語が1つ以上あるか
const Root = z.strictObject({
  id: z.string().regex(/^[a-z]+$/), root: z.string().min(2), match: z.string().min(2), la: z.literal(true).optional(),
  meaning: z.string().min(1), from: z.string().min(1), note: z.string().min(5),
});
const rootsParsed = z.strictObject({ groups: z.array(z.strictObject({ id: z.string(), title: z.string(), roots: z.array(Root).min(1) })) })
  .safeParse(JSON.parse(fs.readFileSync(path.join(ROOT, "content/roots.json"), "utf8")));
if (!rootsParsed.success) for (const issue of rootsParsed.error.issues) errors.push(`roots.json ${issue.path.join(".")}: ${issue.message}`);
const rootIds = new Set();
for (const root of rootsParsed.success ? rootsParsed.data.groups.flatMap((group) => group.roots) : []) {
  if (rootIds.has(root.id)) errors.push(`roots.json: 語根IDが重複: ${root.id}`);
  rootIds.add(root.id);
  let re;
  try {
    re = new RegExp(root.match, "i");
  } catch (error) {
    errors.push(`roots.json: ${root.id} の match が正規表現として読めません（${error.message}）`);
    continue;
  }
  if (!terms.some((term) => [term.en, ...(term.enAlt ?? []), ...(root.la && term.la ? [term.la] : [])].some((name) => re.test(name)))) {
    errors.push(`roots.json: ${root.id}（${root.root}）を含む語がありません`);
  }
}

// 語源で単語（content/etym-words.json）: レッスンID・語の重複、語があるか、1レッスン6〜12語、
// 分ける名前（w か語の en）が語の en・enAlt・la の中にあり、部品をつなぐとその名前になるか（空白・ハイフンは除く）、
// 部品の字が日本語名の中にあるか（長い字から順に、重ならない所に。src/etym.ts の jaSegments と同じ）、覚え方は90字まで
const EtymPart = z.tuple([z.string().regex(/^[A-Za-z]+$/), z.string().min(1), z.string(), z.string()]);
const EtymWord = z.strictObject({ term: z.string(), w: z.string().min(2).optional(), parts: z.array(EtymPart).min(1).max(5), note: z.string().min(5).max(90) });
const EtymLesson = z.strictObject({ id: z.string().regex(/^[a-z0-9-]+$/), title: z.string().min(1), lead: z.string().min(10), words: z.array(EtymWord).min(6).max(12) });
const etymParsed = z.strictObject({ groups: z.array(z.strictObject({ id: z.string(), title: z.string(), lead: z.string(), lessons: z.array(EtymLesson).min(1) })).min(1) })
  .safeParse(JSON.parse(fs.readFileSync(path.join(ROOT, "content/etym-words.json"), "utf8")));
if (!etymParsed.success) for (const issue of etymParsed.error.issues) errors.push(`etym-words.json ${issue.path.join(".")}: ${issue.message}`);
const etymLessonIds = new Set();
const etymTerms = new Set();
const bare = (text) => text.toLowerCase().replace(/[\s-]/g, "");
for (const lesson of etymParsed.success ? etymParsed.data.groups.flatMap((group) => group.lessons) : []) {
  if (etymLessonIds.has(lesson.id)) errors.push(`etym-words.json: レッスンIDが重複: ${lesson.id}`);
  etymLessonIds.add(lesson.id);
  for (const entry of lesson.words) {
    const term = seen.get(entry.term);
    if (!term) { errors.push(`etym-words.json: ${lesson.id} の「${entry.term}」という語はありません`); continue; }
    if (etymTerms.has(entry.term)) errors.push(`etym-words.json: 語が2回入っています: ${entry.term}`);
    etymTerms.add(entry.term);
    const name = entry.w ?? term.en;
    if (![term.en, ...(term.enAlt ?? []), term.la ?? ""].some((other) => other.toLowerCase().includes(name.toLowerCase()))) {
      errors.push(`etym-words.json: ${entry.term} の「${name}」が語の英語名・ラテン語名の中にありません`);
    }
    if (bare(entry.parts.map((part) => part[0]).join("")) !== bare(name)) {
      errors.push(`etym-words.json: ${entry.term} の部品 ${entry.parts.map((part) => part[0]).join("＋")} をつないでも「${name}」になりません`);
    }
    const used = Array.from(term.ja.split(""), () => false);
    for (const kanji of entry.parts.map((part) => part[2]).filter(Boolean).sort((a, b) => b.length - a.length)) {
      let at = -1;
      for (let from = 0; (at = term.ja.indexOf(kanji, from)) >= 0 && used.slice(at, at + kanji.length).some(Boolean); from = at + 1);
      if (at < 0) errors.push(`etym-words.json: ${entry.term} の部品の字「${kanji}」が日本語名「${term.ja}」の中に（ほかの部品と重ならずに）ありません`);
      else used.fill(true, at, at + kanji.length);
    }
  }
}

// 初心者コース（content/beginner.json）: レッスンIDは詳細モードのものと重ならず b- で始める、語は1つの系統の語で、コースの中で重ならない。
// 1レッスンは12語まで、覚えること（point）は短く（70字まで）
const BeginnerUnit = z.strictObject({
  id: z.string().regex(/^b-[a-z0-9-]+$/), title: z.string().min(1), system: z.string(), intro: z.array(z.string().min(1)).optional(),
  terms: z.array(z.strictObject({ id: z.string(), point: z.string().min(1).max(70) })).min(1).max(12),
});
const beginnerParsed = z.strictObject({ units: z.array(BeginnerUnit).min(1) })
  .safeParse(JSON.parse(fs.readFileSync(path.join(ROOT, "content/beginner.json"), "utf8")));
if (!beginnerParsed.success) for (const issue of beginnerParsed.error.issues) errors.push(`beginner.json ${issue.path.join(".")}: ${issue.message}`);
const beginnerIds = new Set();
let beginnerCount = 0;
for (const unit of beginnerParsed.success ? beginnerParsed.data.units : []) {
  if (unitIds.has(unit.id) || beginnerIds.has(unit.id)) errors.push(`beginner.json: レッスンIDが重複: ${unit.id}`);
  beginnerIds.add(unit.id);
  for (const { id } of unit.terms) {
    const term = seen.get(id);
    if (!term) errors.push(`beginner.json: ${unit.id} の「${id}」は語のIDではありません`);
    else if (term.system !== unit.system) errors.push(`beginner.json: ${unit.id} は ${unit.system} のレッスンなのに「${id}」は ${term.system} の語`);
    if (beginnerIds.has(`term:${id}`)) errors.push(`beginner.json: 「${id}」が2つのレッスンにあります`);
    beginnerIds.add(`term:${id}`);
    beginnerCount++;
  }
}

// 標準の語の「覚えること」（content/points.json。docs/学びやすさ.md の案4）: 必修と基礎の語（level 1・2）のうち初心者コースに無い語には
// どれにも1〜2文・70字までの覚えることがあり、英語の添え書き（「脊柱（vertebral column）」）は入れない。発展の語・初心者コースの語には書かない
const points = JSON.parse(fs.readFileSync(path.join(ROOT, "content/points.json"), "utf8"));
for (const [id, point] of Object.entries(points)) {
  const term = seen.get(id);
  if (!term) errors.push(`points.json: 「${id}」は語のIDではありません`);
  else if (term.level > 2) errors.push(`points.json: 「${id}」は発展の語（level 3）です`);
  if (beginnerIds.has(`term:${id}`)) errors.push(`points.json: 「${id}」は初心者コースの語（beginner.json の point を使う）`);
  if (typeof point !== "string" || !point.endsWith("。") || point.length > 70) errors.push(`points.json: 「${id}」の覚えることは「。」で終わる70字まで`);
  if (/（[a-z]/.test(point)) errors.push(`points.json: 「${id}」に英語の添え書きがあります`);
}
for (const term of terms) {
  if (term.level <= 2 && !beginnerIds.has(`term:${term.id}`) && !points[term.id]) errors.push(`points.json: 標準の語「${term.id}」（${term.ja}）に覚えることがありません`);
}

// 出題で語を映す向き（content/point-views.json。scripts/point-views.mjs が書く。src/point-views.ts）: 語のIDと向きの名前。
// 図の語・平面図の語には書かない。隠れた語（xray）は、映す側の表（scripts/point-sides.mjs）にある語だけ、表の先頭の向きを書く
// palate はほぼ真下、top はほぼ真上の、手で決めて使う向き（src/point-views.ts の EXTRA_VIEWS）
const VIEW_NAMES = ["front", "back", "right", "left", "frontRight", "frontLeft", "backRight", "backLeft", "above", "below", "palate", "top"];
const pointViews = z.strictObject({ views: z.record(z.string(), z.enum(VIEW_NAMES)) })
  .safeParse(JSON.parse(fs.readFileSync(path.join(ROOT, "content/point-views.json"), "utf8")));
if (!pointViews.success) errors.push(`point-views.json: ${pointViews.error.issues.map((issue) => `${issue.path.join(".")} ${issue.message}`).join(" / ")}`);
else {
  for (const id of Object.keys(pointViews.data.views)) {
    const term = seen.get(id);
    if (!term) errors.push(`point-views.json: 「${id}」は語のIDではありません`);
    else if (term.figure || term.region || term.plate || (term.xray && !SIDES.has(id))) errors.push(`point-views.json: 「${id}」は名前→位置を出さない語です（測り直す: scripts/point-views.mjs）`);
    else if (SIDES.has(id) && !SIDES.get(id).includes(pointViews.data.views[id])) errors.push(`point-views.json: 「${id}」の向きが、映す側の表（scripts/point-sides.mjs）にありません`);
  }
}

// 骨学試験（content/exam.json）: 種類ごとの ID の重複、A の空欄（{語ID} か {=答え|別解}）、B・C の語と3Dで示す語。
// B の総論の語（term の無い語）は日本語・読み・英語・説明を直接書く。D の図の番号は、ピンか骨の語のID、点を書いた語、語に無い名前（点と名前）。
// 整理の項目（pairs・sequences・levels）は語の参照先、対の特徴の数と重なり、並びの語の重なり、目安の答えの重なり
const termIds = new Set(terms.map((term) => term.id));
const area = z.enum(["general", "trunk", "upper", "lower", "skull"]);
const drawingView = z.enum(["ant", "post", "lat", "med", "sup", "inf"]);
const vec3 = z.tuple([z.number(), z.number(), z.number()]);
const examBase = { id: z.string().regex(/^[a-z0-9-]+$/), area, count: z.number().int().min(0), recent: z.literal(true).optional(), show: z.array(z.string()).min(1).optional() };
const examParsed = z.strictObject({
  cloze: z.array(z.strictObject({ ...examBase, text: z.string().min(5) })).min(1),
  words: z.array(z.strictObject({
    ...examBase, term: z.string().optional(), ja: z.string().min(1).optional(), yomi: z.string().regex(/^[ぁ-ゖー]+$/).optional(),
    en: word.optional(), enAlt: z.array(word).optional(), la: z.string().min(1).optional(), note: z.string().min(10).optional(),
  }).refine((w) => !!w.term !== !!(w.ja && w.yomi && w.en && w.note), "term か、ja・yomi・en・note のどちらか一方を書く")).min(1),
  essays: z.array(z.strictObject({
    ...examBase, term: z.string().optional(), title: z.string().min(1).optional(), yomi: z.string().regex(/^[ぁ-ゖー・]+$/).optional(),
    points: z.array(z.string().min(5)).min(2).max(5),
  }).refine((e) => e.term || e.title, "term か title が要る")).min(1),
  drawings: z.array(z.strictObject({
    ...examBase, title: z.string().min(1), bones: z.array(z.string()).min(1), side: z.enum(["right", "mid"]), view: drawingView,
    cut: z.strictObject({ axis: z.enum(["x", "y", "z"]), at: z.number(), keep: z.union([z.literal(1), z.literal(-1)]) }).optional(),
    fit: z.literal("marks").optional(), orient: z.array(drawingView).min(2).optional(),
    marks: z.array(z.union([
      z.string(),
      z.strictObject({ term: z.string(), at: vec3, n: vec3.optional() }),
      z.strictObject({ ja: z.string().min(1), yomi: z.string().regex(/^[ぁ-ゖー]+$/), en: word, la: z.string().min(1).optional(), at: vec3, n: vec3.optional() }),
    ])).min(2),
  }).refine((d) => !d.orient || d.side === "right", "骨と向き（orient）は左右のある骨（side: right）だけ")).min(1),
  pairs: z.array(z.strictObject({
    id: examBase.id, area, terms: z.array(z.string()).min(2).max(3),
    rows: z.array(z.strictObject({ about: z.string().min(1), facts: z.array(z.string().min(1)) })).min(2), note: z.string().min(5).optional(),
  })).min(1),
  sequences: z.array(z.strictObject({
    id: examBase.id, area, title: z.string().min(1), prompt: z.string().min(5), ordered: z.boolean(),
    members: z.array(z.string()).min(2), foils: z.array(z.string()).min(2),
    bones: z.array(z.string()).min(1).optional(), side: z.enum(["right", "mid"]).optional(), view: drawingView.optional(),
    cut: z.strictObject({ axis: z.enum(["x", "y", "z"]), at: z.number(), keep: z.union([z.literal(1), z.literal(-1)]) }).optional(),
    note: z.string().min(5),
  }).refine((s) => !s.bones || (s.side && s.view), "3Dで押す図（bones）には side と view が要る")).min(1),
  levels: z.array(z.strictObject({
    id: examBase.id, area, term: z.string(), title: z.string().min(1).optional(), spot: z.string().optional(),
    answer: z.string().min(2), foils: z.array(z.string().min(2)).length(3), with: z.array(z.string()).min(1),
    bones: z.array(z.string()).min(1), view: drawingView, note: z.string().min(5),
  })).min(1),
}).safeParse(JSON.parse(fs.readFileSync(path.join(ROOT, "content/exam.json"), "utf8")));
if (!examParsed.success) for (const issue of examParsed.error.issues) errors.push(`exam.json ${issue.path.join(".")}: ${issue.message}`);
const examCounts = {};
for (const [kind, list] of Object.entries(examParsed.success ? examParsed.data : {})) {
  const ids = new Set();
  examCounts[kind] = list.length;
  for (const item of list) {
    const name = `exam.json ${kind} ${item.id}`;
    if (ids.has(item.id)) errors.push(`${name}: ID が重複`);
    ids.add(item.id);
    const refs = [...(item.term ? [item.term] : []), ...(item.show ?? []), ...(item.terms ?? []), ...(item.members ?? []), ...(kind === "sequences" ? item.foils : []),
      ...(item.spot ? [item.spot] : []), ...(kind === "levels" ? item.with : [])];
    for (const id of refs) if (!termIds.has(id)) errors.push(`${name}: 語が無い: ${id}`);
    if (kind === "pairs") {
      if (new Set(item.terms).size < item.terms.length) errors.push(`${name}: 語が重複`);
      for (const row of item.rows) {
        if (row.facts.length !== item.terms.length) errors.push(`${name}: 「${row.about}」の特徴の数が語の数と違う`);
        if (new Set(row.facts).size < row.facts.length) errors.push(`${name}: 「${row.about}」に同じ特徴がある（どちらの語か決まらない）`);
      }
    }
    if (kind === "sequences" && new Set([...item.members, ...item.foils]).size < item.members.length + item.foils.length) errors.push(`${name}: 語が重複`);
    if (kind === "levels" && new Set([item.answer, ...item.foils]).size < 4) errors.push(`${name}: 答えと選択肢が重複`);
    if (kind === "words" && !item.term && termIds.has(item.id)) errors.push(`${name}: 総論の語の ID が語の ID と同じ`);
    if (kind === "drawings") {
      for (const mark of item.marks) {
        const id = typeof mark === "string" ? mark : mark.term;
        if (id && !termIds.has(id)) errors.push(`${name}: 番号の語が無い: ${id}`);
      }
      if (new Set(item.marks.map((mark) => (typeof mark === "string" ? mark : mark.term ?? mark.ja))).size < item.marks.length) errors.push(`${name}: 番号の語が重複`);
    }
    if (kind !== "cloze") continue;
    const blanks = [...item.text.matchAll(/\{([^}]*)\}/g)].map((match) => match[1]);
    if (!blanks.length) errors.push(`${name}: 空欄が無い`);
    for (const blank of blanks) {
      if (blank.startsWith("=")) {
        if (blank.slice(1).split("|").some((answer) => !answer.trim())) errors.push(`${name}: 空の答え: {${blank}}`);
      } else if (!termIds.has(blank)) errors.push(`${name}: 空欄の語が無い: {${blank}}`);
    }
    if (/[{}]/.test(item.text.replace(/\{[^}]*\}/g, ""))) errors.push(`${name}: { } の対がそろっていない`);
  }
}

const indexFile = path.join(ROOT, "public/models/index.json");
if (!fs.existsSync(indexFile)) errors.push("public/models/index.json がありません。npm run build:models を実行してください");
else {
  const index = JSON.parse(fs.readFileSync(indexFile, "utf8"));
  // 向きの問い方（content/directions.json）: 語は3Dの部品のある語で1つの語に1件。答えの向き dir が、2つの位置の差の
  // いちばん強い成分と同じで、2番目の成分がその 0.7 倍以下（どちらとも言える組は出さない）。位置は、骨格系どうしなら
  // ピン（骨の部位）か部品の中心（骨）を右側にそろえたもの、ほか（臓器・血管・神経・筋）は scripts/directions.mjs が書いた at
  const DIR_AXIS = { superior: [1, 1], inferior: [1, -1], anterior: [2, 1], posterior: [2, -1], medial: [0, 1], lateral: [0, -1], right: [0, -1], left: [0, 1] };
  const directions = z.strictObject({ facts: z.array(z.strictObject({
    term: z.string(), than: z.string(), dir: z.enum(Object.keys(DIR_AXIS)), why: z.string().min(10),
    box: z.tuple([vec, vec]).optional(), at: z.tuple([vec, vec]).optional(),
  })).min(1) }).safeParse(JSON.parse(fs.readFileSync(path.join(ROOT, "content/directions.json"), "utf8")));
  if (!directions.success) for (const issue of directions.error.issues) errors.push(`directions.json ${issue.path.join(".")}: ${issue.message}`);
  const placeOf = (id) => {
    const pin = pins[id];
    const c = pin ? [0, 1, 2].map((k) => pin.at.reduce((sum, p) => sum + p[k], 0) / pin.at.length) : index.terms[id]?.center;
    return c && [-Math.abs(c[0]), c[1], c[2]];
  };
  const toward = new Set();
  for (const fact of directions.success ? directions.data.facts : []) {
    const name = `directions.json ${fact.term}`;
    if (toward.has(fact.term)) errors.push(`${name}: 1つの語に向きは1件だけ`);
    toward.add(fact.term);
    for (const id of [fact.term, fact.than]) if (!index.terms[id]?.elements.length) errors.push(`${name}: 「${id}」は3Dの部品のある語ではありません`);
    const bones = [fact.term, fact.than].every((id) => seen.get(id)?.system === "skeletal") && !fact.box;
    if (!bones && !fact.at) errors.push(`${name}: 位置 at が無い。node scripts/directions.mjs を実行してください`);
    if (bones && (fact.dir === "right" || fact.dir === "left")) errors.push(`${name}: 骨の部位どうしは右・左でなく内側・外側で答える`);
    const lateral = fact.dir === "medial" || fact.dir === "lateral";
    const [a, b] = bones ? [placeOf(fact.term), placeOf(fact.than)] : (fact.at ?? []).map((p) => (lateral ? [-Math.abs(p[0]), p[1], p[2]] : p));
    if (!a || !b) continue;
    const v = a.map((x, k) => x - b[k]);
    const [first, second] = [0, 1, 2].sort((i, j) => Math.abs(v[j]) - Math.abs(v[i]));
    const [axis, sign] = DIR_AXIS[fact.dir];
    if (first !== axis || Math.sign(v[axis]) !== sign) errors.push(`${name}: 3Dでは「${fact.than}」の ${fact.dir} ではない（差 ${v.map((x) => Math.round(x * 1000)).join(", ")} mm）`);
    else if (Math.abs(v[second]) > Math.abs(v[first]) * 0.7) errors.push(`${name}: 向きが2つの方向にまたがる（差 ${v.map((x) => Math.round(x * 1000)).join(", ")} mm）`);
  }
  // 基本の用語（figure）と局所解剖（region）と平面図の語（plate）は3Dの部品を持たない
  const stale = terms.filter((term) => !term.figure && !term.region && !term.plate && !index.terms[term.id]?.elements.length).map((term) => term.id);
  const removed = Object.keys(index.terms).filter((id) => !seen.has(id));
  if (stale.length || removed.length) {
    errors.push(`3Dモデルが内容と合っていません（未作成: ${stale.join(", ") || "なし"} / 削除済み: ${removed.join(", ") || "なし"}）。npm run build:models を実行してください`);
  }
  // 関節の only（動かす部品を絞る）は、動かす骨の語の部品
  for (const [id, joint] of Object.entries(joints)) {
    const elements = new Set(joint.moves.flatMap((bone) => index.terms[bone]?.elements ?? []));
    for (const element of joint.only ?? []) if (!elements.has(element)) errors.push(`content/joints.json: ${id} の only の「${element}」は動かす骨の部品ではありません`);
    // discs（一緒に動かす椎間円板）は「椎間円板」の語の部品
    for (const element of joint.discs ?? []) if (!index.terms["intervertebral-disc"]?.elements.includes(element)) errors.push(`content/joints.json: ${id} の discs の「${element}」は椎間円板ではありません`);
  }
  // D の図: 見せる骨は部品のある語。点を書かない番号は、図の骨の上のピンか、図の骨の語（形の中心）
  for (const item of examParsed.success ? examParsed.data.drawings : []) {
    const elements = new Set(item.bones.flatMap((bone) => index.terms[bone]?.elements ?? []));
    for (const bone of item.bones) if (!index.terms[bone]?.elements.length) errors.push(`exam.json drawings ${item.id}: 骨の部品が無い: ${bone}`);
    for (const mark of item.marks) {
      if (typeof mark !== "string") continue;
      const own = index.terms[mark]?.elements ?? [];
      if (!own.length || !own.every((element) => elements.has(element))) errors.push(`exam.json drawings ${item.id}: 「${mark}」は図の骨の上にない（点を書く）`);
      else if (!pins[mark] && !item.bones.includes(mark) && seen.get(mark)?.of) errors.push(`exam.json drawings ${item.id}: 「${mark}」のピンが無い`);
    }
  }
  // 整理の項目の図: 見せる骨は部品のある語で、3Dで押す語・光らせる語はその骨の上にある
  for (const [kind, list] of [["sequences", examParsed.success ? examParsed.data.sequences : []], ["levels", examParsed.success ? examParsed.data.levels : []]]) {
    for (const item of list) {
      if (!item.bones) continue;
      const elements = new Set(item.bones.flatMap((bone) => index.terms[bone]?.elements ?? []));
      for (const bone of item.bones) if (!index.terms[bone]?.elements.length) errors.push(`exam.json ${kind} ${item.id}: 骨の部品が無い: ${bone}`);
      const shown = kind === "levels" ? [item.spot ?? item.term, ...item.with] : item.members;
      for (const id of shown) {
        const own = index.terms[id]?.elements ?? [];
        if (!own.length || !own.some((element) => elements.has(element))) errors.push(`exam.json ${kind} ${item.id}: 「${id}」は図の骨の上にない`);
        else if (seen.get(id)?.of && !pins[id]) errors.push(`exam.json ${kind} ${item.id}: 「${id}」のピンが無い`);
      }
    }
  }
  for (const [id, system] of Object.entries(index.systems)) {
    for (const url of [system.url, system.za?.url].filter(Boolean)) {
      if (!fs.existsSync(path.join(ROOT, "public", url))) errors.push(`${id} の GLB がありません: ${url}`);
    }
  }
}

// 臓器の図: 語・レッスンの参照先と、平面図（scripts/plates.mjs が描くか、元の図 art から作る。模式図の diagram は描かない）
const OrganCut = z.strictObject({ label: z.string().min(1), normal: vec, point: vec, from: vec, hide: z.array(z.string()).optional(), zoom: z.number().positive().max(0.2).optional() });
const PlateLabel = z.union([z.string(), z.strictObject({
  term: z.string().optional(), pin: z.number().int().optional(), ja: z.string().optional(), en: z.string().optional(), note: z.string().optional(),
  uv: z.tuple([z.number(), z.number()]).optional(), point: vec.optional(), side: z.enum(["left", "right"]).optional(),
  px: z.tuple([z.number(), z.number()]).optional(),
})]);
// 元の図（イラスト）の出典と、作るときの手直し。出典・ライセンス・変えた所は画面に出す（CC BY の表示）
const PlateArt = z.strictObject({
  // file: リポジトリの中の図（content/diagrams/）。自作の模式図（*.svg、license は「自作」、src・page はリポジトリのそのファイル）か、
  // Commons の図から文字を消して切り出したもの（*.png、scripts/diagrams/tissue-art.py が作る。src・page・license は元の図）
  src: z.string().url(), page: z.string().url(), author: z.string().min(1), license: z.string().regex(/^CC BY(-SA)? \d\.\d( DE| JP)?$|^Public domain$|^自作$|^NLM の利用条件$/),
  // asis の図は content/sections/（scripts/thigh/section.py など）の絵をそのまま使う。layers は同じ所を写した、切り替える絵
  file: z.string().regex(/^content\/(diagrams\/[a-z0-9-]+\.(svg|png)|sections\/[a-z0-9-]+\.webp)$/).optional(),
  asis: z.literal(true).optional(), firstLayer: z.string().min(1).optional(),
  layers: z.array(z.strictObject({ id: z.string().regex(/^[a-z0-9]+$/), ja: z.string().min(1), file: z.string().regex(/^content\/sections\/[a-z0-9-]+\.webp$/) })).optional(),
  licenseUrl: z.string().url(), changes: z.string().min(1), background: z.enum(["dark", "red", "white"]).optional(), flip: z.literal("v").optional(),
  erase: z.array(z.union([z.tuple([z.number(), z.number(), z.number(), z.number()]), z.tuple([z.number(), z.number(), z.number(), z.number(), z.number()])])).optional(), eraseWidth: z.number().optional(), white: z.number().int().min(200).max(254).optional(), blur: z.number().min(0.3).max(10).optional(),
  eraseBoxes: z.array(z.union([z.tuple([z.number(), z.number(), z.number(), z.number()]), z.tuple([z.number(), z.number(), z.number(), z.number(), z.string().regex(/^#[0-9a-f]{6}$/)])])).optional(), crop: z.tuple([z.number(), z.number(), z.number(), z.number()]).optional(),
  drop: z.array(z.string().min(1)).optional(), dropGroups: z.array(z.string().min(1)).optional(), recolor: z.record(z.string(), z.string()).optional(),
  blobs: z.number().int().min(2).max(5).optional(), within: z.tuple([z.number(), z.number(), z.number(), z.number()]).optional(),
  keepAll: z.literal(true).optional(), eraseGray: z.array(z.tuple([z.number(), z.number(), z.number(), z.number()])).optional(), backColor: z.tuple([z.number().int(), z.number().int(), z.number().int()]).optional(),
  keepInk: z.string().regex(/^#[0-9a-f]{6}$/).optional(), inkTolerance: z.number().min(10).max(200).optional(),
  minBlob: z.number().int().min(1).optional(), bridge: z.literal(true).optional(), squeeze: z.tuple([z.number(), z.number()]).optional(), keepLines: z.union([z.literal(true), z.number().gt(0).max(1)]).optional(),
});
const Plate = z.strictObject({
  id: z.string().regex(/^[a-z0-9-]+$/), title: z.string().min(1), en: z.string().min(1), diagram: z.literal("flow").optional(), art: PlateArt.optional(), note: z.string().optional(), points: z.array(z.string().min(1)).optional(),
  view: z.strictObject({ f: vec, u: vec }).optional(), cut: z.strictObject({ normal: vec, point: vec }).optional(),
  hide: z.array(z.string()).optional(), hideElements: z.array(z.string()).optional(), frameTerms: z.array(z.string()).optional(),
  box: z.tuple([vec, vec]).optional(), frame: z.tuple([z.number(), z.number(), z.number(), z.number()]).optional(),
  colors: z.record(z.string(), z.string()).optional(), terms: z.array(z.string()).optional(), labels: z.array(PlateLabel),
}).refine((plate) => plate.diagram || plate.view || plate.art, "平面図には view（描く向き）か art（元の図）か diagram（模式図）が要る")
  .refine((plate) => !plate.art || plate.art.asis || plate.art.background, "元の図（art）には background（背景の色）が要る")
  .refine((plate) => !plate.art || plate.labels.every((label) => typeof label !== "string" && label.px), "元の図（art）のラベルには px（元の図のピクセル）が要る");
const Organ = z.strictObject({
  id: z.string().regex(/^[a-z0-9-]+$/), ja: z.string().min(1), yomi: z.string().regex(/^[ぁ-ゖー]+$/), en: word, about: z.string().min(10),
  units: z.array(z.string()).min(1), with: z.array(z.string()), around: z.array(z.string()).optional(), aroundTitle: z.string().min(1).optional(), box: z.tuple([vec, vec]).optional(), seamless: z.array(z.string()).optional(),
  colors: z.record(z.string(), z.string().regex(/^#[0-9a-f]{6}$/)), colorLabel: z.string().min(1).optional(), colorNote: z.string().min(1).optional(), views: z.array(z.strictObject({ label: z.string().min(1), from: vec })),
  cuts: z.array(OrganCut), plates: z.array(Plate),
  // ほかの臓器の図で、この臓器にも関わる図（臓器の画面の図の帯の終わりに「ほかの臓器の図」として出す。docs/普段使い.md「平面図の探しやすさの見直し」）
  also: z.array(z.string()).optional(),
// box の無い臓器（皮膚）は3Dの形が無く、平面図だけ
}).refine((organ) => (organ.box ? organ.views.length > 0 : organ.plates.length > 0 && !organ.cuts.length), "3Dのある臓器（box）には views が、box の無い臓器には平面図が要る");
const organsParsed = z.strictObject({ organs: z.array(Organ) }).safeParse(JSON.parse(fs.readFileSync(path.join(ROOT, "content/organs.json"), "utf8")));
if (!organsParsed.success) errors.push(`content/organs.json: ${organsParsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join(" / ")}`);
const plateIndexFile = path.join(ROOT, "public/plates/index.json");
const plateIndex = fs.existsSync(plateIndexFile) ? JSON.parse(fs.readFileSync(plateIndexFile, "utf8")) : { plates: {} };
for (const organ of organsParsed.success ? organsParsed.data.organs : []) {
  for (const id of organ.units) if (!unitIds.has(id)) errors.push(`organs.json ${organ.id}: レッスンが無い: ${id}`);
  // レッスンの場面は最初に見つかった臓器になるので、レッスンは1つの臓器にだけ入れる
  for (const other of organsParsed.data.organs.slice(organsParsed.data.organs.indexOf(organ) + 1)) for (const id of organ.units) if (other.units.includes(id)) errors.push(`organs.json: レッスン ${id} が ${organ.id} と ${other.id} の両方にある`);
  const named = [...organ.with, ...(organ.around ?? []), ...Object.keys(organ.colors), ...(organ.seamless ?? []), ...organ.cuts.flatMap((cut) => cut.hide ?? []),
    ...organ.plates.flatMap((plate) => [...(plate.hide ?? []), ...(plate.frameTerms ?? []), ...(plate.terms ?? []), ...Object.keys(plate.colors ?? {}),
      ...plate.labels.flatMap((label) => (typeof label === "string" ? [label] : label.term ? [label.term] : []))])];
  for (const id of named) if (!seen.has(id)) errors.push(`organs.json ${organ.id}: 語が無い: ${id}`);
  for (const plate of organ.plates) {
    if (plate.diagram) continue;
    const entry = plateIndex.plates[plate.id];
    if (!entry) errors.push(`平面図 ${plate.id} が作られていません。node scripts/plates.mjs を実行してください`);
    else if (!fs.existsSync(path.join(ROOT, "public", entry.url))) errors.push(`平面図 ${plate.id} の画像がありません: ${entry.url}`);
    else if ((entry.layers ?? []).some((layer) => !fs.existsSync(path.join(ROOT, "public", layer.url)))) errors.push(`平面図 ${plate.id} の切り替える絵がありません`);
    else for (const label of entry.labels) if (label.term && !seen.has(label.term)) errors.push(`平面図 ${plate.id}: 語が無い: ${label.term}`);
  }
}
// also はほかの臓器の図（自分の図・無い図・重なりは誤り）
for (const organ of organsParsed.success ? organsParsed.data.organs : []) {
  const own = new Set(organ.plates.map((plate) => plate.id));
  const others = new Set(organsParsed.data.organs.filter((other) => other !== organ).flatMap((other) => other.plates.map((plate) => plate.id)));
  for (const id of organ.also ?? []) {
    if (own.has(id)) errors.push(`organs.json ${organ.id}: also の ${id} は自分の図`);
    else if (!others.has(id)) errors.push(`organs.json ${organ.id}: also の図が無い: ${id}`);
  }
  if (new Set(organ.also ?? []).size !== (organ.also ?? []).length) errors.push(`organs.json ${organ.id}: also に同じ図が2つ`);
}
// 平面図の題は「主題（向き）」の形にそろえる（「前から見た心臓」ではなく「心臓（前から）」。一覧で主題が先に読めるように）
for (const organ of organsParsed.success ? organsParsed.data.organs : []) for (const plate of organ.plates) {
  if (/から見た|見る）/.test(plate.title)) errors.push(`平面図 ${plate.id} の題「${plate.title}」: 向きは「主題（前から）」の形で書く`);
}
// 平面図の語（plate）は、その図のラベルにある
const platesById = new Map((organsParsed.success ? organsParsed.data.organs : []).flatMap((organ) => organ.plates.map((plate) => [plate.id, plate])));
for (const term of terms.filter((t) => t.plate)) {
  const plate = platesById.get(term.plate);
  if (!plate) errors.push(`${term.id}: 平面図 ${term.plate} が content/organs.json に無い`);
  else if (!plate.labels.some((label) => (typeof label === "string" ? label : label.term) === term.id)) errors.push(`${term.id}: 平面図 ${term.plate} のラベルに無い`);
}

// 語の棚（docs/学びやすさ.md）: content/shelves.json が今の3D・平面図から作られているか、図のレッスン（語の半分以上が平面図の語か
// 3Dの小さい語）がどれも臓器の図に入るか（学ぶのレッスンの道すじには出さず、臓器の図の中で学ぶので）。初心者コースのレッスンも
const shelvesFile = path.join(ROOT, "content/shelves.json");
if (fs.existsSync(indexFile) && fs.existsSync(path.join(ROOT, "public/plates/index.json"))) {
  const { computeShelves } = await import("./shelves.mjs");
  if (!fs.existsSync(shelvesFile) || JSON.stringify(computeShelves()) !== JSON.stringify(JSON.parse(fs.readFileSync(shelvesFile, "utf8")))) {
    errors.push("content/shelves.json が3D・平面図と合っていません。node scripts/shelves.mjs を実行してください");
  }
}
if (fs.existsSync(shelvesFile) && organsParsed.success) {
  const { small } = JSON.parse(fs.readFileSync(shelvesFile, "utf8"));
  const organList = organsParsed.data.organs;
  const onPlate = (id) => !!seen.get(id)?.plate || id in small;
  const organOfLesson = (lesson) => organList.find((organ) => organ.units.includes(lesson.id))
    ?? organList.find((organ) => lesson.terms.filter((id) => organ.units.includes(seen.get(id)?.unit)).length * 2 >= lesson.terms.length);
  const beginnerLessons = (beginnerParsed.success ? beginnerParsed.data.units : []).map((unit) => ({ id: unit.id, terms: unit.terms.map((item) => item.id) }));
  for (const lesson of [...lessonTerms, ...beginnerLessons]) {
    if (lesson.terms.filter(onPlate).length * 2 >= lesson.terms.length && !organOfLesson(lesson)) {
      errors.push(`図のレッスン ${lesson.id} がどの臓器の図にも入りません（content/organs.json の units に足してください）`);
    }
  }
}

// docs/要確認用語.md
const wikidataFile = path.join(ROOT, "data-raw/wikidata.json");
const wikidata = fs.existsSync(wikidataFile) ? JSON.parse(fs.readFileSync(wikidataFile, "utf8")) : null;
const systemJa = new Map(systems.map((s) => [s.id, s.ja]));
const row = (cells) => `| ${cells.join(" | ")} |`;
const flagged = terms.filter((term) => term.check);
const differs = wikidata
  ? terms.filter((term) => {
    const w = wikidata[term.id];
    return w?.ja && w.ja !== term.ja && !w.jaAliases?.includes(term.ja);
  })
  : [];
const lines = [
  "# 要確認用語",
  "",
  "`npm run validate:content` が自動で作るファイル。手で書きかえない。",
  "教科書（日本解剖学会『解剖学用語 改訂13版』準拠のもの）で確かめ、直すときは content/terms/*.json を書きかえる。確かめ終えた語は `check` を消す。",
  "",
  "## 全体の表記方針",
  "",
  "- 「頚」を使う（頚椎・総頚動脈）。「頸」と書く教科書もある。",
  "- 「殿」を使う（大殿筋）。「臀」は旧表記。",
  "- 同じ名前の骨は（手）（足）を付けて区別している（舟状骨・指骨）。",
  "- 同じ名前の骨の部位は（骨名）を付けて区別している（内側上顆（上腕骨）・茎状突起（橈骨））。",
  "",
  `## 確かめてほしい語（${flagged.length}語）`,
  "",
  row(["日本語", "読み", "英語", "系統", "説明"]),
  row(["---", "---", "---", "---", "---"]),
  ...flagged.map((t) => row([t.ja, t.yomi, t.en, systemJa.get(t.system), t.note])),
  "",
];
if (wikidata) {
  lines.push(
    `## Wikidata と日本語名が違う語（${differs.length}語・参考）`,
    "",
    "Wikidata は誰でも編集できるので正解の基準ではない。表記の揺れ（臀/殿、頸/頚）も含む。",
    "",
    row(["このアプリ", "Wikidata", "英語", "系統"]),
    row(["---", "---", "---", "---"]),
    ...differs.map((t) => row([t.ja, wikidata[t.id].ja, t.en, systemJa.get(t.system)])),
    "",
  );
}
fs.mkdirSync(path.join(ROOT, "docs"), { recursive: true });
fs.writeFileSync(path.join(ROOT, "docs/要確認用語.md"), `${lines.join("\n")}`);

// 標準コースでまとめるレッスン（content/standard-lessons.json。docs/学びやすさ.md の案6）: どのレッスンもあり、1つのまとまりにだけ入る。
// 3Dの場面が崩れないよう、まとめるのは同じ臓器の図のレッスンどうしか、どれも臓器の図に入らない同じ系統のレッスンどうし
// （語が3つ以下のレッスンが標準の道すじに残らないことは tests/standard.test.ts が確かめる）
const standardLessons = z.strictObject({
  about: z.string(),
  merge: z.array(z.strictObject({ units: z.array(z.string()).min(2), title: z.string().min(1).optional() })),
}).safeParse(JSON.parse(fs.readFileSync(path.join(ROOT, "content/standard-lessons.json"), "utf8")));
if (!standardLessons.success) errors.push(`content/standard-lessons.json: ${standardLessons.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join(" / ")}`);
const unitSystem = new Map(terms.map((term) => [term.unit, term.system]));
const unitOrgan = (id) => (organsParsed.success ? organsParsed.data.organs.find((organ) => organ.units.includes(id))?.id : undefined);
const mergedUnits = new Set();
for (const group of standardLessons.success ? standardLessons.data.merge : []) {
  const name = `standard-lessons.json ${group.units[0]}`;
  for (const id of group.units) {
    if (!unitIds.has(id)) errors.push(`${name}: レッスンが無い: ${id}`);
    if (mergedUnits.has(id)) errors.push(`${name}: ${id} が2つのまとまりにある`);
    mergedUnits.add(id);
  }
  const organIds = new Set(group.units.map(unitOrgan));
  const systemIds = new Set(group.units.map((id) => unitSystem.get(id)));
  if (organIds.size > 1) errors.push(`${name}: 臓器の図の違うレッスンをまとめている（${[...organIds].map((id) => id ?? "なし").join("・")}）`);
  else if (!unitOrgan(group.units[0]) && systemIds.size > 1) errors.push(`${name}: 臓器の図に入らない、系統の違うレッスンをまとめている`);
}

const enNotes = spawnSync(process.execPath, [path.join(ROOT, "scripts/en-notes.mjs"), "--check"], { encoding: "utf8" });
if (enNotes.status !== 0) errors.push(`説明の英語が今の表（scripts/en-gloss.txt）と合いません。npm run build:en-notes を実行してください（${(enNotes.stdout + enNotes.stderr).trim()}）`);

const osteology = spawnSync(process.execPath, [path.join(ROOT, "scripts/audit-osteology.mjs"), "--check"], { encoding: "utf8" });
if (osteology.status !== 0) errors.push(`骨学の学習の授業（content/osteology/）: ${(osteology.stdout + osteology.stderr).trim()}`);

// 臨床項目の「新しい医療」と根拠の論文（docs/臨床項目の根拠.md）。論文の書誌は npm run build:clinical-refs で PubMed から作る
const readContent = (name) => JSON.parse(fs.readFileSync(path.join(ROOT, "content", name), "utf8"));
const clinicalTerms = readContent("clinical.json");
const clinicalKindIds = new Set(Object.values(readContent("clinical-kinds.json")));
const pmid = z.string().regex(/^\d{5,8}$/);
const advancesParsed = z.array(z.strictObject({
  id: z.string().regex(/^[a-z0-9-]+$/), terms: z.array(z.string()).min(1).max(3), system: z.string().optional(), title: z.string().min(4).max(40), text: z.string().min(40).max(170).endsWith("。"),
  kind: z.string(), status: z.enum(["jp", "limited", "abroad", "research"]), jp: z.string().min(4).max(100).endsWith("。"), refs: z.array(pmid).min(1),
  jpRef: z.strictObject({ label: z.string().min(1), url: z.url({ protocol: /^https$/ }) }).optional(),
})).safeParse(readContent("clinical-advances.json"));
if (!advancesParsed.success) errors.push(`content/clinical-advances.json: ${advancesParsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join(" / ")}`);
const termIdSet = new Set(terms.map((term) => term.id));
const advanceIds = new Set();
for (const item of advancesParsed.success ? advancesParsed.data : []) {
  if (advanceIds.has(item.id)) errors.push(`clinical-advances.json: ${item.id} が2つある`);
  advanceIds.add(item.id);
  for (const id of item.terms) if (!termIdSet.has(id)) errors.push(`clinical-advances.json ${item.id}: 語が無い: ${id}`);
  if (item.system && !terms.some((term) => term.system === item.system)) errors.push(`clinical-advances.json ${item.id}: 系統が無い: ${item.system}`);
  if (!clinicalKindIds.has(item.kind)) errors.push(`clinical-advances.json ${item.id}: 種類が無い: ${item.kind}`);
}
for (const id of Object.keys(readContent("clinical-sources.json"))) if (!clinicalTerms[id]) errors.push(`clinical-sources.json: 臨床項目の無い語: ${id}`);
const clinicalRefs = spawnSync(process.execPath, [path.join(ROOT, "scripts/clinical-refs.mjs"), "--check"], { encoding: "utf8" });
if (clinicalRefs.status !== 0) errors.push(`臨床項目の論文: ${(clinicalRefs.stdout + clinicalRefs.stderr).trim()}（npm run build:clinical-refs を実行する）`);

if (errors.length) {
  console.error(errors.join("\n"));
  process.exit(1);
}
console.log(`内容OK: ${terms.length}語 / レッスン ${unitIds.size} / 初心者コース ${beginnerCount}語 / 語根 ${rootIds.size} / 語源で単語 ${etymTerms.size}語・${etymLessonIds.size}レッスン / 骨学試験 A${examCounts.cloze ?? 0}・B${examCounts.words ?? 0}・C${examCounts.essays ?? 0}・D${examCounts.drawings ?? 0}・対${examCounts.pairs ?? 0}・並び${examCounts.sequences ?? 0}・目安${examCounts.levels ?? 0} / 要確認 ${flagged.length}語${wikidata ? ` / Wikidataと違う ${differs.length}語` : ""}`);
