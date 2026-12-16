import { describe, it, expect } from "vitest";
import { makeGrid } from "../scripts/core/coords.mjs";
import { ambienceAt, lightLevels, NO_AMBIENCE, unlitBrightness, LIGHT } from "../scripts/core/lighting.mjs";

const grid = makeGrid({ size: 100, sceneX: 0, sceneY: 0, sceneWidth: 600, sceneHeight: 100 });
const at = (lv, c) => lv[c];

describe("light levels", () => {
  it("bright, dim and dark rings", () => {
    const lv = lightLevels(grid, [{ x: 50, y: 50, bright: 150, dim: 350 }]);
    expect(at(lv, 0)).toBe(LIGHT.BRIGHT);
    expect(at(lv, 1)).toBe(LIGHT.BRIGHT);
    expect(at(lv, 2)).toBe(LIGHT.DIM);
    expect(at(lv, 3)).toBe(LIGHT.DIM);
    expect(at(lv, 4)).toBe(LIGHT.DARK);
  });
  it("respects the source's wall-clipped shape", () => {
    const lv = lightLevels(grid, [{ x: 50, y: 50, bright: 400, dim: 400, contains: (x) => x < 200 }]);
    expect(at(lv, 1)).toBe(LIGHT.BRIGHT);
    expect(at(lv, 2)).toBe(LIGHT.DARK);
  });
  it("brightest source wins; global light lights everything", () => {
    const lv = lightLevels(grid, [{ x: 50, y: 50, bright: 0, dim: 300 }, { x: 550, y: 50, bright: 300, dim: 300 }]);
    expect(at(lv, 0)).toBe(LIGHT.DIM);
    expect(at(lv, 5)).toBe(LIGHT.BRIGHT);
    expect([...lightLevels(grid, [], { global: true })].every((v) => v === LIGHT.BRIGHT)).toBe(true);
  });
  it("unlit brightness by darkness", () => {
    expect(unlitBrightness(0)).toBe(1);
    expect(unlitBrightness(1)).toBeCloseTo(0x30 / 255, 2); // Foundry's darkness colour
  });
  it("ambience follows Foundry's filter: nights a little dimmer by default", () => {
    expect(ambienceAt(null, 1)).toBe(NO_AMBIENCE);
    const u = { cycle: true, baseLuminosity: 0, darkLuminosity: -0.25, baseTint: [1, 0, 0], darkTint: [0, 0, 1], baseIntensity: 0, darkIntensity: 0 };
    expect(ambienceAt(u, 0).brightness).toBe(1);
    expect(ambienceAt(u, 1).brightness).toBeCloseTo(0.8);
    expect(ambienceAt({ ...u, cycle: false }, 1).brightness).toBe(1);
    expect(ambienceAt({ ...u, baseLuminosity: 0.5 }, 0).brightness).toBeCloseTo(1.6);
    expect(ambienceAt(u, 1)).toMatchObject({ intensity: 0, tint: [1, 1, 1] });
    expect(ambienceAt({ ...u, darkIntensity: 0.5 }, 1)).toMatchObject({ intensity: 0.25, tint: [0, 0, 1] });
    expect(ambienceAt({ ...u, baseIntensity: 1, darkIntensity: 1 }, 0.5)).toMatchObject({ intensity: 1, tint: [0.5, 0, 0.5] });
  });
});
