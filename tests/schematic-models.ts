import fs from "node:fs";
import path from "node:path";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import type { CardiacCycle } from "../src/motions";
import { loadOrganShapes } from "../src/motion-models/body";
import { buildFetal, FORAMEN, type FetalExtras } from "../src/motion-models/fetal";
import { FETAL_GLB } from "../src/motion-models/fetal-file";
import { loadBeatHeart } from "../src/motion-models/heartbeat";
import { loadParts } from "../src/motion-models/parts";
import { buildSarcomere, type SarcomereExtras } from "../src/motion-models/sarcomere";
import { SARCOMERE_GLB } from "../src/motion-models/sarcomere-file";
import type { SchematicModel } from "../src/motion-models/schematic";

/** テスト用: 画面が GLB を取りに行く所を、public/ のファイルから読むように替える */
export function readModelsFromDisk(): void {
  GLTFLoader.prototype.loadAsync = function (this: GLTFLoader, url: string) {
    const bytes = fs.readFileSync(path.join(import.meta.dirname, "../public", url));
    // jsdom の中なので、Node の Buffer の中身をこの環境の ArrayBuffer に写す
    const buffer = new ArrayBuffer(bytes.byteLength);
    new Uint8Array(buffer).set(bytes);
    return this.parseAsync(buffer, "");
  };
}

export const sarcomereParts = () => loadParts<SarcomereExtras>(SARCOMERE_GLB);
export const fetalParts = () => loadParts<FetalExtras>(FETAL_GLB);

export const sarcomereModel = async (): Promise<SchematicModel> => buildSarcomere(await sarcomereParts());

export async function fetalModel(): Promise<SchematicModel> {
  const cycle = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "../public/motions/cardiac-cycle.json"), "utf8")) as CardiacCycle;
  const [parts, organs, heart] = await Promise.all([fetalParts(), loadOrganShapes(), loadBeatHeart(cycle, { fetal: { hole: FORAMEN } })]);
  return buildFetal({ parts, organs, heart, cycle });
}
