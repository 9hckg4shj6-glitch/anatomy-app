/**
 * 動きの図鑑の新しい模型の動き（docs/動きの図鑑.md「動きを増やす」）の内容: 骨格筋の収縮（滑走説）・嚥下・胎児循環。
 * 3Dに依らない内容（時期の名前と説明・学ぶこと・覚えること・確かめるの問題・グラフの値）だけ。
 * 模型は src/motion-models/（sarcomere.ts・swallow.ts・fetal.ts）、画面は src/ui/schematic-scene.ts
 */
import type { CycleSpan } from "./motions";
import type { MotionQuestion, Rng } from "./motion-quiz";
import { sarcomereState, SARCOMERE_SPANS } from "./motion-models/sarcomere";
import { birthState, FETAL_SPANS } from "./motion-models/fetal";
import { cupula, headSpeed, VESTIBULAR_SPANS } from "./motion-models/vestibular";
import { swallowState, SWALLOW_SPANS, SWALLOW_STEPS } from "./motion-models/swallow";

export interface SchematicSpanText {
  ja: string;
  note: string;
  look?: string;
  why?: string;
  /** 光らせる札（模型の札の key） */
  focus?: string[];
}

/** 知識の4択（その区分で止めて問う）。choices の 0 番が正解（出すときに並べかえる） */
export interface SchematicQuestion {
  span: string;
  prompt: string;
  choices: string[];
  explain: string;
}

export interface SchematicSeries {
  label: string;
  /** グラフの右の説明 */
  legend: string;
  color: string;
  value: (u: number) => number;
  min: number;
  max: number;
}

export interface SchematicMotionInfo {
  id: string;
  ja: string;
  en: string;
  /** 模型の説明（欄の頭） */
  setup: string;
  /** 1周の長さ（秒。「1倍」の速さ）と、ふだんの速さ */
  period: number;
  speed: number;
  /** 速さの横の「1回 約◯秒」の言葉 */
  unit: string;
  spans: CycleSpan[];
  text: Record<string, SchematicSpanText>;
  goals: string[];
  points: string[];
  related: string[];
  facts?: [string, string][];
  /** グラフ（1周の値の流れ）。無ければ出さない */
  series?: SchematicSeries[];
  questions: SchematicQuestion[];
  credit: string;
  /** 番号つきの動きの一覧（嚥下の咽頭期の ①〜⑥ など）。value が 0.5 を越えている間を「いま」として光らせ、押すと at（u）へ */
  steps?: { title: string; lead?: string; items: { mark: string; label: string; note: string; at: number; value: (u: number) => number }[] };
  /** 3Dで動く流れ・点の色の意味（嚥下の空気の流れなど）。「見る」のタブに出す。color が無い行は説明だけ */
  marks?: { color?: string; label: string }[];
}

// ---------------------------------------------------------------- 骨格筋の収縮（滑走説）

