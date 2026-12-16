/**
 * 3D character models: loads a .glb/.gltf once, and makes as many animated copies of it as there
 * are tokens using it. Used by the 3D view (render/view-tokens.mjs) and by the preview of the
 * "3D model" window (createCharacterPreview).
 *
 * The file itself is never changed: size, turn, height and animations are applied to the copies.
 */
import * as THREE from "../../vendor/three/three.module.js";
import { modelFitScale, footAnchor, chooseClips, removeDrift } from "../core/character.mjs";

let tools = null;
const loaderTools = () => (tools ??= Promise.all([
  import("../../vendor/three/GLTFLoader.js"),
  import("../../vendor/three/SkeletonUtils.js"),
]).then(([loader, skeleton]) => ({ loader: new loader.GLTFLoader(), clone: skeleton.clone })));

/** url -> Promise of a loaded model. A file that fails is forgotten, so it can be tried again. */
const assets = new Map();

/** Load a character file once; everybody asking for the same file shares it. */
export function characterAsset(url) {
  let hit = assets.get(url);
  if (!hit) {
    hit = load(url);
    assets.set(url, hit);
    hit.catch(() => assets.get(url) === hit && assets.delete(url));
  }
  return hit;
}

/** Forget every loaded file (the 3D view closed): the memory goes back to the browser. */
export function forgetCharacters() {
  assets.clear();
}

async function load(url) {
  const { loader, clone } = await loaderTools();
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buffer = await res.arrayBuffer();
  const gltf = await loader.parseAsync(buffer, THREE.LoaderUtils.extractUrlBase(url));
  const scene = gltf.scene ?? gltf.scenes?.[0];
  if (!scene) throw new Error("empty model");

  // Only the body: lights and cameras saved with the file would change the whole 3D view.
  const extra = [];
  const materials = new Map();
  const stats = { bytes: buffer.byteLength, triangles: 0, texture: 0 };
  scene.traverse((o) => {
    if (o.isLight || o.isCamera || o.isLine || o.isPoints || o.isSprite) extra.push(o);
    if (!o.isMesh) return;
    const g = o.geometry;
    stats.triangles += Math.floor((g.index ? g.index.count : g.getAttribute("position")?.count ?? 0) / 3) * (o.isInstancedMesh ? o.count : 1);
    const simple = (m) => {
      if (!materials.has(m)) materials.set(m, matte(m));
      return materials.get(m);
    };
    o.material = Array.isArray(o.material) ? o.material.map(simple) : simple(o.material);
  });
  if (!stats.triangles) throw new Error("empty model");
  for (const o of extra) {
    for (const child of [...o.children]) o.parent?.attach(child);
    o.removeFromParent();
  }
  for (const m of materials.keys()) {
    for (const v of Object.values(m)) if (v?.isTexture) stats.texture = Math.max(stats.texture, v.image?.width ?? 0, v.image?.height ?? 0);
    m.dispose();
  }

  const clips = (gltf.animations ?? []).filter((c) => c.tracks.length && c.duration > 0);
  for (const c of clips) for (const track of c.tracks) if (track.name.endsWith(".position")) removeDrift(track.times, track.values);

  // Measured as it stands: an animated character is posed first, not with its arms spread out.
  const names = clips.map((c) => c.name);
  const chosen = chooseClips(names);
  const pose = clips.find((c) => c.name === (chosen.idle ?? chosen.walk));
  const mixer = pose ? new THREE.AnimationMixer(scene) : null;
  if (mixer) {
    mixer.clipAction(pose).play();
    mixer.setTime(0);
  }
  scene.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(scene);
  mixer?.stopAllAction();
  if (box.isEmpty() || !Number.isFinite(box.min.x + box.max.x + box.min.y + box.max.y)) throw new Error("empty model");
  const size = box.getSize(new THREE.Vector3());
  return {
    scene, clone, clips, names, stats, size,
    anchor: new THREE.Vector3(footAnchor(box.min.x, box.max.x), box.min.y, footAnchor(box.min.z, box.max.z)),
  };
}

