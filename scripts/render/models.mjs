/**
 * Simple 3D props for tiles: built-in low-poly models (trees, rocks, furniture, a car...) and
 * custom glTF/GLB files. A tile with `flags.foundry-3d-view.model` is drawn as this model instead
 * of a flat image, filling the tile's footprint and following its rotation.
 *
 * Every built-in model fits a 1×1 footprint (x and z in [-0.5, 0.5]) with its base at y = 0;
 * heights are in grid squares at that size.
 */
import * as THREE from "../../vendor/three/three.module.js";

const mat = (color, extra = {}) => new THREE.MeshLambertMaterial({ color, flatShading: true, ...extra });
const C = {
  bark: 0x6b4423, leaf: 0x3f8f3a, leafDark: 0x2f6e2c, pine: 0x2d6b45, stone: 0x8b8b88, stoneDark: 0x6f6f6b,
  wood: 0x9c6b3c, woodDark: 0x6e4a28, metal: 0x55595e, red: 0xb33a2e, glass: 0x8fb8d8, tire: 0x222222, lamp: 0xffe9a8,
  deadBark: 0x5a4636, grass: 0x6f9a3a, grassDark: 0x4f7a2a, petal1: 0xe8d44d, petal2: 0xd96aa6, petal3: 0xf2f2f2,
  cap: 0xb8432f, stem: 0xe8dcc0, crystal: 0x7fd3ff, canvas: 0xd8c9a3, marble: 0xd9d6cf, gold: 0xd4a73a,
  bone: 0xe6dcc4, fire: 0xff8a2a, ember: 0xffd24a, cloth: 0x7a2330, bookA: 0x6b2f2a, bookB: 0x2f4b6b, bookC: 0x3f6b32, sheet: 0xe9e4d8,
};

function mesh(geo, material, { x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0 } = {}) {
  const m = new THREE.Mesh(geo, material);
  m.position.set(x, y, z);
  m.rotation.set(rx, ry, rz);
  return m;
}

/** Deterministic pseudo-random deformation so rocks look natural but stable. */
function jitter(geo, amount, seed = 1) {
  const p = geo.attributes.position;
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647) - 0.5;
  for (let i = 0; i < p.count; i++) p.setXYZ(i, p.getX(i) * (1 + rnd() * amount), p.getY(i) * (1 + rnd() * amount), p.getZ(i) * (1 + rnd() * amount));
  geo.computeVertexNormals();
  return geo;
}

