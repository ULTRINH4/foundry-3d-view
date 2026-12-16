/**
 * Quality presets (per player) and the low-FPS detector. Pure: no three.js, no Foundry.
 *
 * A preset is a ceiling: it can switch a costly effect off, never force one on that the player
 * turned off in the Ambience options.
 */
export const QUALITY_LEVELS = Object.freeze(["low", "medium", "high"]);

export const QUALITY = Object.freeze({
  low: Object.freeze({ pixelRatio: 1, normalMaps: false, particles: 0.35, flicker: false, wallShading: false, shadows: 0, models: false }),
  medium: Object.freeze({ pixelRatio: 1.25, normalMaps: true, particles: 0.6, flicker: true, wallShading: true, shadows: 1024, models: true }),
  high: Object.freeze({ pixelRatio: 2, normalMaps: true, particles: 1, flicker: true, wallShading: true, shadows: 2048, models: true }),
});

export function normalizeQuality(q) {
  return QUALITY_LEVELS.includes(q) ? q : "high";
}

export function qualityPreset(q) {
  return QUALITY[normalizeQuality(q)];
}

/** Renderer pixel ratio: the screen's own, capped by the preset. */
export function effectivePixelRatio(q, devicePixelRatio = 1) {
  const d = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  return Math.min(d, qualityPreset(q).pixelRatio);
}

/**
 * Where the sun stands, seen from what it lights (the shadow map looks along the opposite way).
 * Shared by the shadow camera and by the token cards, which turn to face the sun for their shadow.
 */
export const SUN_DIR = Object.freeze({ x: -0.6, y: 1, z: 0.35 });

/** Half-width (in squares) of the area the shadow map covers; small scenes are covered whole. */
export const SHADOW_REACH = 32;

/**
 * Where the shadow map looks: the whole scene when it fits, else a window around the camera
 * target, snapped to whole shadow texels so shadows do not shimmer while panning.
 * @param {{minX:number,minZ:number,maxX:number,maxZ:number}} scene  scene bounds in world units
 * @param {{x:number,z:number}} target  camera target
 */
export function shadowWindow(scene, target, mapSize, reach = SHADOW_REACH) {
  const cx = (scene.minX + scene.maxX) / 2, cz = (scene.minZ + scene.maxZ) / 2;
  const half = Math.hypot(scene.maxX - scene.minX, scene.maxZ - scene.minZ) / 2 + 2;
  if (half <= reach) return { x: cx, z: cz, extent: half };
  const texel = (2 * reach) / Math.max(1, mapSize);
  return { x: Math.round(target.x / texel) * texel, z: Math.round(target.z / texel) * texel, extent: reach };
}

/** The next preset down, or null when already at the lowest. */
export function lowerQuality(q) {
  const i = QUALITY_LEVELS.indexOf(normalizeQuality(q));
  return i > 0 ? QUALITY_LEVELS[i - 1] : null;
}

/**
 * Frames a second, measured over about a second at a time. Feed it every frame's real duration;
 * `value` is the last full measure, or null before the first one. Long frames (the tab in the
 * background) start the measure again instead of counting as a slow machine.
 */
export function createFpsCounter({ window = 1, gap = 2 } = {}) {
  let time = 0, frames = 0;
  return {
    value: null,
    tick(dt) {
      if (!(dt > 0) || dt > gap) {
        time = 0;
        frames = 0;
        return this.value;
      }
      time += dt;
      frames += 1;
      if (time >= window) {
        this.value = frames / time;
        time = 0;
        frames = 0;
      }
      return this.value;
    },
  };
}

/**
 * Detects a sustained low frame rate. Feed it every frame's real duration; it returns the
 * average FPS once, the first time the rate has stayed under `threshold` for `seconds`.
 * Frames longer than `gap` (tab in the background, a loading hitch) restart the window.
 */
export function createFpsMonitor({ threshold = 20, seconds = 8, gap = 2 } = {}) {
  let time = 0, frames = 0, fired = false;
  return {
    sample(dt, paused = false) {
      if (fired) return null;
      if (paused || !(dt > 0) || dt > gap) {
        time = 0;
        frames = 0;
        return null;
      }
      time += dt;
      frames += 1;
      if (time < seconds) return null;
      const fps = frames / time;
      time = 0;
      frames = 0;
      if (fps >= threshold) return null;
      fired = true;
      return fps;
    },
    reset() {
      time = 0;
      frames = 0;
      fired = false;
    },
  };
}
