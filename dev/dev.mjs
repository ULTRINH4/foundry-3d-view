/**
 * Standalone dev page: renders dev/sample-scene.json with the same renderer, toolbar and pointer
 * interaction the module uses inside Foundry. Map, tile and token art are generated on a canvas
 * so the repo carries no images. The page plays the Foundry side: it owns the documents, answers
 * the interaction callbacks and computes fog with the pure line-of-sight code.
 *
 * URL params: ?topdown=1  ?player=1  ?az=<deg>  ?paint=1  ?cutaway=1 (The Sims cutaway)  ?cut=up|cutaway|down  ?select=<tokenId>  ?selftest=1
 *             ?walls=map|texture|flat  ?camera=tactics  ?sprites=camera|billboard|standee
 *             ?scene=demo  the module's own demo scene (assets/demo) instead of the sample, with its pictures and its theme
 */
import * as THREE from "../vendor/three/three.module.js";
import { View3D } from "../scripts/render/view3d.mjs";
import { createHud } from "../scripts/ui/hud.mjs";
import { saveTextFile, pickFile } from "../scripts/ui/files.mjs";
import { createInteraction } from "../scripts/ui/interact.mjs";
import { modelFromJSON } from "../scripts/core/scene-model.mjs";
import { getHeight } from "../scripts/core/heights.mjs";
import { writeHeightFile, readHeightFile, fitHeightMap, heightFileName } from "../scripts/core/height-file.mjs";
import { tokenModelData } from "../scripts/core/character.mjs";
import { drawDungeon, drawToken, drawBalcony, drawRug, drawRoof, drawBricks, drawPlanks, drawSpriteSheet } from "./art.mjs";
import { losVisibilityTest, visibleCells, fogStates, FOG, computeLOS, pointInPolygon } from "../scripts/core/vision.mjs";
import { lightLevels } from "../scripts/core/lighting.mjs";
import { reachable, attackRing, wallBlocker, diagonalCostFor } from "../scripts/core/movement.mjs";
import { gridSquares, DIAGONALS, formatDistance } from "../scripts/core/scene-extras.mjs";
import { canvasToWorld, canvasToCell, tokenCenter } from "../scripts/core/coords.mjs";
import { SUN_DIR } from "../scripts/core/quality.mjs";
import { resolveSceneStyle, LIBRARY } from "../scripts/core/library.mjs";
import { createAssetTool, placements } from "../scripts/ui/assets.mjs";
import { demoWalls, demoTokens, demoTiles, demoLights } from "../scripts/core/demo-scene.mjs";

const params = new URLSearchParams(location.search);
// ?scene=demo: the demo scene the module ships, read by the code that builds it in Foundry
const DEMO = params.get("scene") === "demo" ? "../assets/demo" : null;
const [file, lang] = await Promise.all([
  fetch(DEMO ? `${DEMO}/scene.json` : "./sample-scene.json").then((r) => r.json()),
  fetch("../lang/en.json").then((r) => r.json()),
]);
const t = (k) => lang[k] ?? k;
const numbered = (docs, prefix) => docs.map((d, i) => ({ _id: `${prefix}${i + 1}`, ...d }));
const json = !DEMO ? file : {
  ...file,
  background: { src: `${DEMO}/map.webp` },
  walls: numbered(demoWalls(file), "w"),
  tokens: demoTokens(file, { dir: DEMO }).map((d, i) => ({ _id: file.tokens[i].key, ...d })),
  tiles: numbered(demoTiles(file, { dir: DEMO }), "tile"),
  lights: numbered(demoLights(file), "light"),
};

const model = modelFromJSON(json);
const art = {
  "gen:dungeon": () => drawDungeon(model),
  "gen:balcony": () => drawBalcony(model),
  "gen:rug": () => drawRug(),
  "gen:roof": () => drawRoof(),
};
// The sample's pictures are drawn here; the demo scene comes with its own files.
if (!DEMO) {
  const groundArt = art["gen:dungeon"]();
  model.background.src = groundArt;
  for (const lv of model.levels) lv.background.src = lv.background.src === "gen:dungeon" ? groundArt : art[lv.background.src]?.() ?? null;
  for (const tile of model.tiles) tile.src = art[tile.src]?.() ?? null;
  for (const tok of model.tokens) {
    tok.src = drawToken(tok);
    if (tok.sheet) tok.sheet.src = drawSpriteSheet("#8e44ad");
  }
}

const overlay = document.getElementById("f3d-overlay");
let playerView = params.has("player");
const wallArt = {
  "gen:brick": drawBricks(),
  "gen:planks": drawPlanks(),
  // A 2:1 wall strip (baseboard and moulding) for the rectangular-texture check.
  "gen:wide": (() => {
    const c = document.createElement("canvas");
    c.width = 256;
    c.height = 128;
    const g = c.getContext("2d");
    g.fillStyle = "#8a7558";
    g.fillRect(0, 0, 256, 128);
    g.fillStyle = "#4b3a2a";
    g.fillRect(0, 100, 256, 28);
    g.fillRect(0, 0, 256, 12);
    return c.toDataURL();
  })(),
};
const wallMode = params.get("walls") ?? "map";
const view = new View3D(overlay.querySelector(".f3d-viewport"), {
  isGM: !playerView,
  preserveDrawingBuffer: true,
  wallMode,
  wallTexture: "gen:brick",
  doorTexture: wallMode === "texture" ? "gen:planks" : "",
  resolveSrc: (src) => wallArt[src] ?? src,
  cameraMode: params.get("camera") ?? "free",
  spriteFacing: params.get("sprites") ?? "camera",
});
// ?theme=<dungeon|tavern|castle|cave|village|mansion|scifi>  ?weather=<rain|snow|fog|leaves|...>
const devTheme = params.get("theme") ?? (DEMO ? file.theme : null);
if (devTheme) {
  const st = resolveSceneStyle({ wallMode, wallTexture: "gen:brick", doorTexture: "", windowTexture: "", glassTexture: "" }, { theme: devTheme });
  Object.assign(view.options, { wallMode: st.wallMode, wallTexture: st.wallTexture, doorTexture: st.doorTexture, windowTexture: st.windowTexture, glassTexture: st.glassTexture });
  view.setSky(st.sky);
}
await view.load(model);
// ?characters=1: hero, mage and goblin as 3D characters (animated, only walking, without animation)
if (params.has("characters")) {
  const { characterFile } = await import("./character.mjs");
  for (const [id, clips, rotation] of [["hero", "both", 0], ["mage", "walk", -45], ["goblin", "none", 90]]) {
    const tok = model.tokens.find((tk) => tk.id === id);
    tok.rotation = rotation;
    tok.model = tokenModelData({ modelSrc: params.get("model") || (await characterFile({ clips })) });
    await view.upsertToken(tok);
  }
}
if (devTheme) view.setDust(resolveSceneStyle({}, { theme: devTheme }).dust);
if (params.has("weather")) view.setWeather(params.get("weather"));

/* --- the "Foundry" side ---------------------------------------------------------------------- */

const controlled = new Set();
let explored = null;
const isFriendly = (tok) => tok?.disposition === 1;

/** Vision: friendly tokens see by line of sight; in the dark only within 12 squares. */
function computeFog() {
  const g = model.grid;
  const sources = model.tokens.filter(isFriendly).map((tok) => {
    const c = tokenCenter(g, tok);
    return { x: c.x, y: c.y, radius: model.darkness > 0.5 ? 12 * g.size : Infinity };
  });
  const test = losVisibilityTest(sources, model.walls.filter((w) => (w.levelIndex ?? 0) === 0), g);
  const fog = fogStates(explored, visibleCells(g, test));
  explored = fog.explored;
  return fog.states;
}

/** Light map like Foundry's: scene lights + token lights, clipped by walls with our line of sight. */
function computeLightMap(states) {
  const g = model.grid;
  if (!(model.darkness >= 0.05) || params.has("nolightmap")) return view.setLightMap(null);
  const groundWalls = model.walls.filter((w) => (w.levelIndex ?? 0) === 0);
  const bounds = { x: g.sceneX, y: g.sceneY, width: g.sceneWidth, height: g.sceneHeight };
  const px = (units) => (units / g.distance) * g.size;
  const sources = model.lights.map((l) => {
    let x = l.x, y = l.y;
    if (l.tokenId) {
      const tok = model.tokens.find((tk) => tk.id === l.tokenId);
      if (!tok) return null;
      ({ x, y } = tokenCenter(g, tok));
    }
    const poly = computeLOS({ x, y }, groundWalls, { radius: px(Math.max(l.dim, l.bright)), bounds });
    return { x, y, bright: px(l.bright), dim: px(l.dim), contains: (cx, cy) => pointInPolygon(cx, cy, poly) };
  }).filter(Boolean);
  const vision = states ? Uint8Array.from(states, (s) => (s === FOG.VISIBLE ? 1 : 0)) : null;
  view.setLightMap(lightLevels(g, sources), { vision });
}

function refreshVisibility() {
  const g = model.grid;
  const states = playerView ? computeFog() : null;
  view.setFog(states);
  computeLightMap(states);
  for (const tok of model.tokens) {
    let visible = true;
    if (playerView) {
      const cell = canvasToCell(g, tok.x + g.size / 2, tok.y + g.size / 2);
      const seen = cell && states[cell.row * g.cols + cell.col] === FOG.VISIBLE;
      visible = !tok.hidden && (isFriendly(tok) || seen);
    }
    view.setTokenVisibility(tok.id, visible, !playerView && tok.hidden);
    view.setTokenSelected(tok.id, controlled.has(tok.id));
  }
  const focus = model.tokens.filter((tok) => (playerView ? isFriendly(tok) : controlled.has(tok.id)));
  view.setRoofFocus(focus.map((tok) => tokenCenter(g, tok)));
  document.getElementById("dev-status").textContent = playerView ? "Viewing as player (fog on)" : "Viewing as GM";
}

function setPlayerView(on) {
  playerView = on;
  view.options.isGM = !on;
  for (const w of model.walls) view.upsertWall({ ...w });
  refreshVisibility();
}

function moveToken(id, cell, path = null) {
  const tok = model.tokens.find((tk) => tk.id === id);
  tok.x = model.grid.sceneX + cell.col * model.grid.size;
  tok.y = model.grid.sceneY + cell.row * model.grid.size;
  if (path && path.length > 1) view.moveTokenAlong(id, path); // walk square by square
  else view.moveToken(id, { x: tok.x, y: tok.y });
  refreshVisibility();
  setTimeout(() => interaction?.refresh(), 0);
}

/** Fire Emblem-style range for the dev page (same rules as in Foundry). */
function computeRange(id) {
  const g = model.grid;
  const tok = model.tokens.find((tk) => tk.id === id);
  if (!tok) return null;
  const start = canvasToCell(g, tok.x + g.size / 2, tok.y + g.size / 2);
  const occupied = new Set();
  for (const o of model.tokens) {
    if (o.id === id || o.hidden || o.disposition === tok.disposition || (o.levelIndex ?? 0) !== (tok.levelIndex ?? 0)) continue;
    const c = canvasToCell(g, o.x + g.size / 2, o.y + g.size / 2);
    if (c) occupied.add(c.row * g.cols + c.col);
  }
  const blocked = wallBlocker(model.walls.filter((w) => (w.levelIndex ?? 0) === 0), g);
  const reach = reachable(g, start, 6, {
    blocked,
    heights: model.heights,
    climbUnits: 2.5 + 1e-6,
    diagonalCost: diagonalCostFor(DIAGONALS.ALTERNATING_1),
    occupied,
  });
  return { reach, attack: attackRing(g, reach, 1, { blocked }) };
}

function toggleDoor(id) {
  const door = model.walls.find((w) => w.id === id);
  if (!door || !door.door) return;
  if (door.ds === 2 && playerView) return; // locked
  door.ds = door.ds === 1 ? 0 : 1;
  view.upsertWall({ ...door });
  refreshVisibility();
}

refreshVisibility();

// Stand-ins for Foundry's interface: ?light=1 for its light theme, ?scale=1.25 for its interface
// scale; devDock is what the toolbar keeps clear of (the self-test puts a fake hotbar there).
if (params.has("light")) overlay.classList.add("f3d-light");
if (params.has("scale")) overlay.style.setProperty("--ui-scale", params.get("scale"));
const devDock = { anchor: null, obstacles: [] };

const hud = createHud(overlay, {
  view,
  t,
  isGM: true,
  step: 2.5,
  unitLabel: "ft",
  levels: model.levels,
  initial: { cutMode: params.get("cut") ?? (params.has("cutaway") ? "cutaway" : "up"), showRoofs: true, cameraMode: params.get("camera") ?? "free" },
  getWalls: () => model.walls.filter((w) => (w.levelIndex ?? 0) === 0),
  onHeightsChanged: (h) => (model.heights = h),
  onExportHeights: () => saveTextFile(heightFileName(json.name), writeHeightFile(model.heights, { scene: json.name, distance: model.grid.distance, units: "ft" })),
  onImportHeights: async () => {
    const picked = await pickFile(".json,application/json");
    if (picked) hud.applyHeights(fitHeightMap(readHeightFile(await picked.text()), { ...model.grid, units: "ft" }));
  },
  onToggleMove: () => interaction?.toggleMoveMode(),
  canMove: false,
  onToggleAssets: () => assets?.toggle(),
  onToggleWindowed: () => overlay.classList.toggle("f3d-windowed"),
  getDock: () => (overlay.classList.contains("f3d-windowed") ? {} : devDock),
});

