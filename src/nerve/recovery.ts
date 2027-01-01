/**
 * 治るまで（神経を切る）: 切れた神経は、縫い合わせると切り口から先へ1日に約1 mm 伸びる。3Dの神経の道のりから、筋ごとに信号が戻る時期の目安を出す。
 * 縫ってから伸び始めるまでの日数・筋との接合ができる日数は入れない（目安であることを画面に書く）
 */
export const GROWTH_MM_PER_DAY = 1;
/** 神経が来ないままだと、筋が線維や脂肪に置きかわって戻りにくくなる目安（日） */
export const LATE_DAYS = 540;

export interface RecoveryRow {
  term: string;
  /** 切り口から筋までの道のり（mm） */
  mm: number;
  days: number;
}
export function recoveryRows(muscles: { term: string; meters: number }[]): RecoveryRow[] {
  return muscles.map(({ term, meters }) => {
    const mm = Math.max(5, Math.round((meters * 1000) / 5) * 5);
    return { term, mm, days: Math.round(mm / GROWTH_MM_PER_DAY) };
  }).sort((a, b) => a.days - b.days);
}
/** 日数を「約3か月」「約1年2か月」の形に */
export function spell(days: number): string {
  if (days < 45) return `約${Math.max(1, Math.round(days / 7))}週間`;
  const months = Math.round(days / 30.4);
  if (months < 12) return `約${months}か月`;
  const rest = months % 12;
  return `約${Math.floor(months / 12)}年${rest ? `${rest}か月` : ""}`;
}
