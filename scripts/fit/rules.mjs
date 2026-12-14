// 形のめり込みを押し出す組（scripts/fit/fit.mjs。docs/模型の点検.md）。
// 組の部品（parts）を、さまたげ（obstacles）の形の外へ、なめらかなずらし（変位の場）で押し出す。組の部品は1つの場で一緒に動く
// （肺区域と胸膜はまとめて動かさないと、区域どうし・肺と胸膜の間にすき間や重なりができる）。
// 部品・さまたげの選び方: "sys:<系統>"（今の GLB のその系統の部品すべて）、"re:<正規表現>"（部品の名前か ID）、それ以外は部品の ID。
// sigma（m）: ずらしをならす広さ。太さのある管は管の太さより大きく（管の断面ごと動く）。spacing（m）: 場の格子の間。
// cap（m）: いちばん大きく動かす量（これより深いめり込みは残す）。margin（m）: さまたげの面から離す距離。
// inside: 殻（皮膚）の部品ID。殻の外もさまたげにして、殻の中へ入れる。
// hold: [{ at: [x, y, z], inner, r }]（m）: 中心から inner までは動かさない（ほかの部品とつながる端。r から外はふつうに動く）。
const BONES = ["sys:skeletal"];
const PLEURA = "^ZP_(costal|cavity|costodiaphragmatic|cervical|mediastinal|diaphragmatic|costomediastinal)_";
// 肺と胸膜を押し出す、胸壁の骨・縦隔の器官・横隔膜。肺門から肺に入る肺動脈・肺静脈・気管支は入れない
const THORAX_WALLS = [
  ...BONES,
  "re:^HT_", // 心臓の壁・中隔・心膜（scripts/heart/）
  "re:^(arch of aorta|ascending aorta|descending thoracic aorta|superior vena cava|azygos vein|pulmonary trunk|trachea|esophagus|thoracic part of esophagus|diaphragm)$",
  "re:^(right|left) (subclavian artery|subclavian vein|brachiocephalic vein|common carotid artery)$|^brachiocephalic trunk$",
];
// 肝臓・脾臓・胃は入れない（BodyParts3D の肝臓は横隔膜の外の縁まで届き、胸膜洞と重なる。胸膜洞を押し出すと肋骨との間で行き場がなく大きく動く）

// 女性の骨盤の器官（HRA）。外陰部・尿道・皮膚・乳房は入れない
const FEMALE_PELVIS = "uterus|endometrium|uterine_cavity|vagina$|vesicouterine|rectouterine|broad|cardinal|uterosacral|round|ovarian_ligament|suspensory|mesovarium|mesosalpinx|ovary|tube|uterine_artery|uterine_vein";

