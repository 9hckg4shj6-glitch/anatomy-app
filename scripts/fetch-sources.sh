#!/bin/zsh
# BodyParts3D 4.0（DBCLS, CC BY 4.0）を data-raw/bp3d/ に、3.0 の細かい形を data-raw/bp3d-v3/ に、Z-Anatomy の FBX を data-raw/z-anatomy/ に取得する。data-raw/ は git の対象外。
# 出典表記: "BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International"
set -euo pipefail
cd "$(dirname "$0")/.."
BASE="https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST"
DEST="data-raw/bp3d"
mkdir -p "$DEST"
for f in isa_parts_list_e.txt partof_parts_list_e.txt isa_element_parts.txt partof_element_parts.txt isa_inclusion_relation_list.txt partof_inclusion_relation_list.txt; do
  [ -s "$DEST/$f" ] || curl -fsSL "$BASE/$f" -o "$DEST/$f"
done
if [ ! -d "$DEST/obj" ]; then
  [ -s "$DEST/isa_BP3D_4.0_obj_99.zip" ] || curl -fSL "$BASE/isa_BP3D_4.0_obj_99.zip" -o "$DEST/isa_BP3D_4.0_obj_99.zip"
  mkdir -p "$DEST/obj"
  unzip -q -j "$DEST/isa_BP3D_4.0_obj_99.zip" '*.obj' -d "$DEST/obj"
fi
echo "obj files: $(ls "$DEST/obj" | wc -l)"

