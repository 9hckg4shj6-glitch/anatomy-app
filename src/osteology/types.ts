import type { ViewName } from "../point-views";

/**
 * 見る節・切りかえで使える向き。top＝真上から（少し前から。体の前が画面の下）、palate＝真下から（少し前から。体の前が画面の上）、
 * topBack＝後ろの上から（頭蓋の底を、体の前を画面の上にして見る）、underBack＝後ろの下から（頭蓋冠の内側の、額の側を見る）。
 * 椎骨の椎孔のように、前上（above）からでは椎体に隠れる所を見せる。共有の VIEW_DIRECTIONS には足さない（通常の問題の向き選びを変えないため）。
 * 問題の向きは ViewName だけで、じゃまな所を外して見せるレッスン（look。頭蓋の中・頭の底）だけは STEP_VIEWS も使える
 * （頭蓋の中は上から、頭の底は下からしか見えないので、別の向きをここから選ぶ）
 */
export type StepView = ViewName | "top" | "palate" | "topBack" | "underBack";
export const STEP_VIEWS: Record<Exclude<StepView, ViewName>, readonly [number, number, number]> = { top: [0, 0.97, 0.25], palate: [0, -0.97, 0.24], topBack: [0, 0.85, -0.53], underBack: [0, -0.6, -0.8] };
export const isStepOnlyView = (view: StepView): view is keyof typeof STEP_VIEWS => view in STEP_VIEWS;

/**
 * 骨学の学習（#/osteology。docs/骨学の学習.md）の教材の形。教材は content/osteology/ の JSON。
 * 語の名前・読み・英語・発音・親の骨・ピンは共通の語ID（content/terms）から引き、教材には観察のこつと説明だけを書く
 */

/** 3Dで見せる範囲。whole＝全身（皮膚を薄く添える）、around＝周囲の骨（肩甲骨・鎖骨・上腕骨のほかは薄く）、single＝この骨だけ（右側の1本） */
export type Scope = "whole" | "around" | "single";
export const SCOPES: Scope[] = ["whole", "around", "single"];

/** 全身で映す広さ。body＝頭から足まで、upper＝上半身、arms＝両腕（肩から手首まで。前腕の骨の内側・外側を見るとき） */
export type Frame = "body" | "upper" | "arms";

/**
 * 骨を平らな面で切って、中を見せる（長骨の中。この骨だけの範囲で）。normal・at はモデルの座標（m）で、normal·p ≥ at の側を残す
 * （大腿骨は骨幹の軸を含む前頭面に近い面。後ろ半分を残し、前から切り口を見る）。show は切り口に見せる骨の中の語
 * （緻密質・海綿質・骨髄腔・骨端線・骨膜。本人の右の部品。scripts/bone-inside/ で作った模式の形）
 */
export interface BoneCut {
  normal: [number, number, number];
  at: number;
  show: string[];
}

/**
 * 骨の集まりを、じゃまな所を外して見せる（医学へ進むの頭蓋のレッスン）。bone を「この骨だけ」で見せるときにだけ効く。
 * cut は平らな面で切って手前を外す（頭蓋冠を外して頭蓋の底を上から見る。normal·p ≥ at の側を残す）、hide は外す骨（下顎骨を外して頭の底を見る）。
 * レッスンの look は、節・問題・練習・まとめのすべてに同じように効く（問題のときだけ見え方が変わらないように）
 */
export interface BoneLook {
  bone: string;
  cut?: { normal: [number, number, number]; at: number };
  hide?: string[];
}

/** 節の中で切りかえて見る別の向き・範囲（「斜めから見る」「全体を見る」） */
export interface AltView {
  id: string;
  label: string;
  view?: StepView;
  scope?: Scope;
  frame?: Frame;
  /** 寄せて映す語（null で寄せをやめ、骨全体へ戻す。書かなければ節のまま） */
  closeUp?: string[] | null;
  /** 光らせる語（見くらべるとき。書かなければ節のまま） */
  glow?: string[];
  /** 切りかえたあとに出す一言（「盛り上がりが見えますか？」） */
  cue: string;
  /** 見せる骨を替える（ことばのレッスンで、同じ字の別の骨の実例を見るとき。書かなければ節のまま） */
  bone?: string;
  /** 切りかえた先で名前を見せる語（3Dの札と、名前の行） */
  termId?: string;
  /** 全身で寄せて映す語（書かなければ節のまま。[] で寄せをやめる） */
  focus?: string[];
  /** 寄せる広さの倍率（書かなければ、focus を替えるときは 1、替えないときは節のまま） */
  zoom?: number;
  /** 薄くして透かす語（「豆状骨を薄くする」。書かなければ薄くしない） */
  fade?: string[];
  /** 色分けを消す（全身をめぐるレッスン。色なしで、どこが何かを思い出す。色分けの無い切りかえを押すと戻る） */
  plain?: boolean;
  /** 骨を切って中を見せる（null で切るのをやめ、外の形に戻す。書かなければ節のまま） */
  cut?: BoneCut | null;
}

