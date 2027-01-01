import { h } from "../dom";
import type { Vec3 } from "../landmarks";
import type { AppContext } from "../ui/context";
import { numbSkin, SKIN_JA } from "./skin";

/** 皮膚の3Dを場面に置いて、押した所の感じ方を返す（神経を切るの「しびれ」と、患者を診る） */
export interface SkinSpec {
  limb: "upper" | "lower";
  numb: string[];
  from: Vec3;
  alive: () => boolean;
  touched: (text: string, hit: { skin: string; numb: boolean; core: boolean }) => void;
  /** しびれる所を塗らずに隠す（患者を診る。触れた所だけ分かる） */
  hide?: boolean;
}
export async function skinStage(ctx: AppContext, spec: SkinSpec): Promise<void> {
  const { viewer } = ctx;
  const [skin] = await Promise.all([numbSkin(spec.limb, spec.numb), viewer.show({ systems: ["skeletal"], body: true })]);
  if (ctx.signal.aborted || !spec.alive()) return;
  viewer.setKinetic(null);
  viewer.setTags(null);
  viewer.setStage({ solid: [], body: true });
  viewer.setSchematic(skin.group);
  const frame = () => viewer.frameSchematic(spec.from, spec.numb.length && !spec.hide ? 0.82 : 0.95, spec.hide ? undefined : skin.numbed ?? undefined);
  frame();
  const spot = h("div", { class: "stage-tag cut-side" });
  viewer.onSchematicPick = (id, point) => {
    if (!id || !point) return;
    const hit = skin.touch(id, point);
    const text = hit.core && hit.numb ? "ほとんど感じない" : hit.numb ? "鈍く感じる" : "ふつうに感じる";
    spot.className = `stage-tag cut-side ${hit.numb ? "is-cut" : "is-ok"}`;
    spot.textContent = text;
    viewer.setTags([{ element: spot, at: [point[0], point[1] + 0.012, point[2]] }]);
    spec.touched(spec.hide ? `触れると「${text}」` : `「${text}」 ─ ${SKIN_JA[id] ?? id}の受け持ち`, hit);
  };
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (spec.hide) skin.paint(0);
  else if (!still && spec.numb.length) {
    let begun = 0;
    viewer.onTick = (now) => {
      begun ||= now;
      const t = Math.min(1, (now - begun) / 900);
      skin.paint(t * t * (3 - 2 * t));
      viewer.redraw();
      if (t >= 1) viewer.onTick = null;
    };
  }
}
