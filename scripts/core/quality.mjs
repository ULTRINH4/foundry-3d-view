/**
 * Quality presets (per player) and the low-FPS detector. Pure: no three.js, no Foundry.
 *
 * A preset is a ceiling: it can switch a costly effect off, never force one on that the player
 * turned off in the Ambience options.
 */
export const QUALITY_LEVELS = Object.freeze(["low", "medium", "high"]);

export const QUALITY = Object.freeze({
  low: Object.freeze({ pixelRatio: 1, normalMaps: false, particles: 0.35, flicker: false, wallShading: false }),
  medium: Object.freeze({ pixelRatio: 1.25, normalMaps: true, particles: 0.6, flicker: true, wallShading: true }),
  high: Object.freeze({ pixelRatio: 2, normalMaps: true, particles: 1, flicker: true, wallShading: true }),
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

/** The next preset down, or null when already at the lowest. */
export function lowerQuality(q) {
  const i = QUALITY_LEVELS.indexOf(normalizeQuality(q));
  return i > 0 ? QUALITY_LEVELS[i - 1] : null;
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