interface StepBase {
  /** 進み具合の保存に使う ID（変えない） */
  id: string;
  title: string;
  /** 最初に読む1〜2文（1つの発見） */
  cue: string;
  /** 開いて読む続き */
  more?: string[];
  scope: Scope;
  frame?: Frame;
  view: StepView;
  /** 光らせる語 */
  glow?: string[];
  /**
   * 寄せて映す語（この骨だけ・周囲の骨のとき）。そのピンがみな入るように寄る（上腕骨や大腿骨の端など、骨全体では目印が小さすぎるとき）。
   * 書かなければ骨全体を映す
   */
  closeUp?: string[];
  /** 「次へ」の代わりの言葉（「肩甲骨だけを見る」） */
  next?: string;
  /** 光らせる骨を本人の右の1本だけにする（全身・周囲の骨のとき。「本人の右の上腕骨」） */
  side?: "right";
  /**
   * 見せる骨（書かなければ授業の boneId）。ことば・見分けるのレッスンのように、1つの授業で別の骨を見せるとき。
   * 授業の bones に書いた骨だけ
   */
  bone?: string;
  /**
   * 全身（・周囲の骨）の範囲で寄せて映す語（全身をめぐるレッスン）。その語の部品がみな入るように寄る。
   * side が right でなければ左右の両方が入るように映す（頭蓋・胸郭・骨盤）。ピンではなく3Dの部品で決める
   */
  focus?: string[];
  /** 寄せる広さの倍率（focus の球の半径にかける。小さい骨を見せる・押させるとき。Check の zoom と同じ） */
  zoom?: number;
  /** 骨を切って中を見せる（この骨だけの範囲で。長骨の中） */
  cut?: BoneCut;
  /** 前回の1問で、前のレッスンの外し方（look）で見せる（null なら外さない。書かなければこのレッスンの look） */
  look?: BoneLook | null;
  /** この骨だけの範囲で、一緒に見せる語（書かなければレッスンの together。[] なら一緒に見せない） */
  together?: string[];
}

/** 見る節（導入・形・目印） */
export interface ObserveStep extends StepBase {
  kind: "intro" | "shape" | "landmark";
  /** 目印の節で教える語 */
  targetId?: string;
  alt?: AltView[];
  /** 重ねて見る骨（関節窩に上腕骨を重ねる）。実際の位置のまま薄く見せる */
  overlay?: { termId: string; label: string; cue: string };
  /**
   * この節で教える言葉（共通の語ID。名前・読み・英語・発音を語から引く）。初めての骨学の「右」「内側」のように、
   * 3Dの部位ではない言葉を見せる。覚える語・通常の復習には数えない
   */
  words?: string[];
  /** この節で教える字（content/osteology/words.json の字。「窩」「切痕」）。字の意味・英語・実例の札を出す */
  char?: string;
  /**
   * 色分けして見せる骨（全身をめぐるレッスン。8つまで）。3Dで1つずつ別の色に塗り、日本語・英語・語源の凡例を出す。
   * 凡例の名前か3Dの骨を押すと、その骨だけを光らせて名前の行に出す。授業の目印か手がかりの語だけ
   */
  names?: string[];
  /**
   * 「次へ」とは別に、先の節へとぶボタン（総まとめの「まず思い出す」＝名前を見ずに思い出す節へ）。to はこの節より後の節の ID
   */
  skipTo?: { label: string; to: string };
  /**
   * ほかの画面で開く（臓器の図の平面図 #/organs/<臓器>/<図>・動きの図鑑 #/motions/<ID>）。戻るとこの節から続く
   * （模型に無い骨の中のつくり・関節の動き）。教材の検査で、開く先があるかを確かめる
   */
  links?: { label: string; href: string }[];
  /** 自分のからだでさわって確かめること（はじめの一歩・全身をめぐる。1つだけ。docs/骨学の教え方.md） */
  touch?: string;
  /** 覚え方（字の意味か、くらべ方を1つ。はじめの一歩・全身をめぐる） */
  memo?: string;
}