const muscleContraction: SchematicMotionInfo = {
  id: "muscle-contraction", ja: "骨格筋の収縮（滑走説）", en: "sliding filament mechanism",
  setup: "筋原線維の1つのサルコメア（Z線から Z線まで）と、両どなりのサルコメアの半分です。アクチン・トロポミオシン・トロポニン・ミオシン頭部は、電子顕微鏡で測られた分子の形から作り、並びも本物と同じ六角形です。手前の半分を切り取って、中を見せています。分子どうしの大きさの比は本物に合わせ、長さの向きだけ約9分の1に縮めました（そのままでは細長すぎて入らないため）。太いフィラメント（ミオシン）と細いフィラメント（アクチン）は長さを変えず、重なりが増えてサルコメアが 2.6 µm から 2.0 µm に縮みます。頭部は、アクチンについたまま首の部分（レバーアーム）だけが倒れて、細いフィラメントを引きます。実際の1回の首振りは数十ミリ秒で、ここでは順番が分かるよう引き延ばしています。",
  period: 10, speed: 0.5, unit: "1回",
  spans: SARCOMERE_SPANS,
  text: {
    rest: {
      ja: "弛緩している（静止）", note: "Ca²⁺ が少なく、トロポミオシンがアクチンの結合部位をふさいでいる。ミオシン頭部は ADP と Pi を持って構えているが、結合できない。",
      look: "細いフィラメントに巻きつく紫の糸（トロポミオシン）と、橙の頭部。", why: "結合部位がふさがれているので、頭部があってもクロスブリッジはできない（筋はゆるんだまま）。", focus: ["tropomyosin", "head"],
    },
    excite: {
      ja: "興奮が伝わる", note: "運動神経からの刺激で筋の膜に活動電位が起き、T管（横行小管）を通って筋線維の奥へ伝わる。",
      look: "上の膜を光が走り、T管（膜から奥へ落ちこむ管）へ入っていく。", why: "T管は筋の膜が筋線維の中へ落ちこんだ管で、筋小胞体の終末槽と接している（三つ組）。奥の筋原線維まで一斉に興奮を伝える（興奮収縮連関）。", focus: ["t-tubule"],
    },
    calcium: {
      ja: "Ca²⁺ が出る", note: "筋小胞体から Ca²⁺ が出て、トロポニン（トロポニンC）に結合する。トロポニンの形が変わってトロポミオシンがずれ、アクチンの結合部位が出る。",
      look: "T管の両わきのふくろ（終末槽）から黄緑の粒（Ca²⁺）が出て、トロポニンへ。", why: "Ca²⁺ は収縮の「スイッチ」。Ca²⁺ が無いと、ATP があっても筋は縮まない。", focus: ["calcium", "troponin", "tropomyosin", "sr"],
    },
    bind: {
      ja: "クロスブリッジができる", note: "構えていたミオシン頭部が、出てきた結合部位でアクチンに結合する（クロスブリッジ）。",
      look: "橙の頭部が青い細いフィラメントへのびて結合し、赤に変わる。", why: "頭部は、ATP を分解したエネルギーをためた形（ADP と Pi を持つ構え）で待っている。", focus: ["head", "actin"],
    },
    stroke: {
      ja: "首を振って滑らせる", note: "頭部が Pi・ADP を放して首を振り（パワーストローク）、アクチンを M線の向きへたぐり寄せる。ATP が結合すると離れ、ATP を分解して構え直し、また結合する。これをくり返して、サルコメアが短くなる。",
      look: "上の目盛り: A帯（橙）は変わらず、I帯（青）と H帯（黄）が狭くなる。Z線が中央へ寄る。", why: "フィラメントそのものは縮まず、重なりが増える（滑走説）。頭部はばらばらの時刻に首を振るので、どこかで必ずつかんでいて、滑り戻らない。", focus: ["head", "a-band", "i-band", "h-band", "z-line"],
    },
    release: {
      ja: "Ca²⁺ が戻る", note: "刺激が止まると、Ca²⁺ ポンプ（ATP を使う）が Ca²⁺ を筋小胞体へ戻す。トロポミオシンが結合部位をふたたびふさぎ、頭部は ATP が結合して離れたまま構え直す。",
      look: "黄緑の粒が筋小胞体へ戻り、頭部が黄から橙へ。", why: "弛緩にも ATP が要る（Ca²⁺ ポンプ・頭部を離す）。死後に ATP が無くなると頭部が離れず、筋が固まる（死後硬直）。", focus: ["calcium", "sr", "head"],
    },
    relax: {
      ja: "元の長さに戻る", note: "クロスブリッジが無くなると、拮抗筋や重力、タイチン（コネクチン）の弾性で、サルコメアは元の長さへ伸ばされる。",
      look: "Z線が外へ戻り、I帯・H帯が広がる。タイチンのばねが伸びる。", why: "筋は自分では伸びない（縮むだけ）。伸ばすのは反対の向きの力。", focus: ["titin", "z-line"],
    },
  },
  goals: [
    "サルコメアの帯（A帯・I帯・H帯・Z線・M線）と、縮むときに狭くなる帯・変わらない帯を言える",
    "興奮から収縮までの順番（活動電位 → T管 → 筋小胞体の Ca²⁺ → トロポニン → クロスブリッジ）を説明できる",
    "ATP が、首振りだけでなく頭部を離すことと Ca²⁺ を戻すこと（弛緩）にも要ることが分かる",
  ],
  points: [
    "縮むと: A帯（太いフィラメントの長さ）は変わらず、I帯と H帯が狭くなり、Z線どうしが近づく（滑走説）",
    "Ca²⁺ は筋小胞体から出てトロポニン C に結合し、トロポミオシンがずれてアクチンの結合部位が出る",
    "ATP の役割: ミオシン頭部をアクチンから離す・ATP の分解で頭部を構え直す・Ca²⁺ ポンプで Ca²⁺ を筋小胞体へ戻す",
    "死後硬直: ATP が無くなり、頭部がアクチンから離れない",
    "骨格筋の T管は A帯と I帯の境で、筋小胞体の2つの終末槽とともに三つ組（トライアド）をつくる",
  ],
  related: ["striated-muscle", "skeletal-muscle"],
  facts: [
    ["サルコメアの長さ", "弛緩 約 2.6 µm → 収縮 約 2.0 µm（模型の値。いちばん力が出るのは約 2.0〜2.2 µm）"],
    ["太いフィラメント", "約 1.6 µm（＝A帯。縮んでも変わらない）"],
    ["細いフィラメント", "Z線から約 1.0 µm"],
    ["首振り1回で滑る長さ", "約 10 nm（レバーアームが約 70° 倒れる）"],
    ["並び", "太いフィラメントの間は約 45 nm。1本の太いフィラメントを6本の細いフィラメントが囲む"],
  ],
  marks: [
    { color: "#e39a45", label: "橙の頭部: 構えている（ADP と Pi を持つ）" },
    { color: "#d8402f", label: "赤い頭部: アクチンに結合して首を振る" },
    { color: "#efd052", label: "黄の頭部: ATP が結合して離れ、構え直す" },
    { color: "#b8e34a", label: "黄緑の粒: Ca²⁺" },
    { label: "色は見分けるために付けたものです（分子に色はありません）。" },
  ],
  series: [
    { label: "長さ", legend: "サルコメアの長さ（2.6 → 2.0 µm）", color: "#2f6f9f", value: (u) => sarcomereState(u).length / 10, min: 1.9, max: 2.7 },
    { label: "Ca²⁺", legend: "細胞質の Ca²⁺", color: "#7aa516", value: (u) => sarcomereState(u).calcium, min: -0.05, max: 1.1 },
    { label: "張力", legend: "結合しているクロスブリッジ（張力の目安）", color: "#d9483b", value: (u) => sarcomereState(u).active, min: -0.05, max: 1.1 },
  ],
  questions: [
    { span: "stroke", prompt: "筋が縮んでも、長さが変わらない帯は？", choices: ["A帯", "I帯", "H帯", "サルコメア（Z線から Z線まで）"], explain: "A帯は太いフィラメントの長さなので変わらない。I帯と H帯は、フィラメントの重なりが増えて狭くなる。" },
    { span: "calcium", prompt: "筋小胞体から出た Ca²⁺ が結合するのは？", choices: ["トロポニン", "トロポミオシン", "ミオシン頭部", "アクチン"], explain: "Ca²⁺ はトロポニン（トロポニン C）に結合し、トロポミオシンをずらして、アクチンの結合部位を出す。" },
    { span: "release", prompt: "ミオシン頭部をアクチンから離すのに要るものは？", choices: ["ATP", "Ca²⁺", "ADP と Pi", "アセチルコリン"], explain: "ATP が頭部に結合すると、頭部はアクチンから離れる。ATP が無いと離れない（死後硬直）。" },
    { span: "excite", prompt: "筋の膜の興奮を、筋線維の奥まで伝える管は？", choices: ["T管（横行小管）", "筋小胞体", "Z線", "ミトコンドリア"], explain: "T管は筋の膜が筋線維の中へ落ちこんだ管。筋小胞体の終末槽と接し、Ca²⁺ を出させる。" },
    { span: "rest", prompt: "弛緩しているとき、アクチンの結合部位をふさいでいるのは？", choices: ["トロポミオシン", "トロポニン", "タイチン（コネクチン）", "Ca²⁺"], explain: "トロポミオシンがアクチンの溝に沿って結合部位をふさいでいる。Ca²⁺ がトロポニンに結合するとずれる。" },
    { span: "relax", prompt: "縮んだサルコメアを元の長さへ戻すのは？", choices: ["拮抗筋・重力などの外の力（とタイチンの弾性）", "ミオシン頭部が反対の向きに首を振る", "Ca²⁺ がもっと増える", "アクチンが伸びる"], explain: "筋は自分では伸びない。クロスブリッジが外れたあと、外の力とタイチンの弾性で伸ばされる。" },
  ],
  credit: "分子の形は Protein Data Bank の実測の構造（細いフィラメント 6KN7・6KN8〈Yamada ら 2020。心筋で測られたもので、骨格筋とほぼ同じ形〉、アクチンに結合したミオシン頭部 5H53〈Fujii・Namba 2017〉。CC0）から作成。筋小胞体・T管・Z線・M線・筋の膜・太いフィラメントの軸は、このアプリで作った形です。動きは滑走説（A. F. Huxley・H. E. Huxley 1954）とクロスブリッジの回転（Lymn・Taylor 1971）の考え方に合わせました。",
};

