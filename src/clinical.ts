import clinicalJson from "../content/clinical.json";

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

/** 臨床項目のある語の数（使い方ガイドなどで使う） */
export const clinicalCount = clinical.size;