export const GROUPS = [
  // 肺区域（ZL_）と壁側胸膜・胸膜洞（ZP_）は、Z-Anatomy の肺を骨に合わせた形なので、横隔膜・心臓・肋骨・椎体に入りこんでいた
  { id: "thorax-right", parts: [`re:^ZL_.*_r$`, `re:${PLEURA}r$`], obstacles: THORAX_WALLS, sigma: 0.02, spacing: 0.004, cap: 0.025 },
  { id: "thorax-left", parts: [`re:^ZL_.*_l$`, `re:${PLEURA}l$`], obstacles: THORAX_WALLS, sigma: 0.02, spacing: 0.004, cap: 0.025 },
  // 胃が肝臓の S3 に、左の副腎が脾臓と腎臓に入りこんでいた
  { id: "stomach", parts: ["re:^stomach$"], obstacles: ["re:^hepatovenous segment|^caudate lobe of liver$|^quadrate lobe of liver$|^spleen$", ...BONES], sigma: 0.012, spacing: 0.004, cap: 0.015 },
  { id: "adrenal-left", parts: ["re:^left adrenal gland$"], obstacles: ["re:^spleen$|^ZK_cortex_l$|^ZK_capsule_l$|^pancreas$", ...BONES], sigma: 0.006, spacing: 0.002, cap: 0.012 },
  { id: "adrenal-right", parts: ["re:^right adrenal gland$"], obstacles: ["re:^hepatovenous segment|^caudate lobe of liver$|^ZK_cortex_r$|^ZK_capsule_r$|^inferior vena cava$", ...BONES], sigma: 0.006, spacing: 0.002, cap: 0.012 },
  // 小腸（空腸の終わり・回腸の始め）が横行結腸・上行結腸に入りこんでいた
  { id: "jejunum", parts: ["re:^(distal|middle|proximal) part of jejunum$|^(distal|middle|proximal) part of ileum$"], obstacles: ["re:^(transverse|ascending|descending) colon$|^stomach$|^hepatovenous segment", ...BONES], sigma: 0.01, spacing: 0.004, cap: 0.015 },
  // 女性の体の器官（HRA を骨盤の骨に合わせた形）は、男性の体（BodyParts3D）の膀胱と重なる。子宮頚と膀胱子宮窩が
  // 膀胱の後ろの壁に入りこんでいたので、子宮・腟・間膜・卵巣・卵管をまとめて膀胱・直腸の外へ（膀胱と直腸の間がせまく、
  // 1〜3mm は残る）。男性の体の S状結腸が子宮体・左の卵巣と卵管をのみこむ重なりは、女性の体では HRA の S状結腸を出して解いた（下の female-sigmoid）
  {
    id: "female-pelvis",
    parts: [`re:^FM_(${FEMALE_PELVIS})`],
    obstacles: ["re:^XB_(urinary_bladder|trigone_of_bladder|internal_urethral|ureteric_orifice|left_ureter|right_ureter)", "re:^rectum$", ...BONES],
    sigma: 0.01, spacing: 0.003, cap: 0.015,
  },
];

// 女性の体の S状結腸（HRA の女性の大腸、scripts/female/build.mjs）は、男女に共通の回腸（BodyParts3D）が骨盤へ垂れた所と重なる
// （回腸の9部品と約25cm³）。S状結腸の方を回腸・腸骨筋・外腸骨動静脈・女性の骨盤の器官・膀胱の外へ。下行結腸の切り口と
// 直腸の上の端につながる両端は動かさない（hold。座標は build.mjs が出す切り口の輪の中心）
GROUPS.push({
  id: "female-sigmoid",
  parts: ["FM_sigmoid_colon"],
  obstacles: [
    "re:part of ileum$|part of jejunum$", "re:^(right|left) iliacus$|^(right|left) psoas major$|^ZA_Rectus_abdominis_muscle|^ZA_Iliopsoas_fascia", "re:^(right|left) external iliac (artery|vein)$",
    `re:^FM_(${FEMALE_PELVIS})`, "re:^XB_urinary_bladder$", ...BONES,
  ],
  sigma: 0.012, spacing: 0.003, cap: 0.015,
  hold: [{ at: [0.088, 0.886, 0.115], inner: 0.03, r: 0.07 }, { at: [0, 0.867, 0.053], inner: 0.025, r: 0.06 }],
});