/**
 * 名前を字に分けて読む節（骨のことば）。字を押すと、その字が指す所が光る（「棘上窩」の棘→肩甲棘、上→肩甲棘の上、窩→くぼみ全体）。
 * 字に choices が2つ以上あれば、押して入れかえられる（上↔下・前↔後）。入れかえてできた名前の語（forms）が光り、名前の行が替わる
 */
export interface WordStep extends StepBase {
  kind: "word";
  parts: WordPart[];
  /** 字をつないだ名前 → その語と映す向き（書かなければ節の向き） */
  forms: Record<string, { termId: string; view?: ViewName }>;
  /** 自分のからだでさわって確かめること（名前のうち、外からさわれる所だけ。覚え方は字の意味そのもの） */
  touch?: string;
}

export interface WordPart {
  /** 入れかえられる字（1つなら固定の字）。初めは choices[0] */
  choices: WordChoice[];
}

export interface WordChoice {
  text: string;
  /** 字の意味（「〜の上」「くぼみ」） */
  meaning: string;
  /** 英語の名前の中の対応する語（anterior など。英語を見せる人にだけ、英語の語順と結んで見せる） */
  en?: string;
  /** この字を押したときに光らせる語（書かなければ、今の名前の語） */
  glow?: string[];
}

/**
 * 2つを見くらべる節（骨を見分ける）。A・B を切りかえて、同じ向き・同じ範囲のまま光らせる所を替える。
 * 範囲が「この骨だけ」で A・B の骨が違うときは、骨を替えて画面に合わせて映す（表示倍率をそろえたことを言う）
 */
export interface CompareStep extends StepBase {
  kind: "compare";
  pair: [CompareSide, CompareSide];
  /** 共通点（1つ） */
  common: string;
  /** 見分ける手がかり（1〜2つ。覚え方の代わり） */
  clues: string[];
  /** 自分のからだでさわって確かめること（2つのうち、外からさわれる所だけ） */
  touch?: string;
}

export interface CompareSide {
  termId: string;
  /** 1行の説明（切りかえたときに出す） */
  cue: string;
  /** 光らせる語（書かなければ termId） */
  glow?: string[];
  /** 見せる骨（この骨だけの範囲で。書かなければ termId の骨） */
  bone?: string;
  view?: ViewName;
  closeUp?: string[];
}

/** 向きを確かめる節（講座の中だけ。通常の復習には入れない） */
export interface OrientStep extends StepBase {
  kind: "orient";
  question: string;
  /** 問う間に見せる向き（答えにならない向き） */
  askView: ViewName;
  options: { id: string; label: string; view: ViewName }[];
  answer: string;
  why: string;
  /** 答えのあとに見くらべを勧める一言（正解のとき・まちがえたとき）。書かなければ「両方の向きを見くらべてみましょう。」 */
  after?: { correct: string; wrong: string };
}

/**
 * 問いの節（初めての骨学。講座の中だけに残し、通常の復習には入れない）。
 * tap＝3Dで骨をタップして答える。side が right なら本人の右の1本（反対側の同じ骨はまちがい、ほかの骨は答えにしない）、
 * side が無ければ左右どちらでも正解で、ほかの骨を押したらまちがい（押した骨の名前を言う。はじめの一歩・全身をめぐるの途中の問い）。
 * まちがえた・答えを見たあとは、その場でもう一度さがせる（残すのは初めの答えだけ）、
 * options＝言葉を選ぶ（answer が正解の id）。問う間は step の scope・view・glow で見せ、向きの目印は隠す
 */
export interface QuestionStep extends StepBase {
  kind: "question";
  /** まとめの一覧に出す短い名前（「本人の右」） */
  label: string;
  question: string;
  /** 3Dでその骨をタップ。hideName は案内に骨の名前を出さない（「短骨を1つ」のように、名前が答えになる問い） */
  tap?: { termId: string; side?: "right"; hideName?: boolean };
  options?: { id: string; label: string }[];
  answer?: string;
  /** 正解の根拠（答えのあとにいつも出す） */
  why: string;
  /** まちがえたときに先に出す一言（「そこは本人の左です。…」） */
  wrong: string;
  /** 答えのあとに見くらべる向き・範囲（「後ろから見る」） */
  compare?: AltView[];
}

/** 思い出す節（checks を順に出す） */
export interface RecallStep extends StepBase {
  kind: "recall";
  checks: string[];
}

/** まとめの節 */
export interface WrapStep extends StepBase {
  kind: "wrap";
}

export type Step = ObserveStep | WordStep | CompareStep | OrientStep | QuestionStep | RecallStep | WrapStep;