/**
 * The same material in the view's plain shading. Files come with metal and roughness made for
 * studio lighting; with nothing to reflect, metal parts would turn black here.
 */
function matte(m) {
  const opts = {
    name: m.name, color: m.color ?? new THREE.Color(0xffffff), map: m.map ?? null, side: m.side, vertexColors: m.vertexColors,
    transparent: m.transparent, opacity: m.opacity, alphaTest: m.alphaTest,
  };
  if (m.isMeshBasicMaterial) return new THREE.MeshBasicMaterial(opts);
  const out = new THREE.MeshLambertMaterial({
    ...opts, emissive: m.emissive ?? new THREE.Color(0), emissiveMap: m.emissiveMap ?? null, emissiveIntensity: m.emissiveIntensity ?? 1,
    normalMap: m.normalMap ?? null, aoMap: m.aoMap ?? null, aoMapIntensity: m.aoMapIntensity ?? 1,
  });
  if (m.normalMap && m.normalScale) out.normalScale.copy(m.normalScale);
  return out;
}

/** First instant of an animation, held: how a character that only knows how to walk stands still. */
function heldPose(clip) {
  const tracks = clip.tracks.map((t) => {
    const size = t.values.length / t.times.length;
    const cubic = t.createInterpolant?.isInterpolantFactoryMethodGLTFCubicSpline; // in-tangent, value, out-tangent
    const values = cubic ? t.values.slice(size / 3, (2 * size) / 3) : t.values.slice(0, size);
    return new t.constructor(t.name, [0], values);
  });
  return new THREE.AnimationClip(`${clip.name} (held)`, 1, tracks);
}

const SWAY = 0.06; // radians a model without a walking animation rocks while it moves

/**
 * One token's copy of a character. `root` goes into the scene with its feet at y = 0, looking
 * toward +z; turn `root` to make it look elsewhere.
 */
export class Character {
  /**
   * @param {object} asset   from characterAsset()
   * @param {object} [options]
   * @param {(m:THREE.Material) => THREE.Material} [options.material]  finishes this copy's own materials
   */
  constructor(asset, { material = (m) => m } = {}) {
    this.asset = asset;
    this.root = new THREE.Group();
    this.fit = new THREE.Group(); // the size, turn and height chosen in the window
    this.object = asset.clone(asset.scene);
    this.holder = new THREE.Group();
    this.holder.position.copy(asset.anchor).negate();
    this.holder.add(this.object);
    this.fit.add(this.holder);
    this.root.add(this.fit);
    this.meshes = [];
    this.own = new Map(); // shared material -> this copy's
    this.object.traverse((o) => {
      if (!o.isMesh) return;
      const mine = (m) => {
        if (!this.own.has(m)) this.own.set(m, material(m.clone()));
        return this.own.get(m);
      };
      o.material = Array.isArray(o.material) ? o.material.map(mine) : mine(o.material);
      o.userData.ownMaterial = o.material;
      o.castShadow = true;
      o.frustumCulled = !o.isSkinnedMesh; // an animated body leaves the box it was measured in
      this.meshes.push(o);
    });
    this.height = 1;
    this.walk = 0; // 0 standing … 1 walking, eased
    this.time = Math.random() * 10; // characters don't move in lockstep
    this.mixer = asset.clips.length ? new THREE.AnimationMixer(this.object) : null;
    this.setClips();
  }

