import type { EcgMark, Lead } from "./ecg";
import type { MotionQuestion, Rng } from "./motion-quiz";

/**
 * 心電図の見本（docs/心電図.md「見本」）。波形は PTB-XL（CC BY 4.0）の実際の 12誘導で、scripts/ecg/build.py の EXAMPLES と同じ ID。
 * どの記録もラベル（循環器医の判定）と 12SL の計測値を確かめ、絵で1つずつ見て選んだ。
 * - look: 読み方（どこを見るか）。{pr} {qrs} {hr} {qtc} {axis} {atrial} はその記録の計測値に置きかえる
 * - marks: 心電図の紙の上の印（src/ecg.ts の markRange）
 * - where: 心臓のどこの話か（3Dで光らせる語・図鑑の語）
 * - points: 覚えること（試験に出る要点）
 * - vector: 「心臓の電気の向き」の3Dでこの見本を見るときの一言（無い見本は3Dの一覧に出さない）
 */

export type EcgGroupId = "basic" | "rhythm" | "conduction" | "hypertrophy" | "ischemia";

export const ECG_GROUPS: { id: EcgGroupId; ja: string; lead: string }[] = [
  { id: "basic", ja: "基本", lead: "まず正常の形を覚え、ほかの見本はこれと見比べる。" },
  { id: "rhythm", ja: "脈の速さとリズムの異常", lead: "P 波があるか・P と QRS の関係・RR がそろっているかを見る。" },
  { id: "conduction", ja: "伝わり方の異常", lead: "刺激伝導系のどこで伝わりが遅れる・とぎれる・近道するかで、PQ と QRS が変わる。" },
  { id: "hypertrophy", ja: "心臓の肥大", lead: "厚くなった壁の向きへ、QRS が大きくなる。" },
  { id: "ischemia", ja: "心筋梗塞", lead: "ST・Q 波の出る誘導の組から、傷ついた壁と詰まった冠動脈を考える。" },
];

export interface EcgExample {
  id: string;
  ja: string;
  en: string;
  group: EcgGroupId;
  lead: string;
  look: string[];
  marks: EcgMark[];
  /** 下の長い記録の誘導（ふつう II） */
  rhythmLead?: Lead;
  /** 下の長い記録に RR 間隔（秒）を書く */
  showRR?: boolean;
  where: { text: string; highlight: string[]; terms: string[] };
  points: string[];
  vector?: string;
  /** 欄の計測値で目立たせるもの */
  key?: ("hr" | "pr" | "qrs" | "qtc" | "axis" | "atrial")[];
}

