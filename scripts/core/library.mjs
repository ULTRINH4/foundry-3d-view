/**
 * The module's built-in texture library and ambience themes. Pure data + helpers (the pictures are
 * files in assets/textures or drawn in code, see render/texture-library.mjs). A library texture is
 * referenced like a file, as "f3d:<kind>/<name>", so it works anywhere a texture path does
 * (settings, wall/door flags).
 */

export const LIBRARY_PREFIX = "f3d:";

/**
 * `img`: the texture is a picture file (assets/textures/<kind>-<name>.webp, AI-generated); the
 * older ones also keep their code-drawn version as a fallback.
 * `size`: how many grid squares one repeat of the texture covers (see librarySize); 1 when absent.
 * @typedef {{id:string, kind:"wall"|"door"|"window"|"glass"|"floor", name:string, alpha?:boolean, img?:boolean, size?:number}} LibraryEntry
 */

/** @type {LibraryEntry[]} */
export const LIBRARY = [
  // Walls
  { id: "wall/stone-blocks", kind: "wall", name: "StoneBlocks", img: true, size: 2 },
  { id: "wall/dungeon-stone", kind: "wall", name: "DungeonStone", img: true, size: 2 },
  { id: "wall/red-brick", kind: "wall", name: "RedBrick", img: true, size: 1.5 },
  { id: "wall/mossy-brick", kind: "wall", name: "MossyBrick", img: true, size: 1.5 },
  { id: "wall/planks", kind: "wall", name: "Planks", img: true, size: 1.5 },
  { id: "wall/log-cabin", kind: "wall", name: "LogCabin", img: true, size: 1.5 },
  { id: "wall/plaster", kind: "wall", name: "Plaster", img: true, size: 2 },
  { id: "wall/timber-frame", kind: "wall", name: "TimberFrame", img: true, size: 1.5 },
  { id: "wall/cave-rock", kind: "wall", name: "CaveRock", img: true, size: 2 },
  { id: "wall/marble", kind: "wall", name: "Marble", img: true, size: 2 },
  { id: "wall/metal-panels", kind: "wall", name: "MetalPanels", img: true, size: 2 },
  { id: "wall/hedge", kind: "wall", name: "Hedge", img: true, size: 1.5 },
  { id: "wall/burnt-brick", kind: "wall", name: "BurntBrick", img: true, size: 1.5 },
  { id: "wall/mossy-stone", kind: "wall", name: "MossyStone", img: true, size: 2 },
  { id: "wall/dark-wood", kind: "wall", name: "DarkWood", img: true, size: 1.5 },
  { id: "wall/rusty-metal", kind: "wall", name: "RustyMetal", img: true, size: 2 },
  { id: "wall/ice", kind: "wall", name: "Ice", img: true, size: 2 },
  { id: "wall/sandstone", kind: "wall", name: "Sandstone", img: true, size: 2 },
  { id: "wall/ship-hull", kind: "wall", name: "ShipHull", img: true, size: 1.5 },
  { id: "wall/old-plaster", kind: "wall", name: "OldPlaster", img: true, size: 2.5 },
  { id: "wall/fieldstone", kind: "wall", name: "Fieldstone", img: true, size: 1.5 },
  { id: "wall/adobe", kind: "wall", name: "Adobe", img: true, size: 1.5 },
  { id: "wall/obsidian", kind: "wall", name: "Obsidian", img: true, size: 2 },
  { id: "wall/wallpaper", kind: "wall", name: "Wallpaper", img: true, size: 1.5 },
  // Doors
  { id: "door/wood", kind: "door", name: "WoodDoor", img: true },
  { id: "door/reinforced", kind: "door", name: "ReinforcedDoor", img: true },
  { id: "door/double-ornate", kind: "door", name: "OrnateDoor", img: true },
  { id: "door/iron-gate", kind: "door", name: "IronGate", alpha: true },
  { id: "door/stone-slab", kind: "door", name: "StoneDoor", img: true },
  { id: "door/scifi", kind: "door", name: "SciFiDoor", img: true },
  { id: "door/barn", kind: "door", name: "BarnDoor", img: true },
  // Window frames (the solid parts around the pane)
  { id: "window/wood-frame", kind: "window", name: "WoodFrame", img: true },
  { id: "window/stone-frame", kind: "window", name: "StoneFrame", img: true },
  // Floors (used when the scene has no background image)
  { id: "floor/flagstone", kind: "floor", name: "Flagstone", img: true, size: 3 },
  { id: "floor/wood-boards", kind: "floor", name: "WoodBoards", img: true, size: 2 },
  { id: "floor/grass", kind: "floor", name: "Grass", img: true, size: 4 },
  { id: "floor/dirt", kind: "floor", name: "Dirt", img: true, size: 4 },
  { id: "floor/sand", kind: "floor", name: "Sand", img: true, size: 4 },
  { id: "floor/snow", kind: "floor", name: "Snow", img: true, size: 4 },
  { id: "floor/cobblestone", kind: "floor", name: "Cobblestone", img: true, size: 2 },
  { id: "floor/tiles", kind: "floor", name: "Tiles", size: 4 },
  // Glass
  { id: "glass/clear", kind: "glass", name: "ClearGlass", alpha: true },
  { id: "glass/frosted", kind: "glass", name: "FrostedGlass", alpha: true },
  { id: "glass/stained", kind: "glass", name: "StainedGlass", alpha: true },
];

