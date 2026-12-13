import { describe, it, expect } from "vitest";
import { formatDiagnostics, safeSettingValue } from "../scripts/core/diagnostics.mjs";
import { createFpsCounter } from "../scripts/core/quality.mjs";

const full = {
  module: { id: "foundry-3d-view", version: "0.19.0" },
  foundry: { version: "14.359", generation: 14 },
  system: { id: "dnd5e", version: "5.1.2" },
  isGM: true,
  browser: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0",
  graphics: { renderer: "ANGLE (NVIDIA, GeForce RTX 4060, D3D11)", version: "WebGL 2.0", maxTextureSize: 16384 },
  screen: { width: 1920, height: 1080, pixelRatio: 1 },
  view: { fps: 59.6, quality: "high", pixelRatio: 1, width: 1600, height: 900, contextLost: false, drawCalls: 212 },
  scene: { grid: "square", size: 100, cols: 24, rows: 16, walls: 25, tokens: 4, tiles: 1, lights: 3, levels: 1, darkness: 0.30000001 },
  settings: [
    { key: "quality", value: "high", choices: { high: "x", medium: "y", low: "z" } },
    { key: "wallTexture", value: "worlds/my-secret-campaign/walls/stone.webp" },
    { key: "doorTexture", value: "f3d:door/reinforced" },
    { key: "shadows3d", value: true },
    { key: "wallHeight", value: 1.5 },
    { key: "glassTexture", value: "" },
  ],
  modules: [{ id: "sequencer", version: "3.6.1" }, { id: "foundry-3d-view", version: "0.19.0" }, { id: "lib-wrapper" }],
};

describe("diagnostics for a bug report", () => {
  it("says what a report needs, one line each", () => {
    const text = formatDiagnostics(full);
    const lines = text.split("\n");
    expect(lines[0]).toBe("### 3D View diagnostics");
    expect(lines).toContain("- **Module:** foundry-3d-view 0.19.0");
    expect(lines).toContain("- **Foundry:** 14.359 (generation 14)");
    expect(lines).toContain("- **System:** dnd5e 5.1.2");
    expect(lines).toContain("- **User:** GM");
    expect(lines).toContain("- **Graphics:** ANGLE (NVIDIA, GeForce RTX 4060, D3D11); WebGL 2.0; textures up to 16384 px");
    expect(lines).toContain("- **Screen:** 1920 x 1080, pixel ratio 1");
    expect(lines).toContain("- **3D view:** open, 60 FPS, quality high, 1600 x 900 px at pixel ratio 1, 212 draw calls");
    expect(lines).toContain("- **Scene:** square grid, 24 x 16 squares of 100 px, 25 walls, 4 tokens, 1 tile, 3 lights, 1 level, darkness 0.3");
    expect(lines).toContain("- **Active modules (3):** foundry-3d-view 0.19.0, lib-wrapper unknown, sequencer 3.6.1");
    expect(lines.length).toBe(12);
  });

  it("never shows a file path: it could name the world or its folders", () => {
    const text = formatDiagnostics(full);
    expect(text).not.toContain("secret");
    expect(text).not.toContain("worlds/");
    expect(text).toContain("- **Settings:** quality=high, wallTexture=(custom), doorTexture=f3d:door/reinforced, shadows3d=true, wallHeight=1.5, glassTexture=-");
    expect(safeSettingValue("https://example.com/a.png")).toBe("(custom)");
    expect(safeSettingValue("anything typed by hand")).toBe("(custom)");
    expect(safeSettingValue("f3d:wall/../../etc")).toBe("(custom)");
    expect(safeSettingValue("f3d:wall/dungeon-stone")).toBe("f3d:wall/dungeon-stone");
    expect(safeSettingValue("tactics", { free: "a", tactics: "b" })).toBe("tactics");
    expect(safeSettingValue("toString", { free: "a" })).toBe("(custom)"); // not an inherited property
    expect(safeSettingValue({ any: "object" })).toBe("(custom)");
    expect(safeSettingValue(false)).toBe("false");
    expect(safeSettingValue(0)).toBe("0");
    expect(safeSettingValue(null)).toBe("-");
  });

  it("copes with a closed view, no scene, no WebGL and a player", () => {
    const text = formatDiagnostics({ ...full, isGM: false, view: null, scene: null, graphics: null, system: null, settings: [], modules: [] });
    expect(text).toContain("- **User:** player");
    expect(text).toContain("- **3D view:** closed");
    expect(text).toContain("- **Scene:** none");
    expect(text).toContain("- **Graphics:** unknown (no WebGL)");
    expect(text).toContain("- **System:** unknown");
    expect(text).toContain("- **Settings:** none");
    expect(text).toContain("- **Active modules (0):** none");
    expect(formatDiagnostics()).toContain("- **Module:** unknown unknown");
  });

  it("says when the frame rate is not measured yet and when the graphics context is lost", () => {
    expect(formatDiagnostics({ ...full, view: { ...full.view, fps: null } })).toContain("open, FPS not measured yet, quality high");
    expect(formatDiagnostics({ ...full, view: { ...full.view, contextLost: true } })).toContain("- **3D view:** open, graphics context lost, 60 FPS");
    expect(formatDiagnostics({ ...full, view: { ...full.view, drawCalls: 1 } })).toContain("1 draw call");
  });
});

describe("frames a second", () => {
  it("measures over about a second and keeps the last measure", () => {
    const fps = createFpsCounter();
    expect(fps.value).toBe(null);
    for (let i = 0; i < 59; i++) fps.tick(1 / 60);
    expect(fps.value).toBe(null); // not a full second yet
    fps.tick(1 / 60);
    fps.tick(1 / 60);
    expect(fps.value).toBeCloseTo(60, 0);
    for (let i = 0; i < 35; i++) fps.tick(0.1); // three slow seconds: the last full measure is all slow frames
    expect(fps.value).toBeCloseTo(10, 0);
  });

  it("starts again after a long pause instead of calling it a slow frame", () => {
    const fps = createFpsCounter();
    for (let i = 0; i < 30; i++) fps.tick(1 / 60);
    fps.tick(5); // the tab was in the background
    for (let i = 0; i < 61; i++) fps.tick(1 / 60);
    expect(fps.value).toBeCloseTo(60, 0);
    expect(fps.tick(0)).toBeCloseTo(60, 0); // nonsense durations change nothing
    expect(fps.tick(NaN)).toBeCloseTo(60, 0);
  });
});