export const ECG_EXAMPLES: EcgExample[] = [
  {
    id: "normal", ja: "正常洞調律", en: "normal sinus rhythm", group: "basic",
    lead: "洞房結節から始まる、正しい順の興奮。12誘導の基本の形で、ほかの見本はこれと見比べる。",
    look: [
      "II で、どの QRS の前にも上向きの P 波が1つずつある（洞調律）。",
      "心拍数は 60〜100/分（この記録は {hr}/分）で、RR 間隔がそろっている。",
      "PQ 時間 0.12〜0.20 秒（この記録は {pr} ms）、QRS 幅 0.10 秒以下（{qrs} ms。細い）。",
      "aVR だけは P・QRS・T がみな下向き。興奮が aVR の電極（右肩の方）から遠ざかるから。",
      "胸の誘導は、V1 で小さい r と深い S、V5・V6 で高い R。V1 から V6 へ R 波がだんだん高くなる（R 波の増高）。",
    ],
    marks: [
      { lead: "II", part: "p", label: "P 波" },
      { lead: "rhythm", part: "pq", label: "PQ", nth: 2 },
      { lead: "rhythm", part: "qrs", label: "QRS", nth: 5 },
      { lead: "rhythm", part: "t", label: "T 波", nth: 8 },
      { lead: "aVR", part: "qrs", label: "下向き" },
      { lead: "V1", part: "qrs", label: "rS" },
      { lead: "V5", part: "qrs", label: "高い R" },
    ],
    where: { text: "興奮は、右心房の上大静脈の入口の近くにある洞房結節から始まり、房室結節 → ヒス束 → 右脚・左脚 → プルキンエ線維と進む。", highlight: ["sinuatrial-node", "atrioventricular-node", "atrioventricular-bundle", "right-bundle-branch", "left-bundle-branch", "purkinje-fibers"], terms: ["sinuatrial-node", "atrioventricular-node", "atrioventricular-bundle", "purkinje-fibers"] },
    points: [
      "紙の速さは 25 mm/秒。小さいます目（1 mm）は 0.04 秒、大きいます目（5 mm）は 0.2 秒。縦は 10 mm が 1 mV（左の四角い波が 1 mV の目盛り）。",
      "心拍数のめやす ＝ 300 ÷ RR 間隔の大きいます目の数（大きいます目 4 つなら 75/分）。",
      "正常値: PQ 0.12〜0.20 秒・QRS 0.10 秒以下・QTc およそ 0.44 秒以下。",
      "読む順: リズム（P と QRS の関係）→ 心拍数 → PQ → QRS の幅 → 電気軸 → ST → T 波・QT。",
    ],
    vector: "QRS の矢印は左・下・少し後ろへ大きく振れる（心尖が左下を向き、左心室の壁が厚いので）。T 波の矢印も左下で、QRS と同じ側を向く。",
    key: ["hr", "pr", "qrs"],
  },
  {
    id: "sinus-tachycardia", ja: "洞性頻脈", en: "sinus tachycardia", group: "rhythm",
    lead: "洞調律のまま、心拍数が 100/分を超える。",
    look: [
      "P 波は II で上向きで、どの QRS の前にもある（洞調律のまま）。",
      "心拍数が 100/分を超える（この記録は {hr}/分）。RR が短く、次の P 波が前の T 波のすぐあとに来る。",
      "QRS は細く、形は正常と同じ。",
    ],
    marks: [
      { lead: "II", part: "p", label: "P 波" },
      { lead: "rhythm", part: "rr", label: "RR が短い", nth: 4 },
    ],
    where: { text: "洞房結節の興奮が速くなっている（交感神経が強く働く・迷走神経の働きが弱まる）。", highlight: ["sinuatrial-node"], terms: ["sinuatrial-node"] },
    points: [
      "洞調律で、心拍数が 100/分を超える。",
      "原因: 運動・緊張・発熱・脱水・出血・貧血・痛み・甲状腺機能亢進症など。体の求めに応じた反応のことが多く、治療は原因に対して行う。",
      "速すぎると拡張期が短くなり、心室に血液がたまる時間と、冠動脈に血が流れる時間（おもに拡張期）が減る。",
    ],
    vector: "形は正常と同じで、1拍が短いだけ。",
    key: ["hr"],
  },
  {
    id: "sinus-bradycardia", ja: "洞性徐脈", en: "sinus bradycardia", group: "rhythm",
    lead: "洞調律のまま、心拍数が 60/分を下回る。",
    look: [
      "P → QRS → T の形と順は正常。",
      "心拍数が 60/分未満（この記録は {hr}/分）。T 波のあと、次の P 波までの平らな所が長い。",
    ],
    marks: [
      { lead: "rhythm", part: "p", label: "P 波", nth: 1 },
      { lead: "rhythm", part: "tp", label: "長い休み", nth: 2 },
    ],
    where: { text: "洞房結節の興奮がゆっくりになっている（迷走神経が強く働くなど）。", highlight: ["sinuatrial-node"], terms: ["sinuatrial-node", "vagus-nerve"] },
    points: [
      "洞調律で、心拍数が 60/分未満。",
      "よく鍛えた運動選手や、眠っている間は、正常でも起こる。",
      "薬（β遮断薬など）・甲状腺機能低下症・低体温・頭蓋内圧の上昇でも起こる。めまい・失神を伴うときは洞不全症候群を考える。",
    ],
    key: ["hr"],
  },
  {
    id: "atrial-fibrillation", ja: "心房細動", en: "atrial fibrillation", group: "rhythm",
    lead: "心房のあちこちで電気がばらばらに起こり、心房は細かくふるえるだけで、まとまって縮まない。",
    look: [
      "P 波が無い。代わりに基線が細かく不規則にゆれる（f 波。V1 で見やすい）。",
      "RR 間隔がまったく不規則（絶対性不整脈）。下の長い記録の数字（RR 間隔の秒）がばらばら。この記録は速い（{hr}/分）。",
      "QRS は細い（心室の中の伝わり方は正常）。",
    ],
    marks: [
      { lead: "V1", part: "span", label: "f 波（基線のゆれ）" },
      { lead: "II", part: "span", label: "P 波が無い" },
    ],
    showRR: true,
    where: { text: "心房。多くは肺静脈が左心房に入る所のまわりから始まる。房室結節は、ばらばらに届く興奮のうち通せたものだけを心室へ伝えるので、心室のリズムが不規則になる。", highlight: ["left-atrium", "right-atrium", "pulmonary-veins", "atrioventricular-node"], terms: ["left-atrium", "pulmonary-veins", "left-auricle", "atrioventricular-node"] },
    points: [
      "P 波が無い・f 波・RR が不規則、の3つ。",
      "心房が縮まないので血がよどみ、左心耳に血栓ができやすい → 脳の動脈に詰まる（心原性脳塞栓症）。抗凝固薬で防ぐ。",
      "起こしやすいもの: 高齢・高血圧・心不全・僧帽弁の病気・甲状腺機能亢進症・飲酒。",
      "治療: 脈を遅くする（レートコントロール）・洞調律に戻す（リズムコントロール。カテーテルで肺静脈のまわりを焼く肺静脈隔離術など）。",
    ],
    key: ["hr"],
  },
  {
    id: "atrial-flutter", ja: "心房粗動（4:1 伝導）", en: "atrial flutter", group: "rhythm",
    lead: "右心房の中を、電気が三尖弁のまわりを回るように大きく回り続け、心房が約 300/分で規則正しく興奮する。",
    look: [
      "II・III・aVF で、のこぎりの歯のような F 波（鋸歯状波）が切れ目なく続く（基線の平らな所が無い）。",
      "F 波 4 つに QRS が 1 つ（4:1 伝導）。房室結節が全部は通さないので、心拍数は遅め（この記録は F 波 {atrial}/分・心拍数 {hr}/分）。",
      "QRS は細く、伝わる比が一定なので RR はそろっている。",
    ],
    marks: [
      { lead: "II", part: "span", label: "F 波（鋸歯状）" },
      { lead: "aVF", part: "span", label: "F 波" },
    ],
    where: { text: "右心房。三尖弁輪のまわりを回る旋回（リエントリー）で、三尖弁と下大静脈の間の狭い所（峡部）を通る。", highlight: ["right-atrium", "tricuspid-valve", "inferior-vena-cava"], terms: ["right-atrium", "tricuspid-valve", "inferior-vena-cava"] },
    points: [
      "II・III・aVF の鋸歯状の F 波（約 300/分）。",
      "2:1 で伝われば心拍数は約 150/分、4:1 なら約 75/分。150/分くらいのそろった頻脈を見たら、心房粗動の 2:1 も考える。",
      "峡部をカテーテルで焼くと、よく治る（峡部アブレーション）。",
      "心房細動と同じく、血栓に注意する（抗凝固薬）。",
    ],
    key: ["atrial", "hr"],
  },
  {
    id: "psvt", ja: "発作性上室頻拍", en: "paroxysmal supraventricular tachycardia", group: "rhythm",
    lead: "電気が房室結節のまわりなどをぐるぐる回り（リエントリー）、幅の細い QRS がとても速く規則正しく続く。急に始まり、急に止まる。",
    look: [
      "幅の細い QRS（{qrs} ms）が、とても速く（{hr}/分）並ぶ。",
      "RR 間隔はきっちり一定（心房細動のようにばらつかない）。",
      "P 波がはっきり見えない（心房は QRS とほぼ同時に逆向きに興奮し、逆向きの P 波が QRS に重なって隠れる）。",
      "QRS の形は正常と同じ（心室へはふつうの道で伝わる）。幅の広い頻拍なら、まず心室頻拍を考える。",
    ],
    marks: [
      { lead: "II", part: "qrs", label: "細い QRS" },
      { lead: "rhythm", part: "rr", label: "RR 一定", nth: 4 },
      { lead: "rhythm", part: "rr", label: "RR 一定", nth: 12 },
    ],
    where: { text: "多くは房室結節の中の2本の道（速い道と遅い道）を電気が回る（房室結節リエントリー性頻拍）。心房と心室の間の副伝導路を通って回るもの（房室リエントリー性頻拍。WPW 症候群など）もある。", highlight: ["atrioventricular-node"], terms: ["atrioventricular-node", "atrioventricular-bundle"] },
    points: [
      "幅の細い QRS・150〜250/分・RR が一定・P 波が見えない。急に始まり急に止まる（動悸の発作）。",
      "止め方: まず息こらえ（バルサルバ法）などで迷走神経を刺激する。止まらなければアデノシン（ATP）を急いで静脈注射。",
      "似たもの: 洞性頻脈（P 波があり、だんだん速くなる）・心房粗動の 2:1 伝導（150/分前後。II・III・aVF に F 波）・心室頻拍（QRS の幅が広い）。",
    ],
    key: ["hr", "qrs"],
  },
  {
    id: "pvc", ja: "心室期外収縮（2段脈）", en: "premature ventricular contractions", group: "rhythm",
    lead: "心室の筋の一か所から、予定より早く興奮が出る。刺激伝導系を通らず、筋から筋へゆっくり広がる。",
    look: [
      "予定より早く、幅の広い（0.12 秒以上）形の変わった QRS が出る。前に P 波が無い。",
      "T 波が QRS と逆の向き。",
      "この記録では、正常な拍と 1 拍おきに出ている（2段脈）。",
      "多くは、次の正常な拍まで長めの休みがある（代償性休止）。",
    ],
    marks: [
      { lead: "rhythm", part: "beat", label: "期外収縮", kind: 1, nth: 1 },
      { lead: "rhythm", part: "beat", label: "正常な拍", kind: 0, nth: 1 },
      { lead: "V1", part: "qrs", label: "幅が広い", kind: 1 },
    ],
    where: { text: "心室の筋（どこから出るかで形が変わる）。プルキンエ線維の速い道を使わないので、心室全体に広がるのに時間がかかり、QRS が広くなる。", highlight: ["left-ventricle", "right-ventricle"], terms: ["purkinje-fibers", "right-ventricle", "left-ventricle"] },
    points: [
      "早い・幅が広い・前に P 波が無い・T 波が逆向き。",
      "健康な人にもよく見られ、少なければ心配ないことが多い。",
      "多い・連発する・形が何種類もある・前の拍の T 波の上に出る（R on T）ときは、心室頻拍・心室細動に進むことがあり注意。",
      "心筋梗塞・心不全・低カリウム血症などでも増える。",
    ],
  },
  {
    id: "first-degree-av-block", ja: "1度房室ブロック", en: "first-degree AV block", group: "conduction",
    lead: "房室結節で、興奮が伝わるのに時間がかかりすぎる。遅れるが、P 波のあとの QRS は抜けない。",
    look: [
      "PQ 時間が 0.20 秒（大きいます目 1 つ）より長い（この記録は {pr} ms）。",
      "どの P 波のあとにも QRS が来る（抜けない）。",
      "P 波と QRS の形は正常。",
    ],
    marks: [
      { lead: "II", part: "pq", label: "PQ {pr} ms" },
      { lead: "rhythm", part: "pq", label: "長い PQ", nth: 4 },
    ],
    where: { text: "房室結節（心房と心室の境目で、興奮をわざと少し遅らせる所）。", highlight: ["atrioventricular-node"], terms: ["atrioventricular-node", "atrioventricular-bundle"] },
    points: [
      "PQ が 0.20 秒を超え、QRS の脱落が無い。",
      "ふつう症状は無く、経過をみる。迷走神経が強い人・薬（β遮断薬・カルシウム拮抗薬・ジギタリス）・年齢とともに起こる。",
      "2度房室ブロック: ウェンケバッハ型（PQ がだんだん延びて QRS が1つ抜ける。房室結節で起こる）と、モビッツⅡ型（PQ は一定のまま突然抜ける。ヒス束より下で起こり、ペースメーカーが要ることが多い）。",
      "3度房室ブロック: P と QRS がまったく無関係（次の見本）。",
    ],
    vector: "P 波のループのあと、矢印がほとんど無い時間（PQ）が長く続いてから QRS のループが始まる。",
    key: ["pr"],
  },
  {
    id: "wenckebach", ja: "2度房室ブロック（ウェンケバッハ型）", en: "second-degree AV block, Mobitz type I (Wenckebach)", group: "conduction",
    lead: "房室結節の伝わり方が拍ごとに少しずつ遅れ、とうとう1回伝わらなくなる。抜けたあとは元に戻って、またくり返す。",
    rhythmLead: "V1",
    look: [
      "P 波は規則正しく出ている（約 {atrial}/分）。下の長い記録（P 波がはっきり見える V1）の ▼ が P 波。",
      "PQ 時間が拍ごとに延びる（この記録は 0.21 → 0.29 → 0.32 → 0.41 秒）。",
      "PQ がいちばん長くなった次の P 波には、QRS が続かない（抜ける）。抜けたあとの PQ は短く戻る。この記録は P 波 5 つに QRS 4 つ（5:4 伝導）。",
      "QRS が抜ける所で RR 間隔が長くなる。心拍数は抜ける分だけ遅い（{hr}/分）。",
    ],
    marks: [
      { lead: "rhythm", part: "pfree", label: "P 波" },
      { lead: "rhythm", part: "pq", label: "短い PQ", nth: 3 },
      { lead: "rhythm", part: "pq", label: "長い PQ", nth: 6 },
      { lead: "rhythm", part: "pdrop", label: "抜ける" },
    ],
    where: { text: "房室結節（伝えるたびに、次を伝えるのが遅れていく）。", highlight: ["atrioventricular-node"], terms: ["atrioventricular-node", "atrioventricular-bundle"] },
    points: [
      "ウェンケバッハ型（モビッツⅠ型）: PQ がだんだん延びて QRS が1つ抜け、またくり返す。房室結節で起こることが多く、迷走神経が強い人や睡眠中にも見られ、多くは経過をみる。",
      "モビッツⅡ型: PQ は一定のまま、突然 QRS が抜ける。ヒス束より下で起こり、完全房室ブロックへ進みやすいので、ペースメーカーを考える。",
      "2:1 伝導（P 波2つに QRS 1つ）は PQ の延び方が見えないので、心電図だけではどちらの型か決めにくい。",
      "房室ブロックの度: 1度＝遅れるが抜けない・2度＝ときどき抜ける・3度＝まったく伝わらない。",
    ],
    key: ["pr", "atrial", "hr"],
  },
  {
    id: "complete-av-block", ja: "3度（完全）房室ブロック", en: "third-degree (complete) AV block", group: "conduction",
    lead: "心房の興奮が心室へまったく伝わらない。心室は、下の方の刺激伝導系や心室の筋が出す、遅い補充調律で動いている。",
    look: [
      "P 波は規則正しく出ている（この記録は約 {atrial}/分）。下の長い記録の ▼ が P 波。",
      "QRS も規則正しいが遅い（{hr}/分）。",
      "P 波と QRS の間隔がばらばらで、関係が無い（房室解離）。P 波が QRS や T 波に重なって見えにくい所もある（▽）。",
      "QRS の幅が広いのは、補充調律が心室の中（ヒス束より下）から出ているから。",
    ],
    marks: [
      { lead: "rhythm", part: "pfree", label: "P 波" },
      { lead: "rhythm", part: "qrs", label: "幅広い QRS（補充調律）", nth: 1 },
    ],
    where: { text: "房室結節からヒス束・脚のあたりで、伝わりが完全にとぎれている。", highlight: ["atrioventricular-node", "atrioventricular-bundle", "right-bundle-branch", "left-bundle-branch"], terms: ["atrioventricular-node", "atrioventricular-bundle", "right-bundle-branch", "left-bundle-branch"] },
    points: [
      "P と QRS が無関係（PP 間隔も RR 間隔もそろっているが、PQ がばらばら）。",
      "心拍数が遅く、脳への血が減ると失神する（アダムス・ストークス発作）。治療はペースメーカー。",
      "補充調律の QRS が細ければヒス束の近く（房室接合部。40〜60/分）、広ければ心室から（20〜40/分）出ている。",
    ],
    key: ["atrial", "hr", "qrs"],
  },
  {
    id: "rbbb", ja: "完全右脚ブロック", en: "complete right bundle branch block", group: "conduction",
    lead: "右脚が伝えないので、右心室は、左心室から中隔を越えて伝わる興奮で遅れてゆっくり興奮する。",
    look: [
      "QRS 幅が 0.12 秒以上（この記録は {qrs} ms）。",
      "V1 で rsR′ 型（M 字。あとの山 R′ が高い）。",
      "I・V5・V6 で、幅の広い S 波（遅れた右心室の興奮が、右・前へ向かう）。",
    ],
    marks: [
      { lead: "V1", part: "qrs", label: "rsR′（M 字）" },
      { lead: "V6", part: "qrs", label: "幅広い S" },
      { lead: "I", part: "qrs", label: "幅広い S" },
    ],
    where: { text: "右脚（心室中隔の右側を下り、中隔縁柱〈調節帯〉を通って右心室の前乳頭筋へ向かう）。", highlight: ["right-bundle-branch"], terms: ["right-bundle-branch", "septomarginal-trabecula", "right-ventricle"] },
    points: [
      "V1 の rsR′ と、I・V6 の幅広い S 波。",
      "QRS 0.12 秒以上は完全右脚ブロック、0.12 秒未満は不完全右脚ブロック。",
      "健康な人にも見られ、それだけなら治療はいらないことが多い。",
      "新しく出たときは、右心室に負担がかかる病気（肺塞栓症など）も考える。心房中隔欠損症では不完全右脚ブロックがよく見られる。",
    ],
    vector: "QRS の終わりに、矢印が右・前へゆっくり振れる（遅れて興奮する右心室）。そのため V1 は終わりが上向き（R′）、I・V6 は終わりが下向き（S）になる。",
    key: ["qrs"],
  },
  {
    id: "lbbb", ja: "完全左脚ブロック", en: "complete left bundle branch block", group: "conduction",
    lead: "左脚が伝えないので、興奮は右脚から中隔を右から左へ渡り、厚い左心室が遅れてゆっくり興奮する。",
    look: [
      "QRS 幅が 0.12 秒以上（この記録は {qrs} ms）。",
      "V1・V2 で、幅広く深い下向きの QRS（QS 型や rS 型）。",
      "I・aVL・V5・V6 で、幅広く、てっぺんが平らかノッチのある R 波。中隔の小さい q 波が無い（中隔が右から左へ興奮するので）。",
      "ST と T 波は QRS と逆の向き。",
      "この記録は PQ も {pr} ms と長く、1度房室ブロックも合わせもつ。",
    ],
    marks: [
      { lead: "V1", part: "qrs", label: "幅広く深い" },
      { lead: "V6", part: "qrs", label: "幅広い R" },
      { lead: "I", part: "qrs", label: "q 波が無い" },
    ],
    where: { text: "左脚（心室中隔の左側を下り、前枝と後枝に分かれる）。", highlight: ["left-bundle-branch"], terms: ["left-bundle-branch", "interventricular-septum", "left-ventricle"] },
    points: [
      "V1 の幅広い下向きの QRS と、I・V6 の幅広い R 波（q 波なし）。",
      "右脚ブロックとちがい、健康な人にはまれ。高血圧・虚血性心疾患・心筋症・大動脈弁狭窄症などがあることが多い。",
      "左脚ブロックがあると、ST の変化で心筋梗塞を読みにくい。胸の痛む人に新しく出たときは、急性心筋梗塞を考える。",
      "左右の心室の縮む時期がずれるので、心不全では両心室ペーシング（心臓再同期療法）が効くことがある。",
    ],
    vector: "QRS のループがゆっくり大きく描かれ、矢印は左・後ろへ大きく振れる（遅れて興奮する厚い左心室）。T 波の矢印は QRS と反対の向き。",
    key: ["qrs"],
  },
  {
    id: "lafb", ja: "左脚前枝ブロック（左軸偏位）", en: "left anterior fascicular block", group: "conduction",
    lead: "左脚の前の枝が伝えないので、左心室の前・上の方が最後に興奮し、電気軸が左（上）へかたよる。",
    look: [
      "I・aVL は上向き（qR 型）、II・III・aVF は小さい r と深い S（rS 型）→ 電気軸が −45° より左（この記録は {axis}°）。",
      "QRS の幅はほぼ正常（0.12 秒未満）。",
    ],
    marks: [
      { lead: "II", part: "qrs", label: "rS" },
      { lead: "aVF", part: "qrs", label: "rS（深い S）" },
      { lead: "I", part: "qrs", label: "上向き" },
    ],
    where: { text: "左脚の前枝（左心室の前・上の壁へ向かう枝）。後枝より細く長いので傷みやすい。", highlight: ["left-bundle-branch"], terms: ["left-bundle-branch", "left-ventricle"] },
    points: [
      "左軸偏位（−45° より左）と、II・III・aVF の rS。",
      "電気軸のおおまかな見分け方: I と aVF がどちらも上向きなら正常軸。I が上向きで aVF が下向きなら II を見て、II も下向きなら左軸偏位。I が下向きで aVF が上向きなら右軸偏位。",
      "右脚ブロックと一緒にあると 2枝ブロック（残るのは左脚後枝だけ）。",
      "左脚後枝ブロックは右軸偏位になる（まれ）。",
    ],
    vector: "QRS の初めに矢印が少しだけ下へ向き（II・III・aVF の小さい r）、そのあと大きく上へ振れる（前額面の平均はほぼ真上）。II・III・aVF の＋（下）から遠ざかるので、S 波が深い。",
    key: ["axis"],
  },
  {
    id: "wpw", ja: "WPW 症候群", en: "Wolff–Parkinson–White syndrome", group: "conduction",
    lead: "心房と心室の間に、房室結節を通らない近道（副伝導路。ケント束）があり、心室の一部が早く興奮しはじめる。",
    look: [
      "PQ 時間が短い（0.12 秒未満。この記録は {pr} ms）。",
      "QRS の立ち上がりがなだらか（デルタ波）。II・V4〜V6 で見やすい。",
      "QRS 幅が広い（{qrs} ms。近道で早く始まった分と、正しい道で来た分が合わさる）。",
      "この記録は V1 の QRS が下向き（B 型。右側の副伝導路が多い）。",
    ],
    marks: [
      { lead: "rhythm", part: "pq", label: "短い PQ", nth: 2 },
      { lead: "V5", part: "delta", label: "デルタ波" },
      { lead: "II", part: "delta", label: "デルタ波" },
    ],
    where: { text: "心房と心室の間の線維輪（ふつうは電気を通さない仕切り）を貫く副伝導路。房室結節での遅れが無いので、早く心室に届く。", highlight: ["fibrous-rings-of-heart", "atrioventricular-node"], terms: ["fibrous-rings-of-heart", "atrioventricular-node"] },
    points: [
      "短い PQ・デルタ波・幅広い QRS。",
      "副伝導路と房室結節を回る輪ができると、発作性上室頻拍（房室回帰性頻拍）を起こす。",
      "心房細動が起こると、副伝導路を通って心室がとても速く打ち、心室細動につながることがある（危険）。",
      "カテーテルで副伝導路を焼き切ると治る（カテーテルアブレーション）。A 型（V1 で上向き。左側の副伝導路）と B 型（V1 で下向き。右側）。",
    ],
    vector: "P 波のループのあと、すぐに QRS のループが始まり（PQ が短い）、初め（デルタ波の間）は矢印がゆっくり伸びる。",
    key: ["pr", "qrs"],
  },
  {
    id: "lvh", ja: "左室肥大", en: "left ventricular hypertrophy", group: "hypertrophy",
    lead: "左心室の壁が厚くなり、左・後ろへ向かう電気が大きくなる。",
    look: [
      "V5・V6 の R 波が高く、V1・V2 の S 波が深い。SV1＋RV5 が 3.5 mV 以上（この記録は約 6.4 mV）。",
      "QRS が大きく、上下の誘導とはみ出して重なるほど。",
      "V5・V6・I・aVL で ST が下がり、T 波が下向きになることがある（ストレイン型）。",
    ],
    marks: [
      { lead: "V5", part: "qrs", label: "高い R" },
      { lead: "V1", part: "qrs", label: "深い S" },
    ],
    where: { text: "左心室の壁（心筋の1つ1つが太くなって厚くなる）。", highlight: ["left-ventricle", "interventricular-septum"], terms: ["left-ventricle", "interventricular-septum"] },
    points: [
      "SV1＋RV5（または RV6）≥ 3.5 mV（ソコロウ・ライオンの基準）。",
      "若い人・やせた人は胸の壁が薄く、波が高くなりやすいので、電位だけで決めない。心エコーで壁の厚さを確かめる。",
      "原因: 高血圧・大動脈弁狭窄症・肥大型心筋症など、左心室に圧の負担がかかるもの。",
      "右室肥大では、V1 の R 波が高くなり、右軸偏位になる。",
    ],
    vector: "QRS の矢印がとても大きく、左・後ろへ伸びる（厚い左心室の向き）。V5・V6 の＋へ向かうので R が高く、V1 から遠ざかるので S が深い。",
  },
  {
    id: "inferior-stemi", ja: "急性下壁心筋梗塞", en: "acute inferior myocardial infarction", group: "ischemia",
    lead: "冠動脈（多くは右冠動脈）が詰まり、左心室の下の壁（横隔膜に面した壁）が今まさに傷ついている。",
    look: [
      "II・III・aVF で ST が上がる（上に凸）。III で特に目立つ。",
      "反対側を見る aVL（と I）で ST が下がる（鏡像変化）。",
      "ST の高さは、PQ の終わりの平らな所を 0 として測る。",
    ],
    marks: [
      { lead: "III", part: "st", label: "ST 上昇" },
      { lead: "aVF", part: "st", label: "ST 上昇" },
      { lead: "II", part: "st", label: "ST 上昇" },
      { lead: "aVL", part: "st", label: "ST 低下（鏡像）" },
    ],
    where: { text: "左心室の下壁。多くの人で右冠動脈（その枝の後室間枝）が血を送る（左回旋枝のこともある）。", highlight: ["right-coronary-artery", "posterior-interventricular-branch"], terms: ["right-coronary-artery", "posterior-interventricular-branch", "left-ventricle"] },
    points: [
      "II・III・aVF の ST 上昇 → 下壁 → 右冠動脈が多い。",
      "右冠動脈は房室結節（と多くの人で洞房結節）にも血を送るので、徐脈や房室ブロックが起こりやすい。",
      "右室梗塞を伴うことがあり、右側の胸の誘導（V4R）で ST 上昇を探す。右室梗塞では血圧が下がりやすい。",
      "時間とともに: T 波が高く尖る → ST 上昇 → 異常 Q 波 → T 波が下向き（冠性 T 波）。一刻も早く冠動脈を開く（カテーテル治療）。",
    ],
    vector: "ST と T 波の間、矢印が下（II・III・aVF の＋の方）へ向いたまま残る。傷ついた下壁へ向かう「傷害電流」のため。",
  },
  {
    id: "anterior-stemi", ja: "急性前壁中隔心筋梗塞", en: "acute anteroseptal myocardial infarction", group: "ischemia",
    lead: "左冠動脈の前下行枝（前室間枝）が詰まり、心室中隔の前の方と左心室の前の壁が傷ついている。",
    look: [
      "V2〜V4 で ST が大きく上がる（V1〜V4 のあたり）。",
      "R 波が消えて Q 波だけ（QS 型）になりはじめている（筋が死にかけているしるし）。",
    ],
    marks: [
      { lead: "V2", part: "st", label: "ST 上昇" },
      { lead: "V3", part: "q", label: "QS 型" },
      { lead: "V4", part: "st", label: "ST 上昇" },
    ],
    where: { text: "心室中隔の前の 2/3 と、左心室の前の壁。左冠動脈の前下行枝（前室間枝）が血を送る。", highlight: ["anterior-interventricular-branch", "left-coronary-artery"], terms: ["anterior-interventricular-branch", "left-coronary-artery", "interventricular-septum"] },
    points: [
      "V1〜V4 の ST 上昇 → 前壁中隔 → 左前下行枝。",
      "梗塞が広いと左心室のポンプの力が大きく落ち、心不全・心原性ショック・心室性不整脈に注意。",
      "側壁（I・aVL・V5・V6）は左回旋枝や対角枝、下壁（II・III・aVF）は右冠動脈が多い。",
      "ST の上がる誘導の組から、傷ついた壁と詰まった冠動脈を考える。",
    ],
    vector: "QRS の初めの前向きの矢印（中隔の興奮）が消え、QRS は後ろへ向かう（V1〜V3 が QS 型に）。ST の間は矢印が前（V2〜V4 の＋の方）へ向いて残る。",
  },
  {
    id: "old-anterior-mi", ja: "陳旧性前壁中隔梗塞（異常 Q 波）", en: "old anteroseptal myocardial infarction", group: "ischemia",
    lead: "以前の心筋梗塞で、前壁中隔の筋が瘢痕（電気を起こさない組織）に置きかわっている。",
    look: [
      "V1〜V3 で R 波が無く、下向きの QS 型（異常 Q 波）。正常なら V1 → V3 で R 波が育つはずの所。",
      "ST は基線に戻っている（急性期を過ぎた）。",
    ],
    marks: [
      { lead: "V1", part: "qrs", label: "QS" },
      { lead: "V2", part: "qrs", label: "QS 型" },
      { lead: "V3", part: "qrs", label: "QS 型" },
    ],
    where: { text: "心室中隔の前の方（左前下行枝の領域）。", highlight: ["anterior-interventricular-branch", "interventricular-septum"], terms: ["anterior-interventricular-branch", "interventricular-septum"] },
    points: [
      "異常 Q 波: 幅 0.04 秒（小さいます目 1 つ）以上、または深さが R 波の 1/4 以上。",
      "死んだ筋は電気を出さないので、電極からは向こう側の壁の、遠ざかる電気だけが見える → 下向きの Q 波。",
      "異常 Q 波は何年も残る（陳旧性心筋梗塞のしるし）。ST 上昇が何週間も続くときは心室瘤を考える。",
    ],
    vector: "QRS の初めに前へ向かう矢印（正常なら V1〜V3 の小さい r を作る）が無く、矢印は左・後ろへ向かう。V1〜V3 の＋（前）へ向かう電気が無いので QS 型になる。",
  },
  {
    id: "old-inferior-mi", ja: "陳旧性下壁梗塞（異常 Q 波）", en: "old inferior myocardial infarction", group: "ischemia",
    lead: "以前の下壁の梗塞の跡。II・III・aVF に異常 Q 波が残る。",
    look: [
      "III・aVF で深く幅の広い Q 波（異常 Q 波）。II にも小さい Q 波。",
      "ST は基線に戻っている。",
    ],
    marks: [
      { lead: "III", part: "q", label: "異常 Q 波" },
      { lead: "aVF", part: "q", label: "Q 波" },
    ],
    where: { text: "左心室の下壁（右冠動脈の領域が多い）。", highlight: ["right-coronary-artery", "posterior-interventricular-branch"], terms: ["right-coronary-artery", "posterior-interventricular-branch"] },
    points: [
      "II・III・aVF の異常 Q 波 → 陳旧性下壁梗塞。",
      "III だけの小さい Q 波は健康な人にもある（息で変わる）。隣り合う 2 つ以上の誘導で考える。",
      "誘導の組と見る壁: 下壁 II・III・aVF、側壁 I・aVL・V5・V6、前壁中隔 V1〜V4。",
    ],
    vector: "QRS の初めの矢印が上へ向かう（死んだ下壁から遠ざかる）ので、II・III・aVF の初めが下向き（Q 波）になる。",
  },
];

