// vite.config.ts の organSplit が content/organs.json から作るモジュール（形は src/content.ts の OrganCore と src/organ-details.ts）
declare module "virtual:organs-core" {
  const data: { organs: unknown[] };
  export default data;
}
declare module "virtual:organs-detail" {
  const data: { organs: unknown[] };
  export default data;
}

// vite.config.ts の define で入るアプリの版（src/app-version.ts）
declare const __APP_BUILD__: { commit: string; builtAt: string };

// N8AO（スクリーンスペースのアンビエントオクルージョン。src/cinematic.ts）は型の定義を持たないので、使う所だけ書く
declare module "n8ao" {
  import type { Camera, Color, Scene } from "three";
  import { Pass } from "postprocessing";
  export class N8AOPostPass extends Pass {
    constructor(scene: Scene, camera: Camera, width?: number, height?: number);
    configuration: {
      aoRadius: number; distanceFalloff: number; intensity: number; color: Color; screenSpaceRadius: boolean; halfRes: boolean;
      gammaCorrection: boolean; transparencyAware: boolean; accumulate: boolean; aoSamples: number; denoiseSamples: number; denoiseRadius: number;
    };
    setQualityMode(mode: "Performance" | "Low" | "Medium" | "High" | "Ultra"): void;
  }
}

// BudouX の中のファイル（vite.config.ts の別名。src/phrase-parser.ts）
declare module "budoux-parser" {
  export { Parser } from "budoux";
}
declare module "budoux-ja" {
  export const model: { [key: string]: { [key: string]: number } };
}
