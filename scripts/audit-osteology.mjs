// 骨学の学習（#/osteology）の整合の点検。docs/骨学の学習.md・docs/骨学の学習-整合.md
//
//   node scripts/audit-osteology.mjs           骨格系の語の点検の要約を出す（何も書かない）
//   node scripts/audit-osteology.mjs --write   開発用の一覧 docs/骨学の学習-一覧.tsv を書き直す（毎回同じ結果になる）
//   node scripts/audit-osteology.mjs --check   公開している授業（content/osteology/index.json）の参照と正解のデータを確かめる。
//                                              まちがいがあれば終了コード 1（scripts/validate-content.mjs が build のときに呼ぶ）
//
// 読むのは content/ と public/plates/index.json だけで、語・ピン・模型は書きかえない。
// 骨格系の語は 560 本の骨ではない（of のある語は骨の部位、無い語は骨1本・骨の集まり・区分）。入門の語は骨格系の語の一部で、別に数えない。
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (file) => JSON.parse(fs.readFileSync(path.join(ROOT, file), "utf8"));
const args = new Set(process.argv.slice(2));

// 出題・授業で使う向きの名前（src/point-views.ts の VIEW_DIRECTIONS と同じ。テストで一致を確かめる）
export const VIEW_NAMES = ["front", "back", "right", "left", "frontRight", "frontLeft", "backRight", "backLeft", "above", "below"];
// 出題の向き（content/point-views.json）だけに手で決めて使う向き（src/point-views.ts の EXTRA_VIEWS と同じ）
export const EXTRA_VIEW_NAMES = ["palate", "top"];
/** 骨学の学習の見る節で使える向き（src/osteology/types.ts の STEP_VIEWS） */
const STEP_VIEW_NAMES = ["top", "palate", "topBack", "underBack"];

/**
 * 原典や模型と照らして、データだけでは決められなかった所（docs/骨学の学習-整合.md に根拠を書く）。
 * status を上書きし、note を一覧の「問題」に足す
 */
const REVIEWED = {
  "supraspinous-fossa": { status: "利用可", note: "2026-12-16 ピンを肩甲棘の上のくぼみの底へ置き直した（scripts/pins/rules/shoulder.mjs。後ろからの光線2点・半径16mm・向き post+sup）。肩甲棘のピンと球が重ならない。うすい板なのでピンの球は前の面にもかかり、授業 scapula-fossae は面の向きでも判定する。通常の問題は面の向きを見ないので、point-views は back のまま（測り直すと前の面を数えて frontLeft になる）" },
  "spine-of-scapula": { note: "ピンは肩甲棘の内側から肩峰の手前まで（5点・半径8mm）。肩峰は別の語。授業 scapula-basics で背側・右後ろから押せることを画面で確かめた" },
  "glenoid-cavity": { status: "利用可", note: "授業 scapula-basics で右・右前から見えることを画面で確かめた（右後ろからは関節唇の縁しか見えない）" },
  "inferior-angle-of-scapula": { note: "領域（y ≤ 1.204）。授業 scapula-basics で背側・前から押せることを画面で確かめた" },
  "infraspinous-fossa": { note: "肩甲下窩とピンがほぼ同じ所で、面の向きだけが逆（うすい板の表と裏）。授業 scapula-fossae は面の向きでも判定する" },
  "subscapular-fossa": { note: "棘下窩とピンがほぼ同じ所で、面の向きだけが逆。授業 scapula-fossae は面の向きでも判定する" },
  "olecranon-fossa": { note: "前の鈎突窩とうすい骨をはさむので、ピンの球は前の面にもかかる。授業 humerus-lower は面の向きでも判定する" },
  "acetabulum": { note: "ピンの球（半径27mm）が寛骨臼の底をこえて内側の面にもかかる。授業 hip-outer は面の向きでも判定する" },
  "obturator-foramen": { note: "孔なので、ピンの球で光るのは縁の一部だけ。授業 hip-outer では見るだけにして問わない（孔を囲む恥骨と坐骨を光らせる）" },
  "intercondylar-fossa": { note: "後ろ・下から押せる面が狭い（授業の寄せた映し方で 900〜1,100 画素²）。授業 femur-lower では位置→名前で問う" },
};

/** 骨のことば（content/osteology/words.json） */
export const loadWords = () => read("content/osteology/words.json");

/** 骨のことばの検査: 字が重ならず、実例は共通の語でその字で終わる名前、教えるレッスンは目次にある */
export function wordsProblems(words, byId, lessonIds) {
  const out = [];
  const seen = new Set();
  for (const word of words.chars) {
    if (seen.has(word.char)) out.push(`words.json: 字が重複: ${word.char}`);
    seen.add(word.char);
    if (!word.yomi || !word.meaning || !word.en) out.push(`words.json: ${word.char} の読み・意味・英語のどれかが無い`);
    if ((word.instances ?? []).length < 2) out.push(`words.json: ${word.char} の実例が2つより少ない`);
    for (const id of word.instances ?? []) {
      const term = byId.get(id);
      if (!term) out.push(`words.json: ${word.char} の実例の語が無い: ${id}`);
      else if (!term.ja.replace(/（[^）]*）$/, "").endsWith(word.char)) out.push(`words.json: ${word.char} の実例「${term.ja}」がその字で終わらない`);
    }
    if (word.lesson && !lessonIds.has(word.lesson)) out.push(`words.json: ${word.char} のレッスンが目次に無い: ${word.lesson}`);
  }
  return out;
}

export function loadData() {
  const systems = read("content/systems.json");
  const systemList = Array.isArray(systems) ? systems : systems.systems;
  const terms = [];
  for (const system of systemList) {
    const file = `content/terms/${system.id}.json`;
    if (!fs.existsSync(path.join(ROOT, file))) continue;
    for (const unit of read(file).units) for (const term of unit.terms) terms.push({ ...term, system: system.id, unit: unit.id });
  }
  const beginner = read("content/beginner.json");
  const beginnerUnit = new Map();
  for (const unit of beginner.units) for (const term of unit.terms) if (!beginnerUnit.has(term.id)) beginnerUnit.set(term.id, unit.id);
  const pins = read("content/pins.json");
  const views = read("content/point-views.json").views;
  const shelves = read("content/shelves.json");
  const platesFile = path.join(ROOT, "public/plates/index.json");
  const plates = fs.existsSync(platesFile) ? JSON.parse(fs.readFileSync(platesFile, "utf8")).plates : {};
  const onPlates = new Map();
  for (const [plateId, plate] of Object.entries(plates)) for (const label of plate.labels ?? []) if (label.term && !onPlates.has(label.term)) onPlates.set(label.term, plateId);
  const index = read("content/osteology/index.json");
  const lessons = index.lessons.map((entry) => {
    const file = `content/osteology/${entry.file}.json`;
    return { entry, lesson: fs.existsSync(path.join(ROOT, file)) ? read(file) : null, file };
  });
  // 3Dの部品のある語（全身をめぐるレッスンは、骨の語の部品で光らせて判定する）
  const modelFile = path.join(ROOT, "public/models/index.json");
  const modelEntries = fs.existsSync(modelFile) ? Object.entries(JSON.parse(fs.readFileSync(modelFile, "utf8")).terms).filter(([, t]) => t.elements?.length) : null;
  const modelTerms = modelEntries ? new Set(modelEntries.map(([id]) => id)) : null;
  // 語ごとの3Dの部品（骨1本を見せる問題の骨が正解の集まりに入るか・構成する骨を問うかを数える）
  const modelElements = modelEntries ? new Map(modelEntries.map(([id, t]) => [id, t.elements])) : null;
  const guideFile = read("content/osteology/bone-guide.json");
  const guide = guideFile.bones;
  return { terms, beginnerUnit, pins, views, shelves, onPlates, lessons, regions: index.regions, words: loadWords(), guide, guideGroups: guideFile.groups, modelTerms, modelElements };
}