// 骨に入りこんでいた血管・神経・器官（scripts/model-audit/overlap.mjs bone の点検から。骨の孔や洞・歯のように骨の中にあるのが本当のものは除いた）。
// 1つずつ、骨の外へ押し出す（管は管の太さより広くならして、断面ごと動かす）
const INTO_BONE = [
  // 下肢の血管（前脛骨動脈が脛骨の中を通っていた）
  "right anterior tibial artery", "left anterior tibial artery", "right popliteal artery", "left popliteal artery", "right popliteal vein", "left popliteal vein",
  "descending branch of right lateral circumflex femoral artery", "descending branch of left lateral circumflex femoral artery", "right lateral superior genicular artery",
  // 腰椎・仙骨の前の血管（腎動脈が第2腰椎の椎体を通っていた）
  "right renal artery", "trunk of right renal artery", "left ascending lumbar vein", "azygos vein", "left common iliac vein", "left internal iliac vein", "left external iliac vein",
  "left lateral sacral vein", "lumbar artery", "accessory hemiazygos vein",
  // 鎖骨・肩甲骨の下の血管
  "right subclavian vein", "left subclavian vein", "left subclavian artery", "right subclavian artery", "left axillary artery", "right axillary artery", "right axillary vein", "left axillary vein",
  "right brachiocephalic vein", "right internal thoracic vein", "right suprascapular vein", "left suprascapular vein",
  // 上肢の血管
  "right basilic vein", "left basilic vein", "right radial artery", "left radial artery",
  "za:radial collateral artery", "za:middle collateral artery", "za:dorsal digital arteries of hand",
  // 頭頚部（脳底動脈が斜台に、咽頭が頚椎に、顎下腺・舌下腺が下顎骨に入っていた）
  "basilar artery", "esophagus", "right inferior pharyngeal constrictor", "left inferior pharyngeal constrictor", "pharyngeal raphe",
  "right submandibular gland", "left submandibular gland", "right sublingual gland", "left sublingual gland",
  // 胸（胸腺が鎖骨と胸骨柄に、肋間神経・肋間動脈が肋骨に入っていた）
  "right lobe of thymus", "za:intercostal nerves", "za:posterior intercostal arteries",
  // 神経（馬尾が仙骨の中を、頚胸神経節・胸神経節が椎体の中を通っていた）
  "za:cauda equina", "ZS_cervicothoracic_ganglion_r", "ZS_cervicothoracic_ganglion_l", "ZS_thoracic_ganglia_l",
  // 骨盤（陰茎海綿体の脚が坐骨・恥骨に入っていた）
  "corpus cavernosum of penis",
];

export const BONE_GROUPS = INTO_BONE.map((name) => ({
  id: `bone:${name}`,
  parts: [name.startsWith("za:") ? `za:${name.slice(3)}` : name],
  obstacles: BONES,
  sigma: 0.005, spacing: 0.002, cap: 0.012,
}));

// 骨に深く入りこんでいた筋（体積の 8% 以上か 1cm³ 以上。付着する所の浅い重なりは残す）。小殿筋が腸骨の中に 15cm³、
// 肩甲下筋が肋骨に、胸腸肋筋が肩甲骨に入っていた。筋は 4.0 の形（FJ…M は左右を写した形）
const MUSCLES = [
  "FJ1420", "FJ1420M", // 小殿筋
  "FJ1500", "FJ1500M", // 棘下筋
  "FJ1504", "FJ1504M", // 肩甲下筋
  "FJ1414", "FJ1414M", // 長趾屈筋
  "FJ1430", "FJ1430M", // 膝窩筋
  "FJ1528", "FJ1528M", // 胸腸肋筋
  "za:temporalis muscle", "za:deep part of masseter",
];
// 皮膚の外へ出ていた筋・靱帯・静脈（scripts/model-audit/overlap.mjs skin の点検から）。皮膚（男性の体の皮膚 FJ2810。頭と脚は女性の体の皮膚と同じ形）の
// 内の面より中へ入れる。側頭筋は骨にも入りこんでいたので、骨の外・皮膚の中の両方（上の MUSCLES と同じ組）
const OUT_OF_SKIN = [
  "za:temporoparietalis muscle", "za:frontalis muscle", // 頭の皮膚のすぐ下の筋（側頭頭頂筋は4割が皮膚の外だった）
  "FJ1423", "FJ1423M", // 腸脛靱帯（太ももの外側）
  "FJ1397", "FJ1397M", // 腓腹筋内側頭
  "FJ1434", "FJ1434M", // 縫工筋
  "FJ2145", "FJ2103", // 大伏在静脈
  "FJ1558", "FJ1587", // 広頚筋
];
const SKIN = "FJ2810";
export const MUSCLE_GROUPS = [
  ...MUSCLES.map((name) => ({ id: `muscle:${name}`, parts: [name], obstacles: BONES, sigma: 0.008, spacing: 0.003, cap: 0.01, ...(/temporalis/.test(name) ? { inside: SKIN, margin: 0.002 } : {}) })),
  ...OUT_OF_SKIN.map((name) => ({ id: `skin:${name}`, parts: [name], obstacles: BONES, inside: SKIN, margin: 0.002, sigma: /^FJ(2145|2103)$/.test(name) ? 0.005 : 0.008, spacing: 0.002, cap: 0.01 })),
];

export const MARGIN = 0.0008;
