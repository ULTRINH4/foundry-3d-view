/**
 * Per-square light levels from light sources, for shading the 3D view like Foundry's lighting.
 * Pure: the Foundry adapter passes its real light sources (with their wall-clipped polygons as a
 * `contains` test); the dev page passes sources clipped with our own line of sight.
 *
 * Levels: 255 = bright light, 128 = dim light, 0 = unlit.
 */
import { cellCenter } from "./coords.mjs";

export const LIGHT = Object.freeze({ DARK: 0, DIM: 128, BRIGHT: 255 });

/**
 * @param {object} grid
 * @param {{x:number,y:number,bright:number,dim:number,contains?:(x:number,y:number)=>boolean}[]} sources
 *        positions and radii in canvas px
 * @param {{global?:boolean}} [o]  global illumination lights every square
 * @returns {Uint8Array} cols*rows levels
 */
export function lightLevels(grid, sources, { global = false } = {}) {
  const n = grid.cols * grid.rows;
  const out = new Uint8Array(n);
  if (global) return out.fill(LIGHT.BRIGHT);
  for (const s of sources) {
    const R = Math.max(s.bright || 0, s.dim || 0);
    if (!(R > 0)) continue;
    // Only the squares inside the light's bounding box.
    const c0 = Math.max(0, Math.floor((s.x - R - grid.sceneX) / grid.size));
    const c1 = Math.min(grid.cols - 1, Math.floor((s.x + R - grid.sceneX) / grid.size));
    const r0 = Math.max(0, Math.floor((s.y - R - grid.sceneY) / grid.size));
    const r1 = Math.min(grid.rows - 1, Math.floor((s.y + R - grid.sceneY) / grid.size));
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const i = r * grid.cols + c;
        if (out[i] === LIGHT.BRIGHT) continue;
        const p = cellCenter(grid, c, r);
        const d = Math.hypot(p.x - s.x, p.y - s.y);
        const level = s.bright > 0 && d <= s.bright ? LIGHT.BRIGHT : d <= R ? LIGHT.DIM : LIGHT.DARK;
        if (level <= out[i]) continue;
        if (s.contains && !s.contains(p.x, p.y)) continue;
        out[i] = level;
      }
    }
  }
  return out;
}

/** Unlit brightness for a darkness level (0 = day ... 1 = pitch black). */
export function unlitBrightness(darkness) {
  const d = Math.min(1, Math.max(0, Number(darkness) || 0));
  return 1 - 0.81 * d; // Foundry's own darkness colour, 0x303030, at full darkness
}

/** No change to the picture. */
export const NO_AMBIENCE = Object.freeze({ brightness: 1, saturation: 0, shadows: 0, intensity: 0, tint: [1, 1, 1] });

/**
 * The scene's ambience at a darkness level: what Foundry does to the whole picture before lighting it
 * (by default nights are a little dimmer), from the numbers of its ambience filter.
 * @param {object|null} u  uniforms of Foundry's filter (cycle, base..., dark...; tints are linear RGB)
 * @param {number} darkness  0..1
 */
export function ambienceAt(u, darkness) {
  if (!u) return NO_AMBIENCE;
  const d = u.cycle ? Math.min(1, Math.max(0, Number(darkness) || 0)) : 0;
  const mix = (a, b) => (Number(a) || 0) * (1 - d) + (Number(b) || 0) * d;
  const lum = mix(u.baseLuminosity, u.darkLuminosity);
  const bi = Number(u.baseIntensity) || 0, di = u.cycle ? Number(u.darkIntensity) || 0 : 0;
  const base = [...(u.baseTint ?? [1, 1, 1])], dark = [...(u.darkTint ?? [1, 1, 1])];
  return {
    brightness: 1 + lum * (lum >= 0 ? 1.2 : 0.8),
    saturation: mix(u.baseSaturation, u.darkSaturation),
    shadows: mix(u.baseShadows, u.darkShadows) * 0.15,
    intensity: mix(bi * bi, di * di),
    tint: bi > 0 ? (di > 0 ? base.map((v, i) => mix(v, dark[i])) : base) : di > 0 ? dark : [1, 1, 1],
  };
}
