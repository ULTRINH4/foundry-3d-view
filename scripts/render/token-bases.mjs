/**
 * Token bases: the pedestal under a standee. Every style is built for a radius of 0.45 (scaled to
 * the token's footprint) with its top at `userData.top` (the standee stands there). Plain
 * materials; the view wraps them for fog and light. Also used for the picker's thumbnails.
 */
import * as THREE from "../../vendor/three/three.module.js";
import { drawLibraryTexture } from "./texture-library.mjs";
import { TOKEN_BASES } from "../core/library.mjs";
import { mergeGeometries } from "../../vendor/three/BufferGeometryUtils.js";

const lambert = (o) => new THREE.MeshLambertMaterial({ transparent: true, ...o });

function libraryTexture(src, repeat = 1) {
  const t = drawLibraryTexture(src);
  if (!t) return {};
  const map = new THREE.CanvasTexture(t.color);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(repeat, repeat);
  let normalMap = null;
  if (t.normal) {
    normalMap = new THREE.CanvasTexture(t.normal);
    normalMap.wrapS = normalMap.wrapT = THREE.RepeatWrapping;
    normalMap.repeat.set(repeat, repeat);
  }
  return { map, normalMap };
}

function mesh(geo, mat, y = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.y = y;
  return m;
}

/** A thin ring on the top edge in the token's colour (skipped for "neutral"). */
function rim(color, r = 0.435, y = 0.08, tube = 0.012, sides = 48) {
  if (color === null || color === undefined) return null;
  const m = mesh(new THREE.TorusGeometry(r, tube, 6, sides), lambert({ color }), y);
  m.rotation.x = Math.PI / 2;
  return m;
}