/**
 * 確認の問題。point＝名前を見て3Dをタップ、locate＝光った所の名前を選ぶ（通常の問い方と同じ「名前→位置」「位置→名前」）、
 * ja2en＝日本語の名前を見て英語を選ぶ、en2ja＝英語の名前を見て日本語を選ぶ（通常の問い方の「日→英」「英→日」）。
 * view は初めに映す向き、practiceViews は「もう一度探す」で使う、見えることを確かめた別の向き
 */
export interface Check {
  id: string;
  kind: "point" | "locate" | "ja2en" | "en2ja";
  targetId: string;
  view: StepView;
  practiceViews: StepView[];
  /** 寄せて映す語（節の closeUp と同じ。答えが分からないよう、授業の目印をまとめて入れる） */
  closeUp?: string[];
  /**
   * 正解に面の向きも求める（押した面の向きがピンの向きと逆でない）。うすい板の表と裏のように、
   * ピンの範囲が両面にかかる部位（棘下窩と肩甲下窩）で、裏の面を押して正解にならないように
   */
  facing?: boolean;
  prompt?: string;
  /** 形のヒント（押すと補助ありの答えになる） */
  hint: string;
  /** 正解の根拠の1文 */
  feedback: string;
  /** locate・ja2en・en2ja の選択肢（語ID。正解がちょうど1つ） */
  choices?: string[];
  /**
   * point・locate を英語の名前で問う（point は英語の名前を見てタップ、locate は英語の名前から選ぶ）。
   * 通常の問い方（日本語の名前）とは違うので、通常の復習には入れない
   */
  lang?: "en";
  /** 見せる範囲（書かなければ「この骨だけ」。全身をめぐるレッスンは全身で、骨1本・骨の集まりをタップする） */
  scope?: Scope;
  frame?: Frame;
  /** 全身で寄せて映す語（節の focus と同じ） */
  focus?: string[];
  /** 寄せる広さの倍率（focus の球の半径にかける。手根骨のような小さい骨を押せる大きさにするとき 0.7 など） */
  zoom?: number;
  /** 光らせる骨・寄せる範囲を本人の右だけに */
  side?: "right";
  /**
   * 骨1本を単独で見せる（位置→名前だけ。その骨だけを光らせずに見せ、どの種類かを選ぶ。「この椎骨は頚椎・胸椎・腰椎のどれ？」）。
   * 正解の語（骨の集まり）の部品の1つ。答えのあとの見くらべは全身の中で2つの集まりを見せる
   */
  specimen?: string;
  /**
   * 目印の問題で見せて押す骨（書かなければ目印の骨）。目印の骨がまとまりのとき（腰椎のうち第3腰椎だけ）や、
   * 目印の骨だけでは形が分からないとき（側頭骨の外耳孔を頭蓋の中で）。授業の骨（boneId・bones）で、目印の骨と部品が重なるもの
   */
  bone?: string;
  /**
   * 光らせた骨のほかを薄くする（位置→名前だけ。篩骨・鋤骨のように外から見えない骨を、周りの骨との関係のまま見せる）。
   * 名前→位置の問題には使わない（押す所が分かってしまうので）
   */
  seeThrough?: boolean;
  /** まちがえた所（語ID）ごとの説明。「そこは肩峰です。…」。全身をめぐるレッスンでは別の骨の語も書ける */
  confusions?: Record<string, string>;
  /** どこか決められないときの説明 */
  generic: string;
}

/**
 * 追加練習の問題集（D。初回の確認とは別。tests/osteology-bank.test.ts）。授業で教えた語（節の names・目印）を terms に入れ、
 * 語ごとに「名前→模型」（point）と「模型→名前」（locate）を1つ以上。名前→模型は 3Dで押せることを確かめた語だけで、
 * 押せない語は tapless に理由を書いて模型→名前だけにする（E。tests/osteology-extend.test.ts）。
 * 1回の練習は size 問（3、多くて5）。答えは講座の中だけ（通常の復習・初回の答え・目印の記録に触れない）
 */
export interface PracticeBank {
  /** 記録に使う ID（変えない） */
  id: string;
  /** 練習の名前（「手根骨を3つ探す」） */
  title: string;
  /** まとめに出す達成の名前（「手根骨の位置を自力で確認」。名前→模型を自力で正解した語の数） */
  goal: string;
  terms: string[];
  size: number;
  checks: Check[];
  /**
   * 名前→模型（point）を出さない語と、その理由（「眼窩と鼻腔の奥で、外からは押せない」）。390×664 で押せる面が 400 画素² に届かない語・
   * 外から見えない語は、周りを薄くして光らせ名前を選ぶ（locate の seeThrough）だけで確かめる。ここに書いた語は point を持たない
   */
  tapless?: Record<string, string>;
}

