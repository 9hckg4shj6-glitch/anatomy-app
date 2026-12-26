import { db, nowIso } from "../db";
import { h } from "../dom";

/** db.settings のキー。× で閉じたこと */
export const SHOWCASE_KEY = "showcaseClosed";
/** 学んだ語がこの数になるまで出す（続けている人の今日の画面は、今までどおり短く） */
export const SHOWCASE_UNTIL = 60;

interface Sight {
  href: string;
  /** public/ からの絵 */
  image: string;
  title: string;
  sub: string;
}

/**
 * 今日の「見どころ」（docs/最初の体験.md）: 覚えるほかに何ができるかを、始めて間もない人に絵で見せる。押すとその画面へ。
 * 学ぶの一番下（しくみを体験）や調べるの中（心電図）にあって、はじめのうちは見つけにくいもの
 */
export const SIGHTS: Sight[] = [
  { href: "#/motions/heartbeat", image: "motions/thumbs/heartbeat.webp", title: "心臓の1拍", sub: "弁が開き、血液が流れる" },
  { href: "#/journey/blood", image: "showcase/journey.webp", title: "血液の1滴の旅", sub: "心臓から脳や腕へ" },
  { href: "#/cut/radial-nerve", image: "showcase/cut.webp", title: "神経を切ると", sub: "手首が上がらなくなる" },
  { href: "#/motions/gait", image: "motions/thumbs/gait.webp", title: "歩くときの筋", sub: "どの筋がいつ働くか" },
  { href: "#/ecg", image: "showcase/ecg.webp", title: "心電図モニター", sub: "波と心臓の電気を一緒に" },
];

/** 出すかどうか。学んだ語が増えるか、× で閉じたら出さない */
export const showsShowcase = (learned: number, closed: unknown): boolean => !closed && learned < SHOWCASE_UNTIL;

export function showcase(): HTMLElement {
  const box = h("section", { class: "home-card showcase", "aria-label": "見どころ" },
    h("div", { class: "showcase-head" },
      h("h3", {}, "見どころ"),
      h("button", {
        class: "showcase-close", type: "button", "aria-label": "見どころを閉じる", title: "閉じる（「学ぶ」と「調べる」からいつでも開けます）",
        onClick: () => {
          box.remove();
          void db.settings.put({ key: SHOWCASE_KEY, value: true, updatedAt: nowIso() });
        },
      }, "×")),
    h("ul", { class: "showcase-list" }, ...SIGHTS.map((sight) => h("li", {},
      h("a", { class: "showcase-card", href: sight.href },
        h("img", { src: `${import.meta.env.BASE_URL}${sight.image}`, alt: "", loading: "lazy", decoding: "async", width: "360", height: "240" }),
        h("b", {}, sight.title), h("span", {}, sight.sub))))));
  return box;
}
