import type { Motion } from "./content";
import type { Vec3 } from "./landmarks";

/**
 * 神経を切ると何が起こる？（#/cut。src/ui/nerve-cut.ts）: 神経を1本選んで切ると、その神経が動かす筋が灰色になり、できなくなる動きと徴候が出る。
 * 逆に、症状から「どの神経？」を当てる問いにもする（#/cut/quiz）。
 *
 * 内容の作り直し（2026-12-31、docs/神経を切る.md）で、腕神経叢の上・下神経幹、前骨間神経、深・浅腓骨神経、肩甲上神経、下殿神経、下顎神経を足した。
 *
 * 筋は筋の語の「神経」（term.nerve）と合わせる。motor にその神経だけで動く筋の「神経」の書き方を並べ、いちばん上で切る所（sites[0]）で
 * それらの筋がすべて止まることを tests/nerve-cut.test.ts で確かめる（筋の語を直したのに、ここが古いままにならないように）。
 * 先の所で切るときは、そこより上で分かれる枝の筋は残る（spared に書く）。
 * 説明の第一の参考書は『解剖学講義』。臨床の言葉（下垂手・猿手・鷲手など）は医療系1年生が授業で出会うものに限る
 */

/** 切る所。lost は動かなくなる筋（灰色）、weak はほかの神経も来るので弱まる筋（うすい灰色） */
export interface CutSite {
  id: string;
  /** 切る所の名前 */
  ja: string;
  /** 切る所の目安の骨の部位（content/pins.json）。2つなら真ん中。神経の上でここにいちばん近い点に印を置く。無ければ神経の真ん中 */
  near?: string[];
  /** よくある原因 */
  cause: string;
  lost: string[];
  weak?: string[];
  /** 残る動き（そこより上で分かれる枝・ほかの神経） */
  spared?: string;
  /** できなくなる動き。by はふだんのその動きを骨の動きで見せる筋（term.motion がある筋） */
  cannot: { text: string; by?: string }[];
  /** 徴候。pose は手足の形（ふつう → 切ったあと）を骨の姿勢で見せる */
  signs: { ja: string; text: string; pose?: Motion }[];
  /** 感覚が鈍くなる所 */
  numb: string;
  /** 感覚が鈍くなる皮膚の受け持ち（scripts/nerve-skin/build.mjs の部品の名前。右の上肢・下肢の3Dの皮膚に塗る）。無ければしびれない（頭と首は face.ts） */
  skin?: string[];
  note?: string;
  /** 当てる問いの症状（「どの神経？」） */
  asks: string[];
  /** 3Dを映す向き（体の座標。右側を見る。x が負＝体の右、z が正＝前） */
  from: Vec3;
}

export type CutRegion = "upper" | "lower" | "head";

export const CUT_REGIONS: { id: CutRegion; ja: string }[] = [
  { id: "upper", ja: "上肢" },
  { id: "lower", ja: "下肢" },
  { id: "head", ja: "頭と首" },
];

export interface NerveCut {
  /** 神経の語ID（図鑑で開く・3Dで光らせる） */
  id: string;
  region: CutRegion;
  /** 神経の根（脊髄神経の高さ・脳神経の番号） */
  roots: string;
  /** 一覧に出す、いちばん目立つ症状 */
  sign: string;
  /** この神経だけで動く筋の「神経」の書き方（筋の語の term.nerve） */
  motor: string[];
  /** 腕神経叢の途中（何本もの神経へ分かれる前）。筋の「神経」は先の神経の名前なので、motor とのつき合わせをしない */
  plexus?: boolean;
  sites: CutSite[];
}

const FRONT: Vec3 = [-0.35, 0.12, 1];
const BACK: Vec3 = [-0.4, 0.15, -1];
const SIDE: Vec3 = [-1, 0.12, 0.25];

/** 腕を前に出し、手のひらを下に向けた形（下垂手・下垂指を見せる） */
const ARM_FORWARD = { "shoulder-flex": 80, forearm: 170 };
/** 歩くときのように脚を上げた形（下垂足を見せる） */
const LEG_LIFTED = { "hip-flex": 30, knee: 45 };

const WRIST_DROP = {
  ja: "下垂手",
  text: "腕を前に出して手首を上げようとしても、手首と指の付け根が伸びず、手がだらりと垂れる。",
  pose: { from: { ...ARM_FORWARD, "wrist-flex": -15, fingers: -5 }, to: { ...ARM_FORWARD, "wrist-flex": 65, fingers: 35 } },
};
const FOOT_DROP = {
  ja: "下垂足",
  text: "足首をそらす筋（前脛骨筋など）が働かず、脚を上げるとつま先が垂れて、少し内へ向く。",
  pose: { from: { ...LEG_LIFTED, ankle: 10 }, to: { ...LEG_LIFTED, ankle: -35, subtalar: 15 } },
};
/**
 * アプリの3Dの手（BodyParts3D）が、はじめから曲がっている角度（指ごとの MCP・PIP・DIP。scripts/nerve-model/hand-rest.mjs で測った。
 * content/nerve-model.json の handRest と同じことを tests/nerve-model.test.ts で確かめる）。指の形はまっすぐを 0° として書き、これを引いて関節の角度にする
 */
export const HAND_REST: Record<2 | 3 | 4 | 5, [number, number, number]> = { 2: [15, 23, 6], 3: [16, 7, 17], 4: [13, 16, 23], 5: [9, 11, 9] };
/** 指の形（指ごとに MCP・PIP・DIP の角度。まっすぐが 0°、正で屈曲）→ 関節の角度（content/joints.json の mcp2〜dip5） */
export function fingerPose(shape: Partial<Record<2 | 3 | 4 | 5, [number, number, number]>>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const n of [2, 3, 4, 5] as const) {
    const [mcp, pip, dip] = shape[n] ?? [0, 0, 0];
    const rest = HAND_REST[n];
    out[`mcp${n}`] = mcp - rest[0];
    out[`pip${n}`] = pip - rest[1];
    out[`dip${n}`] = dip - rest[2];
  }
  return out;
}
/** 手の形は腕を前に出して手のひらを下に向けて見せる（体の横に下ろすと骨盤に重なる） */
const STRAIGHT = { ...ARM_FORWARD, ...fingerPose({}) };
const APE_HAND = {
  ja: "猿手",
  text: "母指球がやせて平らになり、母指が手のひらと同じ面に並んで、ほかの指と向き合わせられない（対立できない）。",
  // 模式: 母指を小指へ向けようとすると（ふつうは手根中手関節で前へ立てて内へ回す）、母指は手のひらと同じ面に残る
  pose: { from: { ...STRAIGHT, "thumb-abd": 40, "thumb-flex": 35, "thumb-mp": 15, "thumb-ip": 10 }, to: { ...STRAIGHT, "thumb-abd": 0, "thumb-flex": -5 } },
};
/** 鷲手（模式）: 環指・小指の MP関節が反り、PIP・DIP が曲がる。示指・中指は虫様筋（正中神経）が残るので軽い。mild は肘での障害（深指屈筋の尺側も弱まる） */
function claw(mild: boolean) {
  return {
    from: STRAIGHT,
    to: { ...ARM_FORWARD, ...fingerPose(mild
      ? { 2: [0, 10, 5], 3: [0, 10, 5], 4: [-15, 45, 10], 5: [-15, 50, 10] }
      : { 2: [-5, 20, 10], 3: [-5, 20, 10], 4: [-20, 70, 45], 5: [-25, 75, 45] }) },
  };
}
const FROMENT = {
  ja: "フロマン徴候",
  text: "紙を母指と示指の間にはさんで引っぱると、母指内転筋の代わりに長母指屈筋（正中神経）で押さえるので、母指の先の関節が曲がる。",
};
const KNEE_GIVE = {
  ja: "膝くずれ",
  text: "立つと膝がかくんと折れやすく、階段を上れない。手で太ももを押さえて膝を伸ばしたまま歩く。膝蓋腱反射も出ない。",
};

