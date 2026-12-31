import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";

/** 模型の部品のファイル（GLB）を読んだもの: 名前 → 形（cm の float に直した位置・法線と、そのままの色など）と、付けてある値 */
export interface Parts<Extras> {
  shapes: Map<string, THREE.BufferGeometry>;
  extras: Extras;
}

const loaded = new Map<string, Promise<Parts<unknown>>>();

/** scripts/raw-mesh.mjs の writeGlb が書いた GLB を読む（同じファイルは1度だけ） */
export function loadParts<Extras>(file: string): Promise<Parts<Extras>> {
  let promise = loaded.get(file);
  if (!promise) {
    promise = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(`${import.meta.env.BASE_URL}${file}`).then((gltf) => ({
      shapes: new Map((gltf.scene.children as THREE.Mesh[]).map((mesh) => {
        const geometry = new THREE.BufferGeometry();
        for (const [name, source] of Object.entries(mesh.geometry.attributes)) {
          if (name !== "position" && name !== "normal") {
            geometry.setAttribute(name, source);
            continue;
          }
          const out = new Float32Array(source.count * 3);
          for (let i = 0; i < source.count; i++) out.set([source.getX(i), source.getY(i), source.getZ(i)], i * 3);
          geometry.setAttribute(name, new THREE.BufferAttribute(out, 3));
        }
        geometry.setIndex(mesh.geometry.index);
        mesh.updateMatrix();
        geometry.applyMatrix4(mesh.matrix);
        return [mesh.name, geometry] as const;
      })),
      extras: gltf.scene.userData as unknown,
    }));
    promise.catch(() => loaded.delete(file));
    loaded.set(file, promise);
  }
  return promise as Promise<Parts<Extras>>;
}
