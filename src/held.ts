import type { AppContext } from "./ui/context";

/**
 * 公開を止めているもの（遺体の断面の写真と、専門の人の確認が済んでいない画面）。
 * 中身は held/（git の対象外）にあり、公開版にもリポジトリにも入れない。`npm run dev:held` のときだけ、確認のために開ける。
 * ほかのときは下の条件が組み立てで消えて、held/ は読まれない（tests/held.test.ts）
 */
export interface HeldModule {
  /** 画面の名前（main.ts の PAGES に足す） */
  pages: Record<string, [title: string, href: string]>;
  /** 3Dを高めに出す画面 */
  stage: string[];
  screens: Record<string, (ctx: AppContext, arg: string) => Promise<void>>;
}

export async function loadHeld(): Promise<HeldModule | null> {
  if (import.meta.env.MODE !== "held") return null;
  const load = Object.values(import.meta.glob<{ default: HeldModule }>("../held/app/index.ts"))[0];
  return load ? (await load()).default : null;
}
