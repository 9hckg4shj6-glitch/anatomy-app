/**
 * 筋・神経・血管の語を映す側（docs/模型の点検.md「2026-12-30 筋・神経・血管の表示先の点検」）。
 *
 * scripts/point-views.mjs は、もとは「タップで正解になる面がいちばん広い向き」を選んでいた。それだけだと、手のひらの虫様筋が手の甲の側から、
 * 手の甲の示指伸筋が前から、足の裏の神経が上から映り、解剖学で習う見方と合わない。そこで語ごとに習う側を決めておき、その中から見える向きを選ぶ。
 * 向きの名前は src/point-views.ts の VIEW_DIRECTIONS。並びは、先のものほど習う見方に近い（先の向きで十分に見えれば、広さで後の向きにしない）。
 *
 * 隠れた語（xray。まわりを半透明にして見せるので、どこからでも見える）は、いつも並びの先頭の向きにする。
 * ここに無い語（脳の溝・心臓の壁・骨など）は、今までどおり広さで選ぶか、scripts/point-views.mjs の BY_HAND で決める。
 * 語に from を書いてあるもの（神経叢・硬膜など）は、ここに書かなければ from のまま。
 */
const FRONT = ["front", "frontRight", "frontLeft"];
/** 外側（右の横）寄りの前 */
const FRONT_SIDE = ["frontRight", "front", "right"];
const BACK = ["back", "backRight", "backLeft"];
const BACK_SIDE = ["backRight", "back", "right"];
const SIDE = ["right", "frontRight", "backRight"];
/** 右の手足の内側。真左からだと左の手足が手前に来るので、斜めから */
const MEDIAL = ["frontLeft", "front", "backLeft"];
/** 足の甲・足の裏 */
const DORSUM = ["above", "frontRight", "front"];
const SOLE = ["below"];
const LEFT = ["left", "frontLeft", "backLeft"];

