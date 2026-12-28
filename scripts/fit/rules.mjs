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

// 腹壁の筋（Z-Anatomy の腹直筋・腹横筋・内腹斜筋と BodyParts3D の外腹斜筋）
const ABDOMINAL_WALL = "re:^ZA_(Rectus_abdominis|Transversus_abdominis|Internal_abdominal_oblique)_muscle[lr]$|^FJ1452M?$";

export const GROUPS = [
  // 3回目: 右の腎臓の内側（皮質の 14%・腎洞の 10%）と脂肪被膜・腎筋膜・尿管が右の大腰筋に入りこんでいた（Netter 図336・537 では
  // 腎臓は大腰筋の外側の前に接する）。腎臓の中のつくり・被膜・尿管・腎動静脈をまとめて大腰筋・腰方形筋・肝臓の外へ。
  // 腹大動脈・下大静脈から出る腎動静脈の根もと、膀胱に入る尿管の下の端は動かさない（hold）。左の腎臓はほとんど重ならない
  {
    id: "kidney-right",
    parts: ["re:^ZK_.*_r$", "XB_right_ureter", "FJ2038", "FJ3576", "FJ3577", "FJ3578"],
    // 前の十二指腸・上行結腸、外側の腹横筋もさまたげに（大腰筋だけだと前外側へ出て十二指腸に入りこんだ）
    obstacles: ["FJ1431", "ZA_Quadratus_lumborum_muscler", "ZA_Transversus_abdominis_muscler", "re:^hepatovenous segment|^caudate lobe of liver$|^duodenum$|^ascending colon$", ...BONES],
    sigma: 0.025, spacing: 0.004, cap: 0.012,
    hold: [{ at: [0.006, 1.047, 0.115], inner: 0.012, r: 0.035 }, { at: [-0.013, 1.03, 0.112], inner: 0.008, r: 0.03 }, { at: [-0.016, 0.81, 0.062], inner: 0.03, r: 0.12 }],
  },
  // 肺区域（ZL_）と壁側胸膜・胸膜洞（ZP_）は、Z-Anatomy の肺を骨に合わせた形なので、横隔膜・心臓・肋骨・椎体に入りこんでいた
  { id: "thorax-right", parts: [`re:^ZL_.*_r$`, `re:${PLEURA}r$`], obstacles: THORAX_WALLS, sigma: 0.02, spacing: 0.004, cap: 0.025 },
  { id: "thorax-left", parts: [`re:^ZL_.*_l$`, `re:${PLEURA}l$`], obstacles: THORAX_WALLS, sigma: 0.02, spacing: 0.004, cap: 0.025 },
  // 胃が肝臓の S3 に、左の副腎が脾臓と腎臓に入りこんでいた
  { id: "stomach", parts: ["re:^stomach$"], obstacles: ["re:^hepatovenous segment|^caudate lobe of liver$|^quadrate lobe of liver$|^spleen$", ...BONES], sigma: 0.012, spacing: 0.004, cap: 0.015 },
  // 3回目: 左の副腎は腎皮質だけをさまたげにしていたので、皮質の殻を越えた所（腎錐体・腎柱）に 14% が残っていた。腎臓の中のつくりを全部さまたげに
  { id: "adrenal-left", parts: ["re:^left adrenal gland$"], obstacles: ["re:^spleen$|^ZK_(cortex|capsule|pyramid|column|papilla|sinus|pelvis|major|minor)_l$|^pancreas$", ...BONES], sigma: 0.006, spacing: 0.002, cap: 0.012 },
  { id: "adrenal-right", parts: ["re:^right adrenal gland$"], obstacles: ["re:^hepatovenous segment|^caudate lobe of liver$|^ZK_cortex_r$|^ZK_capsule_r$|^inferior vena cava$", ...BONES], sigma: 0.006, spacing: 0.002, cap: 0.012 },
  // 小腸（空腸の終わり・回腸の始め）が横行結腸・上行結腸に入りこんでいた。3回目: 前の列の回腸・空腸が腹直筋（Z-Anatomy）に 25〜50% 入りこみ
  // （腸が腹壁を突き抜けていた）、腹横筋・外腹斜筋にもかかっていたので、腹壁の筋もさまたげにする
  { id: "jejunum", parts: ["re:^(distal|middle|proximal) part of jejunum$|^(distal|middle|proximal) part of ileum$"], obstacles: ["re:^(transverse|ascending|descending) colon$|^stomach$|^hepatovenous segment", ABDOMINAL_WALL, ...BONES], sigma: 0.01, spacing: 0.004, cap: 0.015 },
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
  "right popliteal artery", "left popliteal artery", "right popliteal vein", "left popliteal vein",
  "descending branch of right lateral circumflex femoral artery", "descending branch of left lateral circumflex femoral artery", "right lateral superior genicular artery",
  // 腰椎・仙骨の前の血管（腎動脈が第2腰椎の椎体を通っていた）
  "left ascending lumbar vein", // 右の腎動脈（第2腰椎の椎体を通っていた）は3回目から右の腎臓の組（骨もさまたげ）で動かす "azygos vein", "left common iliac vein", "left internal iliac vein", "left external iliac vein",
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

// 3回目: 骨の外へ押し出した先が筋の中だった血管（腋窩静脈が鎖骨の下から大胸筋鎖骨部の中へ 30%）。筋もさまたげにする
const BONE_EXTRA = {
  "right axillary vein": ["FJ1447", "FJ1464", "FJ1456"],
  "left axillary vein": ["FJ1447M", "FJ1464M", "FJ1456M"],
};
export const BONE_GROUPS = INTO_BONE.map((name) => ({
  id: `bone:${name}`,
  parts: [name.startsWith("za:") ? `za:${name.slice(3)}` : name],
  obstacles: [...BONES, ...(BONE_EXTRA[name] ?? [])],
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

// 3回目（docs/模型の点検.md）: 筋の中を通っていた血管・神経と、頚部の気管・喉頭。骨・筋の組のあと（食道・筋はずらしたあとの形をさまたげに）。
// shift: (x, y, z) => 変位（m）を持つ組は押し出さず、その変位を格子に置く
const side = (r, l) => (s) => (s === "r" ? r : l);
const LATE = [];
for (const s of ["r", "l"]) {
  const M = (id) => (s === "r" ? id : `${id}M`);
  // 下腿の後ろ: 後脛骨動静脈・腓骨動静脈がヒラメ筋の中を通っていた（後脛骨動脈の 60%）。Netter 図504 では深層の屈筋（後脛骨筋・長趾屈筋・長母趾屈筋）と
  // ヒラメ筋の間（横下腿筋間中隔）を通る
  LATE.push({
    id: `calf-posterior-${s}`,
    parts: [side("FJ2172", "FJ2087")(s), side("FJ2173", "FJ2118")(s), side("FJ2200", "FJ2187")(s), `ZA_Fibular_artery${s}`],
    obstacles: [M("FJ1437"), M("FJ1397"), M("FJ1394"), M("FJ1440"), M("FJ1414"), M("FJ1415"), ...BONES],
    sigma: 0.006, spacing: 0.002, cap: 0.01,
  });
  // 下腿の前: 前脛骨動静脈が前脛骨筋の中ほどにあった（前の点検で脛骨の中から押し出した先）。骨間膜の前（前脛骨筋と長趾伸筋・長母趾伸筋の間）へ
  LATE.push({
    id: `calf-anterior-${s}`,
    parts: [side("FJ2130", "FJ2065")(s), side("FJ2132", "FJ2097")(s), side("FJ2193", "FJ2183")(s)],
    obstacles: [M("FJ1439"), M("FJ1406"), M("FJ1408"), ...BONES],
    sigma: 0.006, spacing: 0.002, cap: 0.012,
  });
  // 大腿: 大腿動静脈・大腿深動静脈が長内転筋・大内転筋・恥骨筋・内側広筋に 20〜35% 入りこんでいた（内転筋管の中では筋の前の面に沿う）
  LATE.push({
    id: `thigh-vessels-${s}`,
    parts: [side("FJ2143", "FJ2074")(s), side("FJ2144", "FJ2102")(s), side("FJ2135", "FJ2099")(s), `ZA_Deep_femoral_artery${s}`],
    obstacles: [M("FJ1402"), M("FJ1403"), M("FJ1427"), M("FJ1443"), M("FJ1434"), ...BONES],
    sigma: 0.006, spacing: 0.002, cap: 0.01,
  });
  // 坐骨神経: 大腿二頭筋長頭の中に 35%、大殿筋の中に 23%（Netter では大殿筋・大腿二頭筋長頭の深くを、梨状筋の下から大内転筋の後ろへ）
  LATE.push({
    id: `sciatic-${s}`,
    parts: [`ZA_Sciatic_nerve${s}`],
    obstacles: [M("FJ1395"), M("FJ1418"), M("FJ1428"), M("FJ1403"), M("FJ1435"), M("FJ1436"), M("FJ1444"), M("FJ1432"), M("FJ1426"), M("FJ1416"), M("FJ1417"), ...BONES],
    sigma: 0.008, spacing: 0.002, cap: 0.01,
  });
}
// 頚部の気管・喉頭: 気管・輪状軟骨が椎体の 2〜5mm 前にあり、間の食道（前後 10mm）が気管の中に半分入りこんでいた。Netter 図59 では
// 第6頚椎〜第2胸椎の高さで椎体・食道・気管の順に並ぶ。気管と喉頭（軟骨・靱帯・膜・喉頭筋）、甲状腺・副甲状腺、舌骨下筋（甲状舌骨筋・
// 胸骨甲状筋・胸骨舌骨筋）を前へ平行に動かす（shift: 押し出しでは食道の後ろの面へ押される点もあって気管が前後にのびたので、高さだけで決める）。
// 第6頚椎〜第1胸椎（y 1335〜1400mm）で 8mm、上は舌骨の高さ（1435mm）・下は気管分岐部（1285mm）で 0 へなめらかに
const smooth = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
LATE.unshift({
  id: "neck-airway",
  parts: ["FJ2541", "FJ2440", "re:^FJ(27[7-9][0-9]|280[0-9])$", "re:^LX_", "re:^ZA_Quadrangular_membrane[lr]$", "re:^ZA_(Superior|Inferior)_parathyroid_gland[lr]$", "FJ1577", "FJ1599", "FJ1574", "FJ1575", "FJ1596", "FJ1597"],
  obstacles: ["re:^esophagus$|^thoracic part of esophagus$"],
  sigma: 0.003, spacing: 0.003, cap: 0.008,
  shift: (x, y) => [0, 0, 0.008 * smooth((1.435 - y) / 0.035) * smooth((y - 1.285) / 0.05)],
});
// 頚部の総頚動脈: 気管の側面から 5mm しか離れておらず、甲状腺の葉（厚さ 15mm ほど。scripts/thyroid/）の入る所が無かった。総頚動脈は葉の後ろ外側・
// 内頚静脈の後ろ内側を上るので（Netter 図33・76）、第6頚椎〜第1胸椎の高さで 4mm 外側・4.5mm 後ろへ。上（分岐部）と下（腕頭動脈・大動脈弓）は動かさない
LATE.unshift({
  id: "neck-carotid",
  parts: ["FJ3483", "FJ3564", "re:^ZA_(Left|Right)_common_carotid_artery$"],
  obstacles: ["FJ2541"],
  sigma: 0.003, spacing: 0.003, cap: 0.007,
  shift: (x, y) => { const a = smooth((y - 1.335) / 0.033) * smooth((1.407 - y) / 0.03); return [Math.sign(x) * 0.0042 * a, 0, -0.0045 * a]; },
});
// 頚部の迷走神経: 頚動脈鞘の外（気管と食道の間の外側 16mm）を通っていた。総頚動脈と内頚静脈の間の後ろへ 7mm 外側に寄せる
LATE.unshift({
  id: "neck-vagus",
  parts: ["re:^ZA_Vagus_nerve_X_[lr]$"],
  obstacles: ["FJ2541"],
  sigma: 0.003, spacing: 0.003, cap: 0.008,
  shift: (x, y) => [Math.sign(x) * 0.007 * smooth((y - 1.338) / 0.018) * smooth((1.403 - y) / 0.016) * smooth((Math.abs(x) - 0.008) / 0.006), 0, 0],
});
// 頚部の気管前リンパ節・気管傍リンパ節: 甲状腺の峡部と葉の下の端の高さ（第2〜第4気管軟骨）にあり、新しい甲状腺（scripts/thyroid/）の中に埋もれた。
// 峡部より下の気管の前とわき（第5〜第9気管軟骨の高さ）へ、気管の傾きにそって 15mm 下げる
LATE.unshift({
  id: "neck-tracheal-nodes",
  parts: ["re:^ZA_Pretracheal_nodes[lr]$", "re:^ZA_Paratracheal_cervical_nodes$"],
  obstacles: ["FJ2541"],
  sigma: 0.003, spacing: 0.003, cap: 0.016,
  shift: () => [0, -0.015, -0.0026],
});
export const LATE_GROUPS = LATE;

export const MARGIN = 0.0008;
