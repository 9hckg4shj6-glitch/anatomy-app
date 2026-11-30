import type { MotionQuestion } from "./motion-quiz";

/**
 * 平面図に重ねる「通り道」（docs/追加・改訂案.md の③ 呼吸と嚥下の見比べ）。
 * 同じ図の上で、通り道（矢印）と、そのときにふさがる所（黒い線）を切りかえて見比べる。
 * 座標は図の幅・高さに対する 0〜1（public/plates/index.json のラベルの at と同じ）
 */

type Pt = [number, number];

export interface RouteGate {
  /** ふさぐ所の両端 */
  from: Pt;
  to: Pt;
  /** 図の上の札（短く） */
  tag: string;
  /** 札の置き場所（札の真ん中） */
  tagAt: Pt;
}

export interface RouteStep {
  /** 図のラベルの語（押すとその名前を光らせる） */
  term?: string;
  /** 語の無い所の名前 */
  ja?: string;
  text: string;
}

export interface PlateRoute {
  id: string;
  /** 切りかえのボタンの名前 */
  label: string;
  /** 通るもの（「空気」「食べ物」） */
  traveler: string;
  color: string;
  lead: string;
  /** 矢印の道（はじめから終わりへ） */
  path: Pt[];
  /** 通るもの（空気・食べ物）の札の置き場所（図の名前の番号に重ならない所） */
  travelerAt: Pt;
  /** このときふさがっている所 */
  gates: RouteGate[];
  /** 通る順 */
  steps: RouteStep[];
}

export interface PlateRoutes {
  /** 欄の見出し */
  title: string;
  intro: string;
  routes: PlateRoute[];
  /** 2つの道の交わる所（見比べの要点） */
  cross: string;
  /** 確かめる（4択。u・station は使わない） */
  questions: (MotionQuestion & { route: string })[];
  /** ほかの画面からのリンク（からだの旅など） */
  related?: { href: string; label: string }[];
}

const AIR = "#2a6fc4";
const FOOD = "#0f7a58";