const GROUPS = [
  // ---- 筋
  [FRONT, `pectoralis-major pectoralis-minor subclavius external-oblique rectus-abdominis pyramidalis psoas-major iliacus transversus-thoracis diaphragm
    transversalis-fascia pectoral-fascia iliopsoas-fascia linea-alba inguinal-ligament
    subscapularis biceps-brachii coracobrachialis brachialis brachioradialis pronator-teres pronator-quadratus supinator flexor-carpi-radialis palmaris-longus
    flexor-carpi-ulnaris flexor-digitorum-superficialis flexor-digitorum-profundus flexor-pollicis-longus
    abductor-pollicis-brevis flexor-pollicis-brevis opponens-pollicis adductor-pollicis abductor-digiti-minimi-of-hand flexor-digiti-minimi-brevis-of-hand
    opponens-digiti-minimi-of-hand lumbricals-of-hand palmar-interossei thenar-muscles hypothenar-muscles
    clavicular-part-of-deltoid clavicular-part-of-pectoralis-major sternocostal-part-of-pectoralis-major abdominal-part-of-pectoralis-major
    long-head-of-biceps-brachii short-head-of-biceps-brachii humeral-head-of-pronator-teres ulnar-head-of-pronator-teres humeral-head-of-flexor-carpi-ulnaris
    oblique-head-of-adductor-pollicis transverse-head-of-adductor-pollicis medial-intermuscular-septum-of-arm brachial-fascia antebrachial-fascia clavipectoral-fascia
    synovial-sheaths-of-digits-of-hand common-flexor-sheath tendinous-sheath-of-flexor-pollicis-longus intertubercular-tendon-sheath bicipitoradial-bursa
    flexor-retinaculum-of-wrist palmar-aponeurosis
    sartorius quadriceps-femoris rectus-femoris vastus-medialis vastus-intermedius adductor-longus adductor-magnus pectineus gracilis obturator-externus adductor-brevis adductor-minimus
    iliopsoas tibialis-anterior extensor-hallucis-longus medial-intermuscular-septum-of-thigh crural-fascia fascia-lata patellar-retinacula deep-infrapatellar-bursa
    suprapatellar-bursa prepatellar-bursa superior-extensor-retinaculum
    frontalis orbicularis-oculi corrugator-supercilii orbicularis-oris levator-labii-superioris depressor-anguli-oris mentalis muscles-of-facial-expression
    procerus nasalis zygomaticus-minor levator-anguli-oris depressor-labii-inferioris levator-labii-superioris-alaeque-nasi depressor-septi-nasi
    orbital-part-of-orbicularis-oculi palpebral-part-of-orbicularis-oculi
    platysma sternohyoid omohyoid anterior-scalene sternothyroid thyrohyoid longus-colli longus-capitis rectus-capitis-anterior rectus-capitis-lateralis`],
  [FRONT_SIDE, `serratus-anterior external-intercostal internal-intercostal innermost-intercostal internal-oblique transversus-abdominis investing-layer-of-cervical-fascia
    subacromial-bursa tensor-fasciae-latae vastus-lateralis extensor-digitorum-longus fibularis-tertius inferior-extensor-retinaculum
    buccinator zygomaticus-major risorius sternocleidomastoid digastric posterior-scalene stylohyoid`],
  [BACK, `trapezius levator-scapulae rhomboid-major rhomboid-minor erector-spinae latissimus-dorsi quadratus-lumborum levatores-costarum
    iliocostalis longissimus spinalis semispinalis multifidus rotatores splenius-cervicis splenius-capitis serratus-posterior-superior serratus-posterior-inferior
    iliocostalis-cervicis iliocostalis-thoracis iliocostalis-lumborum longissimus-capitis longissimus-cervicis longissimus-thoracis
    semispinalis-capitis semispinalis-cervicis semispinalis-thoracis levatores-costarum-breves levatores-costarum-longi interspinales thoracolumbar-fascia
    infraspinatus teres-minor teres-major triceps-brachii rotator-cuff descending-part-of-trapezius transverse-part-of-trapezius ascending-part-of-trapezius
    long-head-of-triceps-brachii lateral-head-of-triceps-brachii medial-head-of-triceps-brachii ulnar-head-of-flexor-carpi-ulnaris
    extensor-carpi-ulnaris extensor-digitorum extensor-digiti-minimi extensor-indicis extensor-pollicis-longus anconeus dorsal-interossei-of-hand extensor-retinaculum-of-wrist
    gluteus-maximus piriformis superior-gemellus obturator-internus inferior-gemellus quadratus-femoris biceps-femoris semitendinosus semimembranosus hamstrings long-head-of-biceps-femoris
    triceps-surae gastrocnemius soleus calcaneal-tendon tibialis-posterior flexor-hallucis-longus popliteus plantaris medial-head-of-gastrocnemius lateral-head-of-gastrocnemius
    posterior-intermuscular-septum-of-leg occipitalis
    rectus-capitis-posterior-major rectus-capitis-posterior-minor obliquus-capitis-superior obliquus-capitis-inferior`],
  [BACK_SIDE, `spinal-part-of-deltoid extensor-carpi-radialis-longus extensor-carpi-radialis-brevis abductor-pollicis-longus extensor-pollicis-brevis
    lateral-intermuscular-septum-of-arm tendinous-sheath-of-abductor-longus-and-extensor-brevis-pollicis
    gluteus-medius gluteus-minimus short-head-of-biceps-femoris trochanteric-bursa`],
  [SIDE, `deltoid acromial-part-of-deltoid subdeltoid-bursa temporal-fascia masseteric-fascia iliotibial-tract lateral-intermuscular-septum-of-thigh anterior-intermuscular-septum-of-leg
    fibularis-longus fibularis-brevis fibular-retinacula bursa-of-calcaneal-tendon temporalis masseter medial-pterygoid lateral-pterygoid muscles-of-mastication
    superficial-part-of-masseter deep-part-of-masseter inferior-head-of-lateral-pterygoid posterior-belly-of-digastric middle-scalene temporoparietalis
    epicranial-aponeurosis`],
  [["above", "back"], "supraspinatus"],
  [["right"], "superior-head-of-lateral-pterygoid"],
  [MEDIAL, "anserine-bursa flexor-retinaculum-of-ankle"],
  // 長趾屈筋は下腿の内側の後ろ
  [["backLeft", "back"], "flexor-digitorum-longus"],
  [DORSUM, "extensor-digitorum-brevis extensor-hallucis-brevis dorsal-interossei-of-foot"],
  [SOLE, `abductor-hallucis flexor-digitorum-brevis abductor-digiti-minimi-of-foot quadratus-plantae flexor-hallucis-brevis adductor-hallucis lumbricals-of-foot
    opponens-digiti-minimi-of-foot plantar-interossei flexor-digiti-minimi-brevis-of-foot medial-head-of-flexor-hallucis-brevis lateral-head-of-flexor-hallucis-brevis
    oblique-head-of-adductor-hallucis transverse-head-of-adductor-hallucis plantar-aponeurosis`],
  [["below", "frontRight", "front"], "mylohyoid geniohyoid anterior-belly-of-digastric"],

  // ---- 脳の表面（外側面は右から。前から・下からだと葉や回の並びが分からない）
  [SIDE, `cerebrum frontal-lobe parietal-lobe temporal-lobe precentral-gyrus postcentral-gyrus middle-frontal-gyrus inferior-frontal-gyrus
    superior-temporal-gyrus middle-temporal-gyrus inferior-temporal-gyrus supramarginal-gyrus angular-gyrus
    central-sulcus lateral-sulcus precentral-sulcus postcentral-sulcus superior-temporal-sulcus primary-motor-cortex premotor-cortex primary-somatosensory-cortex`],
  [["right", "back"], "occipital-lobe"],

  // ---- 脳の奥（半透明にして見せる）。前後に長いもの・正中のものは横から、背中の側の面のものは後ろから
  [SIDE, `insula cingulate-gyrus corpus-callosum thalamus hypothalamus caudate-nucleus hippocampus fornix lateral-ventricle third-ventricle cerebral-aqueduct fourth-ventricle
    septum-pellucidum septal-nuclei stria-terminalis stria-medullaris-of-thalamus habenula anterior-commissure posterior-commissure choroid-plexus falx-cerebri
    interventricular-foramen lamina-terminalis mammillary-body cerebrospinal-fluid
    putamen globus-pallidus lentiform-nucleus internal-capsule amygdala basal-ganglia vestibular-nerve`],
  [["below"], "parahippocampal-gyrus interpeduncular-fossa"],
  [BACK, `lateral-geniculate-body medial-geniculate-body superior-colliculus inferior-colliculus brachium-of-superior-colliculus brachium-of-inferior-colliculus spinal-dura-mater
    oculomotor-nucleus accessory-oculomotor-nucleus trochlear-nucleus abducens-nucleus facial-motor-nucleus vestibular-nuclei cochlear-nuclei solitary-nucleus nucleus-ambiguus
    dorsal-nucleus-of-vagus-nerve hypoglossal-nucleus superior-salivatory-nucleus inferior-salivatory-nucleus nucleus-of-accessory-nerve`],
  [["above", "backRight"], "tentorium-cerebelli"],
  // ---- 脊髄の中（上の切り口＝横断面で、前角・後角・伝導路の並びを見る）
  [["top"], `anterior-horn posterior-horn central-canal lateral-corticospinal-tract anterior-corticospinal-tract lateral-spinothalamic-tract anterior-spinothalamic-tract
    gracile-fasciculus cuneate-fasciculus posterior-spinocerebellar-tract anterior-spinocerebellar-tract rubrospinal-tract reticulospinal-tract vestibulospinal-tract tectospinal-tract
    nucleus-proprius posterolateral-tract fasciculus-proprius`],
  // 側角は胸髄からで、場面の上の切り口（頚髄）には無いので、横から
  [["right"], "lateral-horn"],

  // ---- 神経
  [FRONT, `vestibulocochlear-nerve cochlear-nerve vagus-nerve sympathetic-trunk brachial-plexus musculocutaneous-nerve median-nerve ulnar-nerve intercostal-nerves anterior-root
    superior-trunk-of-brachial-plexus middle-trunk-of-brachial-plexus inferior-trunk-of-brachial-plexus lateral-pectoral-nerve medial-pectoral-nerve subscapular-nerves
    medial-brachial-cutaneous-nerve medial-antebrachial-cutaneous-nerve anterior-interosseous-nerve deep-branch-of-ulnar-nerve anterior-divisions-of-brachial-plexus
    posterior-divisions-of-brachial-plexus posterior-cord-of-brachial-plexus lateral-antebrachial-cutaneous-nerve palmar-branch-of-median-nerve superficial-branch-of-ulnar-nerve
    common-palmar-digital-nerves proper-palmar-digital-nerves roots-of-brachial-plexus subclavian-nerve palmar-branch-of-ulnar-nerve recurrent-laryngeal-nerve
    femoral-nerve obturator-nerve deep-fibular-nerve iliohypogastric-nerve ilio-inguinal-nerve genitofemoral-nerve lateral-femoral-cutaneous-nerve
    anterior-branch-of-obturator-nerve posterior-branch-of-obturator-nerve infrapatellar-branch-of-saphenous-nerve genital-branch-of-genitofemoral-nerve femoral-branch-of-genitofemoral-nerve
    superior-cervical-ganglion middle-cervical-ganglion cervicothoracic-ganglion thoracic-ganglia rami-communicantes`],
  [FRONT_SIDE, "mental-nerve superficial-fibular-nerve"],
  [SIDE, `trochlear-nerve ophthalmic-nerve oculomotor-nerve trigeminal-nerve maxillary-nerve mandibular-nerve abducens-nerve facial-nerve glossopharyngeal-nerve hypoglossal-nerve
    chorda-tympani ciliary-ganglion superior-branch-of-oculomotor-nerve inferior-branch-of-oculomotor-nerve lingual-nerve inferior-alveolar-nerve buccal-nerve nerve-to-mylohyoid
    long-thoracic-nerve superior-laryngeal-nerve superior-lateral-brachial-cutaneous-nerve inferior-lateral-brachial-cutaneous-nerve superficial-branch-of-radial-nerve`],
  // 眼窩の神経は、眼窩の屋根を外した上から
  [["above", "right"], `frontal-nerve supra-orbital-nerve supratrochlear-nerve lacrimal-nerve nasociliary-nerve infratrochlear-nerve anterior-ethmoidal-nerve posterior-ethmoidal-nerve
    long-ciliary-nerves short-ciliary-nerves`],
  [BACK, `spinal-cord cauda-equina axillary-nerve radial-nerve thoracodorsal-nerve posterior-root spinal-ganglion suprascapular-nerve dorsal-scapular-nerve deep-branch-of-radial-nerve
    posterior-antebrachial-cutaneous-nerve posterior-interosseous-nerve dorsal-branch-of-ulnar-nerve dorsal-digital-nerves-of-hand
    sciatic-nerve tibial-nerve pudendal-nerve superior-gluteal-nerve posterior-femoral-cutaneous-nerve sural-nerve medial-sural-cutaneous-nerve nerve-to-quadratus-femoris nerve-to-piriformis`],
  [BACK_SIDE, "accessory-nerve common-fibular-nerve"],
  [MEDIAL, "saphenous-nerve great-saphenous-vein"],
  [DORSUM, "medial-dorsal-cutaneous-nerve-of-foot intermediate-dorsal-cutaneous-nerve-of-foot dorsal-digital-nerves-of-foot"],
  [SOLE, "medial-plantar-nerve lateral-plantar-nerve common-plantar-digital-nerves proper-plantar-digital-nerves"],

  // ---- 心臓・肺の血管
  [SIDE, "interatrial-septum fossa-ovalis pectinate-muscles crista-terminalis sinuatrial-node"],
  [["back", "below"], "posterior-vein-of-left-ventricle"],
  [["frontLeft", "front", "left"], "great-cardiac-vein anterior-interventricular-branch"],
  [LEFT, "circumflex-branch"],
  [["back", "below"], "coronary-sinus"],
  [["below", "back"], "middle-cardiac-vein"],
  [["front", "above"], "conus-arteriosus"],
  [["below", "back"], "posterior-interventricular-branch"],
  [BACK, `posterior-segmental-artery superior-segmental-artery posterior-basal-segmental-artery posterior-vein-of-lung superior-vein-of-lower-lobe inferior-basal-vein`],
  [["front", "back", "frontRight"], "pulmonary-artery right-pulmonary-artery superior-pulmonary-vein"],
  [["front", "frontLeft", "backLeft"], "left-pulmonary-artery"],

  // ---- 動脈・静脈
  [FRONT, `superficial-veins deep-veins ascending-aorta aortic-arch abdominal-aorta brachiocephalic-trunk common-carotid-artery vertebral-artery basilar-artery anterior-cerebral-artery
    subclavian-artery axillary-artery brachial-artery radial-artery ulnar-artery internal-thoracic-artery
    celiac-trunk splenic-artery common-hepatic-artery superior-mesenteric-artery inferior-mesenteric-artery renal-artery common-iliac-artery internal-iliac-artery external-iliac-artery
    femoral-artery anterior-tibial-artery pulmonary-trunk superior-vena-cava inferior-vena-cava brachiocephalic-vein internal-jugular-vein subclavian-vein axillary-vein cephalic-vein
    basilic-vein median-cubital-vein hepatic-portal-vein splenic-vein superior-mesenteric-vein hepatic-veins renal-vein common-iliac-vein femoral-vein
    inferior-mesenteric-vein testicular-vein internal-iliac-vein external-iliac-vein
    left-gastric-artery proper-hepatic-artery gastroduodenal-artery testicular-artery ileocolic-artery middle-colic-artery left-colic-artery superior-rectal-artery
    right-gastric-artery right-gastro-omental-artery left-gastro-omental-artery anterior-superior-pancreaticoduodenal-artery inferior-pancreaticoduodenal-artery right-colic-artery
    middle-suprarenal-artery inferior-suprarenal-artery inferior-phrenic-artery median-sacral-artery sigmoid-arteries appendicular-artery iliolumbar-artery
    left-gastric-vein right-gastric-vein right-gastro-omental-vein left-gastro-omental-vein pancreaticoduodenal-veins right-colic-vein middle-colic-vein ileocolic-vein left-colic-vein
    sigmoid-veins superior-rectal-vein suprarenal-vein lateral-thoracic-vein inferior-epigastric-vein internal-thoracic-veins superior-thyroid-vein iliolumbar-vein lateral-sacral-veins
    median-sacral-vein dorsal-artery-of-penis deep-artery-of-penis deep-dorsal-vein-of-penis superficial-external-pudendal-artery deep-external-pudendal-artery
    inferior-phrenic-vein right-hepatic-vein middle-hepatic-vein left-hepatic-vein pancreatic-branches
    ventral-visceral-branches-of-abdominal-aorta lateral-visceral-branches-of-abdominal-aorta parietal-branches-of-abdominal-aorta
    inferior-thyroid-artery transverse-cervical-artery costocervical-trunk thoracoacromial-artery lateral-thoracic-artery subscapular-artery anterior-circumflex-humeral-artery
    superior-epigastric-artery musculophrenic-artery anterior-interosseous-artery superior-ulnar-collateral-artery inferior-ulnar-collateral-artery ulnar-recurrent-artery common-interosseous-artery
    superficial-palmar-arch deep-palmar-arch common-palmar-digital-arteries proper-palmar-digital-arteries princeps-pollicis-artery radialis-indicis-artery palmar-metacarpal-arteries
    radial-veins ulnar-veins median-antebrachial-vein superficial-palmar-venous-arch brachial-veins palmar-carpal-branches
    inferior-epigastric-artery obturator-artery deep-femoral-artery medial-circumflex-femoral-artery superficial-epigastric-artery anterior-tibial-recurrent-artery
    superior-medial-genicular-artery superior-lateral-genicular-artery inferior-medial-genicular-artery inferior-lateral-genicular-artery genicular-anastomosis
    anterior-tibial-veins obturator-veins superficial-epigastric-vein deep-femoral-vein external-pudendal-veins
    thyrocervical-trunk supra-orbital-artery supratrochlear-artery central-retinal-artery superior-labial-artery inferior-labial-artery angular-artery
    anterior-inferior-cerebellar-artery anterior-spinal-artery anterior-jugular-vein vertebral-vein`],
  [FRONT_SIDE, `external-jugular-vein radial-collateral-artery radial-recurrent-artery lateral-circumflex-femoral-artery
    facial-artery infra-orbital-artery descending-palatine-artery buccal-artery submental-artery facial-vein submental-vein lingual-vein`],
  [MEDIAL, "descending-genicular-artery"],
  [BACK, `thoracic-aorta popliteal-artery posterior-tibial-artery azygos-vein hemiazygos-vein accessory-hemiazygos-vein small-saphenous-vein pulmonary-veins inferior-pulmonary-vein
    posterior-intercostal-arteries lumbar-arteries lumbar-veins ascending-lumbar-vein subcostal-artery subcostal-vein superior-intercostal-vein supreme-intercostal-artery
    posterior-superior-pancreaticoduodenal-artery deep-cervical-artery thoracodorsal-vein suprascapular-vein subscapular-vein basilar-plexus bronchial-arteries superior-phrenic-arteries internal-pudendal-vein
    suprascapular-artery thoracodorsal-artery circumflex-scapular-artery posterior-circumflex-humeral-artery posterior-interosseous-artery middle-collateral-artery
    recurrent-interosseous-artery dorsal-scapular-artery deep-brachial-artery dorsal-venous-network-of-hand dorsal-carpal-arch dorsal-carpal-branches dorsal-metacarpal-arteries
    dorsal-digital-arteries-of-hand superior-gluteal-artery inferior-gluteal-artery internal-pudendal-artery fibular-artery perforating-arteries middle-genicular-artery
    fibular-veins perforating-veins superior-gluteal-veins inferior-gluteal-veins popliteal-vein posterior-tibial-veins transverse-sinus`],
  [["backLeft", "left"], "spleen"],
  [BACK_SIDE, "occipital-artery occipital-vein posterior-auricular-vein posterior-inferior-cerebellar-artery superior-cerebellar-artery sigmoid-sinus"],
  [SIDE, `internal-carotid-artery middle-cerebral-artery external-carotid-artery superficial-temporal-artery maxillary-artery ophthalmic-artery ascending-pharyngeal-artery
    inferior-alveolar-artery posterior-superior-alveolar-artery deep-temporal-arteries sphenopalatine-artery transverse-facial-artery superficial-temporal-veins
    pericallosal-artery callosomarginal-artery anterior-choroidal-artery thalamoperforating-arteries inferior-sagittal-sinus superior-sagittal-sinus retromandibular-vein inferior-ophthalmic-vein`],
  // 頭蓋の底・眼窩の中の横に走るものは、上から
  [["above", "right", "front"], `posterior-cerebral-artery thalamogeniculate-arteries superior-petrosal-sinus superior-ophthalmic-vein lacrimal-artery anterior-ethmoidal-artery posterior-ethmoidal-artery
    cavernous-sinus intercavernous-sinuses`],
  [["front", "above", "below"], "anterior-communicating-artery"],
  [["below", "above", "front"], "posterior-communicating-artery"],
  [["back", "below", "front"], "inferior-petrosal-sinus"],
  [DORSUM, "dorsalis-pedis-artery arcuate-artery lateral-tarsal-artery deep-plantar-artery dorsal-venous-arch-of-foot dorsal-metatarsal-arteries dorsal-digital-arteries-of-foot"],
  [SOLE, "plantar-arch medial-plantar-artery lateral-plantar-artery plantar-venous-arch plantar-metatarsal-arteries common-plantar-digital-arteries proper-plantar-digital-arteries"],
];

/** 語の ID → 映してよい向き（先のものほど習う見方に近い） */
export const SIDES = new Map();
for (const [views, ids] of GROUPS) {
  for (const id of ids.split(/\s+/).filter(Boolean)) {
    if (SIDES.has(id)) throw new Error(`${id}: 映す側が2回書いてあります`);
    SIDES.set(id, views);
  }
}
