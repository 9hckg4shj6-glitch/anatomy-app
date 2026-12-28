/**
 * 規則で計算せず、content/pins.json の値を正本にするピン（docs/模型の点検.md「骨格の表示先の点検」、2026-12-28）。
 * 骨格の全部の語を1つずつ画面で見て、位置・大きさ・見る向きを手で直したもの。compute.mjs（--force でも）と regions.mjs は書き換えない。
 * 骨の形が変わって合わなくなったら、画面で見て直すか、ここから外して規則の方を直す。
 */
export const FIXED = new Set([
  // 体幹・骨盤
  "anterior-sacral-foramina", "coccygeal-cornu", "greater-sciatic-notch", "obturator-foramen", "posterior-sacral-foramina", "superior-pubic-ramus",
  "transverse-process", "transverse-ridges-of-sacrum",
  // 上肢
  "anatomical-neck", "capitulum-of-humerus", "crest-of-greater-tubercle", "crest-of-lesser-tubercle", "dorsal-tubercle-of-radius", "greater-tubercle",
  "head-of-ulna", "intertubercular-sulcus", "radial-styloid-process", "superior-border-of-scapula", "trochlea-of-humerus",
  // 下肢
  "fibular-trochlea", "intercondylar-eminence", "interosseous-border-of-fibula", "lateral-epicondyle-of-femur", "lesser-trochanter",
  "medial-crest-of-fibula", "medial-epicondyle-of-femur", "tibial-tuberosity",
  // 頭蓋
  "base-of-mandible", "bregma", "fontanelle-bones", "foramen-caecum-of-frontal-bone", "internal-acoustic-opening", "lambda", "mandibular-notch",
  "occipital-condyle", "occipital-groove", "pterygoid-fovea", "styloid-process-of-temporal-bone", "supra-orbital-margin",
]);
