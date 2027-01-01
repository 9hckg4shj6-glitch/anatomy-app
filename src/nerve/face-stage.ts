import { h } from "../dom";
import type { AppContext } from "../ui/context";
import type { SchematicTag } from "../viewer";
import { Face } from "./face";
import type { FaceState } from "./face-exam";

/** 顔の3Dを場面に置いて、声かけに応じさせる（神経を切るの「顔を診る」と、患者を診る） */
export interface FaceSpec {
  seconds: number;
  /** その場面がまだ要るか（あとから別の場面を頼んだら false） */
  alive: () => boolean;
  numb: boolean;
  /** 「切った側」と書かない（患者を診る） */
  plain?: boolean;
  /** 顔全体か、両眼に寄るか */
  close: "face" | "eyes";
  state: (u: number) => FaceState;
  normal: (u: number) => FaceState;
}
export async function faceStage(ctx: AppContext, spec: FaceSpec): Promise<void> {
  const { viewer } = ctx;
  const face = await Face.create();
  if (ctx.signal.aborted || !spec.alive()) return;
  viewer.setKinetic(null);
  viewer.hideCompass(true);
  viewer.setStage({ solid: [] });
  viewer.setPartLabel(null);
  viewer.setSchematic(face.group);
  face.setNumb(spec.numb ? 1 : 0);
  const tag = (text: string, tone: string, at: SchematicTag["at"]): SchematicTag => ({ element: h("div", { class: `stage-tag cut-side ${tone}` }, h("b", {}, text)), at });
  const [right, tone] = spec.plain ? ["右", "is-ok"] : ["右（切った側）", "is-cut"];
  const eyes = spec.close === "eyes";
  const [xr, yr, zr] = face.mark("eyeR");
  const [xl, yl, zl] = face.mark("eyeL");
  viewer.setTags(eyes ? [tag(right, tone, [xr - 0.012, yr + 0.034, zr]), tag("左", "is-ok", [xl + 0.012, yl + 0.034, zl])]
    // 顔に重ならないよう、あごの横の空いた所に置く
    : [tag(right, tone, [xr - 0.066, yr - 0.096, zr - 0.03]), tag("左", "is-ok", [xl + 0.066, yl - 0.096, zl - 0.03])]);
  // スマホの低い枠では、上の声かけの文が額に重ならないよう、顔を少し下げて小さく映す
  const low = matchMedia("(max-width: 760px)").matches;
  const frame = () => viewer.closeIn(eyes ? [0, yr + (low ? 0.008 : -0.004), zr] : [0, yr + (low ? 0.002 : -0.025), 0.06], eyes ? 0.062 : low ? 0.142 : 0.135, false, [0, 0.02, 1]);
  frame();
  requestAnimationFrame(() => {
    if (!ctx.signal.aborted && spec.alive()) frame();
  });
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (still) {
    face.set(spec.state(0.5));
    viewer.redraw();
    return;
  }
  let begun = 0;
  viewer.onTick = (now) => {
    begun ||= now;
    if (face.set(spec.state((((now - begun) / 1000 + 0.2) % spec.seconds) / spec.seconds))) viewer.redraw();
  };
}
