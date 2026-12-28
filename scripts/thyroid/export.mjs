// 甲状腺を首に合わせて置くための、まわりの形を書き出す（scripts/thyroid/thyroid.py が読む）。
// GLB にする前の形に位置の直し（scripts/fit/。頚部の気管・総頚動脈・迷走神経）を当てたものなので、先に node scripts/fit/fit.mjs neck-carotid,neck-vagus,neck-airway を済ませておく。
// 出力: data-raw/thyroid/input.json（m・Y上・前が +z・本人の右が -x）
// 使い方: node scripts/thyroid/export.mjs && python3 scripts/thyroid/thyroid.py
import fs from "node:fs";
import path from "node:path";

process.env.HIRES ??= "1";
const { db, loadDb } = await import("../pins/geometry.mjs");
const OUT = path.resolve(import.meta.dirname, "../../data-raw/thyroid");
/** airway: 気管・喉頭・食道（中に入れない）。vessel: 頚動脈・内頚静脈。muscle: 舌骨下筋・咽頭収縮筋・頚長筋。nerve: 反回神経・迷走神経・頚神経ワナ・胸管 */
export const AROUND = {
  airway: ["FJ2541", "FJ2440", "FJ2808", "ZA_Laryngopharynx", "FJ2563", "FJ2781", "FJ2783", "FJ2799", "FJ2801"],
  vessel: ["FJ3483", "FJ3564", "ZA_Left_common_carotid_artery", "ZA_Right_common_carotid_artery", "FJ3485", "FJ3585", "ZA_Internal_jugular_veinl", "ZA_Internal_jugular_veinr"],
  muscle: ["FJ1575", "FJ1597", "FJ1577", "FJ1599", "FJ1574", "FJ1596", "FJ2740", "FJ2752", "FJ1557", "FJ1601", "FJ1565", "FJ1586"],
  nerve: ["ZP_recurrent_laryngeal_nerve_l", "ZP_recurrent_laryngeal_nerve_r", "ZP_superior_laryngeal_nerve_l", "ZP_superior_laryngeal_nerve_r", "ZA_Vagus_nerve_X_l", "ZA_Vagus_nerve_X_r", "ZP_ansa_cervicalis_l", "ZP_ansa_cervicalis_r", "ZP_thoracic_duct"],
  gland: ["ZA_Superior_parathyroid_glandl", "ZA_Superior_parathyroid_glandr", "ZA_Inferior_parathyroid_glandl", "ZA_Inferior_parathyroid_glandr"],
};
await loadDb({ za: true });
const { mesh } = db();
const out = {};
for (const [group, ids] of Object.entries(AROUND)) {
  out[group] = ids.map((id) => {
    const p = mesh(id);
    if (!p) throw new Error(`部品 ${id} がありません`);
    return { id, positions: Array.from(p.positions, (v) => +v.toFixed(5)), indices: Array.from(p.indices) };
  });
}
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, "input.json"), JSON.stringify(out));
console.log(Object.entries(out).map(([k, v]) => `${k} ${v.length}`).join("・"));
