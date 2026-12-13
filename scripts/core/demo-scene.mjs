/**
 * The demo scene as Foundry document data. Pure: no Foundry globals.
 *
 * assets/demo/scene.json (built by tools/make-demo.mjs) holds the sample dungeon in the scene's
 * own pixels, drawn for a border of `grid.sceneX` x `grid.sceneY` pixels around the map. Foundry
 * decides the real border when it creates the scene, so everything placed on the map is given a
 * `shift` (see demoShift). The adapter (scripts/foundry/demo-scene.mjs) creates the documents in
 * this order: scene, level background (v14), walls, actors, tokens, tiles, lights.
 */
import { MODULE_ID } from "./constants.mjs";

/** Folder of the demo's files, as a path Foundry stores in documents (relative to its data). */
export const DEMO_DIR = `modules/${MODULE_ID}/assets/demo`;

/** Flag on the scene and its actors: what the demo made (found again instead of made twice). */
export const DEMO_FLAG = "demo";

const file = (name, dir) => `${dir}/${name}`;
const isFriendly = (t) => t.disposition === 1;

/** How far Foundry's real map corner is from the one scene.json was drawn for. */
export function demoShift(json, dimensions) {
  return { dx: (dimensions?.sceneX ?? json.grid.sceneX) - json.grid.sceneX, dy: (dimensions?.sceneY ?? json.grid.sceneY) - json.grid.sceneY };
}

/**
 * Data for Scene.create: the map, the grid, token vision with fog, a little darkness, the painted
 * heights and the "dungeon" look.
 * @param {object} json            assets/demo/scene.json
 * @param {object} [o]
 * @param {string} [o.name]        the scene's name (the adapter passes it translated)
 * @param {string} [o.dir]         where the demo's pictures are
 */
export function demoSceneData(json, { name = "3D View Demo", dir = DEMO_DIR } = {}) {
  const g = json.grid;
  return {
    name,
    background: { src: file("map.webp", dir) },
    backgroundColor: json.backgroundColor,
    width: g.sceneWidth,
    height: g.sceneHeight,
    padding: 0.1, // Foundry turns this into its own border around the map: see demoShift
    grid: { size: g.size, type: 1, distance: g.distance, units: "ft" },
    tokenVision: true,
    fog: { exploration: true },
    environment: { darknessLevel: json.darkness, globalLight: { enabled: true } },
    foregroundElevation: json.foregroundElevation,
    flags: { [MODULE_ID]: { heights: json.heights, style: { theme: json.theme }, [DEMO_FLAG]: true } },
  };
}

/** Foundry v14 keeps the map on the scene's level: the update for the scene's first level. */
export function demoLevelData(json, { dir = DEMO_DIR } = {}) {
  return { background: { src: file("map.webp", dir), color: json.backgroundColor }, elevation: { top: json.foregroundElevation } };
}

/** Walls, doors and windows (20 = Foundry's "normal": blocks movement, sight, light and sound). */
export function demoWalls(json, { dx = 0, dy = 0 } = {}) {
  return json.walls.map((w) => ({
    c: [w.c[0] + dx, w.c[1] + dy, w.c[2] + dx, w.c[3] + dy],
    door: w.door ?? 0,
    ds: w.ds ?? 0,
    move: w.move ?? 20,
    sight: w.sight ?? 20,
    light: w.light ?? 20,
    sound: w.sound ?? 20,
    flags: w.flags ?? {},
  }));
}

/**
 * One actor for each token (some game systems refuse a token without one). The heroes belong to
 * everybody and see; the monsters are the GM's.
 * @param {object} json
 * @param {object} o
 * @param {string} o.type              the game system's actor type
 * @param {string|null} [o.folder]     actor folder id
 * @param {Record<string,string>} [o.names]  token key -> translated name
 * @param {string} [o.dir]
 */
export function demoActors(json, { type, folder = null, names = {}, dir = DEMO_DIR } = {}) {
  return json.tokens.map((t) => {
    const img = file(`token-${t.key}.webp`, dir);
    const friendly = isFriendly(t);
    return {
      name: names[t.key] ?? t.name,
      type,
      img,
      ...(folder ? { folder } : {}),
      ownership: { default: friendly ? 3 : 0 },
      prototypeToken: { actorLink: friendly, disposition: t.disposition, sight: { enabled: friendly }, texture: { src: img } },
      flags: { [MODULE_ID]: { [DEMO_FLAG]: t.key } },
    };
  });
}

/**
 * Token data. `actorIds` maps a token key to its actor's id; a token whose actor is missing is
 * still placed, without one.
 */
export function demoTokens(json, { dx = 0, dy = 0, actorIds = {}, names = {}, dir = DEMO_DIR } = {}) {
  return json.tokens.map((t) => {
    const friendly = isFriendly(t);
    const actorId = actorIds[t.key] ?? null;
    return {
      name: names[t.key] ?? t.name,
      x: t.x + dx,
      y: t.y + dy,
      width: t.width ?? 1,
      height: t.height ?? 1,
      elevation: t.elevation ?? 0,
      rotation: t.rotation ?? 0,
      disposition: t.disposition ?? 0,
      ...(actorId ? { actorId, actorLink: friendly } : {}),
      texture: { src: file(`token-${t.key}.webp`, dir) },
      sight: { enabled: friendly },
      light: t.light ?? {},
      flags: { [MODULE_ID]: { [DEMO_FLAG]: t.key } },
    };
  });
}

/** Tiles: the pictures (rug, roof) and the 3D props (a tile whose flag names a built-in model). */
export function demoTiles(json, { dx = 0, dy = 0, dir = DEMO_DIR } = {}) {
  return json.tiles.map(({ picture, ...t }) => ({
    ...t,
    x: t.x + dx,
    y: t.y + dy,
    ...(picture ? { texture: { src: file(`${picture}.webp`, dir) } } : {}),
  }));
}

/** Light sources. */
export function demoLights(json, { dx = 0, dy = 0 } = {}) {
  return json.lights.map((l) => ({ x: l.x + dx, y: l.y + dy, config: l.config }));
}

/**
 * The actor type Foundry's own "Create Actor" window would offer first: the system's default
 * when it can be created, else the system's first type; "base" only when there is nothing else.
 */
export function demoActorType(types = [], preferred = null) {
  const usable = types.filter((type) => type !== "base");
  if (preferred && usable.includes(preferred)) return preferred;
  return usable[0] ?? "base";
}