export const exampleById = new Map(ECG_EXAMPLES.map((example) => [example.id, example]));

/** {pr} などを計測値に置きかえる */
export function fillMeasures(text: string, measures: Record<string, number | null>): string {
  return text.replace(/\{(\w+)\}/g, (_, key: string) => {
    const v = measures[key];
    return v === null || v === undefined ? "—" : String(Math.round(v));
  });
}

/** 心臓の電気の向き（3D）で見られる見本 */
export const VECTOR_EXAMPLES = ECG_EXAMPLES.filter((example) => example.vector);

/** 電気の向きの画面で学ぶこと・覚えること */
export const VECTOR_LESSON = {
  goals: [
    "心臓の電気の向き（矢印）が、1拍の間に P → QRS → T とループを描いて回ることが分かる",
    "誘導は電気の矢印を決まった向きから見たもので、矢印が誘導の＋（電極の方）へ向かうと上向き、遠ざかると下向きの波になることが分かる",
    "正常の 12誘導で aVR が下向き・V1 から V6 へ R 波が高くなるわけを、心臓の向きから説明できる",
  ],
  points: [
    "矢印が誘導の＋（電極の方）へ向かうと上向き、遠ざかると下向き、直角なら平ら（または上下が同じくらいの二相性）。",
    "手足の誘導（I・II・III・aVR・aVL・aVF）は前額面（体を前から見た面）を、胸の誘導（V1〜V6）は水平面を見る。",
    "QRS の矢印は左・下・少し後ろへ（心尖の向き・厚い左心室の向き）。だから II・V5・V6 は上向き、aVR は下向き。",
    "電気軸（前額面の QRS の向き）の正常はおよそ −30°〜＋90°（本によっては ＋110° まで）。I と aVF の向きでおおまかに分かる。",
    "誘導の組と見る壁: 下壁 II・III・aVF、側壁 I・aVL・V5・V6、前壁中隔 V1〜V4。",
  ],
};

