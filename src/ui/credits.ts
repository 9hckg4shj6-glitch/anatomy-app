import { h } from "../dom";
import type { AppContext } from "./context";

const SOURCES: [string, string, string][] = [
  ["3Dモデル", "BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International", "https://dbarchive.biosciencedbc.jp/en/bodyparts3d/lic.html"],
  ["3Dモデル（広背筋・表情筋・末梢神経・脳神経・肺の葉・動脈の枝・靱帯・リンパ節など）", "Z-Anatomy（Lluís Vinent Juanico ほか, CC BY-SA 4.0）", "https://github.com/LluisV/Z-Anatomy"],
  ["3Dモデル（鼻腔・鼻甲介・鼻道・上顎洞）", "NasalSeg（Yichi Zhang ほか, Scientific Data 2024, CC BY 4.0）の CT の1例から作成", "https://zenodo.org/records/13893419"],
  ["動きの図鑑（呼吸の肺と胸郭の動き）", "4DMRI moving meshes（A. Duetschler, T. Jenny, D. C. Weber, A. J. Lomax, Y. Zhang, Zenodo 2022, CC BY 4.0）の自由呼吸の平均から作成", "https://zenodo.org/records/7052607"],
  ["動きの図鑑（心周期の圧・容積・弁の流れ）", "ModularCirc（Alan Turing Institute, MIT License）の Korakianitis & Shi (2006) のモデルの式と値（心房の受動的な硬さを変えて計算）", "https://github.com/alan-turing-institute/ModularCirc"],
  ["からだの旅（実際の形の血液の速さ）", "openBF（INSIGNEO Institute for in silico Medicine, Apache License 2.0）の1次元血流モデルと ADAN56（Blanco ら 2014・Boileau ら 2015 の56本の動脈網）の値を numpy に移して計算", "https://github.com/INSIGNEO/openBF"],
  ["からだの旅（実際の形の脳の中の伝導路）", "HCP1065 Population-Averaged Tractography Atlas（F.-C. Yeh, Nature Communications 2022, CC BY-SA 4.0）の内側毛帯・上視床放線・下小脳脚の流線の平均。Data were provided in part by the Human Connectome Project, WU-Minn Consortium (Principal Investigators: David Van Essen and Kamil Ugurbil; 1U54MH091657) funded by the 16 NIH Institutes and Centers that support the NIH Blueprint for Neuroscience Research; and by the McDonnell Center for Systems Neuroscience at Washington University.", "https://github.com/data-others/atlas/releases/tag/hcp1065"],
  ["神経を切る（残る力・動かしてみるの形）・動きの図鑑（関節と筋の動き）", "MyoSuite の myo_sim（V. Kumar・V. Caggiano ほか, Apache License 2.0）の MyoArm（MoBL-ARMS〈Holzbaur ら 2005〉と MyoHand から）と MyoLeg（Rajagopal ら 2016 から）の筋骨格モデルを MuJoCo で計算", "https://github.com/MyoHub/myo_sim"],
  ["動きの図鑑（描画: 光のにじみ・色の階調・縁のなめらかさ）", "pmndrs/postprocessing（© 2015 Raoul van Rüschen, zlib License）", "https://github.com/pmndrs/postprocessing"],
  ["動きの図鑑（描画: 物の重なり・くぼみの陰り）", "N8AO（N8python, CC0 1.0）", "https://github.com/N8python/n8ao"],
  ["動きの図鑑（つやの映り込みの写真スタジオ）", "Poly Haven「Studio Small 09」（Sergej Majboroda, CC0）を縮めて使用", "https://polyhaven.com/a/studio_small_09"],
  ["心電図（実際の 12誘導の波形）", "PTB-XL, a large publicly available electrocardiography dataset（P. Wagner, N. Strodthoff ほか, Scientific Data 2020, PhysioNet, CC BY 4.0）の 17 の記録", "https://physionet.org/content/ptb-xl/"],
  ["心電図（代表の1拍・計測値）", "PTB-XL+, a comprehensive electrocardiographic feature dataset（N. Strodthoff ほか, Scientific Data 2023, PhysioNet, CC BY 4.0）の GE 12SL の代表の1拍と計測値", "https://physionet.org/content/ptb-xl-plus/"],
  ["心電図（心臓の電気の向き）", "12誘導から電気の向き（ベクトル心電図）を求める Kors の行列（J. A. Kors ほか, Eur Heart J 1990）。値は BRAVEHEART（GitHub BIVectors/BRAVEHEART）の korsmatrix.m で確かめた", "https://github.com/BIVectors/BRAVEHEART"],
  ["3Dモデルの変換方法（参考）", "ashemag/human-atlas（MIT License）", "https://github.com/ashemag/human-atlas"],
  ["臓器の図（心臓の前・前の壁を外した図・四腔断）", "Patrick J. Lynch, medical illustrator（CC BY 2.5）", "https://commons.wikimedia.org/wiki/File:Heart_anterior_exterior_view.jpg"],
  ["臓器の図（心臓の後ろ）", "BruceBlaus / Blausen Medical（CC BY-SA 3.0）", "https://commons.wikimedia.org/wiki/File:Rear_view_of_a_human_heart_*_Vista_posterior_de_un_coraz%C3%B3n_humano.png"],
  ["臓器の図（心臓の弁・心臓の壁と心膜・刺激伝導系・心臓の内面・動脈と静脈の壁・胎児循環・胃の内面と筋層・小腸の絨毛と腸腺・膵臓の腺房と膵島・体循環と肺循環・静脈の壁と静脈弁・咽頭扁桃と舌扁桃・輪状ひだと微絨毛）", "OpenStax College, Anatomy & Physiology（CC BY 3.0）", "https://commons.wikimedia.org/wiki/File:2011_Heart_Valves.jpg"],
  ["臓器の図（肺と気管支）", "Patrick J. Lynch, medical illustrator（CC BY 2.5）", "https://commons.wikimedia.org/wiki/File:Lungs_diagram_detailed.svg"],
  ["臓器の図（肝臓・胆道と膵臓・腎臓から尿道まで・脳の正中断）", "BruceBlaus（CC BY-SA 4.0）", "https://commons.wikimedia.org/wiki/File:Brain_Anatomy_(Sagittal).png"],
  ["臓器の図（腎臓の断面・小腸と大腸・鼻腔と口腔と咽頭の正中断・骨迷路と膜迷路・血液の細胞・膵管と十二指腸乳頭）", "BruceBlaus / Blausen Medical（CC BY 3.0）", "https://commons.wikimedia.org/wiki/File:Blausen_0593_KidneyAnatomy_02.png"],
  ["臓器の図（口を開けた口腔）", "Blausen Medical（CC BY 3.0）", "https://commons.wikimedia.org/wiki/File:Blausen_0653_MouthAnatomy.png"],
  ["臓器の図（消化管の壁の層）", "Goran tek-en（CC BY-SA 4.0）", "https://commons.wikimedia.org/wiki/File:Layers_of_the_GI_Tract_english.svg"],
  ["臓器の図（人体の階層・4つの組織・上皮の種類・疎性結合組織・軟骨組織・緻密骨と骨単位・神経細胞・神経膠細胞）", "OpenStax, Anatomy & Physiology（CC BY 3.0・CC BY 4.0）", "https://commons.wikimedia.org/wiki/File:101_Levels_of_Org_in_Body.jpg"],
  ["臓器の図（動物細胞）", "LadyofHats（Mariana Ruiz）（パブリックドメイン）", "https://commons.wikimedia.org/wiki/File:Animal_cell_structure_en.svg"],
  ["臓器の図（筋組織）", "Riveromonicadaniela（CC BY-SA 4.0）", "https://commons.wikimedia.org/wiki/File:Muscle_Tissue_Cells.png"],
  ["臓器の図（体表からの層と注射）", "Elivan da Silva（CC BY-SA 4.0）", "https://commons.wikimedia.org/wiki/File:Angulos_das_injecoes_pt-BR.svg"],
  ["臓器の図（熱傷の深さ）", "K. Aainsqatsi（CC BY-SA 3.0）", "https://commons.wikimedia.org/wiki/File:Burn_Degree_Diagram.svg"],
  ["臓器の図（原始心筒と心臓ループ・心臓の4つの部屋への分かれ方・胚の折りたたみと原始腸管）", "OpenStax College, Anatomy & Physiology（CC BY 3.0）", "https://commons.wikimedia.org/wiki/File:2037_Embryonic_Development_of_Heart.jpg"],
  ["臓器の図（心房中隔の発生）", "Yahia.Mokhtar（CC BY-SA 4.0）", "https://commons.wikimedia.org/wiki/File:Septum_primum_and_Septum_secundum_-_early_7th_week.jpg"],
  ["臓器の図（原始腸管と憩室・中腸の回転）", "Danowitz M, Solounias N. Edorium J Anat Embryo 2016;3:39–50（CC BY 4.0）", "https://commons.wikimedia.org/wiki/File:Rotation_of_the_midgut_around_the_superior_mesenteric_artery.png"],
  ["臓器の図（肝臓と膵臓の発生）", "Mehta V, Hopson PE, Smadi Y, Patel SB, Horvath K, Mehta DI. Front Pediatr 2022;10:909648（CC BY 4.0）", "https://commons.wikimedia.org/wiki/File:Development_of_the_Pancreas.jpg"],
  ["臓器の図（原始腸間膜と腸の動脈）", "Henry Vandyke Carter『Gray's Anatomy』1918 図985（パブリックドメイン）", "https://commons.wikimedia.org/wiki/File:Gray985.png"],
  ["臓器の図（眼球の水平断）", "Rhcastilhos, Jmarchn（CC BY-SA 3.0）", "https://commons.wikimedia.org/wiki/File:Schematic_diagram_of_the_human_eye_en.svg"],
  ["臓器の図（眼筋）", "Hariadhi（CC BY-SA 4.0）", "https://commons.wikimedia.org/wiki/File:Extraocular_muscles_svg_hariadhi.svg"],
  ["臓器の図（涙器）", "FML, Erin Silversmith（CC BY-SA 2.5）", "https://commons.wikimedia.org/wiki/File:Tear_system.svg"],
  ["臓器の図（外耳・中耳・内耳）", "Lars Chittka, Axel Brockmann（CC BY 2.5）", "https://commons.wikimedia.org/wiki/File:Anatomy_of_the_Human_Ear_blank.svg"],
  ["臓器の図（鼻腔の外側の壁・副鼻腔・耳小骨と内耳・直腸と肛門管）", "Laboratoires Servier, Servier Medical Art（CC BY-SA 3.0）", "https://commons.wikimedia.org/wiki/File:Respiratory_system_-_Nasal_cavity_--_Smart-Servier.png"],
  ["臓器の図（鼻中隔と血管）", "FirstAdmiral（CC BY-SA 3.0 DE）", "https://commons.wikimedia.org/wiki/File:Locus_Kiesselbachii_Shematic_EN.svg"],
  ["臓器の図（蝸牛の断面）", "Oarih, Fred the Oyster（CC BY-SA 3.0）", "https://commons.wikimedia.org/wiki/File:Cochlea-crosssection.svg"],
  ["臓器の図（胃の動脈）", "Mikael Häggström（パブリックドメイン）", "https://commons.wikimedia.org/wiki/File:Stomach_blood_supply.svg"],
  ["臓器の図（上腸間膜動脈と結腸）", "John Charles Boileau Grant『An Atlas of Anatomy』1962（パブリックドメイン）", "https://commons.wikimedia.org/wiki/File:Grant_1962_162.png"],
  ["臓器の図（喉頭）", "Olek Remesz（CC BY-SA 2.5）", "https://commons.wikimedia.org/wiki/File:Larynx_external_en.svg"],
  ["臓器の図（男性の骨盤の正中断）", "R. Dewaele ほか, Bioscope, Université de Genève（CC BY-SA 4.0）", "https://commons.wikimedia.org/wiki/File:Male_genital_system_-_Sagittal_view.svg"],
  ["臓器の図（脊髄の横断面）", "Polarlys（CC BY 2.5）", "https://commons.wikimedia.org/wiki/File:Medulla_spinalis_-_Section_-_English.svg"],
  ["臓器の図（脊髄の伝導路）", "Polarlys, Mikael Häggström（CC BY-SA 3.0）", "https://commons.wikimedia.org/wiki/File:Spinal_cord_tracts_-_English.svg"],
  ["臓器の図（胃の区分・大脳の外側面）", "Henry Vandyke Carter『Gray's Anatomy』の図を SVG にしたもの（Mysid ほか、パブリックドメイン）", "https://commons.wikimedia.org/wiki/File:Gray728.svg"],
  ["用語の下調べ", "Wikidata（CC0）", "https://www.wikidata.org/"],
  ["英語名・ラテン名の基準", "Terminologia Anatomica 2nd ed.（FIPAT, 2019）", "https://fipat.library.dal.ca/TA2"],
  ["英語の発音（作成時に使用）", "Kokoro-82M（Apache License 2.0）", "https://huggingface.co/hexgrad/Kokoro-82M"],
];