export interface Lesson {
  id: string;
  /**
   * レッスンの種類。bone（書かなければ。1つの骨の形と目印）・words（骨のことば。字の意味と、別の骨での実例）・
   * compare（骨を見分ける。2つを見くらべ、名前を隠して確かめる）。words・compare は bones に書いた骨も見せる。
   * tour（全身の骨をめぐる。骨1本・骨の集まりを全身の中で見て、日本語と英語の名前を結ぶ。目印は骨の語で、ピンを使わない）
   */
  kind?: "bone" | "words" | "compare" | "tour";
  /** boneId のほかに見せる骨（ことば・見分けるのレッスンと、2つ以上の骨の目印を学ぶレッスン）。目印はこれらの骨か、その部位 */
  bones?: string[];
  /**
   * 初めての骨学（骨を見るときの約束。目印・確認の問題を持たず、問いの節で向きの言葉を確かめる）。
   * boneId は例に使う骨（右の1本を見せる）で、targetIds・checks は空
   */
  primer?: boolean;
  /**
   * はじめの一歩（骨を1つも知らない人の段。docs/骨学の教え方.md）。kind は tour と同じで、1回に新しい骨3〜4つ・さわる・覚え方・すぐ問う。
   * 英語は見せるだけで問わない。全身をめぐるとは番号を分ける
   */
  starter?: boolean;
  /**
   * 骨に出会うレッスン（全身をめぐるで、新しい骨に3〜4つずつ初めて会う。docs/骨学の教え方.md の型）。値は、その骨をまとめて見るレッスンの ID
   * （目次ではそのすぐ前に並べる）。くわしい説明は、まとめて見るレッスンで出す
   */
  meet?: string;
  /** 骨の集まりから、じゃまな所を外して見せる（頭蓋冠を外す・下顎骨を外す） */
  look?: BoneLook;
  /**
   * boneId を「この骨だけ」で見せるときに、一緒に見せる語（関節のレッスンの、相手の骨と靱帯・半月・関節唇など。筋の付く所のレッスンでは、その骨に付く筋）。本人の右の部品を見せる。
   * 節の focus で寄せる所を決める（見る範囲のボタンは出さない）
   */
  together?: string[];
  /** 正解や学習目標を変えたら上げる（文言の直しでは上げない） */
  revision: number;
  boneId: string;
  title: string;
  minutes: number;
  summary: string;
  goal: string;
  /** この授業で覚える目印（確認の問題の対象） */
  targetIds: string[];
  /** 位置の手がかりに使う語（覚える語には数えない） */
  contextIds: string[];
  steps: Step[];
  checks: Check[];
  /** 追加練習（初回の checks・targetIds・recall の問題はそのまま。書かなければ無い） */
  practiceBank?: PracticeBank;
  /**
   * 全範囲から復習（総まとめ。#/osteology/practice/<授業ID>/range）。学び終えた全身めぐりの授業から、迷ったまま・まだ出していない・
   * 別の向きをまだ確かめていない問題を1つずつ（session.ts の pickRangeChecks）。この授業の目印は除く。答えは元の授業の練習の記録だけ
   */
  range?: { title: string; size: number };
}

/** 目次の1行（content/osteology/index.json） */
export interface CatalogEntry {
  id: string;
  /** レッスンの種類（本体の kind と同じ） */
  kind?: "bone" | "words" | "compare" | "tour";
  /** 初めての骨学（本体の primer と同じ） */
  primer?: boolean;
  /** はじめの一歩（本体の starter と同じ） */
  starter?: boolean;
  /** 骨に出会うレッスン（本体の meet と同じ。まとめて見るレッスンの ID） */
  meet?: string;
  /** 区切りのまとめ（頭・背中・胸／腕と手／脚と足）。値はすぐ次のレッスンの ID で、次をもう始めている人には勧めない（一覧からは開ける） */
  checkpoint?: string;
  /** 一覧の左の印（無ければ骨の名前の頭文字） */
  mark?: string;
  file: string;
  /** 部位（REGIONS のキー。骨から選ぶ一覧の見出し） */
  region: string;
  boneId: string;
  title: string;
  minutes: number;
  summary: string;
  /** 目印（本体の targetIds と同じ。一覧の数と検索に使い、本体を読まずにすむように） */
  targetIds: string[];
  /** 全身をめぐるレッスンで見せる骨（本体の節の names と見くらべる2つを合わせたもの。検索と語の数に使う。build の検査で確かめる）。
   * 関節と靱帯・筋の付く所のレッスン（primer）では、節で教える関節・靱帯・骨の部位・筋の語（検索と、語のカードからの道に使う） */
  names?: string[];
}
