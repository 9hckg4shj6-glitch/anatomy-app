/**
 * BudouX の文を分ける部分と日本語のモデルだけを読む（src/phrase.ts があとから読み込む。約 25KB）。
 * 包みの入口（"budoux"）から読むと HTML 処理の部分（サーバー用の DOM ライブラリ）まで入って約 400KB になるので、
 * vite.config.ts の別名（budoux-parser・budoux-ja）で中のファイルを直に読む
 */
import { Parser } from "budoux-parser";
import { model } from "budoux-ja";

export const createParser = (): Parser => new Parser(model);
