import { db, nowIso } from "../db";
import { h } from "../dom";
import { canUseExam } from "../profile";

export type TabName = "today" | "study" | "look" | "play" | "model" | "records" | "settings";

/** 各タブの1行の説明（そのタブで何ができるか） */
const TEXTS: Record<TabName, [title: string, text: string]> = {
  today: ["今日", "毎日ここから。覚えた語の復習が1タップで始まります。人体の部位をタップすると図鑑で開きます。"],
  study: ["学ぶ", "上のボタンが次にすることです。ほかは、覚える・確かめる・分かるに分けてあります。骨だけを覚えたいときは「骨学の学習」から。"],
  look: ["調べる", "授業や実習の合間に、日本語・英語からすぐ1語を引けます。☆を付けた語もここに集まります。名前が分からないときは、3D・図・病気からも探せます。"],
  play: ["遊ぶ", "からだの旅・神経を切る・動きの図鑑・心電図・胚の育ち・男女の骨盤。体の中を進む・切る・動かして、しくみを確かめます。"],
  model: ["3D模型", "「見る」は部位をタップすると説明が出ます。「自由に操作」（上級）は部品を隠す・取り外す・透かす・切って見られます。場所の分からない部位は「探す」から。"],
  records: ["記録", "続けた日・解いた数・学んだ語と、覚え具合（進捗）を見ます。"],
  settings: ["設定", "右上の歯車から開きます。アカウントと同期、コース・目的・1日の数・試験の日・文字の大きさなど。使い方と出典もここにあります。"],
};

/** 「くわしく ›」の行き先が「6つのタブと設定」の章でないタブ（それぞれの使い方の章がある） */
const GUIDE_OF: Partial<Record<TabName, string>> = { look: "#/guide/look", model: "#/guide/model" };

/** この回数だけ見たら出さない（閉じればすぐ出さない） */
const SHOW_TIMES = 5;
/** db.settings のキー。タブごとに見た回数（閉じたら -1） */
const KEY = "tabIntros";

/** 使い方の「はじめの案内をもう一度出す」 */
export async function resetTabIntros(): Promise<void> {
  await db.settings.delete(KEY);
}

/**
 * タブの一番上に出す1行の説明（docs/普段使い.md「はじめての人への案内」）。はじめのうちだけ出し、× で閉じる。
 * 見た回数を数え、SHOW_TIMES 回で出さなくなる。出さないときは空文字
 */
export async function tabIntro(tab: TabName): Promise<HTMLElement | ""> {
  const saved = (await db.settings.get(KEY))?.value;
  const counts: Partial<Record<TabName, number>> = saved && typeof saved === "object" ? { ...(saved as Record<TabName, number>) } : {};
  const seen = counts[tab] ?? 0;
  if (seen < 0 || seen >= SHOW_TIMES) return "";
  counts[tab] = seen + 1;
  void db.settings.put({ key: KEY, value: counts, updatedAt: nowIso() });
  const [title, full] = TEXTS[tab];
  // 骨学試験は一旦、名前に「シマエナガ」を含む人だけ（src/profile.ts）
  const text = canUseExam() ? full : full.replace("・骨学試験", "").replace("・試験の日", "");
  const box = h("aside", { class: "tab-intro", "aria-label": `${title}のタブについて` },
    // 使い方の「6つのタブと設定」の章を、このタブを選んで開く（3D模型と調べるは、それぞれの章）
    h("p", {}, h("b", {}, `${title}：`), text, " ", h("a", { href: GUIDE_OF[tab] ?? `#/guide/tabs/${tab}` }, "くわしく ›")),
    h("button", {
      class: "tab-intro-close", type: "button", "aria-label": "この説明を閉じる", title: "閉じる",
      onClick: () => {
        counts[tab] = -1;
        void db.settings.put({ key: KEY, value: counts, updatedAt: nowIso() });
        box.remove();
      },
    }, "×"),
  );
  return box;
}