/** Glowing rune circle (canvas), for the "runes" base. */
function runeTexture(color) {
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const g = c.getContext("2d");
  const col = `#${new THREE.Color(color).getHexString()}`;
  g.translate(128, 128);
  g.strokeStyle = col;
  g.shadowColor = col;
  g.shadowBlur = 12;
  g.lineWidth = 6;
  g.beginPath();
  g.arc(0, 0, 118, 0, Math.PI * 2);
  g.stroke();
  g.lineWidth = 3;
  g.beginPath();
  g.arc(0, 0, 92, 0, Math.PI * 2);
  g.stroke();
  // runes between the circles
  g.lineWidth = 3;
  for (let i = 0; i < 12; i++) {
    g.save();
    g.rotate((i / 12) * Math.PI * 2);
    g.beginPath();
    const k = i % 3;
    if (k === 0) { g.moveTo(-6, -112); g.lineTo(6, -98); g.moveTo(6, -112); g.lineTo(-6, -98); }
    else if (k === 1) { g.moveTo(0, -112); g.lineTo(0, -97); g.moveTo(-6, -105); g.lineTo(6, -105); }
    else { g.arc(0, -105, 6, 0, Math.PI * 2); }
    g.stroke();
    g.restore();
  }
  // inner star
  g.lineWidth = 2;
  g.beginPath();
  for (let i = 0; i <= 5; i++) {
    const a = (i * 4 * Math.PI) / 5 - Math.PI / 2;
    const fn = i ? "lineTo" : "moveTo";
    g[fn](Math.cos(a) * 88, Math.sin(a) * 88);
  }
  g.stroke();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/**
 * Build a base.
 * @param {string} style       one of TOKEN_BASES, or "custom"
 * @param {object} [o]
 * @param {number|null} [o.color]       accent colour (null = the style's own, no accent)
 * @param {THREE.Texture} [o.map]       custom image (top of the base)
 * @param {number} [o.sideColor]        custom image base: colour of the sides
 * @param {THREE.Object3D} [o.model]    custom 3D base (normalized to a 1×1 footprint)
 * @returns {THREE.Group} with userData.top (height of the top surface) and userData.spin (meshes to turn)
 */
export function buildBase(style, { color = null, map = null, sideColor = 0x2b2b30, model = null } = {}) {
  const root = new THREE.Group();
  const add = (o) => o && root.add(o);
  let top = 0.08;
  const spin = [];
  const body = (c, opts = {}) => mesh(new THREE.CylinderGeometry(0.43, 0.46, 0.08, 40), lambert({ color: c, ...opts }), 0.04);
  switch (style) {
    case "mini": {
      add(body(0x26262b));
      add(mesh(new THREE.CylinderGeometry(0.4, 0.43, 0.012, 40), lambert({ color: 0x323238 }), 0.086));
      add(rim(color ?? 0x8a8a90, 0.43, 0.082));
      top = 0.09;
      break;
    }
    case "bronze": {
      add(body(0x1d1a17));
      add(rim(0xc0924f, 0.432, 0.08, 0.026));
      add(rim(color, 0.37, 0.081, 0.009));
      top = 0.09;
      break;
    }
    case "hex": {
      const hex = mesh(new THREE.CylinderGeometry(0.47, 0.5, 0.1, 6), lambert({ color: 0x34363c, flatShading: true }), 0.05);
      add(hex);
      const r = rim(color, 0.44, 0.1, 0.014, 6);
      if (r) r.rotation.z = Math.PI / 6;
      add(r);
      top = 0.1;
      break;
    }
    case "grass": {
      add(body(0x4a3a28));
      add(mesh(new THREE.CylinderGeometry(0.43, 0.43, 0.012, 40), lambert({ color: 0x4f7f32 }), 0.086));
      for (let i = 0; i < 14; i++) {
        const a = i * 2.39, r = 0.2 + (i % 4) * 0.06;
        const t = mesh(new THREE.ConeGeometry(0.02, 0.07 + (i % 3) * 0.02, 3), lambert({ color: i % 2 ? 0x5f9a3a : 0x3f6e2a }), 0.12);
        t.position.set(Math.cos(a) * r, 0.12, Math.sin(a) * r);
        add(t);
      }
      const pebble = mesh(new THREE.DodecahedronGeometry(0.035, 0), lambert({ color: 0x8b8b88, flatShading: true }), 0.1);
      pebble.position.set(0.25, 0.1, -0.2);
      add(pebble);
      add(rim(color, 0.44, 0.06, 0.01));
      top = 0.095;
      break;
    }
    case "cobble": {
      add(body(0x3a3836));
      const { map: m, normalMap } = libraryTexture("f3d:wall/dungeon-stone", 0.6);
      add(mesh(new THREE.CylinderGeometry(0.43, 0.43, 0.012, 40), lambert({ color: 0xbdb5a8, map: m, normalMap }), 0.086));
      add(rim(color, 0.44, 0.06, 0.01));
      top = 0.095;
      break;
    }
    case "sand": {
      add(body(0x8a6d43));
      const { map: m } = libraryTexture("f3d:wall/plaster", 1);
      add(mesh(new THREE.CylinderGeometry(0.43, 0.43, 0.012, 40), lambert({ color: 0xe2c78e, map: m }), 0.086));
      for (const [x, z] of [[0.2, 0.1], [-0.18, -0.15], [0.05, 0.27]]) {
        const p = mesh(new THREE.DodecahedronGeometry(0.03, 0), lambert({ color: 0xa08a62, flatShading: true }), 0.1);
        p.position.set(x, 0.1, z);
        add(p);
      }
      add(rim(color, 0.44, 0.06, 0.01));
      top = 0.095;
      break;
    }
    case "snow": {
      add(body(0x5a6470));
      add(mesh(new THREE.CylinderGeometry(0.43, 0.44, 0.02, 40), lambert({ color: 0xf4f7fb }), 0.088));
      for (const [x, z, r] of [[0.22, 0.12, 0.08], [-0.2, -0.1, 0.07], [0.0, -0.26, 0.06], [-0.1, 0.24, 0.05]]) {
        const b = mesh(new THREE.SphereGeometry(r, 10, 6), lambert({ color: 0xffffff }), 0.098);
        b.scale.y = 0.35;
        b.position.set(x, 0.098, z);
        add(b);
      }
      add(rim(color, 0.44, 0.06, 0.01));
      top = 0.1;
      break;
    }
    case "runes": {
      const c = color ?? 0x66ccff;
      const disc = new THREE.Mesh(new THREE.PlaneGeometry(1.05, 1.05), new THREE.MeshBasicMaterial({
        map: runeTexture(c), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      }));
      disc.rotation.x = -Math.PI / 2;
      disc.position.y = 0.02;
      spin.push(disc);
      add(disc);
      add(mesh(new THREE.CylinderGeometry(0.44, 0.44, 0.01, 40), lambert({ color: 0x0b0d12, opacity: 0.55 }), 0.006));
      top = 0.03;
      break;
    }
    case "glass": {
      add(mesh(new THREE.CylinderGeometry(0.43, 0.46, 0.08, 40), lambert({ color: 0xbfe3ff, opacity: 0.38, depthWrite: false }), 0.04));
      add(rim(color ?? 0xdff1ff, 0.432, 0.08, 0.01));
      top = 0.085;
      break;
    }
    case "custom": {
      if (model) {
        const box = new THREE.Box3().setFromObject(model);
        model.scale.multiplyScalar(0.92);
        add(model);
        top = Math.max(0.02, (box.max.y - box.min.y) * 0.92);
      } else {
        const geo = new THREE.CylinderGeometry(0.44, 0.46, 0.08, 48);
        const side = lambert({ color: sideColor });
        const capTop = lambert({ color: 0xffffff, map });
        const capBottom = lambert({ color: 0x111111 });
        add(mesh(geo, [side, capTop, capBottom], 0.04));
        add(rim(color, 0.445, 0.081, 0.008));
        top = 0.085;
      }
      break;
    }
    case "ring": {
      const geo = new THREE.RingGeometry(0.36, 0.45, 40);
      geo.rotateX(-Math.PI / 2);
      add(mesh(geo, lambert({ color: color ?? 0x8a8a90, side: THREE.DoubleSide }), 0.02));
      top = 0.03;
      break;
    }
    case "stone":
    case "wood": {
      const { map: m, normalMap } = libraryTexture(style === "stone" ? "f3d:wall/stone-blocks" : "f3d:wall/planks", 1);
      add(mesh(new THREE.CylinderGeometry(0.4, 0.47, 0.14, 32), lambert({ color: 0xffffff, map: m, normalMap }), 0.07));
      add(rim(color, 0.4, 0.14, 0.025, 40));
      top = 0.14;
      break;
    }
    case "shadow": {
      const c = document.createElement("canvas");
      c.width = c.height = 64;
      const g = c.getContext("2d");
      const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      r.addColorStop(0, "rgba(0,0,0,0.6)");
      r.addColorStop(1, "rgba(0,0,0,0)");
      g.fillStyle = r;
      g.fillRect(0, 0, 64, 64);
      const geo = new THREE.PlaneGeometry(1.1, 1.1);
      geo.rotateX(-Math.PI / 2);
      add(mesh(geo, new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false }), 0.015));
      top = 0.02;
      break;
    }
    case "none": {
      top = 0.02;
      break;
    }
    default: {
      // "disc": the original coloured disc
      add(mesh(new THREE.CylinderGeometry(0.42, 0.45, 0.06, 32), lambert({ color: color ?? 0x8a8a90 }), 0.03));
      top = 0.06;
    }
  }
  mergeSimple(root);
  root.userData.top = top;
  root.userData.spin = spin;
  root.userData.style = style;
  return root;
}