export function credits(ctx: AppContext): void {
  ctx.fold(true);
  ctx.hint("");
  ctx.panel.replaceChildren(
    h("h2", {}, "出典・クレジット"),
    h("dl", { class: "credits" }, ...SOURCES.flatMap(([what, text, url]) => [
      h("dt", {}, what),
      h("dd", {}, h("a", { href: url, target: "_blank", rel: "noopener" }, text)),
    ])),
    h("p", { class: "muted" }, "日本語の用語は日本解剖学会『解剖学用語 改訂13版』の表記に合わせています。3Dモデルは BodyParts3D を軽量化・座標変換して使っています（骨・脳などは、4.0 より細かい 3.0 の形を 4.0 の形に重ねて使っています）。BodyParts3D に無い構造は Z-Anatomy の形を BodyParts3D の骨に合わせて変形・軽量化して加えました（筋の付着面も Z-Anatomy から作っています）。この変形した形（models/ の名前が -za で終わるファイル）は CC BY-SA 4.0 です。鼻腔・鼻甲介・鼻道・上顎洞は、NasalSeg の CT の1例のラベル（鼻腔・上顎洞）から形を作り、鼻甲介と鼻道を CT の上で割り出して、CT の骨を BodyParts3D の頭蓋に重ねる形で合わせました。臓器の図の平面図（plates/）は、上の作者のイラストを Wikimedia Commons から取り、背景を切り抜いたもの（四腔断は心尖が下になるよう上下を反転、英語のラベルと引き出し線は消し、図の外の部分は切り出し、胃の区分の図は胃に色を付けた。細胞と組織・発生の図は英語の文字と引き出し線を消し、いくつかは要る絵だけを切り出して並べ直した（発生の図には胎齢を日本語で書き入れた）。図ごとの変えた所は平面図の欄に出しています）で、元の図と同じライセンスです（CC BY-SA の図は CC BY-SA）。心臓の心室の壁は、BodyParts3D で1つの形を右心室・左心室に分けて使っています。学習用であり、診断・治療に使うものではありません。"),
    h("p", {}, h("a", { href: "#/" }, "ホームへ")),
  );
}