// GM asset tool: props become tiles of the dev scene
let assetCount = 0;
const assetTemplate = model.tiles.find((tl) => tl.model);
const assets = createAssetTool(overlay, view, {
  t,
  isBusy: () => hud.state.painting,
  onPlace: (items) => {
    for (const it of items) {
      const size = model.grid.size * it.scale;
      const tile = { ...assetTemplate, id: `asset${++assetCount}`, x: model.grid.sceneX + (it.col + 0.5) * model.grid.size - size / 2,
        y: model.grid.sceneY + (it.row + 0.5) * model.grid.size - size / 2, width: size, height: size, rotation: it.rotation, model: it.model };
      model.tiles.push(tile);
      view.upsertTile(tile);
    }
  },
  onTransform: (id, change) => {
    const tile = model.tiles.find((tl) => tl.id === id);
    if (!tile) return;
    if (change.rotation !== undefined) tile.rotation = change.rotation;
    if (change.scale !== undefined) {
      const size = model.grid.size * change.scale, cx = tile.x + tile.width / 2, cy = tile.y + tile.height / 2;
      Object.assign(tile, { x: cx - size / 2, y: cy - size / 2, width: size, height: size });
    }
    view.upsertTile(tile);
  },
  onDelete: (id) => {
    model.tiles.splice(model.tiles.findIndex((tl) => tl.id === id), 1);
    view.removeTile(id);
  },
  getTile: (id) => {
    const tile = model.tiles.find((tl) => tl.id === id);
    return tile ? { rotation: tile.rotation, scale: tile.width / model.grid.size } : null;
  },
});

// eslint-disable-next-line prefer-const
let interaction = null;
interaction = createInteraction(view, {
  isBusy: () => hud.state.painting || !!assets.placing,
  getControlled: () => [...controlled],
  canControl: (id) => !playerView || isFriendly(model.tokens.find((tk) => tk.id === id)),
  onSelectToken: (id, additive) => {
    if (!additive) controlled.clear();
    controlled.add(id);
    refreshVisibility();
    interaction.refresh();
  },
  onReleaseAll: () => {
    controlled.clear();
    refreshVisibility();
    interaction.refresh();
  },
  onMoveToken: moveToken,
  onToggleDoor: toggleDoor,
  computeRange,
  canMoveAnywhere: () => !playerView,
  onBlocked: () => (document.getElementById("dev-status").textContent = "Out of range"),
  onMoveModeChange: (on) => hud.setMoveActive(on),
  onMoveAvailable: (on) => hud.setMoveEnabled(on),
  onCycleWalls: () => hud.cycleWalls(),
  onPing: (point) => view.overlays.ping(point.x, point.y),
  onStepToken: (id, cell) => {
    const r = computeRange(id);
    if (r && !r.reach.has(cell.row * model.grid.cols + cell.col)) return;
    moveToken(id, cell);
  },
  measure: (a, b) => {
    const dh = getHeight(model.heights, b.col, b.row) - getHeight(model.heights, a.col, a.row);
    return formatDistance(gridSquares(a, b, DIAGONALS.ALTERNATING_1), model.grid.distance, "ft", dh);
  },
});

if (params.has("az")) view.rotateBy(Number(params.get("az")), { animate: false });
if (params.has("topdown")) hud.button("topDown").click();
if (params.has("paint")) hud.button("painting").click();
if (params.has("gm")) hud.button("gm").click();
if (params.has("assets")) hud.button("assets").click();
if (params.has("more")) setTimeout(() => hud.button("more").click(), 500); // needs a narrow window
if (params.has("help")) hud.toggleHelp(true);
if (params.has("windowed")) hud.button("windowed").click();
if (params.has("select")) {
  controlled.add(params.get("select"));
  refreshVisibility();
}
if (params.has("select")) interaction.refresh();
if (params.has("select") && params.has("hover")) interaction.setMoveMode(params.get("select"));
if (params.has("hover")) {
  // Screenshot helper: cursor + path arrow from the selected token, e.g. ?select=hero&hover=8,7
  const [col, row] = params.get("hover").split(",").map(Number);
  const { pathTo } = await import("../scripts/core/movement.mjs");
  view.setCursor({ col, row });
  if (interaction.range) view.showPath(pathTo(model.grid, interaction.range.reach, { col, row }));
}

/* --- dev panel (simulated hooks) ------------------------------------------------------------- */
document.getElementById("dev-door").addEventListener("click", () => toggleDoor("w15"));
let heroStep = 0;
document.getElementById("dev-move").addEventListener("click", () => {
  const path = [[6, 5], [7, 6], [8, 5], [5, 5]];
  const [col, row] = path[heroStep++ % path.length];
  moveToken("hero", { col, row });
});
document.getElementById("dev-player").addEventListener("click", () => setPlayerView(!playerView));
const WALL_MODES_CYCLE = ["map", "texture", "flat"];
document.getElementById("dev-walls").addEventListener("click", () => {
  const next = WALL_MODES_CYCLE[(WALL_MODES_CYCLE.indexOf(view.options.wallMode) + 1) % 3];
  view.setWallStyle({ wallMode: next, doorTexture: next === "texture" ? "gen:planks" : "" });
  document.getElementById("dev-status").textContent = `Walls: ${next}`;
});
document.getElementById("dev-dark").addEventListener("click", () => {
  model.darkness = model.darkness > 0.5 ? 0 : 0.8;
  view.setLights(model.lights, model.darkness);
  refreshVisibility();
});

/** Select one token (or none), the way a click on it does. */
function select(id) {
  controlled.clear();
  if (id) controlled.add(id);
  refreshVisibility();
  interaction.refresh();
}

window.__f3d = { view, model, hud, interaction, controlled, assets, select, moveToken, toggleDoor, devDock };

/* --- self test ------------------------------------------------------------------------------- */
if (params.has("selftest")) {
  runSelfTest()
    .catch((e) => ({ error: String(e && e.stack || e) }))
    .then((results) => {
      document.body.dataset.selftest = JSON.stringify(results);
      document.getElementById("dev-status").textContent = "selftest " + JSON.stringify(results);
    });
}

