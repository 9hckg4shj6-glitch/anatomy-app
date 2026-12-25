// 骨の端や突起を、骨の形にそった区域で示す規則（scripts/pins/regions.mjs）。向きは右側の骨で lat = -x。
// tip: { d: 向き, h: 深さ m }＝その向きに最も出た所から h まで。cuts: さらに切る面（through: 語ID か語IDの配列＝中点）
export const REGIONS = {
  // 大腿骨
  "head-of-femur": { tip: { d: [0.8575, 0.5145, 0.15], h: 0.026 } },
  // 頚の軸（骨頭と同じ向き）に直角な2枚の面のあいだの帯
  "neck-of-femur": { center: [-0.1066, 0.7985, 0.0746], max: 0.024, cuts: [{ d: [0.848, 0.5088, 0.1483], off: 0.009 }, { d: [-0.848, -0.5088, -0.1483], off: 0.009 }] },
  "greater-trochanter": { tip: { d: "lat+0.3sup", h: 0.014, within: 0.015 }, cuts: [{ d: "sup", off: 0.035 }, { d: "lat", off: 0.03 }] },
  "lesser-trochanter": { tip: { d: "med+0.6post", h: 0.008, within: 0.01 }, cuts: [{ d: "inf", off: 0.012 }, { d: "sup", off: 0.015 }] },
  "medial-condyle-of-femur": { tip: { d: "inf", h: 0.035, within: 0.04 }, cuts: [{ d: "med", through: "intercondylar-fossa" }] },
  "lateral-condyle-of-femur": { tip: { d: "inf", h: 0.035, within: 0.04 }, cuts: [{ d: "lat", through: "intercondylar-fossa" }] },
  "medial-epicondyle-of-femur": { tip: { d: "med", h: 0.005 } },
  "lateral-epicondyle-of-femur": { tip: { d: "lat", h: 0.0045 } },
  // 上腕骨
  "head-of-humerus": { tip: { d: [0.7603, 0.6082, -0.2281], h: 0.02 } },
  "greater-tubercle": { tip: { d: "lat", h: 0.008, within: 0.012 }, cuts: [{ d: "sup", off: 0.018 }, { d: "inf", off: 0.012 }] },
  "lesser-tubercle": { tip: { d: "ant", h: 0.006 } },
  "medial-epicondyle-of-humerus": { tip: { d: "med", h: 0.012 } },
  "lateral-epicondyle-of-humerus": { tip: { d: "lat", h: 0.007 } },
  "capitulum-of-humerus": { tip: { d: "ant+inf", h: 0.01 }, cuts: [{ d: "lat", through: ["capitulum-of-humerus", "trochlea-of-humerus"] }, { d: "med", off: 0.011 }] },
  "trochlea-of-humerus": { tip: { d: "inf", h: 0.015 }, cuts: [{ d: "med", through: ["capitulum-of-humerus", "trochlea-of-humerus"] }, { d: "lat", off: 0.013 }] },
  "condyle-of-humerus": { tip: { d: "inf", h: 0.035, within: 0.03 } },
  // 脛骨・腓骨
  "medial-condyle-of-tibia": { tip: { d: "sup", h: 0.03, within: 0.04 }, cuts: [{ d: "med", through: "intercondylar-eminence" }] },
  "lateral-condyle-of-tibia": { tip: { d: "sup", h: 0.03, within: 0.04 }, cuts: [{ d: "lat", through: "intercondylar-eminence" }] },
  "medial-malleolus": { tip: { d: "inf", h: 0.016 }, cuts: [{ d: "med", h: 0.014 }] },
  "tibial-tuberosity": { tip: { d: "ant", h: 0.005 }, cuts: [{ d: "inf", off: 0.012 }, { d: "sup", off: 0.02 }] },
  "head-of-fibula": { tip: { d: "sup", h: 0.015 } },
  "lateral-malleolus": { tip: { d: "inf", h: 0.025 } },
  // 橈骨・尺骨
  "head-of-radius": { tip: { d: "sup", h: 0.012 } },
  "radial-styloid-process": { tip: { d: [-0.5145, -0.8575, 0], h: 0.01 } },
  olecranon: { tip: { d: [0, 0.8575, -0.5145], h: 0.02 } },
  "coronoid-process-of-ulna": { tip: { d: "ant", h: 0.008 }, cuts: [{ d: "sup", off: 0.01 }] },
  "head-of-ulna": { tip: { d: "inf", h: 0.012 } },
  "ulnar-styloid-process": { tip: { d: [0.1925, -0.9623, -0.1925], h: 0.006 } },
  // 肩甲骨・鎖骨
  acromion: { tip: { d: "sup", h: 0.014, within: 0.02 }, cuts: [{ d: "lat", off: 0.02 }] },
  "coracoid-process": { tip: { d: "ant", h: 0.025 } },
  "inferior-angle-of-scapula": { tip: { d: "inf", h: 0.02 } },
  "superior-angle-of-scapula": { tip: { d: "sup+med", h: 0.015 } },
  "glenoid-cavity": { tip: { d: "lat+0.35ant+0.1sup", h: 0.011 } },
  "acromial-end-of-clavicle": { tip: { d: "lat", h: 0.02 } },
  "sternal-end-of-clavicle": { tip: { d: "med", h: 0.015 } },
  // 頭蓋・脊柱
  "head-of-mandible": { tip: { d: "sup", h: 0.007 } },
  "condylar-process": { tip: { d: "sup", h: 0.016 } },
  // 前の突起だけ（下顎切痕より後ろ＝下顎頭の側を入れない）
  "coronoid-process-of-mandible": { tip: { d: "sup", h: 0.01 }, cuts: [{ d: "ant", off: 0.015 }] },
  "mastoid-process": { tip: { d: "inf", h: 0.014, within: 0.01 }, cuts: [{ d: "post", off: 0.014 }, { d: "ant", off: 0.009 }, { d: "lat", off: 0.009 }] },
  // 孔の縁の輪（上からも下からも見える）
  "foramen-magnum": { center: [-0.0006, 1.4845, 0.0592], max: 0.0195, cuts: [{ d: "inf", off: 0.02 }] },
  // 側頭骨と頬骨の突起がつながった橋のぜんぶ（ピンの点4つだと、間が切れて見える）
  "zygomatic-arch": { center: [-0.0645, 1.5045, 0.118], max: 0.0185, cuts: [{ d: "lat", off: 0.009 }, { d: "sup", off: 0.0045 }, { d: "inf", off: 0.009 }, { d: "ant", off: 0.0175 }] },
  "occipital-condyle": { tip: { d: "inf", h: 0.005, within: 0.01 }, cuts: [{ d: "lat", off: 0.008 }, { d: "ant", off: 0.015 }] },
  "dens-of-axis": { tip: { d: "sup", h: 0.014 }, cuts: [{ d: "lat", off: 0.006 }, { d: "med", off: 0.006 }] },
  "spinous-process": { tip: { d: "post", h: 0.02 } },
  // 椎体は前の円柱の全体、椎弓は椎体の後ろから棘突起の根もとまで（第3腰椎。横の肋骨突起の先・上下の関節突起の先は入れない）
  "vertebral-body": { part: "third lumbar vertebra", center: [-0.0007, 0.988, 0.0965], cuts: [{ d: "ant", off: 0.018 }, { d: "sup", off: 0.022 }, { d: "inf", off: 0.0215 }] },
  "vertebral-arch": { part: "third lumbar vertebra", center: [-0.0007, 0.989, 0.064], max: 0.023, cuts: [{ d: "post", off: 0.0145 }, { d: "ant", off: 0.0145 }, { d: "sup", off: 0.015 }, { d: "inf", off: 0.015 }] },
  "transverse-process": { tip: { d: "lat+post", h: 0.015 } },
  // 寛骨・膝蓋骨
  "ischial-tuberosity": { tip: { d: "inf+0.5post", h: 0.014 } },
  "ischial-spine": { tip: { d: [0.5145, 0, -0.8575], h: 0.008 } },
  "anterior-superior-iliac-spine": { tip: { d: "ant", h: 0.01 } },
  "apex-of-patella": { tip: { d: "inf", h: 0.008 } },
  // 足・手
  "calcaneal-tuberosity": { tip: { d: "post", h: 0.015 } },
  "sustentaculum-tali": { tip: { d: "med", h: 0.008, within: 0.008 }, cuts: [{ d: "sup", off: 0.006 }, { d: "post", off: 0.012 }, { d: "ant", off: 0.012 }] },
  "head-of-talus": { tip: { d: "ant+0.3med", h: 0.012 } },
  "posterior-process-of-talus": { tip: { d: "post", h: 0.006 } },
  "tuberosity-of-fifth-metatarsal": { part: "fifth metatarsal bone", tip: { d: [-0.6, 0, -0.8], h: 0.007 } },
  "tuberosity-of-navicular": { tip: { d: "med", h: 0.006 } },
  "hook-of-hamate": { tip: { d: "ant", h: 0.005 } },
};
