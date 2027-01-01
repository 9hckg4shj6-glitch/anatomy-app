import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import type { JourneyId } from "../journeys";
import { RECEPTORS_GLB } from "../motion-models/receptors-file";
import type { Molecules } from "./stills";

/** シナプスの場面での 1 nm。受容体どうしの大きさの比は本物と同じ（すき間の幅に合わせて少し小さくしてある） */
const NM = 0.052;
/** シナプスを通る旅 */
const USES: JourneyId[] = ["pain", "light", "reflex"];

let loading: Promise<Molecules> | null = null;

/** シナプスに並べる受容体の形（PDB の実測構造）。読めなければ作り物の形で見せる */
export async function loadMolecules(journey: JourneyId): Promise<Molecules> {
  if (!USES.includes(journey)) return {};
  loading ??= new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(`${import.meta.env.BASE_URL}${RECEPTORS_GLB}`).then((gltf) => {
    const out: Molecules = {};
    gltf.scene.updateMatrixWorld(true);
    gltf.scene.traverse((node) => {
      const mesh = node as THREE.Mesh;
      const name = (mesh.name || mesh.parent?.name) as keyof Molecules;
      if (mesh.isMesh) out[name] = plain(mesh).scale(NM, NM, NM);
    });
    return out;
  }).catch((error) => {
    console.warn("受容体の形を読めませんでした", error);
    loading = null;
    return {};
  });
  return loading;
}

/** 圧縮した頂点（整数）を、ふつうの数に戻す */
function plain(mesh: THREE.Mesh): THREE.BufferGeometry {
  const from = mesh.geometry;
  const geometry = new THREE.BufferGeometry().setIndex(from.getIndex());
  const v = new THREE.Vector3();
  for (const name of ["position", "color"]) {
    const source = from.getAttribute(name);
    const values = new Float32Array(source.count * 3);
    for (let i = 0; i < source.count; i++) {
      v.fromBufferAttribute(source, i);
      if (name === "position") v.applyMatrix4(mesh.matrixWorld);
      v.toArray(values, i * 3);
    }
    geometry.setAttribute(name, new THREE.BufferAttribute(values, 3));
  }
  geometry.computeVertexNormals();
  return geometry;
}