/** 足の裏の筋（内側・外側足底神経） */
const PLANTAR = [
  "abductor-hallucis", "flexor-digitorum-brevis", "flexor-hallucis-brevis", "quadratus-plantae", "abductor-digiti-minimi-of-foot",
  "flexor-digiti-minimi-brevis-of-foot", "opponens-digiti-minimi-of-foot", "adductor-hallucis", "dorsal-interossei-of-foot", "plantar-interossei", "lumbricals-of-foot",
];
/** 下腿の後ろの筋（脛骨神経） */
const CALF = ["triceps-surae", "plantaris", "popliteus", "tibialis-posterior", "flexor-digitorum-longus", "flexor-hallucis-longus"];
/** 下腿の前・外側と足の甲の筋（深・浅腓骨神経） */
const FIBULAR = [
  "tibialis-anterior", "extensor-digitorum-longus", "extensor-hallucis-longus", "fibularis-tertius", "extensor-digitorum-brevis", "extensor-hallucis-brevis",
  "fibularis-longus", "fibularis-brevis",
];
/** 前腕の後ろの深い筋（後骨間神経） */
const DEEP_EXTENSORS = [
  "extensor-digitorum", "extensor-digiti-minimi", "extensor-carpi-ulnaris", "abductor-pollicis-longus", "extensor-pollicis-brevis", "extensor-pollicis-longus", "extensor-indicis",
];
/** 手の中の尺骨神経の筋（深枝） */
const ULNAR_HAND = ["hypothenar-muscles", "palmar-interossei", "dorsal-interossei-of-hand", "adductor-pollicis"];
/** 顔の表情筋など（顔面神経） */
const FACIAL = [
  "frontalis", "occipitalis", "temporoparietalis", "corrugator-supercilii", "procerus", "orbicularis-oculi", "nasalis", "depressor-septi-nasi",
  "levator-labii-superioris-alaeque-nasi", "levator-labii-superioris", "zygomaticus-major", "zygomaticus-minor", "levator-anguli-oris", "risorius",
  "buccinator", "orbicularis-oris", "depressor-anguli-oris", "depressor-labii-inferioris", "mentalis", "platysma", "stylohyoid", "posterior-belly-of-digastric",
];

