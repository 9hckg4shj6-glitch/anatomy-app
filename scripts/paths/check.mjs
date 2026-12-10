// 道すじの管（scripts/paths/index.mjs）を確かめる絵: node scripts/paths/check.mjs [名前の一部（カンマで複数）] → data-raw/paths/<場面>-<向き>.png
// 目印の形（筋・血管・器官）と一緒に、作った管を濃い色で描く。座標は scripts/pins/geometry.mjs と同じ。
import fs from "node:fs";
import path from "node:path";
import { loadDb, db, makeFrame, render } from "../pins/geometry.mjs";
import { pathNames } from "./index.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const OUT = path.join(ROOT, "data-raw/paths");
fs.mkdirSync(OUT, { recursive: true });
await loadDb({ za: true });
const { elementNames, mesh } = db();
const ids = new Map();
for (const [id, name] of elementNames) ids.set(name.toLowerCase(), [...(ids.get(name.toLowerCase()) ?? []), id]);
const byName = (name, color) => {
  // "za:<名前>" は Z-Anatomy の形だけ（BodyParts3D に同じ名前の短い形がある内頚静脈など）
  const za = name.startsWith("za:");
  const list = (ids.get(za ? name.slice(3) : name) ?? []).filter((id) => !za || /^ZA_/.test(id));
  if (!list.length) throw new Error(`no ${name}`);
  return list.map((id) => ({ ...mesh(id), color }));
};
const C = { muscle: "#c9a08f", artery: "#d77a7a", vein: "#7d93c9", nerve: "#e6cf8a", organ: "#d8cbb8", bone: "#ece4d2", air: "#b9d2e6", path: "#1a7f37", path2: "#7b2cbf" };
const sides = (fn) => ["right", "left"].flatMap(fn);

