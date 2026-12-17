import guideJson from "../../content/osteology/bone-guide.json";

/**
 * 骨の説明（content/osteology/bone-guide.json）。全身の骨をめぐるレッスンの凡例で骨を押すと、
 * 名前・語源と並べて「どこ」「形と目印」「はたらき」の3文を出す。初学者向けの短い説明で、語のカードの説明（note）とは別。
 * docs/骨学の学習.md の「骨の説明」
 */
export interface BoneGuide {
  where: string;
  look: string;
  role: string;
}

export const GUIDE_LABELS: [keyof BoneGuide, string][] = [["where", "どこ"], ["look", "形と目印"], ["role", "はたらき"]];

export const boneGuides: Record<string, BoneGuide> = (guideJson as { bones: Record<string, BoneGuide> }).bones;

export const guideOf = (id: string): BoneGuide | undefined => boneGuides[id];