  /** Which animations to use ("" by name, "-" none). */
  setClips(choice = {}) {
    const chosen = chooseClips(this.asset.names, choice);
    if (this.clips && this.clips.idle === chosen.idle && this.clips.walk === chosen.walk) return;
    this.clips = chosen;
    if (!this.mixer) return;
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.object);
    const find = (name) => this.asset.clips.find((c) => c.name === name) ?? null;
    const idle = find(chosen.idle), walk = find(chosen.walk);
    this.idleAction = idle ? this.mixer.clipAction(idle) : walk ? this.mixer.clipAction(heldPose(walk)) : null;
    this.walkAction = walk && walk !== idle ? this.mixer.clipAction(walk) : null;
    for (const a of [this.idleAction, this.walkAction]) {
      if (!a) continue;
      a.play();
      a.time = this.time % a.getClip().duration;
    }
    this.update(0, false);
  }

  /** Size and stand the model. `height` and `footprint` in squares (see modelFitScale). */
  setFit({ height, footprint, scale = 1, yaw = 0, y = 0 }) {
    const s = modelFitScale(this.asset.size, height, footprint, scale);
    this.fit.scale.setScalar(s);
    this.fit.rotation.y = (yaw * Math.PI) / 180;
    this.lift = y;
    this.height = this.asset.size.y * s;
    this.width = Math.max(this.asset.size.x, this.asset.size.z) * s;
    this.fit.position.y = y;
  }

  /** The top of the head above the feet's ground, in squares. */
  get top() {
    return Math.max(0.1, (this.lift ?? 0) + this.height);
  }

  update(dt, moving) {
    this.walk += ((moving ? 1 : 0) - this.walk) * (1 - Math.exp(-dt * 10));
    if (this.walk < 0.002 && !moving) this.walk = 0;
    this.time += dt;
    this.idleAction?.setEffectiveWeight(this.walkAction ? 1 - this.walk : 1);
    this.walkAction?.setEffectiveWeight(this.walk);
    this.mixer?.update(dt);
    // Nothing in the file to walk with: rock along like a miniature being moved by hand.
    const sway = this.walkAction ? 0 : this.walk;
    this.root.rotation.z = sway * SWAY * Math.sin(this.time * 9);
    this.fit.position.y = (this.lift ?? 0) + sway * 0.05 * Math.abs(Math.sin(this.time * 9));
  }

  /** Half see-through (a hidden token the GM sees as a ghost), or solid again at 1. */
  setOpacity(opacity) {
    for (const [shared, m] of this.own) {
      const transparent = shared.transparent || opacity < 1;
      m.opacity = shared.opacity * opacity;
      if (m.transparent !== transparent) {
        m.transparent = transparent;
        m.needsUpdate = true;
      }
    }
    for (const o of this.meshes) o.castShadow = opacity >= 1;
  }

  /** Draw the whole body with one material (a silhouette), or with its own again (null). */
  setSilhouette(material) {
    for (const o of this.meshes) o.material = material ?? o.userData.ownMaterial;
  }

  /** This copy's materials and bones; shapes and pictures belong to the shared file. */
  dispose() {
    this.root.removeFromParent();
    this.mixer?.stopAllAction();
    this.mixer?.uncacheRoot(this.object);
    for (const m of this.own.values()) m.dispose();
    for (const o of this.meshes) if (o.isSkinnedMesh) o.skeleton?.dispose();
  }
}

/**
 * Dark body with a glowing edge: a character only felt through a special sense (tremorsense,
 * blindsight...), like Foundry's detection filter.
 */