/** Exercises live updates and pointer interaction the way a user would (synthetic clicks). */
async function runSelfTest() {
  const r = {};
  // Step the render loop by hand (headless rAF timing is unreliable) - 33 ms per frame.
  const frames = async (n = 30) => {
    for (let i = 0; i < n; i++) view._loop(view._last + 33);
  };
  const canvas = view.renderer.domElement;
  canvas.setPointerCapture = canvas.releasePointerCapture = () => {}; // synthetic events have no real pointer
  const screenOf = (v) => {
    view.camera.updateMatrixWorld();
    const p = v.clone().project(view.camera);
    const b = canvas.getBoundingClientRect();
    return { x: b.left + ((p.x + 1) / 2) * b.width, y: b.top + ((1 - p.y) / 2) * b.height };
  };
  const pointer = (type, { x, y }, button = 0) => canvas.dispatchEvent(new PointerEvent(type, {
    clientX: x, clientY: y, button, buttons: 0, pointerId: 1, pointerType: "mouse", isPrimary: true, bubbles: true, cancelable: true,
  }));
  const click = (pt, button = 0) => {
    pointer("pointerdown", pt, button);
    pointer("pointerup", pt, button);
  };
  const cellScreen = (col, row) => {
    const g = model.grid;
    const w = canvasToWorld(g, g.sceneX + (col + 0.5) * g.size, g.sceneY + (row + 0.5) * g.size);
    return screenOf(new THREE.Vector3(w.x, getHeight(model.heights, col, row) / g.distance, w.z));
  };

  // 1. door via hook
  const before = view.walls.get("w15").door.target;
  toggleDoor("w15");
  r.doorSwingsOnUpdate = Math.abs(view.walls.get("w15").door.target - before - Math.PI / 2) < 1e-6;
  toggleDoor("w15");

  // 2. select the hero by clicking its standee, move it by clicking a square, ruler on hover
  hud.button("topDown").click();
  await frames(30);
  const hero = view.tokens.get("hero");
  const heroPt = screenOf(hero.group.position.clone().add(new THREE.Vector3(0, 0.1, 0)));
  click(heroPt);
  r.clickSelectsToken = controlled.has("hero") && hero.ring.visible;
  r.selectDoesNotShowRange = !interaction.moveMode && !view.moveMesh?.visible;
  const heroX0 = model.tokens.find((tk) => tk.id === "hero").x;
  click(cellScreen(7, 7));
  r.floorClickOutsideMoveModeIgnored = model.tokens.find((tk) => tk.id === "hero").x === heroX0;
  click(heroPt); // second click on the selected token: move mode
  r.secondClickEntersMoveMode = interaction.moveMode === "hero" && view.moveMesh?.visible && hud.button("move").classList.contains("active");
  click(cellScreen(7, 7));
  r.clickMovesToken = model.tokens.find((tk) => tk.id === "hero").x === model.grid.sceneX + 7 * model.grid.size;
  r.moveModeEndsAfterMove = !interaction.moveMode && !view.moveMesh?.visible && !hud.button("move").classList.contains("active");
  await frames(40);
  interaction.setHovering(true);
  window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyM", key: "m", bubbles: true }));
  r.mKeyEntersMoveMode = interaction.moveMode === "hero";
  pointer("pointermove", cellScreen(3, 3));
  r.rulerShown = view.rulerLabel.style.display === "block" && /ft/.test(view.rulerLabel.textContent);
  r.rulerLabel = view.rulerLabel.textContent;
  window.dispatchEvent(new KeyboardEvent("keydown", { code: "Escape", key: "Escape", bubbles: true }));
  r.escLeavesMoveModeKeepsSelection = !interaction.moveMode && controlled.has("hero");
  hud.button("move").click();
  r.toolbarMoveButton = interaction.moveMode === "hero";
  click(cellScreen(7, 7), 2);
  r.rightClickLeavesMoveMode = !interaction.moveMode && controlled.has("hero");
  interaction.setHovering(false);
  click(cellScreen(7, 7), 2);
  r.rightClickReleases = controlled.size === 0 && !hero.ring.visible;

  // 3. click the closed door to open it
  const doorPos = new THREE.Vector3();
  view.walls.get("w15").mesh.getWorldPosition(doorPos);
  click(screenOf(doorPos));
  r.clickOpensDoor = model.walls.find((w) => w.id === "w15").ds === 1;
  toggleDoor("w15");

  // 4. paint heights with a 3x3 brush, then undo
  hud.button("painting").click();
  hud.button("brush-3").click();
  const h0 = model.heights;
  click(cellScreen(11, 9));
  r.brushPaints9 = model.heights.data.filter((v, i) => v !== h0.data[i]).length === 9;
  hud.button("undo").click();
  r.undoRestores = model.heights.data.every((v, i) => v === h0.data[i]);
  // the same heights as a file: out with Export, in with Import, as one step of Undo. The browser's
  // own windows are played here: a download is caught, a file is handed over (or the window closed)
  {
    const link = HTMLAnchorElement.prototype, field = HTMLInputElement.prototype;
    let saved = null, asked = null, offered = null;
    link.click = function () {
      saved = { name: this.download, href: this.href };
    };
    field.click = function () {
      asked = this.accept;
      const box = new DataTransfer();
      if (offered) box.items.add(offered);
      this.files = box.files;
      this.dispatchEvent(new Event(offered ? "change" : "cancel"));
    };
    const importFile = async (f) => {
      offered = f;
      hud.button("importHeights").click();
      await new Promise((ok) => setTimeout(ok, 50));
    };
    const same = () => model.heights.data.every((v, i) => v === h0.data[i]);
    hud.button("exportHeights").click();
    const drawing = JSON.parse(await fetch(saved.href).then((x) => x.text()));
    r.heightsExported = saved.name === "sample-dungeon-heights.json" && drawing.heights.length === model.grid.rows && drawing.heights.flat().every((v, i) => v === h0.data[i]);
    drawing.heights[9][11] += 7.5;
    await importFile(new File([JSON.stringify(drawing)], "by-hand.json"));
    r.heightsImported = asked.includes(".json") && getHeight(model.heights, 11, 9) === getHeight(h0, 11, 9) + 7.5
      && model.heights.data.filter((v, i) => v !== h0.data[i]).length === 1 && view.terrainYAt(model.grid.sceneX + 1150, model.grid.sceneY + 950) === getHeight(model.heights, 11, 9) / model.grid.distance;
    hud.button("undo").click();
    r.importIsOneUndoStep = same();
    const steps = hud.history.size;
    await importFile(null);
    r.importGivenUp = same() && hud.history.size === steps;
    delete link.click;
    delete field.click;
  }
  hud.setBrush(1);
  hud.button("painting").click();
  hud.button("topDown").click();

  // 5. walls: up -> cutaway (The Sims: front walls of each room) -> down -> up
  view.resetCamera();
  hud.cycleWalls();
  await frames(40);
  const cuts = [...view.walls.values()].map((w) => w.cut);
  r.cutawayLowersSome = view.cutMode === "cutaway" && cuts.some((c) => c < 0.5) && cuts.some((c) => c > 0.99);
  r.cutawayCapsDrawn = (view.capMesh?.count ?? 0) > 0;
  const cutA = new Set([...view.walls].filter(([, w]) => w.cut < 0.5).map(([id]) => id));
  view.rotateBy(180, { animate: false });
  await frames(40);
  const cutB = new Set([...view.walls].filter(([, w]) => w.cut < 0.5).map(([id]) => id));
  // Turning around: walls that were in front are now at the back and come back up
  r.cutawayFollowsCamera = cutB.size > 0 && [...cutA].some((id) => !cutB.has(id)) && [...cutB].some((id) => !cutA.has(id));
  view.rotateBy(-180, { animate: false });
  hud.cycleWalls();
  await frames(40);
  r.wallsDownAll = view.cutMode === "down" && [...view.walls.values()].every((w) => w.height * w.cut <= view.options.cutawayHeight + 0.02);
  hud.cycleWalls();
  await frames(40);
  r.cutawayRestores = view.cutMode === "up" && [...view.walls.values()].every((w) => w.cut > 0.95);
  r.capsGoneWhenUp = (view.capMesh?.count ?? 0) === 0;

  // 6. tiles and roofs: the roof over room C fades when a focus token stands under it
  r.tilesBuilt = view.tiles.size === 5;
  const tree = view.tiles.get("tree1");
  r.modelTileBuilt = !!tree?.isModel && !!tree.mesh && tree.mesh.children.length >= 3;
  r.modelOnRaisedGround = Math.abs(tree.group.position.y - 1) < 1e-6; // outside rock is 5 ft high
  r.carStretchedToFootprint = Math.abs(view.tiles.get("car1").group.scale.z - 2) < 1e-6;
  view.setRoofFocus([{ x: model.grid.sceneX + 5.5 * model.grid.size, y: model.grid.sceneY + 11.5 * model.grid.size }]);
  await frames(40);
  r.roofFadesOverToken = view.tiles.get("roofC").group.visible === false;
  view.setRoofFocus([]);
  await frames(40);
  r.roofBackWithoutToken = view.tiles.get("roofC").group.visible === true;

  // 7. levels: hiding the balcony level hides its floor, railing and archer
  view.setLevelCutoff(0);
  const railing = model.walls.find((w) => w.levelIndex === 1);
  r.levelCutoffHides = !view.tokens.get("archer").group.visible && view.levelFloors.length === 1 &&
    view.levelFloors.every((f) => !f.mesh.visible) && !view.isWallShown(railing.id);
  view.setLevelCutoff(Infinity);
  r.archerOnBalcony = Math.abs(view.tokens.get("archer").target.y - 2) < 1e-6;

  // 8. lights and darkness
  view._updateLights();
  r.lightsActive = view.lightPool.filter((l) => l.intensity > 0).length >= 3;

  // 8b. wall looks: map (default) -> texture (+ per-wall override) -> flat
  r.wallsInheritMap = view.wallMaterialKeyOf("w1") === "map";
  view.setWallStyle({ wallMode: "texture", doorTexture: "gen:planks" });
  r.wallsTextured = view.wallMaterialKeyOf("w1") === "tex:repeat:1:gen:brick" && view.wallMaterialKeyOf("w15") === "door:fit:gen:planks";
  const w2 = model.walls.find((w) => w.id === "w2");
  view.upsertWall({ ...w2, texture: "gen:planks" });
  r.perWallTexture = view.wallMaterialKeyOf("w2") === "tex:repeat:1:gen:planks" && view.wallMaterialKeyOf("w1") === "tex:repeat:1:gen:brick";
  // a wall texture flag on a door doesn't change the door; its own door texture does
  const w15 = model.walls.find((w) => w.id === "w15");
  view.upsertWall({ ...w15, texture: "gen:brick" });
  r.doorIgnoresWallTexture = view.wallMaterialKeyOf("w15") === "door:fit:gen:planks";
  view.upsertWall({ ...w15, doorTexture: "gen:brick", doorTextureMode: "repeat" });
  r.doorOwnTexture = view.wallMaterialKeyOf("w15") === "door:repeat:gen:brick";
  view.upsertWall({ ...w15 });
  // rectangular texture: the tile keeps the image's proportions (2:1 image -> twice as wide)
  view.upsertWall({ ...w2, texture: "gen:wide", textureFit: "height" });
  r.rectTextureKey = view.wallMaterialKeyOf("w2") === "tex:height:1:gen:wide";
  await new Promise((ok) => setTimeout(ok, 50));
  frames(2);
  r.wallTextureLoaded = !!view.wallMaterials.get("tex:repeat:1:gen:brick")?.map;
  const wideP = view.wallMaterials.get("tex:height:1:gen:wide")?.userData.texUniforms?.f3dTexP.value;
  r.rectTextureKeepsProportions = !!wideP && Math.abs(wideP.y / wideP.x - 2) < 1e-6 && wideP.z === 1;
  view.upsertWall({ ...w2 });
  view.setWallStyle({ wallMode: "flat", doorTexture: "" });
  r.wallsFlat = view.wallMaterialKeyOf("w1") === "flat" && view.wallMaterialKeyOf("w15") === "door";
  r.defaultDoorTexture = !!view.walls.get("w15").mesh.material.map;
  view.setWallStyle({ wallMode: "map" });
  r.wallsBackToMap = view.wallMaterialKeyOf("w1") === "map" && [...view.walls.values()].filter((w) => w.instanced).length > 20;

  // 8c. wall kinds: window opening, invisible glass, half wall
  const win = view.walls.get("w21");
  r.windowHasOpening = !!win?.isWindow && win.object.children.length === 3;
  const inv = view.walls.get("w27");
  r.invisibleWallIsGlass = !!inv && inv.materialKey === "glass" && inv.mesh.material.transparent;
  const half = view.walls.get("w26");
  r.halfWallIsHalf = !!half && Math.abs(half.height - 0.5) < 1e-6;
  view.setWallStyle({ invisibleWalls: "hide", windowOpenings: false });
  r.invisibleCanBeHidden = !view.walls.has("w27");
  r.windowCanBeSolid = view.walls.get("w21")?.instanced === true;
  view.setWallStyle({ invisibleWalls: "glass", windowOpenings: true });
  r.wallKindsRestored = view.walls.has("w27") && !!view.walls.get("w21")?.isWindow;

  // 8d. tactics camera, sprite facing modes, directional sprite sheet
  hud.button("tactics").click();
  r.tacticsIsOrthographic = view.camera.isOrthographicCamera === true && view.cameraMode === "tactics";
  const yawDeg = () => ((view.cameraYaw() * 180) / Math.PI + 360) % 360;
  r.tacticsOnDiagonal = Math.abs(((yawDeg() - 45) % 90 + 90) % 90) < 0.5;
  const mage = view.tokens.get("mage");
  frames(2);
  const rowBefore = mage.sheetRow;
  const y0 = yawDeg();
  view.rotateBy(90);
  frames(40); // animated turn
  r.tacticsTurns90 = Math.abs(((yawDeg() - y0 + 360) % 360) - 90) < 0.5;
  view.rotateBy(90);
  frames(40);
  r.sheetRowChangesWithView = mage.sheetRow !== rowBefore && mage.sheetRow >= 0;
  r.sheetCellSized = Math.abs(mage.sheetTex.repeat.x - 0.5) < 1e-6 && Math.abs(mage.sheetTex.repeat.y - 0.25) < 1e-6;
  const seenCols = new Set();
  for (let i = 0; i < 20; i++) {
    frames(1);
    seenCols.add(mage.sheetCol);
  }
  r.sheetAnimates = seenCols.size === 2; // 2 frames at 4 fps over ~0.66 s
  view.setSpriteFacing("billboard");
  frames(2);
  r.billboardTilts = Math.abs(mage.pivot.rotation.x + (Math.PI / 2 - (90 - 30) * Math.PI / 180)) < 0.02;
  view.setSpriteFacing("standee");
  frames(2);
  r.standeeFollowsRotation = Math.abs(mage.yaw.rotation.y - (-270 * Math.PI / 180)) < 1e-6;
  view.setSpriteFacing("camera");
  r.raycastWorksInTactics = !!view.pickCell(canvas.getBoundingClientRect().width / 2, canvas.getBoundingClientRect().height / 2);
  hud.button("tactics").click();
  r.backToPerspective = view.camera.isPerspectiveCamera === true;

  // 8e. Foundry-like light map
  r.lightMapOn = view.lightMapOn === true && view.fogUniforms.f3dLightOn.value === 1;
  const lg = model.grid;
  const cellOf = (col, row) => view.lightLevels[row * lg.cols + col];
  r.brazierLitBright = cellOf(19, 4) === 255; // brazier on the dais
  r.farCornerDark = cellOf(23, 15) === 0; // rock far from every light
  r.wallBlocksLight = cellOf(10, 9) === 0; // outside room A, behind its wall from the hero's torch
  model.darkness = 0;
  view.setLights(model.lights, 0);
  refreshVisibility();
  r.daylightNoLightMap = view.lightMapOn === false;
  model.darkness = 0.55;
  view.setLights(model.lights, 0.55);
  refreshVisibility();

  // 8f. Fire Emblem-style movement
  view.setTopDown(false);
  view.resetCamera();
  frames(5);
  const heroTok = model.tokens.find((tk) => tk.id === "hero");
  const heroCell0 = canvasToCell(model.grid, heroTok.x + 50, heroTok.y + 50);
  controlled.clear();
  controlled.add("hero");
  interaction.refresh();
  interaction.setMoveMode("hero");
  r.feBlueAndRedShown = view.moveMesh?.visible && view.moveMesh.count > 10 && view.attackMesh?.count > 0;
  r.feRangeBlockedByWalls = !interaction.range.reach.has(heroCell0.row * model.grid.cols + 12); // corridor door closed / walls
  interaction.setHovering(true);
  pointer("pointermove", cellScreen(4, 5)); // start the cursor in the middle of room A
  const key = (code) => window.dispatchEvent(new KeyboardEvent("keydown", { code, key: code, bubbles: true }));
  const cursorBefore = { ...(interaction.cursor ?? heroCell0) };
  key("ArrowRight");
  const c1 = interaction.cursor;
  r.feKeyboardCursorMoves = !!c1 && Math.abs(c1.col - cursorBefore.col) + Math.abs(c1.row - cursorBefore.row) === 1;
  // "up" follows the camera: rotate 180° and "up" must go the other way
  key("ArrowUp");
  const up1 = { ...interaction.cursor };
  key("ArrowDown");
  view.rotateBy(180, { animate: false });
  key("ArrowUp");
  const up2 = { ...interaction.cursor };
  key("ArrowDown");
  r.feCursorRelativeToCamera = (up1.col - c1.col) === -(up2.col - c1.col) && (up1.row - c1.row) === -(up2.row - c1.row);
  view.rotateBy(-180, { animate: false });
  // move the cursor two squares right of the hero and confirm with Enter
  for (let i = 0; i < 1; i++) key("ArrowRight");
  r.fePathArrowShown = !!view.pathMesh;
  const target = { ...interaction.cursor };
  key("Enter");
  r.feEnterMovesToken = heroTok.x === model.grid.sceneX + target.col * model.grid.size && heroTok.y === model.grid.sceneY + target.row * model.grid.size;
  const heroEntry = view.tokens.get("hero");
  r.feWalksSquareBySquare = Array.isArray(heroEntry.queue) && heroEntry.queue.length >= 1;
  frames(60);
  r.feArrivesAtTarget = !heroEntry.queue?.length;
  // A move the range didn't hear about (missed hook): the next hover recomputes from the new square
  interaction.setMoveMode("hero");
  const hc = canvasToCell(model.grid, heroTok.x + 50, heroTok.y + 50);
  const moved = { col: hc.col - 1, row: hc.row };
  heroTok.x -= model.grid.size;
  view.moveToken("hero", { x: heroTok.x, y: heroTok.y }, { snap: true });
  const staleBefore = interaction.range.start.col !== moved.col;
  await new Promise((ok) => setTimeout(ok, 300)); // past the heal throttle
  pointer("pointermove", cellScreen(4, 4));
  r.staleRangeHeals = staleBefore && interaction.range.start.col === moved.col && interaction.range.start.row === moved.row;
  interaction.setMoveMode(null);
  heroTok.x += model.grid.size;
  view.moveToken("hero", { x: heroTok.x, y: heroTok.y }, { snap: true });

  // players can't leave the blue squares
  setPlayerView(true);
  controlled.clear();
  controlled.add("hero");
  interaction.refresh();
  interaction.setMoveMode("hero");
  const xBefore = heroTok.x, yBefore = heroTok.y;
  view.setTopDown(true);
  frames(20);
  click(cellScreen(23, 15)); // far outside the blue squares
  r.feOutOfRangeRefused = heroTok.x === xBefore && heroTok.y === yBefore && /Out of range/.test(document.getElementById("dev-status").textContent);
  view.setTopDown(false);
  setPlayerView(false);
  controlled.clear();
  interaction.refresh();
  interaction.setHovering(false);
  r.feClearedOnRelease = !view.moveMesh.visible;

  // 8g. ambience: texture library (with relief), themes, wall shading, flickering torches, weather, dust
  {
    const lib = LIBRARY.map((e) => "f3d:" + e.id);
    const loaded = await Promise.all(lib.map((src) => view.loadTexture(src)));
    r.libraryTexturesDraw = loaded.every((t) => t?.image?.width > 0);
    r.libraryNormalMaps = lib.filter((s) => !/glass|iron-gate/.test(s)).every((s) => view.libraryNormals.has(s));
    const w1 = model.walls.find((w) => w.id === "w1"), w15 = model.walls.find((w) => w.id === "w15");
    const st = resolveSceneStyle({ wallMode: "map", wallTexture: "", doorTexture: "", windowTexture: "", glassTexture: "" }, { theme: "dungeon" });
    view.setWallStyle(st);
    view.setSky(st.sky);
    view.setDust(st.dust);
    await new Promise((ok) => setTimeout(ok, 50));
    frames(3);
    r.themeAppliesWalls = view.wallMaterialKeyOf("w1") === "tex:repeat:1:f3d:wall/dungeon-stone" && view.wallMaterialKeyOf("w15") === "door:fit:f3d:door/reinforced";
    const wallMat = view.wallMaterials.get("tex:repeat:1:f3d:wall/dungeon-stone");
    r.wallReliefOn = !!wallMat?.map && !!wallMat?.normalMap;
    r.themeSky = view.scene.background.getHexString() === "07070b";
    r.themeDust = !!view.ambience.dust;
    // see-through iron gate door
    view.upsertWall({ ...w15, doorTexture: "f3d:door/iron-gate" });
    await new Promise((ok) => setTimeout(ok, 30));
    r.ironGateCutout = view.walls.get("w15").mesh.material.alphaTest > 0;
    view.upsertWall({ ...w15 });
    // wall shading (base AO) is a live uniform
    view.setAmbienceOptions({ wallShading: false });
    r.wallShadingToggles = view.fogUniforms.f3dAoOn.value === 0;
    view.setAmbienceOptions({ wallShading: true });
    // a torch flickers
    const savedLights = view.lights;
    view.setLights([{ id: "t1", x: 500, y: 500, elevation: 0, dim: 30, bright: 15, color: 0xff9933, alpha: 0.6, hidden: false, negative: false, animation: "torch" }], view.darkness);
    view._updateLights();
    const torch = view.lightPool.find((pl) => pl.userData.anim === "torch");
    const seen = new Set();
    for (let i = 0; i < 12; i++) {
      view._loop(view._last + 60);
      seen.add(torch?.intensity.toFixed(3));
    }
    r.torchFlickers = !!torch && seen.size > 3;
    view.setLights(savedLights, view.darkness);
    // weather
    view.setWeather("rain");
    const before = view.ambience.weather?.obj.geometry.attributes.position.array[1];
    frames(3);
    const after = view.ambience.weather?.obj.geometry.attributes.position.array[1];
    r.weatherRainFalls = view.ambience.weatherCount > 500 && before !== after;
    view.setWeather("snow");
    r.weatherSnow = view.ambience.weather?.kind === "snow";
    view.setAmbienceOptions({ weather3d: false });
    r.weatherToggleOff = !view.ambience.weather;
    view.setAmbienceOptions({ weather3d: true });
    view.setWeather(null);
    // back to the dev scene's look
    view.setDust(false);
    view.setSky(null);
    view.setWallStyle({ wallMode: "map", wallTexture: "gen:brick", doorTexture: "", windowTexture: "", glassTexture: "" });
    r.ambienceShaderErrors = view.renderer.info.programs?.filter((p) => p.diagnostics && !p.diagnostics.runnable).length ?? 0;
    r.ambienceShadersOk = r.ambienceShaderErrors === 0;
    // token bases: every style builds (the miniature by default); the accent colour follows the
    // disposition, the token's art, none, or a custom colour; height lifts the standee; a custom
    // image becomes the top; a token's own pick beats the world's
    const { TOKEN_BASES } = await import("../scripts/core/library.mjs");
    const hero = view.tokens.get("hero");
    const meshCount = (o) => { let n = 0; o.traverse((m) => m.isMesh && n++); return n; };
    r.tokenBaseDefaultMini = hero.base.userData.style === "mini";
    const styles = TOKEN_BASES.map((style) => {
      view.setTokenBase({ style });
      const b = view.tokens.get("hero").base;
      return b.userData.style === style && (style === "none" ? meshCount(b) === 0 : meshCount(b) > 0);
    });
    r.tokenBaseStyles = styles.every(Boolean);
    r.tokenBaseStylesDebug = TOKEN_BASES.filter((_, i) => !styles[i]).join(",");
    view.setTokenBase({ style: "mini", color: "#ff0000" });
    // the accent shows up among the merged base's vertex colours
    const hasColor = (hex) => {
      if (hex === null) return false;
      const want = new THREE.Color(hex);
      let found = false;
      view.tokens.get("hero").base.traverse((m) => {
        const col = m.isMesh && m.geometry.getAttribute("color");
        if (!col) return;
        for (let i = 0; i < col.count && !found; i++) found = Math.abs(col.getX(i) - want.r) + Math.abs(col.getY(i) - want.g) + Math.abs(col.getZ(i) - want.b) < 0.01;
      });
      return found;
    };
    const rimColor = () => [0xff0000, 0x8a8a90, view.tokens.get("hero").artColor].find((h) => h !== undefined && hasColor(h)) ?? null;
    r.tokenBaseColor = rimColor() === 0xff0000;
    view.setTokenBase({ color: "neutral" });
    r.tokenBaseNeutral = rimColor() === 0x8a8a90;
    view.setTokenBase({ color: "art" });
    r.tokenBaseArtColor = view.tokens.get("hero").artColor !== undefined && rimColor() === (view.tokens.get("hero").artColor ?? null);
    view.setTokenBase({ color: "" });
    const heroData = model.tokens.find((tk) => tk.id === "hero");
    await view.upsertToken({ ...heroData, baseStyle: "stone", baseHeight: "tall" });
    const hb = view.tokens.get("hero");
    r.tokenBaseOverride = hb.base.userData.style === "stone" && view.tokens.get("goblin").base.userData.style === "mini";
    r.tokenBaseTallLifts = hb.baseTop > 0.3 && hb.card.position.y >= hb.baseTop - 1e-6 && hb.ring.position.y > hb.baseTop;
    // custom image base (a data URL stands in for a file)
    const c = document.createElement("canvas");
    c.width = c.height = 32;
    const g2 = c.getContext("2d");
    g2.fillStyle = "#c03030";
    g2.fillRect(0, 0, 32, 32);
    await view.upsertToken({ ...heroData, baseSrc: c.toDataURL() });
    await new Promise((ok) => setTimeout(ok, 100));
    const cb = view.tokens.get("hero").base;
    let topMap = false;
    cb.traverse((m) => m.isMesh && Array.isArray(m.material) && m.material[1]?.map && (topMap = true));
    r.tokenBaseCustomImage = cb.userData.style === "custom" && topMap;
    // runes turn slowly
    await view.upsertToken({ ...heroData, baseStyle: "runes" });
    const spinMesh = view.tokens.get("hero").base.userData.spin[0];
    const z0 = spinMesh.rotation.z;
    frames(5);
    r.tokenBaseRunesSpin = spinMesh.rotation.z !== z0;
    await view.upsertToken({ ...heroData });
  }

  // 8i. a token perceived only by a special sense (tremorsense...): silhouette with an outline
  view.setTokenDetected("goblin", true);
  const gob = view.tokens.get("goblin");
  r.detectedSilhouette = gob.outline?.visible && gob.card.material.color.getHex() === 0x1a1a1a;
  view.setTokenDetected("goblin", false);
  r.detectedRestores = !gob.outline.visible && gob.card.material.color.getHex() === 0xffffff;

  // 8i-b. 3D characters: a .glb instead of the picture
  {
    const { characterFile, brokenFile } = await import("./character.mjs");
    const settle = async () => {
      for (let i = 0; i < 100 && view._loads > 0; i++) await new Promise((ok) => setTimeout(ok, 20));
      view._loop(view._last + 33);
    };
    const step = (n, ms = 33) => { for (let i = 0; i < n; i++) view._loop(view._last + ms); };
    const hero0 = model.tokens.find((tk) => tk.id === "hero");
    const file = await characterFile();
    const md = (o = {}) => tokenModelData({ modelSrc: file, ...o });
    const hero = () => view.tokens.get("hero");
    const lightsBefore = (() => { let n = 0; view.scene.traverse((o) => o.isLight && n++); return n; })();
    view.upsertToken({ ...hero0, model: md() });
    r.characterPictureWhileLoading = hero().card.visible && !hero().character;
    await settle();
    const c = hero().character;
    r.characterReplacesPicture = !!c && !hero().card.visible;
    r.characterHeightOfPicture = Math.abs(c.height - Math.abs(hero().card.scale.y)) < 0.01;
    const box = () => new THREE.Box3().setFromObject(hero().character.root, true);
    r.characterFeetOnBase = Math.abs(box().min.y - hero().group.position.y - hero().baseTop) < 0.02;
    r.characterKeepsBase = hero().base.userData.style === "mini";
    r.characterNoLightsFromFile = (() => { let n = 0; view.scene.traverse((o) => o.isLight && n++); return n === lightsBefore; })();
    r.characterPlainMaterials = c.meshes.every((m) => m.material.isMeshLambertMaterial);
    r.characterFindsClips = c.clips.idle === "Armature|Idle" && c.clips.walk === "Armature|Walk";
    r.characterCastsShadow = c.meshes.every((m) => m.castShadow);

    // two tokens share the file but not the body
    const mage0 = model.tokens.find((tk) => tk.id === "mage");
    await view.upsertToken({ ...mage0, model: md() });
    await settle();
    const c2 = view.tokens.get("mage").character;
    r.characterFileShared = c2.asset === c.asset && c2.meshes[0].geometry === c.meshes[0].geometry;
    r.characterBodiesApart = c2.meshes[0].skeleton !== c.meshes[0].skeleton && c2.meshes[0].material !== c.meshes[0].material;

    // it walks: turns to where it goes, plays the walk, stays on its square, keeps looking there
    const turnOff = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
    const g = model.grid, col = Math.round((hero0.x - g.sceneX) / g.size), row = Math.round((hero0.y - g.sceneY) / g.size);
    step(20);
    r.characterLooksByRotation = turnOff(c.root.rotation.y, -(hero0.rotation ?? 0) * Math.PI / 180) < 0.01;
    view.moveTokenAlong("hero", [0, 1, 2, 3].map((i) => ({ col: col + i, row })));
    step(12);
    r.characterWalks = c.walk > 0.8 && turnOff(c.root.rotation.y, Math.PI / 2) < 0.15;
    const ctr = box().getCenter(new THREE.Vector3());
    r.characterStaysOnToken = Math.hypot(ctr.x - hero().group.position.x, ctr.z - hero().group.position.z) < 0.3;
    step(60);
    r.characterStops = c.walk < 0.01 && turnOff(c.root.rotation.y, Math.PI / 2) < 0.02;
    // rebuilt from its document where it stands: still looks where it walked; rotating it wins
    const there = { ...hero().data };
    view.removeToken("hero");
    await view.upsertToken(there);
    await settle();
    step(5);
    r.characterHeadingSurvivesRebuild = turnOff(hero().character.root.rotation.y, Math.PI / 2) < 0.02;
    await view.upsertToken({ ...there, rotation: 180 });
    step(30);
    r.characterRotationWins = turnOff(hero().character.root.rotation.y, Math.PI) < 0.02;
    // put somewhere else at once (not a step): it doesn't turn
    view.moveToken("hero", { x: hero0.x, y: hero0.y }, { snap: true });
    step(5);
    r.characterTeleportKeepsLook = turnOff(hero().character.root.rotation.y, Math.PI) < 0.02 && hero().character.walk < 0.01;

    // the window's controls
    const tall = hero().character.height;
    await view.upsertToken({ ...hero0, model: md({ modelScale: 2, modelYaw: 90, modelY: 0.5, modelIdle: "-" }) });
    const h2 = hero().character;
    r.characterControls = Math.abs(h2.height - tall * 2) < 0.01 && Math.abs(h2.fit.rotation.y - Math.PI / 2) < 1e-6 && h2.lift === 0.5 && h2.clips.idle === null;
    r.characterNameplateAbove = view.figureTop(hero()) > tall * 2 + 0.4;
    await view.upsertToken({ ...hero0, model: md() });

    // under the pointer
    view.setCameraMode("free");
    step(3);
    const rect = view.tokenScreenRect("hero");
    const hitTok = view.pick(rect.x + rect.width / 2, rect.y + rect.height / 2);
    r.characterPicked = hitTok?.type === "token" && hitTok.id === "hero";

    // ghost, silhouette, and back
    view.setTokenVisibility("hero", true, true);
    const mat = hero().character.meshes[0].material;
    r.characterGhost = mat.transparent && mat.opacity < 0.5 && !hero().character.meshes[0].castShadow;
    view.setTokenVisibility("hero", true, false);
    r.characterSolidAgain = !mat.transparent && mat.opacity === 1 && hero().character.meshes[0].castShadow;
    view.setTokenDetected("hero", true);
    r.characterSilhouette = hero().character.meshes[0].material === view.materials.silhouette && !hero().outline.visible && !hero().card.visible;
    step(1);
    view.setTokenDetected("hero", false);
    r.characterSilhouetteEnds = hero().character.meshes[0].material === mat;

    // the low quality preset shows the picture
    const q0 = view.options.quality;
    view.setQuality("low");
    r.characterLowShowsPicture = !hero().character && hero().card.visible;
    view.setQuality(q0);
    await settle();
    r.characterBackWithQuality = !!hero().character && !hero().card.visible;

    // a model without animations rocks while it moves; one that only walks stands in its walk
    await view.upsertToken({ ...hero0, model: tokenModelData({ modelSrc: await characterFile({ clips: "none" }) }) });
    await settle();
    r.characterStillModel = hero().character.mixer === null;
    view.moveTokenAlong("hero", [0, 1, 2].map((i) => ({ col: col + i, row })));
    let rock = 0;
    for (let i = 0; i < 12; i++) {
      step(1);
      rock = Math.max(rock, Math.abs(hero().character.root.rotation.z));
    }
    r.characterRocks = rock > 0.02;
    step(60);
    r.characterRockEnds = Math.abs(hero().character.root.rotation.z) < 1e-3;
    await view.upsertToken({ ...hero0, model: tokenModelData({ modelSrc: await characterFile({ clips: "walk" }) }) });
    await settle();
    r.characterOnlyWalk = hero().character.clips.idle === null && !!hero().character.idleAction && !!hero().character.walkAction;

    // a file that cannot be used: the picture stays
    const warn = console.warn;
    let warned = 0;
    console.warn = () => warned++;
    await view.upsertToken({ ...hero0, model: tokenModelData({ modelSrc: brokenFile() }) });
    await settle();
    console.warn = warn;
    r.characterBrokenShowsPicture = !hero().character && hero().card.visible && !!hero().modelError && warned === 1;

    // the window's preview
    const { createCharacterPreview, characterAsset } = await import("../scripts/render/characters.mjs");
    const cv = document.createElement("canvas");
    cv.style.cssText = "position:fixed;left:0;top:0;width:200px;height:200px";
    document.body.append(cv);
    const preview = createCharacterPreview(cv);
    preview.show(await characterAsset(file));
    preview.set({ scale: 1.5, yaw: 45, y: 0.1 });
    r.characterPreview = Math.abs(preview.character.height - 1.5) < 0.01 && preview.character.lift === 0.1;
    preview.dispose();
    cv.remove();

    await view.upsertToken({ ...hero0 });
    await view.upsertToken({ ...mage0 });
    r.characterRemoved = !hero().character && hero().card.visible;
    step(40);
  }

  // 8i-c. seen from straight above, the pictures lie on top of their bases (not inside them), centred
  {
    const tilt = view.topDown;
    if (!tilt) hud.button("topDown").click();
    for (const [base, height] of [["mini", "normal"], ["stone", "tall"], ["none", "normal"]]) {
      view.setTokenBase({ style: base, height });
      frames(40);
      const e = view.tokens.get("hero");
      e.group.updateMatrixWorld(true);
      const b = new THREE.Box3().setFromObject(e.card), c = b.getCenter(new THREE.Vector3());
      r[`flatCardAbove_${base}`] = b.min.y > e.group.position.y + e.baseTop + 0.005;
      r[`flatCardCentred_${base}`] = Math.hypot(c.x - e.group.position.x, c.z - e.group.position.z) < 0.02;
    }
    view.setTokenBase({ style: "mini", height: "normal" });
    if (!tilt) hud.button("topDown").click();
    frames(40);
  }

  // 8j. calm cutaway: nothing changes while the camera moves; panning doesn't move the focus;
  // a wall that just changed holds; per-wall overrides; C cycles the wall modes
  {
    // 100 ms steps: the loop's longest frame, so few renders cover the hold times
    const tick = (n) => { for (let i = 0; i < n; i++) view._loop(view._last + 100); };
    controlled.clear();
    refreshVisibility();
    hud.setCutMode("cutaway");
    // the tactics (orthographic) camera: panning keeps the view direction
    const camWas = view.cameraMode;
    view.setCameraMode("tactics");
    view.resetCamera();
    tick(50);
    const snap = () => [...view.walls].filter(([, w]) => w.cut < 0.6).map(([id]) => id).sort().join(",");
    const before = snap();
    // pan across the map for a while: the cut set must not change mid-move
    let changedWhileMoving = false;
    for (let i = 0; i < 12; i++) {
      view.controls.target.x += 0.6;
      view.camera.position.x += 0.6;
      view._loop(view._last + 100);
      if (snap() !== before) changedWhileMoving = true;
    }
    r.cutawayStillWhileCameraMoves = !changedWhileMoving;
    tick(20); // settle
    const afterPan = snap();
    r.cutawayPanKeepsFocus = afterPan === before; // no selection: panning doesn't change the focus room
    view.controls.target.x -= 7.2;
    view.camera.position.x -= 7.2;
    tick(10);
    // override: a wall that is cut stays up when pinned "up"
    const cutId = [...view.walls].find(([, w]) => w.cut < 0.6 && !w.door)?.[0];
    if (cutId) {
      const wd = model.walls.find((w) => w.id === cutId);
      view.upsertWall({ ...wd, cutOverride: "up" });
      tick(14);
      r.cutawayOverrideUp = view.walls.get(cutId).cut > 0.95;
      view.upsertWall({ ...wd });
      tick(27);
    } else r.cutawayOverrideUp = false;
    // hold: turn around (walls swap), turn back at once: they wait 1.5 s before swapping back
    const settled = snap();
    view.rotateBy(180, { animate: false });
    tick(10); // 1 s: past the settle time, walls swap
    const swapped = snap();
    view.rotateBy(-180, { animate: false });
    tick(7); // 0.66 s later: still held
    const held = snap();
    tick(30); // 3 s: back to the first set
    const back = snap();
    // (a wall cut for a token may stay up afterwards: the hysteresis margin only applies to walls
    // already cut, so "back" can differ from "settled" by such walls; what matters is the hold)
    r.cutawayHoldsAfterChange = swapped !== settled && held === swapped && back !== swapped;
    // C cycles the modes
    interaction.setHovering(true);
    const kc = (code) => window.dispatchEvent(new KeyboardEvent("keydown", { code, key: code.slice(-1).toLowerCase(), bubbles: true }));
    const m0 = view.cutMode;
    kc("KeyC");
    r.keyCCyclesWalls = view.cutMode !== m0;
    kc("KeyC");
    kc("KeyC");
    r.keyCBackToCutaway = view.cutMode === m0;
    // arrows / WASD outside move mode: one square, relative to the screen
    controlled.clear();
    controlled.add("hero");
    refreshVisibility();
    const heroT = model.tokens.find((tk) => tk.id === "hero");
    const at = () => ({ c: Math.round((heroT.x - model.grid.sceneX) / model.grid.size), r: Math.round((heroT.y - model.grid.sceneY) / model.grid.size) });
    const p0 = at();
    kc("KeyW");
    const p1 = at();
    const d1 = { c: p1.c - p0.c, r: p1.r - p0.r };
    kc("KeyS");
    view.rotateBy(180, { animate: false });
    kc("KeyW");
    const p2 = at();
    const d2 = { c: p2.c - p0.c, r: p2.r - p0.r };
    kc("KeyS");
    view.rotateBy(-180, { animate: false });
    r.wasdStepsOneSquare = Math.abs(d1.c) + Math.abs(d1.r) === 1;
    r.wasdFollowsScreen = d2.c === -d1.c && d2.r === -d1.r;
    interaction.setHovering(false);
    controlled.clear();
    refreshVisibility();
    view.setCameraMode(camWas);
  }

  // 8k. play overlays: spell areas, pings, targets, nameplates; weather only in the open;
  // open doors stay whole in the cutaway
  {
    const { templateData, templatePolygon } = await import("../scripts/core/templates.mjs");
    const ov = view.overlays;
    const t = templateData({ _id: "tpl1", t: "circle", x: 800, y: 700, distance: 10, fillColor: "#ff3300" });
    ov.upsertTemplate({ ...t, points: templatePolygon(t, { size: model.grid.size, distance: model.grid.distance }) });
    r.templateDrawn = ov.templates.has("tpl1") && ov.templates.get("tpl1").group.children.length === 2;
    ov.removeTemplate("tpl1");
    r.templateRemoved = !ov.templates.has("tpl1");
    ov.ping(800, 700, "#33ccff");
    r.pingShown = ov.pings.length === 1;
    for (let i = 0; i < 32; i++) view._loop(view._last + 100);
    r.pingFades = ov.pings.length === 0;
    ov.setTargets("goblin", ["#ff0000"]);
    r.targetReticle = ov.targets.has("goblin") && ov.targets.get("goblin").parent === view.tokens.get("goblin").group;
    ov.setTargets("goblin", []);
    r.targetCleared = !ov.targets.has("goblin");
    ov.setLabel("hero", { name: "Hero", bars: [{ pct: 0.5, color: "rgb(200,200,0)" }] });
    frames(2);
    const lab = ov.labels.get("hero");
    r.nameplateShown = !!lab && lab.sprite.position.y > view.tokens.get("hero").card.position.y + 0.3;
    ov.setLabel("hero", null);
    r.nameplateCleared = !ov.labels.has("hero");
    // cover: inside room A is covered, the yard is not
    const wA = canvasToWorld(model.grid, model.grid.sceneX + 550, model.grid.sceneY + 550);
    const wOut = canvasToWorld(model.grid, model.grid.sceneX + 50, model.grid.sceneY + 50);
    r.coverIndoors = view.isCoveredAt(wA.x, wA.z) === true && view.isCoveredAt(wOut.x, wOut.z) === false;
    view.setWeather("rain");
    frames(2);
    r.weatherOnlyOutdoors = view.ambience.weather.shown > 0 && view.ambience.weather.shown < view.ambience.weather.n;
    view.setWeather(null);
    // an open door in a cut wall stays whole
    hud.setCutMode("down");
    view.setCutMode("cutaway");
    const door = model.walls.find((w) => w.id === "w15");
    view.upsertWall({ ...door, ds: 1 });
    view._cutSet?.add("w15");
    for (let i = 0; i < 8; i++) view._loop(view._last + 100);
    r.openDoorStaysWhole = view.walls.get("w15").cut > 0.95;
    view.upsertWall({ ...door });
    hud.setCutMode("up");
  }

  // 8p. shadows: on by default, casters and receivers set, off on low quality or by the toggle
  {
    frames(2);
    r.shadowsOn = view.shadowsOn && view.sun.shadow.mapSize.x === 2048 && !!view.sun.shadow.map;
    r.shadowCasters = [...view.wallBatches.values()].every((b) => b.mesh.castShadow && b.mesh.receiveShadow) && view.terrainMesh.receiveShadow && !view.terrainMesh.castShadow;
    const cam = view.sun.shadow.camera;
    r.shadowCoversScene = cam.right > 10 && cam.right <= 32 && Math.abs(view.sun.target.position.x) < 1e6;
    view.setQuality("low");
    frames(2);
    r.shadowsOffOnLow = !view.shadowsOn;
    view.setQuality("medium");
    frames(2);
    r.shadowsMediumSmaller = view.shadowsOn && view.sun.shadow.mapSize.x === 1024;
    view.setQuality("high");
    view.setAmbienceOptions({ shadows3d: false });
    frames(2);
    r.shadowsToggleOff = !view.shadowsOn;
    view.setAmbienceOptions({ shadows3d: true });
    frames(2);
    r.shadowsBackOn = view.shadowsOn && view.sun.shadow.mapSize.x === 2048;

    // a token's card casts the shadow of its picture: upright and facing the sun for the shadow
    // pass, whatever the camera does to the card itself; a ghost (hidden token) casts nothing
    const card = view.tokens.get("hero").card, shadowCam = view.sun.shadow.camera;
    view.setCameraMode("tactics");
    frames(3);
    shadowCam.updateMatrixWorld();
    card.modelViewMatrix.identity();
    card.onBeforeShadow(view.renderer, card, view.camera, shadowCam);
    const e = shadowCam.matrixWorld.clone().multiply(card.modelViewMatrix).elements; // the card's world matrix in the shadow pass
    const up = [e[4], e[5], e[6]], normal = [e[8], e[9], e[10]];
    const sunFlat = Math.hypot(view.sun.position.x - view.sun.target.position.x, view.sun.position.z - view.sun.target.position.z);
    const toSun = [(view.sun.position.x - view.sun.target.position.x) / sunFlat, (view.sun.position.z - view.sun.target.position.z) / sunFlat];
    r.cardCastsShadow = card.castShadow === true;
    r.cardShadowUpright = Math.abs(up[0]) < 1e-6 && Math.abs(up[2]) < 1e-6 && up[1] > 0;
    r.cardShadowFacesSun = Math.abs(normal[1]) < 1e-6 && normal[0] * toSun[0] + normal[2] * toSun[1] > 0.999;
    hud.button("topDown").click();
    frames(3);
    card.modelViewMatrix.identity();
    card.onBeforeShadow(view.renderer, card, view.camera, shadowCam);
    r.cardShadowOwnWhenFlat = card.modelViewMatrix.elements.every((v, i) => v === (i % 5 === 0 ? 1 : 0)); // lying flat: its own shadow
    hud.button("topDown").click();
    frames(3);
    const ghostTok = view.tokens.get("mage");
    view.setTokenVisibility("mage", true, true);
    r.ghostCastsNoShadow = ghostTok.card.castShadow === false;
    view.setTokenVisibility("mage", true, false);
    r.cardShadowBackAfterGhost = ghostTok.card.castShadow === true;
    refreshVisibility();
  }

  // 8r. what the fog hides throws no shadow. A wall 9 squares tall stands in room B, so its shadow
  //     reaches ground 3.5 squares away. Seen: that ground is darker. Never seen (the squares around
  //     the wall are unexplored, the ground further on is in view): the ground is as bright as with
  //     no wall at all. The brightness is read back from the picture just drawn.
  {
    const g = model.grid, gl = view.renderer.getContext();
    const cutWas = view.cutMode, topWas = view.topDown;
    const at = (col, row) => [g.sceneX + col * g.size, g.sceneY + row * g.size]; // canvas point of a place given in squares
    const WX = 14.5, Z0 = 6.5, Z1 = 9.5, TALL = 9, REACH = 3.5; // the wall (in squares) and how far east the test point is
    const sunX = -SUN_DIR.x / SUN_DIR.y, sunZ = -SUN_DIR.z / SUN_DIR.y; // where a shadow falls, per square of height
    const spot = at(WX + REACH, (Z0 + Z1) / 2 + (REACH / sunX) * sunZ); // on the ground, in the middle of that shadow
    const wall = { ...model.walls.find((w) => w.id === "w1"), id: "tmp-shadow", c: [...at(WX, Z0), ...at(WX, Z1)], height: TALL };
    const seen = new Uint8Array(g.cols * g.rows).fill(FOG.VISIBLE);
    const unseen = seen.slice();
    for (let row = Math.floor(Z0) - 1; row <= Math.floor(Z1) + 1; row++) for (let col = Math.floor(WX) - 2; col <= Math.floor(WX) + 2; col++) unseen[row * g.cols + col] = FOG.UNSEEN;
    view.setCutMode("up");
    view.setLights(model.lights, 0);
    view.setLightMap(null);
    view.setTopDown(true);
    view.resetCamera({ x: spot[0], y: spot[1] });
    const luma = () => {
      for (let i = 0; i < 40 && (i < 3 || !view.settled); i++) view._loop(view._last + 33);
      const w = canvasToWorld(g, spot[0], spot[1]);
      view.camera.updateMatrixWorld();
      const p = new THREE.Vector3(w.x, 0, w.z).project(view.camera);
      const px = new Uint8Array(5 * 5 * 4);
      gl.readPixels(Math.round(((p.x + 1) / 2) * gl.drawingBufferWidth) - 2, Math.round(((p.y + 1) / 2) * gl.drawingBufferHeight) - 2, 5, 5, gl.RGBA, gl.UNSIGNED_BYTE, px);
      let sum = 0;
      for (let i = 0; i < px.length; i += 4) sum += 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
      return sum / 25;
    };
    view.setFog(seen);
    const bare = luma(); // no wall yet
    view.upsertWall(wall);
    const shaded = luma(); // the wall is in view: its shadow lies on the spot
    view.setFog(unseen);
    const hidden = luma(); // the wall has never been seen
    r.shadowLuma = [bare, shaded, hidden].map((v) => Math.round(v)).join(" / "); // no wall / wall seen / wall unseen
    r.seenWallCastsShadow = shaded < bare - 8;
    r.unseenWallCastsNoShadow = Math.abs(hidden - bare) < 3;
    r.wallBatchesLeaveFogOutOfShadows = [...view.wallBatches.values()].every((b) => !!b.mesh.customDepthMaterial)
      && view.walls.get("w15").mesh.customDepthMaterial !== view.walls.get("w4").mesh.customDepthMaterial === (view.walls.get("w15").mesh.material !== view.walls.get("w4").mesh.material);
    view.removeWall("tmp-shadow");
    view.setTopDown(topWas);
    view.setCutMode(cutWas);
    view.setLights(model.lights, model.darkness);
    view.resetCamera();
    refreshVisibility();
    frames(3);
  }

  // 8s. Foundry's light on a token's picture: the same sum as the 2D canvas (picture * light + coloured
  //     light * how bright the picture is, on screen colours), except that a token is never lost in
  //     the dark and several lights together do not wash its colours out. Read back from the picture.
  {
    const g = model.grid, gl = view.renderer.getContext(), tok = view.tokens.get("mage"), topWas = view.topDown;
    const mat = tok.card.material, was = { map: mat.map, color: mat.color.clone() };
    view.setFog(null);
    view.setTopDown(true);
    view.resetCamera(tokenCenter(g, model.tokens.find((t) => t.id === "mage")));
    const lit = (rgb, illum, color, o = {}) => {
      mat.map = null;
      mat.color.setRGB(...rgb.map((v) => v / 255), THREE.SRGBColorSpace);
      mat.needsUpdate = true;
      const n = g.cols * g.rows, fill = (c) => Uint8Array.from({ length: n * 4 }, (_, i) => [...c, 255][i % 4]);
      view.setSampledLighting({ w: g.cols, h: g.rows, k: 1, illum: fill(illum), color: fill(color), vision: new Uint8Array(n).fill(o.vision ? 1 : 0), ambience: o.ambience });
      for (let i = 0; i < 40 && (i < 3 || !view.settled); i++) view._loop(view._last + 33);
      view.camera.updateMatrixWorld();
      const p = tok.card.localToWorld(new THREE.Vector3(0, 0.5, 0)).project(view.camera), px = new Uint8Array(4);
      gl.readPixels(Math.round(((p.x + 1) / 2) * gl.drawingBufferWidth), Math.round(((p.y + 1) / 2) * gl.drawingBufferHeight), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      return [...px.slice(0, 3)];
    };
    const sum2D = (rgb, illum, color) => {
      const lum = Math.sqrt(0.2126 * rgb[0] ** 2 + 0.7152 * rgb[1] ** 2 + 0.0722 * rgb[2] ** 2) / 255;
      return rgb.map((v, i) => Math.min(255, (v * illum[i]) / 255 + color[i] * lum));
    };
    const off = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));
    const day = [255, 255, 255], dusk = [181, 181, 181], night = [48, 48, 48], torch = [255, 179, 92], none = [0, 0, 0];
    const blue = [40, 60, 120], black = [20, 18, 24], white = [240, 236, 228];
    const seen = {
      day: lit(blue, day, none), dusk: lit(blue, dusk, none), torch: lit(blue, day, torch), blackTorch: lit(black, day, torch),
      night: lit(blue, night, none), whitePile: lit(white, day, day), greyPile: lit([170, 120, 120], day, day),
      dark: lit([200, 40, 40], night, none, { vision: true }),
      dimmed: lit(blue, day, none, { ambience: { brightness: 0.8, saturation: 0, shadows: 0, intensity: 0, tint: [1, 1, 1] } }),
    };
    r.tokenLight = JSON.stringify(seen);
    r.tokenPlainInDaylight = off(seen.day, blue) < 4;
    r.tokenDuskLike2D = off(seen.dusk, sum2D(blue, dusk, none)) < 4;
    r.tokenTorchLike2D = off(seen.torch, sum2D(blue, day, torch)) < 12;
    r.darkTokenStaysDarkByTorch = Math.max(...seen.blackTorch) < 50;
    r.tokenFoundInTheDark = seen.night[2] > 38 && seen.night[2] < 60;
    r.lightsTogetherKeepTheArt = seen.whitePile[0] - seen.greyPile[1] > 25 && seen.greyPile[0] - seen.greyPile[1] > 15;
    r.darkvisionTokenGrey = Math.max(...seen.dark) - Math.min(...seen.dark) < 6 && seen.dark[0] > 40;
    r.nightDimsThePicture = off(seen.dimmed, blue.map((v) => v * 0.8)) < 4;
    Object.assign(mat, { map: was.map });
    mat.color.copy(was.color);
    mat.needsUpdate = true;
    view.setTopDown(topWas);
    view.resetCamera();
    refreshVisibility();
    frames(3);
  }

  // 8q. at rest: the view says when nothing is loading or moving any more (tests wait for it)
  {
    frames(60);
    r.settledAtRest = view.settled === true && view.frame > 60;
    view.rotateBy(90);
    r.busyWhileCameraTurns = view.settled === false;
    frames(60);
    r.settledAfterTurn = view.settled === true;
    view.rotateBy(-90, { animate: false });
    const heroTok = model.tokens.find((t) => t.id === "hero");
    view.moveToken("hero", { x: heroTok.x + model.grid.size, y: heroTok.y });
    r.busyWhileTokenMoves = view.settled === false;
    frames(60);
    r.settledAfterMove = view.settled === true;
    view.moveToken("hero", { x: heroTok.x, y: heroTok.y }, { snap: true });
    frames(2);
    view.textureCache.delete("f3d:wall/ice"); // as if it had never been asked for
    const loading = view.loadTexture("f3d:wall/ice");
    r.busyWhileTextureLoads = view.settled === false;
    await loading;
    await Promise.resolve();
    r.settledAfterTextureLoad = view.settled === true;
  }

  // 8o. drag ruler: press on your token and drag -> range, path and distance; drop -> it walks
  {
    const cvs = view.renderer.domElement;
    const fire = (type, pt, buttons) => cvs.dispatchEvent(new PointerEvent(type, { clientX: pt.x, clientY: pt.y, button: 0, buttons, bubbles: true, pointerId: 1 }));
    const tk = () => model.tokens.find((x) => x.id === "hero");
    const cellOf = () => ({ col: Math.round((tk().x - model.grid.sceneX) / model.grid.size), row: Math.round((tk().y - model.grid.sceneY) / model.grid.size) });
    interaction.setMoveMode(null);
    await frames(40);
    const start = cellOf();
    const from = screenOf(view.tokens.get("hero").group.position.clone().add(new THREE.Vector3(0, 0.1, 0)));
    const target = { col: start.col + 1, row: start.row };
    const to = cellScreen(target.col, target.row);
    fire("pointerdown", from, 1);
    r.dragHoldsCamera = view.controls.enabled === false;
    fire("pointermove", { x: from.x + 2, y: from.y }, 1);
    r.dragNeedsDistance = !interaction.moveMode;
    fire("pointermove", to, 1);
    r.dragShowsRangeAndRuler = interaction.moveMode === "hero" && !!view.moveMesh?.visible && !!document.querySelector(".f3d-ruler-label");
    // cancelled (Esc leaves move mode): letting go does not move the token
    interaction.setMoveMode(null);
    fire("pointermove", to, 1);
    fire("pointerup", to, 0);
    r.dragCancelledStays = cellOf().col === start.col && cellOf().row === start.row && view.controls.enabled === true;
    // drag and drop on a blue square: it walks there
    fire("pointerdown", from, 1);
    fire("pointermove", to, 1);
    fire("pointerup", to, 0);
    r.dragDropMovesToken = cellOf().col === target.col && cellOf().row === target.row && !interaction.moveMode && view.controls.enabled === true;
    await frames(40);
  }

  // 8s. ping: a press held still on the ground for half a second; a click, a press that moves and
  //     a press on your own token (a drag) are not pings; the click that ends a ping does nothing
  {
    const cvs = view.renderer.domElement;
    const fire = (type, pt, buttons) => cvs.dispatchEvent(new PointerEvent(type, { clientX: pt.x, clientY: pt.y, button: 0, buttons, bubbles: true, pointerId: 1 }));
    const later = (ms) => new Promise((ok) => setTimeout(ok, ms));
    const count = () => view.overlays.pings.length;
    const heroCell = { col: Math.round((model.tokens.find((x) => x.id === "hero").x - model.grid.sceneX) / model.grid.size), row: Math.round((model.tokens.find((x) => x.id === "hero").y - model.grid.sceneY) / model.grid.size) };
    const floor = { col: heroCell.col - 2, row: heroCell.row + 1 }; // open floor in room A
    view.resetCamera({ x: model.grid.sceneX + (floor.col + 0.5) * model.grid.size, y: model.grid.sceneY + (floor.row + 0.5) * model.grid.size });
    await frames(40);
    const spot = cellScreen(floor.col, floor.row);
    const n = count();
    interaction.setMoveMode("hero");
    fire("pointerdown", spot, 1);
    await later(250);
    r.pingNotBeforeHalfASecond = count() === n;
    await later(350);
    r.pingAfterHoldingStill = count() === n + 1;
    fire("pointerup", spot, 0);
    r.pingIsNotAClick = interaction.moveMode === "hero" && Math.round((model.tokens.find((x) => x.id === "hero").x - model.grid.sceneX) / model.grid.size) === heroCell.col;
    interaction.setMoveMode(null);
    fire("pointerdown", spot, 1);
    await later(100);
    fire("pointerup", spot, 0); // a click
    fire("pointerdown", spot, 1);
    fire("pointermove", { x: spot.x + 30, y: spot.y }, 1); // the camera is being dragged
    await later(600);
    fire("pointerup", { x: spot.x + 30, y: spot.y }, 0);
    const onHero = screenOf(view.tokens.get("hero").group.position.clone().add(new THREE.Vector3(0, 0.1, 0)));
    fire("pointerdown", onHero, 1); // your own token: that press is a drag
    await later(600);
    fire("pointerup", onHero, 0);
    interaction.setMoveMode(null);
    r.onlyAHeldPressPings = count() === n + 1;
    view.resetCamera();
    await frames(40);
  }

  // 8n. picture textures (files) with relief made from the picture; floor texture for mapless scenes
  {
    const { loadLibraryTexture, drawLibraryTexture, libraryThumbnail } = await import("../scripts/render/texture-library.mjs");
    const pic = await loadLibraryTexture("f3d:wall/sandstone");
    r.pictureTextureLoads = !!pic && pic.color.width === 512 && !!pic.normal && pic.normal.width === 512;
    r.pictureReplacesDrawn = drawLibraryTexture("f3d:wall/sandstone") === pic && (await loadLibraryTexture("f3d:wall/red-brick")) === drawLibraryTexture("f3d:wall/red-brick");
    r.pictureThumbnailIsFile = libraryThumbnail("f3d:wall/sandstone").endsWith("/assets/textures/wall-sandstone.webp") && libraryThumbnail("f3d:floor/tiles").startsWith("data:image");
    r.glassStillDrawn = !!drawLibraryTexture("f3d:glass/stained")?.alpha;
    // doors: one portrait picture per leaf; the iron gate stays drawn in code (it is see-through)
    const doorPic = await loadLibraryTexture("f3d:door/wood");
    r.doorPictureLoads = !!doorPic && doorPic.color.width === 256 && doorPic.color.height === 512 && !!doorPic.normal;
    r.ironGateStillDrawn = !!drawLibraryTexture("f3d:door/iron-gate")?.alpha && libraryThumbnail("f3d:door/barn").endsWith("/assets/textures/door-barn.webp")
      && libraryThumbnail("f3d:door/iron-gate").startsWith("data:image");
    // a map always wins over the floor texture
    r.floorIgnoredWithMap = (await view.setFloorTexture("f3d:floor/flagstone")) === false && view.terrainMaterials[0].map === view.bgTexture;
    const bg = view.bgTexture;
    view.bgTexture = null; // as in a scene without a background image
    r.floorTextureTiled = (await view.setFloorTexture("f3d:floor/flagstone")) === true && view.terrainMaterials[0].map.repeat.x > 1
      && view.terrainMaterials[0].map.wrapS === view.terrainMaterials[0].map.wrapT;
    frames(2);
    // the floor has relief too (the ground only, tiled like the picture), and the quality preset switches it
    const [top, side] = view.terrainMaterials;
    r.floorRelief = !!top.normalMap && top.normalMap.repeat.x === top.map.repeat.x && !side.normalMap;
    // each library floor brings its own size: 3 squares a repeat for flagstones, 4 for grass
    const flagRepeat = top.map.repeat.x;
    await view.setFloorTexture("f3d:floor/grass");
    r.floorOwnSize = Math.abs(flagRepeat - view.grid.sceneWidth / view.grid.size / 3) < 1e-6
      && Math.abs(view.terrainMaterials[0].map.repeat.x - view.grid.sceneWidth / view.grid.size / 4) < 1e-6;
    view.setQuality("low");
    r.floorReliefOffOnLow = !top.normalMap;
    view.setQuality("high");
    r.floorReliefBackOnHigh = !!top.normalMap;
    frames(2);
    r.floorTextureCleared = (await view.setFloorTexture(null)) === false && view.terrainMaterials[0].map === null && !view.terrainMaterials[0].normalMap;
    // walls: a library texture brings its own size (squares per repeat), times the scale setting
    view.setWallStyle({ wallMode: "texture", wallTexture: "f3d:wall/timber-frame", wallTextureScale: 1 });
    frames(1);
    const tfKey = view.wallMaterialKeyOf("w1");
    const tfP = () => view.wallMaterials.get(view.wallMaterialKeyOf("w1"))?.userData.texUniforms?.f3dTexP.value;
    r.wallTextureOwnSize = tfKey === "tex:repeat:1:f3d:wall/timber-frame" && Math.abs(tfP().y - 1 / 1.5) < 1e-6;
    view.setWallStyle({ wallTextureScale: 2 });
    frames(1);
    r.wallTextureScaleMultiplies = Math.abs(tfP().y - 1 / 3) < 1e-6;
    view.setWallStyle({ wallMode: "map", wallTexture: "gen:brick", wallTextureScale: 1 });
    frames(1);
    view.bgTexture = bg;
    view.options.floorTexture = null;
    for (const m of view.terrainMaterials) {
      m.map = bg;
      m.needsUpdate = true;
    }
    view.terrainMaterials[0].color.set(0xffffff);
    view.terrainMaterials[1].color.set(0x9a9a9a);
    frames(1);
  }

  // 8m. quality presets: pixel ratio, relief maps, particles, shading; back to high unchanged
  {
    const pr0 = view.renderer.getPixelRatio();
    view.setWeather("rain");
    frames(1);
    const n0 = view.ambience.weatherCount;
    view.setQuality("low");
    r.qualityLowPixelRatio = view.renderer.getPixelRatio() <= 1;
    r.qualityLowFewerParticles = view.ambience.weatherCount > 0 && view.ambience.weatherCount < n0 * 0.5;
    r.qualityLowNoShading = view.fogUniforms.f3dAoOn.value === 0;
    r.qualityLowNoRelief = [...view.wallMaterials.values()].every((m) => !m.normalMap);
    frames(2);
    view.setQuality("medium");
    r.qualityMediumBetween = view.ambience.weatherCount > n0 * 0.5 && view.ambience.weatherCount < n0;
    view.setQuality("high");
    frames(2);
    r.qualityHighRestored = view.renderer.getPixelRatio() === pr0 && view.ambience.weatherCount === n0 && view.fogUniforms.f3dAoOn.value === 1
      && [...view.wallMaterials.values()].every((m) => !m.userData.f3dNormal || m.normalMap === m.userData.f3dNormal);
    view.setWeather(null);
  }

  // 8l. interface: one bar in groups, the Move button, walls and brush in parts, the level list,
  // the "more" list when room is short, docking, theme and scale, the GM strip, the shortcuts panel
  {
    const dock = hud.element;
    const bar = dock.querySelector(".f3d-bar");
    const strip = dock.querySelector(".f3d-strip");
    const named = (b) => getComputedStyle(b.querySelector(".f3d-name")).display !== "none";
    const setOf = (key) => hud.button(key).closest(".f3d-set")?.dataset.set;
    r.toolbarOneBar = dock.querySelectorAll(".f3d-bar").length === 1 && [...bar.children].every((c) => c.classList.contains("f3d-set"))
      && getComputedStyle(bar).flexWrap === "nowrap";
    r.toolbarOrder = [...bar.children].filter((s) => !s.hidden).map((s) => s.dataset.set).join(" ") === "play camera view gm app";
    r.toolbarGroups = setOf("move") === "play" && setOf("topDown") === "camera" && setOf("tactics") === "camera" && setOf("rotateLeft") === "camera"
      && setOf("recenter") === "camera" && setOf("cutaway") === "view" && setOf("showRoofs") === "view" && setOf("level") === "view"
      && setOf("gm") === "gm" && setOf("help") === "app" && setOf("windowed") === "app";
    r.spriteButtonGone = !hud.button("spriteFacing");
    // every picture is drawn by the module (no icon font needed) and no two buttons share one
    const pics = [...dock.querySelectorAll(".f3d-btn > svg.f3d-ico:first-child")];
    const drawn = pics.filter((s) => s.parentElement.offsetParent);
    r.picturesInline = pics.length >= 17 && drawn.length >= 12 && drawn.every((s) => s.getBoundingClientRect().width > 6 && s.getBoundingClientRect().height > 6)
      && !dock.querySelector("i[class*='fa-']");
    r.picturesAllDifferent = new Set(pics.map((s) => s.outerHTML)).size === pics.length;

    // Move: the main button, with its name and key; dimmed while there is no token to move
    const move = hud.button("move");
    select(null);
    move.style.transition = "none"; // the dimming is a short fade: read where it ends
    r.moveNamedWithKey = move.classList.contains("f3d-primary") && named(move) && move.querySelector(".f3d-key")?.textContent === "M"
      && move.offsetWidth > hud.button("topDown").offsetWidth * 2;
    r.moveDimmedWithoutToken = move.getAttribute("aria-disabled") === "true" && move.title === t("F3D.HUD.MoveNoToken") && Number(getComputedStyle(move).opacity) < 1;
    move.style.transition = "";
    move.click();
    r.moveDimmedDoesNothing = !interaction.moveMode;
    select("hero");
    r.moveReadyWithToken = move.getAttribute("aria-disabled") === "false" && move.title === "Move (M)";
    move.click();
    r.moveReadyWorks = interaction.moveMode === "hero" && move.classList.contains("active") && move.getAttribute("aria-pressed") === "true";
    move.click();
    select(null);

    // keys: a cap on the button's corner, the key in the tooltip, the plain name for screen readers
    const cap = (key) => hud.button(key).querySelector(":scope > .f3d-key")?.textContent;
    r.keyCaps = cap("rotateLeft") === "Q" && cap("rotateRight") === "E" && cap("cutaway") === "C" && !cap("recenter");
    r.tooltipNamesKey = hud.button("rotateLeft").title === "Rotate left (Q)" && hud.button("rotateLeft").getAttribute("aria-label") === "Rotate left"
      && hud.button("rotateLeft").getAttribute("aria-keyshortcuts") === "Q" && hud.button("cutaway-down").title === "Walls: Down (C)";
    r.togglesSayTheirState = hud.button("topDown").getAttribute("aria-pressed") === "false" && hud.button("showRoofs").getAttribute("aria-pressed") === "true";

    // walls and brush: three parts each, the current one lit; a click picks that one
    const lit = (key) => [...hud.button(key).querySelectorAll(".f3d-btn")].filter((b) => b.classList.contains("active")).map((b) => b.dataset.key).join();
    const mode0 = hud.state.cutMode;
    hud.button("cutaway-down").click();
    r.wallsPartPicksMode = view.cutMode === "down" && hud.state.cutMode === "down" && lit("cutaway") === "cutaway-down" && hud.button("cutaway").dataset.mode === "down";
    hud.button("cutaway-cutaway").click();
    r.wallsOnePartLit = view.cutMode === "cutaway" && lit("cutaway") === "cutaway-cutaway" && hud.button("cutaway-cutaway").getAttribute("aria-pressed") === "true"
      && hud.button("cutaway-up").getAttribute("aria-pressed") === "false";
    hud.setCutMode(mode0);
    r.wallsSetFromOutside = view.cutMode === mode0 && lit("cutaway") === `cutaway-${mode0}`;
    hud.button("brush-5").click();
    r.brushParts = hud.state.brush === 5 && lit("brush") === "brush-5" && hud.button("brush-5").textContent === "5";
    hud.setBrush(1);

    // levels: a button with the current level's name and a list that opens above it
    const level = hud.button("level");
    const list = dock.querySelector(".f3d-levels");
    r.levelButtonNamed = level.tagName === "BUTTON" && level.classList.contains("f3d-level") && named(level) && level.value === "all" && !dock.querySelector("select");
    level.click();
    r.levelListOpens = !list.hidden && list.querySelectorAll('[role="menuitemradio"]').length === model.levels.length + 1 && level.getAttribute("aria-expanded") === "true"
      && list.querySelector('[aria-checked="true"]')?.dataset.level === "all" && list.getBoundingClientRect().bottom <= bar.getBoundingClientRect().top;
    list.querySelector('[data-level="0"]').click();
    r.levelListPicks = list.hidden && view.levelCutoff === 0 && level.value === "0" && level.textContent.includes(model.levels[0].name) && level.getAttribute("aria-expanded") === "false";
    level.click();
    list.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    r.levelListEscCloses = list.hidden;
    level.click();
    document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    r.levelListClosesOnPressElsewhere = list.hidden;
    hud.setLevel("all");
    r.levelAllAgain = view.levelCutoff === Infinity && level.value === "all";

    // too little room: the last groups go into "more" instead of wrapping, and still work there
    const w = overlay.getBoundingClientRect();
    const side = (px) => [{ left: w.left, right: w.left + (w.width - px) / 2, top: w.top, bottom: w.bottom }, { left: w.right - (w.width - px) / 2, right: w.right, top: w.top, bottom: w.bottom }];
    const more = hud.button("more");
    const moreList = dock.querySelector(".f3d-more");
    const barH = bar.offsetHeight;
    r.wideShowsEverything = hud.state.folded.length === 0 && more.hidden;
    devDock.obstacles = side(560);
    hud.layout();
    const folded = [...hud.state.folded];
    r.narrowFoldsIntoMore = folded.length > 0 && folded.every((k, i) => k === ["gm", "app", "view", "camera"][i]) && !!more.offsetParent;
    r.narrowBarStaysOneRow = bar.offsetHeight === barH && bar.offsetWidth <= 560 - 24 && !!move.offsetParent && bar.scrollWidth <= bar.clientWidth;
    r.foldedStillReachable = folded.every((k) => moreList.querySelector(`:scope > [data-set="${k}"]`)) && !!hud.button("gm") && !hud.button("gm").offsetParent;
    more.click();
    r.moreListOpens = !moreList.hidden && !!hud.button("gm").offsetParent && named(hud.button("gm")) && more.getAttribute("aria-expanded") === "true";
    hud.button("gm").click();
    r.foldedButtonWorks = dock.classList.contains("f3d-gm-open") && moreList.hidden && document.activeElement === more;
    more.click();
    hud.button("gm").click();
    more.click();
    more.click();
    r.moreListCloses = moreList.hidden && !dock.classList.contains("f3d-gm-open");
    devDock.obstacles = [];
    hud.layout();
    r.wideUnfolds = hud.state.folded.length === 0 && more.hidden && hud.button("gm").closest(".f3d-bar") === bar && !!hud.button("help").offsetParent;

    // docking: right above Foundry's hotbar (the self-test fakes one), else at the bottom of the view
    const mid = w.left + w.width / 2;
    devDock.anchor = { left: mid - 380, right: mid + 380, top: w.bottom - 76, bottom: w.bottom - 16 };
    hud.layout();
    r.dockSitsAboveHotbar = dock.style.bottom === "86px" && dock.style.left === `${Math.round(w.width / 2)}px`;
    devDock.anchor = { left: mid - 580, right: mid + 180, top: w.bottom - 144, bottom: w.bottom - 16 };
    hud.layout();
    r.dockFollowsHotbar = dock.style.bottom === "154px" && dock.style.left === `${Math.round(w.width / 2) - 200}px`;
    devDock.obstacles = [{ left: w.left, right: w.left + 216, top: w.bottom - 320, bottom: w.bottom }]; // a players list beside the bar
    hud.layout();
    r.dockKeepsClearOfSides = dock.style.left === `${Math.round(w.width / 2) - 200}px` && dock.offsetWidth === Math.floor(2 * (w.width / 2 - 200 - 216 - 12));
    devDock.anchor = null;
    devDock.obstacles = [];
    hud.layout();
    r.dockFallsBackToBottom = dock.style.bottom === "12px" && dock.style.left === `${Math.round(w.width / 2)}px`;
    r.gapsLetClicksThrough = getComputedStyle(dock).pointerEvents === "none" && getComputedStyle(bar).pointerEvents === "auto";

    // Foundry's light theme and interface scale
    const dark = [getComputedStyle(bar).backgroundColor, getComputedStyle(dock).color];
    overlay.classList.add("f3d-light");
    r.lightThemeRestyles = getComputedStyle(bar).backgroundColor !== dark[0] && getComputedStyle(dock).color !== dark[1];
    overlay.classList.remove("f3d-light");
    overlay.style.setProperty("--ui-scale", "1.25");
    hud.layout();
    r.scaleFollowsInterface = Math.abs(bar.getBoundingClientRect().height - barH * 1.25) < 1 && dock.offsetWidth === Math.floor((w.width - 2 * 12 * 1.25) / 1.25);
    overlay.style.removeProperty("--ui-scale");
    hud.layout();

    // small window: the bar goes to the bottom inside it
    hud.button("windowed").click();
    hud.layout();
    const small = overlay.getBoundingClientRect();
    r.windowedBarInside = overlay.classList.contains("f3d-windowed") && hud.button("windowed").classList.contains("active") && small.width < w.width
      && dock.style.bottom === "12px" && dock.offsetWidth <= small.width && bar.offsetWidth <= dock.offsetWidth;
    hud.button("windowed").click();
    hud.layout();
    r.windowedBack = !overlay.classList.contains("f3d-windowed") && hud.state.folded.length === 0;

    // GM: the building strip above the bar, its rare buttons named, the paint hint between the two
    const shown = (key) => !!hud.button(key).offsetParent;
    const wasOpen = dock.classList.contains("f3d-gm-open");
    if (wasOpen) hud.button("gm").click();
    r.gmDrawerFolded = !shown("painting");
    hud.button("gm").click();
    r.gmDrawerOpens = shown("painting") && shown("undo") && hud.button("painting").closest(".f3d-strip") === strip && strip.nextElementSibling.nextElementSibling === bar;
    r.buildButtonsNamed = ["assets", "painting", "autoOutside", "autoRooms", "clear", "importHeights", "exportHeights"].every((k) => named(hud.button(k))) && !named(hud.button("undo"));
    hud.button("gm").click();
    hud.button("painting").click();
    r.gmDrawerStaysWhilePainting = shown("painting");
    const hint = dock.querySelector(".f3d-hint");
    r.paintHintBetweenStripAndBar = !!hint.offsetParent && hint.previousElementSibling === strip && hint.nextElementSibling === bar;
    hud.button("painting").click();
    r.paintHintGoesAway = !hint.offsetParent && !shown("painting");
    hud.toggleHelp(true);
    r.helpPanel = overlay.querySelectorAll(".f3d-help kbd").length >= 10;
    r.helpButtonLit = hud.button("help").classList.contains("active");
    hud.toggleHelp(false);
    r.helpPanelCloses = !overlay.querySelector(".f3d-help");
  }

  // 8h. 3D assets: panel with thumbnails, place, scatter, select + turn / resize / delete
  {
    hud.button("assets").click();
    const panel = document.querySelector(".f3d-assets");
    r.assetPanelOpens = !!panel && !panel.hidden && panel.querySelectorAll(".f3d-asset").length >= 30;
    r.assetThumbnails = [...panel.querySelectorAll(".f3d-asset img")].filter((i) => i.src.startsWith("data:image")).length >= 30;
    // each tile holds its picture and its name (the list scrolls instead of squeezing them), inside the panel
    const tiles = [...panel.querySelectorAll(".f3d-asset")], grid = panel.querySelector(".f3d-assets-grid");
    r.assetTilesHoldTheirPictures = tiles.every((b) => b.offsetHeight >= b.querySelector("img").offsetHeight + b.querySelector("span").offsetHeight && b.scrollHeight <= b.clientHeight + 1)
      && grid.scrollHeight > grid.clientHeight && panel.getBoundingClientRect().bottom <= hud.element.querySelector(".f3d-bar").getBoundingClientRect().top;
    const before = model.tiles.length;
    panel.querySelector('.f3d-asset[data-model="campfire"]').click();
    r.assetPlacingMode = assets.placing === "campfire" && interaction && true;
    assets.placeAt({ col: 20, row: 3 });
    await new Promise((ok) => setTimeout(ok, 30));
    const placed = model.tiles[model.tiles.length - 1];
    r.assetPlaced = model.tiles.length === before + 1 && placed.model === "campfire" && view.tiles.get(placed.id)?.isModel;
    const sc = placements("tree", { col: 10, row: 10 }, true, (() => { let i = 0; return () => [0.1, 0.9, 0.5, 0.3, 0.7, 0.2, 0.6, 0.4, 0.8][i++ % 9]; })());
    r.assetScatter = sc.length >= 3 && new Set(sc.map((p) => p.col + "," + p.row)).size === sc.length && sc.every((p) => Math.abs(p.col - 10) <= 1 && Math.abs(p.row - 10) <= 1);
    r.assetNatureVariation = sc.some((p) => p.rotation !== 0) && sc.every((p) => p.scale >= 0.85 && p.scale <= 1.15) && placements("crate", { col: 1, row: 1 })[0].rotation === 0;
    assets.setPlacing(null);
    assets.select(placed.id);
    const key = (code, k = code) => window.dispatchEvent(new KeyboardEvent("keydown", { code, key: k, bubbles: true }));
    key("KeyR");
    key("NumpadAdd", "+");
    await new Promise((ok) => setTimeout(ok, 30));
    const t2 = model.tiles.find((tl) => tl.id === placed.id);
    r.assetTurnAndResize = t2.rotation === 45 && Math.abs(t2.width / model.grid.size - 1.1) < 0.01 && !!view._tileBox;
    key("Delete");
    await new Promise((ok) => setTimeout(ok, 30));
    r.assetDeleted = !model.tiles.some((tl) => tl.id === placed.id) && !view.tiles.has(placed.id) && !view._tileBox;
    // the same with real clicks: the click is the tool's alone, and the camera lets go of the mouse after it
    {
      const spotCell = { col: 20, row: 3 };
      view.resetCamera({ x: model.grid.sceneX + (spotCell.col + 0.5) * model.grid.size, y: model.grid.sceneY + (spotCell.row + 0.5) * model.grid.size });
      await frames(60);
      const spot = cellScreen(spotCell.col, spotCell.row);
      const cameraLetGo = async () => {
        const was = view.camera.position.clone();
        pointer("pointermove", { x: spot.x + 60, y: spot.y + 20 });
        pointer("pointermove", { x: spot.x + 120, y: spot.y + 40 });
        await frames(5);
        return view.camera.position.distanceTo(was) < 1e-6;
      };
      const count = model.tiles.length;
      select("hero");
      assets.setPlacing("campfire");
      click(spot);
      const prop = model.tiles[model.tiles.length - 1];
      r.assetClickPlaces = model.tiles.length === count + 1 && prop.model === "campfire";
      r.assetClickFreesCamera = await cameraLetGo();
      click(spot, 2);
      r.assetRightClickStopsPlacing = !assets.placing && controlled.has("hero");
      r.assetRightClickFreesCamera = await cameraLetGo();
      const onProp = screenOf(new THREE.Box3().setFromObject(view.tiles.get(prop.id).group).getCenter(new THREE.Vector3()));
      const pings = view.overlays.pings.length;
      click(onProp);
      r.assetClickSelects = assets.state.selected === prop.id && controlled.has("hero");
      await new Promise((ok) => setTimeout(ok, 600)); // before any move: moving would call the ping off
      r.assetSelectIsNotAPing = view.overlays.pings.length === pings;
      r.assetSelectFreesCamera = await cameraLetGo();
      key("Delete");
    }
    hud.button("assets").click();
    r.assetPanelCloses = panel.hidden && !assets.placing;
  }

  // 9. player view: fog + vision
  setPlayerView(true);
  const g = model.grid;
  const st = view.fogStates;
  r.fogOn = view.fogUniforms.f3dFogOn.value === 1;
  r.heroRoomVisible = st[7 * g.cols + 7] === FOG.VISIBLE;
  r.closedRoomUnseen = st[10 * g.cols + 19] === FOG.UNSEEN; // room B, behind the closed door
  r.enemyBehindDoorHidden = !view.tokens.get("goblin").group.visible;
  r.secretDoorLooksLikeWall = !view.walls.get("w7").door;
  toggleDoor("w15"); // open: room B becomes visible from the corridor (mage)
  r.openDoorRevealsRoom = view.fogStates[10 * g.cols + 19] === FOG.VISIBLE || view.fogStates[5 * g.cols + 15] === FOG.VISIBLE;
  toggleDoor("w15"); // close again: what was seen stays explored
  r.exploredRemembered = view.fogStates[5 * g.cols + 15] === FOG.EXPLORED;
  setPlayerView(false);
  r.gmNoFog = view.fogUniforms.f3dFogOn.value === 0;

  // 10. the browser takes the WebGL context away and gives it back (a driver reset, video memory
  //     needed elsewhere): the view says so both times, drawing meanwhile does not throw, and the
  //     same picture comes back by itself. Last, because it throws away everything on the card.
  {
    const gl = view.renderer.getContext();
    // Resolves a moment after the event (the browser only allows the context back once every
    // listener of "lost" has returned), or with false when it never comes.
    const event = (name) => new Promise((ok) => {
      const giveUp = setTimeout(() => ok(false), 5000);
      canvas.addEventListener(name, () => (clearTimeout(giveUp), setTimeout(() => ok(true), 30)), { once: true });
    });
    // The picture as 24 numbers: the brightness of an 8 x 8 patch at each point of a 6 x 4 grid.
    const picture = () => {
      for (let i = 0; i < 40 && (i < 3 || !view.settled); i++) view._loop(view._last + 33);
      const out = [], px = new Uint8Array(8 * 8 * 4);
      for (let row = 0; row < 4; row++) {
        for (let col = 0; col < 6; col++) {
          gl.readPixels(Math.round(((col + 0.5) / 6) * gl.drawingBufferWidth) - 4, Math.round(((row + 0.5) / 4) * gl.drawingBufferHeight) - 4, 8, 8, gl.RGBA, gl.UNSIGNED_BYTE, px);
          let sum = 0;
          for (let i = 0; i < px.length; i += 4) sum += 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
          out.push(sum / 64);
        }
      }
      return out;
    };
    view.setAmbienceOptions({ lightFlicker: false, dust3d: false }); // nothing that moves between the two pictures
    let lost = 0, back = 0;
    view.onContextLost = () => lost++;
    view.onContextRestored = () => back++;
    const before = picture();
    let ev = event("webglcontextlost");
    view.renderer.forceContextLoss();
    r.contextLossReported = (await ev) && view.contextLost === true && lost === 1 && back === 0;
    frames(3);
    r.drawsNothingWhileContextLost = gl.isContextLost();
    ev = event("webglcontextrestored");
    view.renderer.forceContextRestore();
    r.contextRestoreReported = (await ev) && view.contextLost === false && lost === 1 && back === 1 && !gl.isContextLost();
    const after = picture();
    const delta = Math.max(...before.map((v, i) => Math.abs(v - after[i])));
    r.pictureAfterContextLoss = `largest change ${delta.toFixed(1)} of 255, brightness ${Math.round(Math.min(...before))} to ${Math.round(Math.max(...before))}`;
    r.pictureBackAfterContextLoss = delta < 4 && Math.max(...before) - Math.min(...before) > 25;
    view.onContextLost = view.onContextRestored = null;
    view.setAmbienceOptions({ lightFlicker: true, dust3d: true });
  }
  return r;
}

