import { describe, it, expect } from "vitest";
import { existsSync, readdirSync } from "node:fs";
import { libraryFile, floorRepeat, librarySize, floorSize, FLOOR_TILE_SQUARES, LIBRARY, THEMES, THEME_LIST, libraryOf, libraryEntry, isLibrarySrc, resolveSceneStyle, weatherFor, flickerFactor, tokenBaseFor, isModelBase, parseWorldBases } from "../scripts/core/library.mjs";

describe("texture library", () => {
  it("has the agreed set", () => {
    expect(libraryOf("wall").length).toBe(24);
    expect(libraryOf("floor").length).toBe(8);
    expect(libraryOf("door").length).toBe(7);
    expect(libraryOf("window").length).toBe(2);
    expect(libraryOf("glass").length).toBe(3);
    expect(new Set(LIBRARY.map((e) => e.id)).size).toBe(LIBRARY.length);
  });
  it("every picture texture has its file, and nothing else is in the folder", () => {
    const withPicture = LIBRARY.filter((e) => e.img);
    expect(withPicture.length).toBe(39);
    for (const e of withPicture) expect(existsSync(new URL(`../assets/textures/${libraryFile(e.id)}`, import.meta.url)), e.id).toBe(true);
    expect(readdirSync(new URL("../assets/textures/", import.meta.url)).sort()).toEqual(withPicture.map((e) => libraryFile(e.id)).sort());
    expect(libraryFile("wall/red-brick")).toBe("wall-red-brick.webp");
    // see-through textures stay drawn in code
    expect(LIBRARY.filter((e) => e.alpha && e.img)).toEqual([]);
  });
  it("library textures bring their own size; other images use the plain default", () => {
    // every wall and floor of the library says how many squares one repeat covers
    for (const e of [...libraryOf("wall"), ...libraryOf("floor")]) expect(e.size, e.id).toBeGreaterThanOrEqual(1);
    expect(librarySize("f3d:wall/timber-frame")).toBe(1.5); // one repeat spans a default wall (1.5 squares high)
    expect(librarySize("f3d:wall/stone-blocks")).toBeGreaterThan(librarySize("f3d:wall/red-brick"));
    expect(librarySize("f3d:door/wood")).toBe(1);
    expect(librarySize("worlds/x/my-wall.png")).toBe(1);
    expect(librarySize(null)).toBe(1);
    expect(floorSize("f3d:floor/tiles")).toBe(4); // 4 checkers across: one checker per square
    expect(floorSize("worlds/x/my-floor.png")).toBe(FLOOR_TILE_SQUARES);
    expect(floorRepeat(4000, 2000, 100, floorSize("f3d:floor/tiles"))).toEqual({ x: 10, y: 5 });
  });
  it("floors: tile size and theme defaults", () => {
    expect(floorRepeat(3000, 1500, 100)).toEqual({ x: 10, y: 5 });
    expect(floorRepeat(100, 100, 100)).toEqual({ x: 1, y: 1 });
    expect(resolveSceneStyle({}, { theme: "tavern" }).floorTexture).toBe("f3d:floor/wood-boards");
    expect(resolveSceneStyle({}, { theme: "tavern", floorTexture: "f3d:floor/snow" }).floorTexture).toBe("f3d:floor/snow");
    expect(resolveSceneStyle({}, { theme: "scifi" }).floorTexture).toBe(null);
    expect(resolveSceneStyle({}, {}).floorTexture).toBe(null);
    expect(libraryEntry(resolveSceneStyle({}, { theme: "cave" }).floorTexture).kind).toBe("floor");
  });
  it("library paths", () => {
    expect(isLibrarySrc("f3d:wall/marble")).toBe(true);
    expect(isLibrarySrc("f3d:wall/nope")).toBe(false);
    expect(isLibrarySrc("textures/marble.png")).toBe(false);
    expect(libraryEntry("f3d:door/iron-gate").alpha).toBe(true);
  });
  it("every theme uses existing textures of the right kind", () => {
    expect(THEME_LIST.length).toBe(7);
    for (const t of Object.values(THEMES)) {
      expect(libraryEntry(t.wallTexture).kind).toBe("wall");
      expect(libraryEntry(t.doorTexture).kind).toBe("door");
      expect(libraryEntry(t.windowTexture).kind).toBe("window");
      expect(libraryEntry(t.glassTexture).kind).toBe("glass");
    }
  });
});