export const PLATE_ROUTES: Record<string, PlateRoutes> = {
  "pharynx-sagittal": {
    title: "呼吸と飲み込むを見比べる",
    intro: "空気の道と食べ物の道は、咽頭で交わります。同じ図の上で「呼吸」と「飲み込む」を切りかえて、どこがふさがるかを見比べます。",
    cross: "交わるのは咽頭口部と咽頭喉頭部。空気はその前（喉頭）へ、食べ物は後ろ（食道）へ分かれる。飲み込む一瞬だけ、軟口蓋と喉頭蓋が空気の道をふさぐので、その間は息が止まる。",
    routes: [
      {
        id: "breath", label: "呼吸", traveler: "空気", color: AIR,
        lead: "鼻から吸った空気は、鼻腔 → 咽頭（鼻部・口部・喉頭部）→ 喉頭 → 気管へ進む。息をしている間は、軟口蓋は下がり、喉頭蓋は立ち、食道の入口は閉じている。",
        travelerAt: [0.85, 0.45],
        path: [[0.93, 0.362], [0.86, 0.338], [0.72, 0.338], [0.56, 0.338], [0.42, 0.332], [0.33, 0.33], [0.255, 0.345], [0.215, 0.39], [0.205, 0.46], [0.212, 0.53], [0.215, 0.6], [0.225, 0.67], [0.24, 0.74], [0.245, 0.79], [0.235, 0.86], [0.22, 0.95]],
        gates: [
          { from: [0.106, 0.782], to: [0.148, 0.771], tag: "食道の入口は閉じている", tagAt: [0.2, 0.975] },
        ],
        steps: [
          { term: "naris", text: "鼻の穴から入る。" },
          { term: "nasal-cavity", text: "鼻甲介の間を通り、温められ・湿り・ちりを除かれる。" },
          { term: "choanae", text: "鼻腔の後ろの出口。ここから咽頭へ。" },
          { term: "nasopharynx", text: "軟口蓋より上の咽頭。軟口蓋が下がっているので、口部へ下りられる。" },
          { term: "oropharynx", text: "口の奥の咽頭。食べ物の道と同じ所を通る。" },
          { term: "laryngopharynx", text: "喉頭の後ろの咽頭。空気はここで前の喉頭へ入る。" },
          { term: "epiglottis", text: "息をしている間は立っていて、喉頭の入口が開いている。" },
          { term: "glottis", text: "左右の声帯の間のすきま。息をするときは開く。" },
          { term: "trachea", text: "気管から気管支・肺へ。" },
        ],
      },
      {
        id: "swallow", label: "飲み込む", traveler: "食べ物", color: FOOD,
        lead: "舌が食べ物を口の奥へ押しこむと、あとは反射（嚥下反射）で進む。軟口蓋が上がって鼻への道を、喉頭が上がり喉頭蓋が倒れて気管への道をふさぎ、食道の入口がゆるんで食べ物が通る。",
        travelerAt: [0.62, 0.48],
        path: [[0.64, 0.414], [0.52, 0.411], [0.42, 0.414], [0.34, 0.433], [0.29, 0.47], [0.26, 0.53], [0.232, 0.59], [0.19, 0.645], [0.166, 0.705], [0.143, 0.752], [0.125, 0.795], [0.114, 0.855], [0.104, 0.91], [0.096, 0.96]],
        gates: [
          { from: [0.37, 0.372], to: [0.185, 0.33], tag: "軟口蓋が上がる", tagAt: [0.3, 0.27] },
          { from: [0.248, 0.598], to: [0.17, 0.755], tag: "喉頭蓋が倒れる", tagAt: [0.6, 0.775] },
          { from: [0.19, 0.787], to: [0.3, 0.787], tag: "声門も閉じる", tagAt: [0.6, 0.845] },
        ],
        steps: [
          { term: "oral-cavity", text: "かみ砕いて舌の上で丸め、舌で口の奥へ押しこむ（ここまでは自分の意志で）。" },
          { term: "soft-palate", text: "上がって咽頭の後ろの壁に付き、鼻への道（咽頭鼻部）をふさぐ。" },
          { term: "oropharynx", text: "ここからは嚥下反射。空気の道と同じ所を通る。" },
          { term: "epiglottis", text: "喉頭が上前へ引き上げられ、喉頭蓋が倒れて喉頭の入口にふたをする。" },
          { term: "glottis", text: "声門も閉じて、気管へ入るのを二重に防ぐ。この間は息が止まる。" },
          { term: "laryngopharynx", text: "喉頭の後ろを下る。" },
          { ja: "食道", text: "ふだん閉じている入口（輪状軟骨の後ろ）がゆるみ、食道へ。あとは蠕動で胃へ。" },
        ],
      },
    ],
    questions: [
      {
        route: "swallow", prompt: "飲み込むとき、鼻への道（咽頭鼻部）をふさぐのは？", choices: ["軟口蓋", "喉頭蓋", "舌", "声帯"], answer: 0,
        explain: "軟口蓋が上がって咽頭の後ろの壁に付く。うまくいかないと、飲んだものが鼻へ逆流する。",
      },
      {
        route: "swallow", prompt: "飲み込むとき、喉頭の入口にふたをするのは？", choices: ["喉頭蓋", "軟口蓋", "口蓋垂", "甲状軟骨"], answer: 0,
        explain: "喉頭が上前へ引き上げられ、喉頭蓋が倒れて入口をふさぐ。声門も閉じる。",
      },
      {
        route: "breath", prompt: "空気の道と食べ物の道が交わるのは？", choices: ["咽頭", "喉頭", "鼻腔", "食道"], answer: 0,
        explain: "咽頭口部と咽頭喉頭部は、空気と食べ物の両方が通る。その下で空気は前の喉頭へ、食べ物は後ろの食道へ分かれる。",
      },
      {
        route: "breath", prompt: "息をしている間、閉じているのは？", choices: ["食道の入口", "喉頭の入口", "後鼻孔", "声門"], answer: 0,
        explain: "食道の入口はふだん閉じていて、空気が食道へ入らない。飲み込む一瞬だけゆるむ。",
      },
      {
        route: "swallow", prompt: "食道は、喉頭（気管）の前と後ろのどちらにある？", choices: ["後ろ", "前", "右", "左"], answer: 0,
        explain: "図の左が後ろ。食べ物は喉頭の後ろを下って食道へ入る。食道は気管の後ろを下る。",
      },
      {
        route: "swallow", prompt: "飲み込んでいる間、息はどうなる？", choices: ["止まる", "鼻から吸い続ける", "口から吐き続ける", "変わらない"], answer: 0,
        explain: "軟口蓋と喉頭蓋・声門が空気の道をふさぐので、飲み込む一瞬は息が止まる（嚥下性無呼吸）。",
      },
    ],
    related: [{ href: "#/journey/food", label: "食べ物の旅で、口から肛門まで進む" }],
  },
};

/** 図を開くときに通り道を選んでおくアドレス（#/organs/<臓器>/<図>/@<道>） */
export function routeHref(organId: string, plateId: string, routeId: string): string {
  return `#/organs/${organId}/${plateId}/@${routeId}`;
}
