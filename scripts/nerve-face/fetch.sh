#!/bin/bash
# 神経を切るの顔（src/nerve/face.ts）の素材: USC-ICT の ICT-FaceKit（MIT License、Copyright (c) 2020 USC Institute for Creative Technologies）の
# 平均の顔と表情の形を、決まった版で data-raw/face-ict/ に取る（約 120MB）。このあと scripts/nerve-face/build.py
set -e
cd "$(dirname "$0")/../.."
SHA=da5f95a607f5e6b37755b38d3385d7f2853732e5
OUT=data-raw/face-ict
mkdir -p $OUT
FILES="LICENSE FaceXModel/generic_neutral_mesh.obj FaceXModel/vertex_indices.json"
for s in jawOpen jawLeft jawRight mouthPucker mouthFunnel mouthClose; do FILES="$FILES FaceXModel/$s.obj"; done
for s in browDown browInnerUp browOuterUp cheekPuff cheekSquint eyeBlink eyeLookDown eyeLookUp eyeLookIn eyeLookOut eyeWide eyeSquint mouthSmile mouthFrown mouthUpperUp mouthLowerDown mouthStretch mouthPress noseSneer; do FILES="$FILES FaceXModel/${s}_L.obj FaceXModel/${s}_R.obj"; done
printf "%s\n" $FILES | xargs -P 8 -n 1 sh -c 'f="$0/$(basename "$2")"; [ -s "$f" ] || curl -sfL --retry 3 "https://raw.githubusercontent.com/USC-ICT/ICT-FaceKit/$1/$2" -o "$f" || echo "取れない: $2"' $OUT $SHA