const SCENES = [
  {
    name: "phrenic",
    views: ["ant", "lat", { f: [-1, 0, 0], u: [0, 1, 0] }],
    frame: [-0.09, 1.0, 0.09, 1.45],
    context: () => [
      ...sides((s) => byName(`${s} scalenus anterior`, C.muscle)),
      ...sides((s) => byName(`${s} subclavian artery`, C.artery)),
      ...sides((s) => byName(`${s} subclavian vein`, C.vein)),
      ...sides((s) => byName(`${s} brachiocephalic vein`, C.vein)),
      ...byName("superior vena cava", C.vein),
      ...byName("arch of aorta", C.artery),
      ...byName("fibrous pericardium", C.organ),
      ...byName("diaphragm", C.muscle),
      ...byName("inferior vena cava", C.vein),
      ...sides((s) => byName(`${s} internal thoracic artery`, C.artery)),
      ...sides((s) => byName(`${s} vagus nerve (x)`, C.nerve)),
    ],
    paths: [["phrenic_nerve", C.path], ["pericardiacophrenic_artery", C.path2]],
  },
  {
    name: "recurrent",
    views: ["ant", "post", "lat", { f: [-1, 0, 0], u: [0, 1, 0] }],
    frame: [-0.05, 1.25, 0.05, 1.42],
    context: () => [
      ...byName("trachea", C.air),
      ...byName("esophagus", C.organ),
      ...byName("cricoid cartilage", C.bone),
      ...byName("thyroid cartilage", C.bone),
      ...byName("arch of aorta", C.artery),
      ...byName("brachiocephalic artery", C.artery),
      ...sides((s) => byName(`${s} subclavian artery`, C.artery)),
      ...sides((s) => byName(`${s} common carotid artery`, C.artery)),
      ...byName("pulmonary trunk", C.artery),
      ...byName("left pulmonary artery", C.artery),
      ...sides((s) => byName(`${s} vagus nerve (x)`, C.nerve)),
    ],
    paths: [["recurrent_laryngeal_nerve", C.path], ["ligamentum_arteriosum", C.path2]],
  },
  {
    name: "superior-laryngeal",
    views: ["ant", "lat", { f: [-1, 0, 0], u: [0, 1, 0] }],
    frame: [-0.04, 1.37, 0.04, 1.5],
    context: () => [
      ...byName("thyroid cartilage", C.bone),
      ...byName("cricoid cartilage", C.bone),
      ...byName("hyoid bone", C.bone),
      ...sides((s) => byName(`${s} thyrohyoid membrane`, C.organ)),
      ...sides((s) => byName(`oblique part of ${s} cricothyroid`, C.muscle)),
      ...sides((s) => byName(`straight part of ${s} cricothyroid`, C.muscle)),
      ...sides((s) => byName(`${s} internal carotid artery`, C.artery)),
      ...sides((s) => byName(`${s} vagus nerve (x)`, C.nerve)),
    ],
    paths: [["superior_laryngeal_nerve", C.path], ["recurrent_laryngeal_nerve", C.path2]],
  },
  {
    name: "thoracic-duct",
    views: ["ant", "post", "lat", { f: [-1, 0, 0], u: [0, 1, 0] }],
    frame: [-0.06, 0.99, 0.06, 1.41],
    context: () => [
      ...["second lumbar vertebra", "first lumbar vertebra", "twelfth thoracic vertebra", "eleventh thoracic vertebra", "tenth thoracic vertebra", "ninth thoracic vertebra",
        "eighth thoracic vertebra", "seventh thoracic vertebra", "sixth thoracic vertebra", "fifth thoracic vertebra", "fourth thoracic vertebra", "third thoracic vertebra",
        "second thoracic vertebra", "first thoracic vertebra", "seventh cervical vertebra"].flatMap((n) => byName(n, C.bone)),
      ...byName("abdominal aorta", C.artery),
      ...byName("descending thoracic aorta", C.artery),
      ...byName("arch of aorta", C.artery),
      ...byName("azygos vein", C.vein),
      ...byName("inferior vena cava", C.vein),
      ...byName("thoracic part of esophagus", C.organ),
      ...byName("esophagus", C.organ),
      ...byName("trachea", C.air),
      ...sides((s) => byName(`${s} subclavian artery`, C.artery)),
      ...sides((s) => byName(`${s} common carotid artery`, C.artery)),
      ...sides((s) => byName(`${s} internal jugular vein`, C.vein)),
      ...sides((s) => byName(`${s} subclavian vein`, C.vein)),
      ...sides((s) => byName(`${s} brachiocephalic vein`, C.vein)),
    ],
    paths: [["thoracic_duct", C.path], ["cisterna_chyli", C.path2], ["right_lymphatic_duct", C.path2]],
  },
  {
    name: "venous-angle",
    views: ["ant", "post", "lat", { f: [-1, 0, 0], u: [0, 1, 0] }, { f: [0, -1, 0], u: [0, 0, -1] }],
    frame: [-0.05, 1.32, 0.05, 1.4],
    context: () => [
      ...byName("trachea", C.air),
      ...byName("esophagus", C.organ),
      ...sides((s) => byName(`${s} subclavian artery`, C.artery)),
      ...sides((s) => byName(`${s} common carotid artery`, C.artery)),
      ...sides((s) => byName(`${s} vertebral artery`, C.artery)),
      ...sides((s) => byName(`${s} internal jugular vein`, C.vein)),
      ...sides((s) => byName(`${s} subclavian vein`, C.vein)),
      ...sides((s) => byName(`${s} brachiocephalic vein`, C.vein)),
      ...sides((s) => byName(`${s} scalenus anterior`, C.muscle)),
    ],
    paths: [["thoracic_duct", C.path], ["right_lymphatic_duct", C.path2]],
  },
  {
    name: "cisterna",
    views: ["ant", "lat", { f: [-1, 0, 0], u: [0, 1, 0] }, { f: [0, -1, 0], u: [0, 0, -1] }],
    frame: [-0.04, 0.99, 0.04, 1.13],
    context: () => [
      ...["second lumbar vertebra", "first lumbar vertebra", "twelfth thoracic vertebra", "eleventh thoracic vertebra"].flatMap((n) => byName(n, C.bone)),
      ...byName("abdominal aorta", C.artery),
      ...byName("inferior vena cava", C.vein),
      ...byName("azygos vein", C.vein),
      ...byName("diaphragm", C.muscle),
    ],
    paths: [["thoracic_duct", C.path], ["cisterna_chyli", C.path2]],
  },
  {
    // 脊髄神経（第7胸神経）: 上から見ると、前枝（肋間神経）・後枝（背中の深い筋へ）・交通枝（交感神経幹の神経節へ）の分かれ方がわかる
    name: "spinal-nerve",
    views: ["sup", "post", "lat", "postlat", { f: [-1, -0.6, -1], u: [0, 1, 0] }],
    frame: [-0.09, 1.18, -0.01, 0.09, 1.24, 0.06],
    context: () => [
      ...["sixth", "seventh", "eighth"].flatMap((n) => byName(`${n} thoracic vertebra`, C.bone)),
      ...sides((s) => ["seventh", "eighth"].flatMap((n) => byName(`${s} ${n} rib`, C.bone))),
      ...sides((s) => byName(`${s} multifidus thoracis muscle`, C.muscle)),
      ...sides((s) => byName(`${s} longissimus thoracis`, C.muscle)),
      ...sides((s) => byName(`${s} iliocostalis thoracis`, C.muscle)),
      ...sides((s) => byName(`${s} spinal ganglion`, "#d9a400")),
      ...sides((s) => byName(`${s} anterior root of spinal nerve`, C.nerve)),
      ...sides((s) => byName(`${s} posterior root of spinal nerve`, C.nerve)),
      ...sides((s) => byName(`${s} intercostal nerves`, C.nerve)),
      ...sides((s) => byName(`${s} thoracic ganglia`, "#a08bd0")),
      ...sides((s) => byName(`${s} sympathetic trunk`, "#a08bd0")),
    ],
    clip: [1.17, 1.25],
    paths: [["spinal_nerve", "#d62828"], ["anterior_ramus", C.path], ["posterior_ramus", "#1d4ed8"], ["white_ramus_communicans", "#f5f5f5"], ["gray_ramus_communicans", "#555555"]],
  },
  {
    // 頚神経叢（緑）と皮枝（小後頭神経・大耳介神経・頚横神経・鎖骨上神経）・頚神経ワナ。右の前外側から見ると神経点から扇のように出る
    name: "cervical-plexus",
    views: ["lat", "ant", { f: [0.6, 0, -1], u: [0, 1, 0] }, "post"],
    frame: [-0.085, 1.3, 0.02, 0.0, 1.56, 0.17],
    context: () => [
      ...["atlas", "axis", "third cervical vertebra", "fourth cervical vertebra", "fifth cervical vertebra", "sixth cervical vertebra"].flatMap((n) => byName(n, C.bone)),
      ...byName("right sternocleidomastoid", C.muscle),
      ...byName("right levator scapulae", C.muscle),
      ...byName("right scalenus medius", C.muscle),
      ...byName("right scalenus anterior", C.muscle),
      ...byName("right clavicle", C.bone),
      ...byName("external ear", "#f0c0c0"),
      ...byName("mandible", C.bone),
      ...byName("za:right internal jugular vein", C.vein),
      ...byName("za:right common carotid artery", C.artery),
      ...byName("right internal carotid artery", C.artery),
      ...byName("right sternohyoid", C.muscle),
      ...byName("right omohyoid", C.muscle),
      ...byName("thyroid cartilage", C.bone),
      ...byName("right spinal ganglion", "#d9a400"),
      ...byName("right hypoglossal nerve (xii)", C.nerve),
    ],
    paths: [["cervical_plexus", C.path], ["lesser_occipital_nerve", C.path2], ["great_auricular_nerve", "#d62828"], ["transverse_cervical_nerve", "#1d4ed8"], ["supraclavicular_nerves", "#e36414"], ["ansa_cervicalis", "#111111"]],
  },
  {
    // 腕神経叢の外側神経束（緑）・内側神経束（紫）。Z-Anatomy の幹・部・正中神経・尺骨神経・筋皮神経の間をつなぐ
    name: "brachial-cords",
    views: ["ant", "inf", "antlat"],
    frame: [-0.18, 1.22, 0.05, -0.06, 1.38, 0.13],
    context: () => [
      ...byName("right axillary artery", C.artery),
      ...byName("right clavicle", C.bone),
      ...byName("right coracobrachialis", C.muscle),
      ...byName("right pectoralis minor", C.muscle),
      ...["superior", "middle", "inferior"].flatMap((t) => byName(`right anterior division of ${t} trunk of brachial plexus`, C.nerve)),
      ...byName("right posterior cord of brachial plexus", C.nerve),
      ...byName("right musculocutaneous nerve", C.nerve),
      ...byName("right median nerve", C.nerve),
      ...byName("right ulnar nerve", C.nerve),
    ],
    paths: [["lateral_cord_of_brachial_plexus", C.path], ["medial_cord_of_brachial_plexus", C.path2]],
  },
  {
    // 腰神経叢（緑。大腰筋の中）・肋下神経（紫）・腰仙骨神経幹（赤）
    name: "lumbar-plexus",
    views: ["ant", "lat", "antlat", "post"],
    frame: [-0.13, 0.86, 0.0, 0.02, 1.1, 0.16],
    context: () => [
      ...["first", "second", "third", "fourth", "fifth"].flatMap((n) => byName(`${n} lumbar vertebra`, C.bone)),
      ...byName("right twelfth rib", C.bone),
      ...byName("right hip bone", C.bone),
      ...byName("right psoas major", C.muscle),
      ...byName("right quadratus lumborum muscle", C.muscle),
      ...byName("right kidney", C.organ),
      ...byName("right spinal ganglion", "#d9a400"),
      ...["iliohypogastric nerve", "ilio-inguinal nerve", "genitofemoral nerve", "lateral femoral cutaneous nerve", "femoral nerve", "obturator nerve"].flatMap((n) => byName(`right ${n}`, C.nerve)),
    ],
    paths: [["lumbar_plexus", C.path], ["subcostal_nerve", C.path2], ["lumbosacral_trunk", "#d62828"]],
  },
  {
    // 仙骨神経叢（緑）・腰仙骨神経幹（赤）・下殿神経（紫）・内閉鎖筋神経（青）・尾骨神経叢（黒）
    name: "sacral-plexus",
    views: ["ant", "post", { f: [-1, 0, 0], u: [0, 1, 0] }, { f: [0, -0.5, -1], u: [0, 1, 0] }],
    frame: [-0.14, 0.76, -0.04, 0.02, 0.97, 0.13],
    context: () => [
      ...byName("fifth lumbar vertebra", C.bone),
      ...byName("sacrum", C.bone),
      ...byName("coccyx", C.bone),
      ...byName("right hip bone", C.bone),
      ...byName("right piriformis", C.muscle),
      ...byName("right coccygeus", C.muscle),
      ...byName("right obturator internus", C.muscle),
      ...byName("right gluteus maximus", C.muscle),
      ...["sciatic nerve", "superior gluteal nerve", "pudendal nerve", "posterior femoral cutaneous nerve"].flatMap((n) => byName(`right ${n}`, C.nerve)),
    ],
    paths: [["sacral_plexus", C.path], ["lumbosacral_trunk", "#d62828"], ["inferior_gluteal_nerve", C.path2], ["nerve_to_obturator_internus", "#1d4ed8"], ["coccygeal_plexus", "#111111"]],
  },
  {
    // 内臓神経（大＝緑・小＝紫）と椎前神経節（腹腔＝赤・大動脈腎動脈＝橙・上腸間膜動脈＝青・下腸間膜動脈＝黒）
    name: "splanchnic",
    views: ["ant", "lat", { f: [-1, 0, 0], u: [0, 1, 0] }, "antlat", { f: [0, -1, 0], u: [0, 0, -1] }],
    frame: [-0.06, 0.95, 0.0, 0.06, 1.3, 0.15],
    context: () => [
      ...["fifth", "sixth", "seventh", "eighth", "ninth", "tenth", "eleventh", "twelfth"].flatMap((n) => byName(`${n} thoracic vertebra`, C.bone)),
      ...["first", "second", "third"].flatMap((n) => byName(`${n} lumbar vertebra`, C.bone)),
      ...byName("abdominal aorta", C.artery),
      ...byName("descending thoracic aorta", C.artery),
      ...byName("celiac trunk", C.artery),
      ...byName("superior mesenteric artery", C.artery),
      ...byName("inferior mesenteric artery", C.artery),
      ...sides((s) => byName(`${s} renal artery`, C.artery)),
      ...byName("inferior vena cava", C.vein),
      ...byName("azygos vein", C.vein),
      ...byName("hemiazygos vein", C.vein),
      ...sides((s) => byName(`${s} sympathetic trunk`, "#a08bd0")),
      ...sides((s) => byName(`${s} thoracic ganglia`, "#a08bd0")),
    ],
    paths: [["greater_splanchnic_nerve", C.path], ["lesser_splanchnic_nerve", C.path2], ["celiac_ganglion", "#d62828"], ["aorticorenal_ganglion", "#e36414"],
      ["superior_mesenteric_ganglion", "#1d4ed8"], ["inferior_mesenteric_ganglion", "#111111"]],
  },
  {
    // 椎前神経節を前から寄って（横隔膜の脚も）
    name: "prevertebral",
    views: ["ant", { f: [0, -0.5, -1], u: [0, 1, 0] }, "lat"],
    frame: [-0.035, 0.97, 0.06, 0.045, 1.11, 0.16],
    context: () => [
      ...byName("twelfth thoracic vertebra", C.bone),
      ...["first", "second", "third"].flatMap((n) => byName(`${n} lumbar vertebra`, C.bone)),
      ...byName("abdominal aorta", C.artery),
      ...byName("celiac trunk", C.artery),
      ...byName("superior mesenteric artery", C.artery),
      ...byName("inferior mesenteric artery", C.artery),
      ...sides((s) => byName(`${s} renal artery`, C.artery)),
      ...byName("inferior vena cava", C.vein),
      ...byName("left renal vein", C.vein),
    ],
    paths: [["greater_splanchnic_nerve", C.path], ["lesser_splanchnic_nerve", C.path2], ["celiac_ganglion", "#d62828"], ["aorticorenal_ganglion", "#e36414"],
      ["superior_mesenteric_ganglion", "#1d4ed8"], ["inferior_mesenteric_ganglion", "#111111"]],
  },
  {
    // 骨盤内臓神経（緑）: 第2〜第4仙骨神経の前枝（仙骨神経叢＝赤）から直腸の外側へ
    name: "pelvic-splanchnic",
    views: ["ant", { f: [-1, 0, 0], u: [0, 1, 0] }, { f: [0, -1, 0], u: [0, 0, -1] }, { f: [-0.7, -0.3, -0.7], u: [0, 1, 0] }],
    frame: [-0.07, 0.76, -0.02, 0.07, 0.92, 0.13],
    context: () => [
      ...byName("sacrum", C.bone),
      ...byName("coccyx", C.bone),
      ...byName("rectum", C.organ),
      ...byName("urinary bladder", C.organ),
      ...byName("prostate", C.organ),
      ...sides((s) => byName(`${s} seminal vesicle`, C.organ)),
      ...sides((s) => byName(`${s} piriformis`, C.muscle)),
      ...sides((s) => byName(`${s} pudendal nerve`, C.nerve)),
    ],
    paths: [["pelvic_splanchnic_nerves", C.path], ["sacral_plexus", "#d62828"]],
  },
  {
    // 頭の副交感神経節（右）: 翼口蓋神経節（緑）・耳神経節（赤）・顎下神経節（紫）
    name: "head-ganglia",
    views: ["lat", { f: [1, 0, 0], u: [0, 1, 0] }, "inf", { f: [0, 0, -1], u: [0, 1, 0] }],
    frame: [-0.05, 1.43, 0.08, 0.0, 1.54, 0.17],
    context: () => [
      ...byName("right maxillary nerve", C.nerve),
      ...byName("right anterior division of mandibular nerve", C.nerve),
      ...byName("right posterior division of mandibular nerve", C.nerve),
      ...byName("right trigeminal nerve (v)", C.nerve),
      ...byName("right lingual nerve", C.nerve),
      ...byName("right inferior alveolar nerve", C.nerve),
      ...byName("right chorda tympani", C.nerve),
      ...byName("right artery of pterygoid canal", C.artery),
      ...byName("right internal carotid artery", C.artery),
      ...byName("right tensor veli palatini", C.muscle),
      ...byName("right submandibular gland", C.organ),
      ...byName("right sublingual gland", C.organ),
      ...byName("right hyoglossus", C.muscle),
      ...byName("right ciliary ganglion", "#d9a400"),
    ],
    paths: [["pterygopalatine_ganglion", C.path], ["otic_ganglion", "#d62828"], ["submandibular_ganglion", C.path2]],
  },
  {
    // 短胃動脈（緑）: 脾門の近くの脾動脈から胃底へ
    name: "short-gastric",
    views: ["ant", "post", { f: [-1, 0, 0], u: [0, 1, 0] }, { f: [0, -1, 0], u: [0, 0, -1] }],
    frame: [0.0, 1.04, 0.03, 0.125, 1.17, 0.2],
    context: () => [
      ...byName("stomach", C.organ),
      ...byName("spleen", "#a0605a"),
      ...byName("splenic artery", C.artery),
      ...byName("left gastro-epiploic artery", C.artery),
      ...byName("left gastric artery", C.artery),
      ...byName("splenic vein", C.vein),
    ],
    paths: [["short_gastric_arteries", C.path]],
  },
  {
    // 回腸の動脈弓（紫）と直動脈（緑）
    name: "vasa-recta",
    views: ["ant", { f: [1, 0, 0], u: [0, 1, 0] }, { f: [0, -1, 0], u: [0, 0, -1] }, { f: [0.6, -0.3, -0.75], u: [0, 1, 0] }],
    frame: [-0.09, 0.9, 0.09, -0.01, 0.98, 0.17],
    context: () => [
      ...["proximal", "middle", "distal"].flatMap((n) => byName(`${n} part of ileum`, C.organ)),
      ...byName("ileal artery", C.artery),
      ...byName("ileocolic artery", C.artery),
      ...byName("superior mesenteric artery", C.artery),
      ...byName("ileocecal junction", C.organ),
    ],
    paths: [["vasa_recta", C.path], ["ileal_arcade", C.path2]],
  },
  {
    // 硬膜静脈洞の後ろ: 静脈洞交会（赤）・直静脈洞（緑）・大大脳静脈（紫）・後頭静脈洞（黒）。灰色は Z-Anatomy のずれた直静脈洞・後頭静脈洞
    name: "sinuses",
    views: [{ f: [-1, 0, 0], u: [0, 1, 0] }, "post", { f: [0, -1, 0], u: [0, 0, -1] }, { f: [-0.7, 0.2, -0.7], u: [0, 1, 0] }],
    frame: [-0.07, 1.47, -0.025, 0.07, 1.6, 0.12],
    context: () => [
      ...byName("superior sagittal sinus", C.vein),
      ...byName("inferior sagittal sinus", C.vein),
      ...sides((s) => byName(`${s} transverse sinus`, C.vein)),
      ...byName("tentorium cerebelli", "#b0d8b0"),
      ...byName("corpus callosum", C.organ),
      ...byName("pineal body", "#c080c0"),
      ...byName("za:straight sinus", "#999999"),
      ...byName("za:occipital sinus", "#bbbbbb"),
    ],
    paths: [["confluence_of_sinuses", "#d62828"], ["straight_sinus", C.path], ["great_cerebral_vein", C.path2], ["occipital_sinus", "#111111"]],
  },
  {
    // 後頭骨と一緒に（静脈洞が内面に沿うか）
    name: "sinuses-bone",
    views: [{ f: [-1, 0, 0], u: [0, 1, 0] }, { f: [0, 0, -1], u: [0, 1, 0] }],
    frame: [-0.07, 1.47, -0.025, 0.07, 1.6, 0.12],
    clip: [1.47, 1.53],
    context: () => [
      ...byName("occipital bone", C.bone),
      ...byName("superior sagittal sinus", C.vein),
      ...sides((s) => byName(`${s} transverse sinus`, C.vein)),
      ...byName("cerebellum", C.organ),
    ],
    paths: [["confluence_of_sinuses", "#d62828"], ["straight_sinus", C.path], ["occipital_sinus", "#111111"]],
  },
  {
    // 内直腸静脈叢（緑。直腸の面の内）と外直腸静脈叢（紫。肛門のまわりの面の外）
    name: "rectal-plexus",
    views: ["ant", { f: [-1, 0, 0], u: [0, 1, 0] }, { f: [0, 1, 0], u: [0, 0, 1] }, "post"],
    frame: [-0.035, 0.745, -0.0, 0.035, 0.82, 0.08],
    context: () => [
      ...byName("rectum", C.organ),
      ...byName("external anal sphincter", C.muscle),
      ...sides((s) => byName(`${s} puborectalis`, C.muscle)),
    ],
    paths: [["internal_rectal_venous_plexus", C.path], ["external_rectal_venous_plexus", C.path2]],
  },
  {
    // 精索（緑）: 精巣の上から深鼡径輪まで、精管（黄）・精巣動脈・精巣静脈を包む
    name: "spermatic-cord",
    views: ["ant", { f: [-1, 0, 0], u: [0, 1, 0] }, { f: [0, -1, 0], u: [0, 0, -1] }],
    frame: [-0.11, 0.67, 0.05, 0.11, 0.9, 0.18],
    context: () => [
      ...sides((s) => byName(`${s} deferent duct`, "#d9a400")),
      ...sides((s) => byName(`${s} testicular artery`, C.artery)),
      ...sides((s) => byName(`${s} testicular vein`, C.vein)),
      ...sides((s) => byName(`${s} testis`, C.organ)),
      ...sides((s) => byName(`${s} epididymis`, C.organ)),
      ...byName("pubic symphysis", C.bone),
      ...sides((s) => byName(`za:${s} inguinal ligament`, "#cccccc")),
      ...sides((s) => byName(`${s} inferior epigastric artery`, C.artery)),
    ],
    paths: [["spermatic_cord", C.path]],
  },
];