export function silhouetteMaterial() {
  const m = new THREE.MeshLambertMaterial({ color: 0x000000, emissive: 0x000000, transparent: true, opacity: 0.9, side: THREE.DoubleSide });
  m.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace("#include <opaque_fragment>", `
      float f3dRim = pow(1.0 - abs(dot(normalize(normal), normalize(vViewPosition))), 1.6);
      outgoingLight = mix(vec3(0.012), vec3(0.75, 0.05, 1.0), clamp(f3dRim * 1.3, 0.0, 1.0));
      #include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => "f3d-silhouette";
  return m;
}

/**
 * The little stage of the "3D model" window: the character on one square of floor, with an arrow
 * showing where its front should point. Drag sideways to look around it.
 * @param {HTMLCanvasElement} canvas
 */
export function createCharacterPreview(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(2, globalThis.devicePixelRatio || 1));
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x555566, 2.2));
  const sun = new THREE.DirectionalLight(0xffffff, 1.8);
  sun.position.set(1.5, 3, 2.5);
  scene.add(sun);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: 0x6b6a75, side: THREE.DoubleSide }));
  const edge = new THREE.LineSegments(new THREE.EdgesGeometry(floor.geometry), new THREE.LineBasicMaterial({ color: 0xbdb8c8 }));
  const shape = new THREE.Shape([[-0.05, 0], [0.05, 0], [0.05, 0.12], [0.13, 0.12], [0, 0.28], [-0.13, 0.12], [-0.05, 0.12]].map(([x, y]) => new THREE.Vector2(x, y)));
  const arrow = new THREE.Mesh(new THREE.ShapeGeometry(shape).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xee9b3a, side: THREE.DoubleSide }));
  const stage = new THREE.Group();
  stage.add(floor, edge, arrow);
  scene.add(stage);
  const camera = new THREE.PerspectiveCamera(28, 1, 0.05, 200);

  let character = null, params = {}, walking = false, angle = 0.6, drag = null, last = performance.now();
  const layout = () => {
    const foot = params.footprint ?? 1;
    floor.scale.set(foot, 1, foot);
    edge.scale.set(foot, 1, foot);
    arrow.position.set(0, 0.002, foot / 2 + 0.04);
    arrow.scale.setScalar(foot);
  };
  const draw = (now) => {
    const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
    last = now;
    const w = canvas.clientWidth || 260, h = canvas.clientHeight || 260;
    if (canvas.width !== Math.floor(w * renderer.getPixelRatio()) || canvas.height !== Math.floor(h * renderer.getPixelRatio())) renderer.setSize(w, h, false);
    character?.update(dt, walking);
    const foot = params.footprint ?? 1;
    const top = Math.max(params.height ?? 1, character?.top ?? 0);
    const bottom = Math.min(0, character?.lift ?? 0);
    // a ball around the body and the floor with its arrow
    const radius = Math.hypot((top - bottom) / 2, Math.max(foot * 0.8, (character?.width ?? 0) / 2));
    const dist = radius / Math.sin((camera.fov * Math.PI) / 360);
    const mid = (top + bottom) / 2;
    camera.aspect = w / h;
    camera.position.set(Math.sin(angle) * dist * 0.95, mid + dist * 0.32, Math.cos(angle) * dist * 0.95);
    camera.lookAt(0, mid, 0);
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);
  };
  const down = (ev) => {
    drag = ev.clientX;
    canvas.setPointerCapture?.(ev.pointerId);
  };
  const move = (ev) => {
    if (drag === null) return;
    angle -= (ev.clientX - drag) * 0.012;
    drag = ev.clientX;
  };
  const up = () => (drag = null);
  canvas.addEventListener("pointerdown", down);
  canvas.addEventListener("pointermove", move);
  canvas.addEventListener("pointerup", up);
  canvas.addEventListener("pointercancel", up);
  layout();
  renderer.setAnimationLoop(draw);

  return {
    get character() {
      return character;
    },
    /** Show a loaded model (null: empty stage). */
    show(asset) {
      character?.dispose();
      character = asset ? new Character(asset) : null;
      if (character) {
        scene.add(character.root);
        this.set(params);
      }
    },
    /** Size, turn, height and animations, as the window has them now. */
    set(next) {
      params = { ...params, ...next };
      layout();
      character?.setFit({ height: 1, footprint: 1, ...params });
      character?.setClips(params);
    },
    setWalking(on) {
      walking = !!on;
    },
    dispose() {
      renderer.setAnimationLoop(null);
      character?.dispose();
      for (const o of [floor, edge, arrow]) {
        o.geometry.dispose();
        o.material.dispose();
      }
      renderer.dispose();
      renderer.forceContextLoss?.();
    },
  };
}