# BodyParts3D 3.0 の細かい形（ポリゴンを95%減らした版。4.0 は99%減らした版だけ）。約520MB。
# scripts/hires.mjs が 4.0 の形に重ねて、表示用の形に使う。ZIP の中の区切りが \ なので、展開してから平らにする。
V3="data-raw/bp3d-v3"
mkdir -p "$V3"
if [ ! -d "$V3/obj" ]; then
  [ -s "$V3/BodyParts3D_3.0_obj_95.zip" ] || curl -fSL "https://dbarchive.biosciencedbc.jp/data/bodyparts3d/20110915/BodyParts3D_3.0_obj_95.zip" -o "$V3/BodyParts3D_3.0_obj_95.zip"
  mkdir -p "$V3/obj"
  (cd "$V3/obj" && unzip -q -o ../BodyParts3D_3.0_obj_95.zip && mv BodyParts3D_3.0_obj_95/* . && rmdir BodyParts3D_3.0_obj_95)
fi
echo "BodyParts3D 3.0 obj files: $(ls "$V3/obj" | wc -l)"

# Z-Anatomy（CC BY-SA 4.0）の FBX。BodyParts3D に無い構造（靱帯・リンパ節を含む）を骨に合わせて取り込む（scripts/za/）。約230MB。
ZA="https://raw.githubusercontent.com/LluisV/Z-Anatomy/PC-Version/Resources/Models/FBX"
mkdir -p data-raw/z-anatomy
for f in SkeletalSystem100 MuscularSystem100 NervousSystem100 VisceralSystem100 CardioVascular41 Joints100 LymphoidOrgans100; do
  [ -s "data-raw/z-anatomy/$f.fbx" ] || curl -fSL "$ZA/$f.fbx" -o "data-raw/z-anatomy/$f.fbx"
done

# NasalSeg（CC BY 4.0。https://zenodo.org/records/13893419）。鼻腔・上顎洞のラベルつきの CT 130例（約224MB）。
# 1例（scripts/nasal/index.mjs の NASAL_CASE）から scripts/nasal/nasalseg.py で鼻腔・鼻道・鼻甲介・上顎洞の形を作る（Python 3 の numpy と scipy が要る）。
NS="data-raw/nasalseg"
mkdir -p "$NS"
if [ ! -d "$NS/labels" ]; then
  [ -s "$NS/NasalSeg.zip" ] || curl -fSL "https://zenodo.org/records/13893419/files/NasalSeg.zip?download=1" -o "$NS/NasalSeg.zip"
  (cd "$NS" && unzip -q -o NasalSeg.zip)
fi
[ -s "$NS/P065.json" ] || python3 scripts/nasal/nasalseg.py "$NS" P065 "$NS/P065.json"

# IE-Map（CC BY 4.0。https://zenodo.org/records/10625570）。63人の MRI から作った平均の内耳（右）。scripts/ear/ear.py が迷路の形に使う（約6MB）。
IE="data-raw/ear/iemap"
mkdir -p "$IE"
for f in LICENSE.txt README.md segT2_th1.07_Otsu.vtk seg_coch_inner_{scala_tympani,scala_vestibuli,cupula}.vtk mesh_david_{cochlea,sacculus}.vtk ls_Hsapiens_{utricle,UCp,Sa,Aa,Sp,Ap,Sl,Al,SC,CCa,CCp}.vtk ls_Hsapiens_{Ant,Lat,Post}_Cup_{Wall,Duct,Ut}.vtk; do
  [ -s "$IE/$f" ] || curl -fsSL "https://zenodo.org/api/records/10625570/files/$f/content" -o "$IE/$f"
done

# 4DMRI moving meshes（CC BY 4.0。https://zenodo.org/records/7052607）。自由呼吸の 4DMRI から取った肺と胸郭の動く点（約128MB）。
# 動きの図鑑の「呼吸」に使う: node scripts/motions/export.mjs のあと python3 scripts/motions/breathing.py（docs/動きの図鑑.md）
MM="data-raw/motions"
mkdir -p "$MM"
if [ ! -d "$MM/4DMRI_moving_meshes-v1.0.0" ]; then
  [ -s "$MM/4DMRI_moving_meshes.zip" ] || curl -fSL "https://zenodo.org/api/records/7052607/files/4DMRI_moving_meshes-v1.0.0.zip/content" -o "$MM/4DMRI_moving_meshes.zip"
  (cd "$MM" && unzip -q -o 4DMRI_moving_meshes.zip)
fi

# からだの旅の実際の形（docs/普段使い.md「からだの旅の実際の形」）
# openBF（Apache-2.0。https://github.com/INSIGNEO/openBF）の ADAN56 の設定 → python3 scripts/journey/adan56.py
# HCP1065 の線維束の平均の道（CC BY-SA 4.0。https://github.com/data-others/atlas/releases/tag/hcp1065、約590MB の zip から4束だけ取り出す）
# そのあと node scripts/journey/export.mjs → python3 scripts/journey/build.py
JR="data-raw/journey"
mkdir -p "$JR/openbf" "$JR/hcp1065"
if ! ls -d "$JR"/openbf/*/models >/dev/null 2>&1; then
  curl -fSL "https://github.com/INSIGNEO/openBF/archive/refs/heads/master.tar.gz" -o "$JR/openbf/openbf.tar.gz"
  (cd "$JR/openbf" && tar xzf openbf.tar.gz)
fi
if [ ! -s "$JR/hcp1065/projection/ML_L.trk.gz" ]; then
  [ -s "$JR/hcp1065/tracts_trk.zip" ] || curl -fSL "https://github.com/data-others/atlas/releases/download/hcp1065/hcp1065_avg_tracts_trk.zip" -o "$JR/hcp1065/tracts_trk.zip"
  (cd "$JR/hcp1065" && unzip -q -o tracts_trk.zip "projection/ML_*" "projection/TR_S_*" "cerebellum/ICP_*" && rm tracts_trk.zip)
fi

# 神経を切るの筋骨格モデルと関節と筋の動き（docs/普段使い.md「神経を切るの筋骨格モデル」・docs/動きの図鑑.md）
# 下肢: MyoSuite の myo_sim（Apache-2.0。https://github.com/MyoHub/myo_sim）の MyoLeg（脚 80筋。Rajagopal ら 2016〈MIT〉から）。決まった版を取る。
# MyoArm は MoBL-ARMS（非商用に限る）から作られているので使わない。
# 上肢: Babon Innovations の motor（MIT。https://github.com/Babon-Innovations-b-v/motor）の vendor（Seth ら 2019 の肩〈CC BY 4.0〉・
# Holzbaur ら 2005〈BSD-3-Clause〉・Lee ら 2015〈MIT〉を MuJoCo に変換したもの）。決まった版の vendor と NOTICE だけを取る（約28MB）。
# 計算は MuJoCo 4 と OpenSim 4.6（Python 3.11 以上）の data-raw/upper-limb/venv で動かす。
# そのあと data-raw/upper-limb/venv/bin/python scripts/upper-limb/holzbaur_rhythm.py → node scripts/nerve-model/sites.mjs →
# data-raw/upper-limb/venv/bin/python scripts/nerve-model/analyze.py → data-raw/upper-limb/venv/bin/python scripts/joint-motions/solve.py
UL="data-raw/upper-limb"
MOTOR="018e37d03c99c5e067b48d16c7cbbd29a9c0e5cf"
mkdir -p "$UL"
if [ ! -f "$UL/motor/vendor/seth2019/mujoco/seth2019_shoulder.xml" ]; then
  curl -fSL "https://github.com/Babon-Innovations-b-v/motor/archive/$MOTOR.tar.gz" -o "$UL/motor.tar.gz"
  mkdir -p "$UL/motor"
  tar xzf "$UL/motor.tar.gz" -C "$UL/motor" --strip-components=1 "motor-$MOTOR/vendor" "motor-$MOTOR/NOTICE"
  rm "$UL/motor.tar.gz"
fi
if [ ! -x "$UL/venv/bin/python" ]; then
  PY=""
  for c in python3.13 python3.12 python3.11 /opt/miniconda3/bin/python3; do
    if command -v "$c" >/dev/null 2>&1 && "$c" -c 'import sys; sys.exit(sys.version_info < (3, 11))'; then PY="$c"; break; fi
  done
  [ -n "$PY" ] || { echo "Python 3.11 以上が要る（OpenSim 4.6）"; exit 1; }
  "$PY" -m venv "$UL/venv"
  "$UL/venv/bin/pip" install -q "mujoco==4.2.0" "opensim==4.6" numpy scipy
fi
NM="data-raw/nerve-model"
MYO_SIM="5cd36ee4d823bced6cbd7c02424458ed0fefb2b2"
mkdir -p "$NM"
if [ ! -d "$NM/myo_sim-$MYO_SIM/myo_sim/models" ]; then
  curl -fSL "https://github.com/MyoHub/myo_sim/archive/$MYO_SIM.tar.gz" -o "$NM/myo_sim.tar.gz"
  (cd "$NM" && tar xzf myo_sim.tar.gz && rm myo_sim.tar.gz)
fi

# 首（HYOID、Mortensen ら 2018。mjhmilla/kinematicPassengerModel の配布版、MIT）と、股関節の回旋（OpenSim の gait2392、CC BY 3.0）。
# 決まった版の .osim だけを取り、中身が同じかをハッシュで確かめる（scripts/joint-motions/osim.py・axial.py が読む）
fetch_checked() { # URL 置き場 sha256
  if [ ! -f "$2" ]; then
    mkdir -p "$(dirname "$2")"
    curl -fSL "$1" -o "$2.part"
    echo "$3  $2.part" | shasum -a 256 -c - || { rm -f "$2.part"; echo "中身が控えと違う: $1"; exit 1; }
    mv "$2.part" "$2"
  fi
}
KPM="https://raw.githubusercontent.com/mjhmilla/kinematicPassengerModel/b0eb96127ca07dea0266764e837faeaa397092b5"
fetch_checked "$KPM/models/reference/Mortensen2018.osim" "$NM/neck/Mortensen2018.osim" f85b25349a0132938769c18a9f1e6c3049b6e1395c12ffb693e03f38e51acf0b
fetch_checked "$KPM/LICENSE" "$NM/neck/LICENSE-kinematicPassengerModel.txt" 978a634b33edbd7f4768f214ed1e46c79bd87f9772414e3fb70a694e1bb54af6
fetch_checked "https://raw.githubusercontent.com/opensim-org/opensim-models/d9b05d470b1a481c222372c85b75772faf8f7792/Models/Gait2392_Simbody/gait2392_thelen2003muscle.osim" \
  "$NM/gait2392/gait2392_thelen2003muscle.osim" 3af1ca20aa87bc88b0b8cd54f2504331afa2aa03537cc868f1175fa1f50f3c0f

# 動きの図鑑の歩行周期（docs/動きの図鑑.md「動きを増やす」）: Fukuchi ら 2018（figshare、CC BY 4.0）の関節の角度とトルク。
# 約 690 MB の zip から要るファイルだけを Range で取る。そのあと python3 scripts/joint-motions/solve.py gait
if [ ! -f "data-raw/gait/wbds/WBDSinfo.csv" ]; then
  python3 scripts/joint-motions/fetch_gait.py
fi