const BY_ID = new Map(LIBRARY.map((e) => [e.id, e]));

/** Is this texture path a library texture? */
export function isLibrarySrc(src) {
  return typeof src === "string" && src.startsWith(LIBRARY_PREFIX) && BY_ID.has(src.slice(LIBRARY_PREFIX.length));
}

/** Library entry for a path ("f3d:wall/marble"), or null. */
export function libraryEntry(src) {
  return typeof src === "string" && src.startsWith(LIBRARY_PREFIX) ? BY_ID.get(src.slice(LIBRARY_PREFIX.length)) ?? null : null;
}

/** Entries of one kind (for the picker). */
export function libraryOf(kind) {
  return LIBRARY.filter((e) => e.kind === kind);
}

export const lib = (id) => LIBRARY_PREFIX + id;

/** File name of a library picture ("wall/marble" -> "wall-marble.webp"). */
export const libraryFile = (id) => `${String(id).replace("/", "-")}.webp`;

/**
 * Natural size of a library texture: how many grid squares one repeat of it covers, so bricks stay
 * brick-sized and a timber frame spans the wall. 1 for anything else (your own image files).
 */
export function librarySize(src) {
  const size = Number(libraryEntry(src)?.size);
  return size > 0 ? size : 1;
}

/** How many grid squares one floor tile covers, when the texture does not say (your own images). */
export const FLOOR_TILE_SQUARES = 3;

/** Squares covered by one repeat of a floor texture. */
export function floorSize(src) {
  return libraryEntry(src)?.size > 0 ? librarySize(src) : FLOOR_TILE_SQUARES;
}

/** Texture repeats for a floor covering a scene of `width` x `height` pixels. */
export function floorRepeat(width, height, gridSize, squares = FLOOR_TILE_SQUARES) {
  const s = Math.max(1, Number(gridSize) || 100) * Math.max(0.25, Number(squares) || FLOOR_TILE_SQUARES);
  return { x: Math.max(1, width / s), y: Math.max(1, height / s) };
}

/**
 * Ambience themes: one click sets a scene's walls, doors, window frames, glass, background ("sky")
 * colour and whether dust floats in the air.
 */
export const THEMES = Object.freeze({
  dungeon: { wallTexture: lib("wall/dungeon-stone"), doorTexture: lib("door/reinforced"), windowTexture: lib("window/stone-frame"), glassTexture: lib("glass/frosted"), sky: "#07070b", dust: true },
  tavern: { wallTexture: lib("wall/planks"), doorTexture: lib("door/wood"), windowTexture: lib("window/wood-frame"), glassTexture: lib("glass/clear"), sky: "#140c06", dust: false },
  castle: { wallTexture: lib("wall/stone-blocks"), doorTexture: lib("door/double-ornate"), windowTexture: lib("window/stone-frame"), glassTexture: lib("glass/stained"), sky: "#0a0c14", dust: false },
  cave: { wallTexture: lib("wall/cave-rock"), doorTexture: lib("door/wood"), windowTexture: lib("window/stone-frame"), glassTexture: lib("glass/frosted"), sky: "#050505", dust: true },
  village: { wallTexture: lib("wall/timber-frame"), doorTexture: lib("door/barn"), windowTexture: lib("window/wood-frame"), glassTexture: lib("glass/clear"), sky: "#101820", dust: false },
  mansion: { wallTexture: lib("wall/plaster"), doorTexture: lib("door/double-ornate"), windowTexture: lib("window/wood-frame"), glassTexture: lib("glass/stained"), sky: "#0c0a10", dust: false },
  scifi: { wallTexture: lib("wall/metal-panels"), doorTexture: lib("door/scifi"), windowTexture: lib("window/stone-frame"), glassTexture: lib("glass/clear"), sky: "#03060c", dust: false },
});
export const THEME_LIST = Object.keys(THEMES);

const STYLE_KEYS = ["wallTexture", "doorTexture", "windowTexture", "glassTexture"];
const THEME_FLOORS = { dungeon: "floor/flagstone", tavern: "floor/wood-boards", castle: "floor/flagstone", cave: "floor/dirt", village: "floor/grass", mansion: "floor/tiles", scifi: null };

/**
 * The wall style for a scene: the scene's own picks win, then its theme, then the world settings.
 * A scene (or theme) wall texture switches the wall look to "texture" for that scene.
 * @param {object} world   world settings (wallMode, wallTexture, doorTexture, ...)
 * @param {object} [scene] scene flags {theme, wallTexture, doorTexture, windowTexture, glassTexture, sky, dust}
 * @returns {object} world style with overrides, plus `sky` (css colour or null) and `dust` (boolean)
 */