export const BUILTIN_MODELS = Object.freeze({
  tree() {
    const g = new THREE.Group();
    g.add(mesh(new THREE.CylinderGeometry(0.06, 0.09, 0.7, 7), mat(C.bark), { y: 0.35 }));
    g.add(mesh(new THREE.IcosahedronGeometry(0.42, 0), mat(C.leaf), { y: 0.95 }));
    g.add(mesh(new THREE.IcosahedronGeometry(0.3, 0), mat(C.leafDark), { x: 0.16, y: 1.25, z: -0.08 }));
    g.add(mesh(new THREE.IcosahedronGeometry(0.26, 0), mat(C.leaf), { x: -0.18, y: 1.15, z: 0.12 }));
    return g;
  },
  pine() {
    const g = new THREE.Group();
    g.add(mesh(new THREE.CylinderGeometry(0.05, 0.07, 0.45, 6), mat(C.bark), { y: 0.22 }));
    [[0.45, 0.6, 0.55], [0.36, 0.55, 0.95], [0.25, 0.5, 1.3]].forEach(([r, h, y]) =>
      g.add(mesh(new THREE.ConeGeometry(r, h, 8), mat(C.pine), { y })));
    return g;
  },
  bush() {
    const g = new THREE.Group();
    [[0, 0.22, 0, 0.3], [0.2, 0.18, 0.12, 0.22], [-0.18, 0.17, -0.1, 0.22]].forEach(([x, y, z, r]) =>
      g.add(mesh(new THREE.IcosahedronGeometry(r, 0), mat(C.leaf), { x, y, z })));
    return g;
  },
  rock() {
    const g = new THREE.Group();
    g.add(mesh(jitter(new THREE.DodecahedronGeometry(0.4, 0), 0.35, 7), mat(C.stone), { y: 0.25 }));
    g.add(mesh(jitter(new THREE.DodecahedronGeometry(0.18, 0), 0.4, 3), mat(C.stoneDark), { x: 0.3, y: 0.1, z: 0.22 }));
    return g;
  },
  crate() {
    const g = new THREE.Group();
    g.add(mesh(new THREE.BoxGeometry(0.75, 0.75, 0.75), mat(C.wood), { y: 0.375 }));
    for (const y of [0.04, 0.71]) g.add(mesh(new THREE.BoxGeometry(0.78, 0.08, 0.78), mat(C.woodDark), { y }));
    return g;
  },
  barrel() {
    const g = new THREE.Group();
    g.add(mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.8, 12), mat(C.wood), { y: 0.4 }));
    for (const y of [0.15, 0.65]) g.add(mesh(new THREE.CylinderGeometry(0.315, 0.315, 0.06, 12), mat(C.metal), { y }));
    return g;
  },
  table() {
    const g = new THREE.Group();
    g.add(mesh(new THREE.BoxGeometry(0.95, 0.08, 0.95), mat(C.wood), { y: 0.62 }));
    for (const x of [-0.4, 0.4]) for (const z of [-0.4, 0.4]) g.add(mesh(new THREE.BoxGeometry(0.07, 0.6, 0.07), mat(C.woodDark), { x, y: 0.3, z }));
    return g;
  },
  chair() {
    const g = new THREE.Group();
    g.add(mesh(new THREE.BoxGeometry(0.5, 0.06, 0.5), mat(C.wood), { y: 0.42 }));
    g.add(mesh(new THREE.BoxGeometry(0.5, 0.5, 0.06), mat(C.wood), { y: 0.7, z: -0.22 }));
    for (const x of [-0.21, 0.21]) for (const z of [-0.21, 0.21]) g.add(mesh(new THREE.BoxGeometry(0.05, 0.42, 0.05), mat(C.woodDark), { x, y: 0.21, z }));
    return g;
  },
  bench() {
    const g = new THREE.Group();
    g.add(mesh(new THREE.BoxGeometry(0.98, 0.07, 0.35), mat(C.wood), { y: 0.4 }));
    for (const x of [-0.4, 0.4]) g.add(mesh(new THREE.BoxGeometry(0.07, 0.4, 0.3), mat(C.woodDark), { x, y: 0.2 }));
    return g;
  },
  car() {
    // Long axis along z: give the tile a 1×2 (or 2×4) footprint.
    const g = new THREE.Group();
    g.add(mesh(new THREE.BoxGeometry(0.8, 0.28, 0.95), mat(C.red), { y: 0.3 }));
    g.add(mesh(new THREE.BoxGeometry(0.7, 0.24, 0.5), mat(C.glass), { y: 0.56, z: -0.05 }));
    for (const x of [-0.4, 0.4]) for (const z of [-0.3, 0.3]) {
      g.add(mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.1, 12), mat(C.tire), { x, y: 0.13, z, rz: Math.PI / 2 }));
    }
    return g;
  },
  pillar() {
    const g = new THREE.Group();
    g.add(mesh(new THREE.BoxGeometry(0.7, 0.12, 0.7), mat(C.stoneDark), { y: 0.06 }));
    g.add(mesh(new THREE.CylinderGeometry(0.24, 0.27, 1.7, 10), mat(C.stone), { y: 0.97 }));
    g.add(mesh(new THREE.BoxGeometry(0.62, 0.12, 0.62), mat(C.stoneDark), { y: 1.88 }));
    return g;
  },
  lamppost() {
    const g = new THREE.Group();
    g.add(mesh(new THREE.CylinderGeometry(0.04, 0.06, 1.6, 8), mat(C.metal), { y: 0.8 }));
    g.add(mesh(new THREE.BoxGeometry(0.22, 0.26, 0.22), mat(C.lamp, { emissive: 0x9a7a2a }), { y: 1.72 }));
    return g;
  },
  deadtree() {
    const g = new THREE.Group();
    g.add(mesh(new THREE.CylinderGeometry(0.05, 0.1, 1.1, 6), mat(C.deadBark), { y: 0.55 }));
    for (const [y, a, l] of [[0.7, 0.7, 0.45], [0.9, -0.9, 0.38], [1.05, 0.3, 0.3]]) {
      g.add(mesh(new THREE.CylinderGeometry(0.02, 0.04, l, 5), mat(C.deadBark), { x: Math.sin(a) * l * 0.4, y: y + 0.1, z: Math.cos(a) * l * 0.2, rz: -a * 0.9 }));
    }
    return g;
  },
  stump() {
    const g = new THREE.Group();
    g.add(mesh(new THREE.CylinderGeometry(0.22, 0.28, 0.22, 9), mat(C.bark), { y: 0.11 }));
    g.add(mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.02, 9), mat(C.wood), { y: 0.23 }));
    return g;
  },
  log() {
    const g = new THREE.Group();
    g.add(mesh(new THREE.CylinderGeometry(0.15, 0.17, 0.9, 9), mat(C.bark), { y: 0.16, rz: Math.PI / 2, ry: 0.3 }));
    return g;
  },
  flowers() {
    const g = new THREE.Group();
    const colors = [C.petal1, C.petal2, C.petal3];
    for (let i = 0; i < 9; i++) {
      const a = i * 2.4, r = 0.12 + (i % 3) * 0.1;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      g.add(mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.22, 4), mat(C.grassDark), { x, y: 0.11, z }));
      g.add(mesh(new THREE.IcosahedronGeometry(0.05, 0), mat(colors[i % 3]), { x, y: 0.24, z }));
    }
    return g;
  },
  grass() {
    const g = new THREE.Group();
    for (let i = 0; i < 14; i++) {
      const a = i * 2.1, r = (i % 4) * 0.1;
      g.add(mesh(new THREE.ConeGeometry(0.04, 0.35 + (i % 3) * 0.1, 3), mat(i % 2 ? C.grass : C.grassDark), { x: Math.cos(a) * r, y: 0.2, z: Math.sin(a) * r, rz: Math.sin(i) * 0.25 }));
    }
    return g;
  },
  boulders() {
    const g = new THREE.Group();
    g.add(mesh(jitter(new THREE.DodecahedronGeometry(0.3, 0), 0.3, 7), mat(C.stone), { x: -0.1, y: 0.22, z: 0.05 }));
    g.add(mesh(jitter(new THREE.DodecahedronGeometry(0.2, 0), 0.35, 11), mat(C.stoneDark), { x: 0.25, y: 0.14, z: -0.15 }));
    g.add(mesh(jitter(new THREE.DodecahedronGeometry(0.13, 0), 0.35, 19), mat(C.stone), { x: 0.2, y: 0.09, z: 0.25 }));
    return g;
  },
  mushrooms() {
    const g = new THREE.Group();
    for (const [x, z, s] of [[0, 0, 1], [0.2, 0.12, 0.7], [-0.17, 0.15, 0.6], [0.06, -0.2, 0.5]]) {
      g.add(mesh(new THREE.CylinderGeometry(0.03 * s, 0.04 * s, 0.18 * s, 6), mat(C.stem), { x, y: 0.09 * s, z }));
      g.add(mesh(new THREE.SphereGeometry(0.11 * s, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2), mat(C.cap), { x, y: 0.17 * s, z }));
    }
    return g;
  },
  crystals() {
    const g = new THREE.Group();
    const m = mat(C.crystal, { emissive: 0x1d5a7a, transparent: true, opacity: 0.9 });
    for (const [x, z, h, rz, rx] of [[0, 0, 0.6, 0, 0], [0.14, 0.08, 0.4, -0.35, 0.1], [-0.14, 0.05, 0.35, 0.4, -0.1], [0.04, -0.15, 0.3, 0.15, 0.4]]) {
      g.add(mesh(new THREE.ConeGeometry(0.07, h, 5), m, { x, y: h / 2, z, rz, rx }));
    }
    return g;
  },
  fence() {
    const g = new THREE.Group();
    for (const x of [-0.42, 0, 0.42]) g.add(mesh(new THREE.BoxGeometry(0.07, 0.55, 0.07), mat(C.woodDark), { x, y: 0.27 }));
    for (const y of [0.2, 0.42]) g.add(mesh(new THREE.BoxGeometry(0.98, 0.06, 0.04), mat(C.wood), { y }));
    return g;
  },
  well() {
    const g = new THREE.Group();
    g.add(mesh(new THREE.CylinderGeometry(0.38, 0.4, 0.4, 12, 1, true), mat(C.stone, { side: THREE.DoubleSide }), { y: 0.2 }));
    g.add(mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.02, 12), mat(0x1d2a33), { y: 0.3 }));
    for (const x of [-0.36, 0.36]) g.add(mesh(new THREE.BoxGeometry(0.06, 0.8, 0.06), mat(C.woodDark), { x, y: 0.6 }));
    g.add(mesh(new THREE.ConeGeometry(0.5, 0.3, 4), mat(C.woodDark), { y: 1.12, ry: Math.PI / 4 }));
    g.add(mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.72, 6), mat(C.wood), { y: 0.86, rz: Math.PI / 2 }));
    return g;
  },
  tent() {
    const g = new THREE.Group();
    const geo = new THREE.ConeGeometry(0.62, 0.85, 4, 1, true);
    g.add(mesh(geo, mat(C.canvas, { side: THREE.DoubleSide }), { y: 0.42, ry: Math.PI / 4 }));
    g.add(mesh(new THREE.PlaneGeometry(0.26, 0.42), mat(0x2a2016, { side: THREE.DoubleSide }), { y: 0.21, z: 0.32, rx: -0.6 }));
    return g;
  },
  statue() {
    const g = new THREE.Group();
    const m = mat(C.marble);
    g.add(mesh(new THREE.BoxGeometry(0.55, 0.3, 0.55), mat(C.stoneDark), { y: 0.15 }));
    g.add(mesh(new THREE.CylinderGeometry(0.13, 0.17, 0.6, 8), m, { y: 0.6 }));
    g.add(mesh(new THREE.SphereGeometry(0.11, 10, 8), m, { y: 1.0 }));
    g.add(mesh(new THREE.BoxGeometry(0.42, 0.08, 0.1), m, { y: 0.8 }));
    return g;
  },
  altar() {
    const g = new THREE.Group();
    g.add(mesh(new THREE.BoxGeometry(0.9, 0.12, 0.6), mat(C.stoneDark), { y: 0.06 }));
    g.add(mesh(new THREE.BoxGeometry(0.75, 0.42, 0.45), mat(C.stone), { y: 0.33 }));
    g.add(mesh(new THREE.BoxGeometry(0.85, 0.06, 0.55), mat(C.marble), { y: 0.57 }));
    g.add(mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.12, 6), mat(C.stem, { emissive: 0x553311 }), { x: 0.3, y: 0.66 }));
    return g;
  },
  gravestone() {
    const g = new THREE.Group();
    g.add(mesh(new THREE.BoxGeometry(0.42, 0.55, 0.1), mat(C.stone), { y: 0.27 }));
    g.add(mesh(new THREE.CylinderGeometry(0.21, 0.21, 0.1, 12, 1, false, 0, Math.PI), mat(C.stone), { y: 0.55, rx: Math.PI / 2, rz: Math.PI / 2 }));
    g.add(mesh(new THREE.BoxGeometry(0.5, 0.05, 0.75), mat(C.grassDark), { y: 0.025, z: 0.32 }));
    return g;
  },
  chest() {
    const g = new THREE.Group();
    g.add(mesh(new THREE.BoxGeometry(0.62, 0.3, 0.4), mat(C.wood), { y: 0.15 }));
    g.add(mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.62, 10, 1, false, 0, Math.PI), mat(C.woodDark), { y: 0.3, rz: Math.PI / 2 }));
    for (const x of [-0.22, 0.22]) g.add(mesh(new THREE.BoxGeometry(0.05, 0.52, 0.42), mat(C.metal), { x, y: 0.27 }));
    g.add(mesh(new THREE.BoxGeometry(0.08, 0.1, 0.04), mat(C.gold), { y: 0.3, z: 0.21 }));
    return g;
  },
  bookshelf() {
    const g = new THREE.Group();
    g.add(mesh(new THREE.BoxGeometry(0.9, 1.6, 0.32), mat(C.woodDark), { y: 0.8, z: -0.3 }));
    const books = [C.bookA, C.bookB, C.bookC, C.red, C.bookB];
    for (let shelf = 0; shelf < 4; shelf++) {
      for (let i = 0; i < 7; i++) {
        const h = 0.22 + ((i * 7 + shelf * 3) % 4) * 0.03;
        g.add(mesh(new THREE.BoxGeometry(0.09, h, 0.24), mat(books[(i + shelf) % books.length]), { x: -0.36 + i * 0.12, y: 0.12 + shelf * 0.38 + h / 2, z: -0.16 }));
      }
    }
    return g;
  },
  bed() {
    const g = new THREE.Group();
    g.add(mesh(new THREE.BoxGeometry(0.6, 0.25, 0.95), mat(C.wood), { y: 0.13 }));
    g.add(mesh(new THREE.BoxGeometry(0.56, 0.1, 0.9), mat(C.sheet), { y: 0.3 }));
    g.add(mesh(new THREE.BoxGeometry(0.56, 0.06, 0.55), mat(C.cloth), { y: 0.36, z: 0.18 }));
    g.add(mesh(new THREE.BoxGeometry(0.4, 0.08, 0.2), mat(0xffffff), { y: 0.38, z: -0.32 }));
    g.add(mesh(new THREE.BoxGeometry(0.62, 0.5, 0.06), mat(C.woodDark), { y: 0.25, z: -0.48 }));
    return g;
  },
  banner() {
    const g = new THREE.Group();
    g.add(mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.7, 6), mat(C.woodDark), { y: 0.85 }));
    g.add(mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.55, 6), mat(C.woodDark), { x: 0.27, y: 1.62, rz: Math.PI / 2 }));
    g.add(mesh(new THREE.PlaneGeometry(0.5, 0.8), mat(C.cloth, { side: THREE.DoubleSide }), { x: 0.27, y: 1.2 }));
    g.add(mesh(new THREE.CircleGeometry(0.1, 12), mat(C.gold, { side: THREE.DoubleSide }), { x: 0.27, y: 1.25, z: 0.01 }));
    return g;
  },
  bones() {
    const g = new THREE.Group();
    const m = mat(C.bone);
    g.add(mesh(new THREE.SphereGeometry(0.1, 8, 6), m, { y: 0.09 }));
    for (const [x, z, r] of [[0.18, 0.1, 0.4], [-0.15, 0.15, -0.8], [0.05, -0.2, 1.4], [-0.2, -0.1, 0.2]]) {
      g.add(mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.3, 5), m, { x, y: 0.03, z, rz: Math.PI / 2, ry: r }));
    }
    return g;
  },
  campfire() {
    const g = new THREE.Group();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      g.add(mesh(jitter(new THREE.DodecahedronGeometry(0.07, 0), 0.3, i + 3), mat(C.stoneDark), { x: Math.cos(a) * 0.28, y: 0.05, z: Math.sin(a) * 0.28 }));
    }
    for (const a of [0, Math.PI / 3, (2 * Math.PI) / 3]) g.add(mesh(new THREE.CylinderGeometry(0.03, 0.035, 0.42, 5), mat(C.bark), { y: 0.06, rz: Math.PI / 2, ry: a }));
    g.add(mesh(new THREE.ConeGeometry(0.13, 0.36, 6), mat(C.fire, { emissive: 0xcc4400, transparent: true, opacity: 0.92 }), { y: 0.25 }));
    g.add(mesh(new THREE.ConeGeometry(0.07, 0.24, 6), mat(C.ember, { emissive: 0xffaa00 }), { y: 0.22 }));
    return g;
  },
  torch() {
    const g = new THREE.Group();
    g.add(mesh(new THREE.CylinderGeometry(0.12, 0.16, 0.1, 8), mat(C.metal), { y: 0.05 }));
    g.add(mesh(new THREE.CylinderGeometry(0.03, 0.04, 1.2, 6), mat(C.woodDark), { y: 0.65 }));
    g.add(mesh(new THREE.CylinderGeometry(0.08, 0.05, 0.12, 8), mat(C.metal), { y: 1.28 }));
    g.add(mesh(new THREE.ConeGeometry(0.07, 0.22, 6), mat(C.fire, { emissive: 0xcc5500 }), { y: 1.44 }));
    return g;
  },
});