// ---------------------------------------------------------------- 胎児循環と生まれたときの変化

const fetalCirculation: SchematicMotionInfo = {
  id: "fetal-circulation", ja: "胎児循環と生まれたときの変化", en: "fetal circulation",
  setup: "生まれるころの胎児を前から見た模型です。胴と頭の上を透かし、心臓は4つの部屋が見えるように切ってあります。粒は血液（赤血球）で、粒と血管の色は酸素の量（赤＝多い・紫＝まじった・青＝少ない）。光る大きな粒（1滴）が、胎盤から臍静脈・静脈管・卵円孔・頭と腕・上大静脈・動脈管・臍動脈を通って胎盤へ戻ります。最後に、生まれたときの変化（臍帯が止まる・肺が広がる・卵円孔と動脈管が閉じる）を見せます。見やすいように、手足を開き、心臓を体に対して大きめに、大動脈弓と動脈管を左へ開いて置き、拍動はゆっくりにしてあります（実際の胎児の心拍は1分に約 110〜160 回）。へその近くと胎盤の大きさ・位置も、見やすさを優先しています。",
  period: 24, speed: 0.5, unit: "1周",
  spans: FETAL_SPANS,
  text: {
    placenta: {
      ja: "胎盤で酸素をもらう", note: "胎児は肺で呼吸しない。母親の血液から胎盤で酸素と栄養をもらい、酸素の多い血液が臍帯の臍静脈を通って胎児へ向かう。",
      look: "胎盤の中で粒が青から赤に変わり、臍帯の太い管（臍静脈）を赤い粒が進む。", why: "臍帯では、静脈（臍静脈）に酸素の多い血液、動脈（臍動脈）に酸素の少ない血液が流れる（胎児の心臓から出ていくのが動脈）。", focus: ["placenta", "umbilical-vein"],
    },
    "ductus-venosus": {
      ja: "静脈管で肝臓を素通り", note: "臍静脈の血液の約半分は、静脈管を通って肝臓を素通りし、下大静脈へ入る。残りは肝臓を通ってから下大静脈へ。",
      look: "肝臓の中の近道（静脈管）。下大静脈で、下半身からの青い血液とまじる。", why: "酸素の多い血液を、なるべく薄めずに心臓へ届けるため。", focus: ["ductus-venosus", "liver", "ivc"],
    },
    "foramen-ovale": {
      ja: "卵円孔で左心房へ", note: "下大静脈の酸素の多い血液は、右心房に入ると、心房中隔の卵円孔を通って左心房へ流れ、左心室へ。",
      look: "右心房と左心房の間の穴（卵円孔）と、左心房の側の弁（一次中隔）。弁は右から左へだけ開く（手前の大動脈は透かしてある）。", why: "胎児では肺に血液がほとんど流れないので、肺から左心房へ戻る血液が少なく、右心房の圧のほうが高い。だから右 → 左へ流れる。", focus: ["foramen-ovale", "ra", "la"],
    },
    head: {
      ja: "頭と腕へ", note: "左心室から大動脈へ出た血液は、まず頭と腕へ行く動脈に分かれる。胎児でいちばん酸素の多い動脈血が、育っていく脳と心臓（冠状動脈）に届く。頭からの血液は上大静脈で右心房へ戻る。",
      look: "大動脈の初めの枝へ行く 1滴。帰りの上大静脈の粒は青い。", why: "卵円孔を通った酸素の多い血液が左心室から出るので、頭（脳）がいちばん酸素の多い血液を受け取る。", focus: ["aorta", "head", "svc"],
    },
    "ductus-arteriosus": {
      ja: "動脈管で肺を素通り", note: "上大静脈から右心房に戻った酸素の少ない血液は、右心室から肺動脈へ。ところが大部分は肺へ行かず、動脈管を通って大動脈（下行大動脈）へ入る。",
      look: "肺動脈と大動脈をつなぐ太い管（動脈管）。つぶれた肺へ行く粒は少ない。", why: "つぶれた肺の血管は縮んでいて抵抗が高い。抵抗の低い動脈管・大動脈・胎盤の側へ流れる。", focus: ["ductus-arteriosus", "pulmonary-trunk", "lung"],
    },
    "umbilical-arteries": {
      ja: "臍動脈で胎盤へ戻る", note: "下行大動脈の血液は下半身へ行き、内腸骨動脈から分かれた2本の臍動脈で胎盤へ戻って、また酸素をもらう。",
      look: "臍から臍帯へ出る2本の細い管（臍動脈）。", why: "胎児の心臓から出る血液の約4割が胎盤へ行く。", focus: ["umbilical-arteries", "placenta"],
    },
    birth: {
      ja: "生まれると", note: "臍帯が止まり、産声で肺が広がると、肺へ血液がどっと流れる。左心房の圧が上がって卵円孔の弁が閉じ、動脈管は血液の酸素が増えて縮み、閉じる。",
      look: "肺が広がり、卵円孔の弁が閉じ、動脈管・臍帯の流れが止まる。左の心臓の粒が赤、右の心臓の粒が青に分かれる。", why: "肺の血管の抵抗が下がって右心の圧が下がり、肺から戻る血液で左心房の圧が上がる（右と左の圧の高い・低いが逆になる）。", focus: ["lung", "foramen-ovale", "ductus-arteriosus"],
    },
    after: {
      ja: "生まれた後", note: "肺循環と体循環が分かれ、一続きにつながる。閉じた通り道は、卵円窩・動脈管索・静脈管索・肝円索・臍動脈索として残る。",
      look: "札の名前が、閉じたあとに残るものの名前に変わる。", why: "閉じないと病気になる（動脈管開存症・卵円孔開存）。", focus: ["foramen-ovale", "ductus-arteriosus", "ductus-venosus", "umbilical-vein", "umbilical-arteries"],
    },
  },
  goals: [
    "胎児の3つの短絡（静脈管・卵円孔・動脈管）が、何と何をつなぐか言える",
    "酸素の多い血液が、胎盤 → 臍静脈 → 卵円孔 → 左心 → 頭（脳）へ優先して届く道すじを説明できる",
    "生まれたとき卵円孔と動脈管が閉じるわけと、閉じたあとに残るものを言える",
  ],
  points: [
    "3つの短絡: 静脈管（臍静脈 → 下大静脈。肝臓を素通り）・卵円孔（右心房 → 左心房）・動脈管（肺動脈 → 大動脈弓。肺を素通り）",
    "臍帯: 臍静脈1本（酸素の多い血液）・臍動脈2本（酸素の少ない血液）",
    "生まれると、肺が広がって肺の血管の抵抗が下がり、左心房の圧が右心房より高くなって卵円孔が閉じる。動脈管は血液の酸素が増え、プロスタグランジンが減ると縮んで閉じる",
    "残るもの: 卵円孔 → 卵円窩、動脈管 → 動脈管索、静脈管 → 静脈管索、臍静脈 → 肝円索、臍動脈 → 臍動脈索（内側臍ヒダ）",
    "動脈管が閉じないと動脈管開存症（PDA）",
  ],
  related: ["placenta", "umbilical-vein", "umbilical-arteries", "ductus-venosus", "foramen-ovale-of-heart", "fossa-ovalis", "ductus-arteriosus", "ligamentum-arteriosum",
    "fissure-for-ligamentum-venosum", "inferior-vena-cava", "superior-vena-cava", "right-atrium", "left-atrium"],
  facts: [
    ["臍静脈", "酸素飽和度 約 80%（胎児でいちばん高い）"],
    ["上行大動脈（頭へ）", "約 65%"],
    ["下行大動脈（下半身・胎盤へ）", "約 55〜60%"],
    ["上大静脈", "約 40%"],
    ["胎盤へ行く血液", "両心室から出る血液の約 40%"],
    ["肺へ行く血液", "約 10%（生まれると右心室から出る血液の全部）"],
  ],
  marks: [
    { color: "#d42a2f", label: "赤: 酸素の多い血液（酸素飽和度 80% 以上）" },
    { color: "#8a3fae", label: "紫: まじった血液（60% 前後）" },
    { color: "#3557c4", label: "青: 酸素の少ない血液（40% 前後）" },
    { color: "#c9a98a", label: "うすい茶のひも: 閉じた短絡の跡（索）" },
  ],
  series: [
    { label: "臍帯", legend: "臍帯の血流（胎盤へ 約 40% → 0）", color: "#b2475a", value: (u) => 0.4 * (1 - birthState(u).cord), min: -0.03, max: 0.5 },
    { label: "動脈管", legend: "動脈管を通る血液（約 45% → 0）", color: "#8b47b3", value: (u) => 0.45 * (1 - birthState(u).ductus), min: -0.03, max: 0.55 },
    { label: "肺", legend: "肺へ流れる血液（約 10% → 右心室の全部）", color: "#2f6f9f", value: (u) => 0.1 + 0.9 * birthState(u).lungs, min: -0.05, max: 1.1 },
  ],
  questions: [
    { span: "placenta", prompt: "胎児で、酸素をいちばん多く含む血液が流れる血管は？", choices: ["臍静脈", "臍動脈", "肺動脈", "上大静脈"], explain: "胎盤で酸素をもらった血液は臍静脈を通る（約 80%）。臍動脈は胎児の体から胎盤へ戻る、酸素の少ない血液。" },
    { span: "ductus-venosus", prompt: "静脈管がつないでいるのは？", choices: ["臍静脈と下大静脈", "肺動脈と大動脈", "右心房と左心房", "臍動脈と内腸骨動脈"], explain: "静脈管は臍静脈の血液を、肝臓を素通りさせて下大静脈へ送る。生まれた後は静脈管索になる。" },
    { span: "foramen-ovale", prompt: "胎児の卵円孔を血液が流れる向きは？", choices: ["右心房 → 左心房", "左心房 → 右心房", "右心室 → 左心室", "肺動脈 → 大動脈"], explain: "胎児では右心房の圧のほうが高いので、下大静脈からの酸素の多い血液が右心房から左心房へ流れる。" },
    { span: "ductus-arteriosus", prompt: "動脈管がつないでいるのは？", choices: ["肺動脈と大動脈", "上大静脈と下大静脈", "臍静脈と門脈", "右心房と左心房"], explain: "動脈管は肺動脈（の分かれ目）と大動脈弓をつなぎ、右心室からの血液の大部分に肺を素通りさせる。" },
    { span: "umbilical-arteries", prompt: "臍帯の中の臍動脈は何本？", choices: ["2本", "1本", "3本", "4本"], explain: "臍帯には臍静脈1本と臍動脈2本が通る。臍動脈は内腸骨動脈から分かれる。" },
    { span: "birth", prompt: "生まれたあと卵円孔が閉じる、いちばんのわけは？", choices: ["肺が広がって、左心房の圧が右心房より高くなる", "動脈管が開く", "臍静脈の血流が増える", "右心室の壁が厚くなる"], explain: "肺へ血液が流れて左心房に戻る血液が増え、左心房の圧が上がるので、左心房の側の弁（一次中隔）が中隔に押しつけられて閉じる。" },
    { span: "after", prompt: "動脈管が閉じたあとに残るものは？", choices: ["動脈管索", "卵円窩", "静脈管索", "肝円索"], explain: "動脈管 → 動脈管索、卵円孔 → 卵円窩、静脈管 → 静脈管索、臍静脈 → 肝円索、臍動脈 → 臍動脈索。" },
  ],
  credit: "体は MakeHuman の赤ちゃんの形（CC0）、胎盤は HuBMAP Human Reference Atlas の3D参照臓器（CC BY 4.0）、心臓・脳・肝臓・腎臓は BodyParts3D（© ライフサイエンス統合データベースセンター、CC BY 4.0。大人の形を縮めたもの）、肺は Z-Anatomy（CC BY-SA 4.0）から作成。血管・臍帯・卵円孔の弁は、このアプリで作った形です。流れの割合と酸素飽和度は、胎児循環の教科書の目安（両心室の拍出量の合計に対する割合）。",
};

