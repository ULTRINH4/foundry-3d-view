/**
 * 3D character models for tokens (a .glb picked on the token, e.g. made with Tripo): what the
 * token's flags say, how big the model is drawn, which way it looks and which of its animations
 * stand for standing and walking. Pure: no three.js, no Foundry.
 */
import { tokenFacingYaw, normAngle } from "./sprites.mjs";

/** Limits of the three controls of the "3D model" window (size ×, turn in degrees, height in squares). */
export const MODEL_LIMITS = Object.freeze({
  scale: Object.freeze({ min: 0.25, max: 4, step: 0.05, value: 1 }),
  yaw: Object.freeze({ min: -180, max: 180, step: 5, value: 0 }),
  y: Object.freeze({ min: -1, max: 3, step: 0.05, value: 0 }),
});

/** Value of the animation fields that means "no animation" (empty means "find it by name"). */
export const NO_CLIP = "-";

/** Can this file be a token's 3D model? */
export function isModelFile(src) {
  return typeof src === "string" && /\.(glb|gltf)([?#]|$)/i.test(src.trim());
}

function limited(value, { min, max, value: fallback }) {
  const n = value === "" || value === null || value === undefined ? NaN : Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

/**
 * The token's 3D model from its module flags, or null when it has none.
 * @returns {{src:string, scale:number, yaw:number, y:number, idle:string, walk:string}|null}
 */
export function tokenModelData(flags) {
  const src = typeof flags?.modelSrc === "string" ? flags.modelSrc.trim() : "";
  if (!isModelFile(src)) return null;
  return {
    src,
    scale: limited(flags.modelScale, MODEL_LIMITS.scale),
    yaw: limited(flags.modelYaw, MODEL_LIMITS.yaw),
    y: limited(flags.modelY, MODEL_LIMITS.y),
    idle: flags.modelIdle ? String(flags.modelIdle) : "",
    walk: flags.modelWalk ? String(flags.modelWalk) : "",
  };
}

/** The "World models" setting: paths separated by commas, semicolons or lines; only model files. */
export function parseWorldModels(value) {
  const list = String(value ?? "").split(/[\n,;]+/).map((s) => s.trim()).filter(isModelFile);
  return [...new Set(list)];
}

/**
 * Scale for a model: as tall as the token's picture would be, but never spreading much past the
 * token's squares (a dragon is longer than it is tall).
 * @param {{x:number,y:number,z:number}} size  the model's own size
 * @param {number} height     height of the token's picture, in squares
 * @param {number} footprint  the token's larger side, in squares
 * @param {number} [user]     the size chosen in the window
 */
export function modelFitScale(size, height, footprint, user = 1) {
  const wide = Math.max(size.x, size.z);
  const byHeight = size.y > 1e-6 ? height / size.y : Infinity;
  const byWidth = wide > 1e-6 ? (footprint * 1.6) / wide : Infinity;
  const s = Math.min(byHeight, byWidth);
  return (Number.isFinite(s) ? s : 1) * user;
}

/**
 * Where the model stands on the ground plane, along one axis: its own origin when that is
 * somewhere under the body (rigged characters), else the middle of its box. A character holding a
 * long spear to one side then still stands on its feet, not on the middle of the spear.
 */
export function footAnchor(min, max) {
  const size = max - min;
  return min < -size * 0.25 && max > size * 0.25 ? 0 : (min + max) / 2;
}

const WALK = [/walk|caminh|andar|andando/, /\b(jog|run|running|correr|correndo)\b|run$|^run/, /locomotion|\bmove\b|\bmoving\b/];
const IDLE = [/idle|parad[oa]/, /\b(stand|standing|breath|breathing|rest|wait|waiting)\b/];

/** Words of an animation's name: "Armature|mixamo.com|WalkCycle_01" -> "armature mixamo com walk cycle 01". */
const words = (name) => String(name ?? "").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** The first animation whose name says it is this kind ("idle" | "walk"), or null. */
export function findClip(names, kind) {
  for (const re of kind === "walk" ? WALK : IDLE) {
    const hit = names.find((n) => re.test(words(n)));
    if (hit !== undefined) return hit;
  }
  return null;
}

/**
 * The animations to play standing and walking (null: none). The window's choice wins when the
 * file has it. A file with a single animation that says nothing about itself plays it all the time.
 */
export function chooseClips(names = [], { idle = "", walk = "" } = {}) {
  const pick = (choice, kind) => (choice === NO_CLIP ? null : names.includes(choice) ? choice : findClip(names, kind));
  const out = { idle: pick(idle, "idle"), walk: pick(walk, "walk") };
  if (!out.idle && idle !== NO_CLIP && names.length === 1 && names[0] !== out.walk) out.idle = names[0];
  return out;
}

/**
 * Take the travel out of a position track, so a walk that really walks forward stays on the
 * token's square: a loop should end where it starts, so whatever is left over is removed evenly.
 * Changes `values` (x, y, z per key).
 */
export function removeDrift(times, values) {
  const n = times.length;
  if (n < 2 || values.length !== n * 3) return values;
  const span = times[n - 1] - times[0];
  if (!(span > 0)) return values;
  const drift = [0, 1, 2].map((a) => values[(n - 1) * 3 + a] - values[a]);
  for (let i = 0; i < n; i++) {
    const k = (times[i] - times[0]) / span;
    for (let a = 0; a < 3; a++) values[i * 3 + a] -= drift[a] * k;
  }
  return values;
}

/** The yaw a step (dx, dz) points at, or null when it is too small to tell. */
export function stepYaw(dx, dz, min = 1e-4) {
  return Math.hypot(dx, dz) > min ? Math.atan2(dx, dz) : null;
}

/** Signed shortest turn from one yaw to another, in (-π, π]. */
export function shortestTurn(from, to) {
  const d = normAngle(to - from);
  return d > Math.PI ? d - 2 * Math.PI : d;
}

/**
 * Which way a character looks: where it last walked, until someone rotates the token in Foundry.
 * @param {{yaw:number, rotation:number}|null|undefined} known  what was remembered
 * @param {number} rotation  the token's rotation now (degrees)
 */
export function headingFor(known, rotation) {
  const r = Number(rotation) || 0;
  return known && known.rotation === r ? known : { yaw: tokenFacingYaw(r), rotation: r };
}

/** From here up a model may slow down weaker computers. */
export const HEAVY_MODEL = Object.freeze({ triangles: 100000, bytes: 25 * 1024 * 1024, texture: 4096 });

/**
 * Is the file heavy for a token? Returns what makes it so ("triangles", "bytes", "texture").
 * @param {{triangles?:number, bytes?:number, texture?:number}} stats  texture: largest side in pixels
 */
export function heavyReasons({ triangles = 0, bytes = 0, texture = 0 } = {}) {
  const out = [];
  if (triangles > HEAVY_MODEL.triangles) out.push("triangles");
  if (bytes > HEAVY_MODEL.bytes) out.push("bytes");
  if (texture >= HEAVY_MODEL.texture) out.push("texture");
  return out;
}

/** Why a model could not be used, as the end of a translation key (F3D.ModelPicker.Error.*). */
export function modelErrorKind(error) {
  const msg = String(error?.message ?? error ?? "");
  if (/draco|meshopt|ktx2|basisu/i.test(msg)) return "compressed";
  if (/empty model/i.test(msg)) return "empty";
  if (/HTTP \d|fetch|network|load failed/i.test(msg)) return "missing";
  return "broken";
}