export const BUILTIN_MODEL_IDS = Object.freeze(Object.keys(BUILTIN_MODELS));

/** Nature props: placed with a random turn and size so a forest doesn't look copy-pasted. */
export const NATURE_MODELS = Object.freeze(["tree", "pine", "bush", "rock", "deadtree", "stump", "log", "flowers", "grass", "boulders", "mushrooms", "crystals", "bones"]);

/**
 * Props that give light: placing one also creates a Foundry light here (radii in squares).
 * Colours are warm flame tones; the animation makes them flicker in 2D and 3D.
 */
export const MODEL_LIGHTS = Object.freeze({
  campfire: { dim: 6, bright: 3, color: "#ff9b3d", animation: "torch" },
  torch: { dim: 4, bright: 2, color: "#ffb35c", animation: "torch" },
  lamppost: { dim: 5, bright: 2.5, color: "#ffe2a8", animation: null },
});

/** Is the model value a custom glTF/GLB path (rather than a built-in id)? */
export function isCustomModel(value) {
  return typeof value === "string" && /\.(glb|gltf)(\?|$)/i.test(value);
}

/**
 * Scale a loaded model so its footprint fits 1×1 (centred, base at y = 0); the height keeps the
 * model's proportions.
 */
export function normalizeModel(object) {
  const box = new THREE.Box3().setFromObject(object);
  const size = box.getSize(new THREE.Vector3());
  const s = 1 / Math.max(size.x, size.z, 1e-6);
  const wrapper = new THREE.Group();
  object.position.set(-(box.min.x + size.x / 2), -box.min.y, -(box.min.z + size.z / 2));
  wrapper.add(object);
  wrapper.scale.setScalar(s);
  const out = new THREE.Group();
  out.add(wrapper);
  return out;
}