// ---------------------------------------------------------------- ものを飲み込む（嚥下）

const swallowing: SchematicMotionInfo = {
  id: "swallowing", ja: "ものを飲み込む（嚥下）", en: "swallowing",
  setup: "頭と首を真ん中で切った断面（矢状断）を、右から見た模型です。断面は、このアプリの全身の立体（BodyParts3D など）を真ん中で切った本物の形で、脳・頭蓋・背骨・舌・鼻腔・喉頭・気管・食道の位置関係がそのまま見られます。黄色の塊が食塊（飲み込む食べ物）。空気の道の中を流れる筋と矢印が息で、吸うときは水色で鼻から気管へ、吐くときは灰色で気管から鼻へ流れます（狭い所ほど速い）。口腔期（自分で動かす＝随意）→ 咽頭期・食道期（反射と蠕動で進む＝不随意）の順に見せ、咽頭期は ①鼻咽腔閉鎖 ②舌背挙上 ③喉頭挙上 ④声門閉鎖 ⑤咽頭収縮 ⑥食道入口部開大 の6つの動きを、赤い矢印と点線の丸と番号で示します。「誤嚥」を選ぶと、喉頭が十分に上がらず閉じきらないときに、食べ物が気管へ入る様子が見られます。実際の咽頭期は 0.5〜1 秒ほどで、ここでは順番が分かるよう引き延ばしています。",
  period: 12, speed: 0.5, unit: "1回",
  spans: SWALLOW_SPANS,
  text: {
    prep: {
      ja: "口腔準備期（口の中でまとめる）", note: "かんだ食べ物を唾液とまぜ、舌の上でひとまとめにする（食塊）。舌の後ろと軟口蓋で口の奥を閉じて、食塊を口の中にとどめる。この間は鼻で息をしている。自分の意思で動かす（随意）。",
      look: "舌の上の黄色の食塊と、鼻と気管の間を行き来する空気の流れ（矢印の向き）。咽頭は上から咽頭鼻部・咽頭口部・咽頭喉頭部。", why: "軟口蓋は下がっていて、鼻から喉頭への空気の道が開いている。", focus: ["tongue", "bolus", "breath", "pharynx-naso", "pharynx-oro", "pharynx-laryngo"],
    },
    oral: {
      ja: "口腔期（舌で咽頭へ送る・随意）", note: "舌の先を上の歯の裏（硬口蓋）につけ、舌の山を前から後ろへ口蓋に押しつけて、食塊を咽頭へ送る。自分の意思で動かす（随意運動）。",
      look: "舌の先が上がり、舌の盛り上がりが後ろへ動いて食塊を押す。", why: "舌の筋（舌下神経が支配）が働く。ここまでは自分で止められる。", focus: ["tongue", "hard-palate", "bolus"],
    },
    trigger: {
      ja: "咽頭期 ①〜④（道をふさぐ）", note: "食塊が咽頭に入ると嚥下反射が起き、ここからは自分では止められない（不随意）。①鼻咽腔閉鎖（軟口蓋が上がる）→ ②舌背挙上（舌の背が口蓋に押しつけられる）→ ③喉頭挙上（舌骨と喉頭が前上へ）→ ④声門閉鎖。息も止まる。",
      look: "赤い番号の順に、軟口蓋と咽頭の後ろの壁が合わさる所（①）・舌の背（②）・喉頭の前の矢印（③）・声門の丸（④）。", why: "食べ物が鼻へ逆流しないよう鼻への道を（①）、口へ戻らないよう口の側を（②）、気管へ入らないよう喉頭への道を（③④）ふさぐ。延髄の嚥下中枢が順番を決める。", focus: ["soft-palate", "tongue", "hyoid", "larynx"],
    },
    pharyngeal: {
      ja: "咽頭期 ⑤⑥（絞って食道へ）", note: "⑤咽頭収縮: 舌根が後ろへ、咽頭の後ろの壁（咽頭収縮筋）が前へ寄って、食塊の上から絞る。⑥食道入口部開大: 輪状咽頭筋がゆるみ、前上へ上がった喉頭に引かれて食道の入口が開き、食塊が食道へ入る。喉頭蓋は倒れて喉頭の入口をおおう。",
      look: "前と後ろからの2本の矢印（⑤）で、食塊の上の咽頭がつぶれていく。点線の丸（⑥）の所で食道の入口が開く。", why: "咽頭は空気と食べ物の通り道が交わる所。上から絞って咽頭を空にしてから息を再開するので、のどに食べ物が残りにくく、誤嚥を防ぐ。", focus: ["pharynx", "epiglottis", "ues", "bolus"],
    },
    esophageal: {
      ja: "食道期（蠕動で胃へ・不随意）", note: "食道入口部が閉じて逆流を防ぎ、喉頭が下がって喉頭蓋が起き上がる。食道の蠕動（食塊の後ろが縮み、前がゆるむ波）が食塊を胃へ運ぶ。自分では止められない（不随意）。",
      look: "食塊のすぐ上の食道の壁が縮み、波が下へ進む。喉頭が元の位置へ戻り、喉頭蓋が起き上がってから息を吐き始める。", why: "蠕動は自律神経（迷走神経）の働き。逆立ちしていても食べ物は胃へ進む。", focus: ["esophagus", "bolus", "ues"],
    },
    breathe: {
      ja: "呼吸に戻る", note: "飲み込んだあとは、まず息を吐いてから吸う。のどに残った物を気管へ吸いこまないための順番。",
      look: "食道期の間に息を吐き始め（灰色の流れが上へ）、ここで吸う（水色の流れが下へ）。", why: "飲み込む → 吐く の順番がくずれると、誤嚥しやすくなる。", focus: ["breath"],
    },
  },
  goals: [
    "嚥下の3つの時期（口腔期・咽頭期・食道期）を順に言え、随意か不随意かが分かる（口腔期の前に準備期がある）",
    "咽頭期の6つの動き（①鼻咽腔閉鎖 ②舌背挙上 ③喉頭挙上 ④声門閉鎖 ⑤咽頭収縮 ⑥食道入口部開大）を順に言え、それぞれが何をふさぐ・開くかを説明できる",
    "誤嚥が起きるわけと、飲み込むときに息が止まること（嚥下性無呼吸）が分かる",
  ],
  points: [
    "嚥下の3期: 口腔期（準備期を含む。随意）→ 咽頭期（嚥下反射。不随意）→ 食道期（蠕動。不随意）",
    "咽頭期: ①鼻咽腔閉鎖（軟口蓋）→ ②舌背挙上（舌の背を口蓋へ）→ ③喉頭挙上（舌骨上筋群）→ ④声門閉鎖 → ⑤咽頭収縮（舌根と咽頭収縮筋が前後から絞る）→ ⑥食道入口部開大（輪状咽頭筋がゆるむ）",
    "咽頭は喉頭・喉頭蓋と共同して、空気と食べ物の通り道を整理し、誤嚥を防ぐ",
    "咽頭は咽頭鼻部・咽頭口部・咽頭喉頭部の3つ。① で咽頭鼻部を閉じ、食塊は咽頭口部 → 咽頭喉頭部 → 食道へ進む",
    "喉頭が前上へ上がると、喉頭蓋が倒れやすくなり（喉頭の入口をおおう）、食道入口部も前へ引かれて開く",
    "飲み込む間は息が止まり（嚥下性無呼吸）、ふつうは吐くことから呼吸に戻る",
    "誤嚥: 食べ物や唾液が声門より下（気管）へ入ること。むせる（咳反射）で出すが、むせない誤嚥（不顕性誤嚥）は誤嚥性肺炎の原因になる",
  ],
  related: ["tongue", "soft-palate", "hard-palate", "pharynx", "nasopharynx", "oropharynx", "laryngopharynx", "epiglottis", "hyoid-bone", "larynx", "vocal-fold",
    "thyroid-cartilage", "cricoid-cartilage", "esophagus", "trachea", "superior-pharyngeal-constrictor", "middle-pharyngeal-constrictor", "inferior-pharyngeal-constrictor",
    "pharyngoesophageal-constriction", "mylohyoid", "digastric", "geniohyoid", "glossopharyngeal-nerve"],
  facts: [
    ["咽頭期の長さ", "約 0.5〜1 秒（この間、息が止まる）"],
    ["舌骨の動き", "前へ約 1 cm・上へ約 1.5〜2 cm（目安）"],
    ["食道を通る時間", "数秒〜10秒ほど（食べ物のかたさで変わる）"],
  ],
  series: [
    { label: "喉頭", legend: "舌骨・喉頭が上がる", color: "#c27a2c", value: (u) => swallowState(u).elevate, min: -0.05, max: 1.1 },
    { label: "喉頭蓋", legend: "喉頭蓋が倒れる・声門が閉じる", color: "#8b47b3", value: (u) => swallowState(u).epiglottis, min: -0.05, max: 1.1 },
    { label: "息", legend: "息（上＝吸う・下＝吐く。0 は止まる）", color: "#2f8fbf", value: (u) => (1 - swallowState(u).apnea) * swallowState(u).breath, min: -1.15, max: 1.15 },
  ],
  questions: [
    { span: "trigger", prompt: "咽頭期の①鼻咽腔閉鎖で、鼻へ行く道をふさぐのは？", choices: ["軟口蓋", "喉頭蓋", "舌の先", "声帯"], explain: "軟口蓋が後ろ上へ上がり、咽頭の後ろの壁と合わさって鼻咽腔を閉じる（食べ物が鼻へ逆流しない）。" },
    { span: "trigger", prompt: "咽頭期の動きで、②舌背挙上の次に起きる③は？", choices: ["喉頭挙上", "食道入口部開大", "咽頭収縮", "鼻咽腔閉鎖"], explain: "①鼻咽腔閉鎖 → ②舌背挙上 → ③喉頭挙上 → ④声門閉鎖 → ⑤咽頭収縮 → ⑥食道入口部開大。" },
    { span: "pharyngeal", prompt: "⑤咽頭収縮で、食塊を前と後ろから絞るのは？", choices: ["舌根と咽頭収縮筋", "軟口蓋と硬口蓋", "声帯と前庭ひだ", "輪状咽頭筋と食道の筋"], explain: "舌根が後ろへ、咽頭の後ろの壁（咽頭収縮筋）が前へ寄って、食塊の上から咽頭を絞る。" },
    { span: "pharyngeal", prompt: "咽頭期に、喉頭の入口に倒れてふさぐのは？", choices: ["喉頭蓋", "軟口蓋", "舌骨", "輪状軟骨"], explain: "喉頭蓋が後ろへ倒れて喉頭の入口をおおう。声門が閉じ（④）、喉頭が前上へ上がる（③）ことも誤嚥を防ぐ。" },
    { span: "pharyngeal", prompt: "⑥食道入口部開大で、ゆるんで開く筋は？", choices: ["輪状咽頭筋", "上咽頭収縮筋", "顎舌骨筋", "胸鎖乳突筋"], explain: "輪状咽頭筋（下咽頭収縮筋の下の部分）は、ふだんは縮んで食道の入口を閉じ、飲み込むときだけゆるむ。" },
    { span: "oral", prompt: "嚥下の3期のうち、随意（自分の意思で動かす）なのは？", choices: ["口腔期", "咽頭期", "食道期", "どれも不随意"], explain: "口腔期（と準備期）は随意。咽頭期は嚥下反射、食道期は蠕動で、どちらも不随意（自分では止められない）。" },
    { span: "trigger", prompt: "嚥下反射の中枢があるのは？", choices: ["延髄", "大脳皮質の運動野", "小脳", "脊髄の頸髄"], explain: "延髄の嚥下中枢（孤束核・疑核など）が、多くの筋を決まった順番で働かせる。" },
    { span: "esophageal", prompt: "食塊を胃へ運ぶ食道の動きは？", choices: ["蠕動", "分節運動", "振子運動", "重力だけで落ちる"], explain: "食塊の後ろが縮み前がゆるむ波（蠕動）が下へ進む。逆立ちしても食べ物は胃へ進む。" },
    { span: "breathe", prompt: "飲み込んだあと、呼吸はふつうどちらから始まる？", choices: ["吐く", "吸う", "どちらでも同じ", "しばらく止まったまま"], explain: "吐くことから始めると、のどに残った物を気管へ吸いこみにくい。" },
  ],
  marks: [
    { color: "#3cb7ef", label: "水色の流れと矢印: 吸う空気（鼻の穴 → 鼻腔 → 咽頭 → 気管）" },
    { color: "#9ea8b8", label: "灰色の流れと矢印: 吐く空気（気管 → 咽頭 → 鼻腔 → 鼻の穴）" },
    { label: "流れは空気の道の幅いっぱいに広がり、狭い所ほど速くなります。飲み込んでいる間は息が止まるので、流れも止まって消えます（嚥下性無呼吸）。" },
    { color: "#f2a833", label: "橙の粒: 気管へ入った食べ物（「誤嚥」を選んだとき）" },
  ],
  steps: {
    title: "咽頭期の6つの動き",
    lead: "番号の順に始まる（嚥下反射。不随意）。押すとその所へ。",
    items: SWALLOW_STEPS.map((step) => ({ mark: step.mark, label: step.label, note: step.note, at: step.at, value: (u: number) => swallowState(u)[step.key] })),
  },
  credit: "断面の形は BodyParts3D（© ライフサイエンス統合データベースセンター、CC BY 4.0）と Z-Anatomy（CC BY-SA 4.0）の立体を正中で切ったもの（喉頭・口蓋の一部はこのアプリで作った形）。動きは断面をなめらかにずらして作った模型で、咽頭期の動きは、嚥下の図でよく使う ①鼻咽腔閉鎖 ②舌背挙上 ③喉頭挙上 ④声門閉鎖 ⑤咽頭収縮 ⑥食道入口部開大 の順に始まるようにし（実際は 0.5〜1 秒の間にほぼ重なって起こる）、時間は引き延ばしています。",
};