/**
 * Fuse the plain parts of a base (opaque, untextured, one colour each) into one mesh with vertex
 * colours: one draw call per base instead of several, which matters with many tokens.
 */
function mergeSimple(root) {
  const plain = root.children.filter((o) => o.isMesh && !Array.isArray(o.material) && o.material.isMeshLambertMaterial
    && !o.material.map && !o.material.normalMap && o.material.opacity === 1 && !o.userData.keep);
  if (plain.length < 2) return;
  const geos = plain.map((o) => {
    o.updateMatrix();
    let g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
    g.applyMatrix4(o.matrix);
    g = new THREE.BufferGeometry()
      .setAttribute("position", g.getAttribute("position"))
      .setAttribute("normal", g.getAttribute("normal") ?? g.computeVertexNormals() ?? g.getAttribute("normal"));
    if (!g.getAttribute("normal")) g.computeVertexNormals();
    const c = o.material.color;
    const n = g.getAttribute("position").count;
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    return g;
  });
  const merged = mergeGeometries(geos, false);
  if (!merged) return;
  for (const o of plain) {
    root.remove(o);
    o.geometry.dispose();
    o.material.dispose();
  }
  for (const g of geos) g.dispose();
  root.add(new THREE.Mesh(merged, new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true })));
}

/** Average colour of an image (opaque pixels), for "colour from the token's art". */
export function imageMainColor(image) {
  try {
    const c = document.createElement("canvas");
    c.width = c.height = 24;
    const g = c.getContext("2d", { willReadFrequently: true });
    g.drawImage(image, 0, 0, 24, 24);
    const d = g.getImageData(0, 0, 24, 24).data;
    let r = 0, gr = 0, b = 0, n = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] < 128) continue;
      // favour saturated pixels so a grey outline doesn't win over the character's colours
      const max = Math.max(d[i], d[i + 1], d[i + 2]), min = Math.min(d[i], d[i + 1], d[i + 2]);
      const w = 0.2 + (max - min) / 255;
      r += d[i] * w;
      gr += d[i + 1] * w;
      b += d[i + 2] * w;
      n += w;
    }
    if (!n) return null;
    return (Math.round(r / n) << 16) | (Math.round(gr / n) << 8) | Math.round(b / n);
  } catch {
    return null; // tainted canvas (cross-origin art): fall back to the disposition colour
  }
}

let thumbs = null;
/** Small previews of every base style (data URLs), for the picker. */
export function baseThumbnails(size = 88, accent = 0x3d7dd8) {
  if (thumbs) return thumbs;
  thumbs = {};
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  } catch {
    return thumbs;
  }
  renderer.setSize(size, size, false);
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x444444, 2.4));
  const sun = new THREE.DirectionalLight(0xffffff, 1.4);
  sun.position.set(1, 2, 1.5);
  scene.add(sun);
  const camera = new THREE.PerspectiveCamera(32, 1, 0.05, 20);
  camera.position.set(0, 1.0, 1.35);
  camera.lookAt(0, 0.04, 0);
  for (const style of TOKEN_BASES) {
    const b = buildBase(style, { color: accent });
    scene.add(b);
    renderer.render(scene, camera);
    thumbs[style] = renderer.domElement.toDataURL();
    scene.remove(b);
    b.traverse((o) => {
      if (!o.isMesh) return;
      o.geometry.dispose();
      [].concat(o.material).forEach((m) => { m.map?.dispose(); m.normalMap?.dispose(); m.dispose(); });
    });
  }
  renderer.dispose();
  renderer.forceContextLoss?.();
  return thumbs;
}