export function resolveSceneStyle(world, scene = {}) {
  const theme = THEMES[scene?.theme] ?? null;
  const out = { ...world, sky: null, dust: false, theme: theme ? scene.theme : null };
  for (const k of STYLE_KEYS) {
    const v = scene?.[k] || theme?.[k];
    if (v) out[k] = v;
  }
  if (scene?.wallTexture || theme?.wallTexture) out.wallMode = "texture";
  // Floor: only drawn when the scene has no background image (see View3D#setFloorTexture)
  const themeFloor = theme ? THEME_FLOORS[scene.theme] : null;
  out.floorTexture = scene?.floorTexture || (themeFloor ? lib(themeFloor) : null);
  out.sky = scene?.sky || theme?.sky || null;
  out.dust = typeof scene?.dust === "boolean" ? scene.dust : !!theme?.dust;
  return out;
}

/** Token base styles under the standee ("mini" is the default: a painted-miniature base). */
export const TOKEN_BASES = ["mini", "bronze", "hex", "grass", "cobble", "sand", "snow", "runes", "glass", "disc", "ring", "stone", "wood", "shadow", "none"];
/** Base colour modes: the token's disposition, the main colour of its art, none (the style's own), or a #rrggbb. */
export const BASE_COLOR_MODES = ["disposition", "art", "neutral", "custom"];
/** Base heights: the standee stands on top, so a tall pedestal lifts it. */
export const BASE_HEIGHTS = Object.freeze({ low: 0.5, normal: 1, tall: 3 });

const hexColor = (v) => (typeof v === "string" && /^#?[0-9a-f]{6}$/i.test(v.trim()) ? parseInt(v.trim().replace("#", ""), 16) : null);

/**
 * Base for a token: its own picks (Token config / 3D Token HUD), else the world's.
 * @param {{baseStyle?:string, baseColorMode?:string, baseColor?:string, baseSrc?:string, baseHeight?:string}} token
 * @param {{style?:string, color?:string, height?:string}} world   world settings (color: a mode or #rrggbb)
 * @param {{disposition?:number, art?:number|null}} colors          the token's disposition colour, its art's main colour
 * @returns {{style:string, color:number|null, src:string|null, height:string}}  style "custom" when a file is set
 */
export function tokenBaseFor(token = {}, world = {}, { disposition = 0xd4ac0d, art = null } = {}) {
  const src = token?.baseSrc || null;
  const style = src ? "custom" : TOKEN_BASES.includes(token?.baseStyle) ? token.baseStyle : TOKEN_BASES.includes(world.style) ? world.style : "mini";
  let mode = BASE_COLOR_MODES.includes(token?.baseColorMode) ? token.baseColorMode : null;
  if (!mode && hexColor(token?.baseColor) !== null) mode = "custom";
  let custom = hexColor(token?.baseColor);
  if (!mode) {
    const w = world.color || "disposition";
    if (hexColor(w) !== null) {
      mode = "custom";
      custom = hexColor(w);
    } else mode = BASE_COLOR_MODES.includes(w) ? w : "disposition";
  }
  const color = mode === "neutral" ? null : mode === "art" ? art ?? disposition : mode === "custom" ? custom ?? disposition : disposition;
  const height = token?.baseHeight in BASE_HEIGHTS ? token.baseHeight : world.height in BASE_HEIGHTS ? world.height : "normal";
  return { style, color, src, height };
}

/** Is this base file a 3D model (rather than an image for the top)? */
export function isModelBase(src) {
  return typeof src === "string" && /\.(glb|gltf)(\?|$)/i.test(src);
}

/** Paths from the "World bases" setting (one per line, or separated by commas / semicolons). */
export function parseWorldBases(value) {
  return String(value ?? "").split(/[\n,;]+/).map((s) => s.trim()).filter(Boolean);
}

/** Foundry scene weather ids we draw in 3D, and how. */
export const WEATHER = Object.freeze({
  rain: { kind: "rain", count: 1400, speed: 9 },
  rainStorm: { kind: "rain", count: 2600, speed: 13 },
  snow: { kind: "snow", count: 1200, speed: 1.2 },
  blizzard: { kind: "snow", count: 2600, speed: 3 },
  leaves: { kind: "leaves", count: 260, speed: 0.9 },
  fog: { kind: "fog", count: 70, speed: 0.15 },
});

/** Weather settings for a Foundry weather id (null = none / unknown). */
export function weatherFor(id) {
  return WEATHER[id] ?? null;
}

/**
 * Torch-like flicker for a light's animation type: a smooth pseudo-random multiplier in
 * [1 - depth, 1]. `t` in seconds, `seed` keeps lights out of step.
 */
export function flickerFactor(type, t, seed = 0) {
  const depth = { torch: 0.22, flame: 0.3, fairy: 0.15, candle: 0.18, ghost: 0.25 }[type];
  if (!depth) return 1;
  const n = 0.5 * Math.sin(t * 7.3 + seed) + 0.3 * Math.sin(t * 13.1 + seed * 2.1) + 0.2 * Math.sin(t * 23.7 + seed * 0.7);
  return 1 - depth * (0.5 + 0.5 * n);
}