/** 高さ [y0, y1] にかかる三角形だけを残す（背骨のように上下に長い形の一部を見るため） */
function clipY(m, [y0, y1]) {
  const P = m.positions, T = m.indices, keep = [];
  for (let t = 0; t < T.length; t += 3) {
    if ([T[t], T[t + 1], T[t + 2]].some((i) => P[i * 3 + 1] > y0 && P[i * 3 + 1] < y1)) keep.push(T[t], T[t + 1], T[t + 2]);
  }
  return { ...m, indices: new Uint32Array(keep) };
}

const only = process.argv[2];
const pathIds = [...pathNames().keys()];
for (const scene of SCENES) {
  if (only && !only.split(",").some((part) => scene.name.includes(part))) continue;
  const context = scene.clip ? scene.context().map((m) => clipY(m, scene.clip)) : scene.context();
  const made = scene.paths.flatMap(([slug, color]) => pathIds.filter((id) => id === `ZP_${slug}` || id.startsWith(`ZP_${slug}_`)).map((id) => ({ ...mesh(id), color })));
  // frame は [x0, y0, x1, y1]（前後は 0.03〜0.2）か [x0, y0, z0, x1, y1, z1]
  const [x0, y0, z0, x1, y1, z1] = scene.frame.length === 6 ? scene.frame : [scene.frame[0], scene.frame[1], 0.03, scene.frame[2], scene.frame[3], 0.2];
  const box = { positions: new Float32Array([x0, y0, z0, x1, y1, z1, x0, y1, z0, x1, y0, z1]) };
  for (const [k, view] of scene.views.entries()) {
    const frame = makeFrame([box], view, 900, 0.02);
    const tag = typeof view === "string" ? view : `v${k}`;
    // 管は奥行きで隠れないよう、目印を半透明（ghost）にして管を上に描いた絵と、ふつうの絵の2枚
    await render({ meshes: [...context, ...made], frame, out: path.join(OUT, `${scene.name}-${tag}.png`), title: `${scene.name} ${tag}` });
    await render({ meshes: made, ghost: context, frame, out: path.join(OUT, `${scene.name}-${tag}-xray.png`), title: `${scene.name} ${tag} xray` });
  }
  console.log(scene.name);
}
