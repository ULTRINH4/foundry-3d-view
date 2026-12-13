import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import {
  DEMO_DIR, DEMO_FLAG, demoShift, demoSceneData, demoLevelData, demoWalls, demoActors, demoTokens, demoTiles, demoLights, demoActorType,
} from "../scripts/core/demo-scene.mjs";
import { THEME_LIST } from "../scripts/core/library.mjs";
import { normalizeHeightMap } from "../scripts/core/heights.mjs";

const MOD = "foundry-3d-view";
const json = JSON.parse(readFileSync(new URL("../assets/demo/scene.json", import.meta.url), "utf8"));
const onDisk = (src) => existsSync(new URL(`../assets/demo/${src.slice(DEMO_DIR.length + 1)}`, import.meta.url));

describe("the demo scene's files (assets/demo, built by tools/make-demo.mjs)", () => {
  it("is the sample dungeon on one floor, with nothing left that only the dev page can draw", () => {
    expect(json.walls.length).toBe(25);
    expect(json.tokens.map((t) => t.key)).toEqual(["hero", "mage", "boss", "goblin"]);
    expect(JSON.stringify(json)).not.toContain("gen:");
    expect(json.tokens.every((t) => !t.flags && !t.src)).toBe(true);
    expect(THEME_LIST).toContain(json.theme);
  });

  it("has heights that fit its grid", () => {
    const cols = json.grid.sceneWidth / json.grid.size, rows = json.grid.sceneHeight / json.grid.size;
    const h = normalizeHeightMap(json.heights, cols, rows);
    expect([h.cols, h.rows]).toEqual([cols, rows]);
    expect(new Set(h.data).size).toBeGreaterThan(2); // floors, ledges and the high ground outside
  });

  it("keeps everything it places on the map", () => {
    const g = json.grid;
    const inside = (x, y) => x >= g.sceneX && x <= g.sceneX + g.sceneWidth && y >= g.sceneY && y <= g.sceneY + g.sceneHeight;
    for (const w of json.walls) expect(inside(w.c[0], w.c[1]) && inside(w.c[2], w.c[3]), JSON.stringify(w.c)).toBe(true);
    for (const t of json.tokens) expect(inside(t.x, t.y) && inside(t.x + t.width * g.size, t.y + t.height * g.size), t.key).toBe(true);
    for (const t of json.tiles) expect(inside(t.x, t.y) && inside(t.x + t.width, t.y + t.height), JSON.stringify(t)).toBe(true);
    for (const l of json.lights) expect(inside(l.x, l.y)).toBe(true);
  });

  it("only names 3D props the module has", () => {
    const source = readFileSync(new URL("../scripts/render/models.mjs", import.meta.url), "utf8");
    const builtIn = new Set([...source.matchAll(/^ {2}([a-z]+)\(\) \{/gm)].map((m) => m[1]));
    const props = json.tiles.filter((t) => !t.picture).map((t) => t.flags[MOD].model);
    expect(props.length).toBeGreaterThan(20);
    for (const model of props) expect(builtIn.has(model), model).toBe(true);
    expect(props).toContain("campfire");
  });
});

describe("the demo scene as Foundry documents", () => {
  it("describes the scene: map, grid, vision, darkness, heights, look, and the mark that finds it again", () => {
    const d = demoSceneData(json, { name: "Demonstração" });
    expect(d.name).toBe("Demonstração");
    expect(demoSceneData(json).name).toBe("3D View Demo");
    expect(d.background.src).toBe(`modules/${MOD}/assets/demo/map.webp`);
    expect(onDisk(d.background.src)).toBe(true);
    expect([d.width, d.height]).toEqual([2400, 1600]);
    expect(d.grid).toEqual({ size: 100, type: 1, distance: 5, units: "ft" });
    expect(d.padding % 0.05).toBeCloseTo(0, 9); // Foundry only takes steps of 0.05
    expect(d.tokenVision).toBe(true);
    expect(d.environment.darknessLevel).toBe(0.3);
    expect(d.foregroundElevation).toBe(20);
    expect(d.flags[MOD].heights).toBe(json.heights);
    expect(d.flags[MOD].style).toEqual({ theme: "dungeon" });
    expect(d.flags[MOD][DEMO_FLAG]).toBe(true);
  });

  it("gives Foundry v14 the map for the scene's level", () => {
    expect(demoLevelData(json)).toEqual({ background: { src: `${DEMO_DIR}/map.webp`, color: "#121214" }, elevation: { top: 20 } });
  });

  it("moves everything by the difference between Foundry's border and the one it was drawn for", () => {
    expect(demoShift(json, { sceneX: 200, sceneY: 200 })).toEqual({ dx: 0, dy: 0 });
    const shift = demoShift(json, { sceneX: 300, sceneY: 250 });
    expect(shift).toEqual({ dx: 100, dy: 50 });
    expect(demoShift(json, undefined)).toEqual({ dx: 0, dy: 0 });
    expect(demoWalls(json, shift)[0].c).toEqual([500, 450, 1200, 450]);
    expect(demoTokens(json, shift)[0]).toMatchObject({ x: 800, y: 750 });
    expect(demoTiles(json, shift)[0]).toMatchObject({ x: 700, y: 550, width: 300, height: 200 });
    expect(demoLights(json, shift)[0]).toMatchObject({ x: 2250, y: 700 });
    expect(json.walls[0].c).toEqual([400, 400, 1100, 400]); // the file's data is not touched
  });

  it("makes walls, doors, a secret door, a window, a low wall and an invisible wall", () => {
    const walls = demoWalls(json);
    expect(walls.length).toBe(25);
    expect(walls.every((w) => w.c.length === 4 && w.sound === 20)).toBe(true);
    expect(walls.filter((w) => w.door === 1).map((w) => w.ds)).toEqual([1, 0]); // one open, one closed
    expect(walls.filter((w) => w.door === 2).length).toBe(1);
    expect(walls.filter((w) => w.sight === 30 && w.light === 30 && w.move === 20).length).toBe(1);
    expect(walls.filter((w) => w.sight === 0 && w.move === 20).length).toBe(1);
    expect(walls.filter((w) => w.flags[MOD]?.height === 0.5).length).toBe(1);
    expect(walls.filter((w) => w.door === 0 && w.sight === 20 && w.move === 20 && w.light === 20).length).toBe(20);
  });

  it("makes one actor for each token: heroes for everybody, monsters for the GM", () => {
    const actors = demoActors(json, { type: "character", folder: "F1", names: { boss: "Ogro" } });
    expect(actors.map((a) => a.name)).toEqual(["Hero", "Mage", "Ogro", "Goblin"]);
    expect(actors.every((a) => a.type === "character" && a.folder === "F1")).toBe(true);
    expect(actors.map((a) => a.ownership.default)).toEqual([3, 3, 0, 0]);
    expect(actors.map((a) => a.prototypeToken.sight.enabled)).toEqual([true, true, false, false]);
    expect(actors.map((a) => a.flags[MOD][DEMO_FLAG])).toEqual(["hero", "mage", "boss", "goblin"]);
    for (const a of actors) {
      expect(a.img).toBe(a.prototypeToken.texture.src);
      expect(onDisk(a.img), a.img).toBe(true);
    }
    expect("folder" in demoActors(json, { type: "npc" })[0]).toBe(false);
  });

  it("places the tokens with their actors, and without one when it is missing", () => {
    const tokens = demoTokens(json, { actorIds: { hero: "A1", boss: "A3" }, names: { hero: "Herói" } });
    expect(tokens.map((t) => t.name)).toEqual(["Herói", "Mage", "Ogre", "Goblin"]);
    expect(tokens[0]).toMatchObject({ actorId: "A1", actorLink: true, disposition: 1, sight: { enabled: true }, light: { dim: 30, bright: 15 } });
    expect(tokens[2]).toMatchObject({ actorId: "A3", actorLink: false, width: 2, height: 2, disposition: -1, sight: { enabled: false } });
    expect("actorId" in tokens[1] || "actorLink" in tokens[1]).toBe(false);
    expect(tokens[1].rotation).toBe(270);
    expect(tokens.map((t) => t.flags[MOD][DEMO_FLAG])).toEqual(["hero", "mage", "boss", "goblin"]);
    for (const t of tokens) expect(onDisk(t.texture.src), t.texture.src).toBe(true);
  });

  it("makes picture tiles from the demo's files and 3D props from a flag alone", () => {
    const tiles = demoTiles(json);
    const pictures = tiles.filter((t) => t.texture);
    expect(pictures.map((t) => t.texture.src)).toEqual([`${DEMO_DIR}/rug.webp`, `${DEMO_DIR}/roof.webp`]);
    for (const t of pictures) expect(onDisk(t.texture.src)).toBe(true);
    expect(pictures[1].elevation).toBe(json.foregroundElevation); // the roof is overhead
    const props = tiles.filter((t) => !t.texture);
    expect(props.length).toBe(json.tiles.length - 2);
    expect(props.every((t) => typeof t.flags[MOD].model === "string" && t.width > 0 && t.height > 0)).toBe(true);
    expect(tiles.some((t) => "picture" in t)).toBe(false);
  });

  it("lights the fire where the camp fire stands", () => {
    const lights = demoLights(json);
    expect(lights.length).toBe(4);
    const fire = demoTiles(json).find((t) => t.flags?.[MOD]?.model === "campfire");
    const light = lights.find((l) => l.config.animation?.type === "torch");
    expect([light.x, light.y]).toEqual([fire.x + fire.width / 2, fire.y + fire.height / 2]);
    expect(light.config.dim).toBeGreaterThan(light.config.bright);
  });

  it("picks the actor type Foundry's own create window would", () => {
    expect(demoActorType(["base", "character", "npc"], "npc")).toBe("npc");
    expect(demoActorType(["base", "character", "npc"], "base")).toBe("character");
    expect(demoActorType(["base", "character", "npc"], "vehicle")).toBe("character");
    expect(demoActorType(["character"], null)).toBe("character");
    expect(demoActorType(["base"], "base")).toBe("base");
    expect(demoActorType([], undefined)).toBe("base");
    expect(demoActorType()).toBe("base");
  });
});