export const NERVE_CUTS: NerveCut[] = [
  // ---- 上肢 ----
  {
    id: "axillary-nerve", region: "upper", roots: "C5・C6", sign: "腕を横に上げられない", motor: ["腋窩神経"],
    sites: [{
      id: "neck", ja: "上腕骨の外科頚のまわり", near: ["surgical-neck"], from: [-0.75, 0.2, -0.7],
      cause: "上腕骨外科頚の骨折、肩関節の脱臼。神経は外科頚の後ろを巻くように回る。",
      lost: ["deltoid", "teres-minor"],
      spared: "棘上筋（肩甲上神経）が残るので、始めの15°ほどは腕を横に上げられる。外旋は棘下筋が残る。",
      cannot: [
        { text: "腕を横に上げる（肩関節の外転）。15°ほどから先が上がらない", by: "deltoid" },
        { text: "腕を前や後ろへ振る力が弱まる（三角筋の前部・後部）" },
        { text: "腕を外へひねる力が少し弱まる（小円筋）" },
      ],
      signs: [{ ja: "肩の丸みが消える", text: "三角筋がやせて肩峰が出っぱり、肩が角ばって見える。" }],
      numb: "肩の外側の手のひら大の所（上外側上腕皮神経）",
      skin: ["axillary"],
      asks: [
        "肩を脱臼したあと、腕を横に上げられず、肩の外側の皮膚の感覚が鈍い人がいます。",
        "上腕骨の外科頚を骨折したあと、肩の丸みが消えて角ばってきた人がいます。",
      ],
    }],
  },
  {
    id: "musculocutaneous-nerve", region: "upper", roots: "C5〜C7", sign: "肘を曲げる力が弱い", motor: ["筋皮神経"],
    sites: [{
      id: "arm", ja: "上腕の上部（烏口腕筋を貫く所）", near: ["coracoid-process"], from: FRONT,
      cause: "単独で傷つくのはまれ。肩の前の刺し傷、肩の脱臼、重い物を持ち上げたときの引きのばし。",
      lost: ["biceps-brachii", "coracobrachialis"], weak: ["brachialis"],
      spared: "肘は腕橈骨筋と上腕筋の一部（どちらも橈骨神経）で、弱いながら曲げられる。回外は回外筋（橈骨神経）が残る。",
      cannot: [
        { text: "肘を曲げる力が弱まる（とくに手のひらを上に向けたとき）", by: "biceps-brachii" },
        { text: "前腕を外へひねる（回外）力が弱まる。ねじを右に回すような動き" },
      ],
      signs: [{ ja: "上腕二頭筋反射が消える", text: "肘の前の上腕二頭筋の腱をたたいても、肘が曲がらない（C5・C6 の反射）。" }],
      numb: "前腕の外側（親指側）の皮膚（筋皮神経の続きの外側前腕皮神経）",
      skin: ["musculocutaneous"],
      asks: ["肘を曲げる力と前腕を回外する力が弱く、前腕の外側（親指側）の皮膚がしびれる人がいます。"],
    }],
  },
  {
    id: "radial-nerve", region: "upper", roots: "C5〜T1", sign: "下垂手", motor: ["橈骨神経"],
    sites: [
      {
        id: "axilla", ja: "腋窩（わきの下）", near: ["surgical-neck"], from: BACK,
        cause: "松葉杖を脇の下に押し当てて体重をかける（松葉杖麻痺）、上腕の上部の骨折。",
        lost: ["triceps-brachii", "anconeus", "brachioradialis", "extensor-carpi-radialis-longus", "extensor-carpi-radialis-brevis", "supinator", ...DEEP_EXTENSORS],
        cannot: [
          { text: "肘を伸ばす", by: "triceps-brachii" },
          { text: "手首をそらす（背屈）", by: "extensor-carpi-radialis-longus" },
          { text: "指の付け根（MP関節）を伸ばす", by: "extensor-digitorum" },
          { text: "母指を伸ばす・横へ広げる", by: "extensor-pollicis-longus" },
          { text: "前腕を外へひねる（回外）力が弱まる（上腕二頭筋が残る）" },
        ],
        signs: [WRIST_DROP],
        numb: "上腕と前腕の後ろ側、手の甲の親指側（とくに母指と示指の間）",
        skin: ["radial-arm", "radial-arm-back", "radial-forearm", "radial-hand"],
        asks: ["松葉杖を脇の下に当てて歩いていたら、肘も手首も伸ばせなくなった人がいます。"],
      },
      {
        id: "groove", ja: "上腕の中ほど（橈骨神経溝）", near: ["radial-groove"], from: BACK,
        cause: "上腕骨の骨幹部の骨折、腕を椅子の背にかけたまま眠る（土曜の夜の麻痺）、腕枕。神経は上腕骨の後ろの溝に沿って巻く。",
        lost: ["brachioradialis", "extensor-carpi-radialis-longus", "extensor-carpi-radialis-brevis", "supinator", ...DEEP_EXTENSORS],
        spared: "上腕三頭筋の枝は溝より上で分かれるので、肘は伸ばせる。",
        cannot: [
          { text: "手首をそらす（背屈）", by: "extensor-carpi-radialis-longus" },
          { text: "指の付け根（MP関節）を伸ばす", by: "extensor-digitorum" },
          { text: "母指を伸ばす・横へ広げる", by: "extensor-pollicis-longus" },
          { text: "前腕を外へひねる（回外）力が弱まる（上腕二頭筋が残る）" },
        ],
        signs: [WRIST_DROP],
        numb: "手の甲の親指側（母指と示指の間がいちばんはっきり）",
        skin: ["radial-hand"],
        asks: [
          "上腕骨の骨幹部を骨折したあと、手首と指の付け根が伸ばせず手が垂れる人がいます。肘は伸ばせます。",
          "お酒を飲んで腕を椅子の背にかけたまま眠ったら、翌朝、手首が上がらなくなっていた人がいます。",
        ],
      },
      {
        id: "forearm", ja: "前腕の上部（回外筋の中＝後骨間神経）", near: ["neck-of-radius"], from: BACK,
        cause: "橈骨頭の骨折・脱臼、回外筋の入り口での締めつけ。",
        lost: DEEP_EXTENSORS,
        spared: "腕橈骨筋と長・短橈側手根伸筋の枝は肘のあたりで分かれるので、手首はそらせる（尺側手根伸筋が働かないので親指側へ傾く）。回外筋は残ることが多い。感覚の枝（浅枝）は分かれたあとなので、しびれはない。",
        cannot: [
          { text: "指の付け根（MP関節）を伸ばす", by: "extensor-digitorum" },
          { text: "母指を伸ばす・横へ広げる", by: "extensor-pollicis-longus" },
        ],
        signs: [{
          ja: "下垂指",
          text: "手首はそらせるのに、指の付け根（MP関節）が伸びず、指だけが垂れる。",
          pose: { from: { ...ARM_FORWARD, "wrist-flex": -25, fingers: -10 }, to: { ...ARM_FORWARD, "wrist-flex": -25, "wrist-dev": 12, fingers: 60 } },
        }],
        numb: "しびれはない（感覚の枝は肘で分かれたあと）",
        asks: ["橈骨頭を脱臼したあと、手首はそらせるのに指の付け根が伸ばせない人がいます。手のしびれはありません。"],
      },
    ],
  },
  {
    id: "median-nerve", region: "upper", roots: "C6〜T1", sign: "猿手・祝福の手", motor: ["正中神経"],
    sites: [
      {
        id: "elbow", ja: "肘のあたり（上腕の下部）", near: ["medial-epicondyle-of-humerus"], from: FRONT,
        cause: "上腕骨の顆上骨折（子どもに多い）、肘の前の切り傷。",
        lost: ["pronator-teres", "pronator-quadratus", "flexor-carpi-radialis", "palmaris-longus", "flexor-digitorum-superficialis", "flexor-pollicis-longus", "abductor-pollicis-brevis", "opponens-pollicis"],
        weak: ["flexor-digitorum-profundus", "flexor-pollicis-brevis", "lumbricals-of-hand"],
        spared: "深指屈筋の尺側半分（環指・小指）と尺側手根屈筋は尺骨神経なので、環指・小指は曲がり、手首も小指側へは曲げられる。",
        cannot: [
          { text: "前腕を内へひねる（回内）", by: "pronator-teres" },
          { text: "示指と中指を曲げる", by: "flexor-digitorum-superficialis" },
          { text: "母指の先を曲げる", by: "flexor-pollicis-longus" },
          { text: "母指をほかの指と向き合わせる（対立）", by: "opponens-pollicis" },
        ],
        signs: [
          { ja: "祝福の手", text: "こぶしを握ろうとすると、環指・小指は曲がるのに、示指と中指が伸びたまま残る（祝福するときの手の形に似る）。" },
          APE_HAND,
        ],
        numb: "手のひらの親指側（母指から環指の親指側の半分まで）と、その指先の甲側",
        skin: ["median-digits", "median-palm"],
        asks: ["上腕骨の顆上骨折のあと、こぶしを握ろうとすると示指と中指だけが伸びたまま残る子どもがいます。"],
      },
      {
        id: "forearm", ja: "前腕の上部（前骨間神経）", near: ["interosseous-border-of-radius"], from: FRONT,
        cause: "前腕の骨折、前腕を強く押さえる、神経の炎症（神経痛性筋萎縮症）。前骨間神経は正中神経が前腕の上部で出す、筋だけに行く枝。",
        lost: ["flexor-pollicis-longus", "pronator-quadratus"], weak: ["flexor-digitorum-profundus"],
        spared: "母指球の筋・浅指屈筋・円回内筋は残るので、対立も、指の付け根とまん中の関節を曲げることもできる。",
        cannot: [
          { text: "母指の先を曲げる", by: "flexor-pollicis-longus" },
          { text: "示指の先を曲げる（深指屈筋の橈側）", by: "flexor-digitorum-profundus" },
        ],
        signs: [{ ja: "OKサインが作れない", text: "母指と示指で丸（O）を作ろうとしても、どちらも先の関節が伸びたままで、指の腹どうしが平らに合わさる（涙のしずくの形）。" }],
        numb: "しびれはない（筋だけに行く枝）",
        asks: ["OKサインを作ろうとしても、母指と示指の先の関節が曲がらず丸くならない人がいます。手のしびれはありません。"],
      },
      {
        id: "wrist", ja: "手首（手根管）", near: ["carpal-groove"], from: [-0.25, 0.1, 1],
        cause: "手根管症候群（手の使いすぎ・妊娠・透析など）。手根管は手根骨と屈筋支帯で囲まれたせまいトンネルで、9本の腱と正中神経が通る。",
        lost: ["abductor-pollicis-brevis", "opponens-pollicis"], weak: ["flexor-pollicis-brevis", "lumbricals-of-hand"],
        spared: "前腕の筋の枝は手首より上で分かれるので、手首と指は曲げられ、回内もできる。",
        cannot: [
          { text: "母指をほかの指と向き合わせる（対立）", by: "opponens-pollicis" },
          { text: "母指を手のひらから垂直に立てる（掌側外転）", by: "abductor-pollicis-brevis" },
        ],
        signs: [APE_HAND],
        numb: "母指から環指の親指側半分の、手のひら側の指（夜や明け方に強い）。手のひらの付け根は、掌枝が手根管の外を通るので保たれる",
        skin: ["median-digits"],
        asks: ["夜になると親指から薬指の手のひら側がしびれ、母指球がやせてきた人がいます。手のひらの付け根の感覚は保たれています。"],
      },
    ],
  },
  {
    id: "ulnar-nerve", region: "upper", roots: "C8・T1", sign: "鷲手", motor: ["尺骨神経"],
    sites: [
      {
        id: "elbow", ja: "肘の内側（尺骨神経溝）", near: ["groove-for-ulnar-nerve"], from: [-0.2, 0.15, -1],
        cause: "上腕骨の内側上顆の骨折、肘をついて長く押す、肘部管症候群。ここをぶつけると小指へびりっと響く。",
        lost: ["flexor-carpi-ulnaris", ...ULNAR_HAND], weak: ["flexor-digitorum-profundus", "flexor-pollicis-brevis", "lumbricals-of-hand"],
        cannot: [
          { text: "指を広げる・閉じる（骨間筋）" },
          { text: "母指を示指へ寄せる（紙をはさむ）", by: "adductor-pollicis" },
          { text: "手首を小指側へ曲げる力が弱まる", by: "flexor-carpi-ulnaris" },
          { text: "環指・小指の先を曲げる力が弱まる（深指屈筋の尺側）" },
        ],
        signs: [
          { ja: "鷲手", text: "環指と小指の付け根（MP関節）が反り、指の関節（PIP・DIP）が曲がったままになる。骨間筋・虫様筋が働かず、指伸筋と深指屈筋に引かれるため。肘での障害では深指屈筋の尺側も弱まるので、手首での障害より軽い。", pose: claw(true) },
          FROMENT,
        ],
        numb: "小指と、環指の小指側の半分（手のひら側も甲側も）",
        skin: ["ulnar-palmar", "ulnar-dorsal"],
        asks: [
          "肘の内側を強く打ったあと、指を広げたり閉じたりできず、小指と環指の小指側がしびれる人がいます。",
          "紙を親指と示指ではさんで引っぱると、親指の先の関節が曲がってしまう人がいます。",
        ],
      },
      {
        id: "wrist", ja: "手首の小指側（尺骨神経管）", near: ["hook-of-hamate"], from: [-0.25, 0.1, 1],
        cause: "自転車のハンドルで手首の小指側を長く押す、手首の小指側の切り傷・ガングリオン。",
        lost: ULNAR_HAND, weak: ["flexor-pollicis-brevis", "lumbricals-of-hand"],
        spared: "尺側手根屈筋と深指屈筋の枝は前腕で分かれるので残る。深指屈筋が指先を強く曲げるので、鷲手はかえってはっきり出る。",
        cannot: [
          { text: "指を広げる・閉じる（骨間筋）" },
          { text: "母指を示指へ寄せる（紙をはさむ）", by: "adductor-pollicis" },
        ],
        signs: [
          { ja: "鷲手", text: "環指と小指の付け根（MP関節）が反り、指の関節（PIP・DIP）が強く曲がる。深指屈筋が残るので、肘での障害よりはっきり出る。", pose: claw(false) },
          FROMENT,
        ],
        numb: "小指と環指の小指側の、手のひら側。手の甲は、手背枝が手首より上で分かれるので保たれる",
        skin: ["ulnar-palmar"],
        asks: ["長い距離を自転車で走ったあと、環指と小指が鷲の爪のように曲がり、小指の手のひら側がしびれる人がいます。手の甲の感覚は保たれています。"],
      },
    ],
  },
  {
    id: "long-thoracic-nerve", region: "upper", roots: "C5〜C7", sign: "翼状肩甲", motor: ["長胸神経"],
    sites: [{
      id: "chest", ja: "胸の横（前鋸筋の表面）", from: SIDE,
      cause: "腋窩のリンパ節を取る手術（乳がん）、重い荷物を肩にかけ続ける。神経が胸の横の表面を長く走るので傷つきやすい。",
      lost: ["serratus-anterior"],
      cannot: [
        { text: "肩甲骨を前へ引き、上へ回す（腕を頭の上まで上げる・前へ押す）", by: "serratus-anterior" },
      ],
      signs: [{ ja: "翼状肩甲", text: "壁を両手で押すと、肩甲骨の内側縁が背中から鳥の翼のように浮き上がる。" }],
      numb: "なし（筋だけに行く神経）",
      asks: ["乳がんで腋窩のリンパ節を取る手術を受けたあと、壁を押すと肩甲骨が翼のように浮く人がいます。"],
    }],
  },
  {
    id: "suprascapular-nerve", region: "upper", roots: "C5・C6", sign: "腕の上げ始めと外旋が弱い", motor: ["肩甲上神経"],
    sites: [{
      id: "notch", ja: "肩甲骨の上の縁（肩甲切痕）", near: ["suprascapular-notch"], from: [-0.4, 0.35, -1],
      cause: "肩甲切痕での締めつけ、ガングリオン、腕を頭の上で振る競技（バレーボール・野球）、肩甲骨の骨折。",
      lost: ["supraspinatus", "infraspinatus"],
      spared: "三角筋・小円筋（腋窩神経）が残るので、腕は上げられ、外旋も弱いながらできる。",
      cannot: [
        { text: "腕を横に上げ始める力が弱まる（棘上筋）", by: "supraspinatus" },
        { text: "腕を外へひねる（外旋）力が弱まる", by: "infraspinatus" },
      ],
      signs: [{ ja: "肩甲棘が浮き出る", text: "棘上筋と棘下筋がやせて、肩甲棘の上と下がくぼみ、肩甲棘が浮き出て見える。" }],
      numb: "皮膚のしびれはない（肩の後ろの奥が痛む。肩関節の感覚を伝える）",
      asks: ["バレーボールの選手で、肩の後ろがやせて肩甲棘が浮き出て、腕を外へひねる力が弱い人がいます。皮膚のしびれはありません。"],
    }],
  },
  {
    id: "superior-trunk-of-brachial-plexus", region: "upper", roots: "C5・C6", sign: "エルプ麻痺（腕が垂れて内へ回る）", motor: [], plexus: true,
    sites: [{
      id: "neck", ja: "首の付け根（上神経幹）", from: [-0.7, 0.2, 0.9],
      cause: "お産のときに頭と肩が強く引き離される、バイクの転倒で肩から落ちる。首と肩の間が強く開くと、上の神経ほど引きのばされる。",
      lost: ["deltoid", "teres-minor", "supraspinatus", "infraspinatus", "biceps-brachii", "brachialis", "brachioradialis", "supinator"],
      weak: ["coracobrachialis", "teres-major", "subscapularis", "extensor-carpi-radialis-longus"],
      spared: "手の筋（C8・T1）と上腕三頭筋（おもに C7）は残るので、手は握れ、肘は伸ばせる。",
      cannot: [
        { text: "腕を横に上げる（三角筋・棘上筋）", by: "deltoid" },
        { text: "腕を外へひねる（棘下筋・小円筋）", by: "infraspinatus" },
        { text: "肘を曲げる（上腕二頭筋・上腕筋）", by: "biceps-brachii" },
        { text: "手のひらを上へ返す（回外筋・上腕二頭筋）", by: "supinator" },
      ],
      signs: [{
        ja: "ウェイターズ・チップの肢位",
        text: "腕が体の横に垂れ、内へひねられ、肘が伸び、手のひらが後ろを向く。残った内旋・伸展・回内の筋に引かれるため。後ろ手にチップを受け取る給仕の形に似る。",
        pose: { from: {}, to: { "shoulder-rot": -45, "shoulder-flex": -8, forearm: 150, "wrist-flex": 35, fingers: 25 } },
      }],
      numb: "上腕と前腕の外側（C5・C6）",
      skin: ["axillary", "radial-arm", "musculocutaneous"],
      asks: ["難産で生まれた赤ちゃんの片方の腕が、体の横に垂れて内へひねられ、肘が伸びて手のひらが後ろを向いています。手は握れます。"],
    }],
  },
  {
    id: "inferior-trunk-of-brachial-plexus", region: "upper", roots: "C8・T1", sign: "クルンプケ麻痺（手の筋がすべて止まる）", motor: [], plexus: true,
    sites: [{
      id: "neck", ja: "首の付け根（下神経幹）", from: [-0.7, 0.2, 0.9],
      cause: "落ちるときに手で枝をつかむなど、腕が上へ強く引かれる、肺の上の端の腫瘍（パンコースト腫瘍）、頚肋。",
      lost: ["abductor-pollicis-brevis", "opponens-pollicis", "flexor-pollicis-brevis", "lumbricals-of-hand", ...ULNAR_HAND, "flexor-carpi-ulnaris"],
      weak: ["flexor-digitorum-profundus", "flexor-digitorum-superficialis", "flexor-pollicis-longus", "pronator-quadratus"],
      spared: "肩と肘の筋（C5〜C7）は残るので、腕は上げられ、肘も曲げ伸ばしできる。",
      cannot: [
        { text: "指を広げる・閉じる（骨間筋）" },
        { text: "母指をほかの指と向き合わせる（対立）", by: "opponens-pollicis" },
        { text: "指を曲げて握る力が弱まる", by: "flexor-digitorum-profundus" },
      ],
      signs: [
        {
          ja: "4本の指の鷲手",
          text: "正中神経の虫様筋も止まるので、示指から小指まで4本とも、付け根（MP関節）が反って指の関節が曲がる。尺骨神経だけのときは環指・小指が目立つ。",
          pose: { from: STRAIGHT, to: { ...ARM_FORWARD, ...fingerPose({ 2: [-18, 55, 30], 3: [-20, 60, 32], 4: [-20, 65, 35], 5: [-25, 65, 35] }), "thumb-abd": 0 } },
        },
        { ja: "ホルネル症候群を伴うことがある", text: "T1 の根の近くで傷つくと、頭へ上る交感神経も切れて、同じ側のまぶたが少し下がり、瞳孔が小さくなり、顔の汗が出にくくなる。" },
      ],
      numb: "前腕と手の小指側（C8・T1）",
      skin: ["ulnar-palmar", "ulnar-dorsal", "medial-antebrachial"],
      asks: ["木から落ちるときに枝を片手でつかんだあと、4本の指すべてが鷲の爪のように曲がり、前腕と手の小指側がしびれる人がいます。"],
    }],
  },
  // ---- 下肢 ----
  {
    id: "femoral-nerve", region: "lower", roots: "L2〜L4", sign: "膝を伸ばせない", motor: ["大腿神経"],
    sites: [
      {
        id: "pelvis", ja: "骨盤の中（腸骨筋の前）", near: ["iliac-fossa"], from: FRONT,
        cause: "腸腰筋の中の出血（血液を固まりにくくする薬を飲んでいる人）、骨盤や腰の手術。",
        lost: ["iliacus", "pectineus", "sartorius", "quadriceps-femoris"],
        spared: "大腰筋（腰神経叢の枝）が残るので、股関節は弱いながら曲げられる。",
        cannot: [
          { text: "膝を伸ばす", by: "quadriceps-femoris" },
          { text: "股関節を曲げる力が弱まる（大腰筋が残る）", by: "iliacus" },
        ],
        signs: [KNEE_GIVE],
        numb: "大腿の前と内側、下腿と足の内側（伏在神経）",
        skin: ["femoral", "saphenous"],
        asks: ["血液を固まりにくくする薬を飲んでいて腸腰筋に出血したあと、膝が伸ばせず、太ももの前がしびれる人がいます。"],
      },
      {
        id: "groin", ja: "鼡径靱帯の下（大腿三角）", near: ["anterior-superior-iliac-spine", "pubic-tubercle"], from: FRONT,
        cause: "鼡径部の刺し傷、股関節の手術、大腿動脈へのカテーテル（神経は動脈のすぐ外側を通る）。",
        lost: ["sartorius", "quadriceps-femoris", "pectineus"],
        spared: "腸骨筋の枝は骨盤の中で分かれるので、股関節は曲げられる。",
        cannot: [{ text: "膝を伸ばす", by: "quadriceps-femoris" }],
        signs: [KNEE_GIVE],
        numb: "大腿の前と内側、下腿と足の内側（伏在神経）",
        skin: ["femoral", "saphenous"],
        asks: ["股関節の手術のあと、膝が伸ばせず、立つと膝がかくんと折れる人がいます。膝蓋腱反射が出ません。"],
      },
    ],
  },
  {
    id: "obturator-nerve", region: "lower", roots: "L2〜L4", sign: "脚を内へ寄せられない", motor: ["閉鎖神経"],
    sites: [{
      id: "canal", ja: "閉鎖管（骨盤の出口）", near: ["obturator-groove"], from: FRONT,
      cause: "骨盤の骨折、難産（胎児の頭で骨盤の壁に押しつけられる）、骨盤の手術・腫瘍。",
      lost: ["adductor-longus", "adductor-brevis", "adductor-minimus", "gracilis", "obturator-externus"], weak: ["adductor-magnus"],
      spared: "大内転筋のハムストリング部（坐骨神経）と恥骨筋（大腿神経）が残る。",
      cannot: [
        { text: "脚を内側へ寄せる（股関節の内転）。脚を組む", by: "adductor-longus" },
      ],
      signs: [{ ja: "脚が外へ振れる", text: "脚を内へ寄せられないので、歩くと脚が外へ開いて回るように出る。" }],
      numb: "大腿の内側の中ほど（閉鎖神経の皮枝）",
      skin: ["obturator"],
      asks: ["難産のあと、脚を内側に寄せられず、太ももの内側がしびれる人がいます。"],
    }],
  },
  {
    id: "superior-gluteal-nerve", region: "lower", roots: "L4〜S1", sign: "トレンデレンブルグ徴候", motor: ["上殿神経"],
    sites: [{
      id: "notch", ja: "大坐骨孔（梨状筋の上）", near: ["greater-sciatic-notch"], from: BACK,
      cause: "殿部への筋肉注射の位置がずれる、股関節の手術。注射は殿部の外側上の所にする。",
      lost: ["gluteus-medius", "gluteus-minimus", "tensor-fasciae-latae"],
      cannot: [
        { text: "脚を横へ開く（股関節の外転）", by: "gluteus-medius" },
        { text: "片足で立ったとき、骨盤を水平に保つ" },
      ],
      signs: [{ ja: "トレンデレンブルグ徴候", text: "麻痺した側の脚で片足立ちすると、反対側の骨盤が下がる。歩くたびに体が左右に揺れる（中殿筋歩行）。" }],
      numb: "なし（筋だけに行く神経）",
      asks: ["殿部に筋肉注射を受けたあと、その側の脚で片足立ちすると、反対側の骨盤が下がる人がいます。"],
    }],
  },
  {
    id: "inferior-gluteal-nerve", region: "lower", roots: "L5〜S2", sign: "階段・立ち上がりができない", motor: ["下殿神経"],
    sites: [{
      id: "notch", ja: "大坐骨孔（梨状筋の下）", near: ["greater-sciatic-notch", "ischial-tuberosity"], from: BACK,
      cause: "股関節の後ろからの手術、骨盤の骨折、殿部の深い傷。",
      lost: ["gluteus-maximus"],
      spared: "ハムストリング（坐骨神経）が残るので、平らな所を歩くことはできる。",
      cannot: [{ text: "股関節を強く伸ばす（いすから立つ・階段を上る・走る）", by: "gluteus-maximus" }],
      signs: [{ ja: "体を後ろへ反らして歩く", text: "踵が着くときに体が前へ折れるのを止められないので、体を後ろへ反らして股関節を固める（大殿筋歩行）。" }],
      numb: "なし（筋だけに行く神経）",
      asks: ["股関節の手術のあと、平らな所は歩けるのに、いすから立ち上がることと階段を上ることができない人がいます。足首と足の指は動かせます。"],
    }],
  },
  {
    id: "sciatic-nerve", region: "lower", roots: "L4〜S3", sign: "膝から下が動かない",
    motor: [
      "坐骨神経（脛骨神経部）", "坐骨神経（総腓骨神経部）", "坐骨神経（長頭は脛骨神経部、短頭は総腓骨神経部）",
      "脛骨神経", "深腓骨神経", "浅腓骨神経", "内側足底神経", "外側足底神経", "内側足底神経（第1）・外側足底神経（第2〜第4）",
    ],
    sites: [{
      id: "buttock", ja: "殿部（梨状筋の下）", near: ["ischial-tuberosity", "greater-trochanter"], from: BACK,
      cause: "殿部への筋肉注射の位置がずれる、股関節の後方脱臼、骨盤の骨折。",
      lost: ["hamstrings", "short-head-of-biceps-femoris", ...CALF, ...FIBULAR, ...PLANTAR], weak: ["adductor-magnus"],
      spared: "大腿四頭筋（大腿神経）が残るので膝は伸ばせ、膝を固めて立つことはできる。",
      cannot: [
        { text: "膝を曲げる", by: "hamstrings" },
        { text: "足首をそらす", by: "tibialis-anterior" },
        { text: "つま先立ち（足首を伸ばす）", by: "triceps-surae" },
        { text: "足の指を動かす" },
      ],
      signs: [FOOT_DROP],
      numb: "膝から下のほぼすべて（下腿と足の内側だけは伏在神経で保たれる）",
      skin: ["lateral-sural", "superficial-fibular", "deep-fibular", "sural", "medial-plantar", "lateral-plantar", "calcaneal"],
      asks: ["殿部への注射のあと、膝を曲げる力が弱く、足首も足の指もまったく動かせなくなった人がいます。"],
    }],
  },
  {
    id: "common-fibular-nerve", region: "lower", roots: "L4〜S2", sign: "下垂足・鶏歩", motor: ["深腓骨神経", "浅腓骨神経"],
    sites: [{
      id: "neck", ja: "腓骨頚のまわり（膝の外側）", near: ["neck-of-fibula"], from: [-1, 0.15, 0.5],
      cause: "足を組んで座る、膝の外側を押すギプスや装具、長く寝たきり、腓骨頭の骨折。神経は腓骨頚の外側の皮膚のすぐ下を巻く。",
      lost: FIBULAR,
      spared: "大腿二頭筋短頭の枝は大腿で分かれるので残る。足首を伸ばす（底屈）・内へ返す筋（脛骨神経）も残る。",
      cannot: [
        { text: "足首をそらす（背屈）", by: "tibialis-anterior" },
        { text: "足の指をそらす", by: "extensor-digitorum-longus" },
        { text: "足の裏を外へ向ける（外反）", by: "fibularis-longus" },
      ],
      signs: [
        FOOT_DROP,
        { ja: "鶏歩", text: "つま先が床に引っかからないよう、膝を高く上げて歩く（ニワトリの歩き方に似る）。" },
      ],
      numb: "下腿の外側と足の甲（母趾と第2趾の間だけは深腓骨神経）",
      skin: ["superficial-fibular", "deep-fibular"],
      asks: [
        "足を組んで長く座っていたら、つま先が上がらなくなり、足の甲がしびれる人がいます。",
        "膝の外側にギプスが当たっていたあと、つま先が床に引っかかるので、膝を高く上げて歩く人がいます。",
      ],
    }, {
      id: "deep", ja: "すねの前（深腓骨神経）", near: ["interosseous-border-of-tibia"], from: [-0.7, 0.12, 0.8],
      cause: "下腿の前の区画の圧が上がる（すねの打撲・激しい運動のあとの前区画症候群）、足首の前を押すきつい靴ひも（先の枝）。",
      lost: ["tibialis-anterior", "extensor-digitorum-longus", "extensor-hallucis-longus", "fibularis-tertius", "extensor-digitorum-brevis", "extensor-hallucis-brevis"],
      spared: "長・短腓骨筋（浅腓骨神経）が残るので、足の裏を外へ向けられる。足の甲の感覚もほとんど保たれる。",
      cannot: [
        { text: "足首をそらす（背屈）", by: "tibialis-anterior" },
        { text: "足の指をそらす", by: "extensor-digitorum-longus" },
      ],
      signs: [FOOT_DROP],
      numb: "母趾と第2趾の間（向かい合う皮膚）だけ",
      skin: ["deep-fibular"],
      asks: ["すねを強く打ったあと、つま先が上がらず、母趾と第2趾の間だけがしびれる人がいます。足の裏を外へ向けることはできます。"],
    }, {
      id: "superficial", ja: "すねの外側（浅腓骨神経）", near: ["groove-for-fibularis-longus"], from: [-1, 0.12, 0.3],
      cause: "下腿の外側の打撲、筋膜を貫く所での締めつけ、足首の捻挫。",
      lost: ["fibularis-longus", "fibularis-brevis"],
      spared: "足首と足の指をそらす筋（深腓骨神経）は残るので、つま先は上がる。",
      cannot: [{ text: "足の裏を外へ向ける（外反）", by: "fibularis-longus" }],
      signs: [{ ja: "足が内へ返りやすい", text: "外反する筋が働かず、足の裏が内を向きやすいので、足首を捻挫しやすい。" }],
      numb: "下腿の外側の下半分と足の甲（母趾と第2趾の間は保たれる）",
      skin: ["superficial-fibular"],
      asks: ["つま先は上がるのに足の裏を外へ向けられず、足の甲がしびれる人がいます。母趾と第2趾の間の感覚は保たれています。"],
    }],
  },
  {
    id: "tibial-nerve", region: "lower", roots: "L4〜S3", sign: "つま先立ちができない",
    motor: ["脛骨神経", "内側足底神経", "外側足底神経", "内側足底神経（第1）・外側足底神経（第2〜第4）"],
    sites: [
      {
        id: "knee", ja: "膝の裏（膝窩）", near: ["popliteal-surface"], from: BACK,
        cause: "膝の裏の深い切り傷、膝関節の脱臼。",
        lost: [...CALF, ...PLANTAR],
        cannot: [
          { text: "つま先立ち（足首を伸ばす＝底屈）", by: "triceps-surae" },
          { text: "足の指を曲げる", by: "flexor-digitorum-longus" },
          { text: "足の裏を内へ向ける（内反）", by: "tibialis-posterior" },
        ],
        signs: [
          { ja: "アキレス腱反射が消える", text: "アキレス腱をたたいても、足首が動かない（S1 の反射）。" },
          { ja: "踵足", text: "足首を蹴り出せず、かかとで歩くようになる。前の筋に引かれて、足は甲側へ反りやすい。" },
        ],
        numb: "足の裏（と、下腿の後ろ外側〈腓腹神経〉）",
        skin: ["sural", "calcaneal", "medial-plantar", "lateral-plantar"],
        asks: ["膝の裏を深く切ったあと、つま先立ちができず、足の裏の感覚がない人がいます。"],
      },
      {
        id: "ankle", ja: "内くるぶしの後ろ（足根管）", near: ["malleolar-groove-of-tibia"], from: [0.8, 0.1, -0.35],
        cause: "足根管症候群（足首の捻挫のあと・ガングリオン・扁平足など）。",
        lost: PLANTAR,
        spared: "下腿の筋の枝は膝の近くで分かれるので、つま先立ちはできる。",
        cannot: [
          { text: "足の指を広げる・寄せる" },
          { text: "足の指の付け根を曲げる" },
        ],
        signs: [{ ja: "足の裏の痛み", text: "足の裏がしびれ、焼けるように痛む。内くるぶしの後ろをたたくと足の裏へ響く。" }],
        numb: "足の裏（かかとの皮膚は踵骨枝が足根管より上で分かれることが多く、保たれやすい）",
        skin: ["medial-plantar", "lateral-plantar"],
        asks: ["足首の捻挫のあと、内くるぶしの後ろをたたくと足の裏へびりっと響き、足の裏がしびれる人がいます。つま先立ちはできます。"],
      },
    ],
  },
  // ---- 頭と首 ----
  {
    id: "facial-nerve", region: "head", roots: "第VII脳神経", sign: "顔の片側が動かない", motor: ["顔面神経"],
    sites: [{
      id: "foramen", ja: "茎乳突孔を出た所（耳の下）", near: ["stylomastoid-foramen"], from: [-0.25, 0.05, 1],
      cause: "ベル麻痺（多くはウイルスによる神経の腫れ）、耳下腺の手術・腫瘍、顔の深い切り傷。",
      lost: FACIAL,
      cannot: [
        { text: "額にしわを寄せる・眉を上げる" },
        { text: "目を固く閉じる" },
        { text: "口をとがらす・口笛を吹く・頬をふくらませる" },
        { text: "歯を見せて笑う（口角を上げる）" },
      ],
      signs: [
        { ja: "兎眼", text: "目を閉じようとしても閉じきれず、眼球が上に回って白目が見える（ベル現象）。涙があふれ、目が乾く。" },
        { ja: "口角が下がる", text: "麻痺した側の口角が下がり、食べ物が頬と歯の間にたまる。水を飲むと口の端からこぼれる。" },
      ],
      numb: "なし（顔の感覚は三叉神経）。顔面神経管の中で傷つくと、舌の前2/3の味覚（鼓索神経）・涙・音が響く（アブミ骨筋）も加わる",
      note: "脳の障害（大脳から顔面神経核への道）では、額のしわは寄せられる。額の筋は左右両方の大脳から命令を受けるため。顔面神経そのものの障害では額も動かない。",
      asks: ["朝起きたら顔の片側が動かず、額にしわを寄せられず、目も閉じきれない人がいます。"],
    }],
  },
  {
    id: "mandibular-nerve", region: "head", roots: "第V脳神経（三叉神経）の第3枝", sign: "口を開けると顎がずれる", motor: ["下顎神経", "顎舌骨筋神経（下顎神経の枝）"],
    sites: [{
      id: "foramen", ja: "頭蓋底の下（卵円孔を出た所）", near: ["foramen-ovale"], from: [-1, 0.02, 0.45],
      cause: "頭蓋底の腫瘍・骨折、三叉神経痛の手術。",
      lost: ["masseter", "temporalis", "medial-pterygoid", "lateral-pterygoid", "mylohyoid", "anterior-belly-of-digastric", "tensor-veli-palatini"],
      spared: "表情筋（顔面神経）は残るので、表情は左右とも作れる。",
      cannot: [
        { text: "その側の奥歯で強くかむ（咬筋・側頭筋）" },
        { text: "下顎を反対側へ動かす（外側翼突筋）" },
      ],
      signs: [{ ja: "口を開けると顎が麻痺した側へずれる", text: "反対側の外側翼突筋だけが下顎を前へ引くので、口を開けると下顎が麻痺した側へずれる。歯をくいしばると、麻痺した側の咬筋が硬くならない。" }],
      numb: "下唇・下顎・頬の後ろからこめかみの皮膚、舌の前2/3（触った感じ）、下の歯",
      asks: ["口を開けると下顎が片側へずれ、下唇とあごの皮膚の感覚が鈍い人がいます。笑うと口は左右とも上がります。"],
    }],
  },
  {
    id: "oculomotor-nerve", region: "head", roots: "第III脳神経", sign: "眼瞼下垂・瞳孔が開く", motor: ["動眼神経"],
    sites: [{
      id: "skull", ja: "頭蓋の中（海綿静脈洞のそば）", from: [-0.3, 0.1, 1],
      cause: "脳動脈瘤（内頚動脈と後交通動脈の分かれ目）による圧迫、糖尿病、頭の外傷。",
      lost: ["superior-rectus", "inferior-rectus", "medial-rectus", "inferior-oblique", "levator-palpebrae-superioris"],
      spared: "外側直筋（外転神経）と上斜筋（滑車神経）が残るので、眼球は外下方へ引かれる。",
      cannot: [
        { text: "眼球を内・上・下へ向ける" },
        { text: "まぶたを上げる" },
        { text: "瞳孔を小さくする・近くに目の焦点を合わせる" },
      ],
      signs: [
        { ja: "眼瞼下垂", text: "上眼瞼挙筋が働かず、上まぶたが垂れて目が開かない。" },
        { ja: "外下方を向く", text: "残った外側直筋と上斜筋に引かれ、眼球が外下方を向いたままになる。物が二つに見える。" },
        { ja: "瞳孔が開く", text: "瞳孔を小さくする副交感神経（動眼神経副核から）も通るので、瞳孔が開き、光を当てても縮まない。" },
      ],
      numb: "なし",
      asks: ["まぶたが垂れ、目が外下方を向いたまま、瞳孔が開いている人がいます。"],
    }],
  },
  {
    id: "abducens-nerve", region: "head", roots: "第VI脳神経", sign: "外を見られない（内斜視）", motor: ["外転神経"],
    sites: [{
      id: "skull", ja: "頭蓋の中（脳幹から海綿静脈洞まで）", from: [-0.3, 0.1, 1],
      cause: "頭蓋の中の圧が高まる（脳の腫れ・出血・腫瘍）、頭の外傷。頭蓋の中を長く走るので傷つきやすい。",
      lost: ["lateral-rectus"],
      cannot: [{ text: "眼球を外へ向ける" }],
      signs: [{ ja: "内斜視", text: "眼球が内側へ寄り、外（麻痺した側）を見ようとすると物が二つに見える。" }],
      numb: "なし",
      asks: ["眼球が内側に寄って、横（外側）を見ると物が二重に見える人がいます。"],
    }],
  },
  {
    id: "trochlear-nerve", region: "head", roots: "第IV脳神経", sign: "下を見ると物が二つに", motor: ["滑車神経"],
    sites: [{
      id: "skull", ja: "頭蓋の中（脳幹の背側から出た所）", from: [-0.3, 0.1, 1],
      cause: "頭の打撲（いちばん細く、脳幹の背側から出て長く走る）。",
      lost: ["superior-oblique"],
      cannot: [{ text: "眼球を内下方へ向ける（下を見る）" }],
      signs: [{ ja: "下を見ると二重", text: "階段を下りるときや本を読むときに物が二つに見える。首を麻痺していない側へ傾けると楽になる。" }],
      numb: "なし",
      asks: ["頭を打ったあと、階段を下りるときに物が二重に見え、首を傾けると楽になる人がいます。"],
    }],
  },
  {
    id: "hypoglossal-nerve", region: "head", roots: "第XII脳神経", sign: "舌が麻痺した側へ曲がる", motor: ["舌下神経"],
    sites: [{
      id: "neck", ja: "首の上部（下顎の下）", from: [-0.6, 0, 1],
      cause: "首の手術（頚動脈の手術など）、頭蓋底の腫瘍。",
      lost: ["genioglossus", "hyoglossus"],
      cannot: [{ text: "舌をまっすぐ前へ出す・左右へ動かす" }],
      signs: [{ ja: "舌が麻痺した側へ曲がる", text: "舌を出すと、麻痺した側へ曲がる。麻痺していない側のオトガイ舌筋だけが舌を前へ押し出すため。麻痺した側の舌はやせる。" }],
      numb: "なし（舌の感覚は舌神経・舌咽神経）",
      asks: ["舌を出すと片側へ曲がり、その側の舌がやせている人がいます。"],
    }],
  },
  {
    id: "recurrent-laryngeal-nerve", region: "head", roots: "第X脳神経（迷走神経）の枝", sign: "声がかすれる", motor: ["反回神経（下喉頭神経）"],
    sites: [{
      id: "neck", ja: "首の下部（気管と食道の間の溝）", from: [-0.4, 0.05, 1],
      cause: "甲状腺の手術。左は大動脈弓の下を回って上るので、大動脈瘤・肺がん・食道がんでも傷つく。",
      lost: ["posterior-cricoarytenoid", "lateral-cricoarytenoid", "thyroarytenoid", "vocalis", "transverse-arytenoid", "oblique-arytenoid", "aryepiglottic"],
      spared: "輪状甲状筋（声帯を張る）は上喉頭神経の外枝なので残る。",
      cannot: [
        { text: "声帯を開く（後輪状披裂筋。息を吸うとき）" },
        { text: "声帯を閉じる・声帯の張りを細かく変える" },
      ],
      signs: [{ ja: "嗄声", text: "片側では声がかすれる。両側だと声帯が開かず、息が苦しくなる。" }],
      numb: "声帯より下の喉頭の粘膜",
      asks: ["甲状腺の手術のあと、声がかすれるようになった人がいます。"],
    }],
  },
  {
    id: "accessory-nerve", region: "head", roots: "第XI脳神経", sign: "肩をすくめられない", motor: ["副神経・頚神経叢（C2〜4）"],
    sites: [{
      id: "neck", ja: "首の横（後頚三角）", from: [-1, 0.1, -0.35],
      cause: "首のリンパ節の手術や生検。後頚三角では神経が皮膚のすぐ下を通る。",
      lost: ["trapezius"],
      spared: "胸鎖乳突筋の枝は後頚三角に入る前に分かれるので、首は回せる。",
      cannot: [
        { text: "肩をすくめる（肩甲骨を上げる）", by: "descending-part-of-trapezius" },
        { text: "腕を頭の上まで上げる（肩甲骨を上へ回す）", by: "trapezius" },
      ],
      signs: [{ ja: "肩が下がる", text: "麻痺した側の肩が下がり、肩甲骨が外へずれる。重い物を持つと肩が痛む。" }],
      numb: "なし",
      asks: ["首のリンパ節の生検のあと、肩をすくめられず、肩が下がってきた人がいます。首を回すことはできます。"],
    }],
  },
];