/** 名前の終わりの字から見た形（ピンの形より名前を優先する: 孔・管は通路、窩・面は面、線・縁・稜は線） */
function shapeOf(term, pin) {
  if (term.figure || term.region || term.plate) return "図";
  if (!term.of) return term.parts ? "骨全体" : "文章のみ";
  if (!pin) return "文章のみ";
  const name = term.ja.replace(/（[^）]*）$/, "");
  if (term.passes || /(孔|管|裂|口|門|切痕)$/.test(name)) return "通路";
  if (/(窩|面|溝|陥凹|圧痕|小窩|窩洞)$/.test(name)) return "面";
  if (/(線|縁|稜|棘|堤)$/.test(name)) return "線";
  if (/(角|端|頭|突起|結節|隆起|顆|粗面|棘突起)$/.test(name)) return "点";
  if (pin.at.length >= 3) return "線";
  if (pin.region || pin.r >= 0.02) return "面";
  return "点";
}

/** 1語の点検。status は 利用可／要視点調整／要原典確認／代替図が必要／対象外 */
function auditTerm(term, data, lessonOf) {
  const pin = data.pins[term.id];
  const problems = [];
  const small = data.shelves.small?.[term.id];
  const plate = data.onPlates.get(term.id) ?? data.shelves.seePlate?.[term.id] ?? "";
  const shape = shapeOf(term, pin);
  let status = "利用可";
  if (!term.of && !term.parts) status = "対象外";
  else if (term.of && !pin) {
    status = plate ? "代替図が必要" : "要原典確認";
    problems.push("部位の語だがピンが無い");
  } else if (small) {
    status = "代替図が必要";
    problems.push(`3Dの形が小さい（${small}mm）`);
  } else if (term.of && !Object.hasOwn(data.views, term.id)) {
    status = "要視点調整";
    problems.push("見える向きを測っていない（ふつうの向きで映す）");
  }
  if (pin) {
    const left = pin.at.filter((p) => p[0] > 0.01); // 正中の部位（岬角など）は 1cm まで許す
    if (left.length) problems.push(`ピンが左側にある（${left.length}点）`);
  }
  const review = REVIEWED[term.id];
  if (review?.status) status = review.status;
  if (review?.note) problems.push(review.note);
  const lessons = lessonOf.get(term.id) ?? [];
  const teach = lessons.length ? lessons.map((l) => l.how).join("・") : "";
  return {
    termId: term.id,
    正式名: term.ja,
    読み: term.yomi,
    英語: term.en,
    元unit: term.unit,
    入門unit: data.beginnerUnit.get(term.id) ?? "",
    難易度: term.level,
    of: term.of ?? "",
    parts: term.parts ? term.parts.length : "",
    ピン: pin ? `${pin.at.length}点 r${Math.round(pin.r * 1000)}mm` : "",
    領域: pin?.region ? "あり" : "",
    推奨視点: data.views[term.id] ?? "",
    代替図: plate,
    対応レッスン: lessons.map((l) => l.id).join(" "),
    教え方: teach || shape,
    問題: problems.join(" / "),
    確認状態: status,
  };
}