// ---------------------------------------------------------------- 頭を回すと（半規管）

const headTurn: SchematicMotionInfo = {
  id: "head-turn", ja: "頭を回すと（半規管）", en: "semicircular canals and head rotation",
  setup: "回転いすで回るときの、左右の内耳の模型です（透かした頭の中に、内耳を約5倍に拡大）。カメラは頭といっしょに回るので、外の輪（まわりの景色）が反対へ回って見えます。右に、半規管の根もと（膨大部）を大きくしてあります。実際には、回り続けて感じなくなるまで20秒前後かかりますが、ここでは短く縮めています。「見る」で頭の回し方を変えると、働く管が変わります。",
  period: 8, speed: 0.5, unit: "1回",
  spans: VESTIBULAR_SPANS,
  text: {
    rest: {
      ja: "止まっている", note: "クプラはまっすぐ。前庭神経は、止まっているときも左右同じ頻度で信号を送り続けている。",
      look: "右の拡大図の神経を、黄色い粒（信号）が一定の間隔で流れる。", why: "ふだんから信号を送っているので、増える（興奮）と減る（抑制）の両方で、回る向きを伝えられる。", focus: ["nerve", "cupula"],
    },
    start: {
      ja: "回り始める", note: "頭（管の壁）が先に動き、中の内リンパは慣性で取り残される。頭から見ると液が反対へ押す形になり、クプラが曲がる。左へ回るなら、左の外側半規管が興奮し、右は抑制される。",
      look: "半規管の色。赤＝興奮、青＝抑制。左右の対になる管は、いつも反対の色。", why: "左右の管が鏡の形に向き合っているので、同じ回転でクプラの曲がる向きが逆になる。脳は左右の差から向きを知る。", focus: ["left-lateral", "right-lateral", "cupula"],
    },
    steady: {
      ja: "同じ速さで回り続ける", note: "内リンパが頭に追いつき、クプラは自分の弾性でまっすぐに戻る。目を閉じていると、回っている感じが消えていく。",
      look: "頭は回り続けているのに、管の色が元に戻っていく。グラフでは「回る速さ」は高いまま、「クプラ」は下がる。", why: "半規管が感じるのは回る速さそのものではなく、速さの変化（回転の加速度）。", focus: ["cupula", "room"],
    },
    stop: {
      ja: "止まる", note: "頭は止まるが、内リンパは慣性で流れ続ける。クプラは回り始めと反対へ曲がり、興奮と抑制が左右で入れかわる。",
      look: "赤と青が、回り始めと入れかわる。", why: "止まるときの加速度は、回り始めと反対の向き。だから、反対へ回っているように感じる（目が回る）。", focus: ["left-lateral", "right-lateral", "cupula"],
    },
    after: {
      ja: "落ち着く", note: "内リンパも止まり、クプラがまっすぐに戻る。回っている感じと、眼のゆれ（回転後眼振）がおさまる。",
      look: "神経の粒の間隔が、ふだんの間隔へ戻る。", why: "脳は前庭からの信号を少し長く保つので、感じる時間はクプラが戻る時間より長い。", focus: ["nerve", "cupula"],
    },
  },
  goals: [
    "半規管が感じるのは「回る速さの変化」で、同じ速さで回り続けると感じなくなることを説明できる",
    "頭を左へ回し始めたとき、左と右の外側半規管のどちらが興奮するかを言える",
    "うなずく・首をかしげる向きで、働く半規管が変わることが分かる",
  ],
  points: [
    "半規管＝回転の加速度。卵形嚢・球形嚢（耳石器）＝直線の加速度と頭の傾き",
    "外側半規管は、頭を回した側が興奮する（左へ回す → 左が興奮、右が抑制）",
    "うなずく向き＝左右の前半規管が興奮し、後半規管が抑制される。上を向く向きはその反対",
    "左の前半規管と右の後半規管（右の前と左の後ろも）は、ほぼ同じ面にある対",
    "外側半規管は卵形嚢へ向かう流れで、前・後半規管は卵形嚢から離れる流れで興奮する",
    "前庭動眼反射: 頭が動くと眼が反対へ動き、見ているものがぶれない",
  ],
  related: ["semicircular-canals", "lateral-semicircular-canal", "anterior-semicircular-canal", "posterior-semicircular-canal", "ampullary-crest", "utricle", "vestibular-nerve", "vestibular-nuclei"],
  facts: [
    ["クプラが戻る時間", "時定数 約4〜7秒"],
    ["回っている感じが消えるまで", "時定数 約15〜20秒（脳が信号を長く保つ）"],
  ],
  marks: [
    { color: "#ff4b26", label: "興奮している半規管（神経の信号がふえる）" },
    { color: "#3f5fb8", label: "抑制されている半規管（信号がへる）" },
    { color: "#7fdbff", label: "内リンパ（動きは大げさにしてある。実際のずれはごくわずか）" },
    { color: "#ffd133", label: "前庭神経の信号。間隔が短いほど頻度が高い" },
  ],
  series: [
    { label: "速さ", legend: "頭の回る速さ", color: "#8a6d1f", value: headSpeed, min: -0.1, max: 1.1 },
    { label: "クプラ", legend: "クプラの曲がり（上＝回り始めの向き）", color: "#1f7f99", value: cupula, min: -1.1, max: 1.1 },
  ],
  questions: [
    { span: "start", prompt: "頭を左へ回し始めたとき、興奮するのは？", choices: ["左の外側半規管", "右の外側半規管", "左の卵形嚢", "右の前半規管"], explain: "外側半規管は、頭を回した側が興奮する。反対側の外側半規管は抑制される。" },
    { span: "steady", prompt: "同じ速さで回り続けると、回っている感じが消えるのはなぜ？", choices: ["内リンパが頭に追いつき、クプラがまっすぐに戻るから", "有毛細胞が疲れて壊れるから", "内リンパが無くなるから", "前庭神経が切れるから"], explain: "半規管は回る速さの変化を感じる。速さが変わらなければ、クプラは自分の弾性で戻る。" },
    { span: "stop", prompt: "回転いすが急に止まったとき、感じるのは？", choices: ["反対へ回っている感じ", "同じ向きへもっと速く回る感じ", "まっすぐ落ちる感じ", "何も感じない"], explain: "内リンパが流れ続けてクプラを反対へ曲げるので、反対へ回っているように感じる。" },
    { span: "rest", prompt: "回転の加速度を感じる、半規管の根もとの感覚器は？", choices: ["膨大部稜", "平衡斑", "コルチ器", "耳石"], explain: "膨大部稜の有毛細胞が、クプラの曲がりを感じる。平衡斑は卵形嚢・球形嚢にあり、直線の加速度と傾きを感じる。" },
    { span: "start", prompt: "クプラを曲げる内リンパの流れは、なぜ起こる？", choices: ["頭が動いても、内リンパが慣性で取り残されるから", "有毛細胞が内リンパを吐き出すから", "血圧が上がるから", "鼓膜の振動が伝わるから"], explain: "管の壁は頭といっしょに動くが、中の液は慣性で遅れる。そのずれがクプラを押す。" },
    { span: "after", prompt: "頭が動いても見ているものがぶれないよう、眼を反対へ動かす反射は？", choices: ["前庭動眼反射", "対光反射", "角膜反射", "伸張反射"], explain: "半規管の信号が前庭神経核から眼を動かす神経の核へ伝わり、眼が頭と反対へ動く。" },
  ],
  credit: "内耳の形は IE-Map（Ahmadi ほか、Scientific Reports 2021、CC BY 4.0。63人の MRI の平均）を軽くし、左右に置いたもの。半規管の面の向きは、文献の平均的な向き（Della Santina ほか、JARO 2005）におおよそ合わせて回してあります。どの管が働くかは、頭の回転の軸と管の軸から計算しています。頭・クプラの拡大図・時間は模式です。",
};