/** 電極の貼り方の画面で覚えること */
export const ELECTRODE_POINTS = [
  "胸の電極: V1 第4肋間の胸骨右縁（赤）・V2 第4肋間の胸骨左縁（黄）・V4 第5肋間と鎖骨中線の交わる所（茶）・V3 V2 と V4 の真ん中（緑）・V5 V4 の高さの前腋窩線（黒）・V6 V4 の高さの中腋窩線（紫）。",
  "肋間は胸骨角（胸骨柄と胸骨体のつなぎ目。第2肋骨がつく）から数える。第1肋骨は鎖骨の陰で触れにくいので、上から数えない。",
  "手足: 右手 赤・左手 黄・左足 緑・右足 黒（右足はアース）。",
  "V5・V6 は肋間に沿って下げず、V4 と同じ高さのまま横へ。電極の位置がずれると波形が変わり、読みまちがいのもとになる。",
];

/** 読む練習の問題: 見本を1つ選び、名前を4択で（まちがいの2つは同じまとまりから選ぶと、見分けの練習になる） */
export function exampleQuestion(rng: Rng, avoid: Set<string>): { example: EcgExample; question: MotionQuestion } {
  const take = <T>(list: T[], count: number): T[] => {
    const pool = [...list];
    const out: T[] = [];
    while (out.length < count && pool.length) out.push(pool.splice(Math.floor(rng() * pool.length) % pool.length, 1)[0]);
    return out;
  };
  const pool = ECG_EXAMPLES.filter((example) => !avoid.has(example.id));
  const [example] = take(pool.length ? pool : ECG_EXAMPLES, 1);
  const near = take(ECG_EXAMPLES.filter((other) => other.group === example.group && other !== example).map((other) => other.ja), 2);
  const far = take(ECG_EXAMPLES.filter((other) => other.group !== example.group).map((other) => other.ja), 3 - near.length);
  const choices = take([...near, ...far], 3);
  const answer = Math.floor(rng() * 4) % 4;
  choices.splice(answer, 0, example.ja);
  return { example, question: { prompt: "この心電図は？", choices, answer, explain: example.look.slice(0, 2).join(" ") } };
}