export const cutById = new Map(NERVE_CUTS.map((cut) => [cut.id, cut]));

/** 当てる問い（症状 → 神経）。choices は答えと同じ体の部分から3つ（足りなければほかから） */
export interface CutQuestion {
  cut: NerveCut;
  site: CutSite;
  ask: string;
  choices: NerveCut[];
}

/** 問いを count 問作る。random を渡すと決まった並びにできる（テスト用） */
export function cutQuestions(count: number, random: () => number = Math.random, region?: CutRegion): CutQuestion[] {
  const shuffle = <T>(list: T[]): T[] => {
    const out = [...list];
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  };
  const pool = NERVE_CUTS.filter((cut) => !region || cut.region === region)
    .flatMap((cut) => cut.sites.flatMap((site) => site.asks.map((ask) => ({ cut, site, ask }))));
  // 同じ神経が続きすぎないよう、まず神経ごとに1問ずつ、足りなければ残りから
  const first: typeof pool = [];
  const rest: typeof pool = [];
  const seen = new Set<string>();
  for (const item of shuffle(pool)) {
    if (seen.has(item.cut.id)) rest.push(item);
    else {
      seen.add(item.cut.id);
      first.push(item);
    }
  }
  return [...first, ...rest].slice(0, count).map(({ cut, site, ask }) => {
    const same = shuffle(NERVE_CUTS.filter((other) => other !== cut && other.region === cut.region));
    const others = shuffle(NERVE_CUTS.filter((other) => other !== cut && other.region !== cut.region));
    return { cut, site, ask, choices: shuffle([cut, ...[...same, ...others].slice(0, 3)]) };
  });
}