export const SCHEMATIC_MOTIONS: SchematicMotionInfo[] = [muscleContraction, fetalCirculation, swallowing, headTurn];
export const schematicMotionById = new Map(SCHEMATIC_MOTIONS.map((m) => [m.id, m]));

// ---------------------------------------------------------------- 確かめる

const pick = <T>(rng: Rng, list: readonly T[]): T => list[Math.floor(rng() * list.length) % list.length];
function shuffle<T>(rng: Rng, list: T[]): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** 区分の中ほど（30〜70%）の位置 */
export const spanMiddle = (span: CycleSpan, rng: Rng): number => span.from + (span.to - span.from) * (0.3 + 0.4 * rng());

/**
 * 止めた時点を問う4択: ① 今の時期の名前（区分が4つ以上のとき）② その区分の知識の問題。半分ずつ
 */
export function schematicQuestion(rng: Rng, info: SchematicMotionInfo): MotionQuestion {
  if (rng() < 0.45 && info.spans.length >= 4) {
    const span = pick(rng, info.spans);
    const others = shuffle(rng, info.spans.filter((s) => s.key !== span.key)).slice(0, 3);
    const choices = shuffle(rng, [span, ...others]);
    return {
      u: spanMiddle(span, rng), prompt: "止めた時点で起きていることは？",
      choices: choices.map((s) => info.text[s.key].ja), answer: choices.indexOf(span),
      explain: `${info.text[span.key].ja}: ${info.text[span.key].note}`,
    };
  }
  const q = pick(rng, info.questions);
  const span = info.spans.find((s) => s.key === q.span) ?? info.spans[0];
  const order = shuffle(rng, q.choices.map((_, i) => i));
  return { u: spanMiddle(span, rng), prompt: q.prompt, choices: order.map((i) => q.choices[i]), answer: order.indexOf(0), explain: q.explain };
}