/** 授業の参照と正解のデータ（src/osteology/catalog.ts の lessonProblems と同じ決まり） */
export function lessonProblems(lesson, byId, pins, words = new Set(loadWords().chars.map((w) => w.char)), modelTerms = null, modelElements = null) {
  const out = [];
  const known = (id) => byId.has(id);
  const views = new Set(VIEW_NAMES);
  const shows = (check) => showProblems(check, byId, modelElements);
  // 見せる骨（boneId と、ことば・見分けるのレッスンの bones）
  const bones = [lesson.boneId, ...(lesson.bones ?? [])];
  const boneOf = (id) => byId.get(id)?.of ?? id;
  if (!["bone", "words", "compare", "tour", undefined].includes(lesson.kind)) out.push(`種類の名前が無い: ${lesson.kind}`);
  const tour = lesson.kind === "tour";
  // 全身をめぐるレッスンで3Dに出す語（色分け・目印・寄せる語）は、3Dの部品がある
  const drawn = (id) => !modelTerms || modelTerms.has(id);
  if (lesson.bones && tour) out.push("bones は、全身をめぐるレッスンには書かない（骨の語なら何でも見せられる）");
  // 目印を見せる骨（問題に bone があればその骨。src/osteology/catalog.ts の targetBone と同じ）
  const targetBone = (id) => lesson.checks.find((c) => c.targetId === id)?.bone ?? boneOf(id);
  // 見せる骨と目印の骨の3Dの部品が重なる（第3腰椎と腰椎、頭蓋と側頭骨）
  const overlaps = (shown, own) => !modelElements || (modelElements.get(shown) ?? []).some((e) => (modelElements.get(own) ?? []).includes(e));
  for (const id of bones) if (!known(id) || byId.get(id).of) out.push(`骨の語が無い: ${id}`);
  for (const id of [...lesson.targetIds, ...lesson.contextIds]) if (!known(id)) out.push(`語が無い: ${id}`);
  for (const id of lesson.targetIds) {
    if (!known(id)) continue;
    const term = byId.get(id);
    // 全身をめぐるレッスンの目印は骨1本・骨の集まり（3Dの部品で光らせ、タップを判定する）
    if (tour) {
      if (term.of) out.push(`${id}: 全身をめぐるレッスンの目印は骨の語（部位ではない）`);
      if (!drawn(id)) out.push(`${id}: 3Dの部品が無い`);
      continue;
    }
    if (term.of ? !bones.includes(targetBone(id)) : !bones.includes(id)) out.push(`${id} は ${bones.join("・")} の部位ではない`);
    else if (term.of && !pins[id]) out.push(`${id} にピンが無い`);
    // 骨1本の目印（見分けるの「橈骨」）は、光らせて名前を選ぶ問題だけ（骨1本にはピンが無い）
    if (!term.of && lesson.checks.some((c) => c.targetId === id && c.kind === "point")) out.push(`${id}: 骨1本の目印は名前を選ぶ問題だけ`);
  }
  // 節で教える語（目印の節・実例への切りかえ・名前を分ける節の名前・見くらべる2つ）
  const taught = (step) => [
    ...(step.targetId ? [step.targetId] : []),
    ...(step.kind === "word" ? Object.values(step.forms).map((f) => f.termId) : []),
    ...(step.kind === "compare" ? step.pair.map((side) => side.termId) : []),
    ...(step.alt ?? []).flatMap((a) => (a.termId ? [a.termId] : [])),
    ...(step.names ?? []),
  ];
  const steps = new Set();
  for (const step of lesson.steps) {
    if (steps.has(step.id)) out.push(`節の ID が重複: ${step.id}`);
    steps.add(step.id);
    // 節の中で切りかえる別の向き（見る節の alt・問いの節の compare）
    const alts = step.kind === "question" ? step.compare ?? [] : step.alt ?? [];
    const sides = step.kind === "compare" ? step.pair : [];
    const forms = step.kind === "word" ? Object.values(step.forms) : [];
    const stepViews = [step.view, ...(step.kind === "orient" ? [step.askView, ...step.options.map((o) => o.view)] : []), ...[...alts, ...sides, ...forms].map((a) => a.view).filter(Boolean)];
    // 見る節・切りかえは真上・真下から（src/osteology/types.ts の STEP_VIEWS）も使える。問題の向きは VIEW_NAMES だけ（look のあるレッスンは STEP_VIEWS も）
    for (const view of stepViews) if (!views.has(view) && !STEP_VIEW_NAMES.includes(view)) out.push(`${step.id}: 向きの名前が無い: ${view}`);
    for (const frame of [step.frame, ...alts.map((a) => a.frame)]) if (frame && !["body", "upper", "arms"].includes(frame)) out.push(`${step.id}: 映す広さの名前が無い: ${frame}`);
    for (const id of [...(step.focus ?? []), ...alts.flatMap((a) => a.focus ?? [])]) if (!known(id) || !drawn(id)) out.push(`${step.id}: 寄せる語が無い（3Dの部品が無い）: ${id}`);
    if (step.names) {
      // 骨を切った節（長骨の中）は、切り口に見せる語の凡例（色分けはせず語の色のまま）
      if (!tour && !step.cut) out.push(`${step.id}: 色分け（names）は全身をめぐるレッスンと、骨を切った節だけ`);
      if (step.cut) for (const id of step.names) if (!step.cut.show.includes(id)) out.push(`${step.id}: 凡例の語が切り口に見せる語に無い: ${id}`);
      if (step.names.length > 8) out.push(`${step.id}: 色分けは8つまで`);
      if (new Set(step.names).size !== step.names.length) out.push(`${step.id}: 色分けの語が重複`);
      for (const id of step.names) {
        if (![...lesson.targetIds, ...lesson.contextIds].includes(id)) out.push(`${step.id}: 色分けの語が目印・手がかりの語に無い: ${id}`);
        if (!drawn(id)) out.push(`${step.id}: 色分けの語に3Dの部品が無い: ${id}`);
      }
    }
    for (const id of [...(step.glow ?? []), ...alts.flatMap((a) => a.glow ?? [])]) if (!known(id)) out.push(`${step.id}: 光らせる語が無い: ${id}`);
    // 骨を切る面（長骨の中）: この骨だけの範囲で。面の向きは長さ 1、切り口に見せる語は3Dの部品を持つ語（src/osteology/catalog.ts の cutProblems と同じ）
    for (const { cut, scope } of [{ cut: step.cut, scope: step.scope }, ...alts.map((a) => ({ cut: a.cut, scope: a.scope ?? step.scope }))]) {
      if (!cut) continue;
      if (scope !== "single") out.push(`${step.id}: 骨を切るのは「この骨だけ」の範囲だけ`);
      if (Math.abs(Math.hypot(...cut.normal) - 1) > 0.01) out.push(`${step.id}: 切る面の向きの長さが 1 でない`);
      if (!cut.show?.length) out.push(`${step.id}: 切り口に見せる語が無い`);
      for (const id of cut.show ?? []) if (!known(id) || byId.get(id).of || !drawn(id)) out.push(`${step.id}: 切り口に見せる語が無い（3Dの部品が無い）: ${id}`);
    }
    if (step.targetId && !known(step.targetId)) out.push(`${step.id}: 語が無い: ${step.targetId}`);
    for (const id of step.words ?? []) if (!known(id)) out.push(`${step.id}: 言葉の語が無い: ${id}`);
    for (const id of [...(step.closeUp ?? []), ...[...alts, ...sides].flatMap((a) => a.closeUp ?? [])]) if (!pins[id]) out.push(`${step.id}: 寄せる語にピンが無い: ${id}`);
    // 全身をめぐるレッスンは、骨の語なら何でも取り出して見せられる（3Dの部品がある骨）
    for (const bone of [step.bone, ...[...alts, ...sides].map((a) => a.bone)]) {
      if (!bone) continue;
      // 前回の1問（q-before）は、前のレッスンの骨を見せられる
      if (tour || (step.kind === "question" && step.id === "q-before") ? !known(bone) || byId.get(bone).of || !drawn(bone) : !bones.includes(bone)) out.push(`${step.id}: 見せる骨が授業の骨に無い: ${bone}`);
    }
    for (const id of taught(step)) if (!known(id)) out.push(`${step.id}: 語が無い: ${id}`);
    if (step.char && !words.has(step.char)) out.push(`${step.id}: ことばの字が無い: ${step.char}`);
    if (step.kind === "word") {
      // 字を入れかえてできる名前がみな forms にあり、その語の名前と同じ
      let names = [""];
      for (const part of step.parts ?? []) names = names.flatMap((head) => part.choices.map((c) => head + c.text));
      if (!step.parts?.length) out.push(`${step.id}: 字が無い`);
      for (const name of names) {
        const form = step.forms[name];
        if (!form) out.push(`${step.id}: 「${name}」の語が forms に無い`);
        else if (known(form.termId) && byId.get(form.termId).ja.replace(/（[^）]*）$/, "") !== name) out.push(`${step.id}: 「${name}」の語の名前が違う: ${form.termId}`);
      }
      for (const name of Object.keys(step.forms)) if (!names.includes(name)) out.push(`${step.id}: forms の「${name}」は字の組み合わせにない`);
      for (const choice of step.parts.flatMap((p) => p.choices)) {
        if (!choice.meaning) out.push(`${step.id}: 「${choice.text}」の意味が無い`);
        for (const id of choice.glow ?? []) if (!known(id)) out.push(`${step.id}: 光らせる語が無い: ${id}`);
      }
    }
    if (step.kind === "compare") {
      if (step.pair?.length !== 2 || step.pair[0].termId === step.pair[1].termId) out.push(`${step.id}: 見くらべる2つが無い`);
      if (!step.common || !step.clues?.length || step.clues.length > 2) out.push(`${step.id}: 共通点1つと見分ける手がかり1〜2つ`);
      for (const side of step.pair ?? []) {
        if (!side.cue) out.push(`${step.id}: ${side.termId} の説明が無い`);
        for (const id of side.glow ?? []) if (!known(id)) out.push(`${step.id}: 光らせる語が無い: ${id}`);
        if (step.scope === "single" && !bones.includes(side.bone ?? boneOf(side.termId))) out.push(`${step.id}: ${side.termId} の骨が授業の骨に無い`);
      }
    }
    if (step.side && step.side !== "right") out.push(`${step.id}: side は right だけ`);
    if (step.kind === "question") {
      // タップか選ぶかのどちらか1つ。選ぶなら正解がちょうど1つ。タップは骨の語
      if (!!step.tap === !!step.options) out.push(`${step.id}: タップ（tap）か選択肢（options）のどちらか1つにする`);
      if (step.tap?.side && step.tap.side !== "right") out.push(`${step.id}: タップの side は right だけ（どちら側でもよいなら書かない）`);
      if (step.tap && known(step.tap.termId) && !drawn(step.tap.termId)) out.push(`${step.id}: タップで答える骨に3Dの部品が無い: ${step.tap.termId}`);
      if (step.tap && (!known(step.tap.termId) || byId.get(step.tap.termId).of)) out.push(`${step.id}: タップで答える骨の語が無い: ${step.tap.termId}`);
      if (step.options) {
        if (step.options.filter((o) => o.id === step.answer).length !== 1) out.push(`${step.id}: 選択肢に正解がちょうど1つ無い`);
        if (new Set(step.options.map((o) => o.id)).size !== step.options.length) out.push(`${step.id}: 選択肢が重複`);
      }
      if (!step.question || !step.why || !step.wrong || !step.label) out.push(`${step.id}: 問い・根拠・まちがいの説明・名前のどれかが無い`);
    }
    // 目印の節は授業の目印か、手がかりの語（閉鎖孔のように、光らせて問う確認の問題に向かない所）
    if (step.kind === "landmark" && ![...lesson.targetIds, ...lesson.contextIds].includes(step.targetId)) out.push(`${step.id}: 目印の節の語が授業の目印・手がかりの語に無い: ${step.targetId}`);
    if (step.overlay && !known(step.overlay.termId)) out.push(`${step.id}: 重ねる語が無い: ${step.overlay.termId}`);
    if (step.kind === "orient" && !step.options.some((o) => o.id === step.answer)) out.push(`${step.id}: 答えが選択肢に無い`);
    if (step.kind === "recall") for (const id of step.checks) if (!lesson.checks.some((c) => c.id === id)) out.push(`${step.id}: 問題が無い: ${id}`);
  }
  // じゃまな所を外して見せる（頭蓋冠・下顎骨。src/osteology/catalog.ts の lookProblems と同じ）
  for (const [where, look] of [["look", lesson.look], ...lesson.steps.map((s) => [s.id, s.look])]) {
    if (!look) continue;
    if (!look.cut && !look.hide?.length) out.push(`${where}: 外す所（cut・hide）が無い`);
    if (look.cut && Math.abs(Math.hypot(...look.cut.normal) - 1) > 0.01) out.push(`${where}: 切る面の向きの長さが 1 でない`);
    for (const id of [look.bone, ...(look.hide ?? [])]) if (!known(id) || byId.get(id).of || !drawn(id)) out.push(`${where}: 骨の語が無い（3Dの部品が無い）: ${id}`);
  }
  // 関節のレッスンで一緒に見せる語（相手の骨・靱帯）は、3Dの部品がある語
  for (const [where, ids] of [["together", lesson.together], ...lesson.steps.map((s) => [s.id, s.together])]) for (const id of ids ?? []) {
    if (!known(id) || byId.get(id).of || !drawn(id)) out.push(`${where}: 一緒に見せる語が無い（3Dの部品が無い）: ${id}`);
  }
  // 「この骨だけ」で見せる節・問いで光らせる語は、見せている骨か、一緒に見せる語の部品にある（外果を問うのに脛骨だけを見せない）
  for (const step of lesson.steps) {
    if (step.scope !== "single" || !["landmark", "question"].includes(step.kind)) continue;
    const main = step.bone ?? lesson.boneId;
    const shownIds = [main, ...(step.together ?? (main === lesson.boneId ? lesson.together ?? [] : [])), ...(step.overlay ? [step.overlay] : []), ...(step.cut?.show ?? [])];
    for (const id of [...(step.glow ?? []), ...(step.tap ? [step.tap.termId] : [])]) if (known(id) && !shownIds.some((shown) => overlaps(shown, id) || overlaps(shown, boneOf(id)))) out.push(`${step.id}: 光らせる語が、見せる骨に無い: ${id}（${main}）`);
  }
  if (lesson.look && !bones.includes(lesson.look.bone)) out.push(`look: 見せる骨が授業の骨に無い: ${lesson.look.bone}`);
  if (!lesson.steps.some((s) => s.kind === "wrap")) out.push("まとめの節が無い");
  // はじめの一歩: 全身をめぐるレッスンの形。さわること・覚え方は、書くなら空にしない（docs/骨学の教え方.md）
  if (lesson.starter && !tour) out.push("はじめの一歩は全身をめぐるレッスンの形（kind: tour）で書く");
  if (lesson.meet && !tour) out.push("骨に出会うレッスンは全身をめぐるレッスンの形（kind: tour）で書く");
  for (const step of lesson.steps) for (const key of ["touch", "memo"]) if (step[key] !== undefined && !String(step[key]).trim()) out.push(`${step.id}: ${key} が空`);
  // 初めての骨学: 目印・確認の問題を持たず、問いの節で向きの言葉を確かめる
  if (lesson.primer && (lesson.targetIds.length || lesson.checks.length)) out.push("初めての骨学に目印・確認の問題がある");
  if (lesson.primer && !lesson.steps.some((s) => s.kind === "question")) out.push("初めての骨学に問いの節が無い");
  if (!lesson.primer && !lesson.targetIds.length) out.push("目印が無い（初めての骨学でなければ目印を2〜4つ）");
  // 目印ごとに見る節と確認の問題が1つずつある（教えていない語を問わない・問わない目印を作らない）
  // 骨のレッスンは目印の節、ことば・見分けるのレッスンは実例・名前を分ける節・見くらべる節のどれかで教える
  for (const id of lesson.targetIds) {
    const teaches = lesson.kind === "words" || lesson.kind === "compare" || tour ? (s) => taught(s).includes(id) : (s) => s.kind === "landmark" && s.targetId === id;
    if (!lesson.steps.some(teaches)) out.push(`${id}: 目印を見る節が無い`);
    if (!lesson.checks.some((c) => c.targetId === id)) out.push(`${id}: 確認の問題が無い`);
  }
  const checks = new Set();
  for (const check of lesson.checks) {
    if (checks.has(check.id)) out.push(`問題の ID が重複: ${check.id}`);
    checks.add(check.id);
    if (!lesson.targetIds.includes(check.targetId)) out.push(`${check.id}: 対象が授業の目印に無い: ${check.targetId}`);
    for (const view of [check.view, ...(check.practiceViews ?? [])]) if (!views.has(view) && !(lesson.look && STEP_VIEW_NAMES.includes(view))) out.push(`${check.id}: 向きの名前が無い: ${view}`);
    if (!check.practiceViews?.length) out.push(`${check.id}: 別の角度（practiceViews）が無い`);
    for (const id of check.closeUp ?? []) if (!pins[id]) out.push(`${check.id}: 寄せる語にピンが無い: ${id}`);
    if (check.facing && !pins[check.targetId]?.n) out.push(`${check.id}: 面の向きで判定するが、ピンに向きが無い`);
    // 寄せる語に正解だけを入れると、映った所で答えが分かる
    if (check.kind === "point" && check.closeUp?.length === 1 && check.closeUp[0] === check.targetId) out.push(`${check.id}: 寄せる語が正解だけ（答えが分かる）`);
    if (!check.hint || !check.feedback || !check.generic) out.push(`${check.id}: ヒント・正解の根拠・まちがいの説明のどれかが無い`);
    if (!["point", "locate", "ja2en", "en2ja"].includes(check.kind)) out.push(`${check.id}: 問題の種類の名前が無い: ${check.kind}`);
    if (check.bone && (tour || !bones.includes(check.bone))) out.push(`${check.id}: 見せる骨が授業の骨に無い: ${check.bone}`);
    else if (check.bone && !overlaps(check.bone, boneOf(check.targetId))) out.push(`${check.id}: 見せる骨 ${check.bone} に、目印の骨 ${boneOf(check.targetId)} の部品が無い`);
    out.push(...shows(check));
    if (check.lang && (check.lang !== "en" || (check.kind !== "point" && check.kind !== "locate"))) out.push(`${check.id}: lang は en で、名前→位置・位置→名前だけ`);
    if ((check.scope || check.focus || check.side) && !tour) out.push(`${check.id}: 問題の範囲（scope・focus・side）は全身をめぐるレッスンだけ`);
    for (const id of check.focus ?? []) if (!known(id) || !drawn(id)) out.push(`${check.id}: 寄せる語が無い（3Dの部品が無い）: ${id}`);
    if (check.kind !== "point") {
      const choices = check.choices ?? [];
      if (choices.filter((id) => id === check.targetId).length !== 1) out.push(`${check.id}: 選択肢に正解がちょうど1つ無い`);
      if (new Set(choices).size !== choices.length) out.push(`${check.id}: 選択肢が重複`);
      for (const id of choices) if (!known(id)) out.push(`${check.id}: 選択肢の語が無い: ${id}`);
    }
    for (const id of Object.keys(check.confusions ?? {})) {
      if (id === check.targetId) out.push(`${check.id}: 正解をまちがいの説明に入れている`);
      // 選択肢の語なら、骨1本（橈骨と尺骨）の説明も書ける
      else if (check.choices?.includes(id)) continue;
      else if (tour ? !known(id) : check.bone || lesson.bones ? !byId.get(id)?.of || !bones.some((b) => b === byId.get(id).of || overlaps(b, byId.get(id).of)) : byId.get(id)?.of !== boneOf(check.targetId)) out.push(`${check.id}: まちがいの説明の語が同じ骨の部位ではない: ${id}`);
    }
  }
  // 切りかえで薄くする語
  for (const step of lesson.steps) for (const alt of step.alt ?? []) for (const id of alt.fade ?? []) if (!known(id) || !drawn(id)) out.push(`${step.id}: 薄くする語が無い（3Dの部品が無い）: ${id}`);
  if (lesson.practiceBank) out.push(...bankProblems(lesson, known, drawn, views, shows));
  // 先の節へとぶボタン（skipTo）・全範囲から復習（range）。src/osteology/catalog.ts の skipProblems と同じ
  const stepIds = lesson.steps.map((step) => step.id);
  for (const [i, step] of lesson.steps.entries()) {
    if (!step.skipTo) continue;
    if (!step.skipTo.label) out.push(`${step.id}: とぶボタンの名前が無い`);
    if (stepIds.indexOf(step.skipTo.to) <= i) out.push(`${step.id}: とぶ先がこの節より後の節に無い: ${step.skipTo.to}`);
  }
  for (const step of lesson.steps) for (const link of step.links ?? []) {
    if (!link.label || !/^#\/(organs\/[a-z0-9-]+\/[a-z0-9-]+|motions\/[a-z0-9-]+)$/.test(link.href)) out.push(`${step.id}: 開く先の名前が無いか、アドレスの形がちがう: ${link.href}`);
  }
  if (lesson.range && (lesson.kind !== "tour" || !lesson.range.title || !(lesson.range.size >= 1 && lesson.range.size <= 5))) out.push("全範囲から復習は全身をめぐるレッスンだけで、title と1〜5の size");
  return out;
}

/** 節で教える語（目印の節・色分けの骨・名前を分ける節・見くらべる2つ・切りかえた先の実例。src/osteology/catalog.ts の stepTargets と同じ） */
const stepTaught = (step) => [
  ...(step.targetId ? [step.targetId] : []),
  ...(step.names ?? []),
  ...Object.values(step.forms ?? {}).map((form) => form.termId),
  ...(step.pair ?? []).map((side) => side.termId),
  ...(step.alt ?? []).flatMap((alt) => (alt.termId ? [alt.termId] : [])),
];

/** 目印を見せてから、この数の画面までに問う（docs/骨学の教え方.md） */
const ASK_WITHIN = 3;

/**
 * 理解を深めるのレッスン（目印・骨のつくりとつながり・骨のことば・骨を見分ける）の、問いの順の決まり（docs/骨学の教え方.md。2026-12-25）。lessons は目次の順の { entry, lesson }
 * - 先頭は前回の1問（q-before）で、答えは目次で1つ前のレッスンで教えた語（ことばのレッスンなら、その字でもよい）
 * - どの目印も、見せてから3画面以内に、その名前（字の札のある節は、その字でもよい）を答えにする問いか、思い出す節がある。
 *   名前を分ける節・見くらべる節は、見せた名前のどれか1つを問う
 * - 問いの選択肢・確認の問題の選択肢に、まだ教えていない語を出さない。目印のレッスンは、まちがいの説明にも出さない
 *   （ことば・見分けるは、名前を知らない所を押したときに「そこは坐骨結節（…）です」と言う）
 */
export function orderProblems(lessons, byId) {
  const out = [];
  const known = new Set();
  let previous = null;
  for (const { entry, lesson } of lessons) {
    if (!lesson) continue;
    const deepen = lesson.kind !== "tour" && entry.region !== "intro";
    const bone = deepen && !lesson.primer && (lesson.kind ?? "bone") === "bone";
    if (deepen) {
      const first = lesson.steps[0];
      const taught = new Set((previous?.steps ?? []).flatMap((step) => [...stepTaught(step), ...(step.char ? [step.char] : [])]));
      if (first?.kind !== "question" || first.id !== "q-before") out.push(`${entry.id}: 前回の1問（q-before）で始まっていない`);
      else if (!taught.has(first.answer)) out.push(`${entry.id}: 前回の1問の答えが、前のレッスンで教えたものでない: ${first.answer}`);
    }
    for (const [i, step] of lesson.steps.entries()) {
      if (deepen && step.kind === "question") {
        for (const option of step.options ?? []) if (byId.has(option.id) && !known.has(option.id)) out.push(`${entry.id}: ${step.id}: まだ教えていない語が選択肢にある: ${option.id}`);
      }
      for (const id of stepTaught(step)) known.add(id);
      if (deepen && ["landmark", "word", "compare"].includes(step.kind)) {
        const own = step.kind === "landmark" ? [step.targetId] : stepTaught(step);
        const asks = (next) => own.includes(next.answer) || (next.tap && own.includes(next.tap.termId)) || (step.char && next.options?.some((option) => option.id === next.answer && option.label.startsWith(step.char)));
        const asked = lesson.steps.slice(i + 1, i + 1 + ASK_WITHIN).some((next) => next.kind === "recall" || (next.kind === "question" && asks(next)));
        if (!asked) out.push(`${entry.id}: ${step.id}: 見せてから${ASK_WITHIN}画面以内に、その名前を問う節が無い`);
      }
    }
    if (deepen) for (const check of lesson.checks) {
      for (const id of new Set([...(check.choices ?? []), ...(bone ? Object.keys(check.confusions ?? {}) : [])])) if (!known.has(id)) out.push(`${entry.id}: ${check.id}: まだ教えていない語が選択肢か、まちがいの説明にある: ${id}`);
    }
    previous = lesson;
  }
  return out;
}

/** 骨1本を見せて種類を選ぶ（specimen）・周りを薄くする（seeThrough）の決まり（src/osteology/catalog.ts の showProblems と同じ。部品の包含はここだけ） */
function showProblems(check, byId, modelElements) {
  const out = [];
  if ((check.specimen || check.seeThrough) && check.kind !== "locate") out.push(`${check.id}: specimen・seeThrough は模型→名前（locate）だけ`);
  if (check.specimen) {
    if (!byId.has(check.specimen) || byId.get(check.specimen).of) out.push(`${check.id}: 見せる骨の語が無い: ${check.specimen}`);
    if (!check.prompt) out.push(`${check.id}: 骨1本を見せる問題に問い（prompt）が無い`);
    const own = modelElements?.get(check.specimen);
    const target = new Set(modelElements?.get(check.targetId) ?? []);
    if (modelElements && (!own?.length || !own.every((e) => target.has(e)))) out.push(`${check.id}: 見せる骨 ${check.specimen} が正解 ${check.targetId} の部品に入っていない`);
  }
  return out;
}

/**
 * 追加練習の問題集（src/osteology/catalog.ts の bankProblems と同じ）。語は授業で教えた語（節の names・目印・名前を分ける節・見くらべる2つ・切りかえの実例）で、
 * 3Dの部品があり、名前→模型と模型→名前の両方がある。英語の問題は入れない。1回は1〜5問
 */
function bankProblems(lesson, known, drawn, views, shows) {
  const bank = lesson.practiceBank;
  const out = [];
  const taught = new Set(lesson.targetIds);
  for (const step of lesson.steps) {
    if (step.targetId) taught.add(step.targetId);
    for (const id of step.names ?? []) taught.add(id);
    for (const form of Object.values(step.forms ?? {})) taught.add(form.termId);
    for (const side of step.pair ?? []) taught.add(side.termId);
    for (const alt of step.alt ?? []) if (alt.termId) taught.add(alt.termId);
  }
  const ids = new Set(lesson.checks.map((c) => c.id));
  if (!bank.id || !bank.title || !bank.goal) out.push("練習の問題集に id・title・goal が無い");
  if (!(bank.size >= 1 && bank.size <= 5)) out.push("練習の問題集の size は1〜5");
  for (const id of bank.terms) {
    if (!known(id) || !drawn(id)) out.push(`練習の語が無い（3Dの部品が無い）: ${id}`);
    if (!taught.has(id)) out.push(`練習の語は授業で教えた語だけ: ${id}`);
    const kinds = new Set(bank.checks.filter((c) => c.targetId === id).map((c) => c.kind));
    // 押せない語（tapless に理由を書いた語）は模型→名前だけ
    if (bank.tapless?.[id]) {
      if (kinds.has("point")) out.push(`押さない語に名前→模型がある: ${id}`);
      if (!kinds.has("locate")) out.push(`練習の語に模型→名前が無い: ${id}`);
    } else if (!kinds.has("point") || !kinds.has("locate")) out.push(`練習の語に名前→模型と模型→名前の両方が無い: ${id}`);
  }
  for (const [id, why] of Object.entries(bank.tapless ?? {})) {
    if (!bank.terms.includes(id)) out.push(`押さない理由の語が練習の語に無い: ${id}`);
    if (!why) out.push(`押さない理由が無い: ${id}`);
  }
  for (const check of bank.checks) {
    if (ids.has(check.id)) out.push(`練習の問題の ID が重複: ${check.id}`);
    ids.add(check.id);
    if (!bank.terms.includes(check.targetId)) out.push(`${check.id}: 対象が練習の語に無い: ${check.targetId}`);
    if (check.kind !== "point" && check.kind !== "locate") out.push(`${check.id}: 練習は名前→模型か模型→名前だけ`);
    if (check.lang) out.push(`${check.id}: 練習に英語の問題は入れない`);
    if (!check.practiceViews?.length) out.push(`${check.id}: 別の向き（practiceViews）が無い`);
    for (const view of [check.view, ...(check.practiceViews ?? [])]) if (!views.has(view)) out.push(`${check.id}: 向きの名前が無い: ${view}`);
    if (!check.hint || !check.feedback || !check.generic) out.push(`${check.id}: ヒント・正解の根拠・まちがいの説明のどれかが無い`);
    out.push(...shows(check));
    if (check.kind === "locate") {
      const choices = check.choices ?? [];
      if (choices.filter((id) => id === check.targetId).length !== 1) out.push(`${check.id}: 選択肢に正解がちょうど1つ無い`);
      if (new Set(choices).size !== choices.length) out.push(`${check.id}: 選択肢が重複`);
      for (const id of choices) if (!known(id)) out.push(`${check.id}: 選択肢の語が無い: ${id}`);
    }
    for (const id of Object.keys(check.confusions ?? {})) {
      if (id === check.targetId || !known(id)) out.push(`${check.id}: まちがいの説明の語がおかしい: ${id}`);
      else if (check.kind === "locate" && !check.choices?.includes(id)) out.push(`${check.id}: まちがいの説明の語が選択肢に無い: ${id}`);
    }
  }
  return out;
}

export function audit(data = loadData()) {
  const errors = [];
  const findings = [];
  // 教え方の穴（まちがいではない。docs/骨学の学習.md「答え合わせのあと」）: 選択式の誤答で個別の説明が無い組と、全身めぐりで正解として問わない語
  // unasked は変更前と同じ数え方（初回の確認 checks だけ）。ways はその語を、追加の練習で問うか・構成する骨を問うか・まだ問わないか
  const gaps = { confusions: [], bankConfusions: [], unasked: [], ways: { bank: [], parts: [], none: [] }, tapless: [] };
  const asked = new Set();
  const bankAsked = new Set();
  const byId = new Map();
  for (const term of data.terms) {
    if (byId.has(term.id)) errors.push(`語の ID が重複: ${term.id}`);
    byId.set(term.id, term);
  }
  // 親（of）の参照切れと循環
  for (const term of data.terms) {
    if (!term.of) continue;
    if (!byId.has(term.of)) { errors.push(`${term.id}: of「${term.of}」が無い`); continue; }
    const seen = new Set([term.id]);
    for (let at = byId.get(term.of); at; at = at.of ? byId.get(at.of) : undefined) {
      if (seen.has(at.id)) { errors.push(`${term.id}: of が循環している`); break; }
      seen.add(at.id);
    }
  }
  // 骨の説明の一覧（#/osteology/bones）の地域: 説明のある骨が1回ずつ、説明の語は共通の語にある
  if (data.guide) {
    const listed = (data.guideGroups ?? []).flatMap((group) => group.bones);
    for (const id of new Set(listed.filter((id, i) => listed.indexOf(id) !== i))) errors.push(`骨の説明の一覧: 地域に2回ある: ${id}`);
    for (const id of Object.keys(data.guide)) {
      if (!listed.includes(id)) errors.push(`骨の説明の一覧: 地域に無い: ${id}`);
      if (!byId.has(id)) errors.push(`骨の説明: 語が無い: ${id}`);
    }
    for (const id of listed) if (!data.guide[id]) errors.push(`骨の説明の一覧: 説明が無い: ${id}`);
  }
  // 目印のレッスンの、問いの順の決まり（前回の1問・3画面以内の問い・教えていない語を出さない）
  errors.push(...orderProblems(data.lessons, byId));
  // 公開している授業
  const lessonOf = new Map();
  const ids = new Set();
  for (const { entry, lesson, file } of data.lessons) {
    if (ids.has(entry.id)) errors.push(`目次の授業 ID が重複: ${entry.id}`);
    ids.add(entry.id);
    if (!lesson) { errors.push(`${entry.id}: 授業のファイルが無い（${file}）`); continue; }
    if (lesson.id !== entry.id) errors.push(`${file}: id「${lesson.id}」が目次の「${entry.id}」と違う`);
    if (lesson.boneId !== entry.boneId) errors.push(`${file}: boneId が目次と違う`);
    if (JSON.stringify(entry.targetIds) !== JSON.stringify(lesson.targetIds)) errors.push(`${entry.id}: 目次の targetIds が本体と違う`);
    if (!!entry.primer !== !!lesson.primer) errors.push(`${entry.id}: 目次の primer が本体と違う`);
    if (!!entry.starter !== !!lesson.starter) errors.push(`${entry.id}: 目次の starter が本体と違う`);
    if ((entry.meet ?? "") !== (lesson.meet ?? "")) errors.push(`${entry.id}: 目次の meet が本体と違う`);
    if (entry.meet) {
      const [at, whole] = [data.lessons.findIndex((l) => l.entry.id === entry.id), data.lessons.findIndex((l) => l.entry.id === entry.meet)];
      if (whole < 0 || whole < at || data.lessons[whole].entry.region !== entry.region) errors.push(`${entry.id}: まとめて見るレッスン（meet: ${entry.meet}）が、同じ見出しの後ろに無い`);
    }
    // 区切りのまとめは全身をめぐるレッスンで、checkpoint は目次ですぐ次のレッスン
    if (entry.checkpoint) {
      const next = data.lessons[data.lessons.findIndex((l) => l.entry.id === entry.id) + 1];
      if (lesson.kind !== "tour" || entry.meet || next?.entry.id !== entry.checkpoint) errors.push(`${entry.id}: 区切りのまとめ（checkpoint: ${entry.checkpoint}）が、すぐ次のレッスンでない`);
    }
    if ((entry.kind ?? "bone") !== (lesson.kind ?? "bone")) errors.push(`${entry.id}: 目次の kind が本体と違う`);
    const parts = (data.regions ?? []).find((r) => r.id === entry.region)?.parts;
    if (parts && parts.filter((part) => part.lessons.includes(entry.id)).length !== 1) errors.push(`${entry.id}: 見出し「${entry.region}」の小見出し（parts）に1回ずつ入れる`);
    if (!(data.regions ?? []).some((r) => r.id === entry.region)) errors.push(`${entry.id}: 部位「${entry.region}」が regions に無い`);
    for (const problem of lessonProblems(lesson, byId, data.pins, new Set(data.words.chars.map((w) => w.char)), data.modelTerms, data.modelElements)) errors.push(`${entry.id}: ${problem}`);
    // 全身をめぐるレッスンの目次の names は、本体の節の names と見くらべる2つを合わせたもの（検索と一覧の語の数）
    const names = [...new Set(lesson.steps.flatMap((s) => [...(s.names ?? []), ...(s.pair ?? []).map((side) => side.termId)]))];
    // 関節と靱帯・筋の付く所のレッスンは目印（targetIds）が無いので、教える語を目次の names に書いて探せるようにする
    if (entry.region === "med-joints" || (lesson.primer && entry.names)) {
      const joints = [...new Set(lesson.steps.flatMap((s) => [...(s.kind === "landmark" ? [s.targetId] : []), ...(s.words ?? [])]))];
      if (JSON.stringify(entry.names ?? []) !== JSON.stringify(joints)) errors.push(`${entry.id}: 目次の names が本体で教える語と違う`);
    }
    if (lesson.kind === "tour" && JSON.stringify(entry.names ?? []) !== JSON.stringify(names)) errors.push(`${entry.id}: 目次の names が本体の節の names と違う`);
    if (lesson.kind === "tour") {
      // 凡例に出る骨には骨の説明（content/osteology/bone-guide.json）がある
      for (const id of lesson.steps.flatMap((s) => s.names ?? [])) if (!data.guide?.[id]) errors.push(`${entry.id}: 骨の説明が無い: ${id}`);
      // 切りかえでその語を光らせて見せる骨（胸郭・骨盤・肋骨弓など。部位は除く）にも説明がある
      for (const alt of lesson.steps.flatMap((s) => s.alt ?? [])) {
        if (alt.termId && alt.glow?.includes(alt.termId) && !byId.get(alt.termId)?.of && !data.guide?.[alt.termId]) errors.push(`${entry.id}: 骨の説明が無い（切りかえ ${alt.id}）: ${alt.termId}`);
      }
      // はじめの一歩と骨に出会うレッスンは、教え方の穴の数え方（まとめて見る10本）に入れない。骨に出会うレッスンは語の一覧の「対応レッスン」には入れる（その決まりは tests/osteology-starter.test.ts）
      if (lesson.starter) continue;
      // 区切りのまとめも、まとめて見る10本で問わない語の数には入れない（選択肢の説明の欠けは数える）
      for (const check of lesson.meet ? [] : lesson.checks) {
        if (!entry.checkpoint) asked.add(check.targetId);
        if (check.kind === "point") continue;
        for (const id of check.choices ?? []) if (id !== check.targetId && !check.confusions?.[id]) gaps.confusions.push(`${entry.id} ${check.id}: ${id}`);
      }
      for (const id of lesson.meet || entry.checkpoint ? [] : names) if (!gaps.unasked.some((g) => g.id === id)) gaps.unasked.push({ id, lesson: entry.id });
      const bank = lesson.practiceBank;
      for (const check of bank?.checks ?? []) {
        bankAsked.add(check.targetId);
        if (check.kind === "locate") for (const id of check.choices ?? []) if (id !== check.targetId && !check.confusions?.[id]) gaps.bankConfusions.push(`${entry.id} ${check.id}: ${id}`);
      }
      for (const [id, why] of Object.entries(bank?.tapless ?? {})) gaps.tapless.push(`${entry.id}: ${id}（${byId.get(id)?.ja ?? "?"}）${why}`);
    }
    // 初めての骨学の骨は向きの例（形を教えない）ので、語の一覧の「対応レッスン」には数えない
    if (lesson.primer) continue;
    const how = (id) => {
      const kinds = lesson.checks.filter((c) => c.targetId === id).map((c) => ({ point: "名前→位置", locate: "位置→名前", ja2en: "日→英", en2ja: "英→日" })[c.kind] + (c.lang === "en" ? "（英語）" : ""));
      return kinds.length ? `観察＋${kinds.join("・")}` : "観察";
    };
    for (const id of lesson.targetIds) lessonOf.set(id, [...(lessonOf.get(id) ?? []), { id: entry.id, how: how(id) }]);
    for (const id of [lesson.boneId, ...lesson.contextIds]) if (!lessonOf.has(id)) lessonOf.set(id, [{ id: entry.id, how: "手がかり" }]);
  }
  errors.push(...wordsProblems(data.words, byId, ids));
  // 骨格系の語
  const skeletal = data.terms.filter((term) => term.system === "skeletal");
  const rows = skeletal.map((term) => auditTerm(term, data, lessonOf)).sort((a, b) => a.termId.localeCompare(b.termId));
  // 表記: 同じ日本語名（別名を含む）が別の骨にある。統合はせず一覧に残す
  const names = new Map();
  for (const term of skeletal) for (const name of [term.ja, ...(term.jaAlt ?? [])]) names.set(name, [...(names.get(name) ?? []), term]);
  for (const [name, list] of names) {
    if (list.length > 1) findings.push(`同じ名前「${name}」: ${list.map((t) => `${t.id}（${t.of ?? "骨"}）`).join("・")}`);
  }
  // ピンのある語の向きの名前
  for (const [id, view] of Object.entries(data.views)) if (![...VIEW_NAMES, ...EXTRA_VIEW_NAMES].includes(view)) errors.push(`content/point-views.json: ${id} の向き「${view}」が無い`);
  const missing = gaps.unasked.filter((g) => !asked.has(g.id));
  // 構成する骨を問う: その語の3Dの部品が、その語より小さい（部品がみなその語に入る）問う語の部品でみな覆われる
  // （指骨（足）＝基節骨・中節骨・末節骨、楔状骨＝内側・中間・外側楔状骨）。大きな集まりに入っているだけ（尾骨と脊柱）は数えない
  const line = (g) => `${g.lesson}: ${g.id}（${byId.get(g.id)?.ja ?? "?"}）`;
  for (const g of missing) {
    const parts = data.modelElements?.get(g.id) ?? [];
    const inside = [...asked, ...bankAsked].filter((id) => id !== g.id).map((id) => data.modelElements?.get(id) ?? []).filter((own) => own.length && own.length < parts.length && own.every((e) => parts.includes(e)));
    const covered = new Set(inside.flat());
    const way = bankAsked.has(g.id) ? "bank" : parts.length && parts.every((e) => covered.has(e)) ? "parts" : "none";
    gaps.ways[way].push(line(g));
  }
  gaps.unasked = missing.map(line);
  return { errors, findings, rows, gaps };
}

const COLUMNS = ["termId", "正式名", "読み", "英語", "元unit", "入門unit", "難易度", "of", "parts", "ピン", "領域", "推奨視点", "代替図", "対応レッスン", "教え方", "問題", "確認状態"];

export function toTsv(rows) {
  const clean = (value) => String(value).replace(/[\t\n]/g, " ");
  return [COLUMNS.join("\t"), ...rows.map((row) => COLUMNS.map((c) => clean(row[c])).join("\t"))].join("\n") + "\n";
}

export function summary(rows) {
  const count = (key) => rows.reduce((map, row) => map.set(row[key], (map.get(row[key]) ?? 0) + 1), new Map());
  const line = (map) => [...map].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k || "なし"} ${n}`).join("・");
  const parts = rows.filter((row) => row.of);
  return [
    `骨格系の語 ${rows.length}（骨の部位 ${parts.length}・骨1本や骨の集まり・区分 ${rows.length - parts.length}）。入門の語 ${rows.filter((r) => r.入門unit).length}（骨格系の語の一部）`,
    `確認状態: ${line(count("確認状態"))}`,
    `形の見せ方（部位）: ${line(new Map([...count("教え方")].filter(([k]) => !/観察|手がかり/.test(k))))}`,
    `授業で使っている語: ${rows.filter((r) => r.対応レッスン).length}`,
  ];
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename);
if (isMain) {
  const { errors, findings, rows, gaps } = audit();
  if (args.has("--write")) {
    fs.writeFileSync(path.join(ROOT, "docs/骨学の学習-一覧.tsv"), toTsv(rows));
    console.log(`docs/骨学の学習-一覧.tsv を書きました（${rows.length}語）`);
  }
  if (args.has("--check")) {
    if (errors.length) {
      console.error(errors.join("\n"));
      process.exit(1);
    }
    console.log(`骨学の学習OK: 授業 ${loadData().lessons.length}`);
  } else if (!args.has("--write")) {
    for (const line of summary(rows)) console.log(line);
    if (findings.length) console.log(`\n表記（統合はしない）:\n${findings.map((f) => `- ${f}`).join("\n")}`);
    console.log(`\n全身めぐりの選択式で、個別の説明が無い誤答の組 ${gaps.confusions.length}:\n${gaps.confusions.map((g) => `- ${g}`).join("\n")}`);
    console.log(`\n全身めぐりの追加の練習で、個別の説明が無い誤答の組 ${gaps.bankConfusions.length}`);
    console.log(`\n全身めぐりの初回の確認で正解として問わない語 ${gaps.unasked.length}（変更前と同じ数え方。最初の掲載先）`);
    console.log(`  そのうち 追加の練習で問う ${gaps.ways.bank.length}・構成する骨を問う ${gaps.ways.parts.length}・まだ問わない ${gaps.ways.none.length}`);
    for (const [key, title] of [["bank", "追加の練習で問う"], ["parts", "構成する骨を問う（部品がみな初回か追加の練習で問われる）"], ["none", "まだ問わない"]]) {
      console.log(`\n${title} ${gaps.ways[key].length}:\n${gaps.ways[key].map((g) => `- ${g}`).join("\n")}`);
    }
    if (gaps.tapless.length) console.log(`\n追加の練習で名前→模型を出さない語（押せない理由） ${gaps.tapless.length}:\n${gaps.tapless.map((g) => `- ${g}`).join("\n")}`);
    if (errors.length) console.log(`\nまちがい:\n${errors.map((e) => `- ${e}`).join("\n")}`);
  }
}
