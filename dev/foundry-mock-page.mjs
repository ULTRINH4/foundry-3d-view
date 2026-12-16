/**
 * Mock-Foundry harness page: boots fake Foundry globals, loads the real module (scripts/main.mjs)
 * and drives it through Foundry-style hooks and document updates.
 * URL params: ?gm=0 (player)  ?levels=1 (v14-like levels)  ?selftest=1  ?open=1
 */
import { bootMockFoundry } from "./foundry-mock.mjs";
import { modelFromJSON } from "../scripts/core/scene-model.mjs";
import { drawDungeon, drawToken, drawBalcony, drawRug, drawRoof } from "./art.mjs";
import { createHeightMap, setHeight } from "../scripts/core/heights.mjs";

const params = new URLSearchParams(location.search);
const json = await fetch("./sample-scene.json").then((r) => r.json());
const m = modelFromJSON(json);
const dungeon = drawDungeon(m);
const balcony = drawBalcony(m);
const tileArt = { rug: drawRug(), roofC: drawRoof() };
const env = await bootMockFoundry({
  art: {
    dungeon,
    token: (t) => drawToken({ ...t, src: `gen:${t._id}` }),
    tile: (t) => tileArt[t._id],
    level: (l) => (l.id === "balcony" ? balcony : dungeon),
  },
});

const api = () => game.modules.get("foundry-3d-view").api;
const status = (s) => (document.getElementById("status").textContent = s);
const controls = document.getElementById("controls");
const addBtn = (label, fn) => {
  const b = document.createElement("button");
  b.textContent = label;
  b.onclick = fn;
  controls.appendChild(b);
};
addBtn("Toggle 3D (API)", () => api().toggle());
addBtn("Door w15 (updateWall)", () => {
  const w = canvas.scene.walls.get("w15");
  w.update({ ds: w.ds === 1 ? 0 : 1 });
});
addBtn("Move goblin (updateToken)", () => {
  const d = canvas.scene.tokens.get("goblin");
  d.update({ x: d.x + 100 });
});
status(`mock Foundry: ${game.user.isGM ? "GM" : "player"} - module API ${api() ? "ready" : "missing"}`);
if (params.has("open")) await api().open();

if (params.has("selftest")) {
  run().catch((e) => ({ error: String(e?.stack ?? e) })).then((r) => {
    document.body.dataset.selftest = JSON.stringify(r);
    status("selftest " + JSON.stringify(r));
  });
}

