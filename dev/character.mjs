/**
 * Test characters for the dev pages: small rigged people written as real .glb files in the
 * browser (so the whole path is exercised: download, parse, clone, animate), as blob URLs.
 */
import * as THREE from "../vendor/three/three.module.js";
import { GLTFExporter } from "../vendor/three/GLTFExporter.js";
import { mergeGeometries } from "../vendor/three/BufferGeometryUtils.js";

const PARTS = [ // name, parent, joint [x, y, z], box [w, h, d], box centre from the joint, colour
  ["hips", null, [0, 90, 0], [34, 20, 20], [0, 0, 0], 0x3b4a6b],
  ["chest", "hips", [0, 10, 0], [40, 45, 22], [0, 24, 0], 0x8a2f2f],
  ["head", "chest", [0, 50, 0], [24, 26, 24], [0, 13, 0], 0xe0b08a],
  ["nose", "head", [0, 12, 12], [6, 6, 8], [0, 0, 3], 0xd08a60],
  ["armL", "chest", [26, 44, 0], [11, 55, 12], [0, -26, 0], 0x8a2f2f],
  ["armR", "chest", [-26, 44, 0], [11, 55, 12], [0, -26, 0], 0x8a2f2f],
  ["legL", "hips", [9, -8, 0], [14, 82, 16], [0, -41, 0], 0x2b2b33],
  ["legR", "hips", [-9, -8, 0], [14, 82, 16], [0, -41, 0], 0x2b2b33],
];

const swing = (bone, times, angles) => new THREE.QuaternionKeyframeTrack(`${bone}.quaternion`, times,
  angles.flatMap((a) => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), a).toArray()));

/** A person 1.8 m tall in centimetres, looking toward +z. `clips`: "both" | "walk" | "none". */
export async function characterFile({ clips = "both", lights = true } = {}) {
  const bones = {}, geos = [], order = [];
  const root = new THREE.Group();
  const abs = {};
  for (const [name, parent, at, box, off, color] of PARTS) {
    const b = new THREE.Bone();
    b.name = name;
    b.position.set(...at);
    (parent ? bones[parent] : root).add(b);
    abs[name] = new THREE.Vector3(...at).add(parent ? abs[parent] : new THREE.Vector3());
    const g = new THREE.BoxGeometry(...box).translate(...off).translate(...abs[name].toArray());
    const n = g.getAttribute("position").count, c = new THREE.Color(color), col = new Float32Array(n * 3);
    const si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      col.set([c.r, c.g, c.b], i * 3);
      si[i * 4] = order.length;
      sw[i * 4] = 1;
    }
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    g.setAttribute("skinIndex", new THREE.BufferAttribute(si, 4));
    g.setAttribute("skinWeight", new THREE.BufferAttribute(sw, 4));
    geos.push(g);
    bones[name] = b;
    order.push(b);
  }
  const mesh = new THREE.SkinnedMesh(mergeGeometries(geos), new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 1, roughness: 0.4 }));
  root.add(mesh);
  root.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton(order));
  if (lights) root.add(new THREE.PointLight(0xff0000, 50)); // must not reach the 3D view
  const T = [0, 0.25, 0.5, 0.75, 1];
  const walk = new THREE.AnimationClip("Armature|Walk", 1, [
    swing("legL", T, [0, 0.6, 0, -0.6, 0]), swing("legR", T, [0, -0.6, 0, 0.6, 0]),
    swing("armL", T, [0, -0.5, 0, 0.5, 0]), swing("armR", T, [0, 0.5, 0, -0.5, 0]),
    new THREE.VectorKeyframeTrack("hips.position", T, [0, 90, 0, 0, 92, 35, 0, 90, 70, 0, 92, 105, 0, 90, 140]), // really walks away
  ]);
  const idle = new THREE.AnimationClip("Armature|Idle", 2, [swing("chest", [0, 1, 2], [0, 0.05, 0])]);
  const buf = await new GLTFExporter().parseAsync(root, { binary: true, animations: clips === "both" ? [walk, idle] : clips === "walk" ? [walk] : [] });
  return `${URL.createObjectURL(new Blob([buf], { type: "model/gltf-binary" }))}#person.glb`;
}

/** A file that only looks like a model. */
export const brokenFile = () => `${URL.createObjectURL(new Blob(["not a model"]))}#broken.glb`;