let gltfLoader = null;
/** Load a custom .glb/.gltf (cached by the caller). */
export async function loadCustomModel(url) {
  if (!gltfLoader) {
    const { GLTFLoader } = await import("../../vendor/three/GLTFLoader.js");
    gltfLoader = new GLTFLoader();
  }
  const gltf = await gltfLoader.loadAsync(url);
  return normalizeModel(gltf.scene);
}

/** Built-in model by id (a fresh copy), or null. */
export function createBuiltinModel(id) {
  return BUILTIN_MODELS[id] ? BUILTIN_MODELS[id]() : null;
}

let thumbCache = null;
/** Small previews (data URLs) of every built-in model, for the asset panel. Rendered once. */
export function modelThumbnails(size = 96) {
  if (thumbCache) return thumbCache;
  thumbCache = {};
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  } catch {
    return thumbCache;
  }
  renderer.setSize(size, size, false);
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x444444, 2.2));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6);
  sun.position.set(2, 3, 2);
  scene.add(sun);
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 50);
  for (const id of BUILTIN_MODEL_IDS) {
    const obj = createBuiltinModel(id);
    scene.add(obj);
    const box = new THREE.Box3().setFromObject(obj);
    const c = box.getCenter(new THREE.Vector3()), s = box.getSize(new THREE.Vector3());
    const d = Math.max(s.x, s.y, s.z) * 2.3 + 0.4;
    camera.position.set(c.x + d * 0.7, c.y + d * 0.55, c.z + d * 0.7);
    camera.lookAt(c);
    renderer.render(scene, camera);
    thumbCache[id] = renderer.domElement.toDataURL();
    scene.remove(obj);
    obj.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); [].concat(o.material).forEach((m) => m.dispose()); } });
  }
  renderer.dispose();
  renderer.forceContextLoss?.();
  return thumbCache;
}

/** Export every built-in model as a binary glTF (Uint8Array per id). */
export async function exportBuiltinModels() {
  const { GLTFExporter } = await import("../../vendor/three/GLTFExporter.js");
  const exporter = new GLTFExporter();
  const out = {};
  for (const id of BUILTIN_MODEL_IDS) {
    const obj = createBuiltinModel(id);
    obj.name = id;
    const buf = await exporter.parseAsync(obj, { binary: true });
    out[id] = new Uint8Array(buf);
  }
  return out;
}