async function run() {
  const r = {};
  const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
  const isGM = game.user.isGM;

  // Registration
  r.settingsRegistered = ["wallHeight", "heightStep", "showGrid", "fog3d", "cutMode", "showRoofs", "windowed", "wallMode", "wallTexture", "doorTexture", "wallTextureScale"]
    .every((k) => env.settings.has(`foundry-3d-view.${k}`));
  r.keybindingRegistered = !!game.keybindings.registry["foundry-3d-view.toggle"];
  const controlsV13 = { tokens: { name: "tokens", tools: {} } };
  Hooks.callAll("getSceneControlButtons", controlsV13);
  const tool = controlsV13.tokens.tools.f3dToggle;
  r.sceneControlToolV13 = !!tool && typeof tool.onChange === "function";
  const controlsV12 = [{ name: "token", tools: [] }];
  Hooks.callAll("getSceneControlButtons", controlsV12);
  r.sceneControlToolArray = controlsV12[0].tools.some((x) => x.name === "f3dToggle" && typeof x.onClick === "function");
  r.v13ToolHasNoLegacyOnClick = tool.onClick === undefined; // v13 would call both and toggle twice

  // Open via the scene control button
  tool.onChange();
  for (let i = 0; i < 50 && !api().isOpen; i++) await wait(50);
  await wait(300);
  r.opens = api().isOpen && !!document.getElementById("f3d-overlay");
  r.overlayAfterBoard = document.getElementById("board").nextElementSibling?.id === "f3d-overlay";
  const view = window.__f3dView = findView();
  r.viewBuilt = !!view && view.walls.size > 0 && view.tokens.size === 6 && view.tiles.size === 5;
  r.lightsLoaded = view.lights.length === 4; // 3 ambient + hero torch
  r.darknessApplied = Math.abs(view.darkness - json.darkness) < 1e-6;

  // Wall look follows the module settings; a wall flag overrides it
  r.wallsInheritMapByDefault = view.wallMaterialKeyOf("w1") === "map";
  await game.settings.set("foundry-3d-view", "wallTexture", "textures/stone.webp");
  await game.settings.set("foundry-3d-view", "wallMode", "texture");
  r.wallModeSettingApplies = view.wallMaterialKeyOf("w1") === "tex:repeat:1:textures/stone.webp";
  await canvas.scene.walls.get("w2").update({ flags: { "foundry-3d-view": { texture: "textures/brick.webp" } } });
  r.wallFlagOverrides = view.wallMaterialKeyOf("w2") === "tex:repeat:1:textures/brick.webp";
  await game.settings.set("foundry-3d-view", "wallMode", "map");
  r.wallFlagSurvivesModeChange = view.wallMaterialKeyOf("w2") === "tex:repeat:1:textures/brick.webp" && view.wallMaterialKeyOf("w1") === "map";

  // Door updates through the document
  const door = canvas.scene.walls.get("w15");
  const before = view.walls.get("w15").door.target;
  await door.update({ ds: 1 });
  r.updateWallSwingsDoor = Math.abs(view.walls.get("w15").door.target - before - Math.PI / 2) < 1e-6;
  await door.update({ ds: 0 });

  // Token movement through the document
  const gob = canvas.scene.tokens.get("goblin");
  await gob.update({ x: gob.x + 100 });
  r.updateTokenMovesStandee = Math.abs(view.tokens.get("goblin").target.x - ((gob.x + 50 - 1400) / 100)) < 1e-6;

  // Wall/tile/light create + delete
  const nw = { _id: "wNew", c: [300, 300, 500, 300], move: 20, sight: 20, door: 0, ds: 0 };
  const wdoc = new (door.constructor)("Wall", nw, canvas.scene);
  canvas.scene.walls.set(wdoc);
  Hooks.callAll("createWall", wdoc, {}, "user");
  r.createWall = view.walls.has("wNew");
  canvas.scene.walls.delete("wNew");
  Hooks.callAll("deleteWall", wdoc, {}, "user");
  r.deleteWall = !view.walls.has("wNew");
  const lightDoc = canvas.scene.lights.get("torchB");
  await lightDoc.update({ config: { dim: 50 } });
  r.updateLight = view.lights.find((l) => l.id === "torchB")?.dim === 50;
  const tileDoc = canvas.scene.tiles.get("rug");
  await tileDoc.update({ rotation: 45 });
  await wait(50);
  r.updateTile = view.tiles.get("rug")?.data.rotation === 45;

  // Darkness change
  await canvas.scene.update({ environment: { darknessLevel: 0.9 } });
  canvas.environment.darknessLevel = 0.9;
  Hooks.callAll("lightingRefresh");
  r.darknessUpdates = Math.abs(view.darkness - 0.9) < 1e-6;

  // Selection + move from the 3D view
  const hero = canvas.tokens.get("hero");
  hero.control();
  r.selectionRing = view.tokens.get("hero").ring.visible;
  const ctrl = findController();
  await ctrl._moveToken("hero", { col: 6, row: 6 });
  r.moveFromView = canvas.scene.tokens.get("hero").x === 200 + 600 && canvas.scene.tokens.get("hero").y === 200 + 600;
  r.measureLabel = ctrl._measure({ col: 6, row: 6 }, { col: 9, row: 8 });
  r.measureUsesFoundry = r.measureLabel.startsWith("20 ft");

  if (!isGM) {
    // Players cannot walk through walls, cannot open locked doors.
    const n = env.notes.length;
    await ctrl._moveToken("hero", { col: 6, row: 12 }); // through room A's south wall
    r.playerBlockedByWall = canvas.scene.tokens.get("hero").y === 800 && env.notes.length > n;
    await canvas.scene.walls.get("w15").update({ ds: 2 });
    await ctrl._toggleDoor("w15");
    r.playerCannotOpenLocked = canvas.scene.walls.get("w15").ds === 2;
    await canvas.scene.walls.get("w15").update({ ds: 0 });
    await ctrl._toggleDoor("w15");
    r.playerOpensDoor = canvas.scene.walls.get("w15").ds === 1;
    await canvas.scene.walls.get("w15").update({ ds: 0 });
    // Fog of war and token visibility
    ctrl._updateFog();
    r.fogOnForPlayer = view.fogUniforms.f3dFogOn.value === 1;
    ctrl.syncVisibility();
    r.enemyBehindWallHidden = !view.tokens.get("goblin").group.visible;
    r.hiddenTokenHidden = !view.tokens.get("ghost").group.visible;
    r.secretDoorIsWall = !view.walls.get("w7").door;
  } else {
    // GM: paint heights, saved to scene flags and reapplied from the hook
    let h = createHeightMap(view.grid.cols, view.grid.rows);
    h = setHeight(h, 10, 10, 5);
    ctrl._queueSaveHeights(canvas.scene, h);
    ctrl._flushHeights();
    await wait(20);
    r.heightsSavedToFlags = canvas.scene.flags["foundry-3d-view"].heights.data[10 * view.grid.cols + 10] === 5;
    r.heightsApplied = view.getHeights().data[10 * view.grid.cols + 10] === 5;
    ctrl._updateFog();
    r.noFogForGM = view.fogUniforms.f3dFogOn.value === 0;
    r.gmSeesHiddenAsGhost = view.tokens.get("ghost").group.visible && view.tokens.get("ghost").card.material.opacity < 1;
    // HUD toggles persist to client settings
    // default is the cutaway; the "down" part of the walls control saves it, the C key goes round
    r.cutawayIsDefault = view.cutMode === "cutaway" && document.querySelector('[data-key="cutaway"]').dataset.mode === "cutaway";
    document.querySelector('[data-key="cutaway-down"]').click();
    r.cutawaySettingSaved = game.settings.get("foundry-3d-view", "cutMode") === "down" && view.cutMode === "down";
    ctrl.hud.cycleWalls();
    r.wallsKeyGoesRound = game.settings.get("foundry-3d-view", "cutMode") === "up";
    document.querySelector('[data-key="cutaway-cutaway"]').click();
    r.cutawayBack = view.cutMode === "cutaway" && game.settings.get("foundry-3d-view", "cutMode") === "cutaway";
  }

  // The toolbar in Foundry's interface: above the hotbar, clear of the side columns, named through
  // Foundry's tooltips, in Foundry's theme and scale, Move ready only with a token of one's own
  {
    const q = (s) => document.querySelector(s);
    const dock = q(".f3d-hud"), bar = q(".f3d-bar"), overlay = q("#f3d-overlay");
    const hot = q("#hotbar").getBoundingClientRect();
    r.toolbarAboveHotbar = dock.style.bottom === `${Math.round(innerHeight - hot.top + 10)}px` && bar.getBoundingClientRect().bottom <= hot.top
      && Math.abs((bar.getBoundingClientRect().left + bar.getBoundingClientRect().right) / 2 - (hot.left + hot.right) / 2) < 2;
    // (the players list is wider than its frame, as in Foundry: what counts is what stands in the frame)
    r.toolbarClearOfSides = bar.getBoundingClientRect().left >= q("#players-active").getBoundingClientRect().right && q("#players-active").getBoundingClientRect().right > q("#players").getBoundingClientRect().right
      && dock.offsetWidth === Math.floor(2 * (innerWidth / 2 - q("#players-active").getBoundingClientRect().right - 12));
    r.toolbarUnderInterface = getComputedStyle(dock).zIndex < 30;
    const left = q('[data-key="rotateLeft"]');
    r.toolbarFoundryTooltips = left.dataset.tooltipHtml?.includes("<kbd") && left.dataset.tooltipText === `${game.i18n.localize("F3D.HUD.RotateLeft")} (Q)` && !left.title
      && left.getAttribute("aria-label") === game.i18n.localize("F3D.HUD.RotateLeft") && dock.dataset.tooltipDirection === "UP";
    r.toolbarNoSpriteButton = !q('.f3d-hud [data-key="spriteFacing"]');
    // Move: the hero is selected (and owned); with nothing selected the button is dimmed and says why
    const move = q('[data-key="move"]');
    r.moveReadyWithOwnToken = move.getAttribute("aria-disabled") === "false";
    canvas.tokens.releaseAll();
    await wait(60);
    r.moveDimmedWithoutToken = move.getAttribute("aria-disabled") === "true" && move.dataset.tooltipText === game.i18n.localize("F3D.HUD.MoveNoToken");
    if (!isGM) {
      canvas.tokens.get("goblin").control();
      await wait(60);
      r.moveDimmedForSomeoneElsesToken = move.getAttribute("aria-disabled") === "true";
      canvas.tokens.releaseAll();
    }
    hero.control();
    await wait(60);
    r.moveReadyAgain = move.getAttribute("aria-disabled") === "false";
    // Foundry's light interface theme and interface scale (no hook tells: the controller looks)
    q("#interface").classList.add("theme-light");
    await wait(250);
    r.toolbarFollowsLightTheme = overlay.classList.contains("f3d-light");
    q("#interface").classList.remove("theme-light");
    document.body.style.setProperty("--ui-scale", "1.2");
    await wait(250);
    r.toolbarFollowsDarkTheme = !overlay.classList.contains("f3d-light");
    r.toolbarFollowsScale = Math.abs(new DOMMatrix(getComputedStyle(dock).transform).a - 1.2) < 1e-3 && dock.style.bottom === `${Math.round(innerHeight - hot.top + 12)}px`;
    document.body.style.removeProperty("--ui-scale");
    await wait(250);
    r.toolbarScaleBack = Math.abs(new DOMMatrix(getComputedStyle(dock).transform).a - 1) < 1e-3;
    // the hotbar moved (a second row): the toolbar goes up with it
    q("#hotbar").style.height = "128px";
    await wait(250);
    r.toolbarFollowsHotbar = dock.style.bottom === `${Math.round(16 + 128 + 10)}px`;
    q("#hotbar").style.height = "";
    await wait(250);
    // the small window has no Foundry interface around it: the bar sits at its bottom
    await game.settings.set("foundry-3d-view", "windowed", true);
    await wait(250);
    r.windowedBySetting = overlay.classList.contains("f3d-windowed") && q('[data-key="windowed"]').classList.contains("active") && dock.style.bottom === "12px";
    q('[data-key="windowed"]').click();
    await wait(250);
    r.windowedButtonSaves = !overlay.classList.contains("f3d-windowed") && game.settings.get("foundry-3d-view", "windowed") === false
      && dock.style.bottom === `${Math.round(innerHeight - hot.top + 10)}px`;
    // the tactics camera chosen in the settings window lights its button
    await game.settings.set("foundry-3d-view", "cameraMode", "tactics");
    r.tacticsSettingLightsButton = q('[data-key="tactics"]').classList.contains("active") && view.cameraMode === "tactics";
    await game.settings.set("foundry-3d-view", "cameraMode", "free");
    r.tacticsSettingBack = !q('[data-key="tactics"]').classList.contains("active");
  }
  if (params.has("levels")) {
    r.levelsBuilt = view.levelFloors.length === 1 && !!document.querySelector(".f3d-level");
    r.archerOnLevel2 = view.tokens.get("archer").data.levelIndex === 1;
  }

  // Scene redraw reloads; closing removes everything and unhooks
  const modelBefore = findController().model;
  Hooks.callAll("canvasReady", canvas);
  for (let i = 0; i < 40 && findController().model === modelBefore; i++) await wait(50);
  await wait(300);
  r.reloadOnCanvasReady = api().isOpen && findController().model !== modelBefore && findView().walls.size > 0 &&
    document.querySelectorAll(".f3d-hud").length === 1;
  // Closing in the middle of a reload must not throw
  Hooks.callAll("canvasReady", canvas);
  api().close();
  await wait(400);
  r.closeDuringReloadSafe = !api().isOpen && !document.getElementById("f3d-overlay");
  await api().open();
  await wait(200);
  const hooksBefore = Hooks.count("updateWall");
  api().close();
  r.closes = !api().isOpen && !document.getElementById("f3d-overlay");
  r.unhooks = Hooks.count("updateWall") < hooksBefore;
  // Keybinding toggles too
  game.keybindings.registry["foundry-3d-view.toggle"].onDown();
  for (let i = 0; i < 50 && !api().isOpen; i++) await wait(50);
  r.keybindingOpens = api().isOpen;

  // The welcome card offers the demo scene, and the toolbar can call the players in: GM only
  for (let i = 0; i < 80 && !findController().interaction; i++) await wait(50); // the toolbar is built once the scene is loaded
  r.demoOfferedToGmOnly = !!document.querySelector("#f3d-overlay .f3d-welcome-demo") === isGM && !!document.querySelector("#f3d-overlay .f3d-welcome-ok");
  r.playersButtonForGmOnly = !!document.querySelector('.f3d-hud [data-key="players"]') === isGM;
  r.apiHasNewCalls = ["createDemoScene", "openForPlayers", "copyDiagnostics"].every((k) => typeof api()[k] === "function");

  // Press and hold on the ground: Foundry's ping at that point; a click or a drag is not a ping
  {
    const v = findView(), cv = v.renderer.domElement, g = v.grid, cell = { col: 4, row: 6 };
    const centre = { x: g.sceneX + (cell.col + 0.5) * g.size, y: g.sceneY + (cell.row + 0.5) * g.size };
    cv.setPointerCapture = cv.releasePointerCapture = () => {}; // synthetic events have no real pointer
    v.resetCamera(centre);
    for (let i = 0; i < 40 && (i < 4 || !v.settled); i++) await wait(50);
    v.camera.updateMatrixWorld();
    const p = v._cellWorld(cell.col, cell.row, 0).project(v.camera), box = cv.getBoundingClientRect();
    const at = { x: box.left + ((p.x + 1) / 2) * box.width, y: box.top + ((1 - p.y) / 2) * box.height };
    const fire = (type, pt, buttons = 0) => cv.dispatchEvent(new PointerEvent(type, {
      clientX: pt.x, clientY: pt.y, button: 0, buttons, pointerId: 1, pointerType: "mouse", isPrimary: true, bubbles: true,
    }));
    const n = env.pings.length;
    fire("pointerdown", at, 1);
    await wait(300);
    r.pingWaitsHalfASecond = env.pings.length === n;
    await wait(350);
    fire("pointerup", at);
    const ping = env.pings[n];
    r.holdOnGroundPings = env.pings.length === n + 1 && Math.abs(ping.x - centre.x) < g.size / 2 && Math.abs(ping.y - centre.y) < g.size / 2;
    fire("pointerdown", at, 1);
    await wait(100);
    fire("pointerup", at); // a click
    const away = { x: at.x + 40, y: at.y };
    fire("pointerdown", at, 1);
    fire("pointermove", away, 1); // a drag (the camera)
    await wait(650);
    fire("pointerup", away);
    r.clickAndDragDoNotPing = env.pings.length === n + 1;
  }

  // Diagnostics for a bug report: on the clipboard, without names or file paths
  {
    const text = await api().copyDiagnostics();
    r.diagnosticsCopied = env.clipboard.text === text && text.includes("**Module:** foundry-3d-view") && text.includes("**System:** mock-system 1.0")
      && text.includes("**3D view:** open") && /\*\*Graphics:\*\* (?!unknown)/.test(text) && text.includes("quality=high");
    r.diagnosticsKeepPrivate = !text.includes(canvas.scene.name) && !text.includes("textures/") && !text.includes(game.user.name) && text.includes("wallTexture=(custom)");
  }

  // The WebGL context is lost and given back: a warning and a note with a way out, then both go.
  // Lost again, the note's button reopens the view on a new canvas.
  {
    const lostView = findView(), cv = lostView.renderer.domElement, n = env.notes.length;
    // a moment after the event (the context may only come back once every listener of "lost" has
    // returned), or false when it never comes
    const event = (name) => new Promise((ok) => {
      const giveUp = setTimeout(() => ok(false), 5000);
      cv.addEventListener(name, () => (clearTimeout(giveUp), setTimeout(() => ok(true), 30)), { once: true });
    });
    const said = (kind) => env.notes.slice(n).filter(([k]) => k === kind).length;
    let ev = event("webglcontextlost");
    lostView.renderer.forceContextLoss();
    await ev;
    const note = document.querySelector("#f3d-overlay .f3d-context-lost");
    r.contextLostWarns = lostView.contextLost && !!note?.querySelector("button") && note.textContent.length > 40 && said("warn") === 1;
    ev = event("webglcontextrestored");
    lostView.renderer.forceContextRestore();
    await ev;
    r.contextRestoredClearsNote = !lostView.contextLost && !document.querySelector(".f3d-context-lost") && said("info") === 1;
    ev = event("webglcontextlost");
    lostView.renderer.forceContextLoss();
    await ev;
    document.querySelector(".f3d-context-lost button").click();
    for (let i = 0; i < 80 && (findView() === lostView || !findView()?.settled); i++) await wait(50);
    r.contextNoteReopens = api().isOpen && findView() !== lostView && !findView().contextLost && !document.querySelector(".f3d-context-lost")
      && document.querySelectorAll("#f3d-overlay").length === 1;
  }
  api().close();

  // "Open for players". A scene marked for it opens the view for a player, not for the GM, and
  // only on arriving: the same scene drawn again leaves a closed view closed.
  {
    const SOCKET = "module.foundry-3d-view";
    const opened = async () => {
      for (let i = 0; i < 40 && !api().isOpen; i++) await wait(50);
      await wait(300);
      return api().isOpen;
    };
    await canvas.scene.update({ flags: { "foundry-3d-view": { autoOpen: true } } });
    r.sceneMarkOpensForPlayersOnly = (await opened()) === !isGM;
    api().close();
    Hooks.callAll("canvasReady", canvas);
    await wait(400);
    r.redrawDoesNotReopen = !api().isOpen;
    // The GM's button sends one message; a player has no such power.
    const sent = env.socket.sent.length;
    const players = api().openForPlayers();
    r.gmButtonAsksThePlayersHere = isGM
      ? players === 1 && env.socket.sent.length === sent + 1 && env.socket.sent[sent][0] === SOCKET && env.socket.sent[sent][1].sceneId === canvas.scene.id
      : players === 0 && env.socket.sent.length === sent;
    // A GM's message opens the view of a player on that scene; the player can refuse; a player cannot ask.
    const ask = { action: "open", sceneId: canvas.scene.id, userId: "gm2" };
    const notes = env.notes.length;
    env.socket.receive(SOCKET, ask);
    r.gmRequestOpensForPlayersOnly = (await opened()) === !isGM && env.notes.slice(notes).some(([, text]) => text.includes("Second GM")) === !isGM;
    api().close();
    env.socket.receive(SOCKET, { ...ask, sceneId: "other" });
    env.socket.receive(SOCKET, { ...ask, userId: "p1" });
    await game.settings.set("foundry-3d-view", "autoOpen", false);
    env.socket.receive(SOCKET, ask);
    await wait(500);
    r.requestIgnoredWhenNotMeantOrRefused = !api().isOpen;
    await game.settings.set("foundry-3d-view", "autoOpen", true);
    await canvas.scene.update({ flags: { "foundry-3d-view": { autoOpen: false } } });
  }
  r.warnings = JSON.stringify(env.notes);
  return r;
}

function findController() {
  return api()._controller;
}
function findView() {
  return api()._controller?.view;
}
