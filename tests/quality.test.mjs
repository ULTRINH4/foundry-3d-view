import { describe, it, expect } from "vitest";
import { shadowWindow, SHADOW_REACH, QUALITY_LEVELS, qualityPreset, normalizeQuality, effectivePixelRatio, lowerQuality, createFpsMonitor } from "../scripts/core/quality.mjs";

describe("quality presets", () => {
  it("unknown values fall back to high", () => {
    expect(normalizeQuality("ultra")).toBe("high");
    expect(normalizeQuality(undefined)).toBe("high");
    expect(qualityPreset("nope")).toBe(qualityPreset("high"));
  });
  it("each step down costs less", () => {
    const [low, medium, high] = QUALITY_LEVELS.map(qualityPreset);
    expect(low.pixelRatio).toBeLessThan(medium.pixelRatio);
    expect(medium.pixelRatio).toBeLessThan(high.pixelRatio);
    expect(low.particles).toBeLessThan(medium.particles);
    expect(medium.particles).toBeLessThan(high.particles);
    expect(low.normalMaps).toBe(false);
    expect(high.normalMaps && high.flicker && high.wallShading).toBe(true);
  });
  it("pixel ratio is the screen's, capped by the preset", () => {
    expect(effectivePixelRatio("high", 3)).toBe(2);
    expect(effectivePixelRatio("high", 1)).toBe(1);
    expect(effectivePixelRatio("medium", 2)).toBe(1.25);
    expect(effectivePixelRatio("low", 2)).toBe(1);
    expect(effectivePixelRatio("low", NaN)).toBe(1);
  });
  it("lowerQuality steps down and stops at low", () => {
    expect(lowerQuality("high")).toBe("medium");
    expect(lowerQuality("medium")).toBe("low");
    expect(lowerQuality("low")).toBe(null);
  });
});

describe("shadows", () => {
  it("presets: none on low, sharper on high", () => {
    expect(qualityPreset("low").shadows).toBe(0);
    expect(qualityPreset("medium").shadows).toBeLessThan(qualityPreset("high").shadows);
  });
  it("a small scene is covered whole, whatever the camera looks at", () => {
    const s = { minX: 0, minZ: 0, maxX: 24, maxZ: 18 };
    const a = shadowWindow(s, { x: 3, z: 3 }, 2048), b = shadowWindow(s, { x: 20, z: 15 }, 2048);
    expect(a).toEqual(b);
    expect(a.x).toBe(12);
    expect(a.z).toBe(9);
    expect(a.extent).toBeGreaterThan(15);
    expect(a.extent).toBeLessThanOrEqual(SHADOW_REACH);
  });
  it("a big scene uses a window around the camera target, snapped to texels", () => {
    const s = { minX: 0, minZ: 0, maxX: 120, maxZ: 120 };
    const w = shadowWindow(s, { x: 50.003, z: 70.002 }, 2048);
    expect(w.extent).toBe(SHADOW_REACH);
    const texel = (2 * SHADOW_REACH) / 2048;
    expect(Math.abs(w.x - 50.003)).toBeLessThanOrEqual(texel / 2 + 1e-9);
    expect(w.x / texel).toBeCloseTo(Math.round(w.x / texel), 6);
    // a move smaller than half a texel keeps the same window (no shimmer)
    expect(shadowWindow(s, { x: w.x + texel * 0.3, z: w.z }, 2048).x).toBe(w.x);
  });
});

describe("low FPS monitor", () => {
  const run = (m, dt, n, paused = false) => {
    let out = null;
    for (let i = 0; i < n; i++) out = m.sample(dt, paused) ?? out;
    return out;
  };
  it("stays quiet at a good frame rate", () => {
    expect(run(createFpsMonitor(), 1 / 60, 60 * 30)).toBe(null);
  });
  it("reports a sustained low rate, once", () => {
    const m = createFpsMonitor({ threshold: 20, seconds: 8 });
    const fps = run(m, 0.1, 100);
    expect(fps).toBeGreaterThan(9);
    expect(fps).toBeLessThan(11);
    expect(run(m, 0.1, 500)).toBe(null);
    m.reset();
    expect(run(m, 0.1, 100)).not.toBe(null);
  });
  it("ignores hitches, a hidden tab and short dips", () => {
    const m = createFpsMonitor({ threshold: 20, seconds: 8 });
    expect(run(m, 5, 10)).toBe(null); // long gaps are not "slow rendering"
    expect(run(m, 0.1, 100, true)).toBe(null); // paused
    expect(run(m, 0.1, 40)).toBe(null); // 4 s only
    expect(run(m, 5, 1)).toBe(null); // the hitch restarts the window
    expect(run(m, 0.1, 60)).toBe(null); // 6 s only
  });
});