describe("scene style", () => {
  const world = { wallMode: "map", wallTexture: "", doorTexture: "oak.png", windowTexture: "", glassTexture: "" };
  it("no scene flags: the world settings", () => {
    const s = resolveSceneStyle(world, {});
    expect(s.wallMode).toBe("map");
    expect(s.doorTexture).toBe("oak.png");
    expect(s.sky).toBeNull();
    expect(s.dust).toBe(false);
  });
  it("a theme sets everything and switches walls to textures", () => {
    const s = resolveSceneStyle(world, { theme: "dungeon" });
    expect(s.wallMode).toBe("texture");
    expect(s.wallTexture).toBe("f3d:wall/dungeon-stone");
    expect(s.doorTexture).toBe("f3d:door/reinforced");
    expect(s.dust).toBe(true);
    expect(s.sky).toBe("#07070b");
  });
  it("the scene's own picks beat its theme", () => {
    const s = resolveSceneStyle(world, { theme: "dungeon", doorTexture: "f3d:door/iron-gate", dust: false });
    expect(s.doorTexture).toBe("f3d:door/iron-gate");
    expect(s.wallTexture).toBe("f3d:wall/dungeon-stone");
    expect(s.dust).toBe(false);
  });
});

describe("weather and flicker", () => {
  it("maps Foundry weather ids", () => {
    expect(weatherFor("rain").kind).toBe("rain");
    expect(weatherFor("blizzard").kind).toBe("snow");
    expect(weatherFor("fog").kind).toBe("fog");
    expect(weatherFor("")).toBeNull();
  });
  it("torches flicker, plain lights don't", () => {
    expect(flickerFactor(null, 1)).toBe(1);
    const vals = Array.from({ length: 50 }, (_, i) => flickerFactor("torch", i * 0.05));
    expect(Math.min(...vals)).toBeGreaterThanOrEqual(0.78 - 1e-9);
    expect(Math.max(...vals)).toBeLessThanOrEqual(1);
    expect(Math.max(...vals) - Math.min(...vals)).toBeGreaterThan(0.05);
  });
});

describe("token bases", () => {
  const C = { disposition: 0x123456, art: 0xabcdef };
  it("defaults to the miniature base in the disposition colour", () => {
    expect(tokenBaseFor({}, {}, C)).toEqual({ style: "mini", color: 0x123456, src: null, height: "normal" });
  });
  it("world settings, then the token's own picks", () => {
    expect(tokenBaseFor({}, { style: "stone", color: "#ff0000", height: "tall" }, C)).toEqual({ style: "stone", color: 0xff0000, src: null, height: "tall" });
    expect(tokenBaseFor({ baseStyle: "runes", baseColorMode: "art", baseHeight: "low" }, { style: "stone" }, C)).toEqual({ style: "runes", color: 0xabcdef, src: null, height: "low" });
    expect(tokenBaseFor({ baseColorMode: "neutral" }, { color: "art" }, C).color).toBeNull();
    expect(tokenBaseFor({ baseColor: "00ff00" }, {}, C).color).toBe(0x00ff00);
    expect(tokenBaseFor({ baseStyle: "weird", baseColor: "nope" }, {}, C)).toEqual({ style: "mini", color: 0x123456, src: null, height: "normal" });
  });
  it("an imported file makes a custom base", () => {
    expect(tokenBaseFor({ baseSrc: "bases/oak.png", baseStyle: "hex" }, {}, C).style).toBe("custom");
    expect(isModelBase("bases/plinth.glb")).toBe(true);
    expect(isModelBase("bases/oak.png")).toBe(false);
    expect(parseWorldBases("a.png, b.glb;\n c.webp")).toEqual(["a.png", "b.glb", "c.webp"]);
  });
});
