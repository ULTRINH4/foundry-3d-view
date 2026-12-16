/**
 * Foundry glue: builds the overlay, feeds the View3D from the current scene and keeps it in sync
 * through document hooks. Everything Foundry-specific lives in scripts/foundry and in main.mjs.
 *
 * The controller is one class written in several files. This one opens and closes the view, loads
 * the scene and listens to Foundry's hooks; the rest are parts added at the bottom:
 * controller-actions.mjs (what a click does), controller-play.mjs (spell areas, targets, labels,
 * pings, combat) and controller-vision.mjs (lights, visibility, fog of war).
 */
import { MODULE_ID } from "../core/constants.mjs";
import { buildSceneModel, tokenData } from "../core/scene-model.mjs";
import { wallData } from "../core/walls.mjs";
import { heightMapsEqual, normalizeHeightMap } from "../core/heights.mjs";
import { tileData, levelIndexFor } from "../core/scene-extras.mjs";
import { tokenCenter } from "../core/coords.mjs";
import { View3D } from "../render/view3d.mjs";
import { createHud } from "../ui/hud.mjs";
import { createInteraction } from "../ui/interact.mjs";
import { createAssetTool } from "../ui/assets.mjs";
import { EffectsBridge } from "./effects-bridge.mjs";
import { FoundryLightSampler } from "./light-sampler.mjs";
import { openSettingsMenu } from "./settings-menu.mjs";
import { createDemoScene } from "./demo-scene.mjs";
import { exportHeights, importHeights } from "./height-files.mjs";
import { openForPlayers } from "./open-for-players.mjs";
import { interfaceBoxes, interfaceIsLight, interfaceSignature } from "./interface.mjs";
import { lowerQuality } from "../core/quality.mjs";
import {
  t, ambienceSettings, wallStyle, isSupportedGrid, currentDarkness, resolveSrc, confirmDialog, STYLE_OPTION_KEYS,
} from "./controller-helpers.mjs";
import { mixin } from "../core/mixin.mjs";
import { ActionsPart } from "./controller-actions.mjs";
import { PlayPart } from "./controller-play.mjs";
import { VisionPart } from "./controller-vision.mjs";

export class Tactics3DController {
  constructor() {
    this.view = null;
    this.hud = null;
    this.interaction = null;
    this.overlay = null;
    this.model = null;
    this._hooks = [];
    this._visTimer = null;
    this._saveTimer = null;
    this._pendingHeights = null; // { scene, map } painted and not saved yet
    this._opening = null;
    this._explored = new Map(); // sceneId -> Uint8Array (fog memory for this session)
    this.effects = new EffectsBridge();
    this.lightSampler = new FoundryLightSampler();
    this._sampling = false; // true while lighting/vision come from Foundry's own rendering
    this._fogQueued = false;
  }

  get isOpen() {
    return !!this.overlay;
  }

  toggle() {
    // Guard against two triggers for one user action (e.g. a button firing two callbacks).
    const now = Date.now();
    if (now - (this._lastToggle ?? 0) < 250) return;
    this._lastToggle = now;
    return this.isOpen ? this.close() : this.open();
  }

  async open() {
    if (this.isOpen || this._opening) return;
    const scene = canvas?.scene;
    if (!canvas?.ready || !scene) {
      ui.notifications.warn(t("F3D.Notify.NoScene"));
      return;
    }
    if (!isSupportedGrid(scene)) {
      ui.notifications.warn(t("F3D.Notify.SquareOnly"));
      return;
    }
    this._opening = this._build().finally(() => (this._opening = null));
    await this._opening;
    ui.controls?.render?.();
  }

  async _build() {
    const overlay = document.createElement("div");
    overlay.id = "f3d-overlay";
    if (game.settings.get(MODULE_ID, "windowed")) overlay.classList.add("f3d-windowed");
    overlay.classList.toggle("f3d-light", interfaceIsLight());
    const viewport = document.createElement("div");
    viewport.className = "f3d-viewport";
    overlay.appendChild(viewport);
    const board = document.getElementById("board");
    if (board?.parentElement) board.after(overlay);
    else document.body.appendChild(overlay);
    this.overlay = overlay;

    this.view = new View3D(viewport, {
      portraits: game.settings.get(MODULE_ID, "portraits"),
      isGM: game.user.isGM,
      wallHeight: Number(game.settings.get(MODULE_ID, "wallHeight")) || 1.5,
      showGrid: game.settings.get(MODULE_ID, "showGrid"),
      cutMode: game.settings.get(MODULE_ID, "cutMode"),
      showRoofs: game.settings.get(MODULE_ID, "showRoofs"),
      startHidden: !game.user.isGM,
      cameraMode: game.settings.get(MODULE_ID, "cameraMode"),
      spriteFacing: game.settings.get(MODULE_ID, "spriteFacing"),
      ...wallStyle(),
      ...ambienceSettings(),
      quality: game.settings.get(MODULE_ID, "quality"),
      onLowFps: (fps) => this._onLowFps(fps),
      tokenBase: game.settings.get(MODULE_ID, "tokenBase"),
      tokenBaseColor: game.settings.get(MODULE_ID, "tokenBaseColor"),
      tokenBaseHeight: game.settings.get(MODULE_ID, "tokenBaseHeight"),
      resolveSrc,
    });
    this.view.onContextLost = () => this._onContextLost();
    this.view.onContextRestored = () => this._onContextRestored();
    await this._loadScene();
    if (this.overlay !== overlay) return; // closed while loading
    this._buildHud();
    this._buildInteraction();
    this._registerHooks();
    this._startSampling();
    this._hudTimer = setInterval(() => {
      const hud = canvas.tokens?.hud ?? canvas.hud?.token;
      if (hud?.rendered && hud.object) this._positionTokenHUD(hud);
      // the toolbar steps aside while Foundry's Token HUD is open over the view
      this.overlay?.classList.toggle("f3d-yield", !!(hud?.rendered && hud.object));
      this._followInterface();
    }, 100);
    this._visTimer = setInterval(() => {
      this.syncVisibility();
      this._updateRoofFocus();
      this._queueFog();
    }, 400);
  }

  _buildHud() {
    this.hud?.destroy();
    this.assets?.destroy();
    this.assets = null;
    if (game.user.isGM) {
      this.assets = createAssetTool(this.overlay, this.view, {
        t,
        isBusy: () => !!this.hud?.state.painting,
        onPlace: (items) => this._placeAssets(items),
        onTransform: (id, change) => this._transformAsset(id, change),
        onDelete: (id) => canvas.scene.tiles.get(id)?.delete(),
        getTile: (id) => {
          const d = canvas.scene.tiles.get(id);
          return d ? { rotation: Number(d.rotation) || 0, scale: (Number(d.width) || canvas.dimensions.size) / canvas.dimensions.size } : null;
        },
      });
    }
    const scene = canvas.scene; // the one this bar paints: each scene gets a bar of its own
    const distance = canvas.dimensions.distance ?? scene.grid.distance;
    this.hud = createHud(this.overlay, {
      view: this.view,
      t,
      isGM: game.user.isGM,
      step: Math.round((Number(game.settings.get(MODULE_ID, "heightStep")) || 0.5) * distance * 1000) / 1000,
      unitLabel: scene.grid?.units ?? "",
      levels: this.model.levels,
      viewedLevelIndex: this.model.viewedLevelIndex,
      initial: {
        cutMode: game.settings.get(MODULE_ID, "cutMode"),
        showRoofs: game.settings.get(MODULE_ID, "showRoofs"),
        cameraMode: game.settings.get(MODULE_ID, "cameraMode"),
      },
      // Save only what a button changed, so nothing chosen elsewhere is written over.
      onViewSettings: (chosen) => {
        for (const key of ["cutMode", "showRoofs", "cameraMode"]) {
          if (chosen[key] !== undefined && game.settings.get(MODULE_ID, key) !== chosen[key]) game.settings.set(MODULE_ID, key, chosen[key]);
        }
      },
      getWalls: () => Array.from(canvas.scene.walls).map(wallData).filter((w) => !w.levelIndex),
      getFocus: () => this._focusPoint(),
      onHeightsChanged: (h) => this._queueSaveHeights(scene, h),
      onImportHeights: () => this._importHeights(scene),
      onExportHeights: () => exportHeights(scene, this.view.getHeights()),
      onClose: () => this.close(),
      onToggleAssets: game.user.isGM ? () => this.assets?.toggle() : undefined,
      showWelcome: !game.settings.get(MODULE_ID, "seenWelcome"),
      onWelcomeDone: () => game.settings.set(MODULE_ID, "seenWelcome", true),
      onCreateDemo: game.user.isGM ? () => createDemoScene() : undefined,
      onOpenForPlayers: game.user.isGM ? () => openForPlayers() : undefined,
      onOpenSettings: () => openSettingsMenu(),
      onToggleMove: () => this.interaction?.toggleMoveMode(),
      canMove: this._canMoveSelected(),
      windowed: this.overlay.classList.contains("f3d-windowed"),
      onToggleWindowed: () => this.setWindowed(!this.overlay.classList.contains("f3d-windowed")),
      getDock: () => this._dock(),
      foundryTooltips: !!game.tooltip,
      confirm: (msg) => confirmDialog(msg),
    });
    this._dockSig = interfaceSignature(this._dock());
  }

  /** Is the first selected token one this user may move (what the toolbar's Move button acts on). */
  _canMoveSelected() {
    const p = canvas.tokens?.controlled?.[0];
    return !!p && (game.user.isGM || p.isOwner);
  }

  /**
   * What the toolbar keeps clear of: Foundry's hotbar below it and the columns at the sides. A
   * small window has none of that around it; there the bar sits at the bottom of the window.
   */
  _dock() {
    if (!this.overlay || this.overlay.classList.contains("f3d-windowed")) return { anchor: null, obstacles: [] };
    return interfaceBoxes();
  }

  /** Foundry's interface changed theme, scale or shape since the last look: follow it. */
  _followInterface() {
    if (!this.overlay || !this.hud) return;
    this.overlay.classList.toggle("f3d-light", interfaceIsLight());
    const sig = interfaceSignature(this._dock());
    if (sig === this._dockSig) return;
    this._dockSig = sig;
    this.hud.layout();
  }

  /**
   * Show the view as a small window over the map, or on the whole screen (the toolbar's window
   * button, or the setting). Returns the state it ends in.
   */
  setWindowed(on, { save = true } = {}) {
    on = !!on;
    if (this.overlay && this.overlay.classList.contains("f3d-windowed") !== on) {
      // Full screen: frame the hidden 2D view on the scene for sampling; window: give it back.
      if (on) this.lightSampler.restoreView();
      else if (this._samplingWanted()) setTimeout(() => this.lightSampler.frameScene(), 0);
      this.overlay.classList.toggle("f3d-windowed", on);
      this._dockSig = null;
    }
    this.hud?.setWindowed(on);
    if (save && game.settings.get(MODULE_ID, "windowed") !== on) game.settings.set(MODULE_ID, "windowed", on);
    return on;
  }

  _buildInteraction() {
    this.interaction?.destroy();
    this.interaction = createInteraction(this.view, {
      isBusy: () => !!this.hud?.state.painting || !!this.assets?.placing,
      getControlled: () => (canvas.tokens?.controlled ?? []).map((p) => p.document.id),
      canControl: (id) => {
        const p = canvas.tokens?.get(id);
        return !!p && (game.user.isGM || p.isOwner);
      },
      onSelectToken: (id, additive) => canvas.tokens?.get(id)?.control({ releaseOthers: !additive }),
      onReleaseAll: () => canvas.tokens?.releaseAll(),
      onMoveToken: (id, cell, path, cost) => this._moveToken(id, cell, path, cost),
      onMoveModeChange: (on) => this.hud?.setMoveActive(on),
      onMoveAvailable: (on) => this.hud?.setMoveEnabled(on),
      onCycleWalls: () => this.hud?.cycleWalls(),
      onStepToken: (id, cell) => this._stepToken(id, cell),
      onTargetToken: (id, keep) => {
        const p = canvas.tokens?.get(id);
        if (p?.isVisible) p.setTarget(!p.isTargeted, { releaseOthers: !keep });
      },
      onToggleDoor: (id) => this._toggleDoor(id),
      onTokenContext: (id) => this._openTokenHUD(id),
      measure: (from, to) => this._measure(from, to),
      computeRange: (id) => this._computeRange(id),
      canMoveAnywhere: () => game.user.isGM,
      onBlocked: () => ui.notifications.warn(t("F3D.Notify.OutOfRange")),
      onPing: (point) => this._ping(point),
    });
  }

  async _loadScene() {
    const model = buildSceneModel(canvas.scene, canvas.dimensions, { viewedLevelId: canvas.level?.id ?? null, tokenArt: game.settings.get(MODULE_ID, "tokenArt") });
    model.background.src = resolveSrc(model.background.src);
    for (const tok of model.tokens) {
      tok.src = resolveSrc(tok.src);
      if (tok.sheet) tok.sheet.src = resolveSrc(tok.sheet.src);
    }
    for (const tile of model.tiles) tile.src = resolveSrc(tile.src);
    for (const lv of model.levels) lv.background.src = resolveSrc(lv.background.src);
    model.darkness = currentDarkness();
    this.model = model;
    const view = this.view;
    // This scene's look (its theme / picks over the world settings), before the walls are built.
    const style = wallStyle();
    for (const k of STYLE_OPTION_KEYS) if (style[k] !== undefined) view.options[k] = style[k];
    view.setSky(style.sky);
    view.options.floorTexture = style.floorTexture ? resolveSrc(style.floorTexture) : null;
    await view.load(model);
    if (this.view !== view) return; // closed (or reopened) while loading
    view.setDust(style.dust);
    view.setWeather(canvas.scene.weather);
    this._syncTemplates();
    this._syncTargets();
    this._savedFogAt = 0;
    this.syncVisibility(true);
    this._updateFog();
    this._syncSelection();
    if (game.settings.get(MODULE_ID, "mirrorAnimations")) this.effects.start(view);
    else this.effects.stop();
    this._syncCombat(false);
    this._updateRoofFocus();
    const focus = this._focusPoint();
    if (focus) this.view.resetCamera(focus);
  }

  /** Controlled token, else the user's first owned visible token, else scene centre (null). */
  _focusPoint() {
    const tok = canvas.tokens?.controlled?.[0] ?? canvas.tokens?.placeables?.find((p) => p.isOwner && p.isVisible);
    if (!tok) return null;
    return tokenCenter(canvas.grid, tok.document);
  }

  /** Re-read the wall look settings and rebuild the walls (settings onChange). */
  applyWallStyle() {
    if (!this.view) return;
    const style = wallStyle();
    this.view.setWallStyle(style);
    this.view.setSky(style.sky);
    this.view.setFloorTexture(style.floorTexture ? resolveSrc(style.floorTexture) : null);
    this.view.setDust(style.dust);
  }

  close() {
    if (!this.isOpen) return;
    for (const [name, id] of this._hooks) Hooks.off(name, id);
    this._hooks = [];
    clearInterval(this._visTimer);
    clearInterval(this._hudTimer);
    clearInterval(this._sampleTimer);
    for (const h of this._settle?.values() ?? []) clearTimeout(h);
    this._settle?.clear();
    this._sampling = false;
    this.lightSampler.restoreView();
    this.lightSampler.destroy();
    this._flushHeights();
    this.effects.stop();
    if (this._patchedHUD) {
      delete this._patchedHUD.setPosition; // back to the class method
      delete this._patchedHUD._f3dSetPosition;
      this._patchedHUD.render?.();
      this._patchedHUD = null;
    }
    this._unpatchPings();
    this.interaction?.destroy();
    this.assets?.destroy();
    this.assets = null;
    this.hud?.destroy();
    this.view?.dispose();
    this.overlay?.remove();
    this.view = this.hud = this.overlay = this.interaction = this.model = this._contextNote = null;
    ui.controls?.render?.();
  }

  /* ---------------------------------------------------------------------------------------- */
  /* Frame rate                                                                               */
  /* ---------------------------------------------------------------------------------------- */

  /** Sustained low frame rate: suggest a lighter quality preset, once per session. */
  _onLowFps(fps) {
    if (this._fpsHinted || !game.settings.get(MODULE_ID, "fpsHint")) return;
    const next = lowerQuality(game.settings.get(MODULE_ID, "quality"));
    if (!next) return;
    this._fpsHinted = true;
    ui.notifications.info(game.i18n.format("F3D.Notify.LowFps", { fps: Math.round(fps), quality: t(`F3D.Settings.Quality.${next}`) }));
  }

  /* ---------------------------------------------------------------------------------------- */
  /* Graphics context                                                                         */
  /* ---------------------------------------------------------------------------------------- */

  /**
   * The browser took the WebGL context away (a driver reset, video memory needed elsewhere, a
   * laptop waking up): nothing can be drawn until it gives it back. Say so over the empty picture
   * and offer to reopen the view, the way out when the browser never restores the context.
   */
  _onContextLost() {
    if (!this.overlay || this._contextNote) return;
    ui.notifications.warn(t("F3D.Context.Lost"));
    const note = document.createElement("div");
    note.className = "f3d-context-lost";
    note.setAttribute("role", "alert");
    const text = document.createElement("p");
    text.textContent = t("F3D.Context.Lost");
    const again = document.createElement("button");
    again.type = "button";
    again.textContent = t("F3D.Context.Reopen");
    again.addEventListener("click", () => this.reopen());
    note.append(text, again);
    this.overlay.appendChild(note);
    this._contextNote = note;
  }

  /** The context is back: three.js builds its side again and the scene draws itself; drop the note. */
  _onContextRestored() {
    if (!this._contextNote) return;
    this._contextNote.remove();
    this._contextNote = null;
    ui.notifications.info(t("F3D.Context.Restored"));
  }

  /** Close and open again: a new canvas with a new WebGL context. */
  async reopen() {
    this.close();
    await this.open();
  }

  /* ---------------------------------------------------------------------------------------- */
  /* Live sync                                                                                */
  /* ---------------------------------------------------------------------------------------- */

  _on(name, fn) {
    this._hooks.push([name, Hooks.on(name, fn)]);
  }

  _withLevel(doc, data) {
    return { ...data, levelIndex: levelIndexFor(doc, this.model?.levels ?? []) };
  }

  /** A token document as the view wants it. */
  _tokenData(doc) {
    const data = this._withLevel(doc, tokenData(doc, { art: game.settings.get(MODULE_ID, "tokenArt") }));
    data.src = resolveSrc(data.src);
    if (data.sheet) data.sheet.src = resolveSrc(data.sheet.src);
    return data;
  }

  /** Redraw the tokens whose picture changed elsewhere: the actor's portrait, or the world's default. */
  syncTokenArt() {
    clearTimeout(this._artTimer);
    this._artTimer = setTimeout(() => {
      for (const doc of canvas.scene?.tokens ?? []) {
        const shown = this.view?.tokens.get(doc.id)?.data;
        if (!shown) continue;
        const data = this._tokenData(doc);
        if (data.src !== shown.src || data.scaleX !== shown.scaleX || data.scaleY !== shown.scaleY) this.view.upsertToken(data);
      }
    }, 50);
  }

  _registerHooks() {
    const inScene = (doc) => doc?.parent?.id === canvas.scene?.id;
    const wall = (doc) => {
      const w = wallData(doc);
      return this._withLevel({ level: doc.level, levels: doc.levels, elevation: w.bottom ?? 0 }, w);
    };

    this._on("createWall", (doc) => inScene(doc) && (this.view.upsertWall(wall(doc)), this._queueFog()));
    this._on("updateWall", (doc) => inScene(doc) && (this.view.upsertWall(wall(doc)), this._queueFog()));
    this._on("deleteWall", (doc) => inScene(doc) && (this.view.removeWall(doc.id), this._queueFog()));

    const token = (doc) => this._tokenData(doc);
    this._on("createToken", async (doc) => {
      if (!inScene(doc)) return;
      await this.view.upsertToken(token(doc));
      this._refreshLights();
      this.syncVisibility();
    });
    this._on("updateToken", (doc, changes) => {
      if (!inScene(doc)) return;
      // Position is animated through refreshToken; here we only need the final state.
      this.view.upsertToken(token(doc));
      if ("light" in changes) this._refreshLights();
      if ("hidden" in changes) this.syncVisibility();
      // A move changes reach (the mover's, and everyone's blockers).
      if ("x" in changes || "y" in changes || "flags" in changes) setTimeout(() => this.interaction?.refresh(), 50);
      // v14: a token you control (or own, as a player) changed level: view that level
      if ("level" in changes && doc.level && doc.level !== canvas.level?.id && game.settings.get(MODULE_ID, "followLevel")) {
        const p = canvas.tokens?.get(doc.id);
        if (p?.controlled || (!game.user.isGM && doc.isOwner)) canvas.scene.view({ level: doc.level });
      }
      if ("displayName" in changes || "displayBars" in changes || "name" in changes || "bar1" in changes || "bar2" in changes) this._syncLabels();
    });
    // Measured templates (spell areas), pings and targets, mirrored from Foundry
    for (const hook of ["createMeasuredTemplate", "updateMeasuredTemplate"]) {
      this._on(hook, (doc) => doc.parent?.id === canvas.scene?.id && this._upsertTemplate(doc));
    }
    this._on("deleteMeasuredTemplate", (doc) => this.view?.overlays.removeTemplate(doc.id));
    // v14 merged templates into Regions (and any visible region is worth showing): redraw them
    const regionsSoon = () => {
      clearTimeout(this._regionTimer);
      this._regionTimer = setTimeout(() => this._syncRegions(), 150);
    };
    for (const hook of ["createRegion", "updateRegion", "deleteRegion", "refreshRegion"]) this._on(hook, regionsSoon);
    this._on("targetToken", () => this._syncTargets());
    this._on("hoverToken", () => this._syncLabels());
    this._on("updateActor", (_actor, changes) => {
      this._syncLabels();
      if ("img" in (changes ?? {})) this.syncTokenArt();
    });
    this._on("updateActorDelta", (_delta, changes) => "img" in (changes ?? {}) && this.syncTokenArt()); // an unlinked token's own actor
    this._patchPings();
    this._on("deleteToken", (doc) => {
      if (!inScene(doc)) return;
      this.view.removeToken(doc.id);
      this._refreshLights();
      this.interaction?.refresh(); // the selected token may be the one that went
    });

    // Follow Foundry's own token movement animation frame by frame.
    this._on("refreshToken", (tok) => {
      if (!tok?.document || tok.document.parent?.id !== canvas.scene?.id) return;
      const x = Number.isFinite(tok.x) ? tok.x : tok.document.x;
      const y = Number.isFinite(tok.y) ? tok.y : tok.document.y;
      // v14 animates these on the document itself: right after an update they still read as before
      const { elevation, rotation, width, height } = tok.document;
      this.view.moveToken(tok.document.id, { x, y, elevation, rotation, width, height });
      this._queueSettle(tok);
    });
    this._on("controlToken", () => {
      this._syncSelection();
      this._updateRoofFocus();
      this.interaction?.refresh();
      this.syncVisibility();
    });

    const tile = (doc) => {
      const data = this._withLevel(doc, tileData(doc));
      data.src = resolveSrc(data.src);
      return data;
    };
    this._on("createTile", (doc) => inScene(doc) && this.view.upsertTile(tile(doc)));
    this._on("updateTile", (doc) => inScene(doc) && this.view.upsertTile(tile(doc)));
    this._on("deleteTile", (doc) => inScene(doc) && this.view.removeTile(doc.id));

    for (const hook of ["createAmbientLight", "updateAmbientLight", "deleteAmbientLight"]) {
      this._on(hook, (doc) => inScene(doc) && this._refreshLights());
    }
    this._on("lightingRefresh", () => {
      this._refreshDarkness();
      this._queueFog();
    });

    // v14 scene levels: edits change floors/backgrounds, so rebuild (switching the viewed level
    // already redraws the canvas and reloads us through canvasReady).
    const reloadForLevel = foundry.utils.debounce?.(async () => {
      if (!this.isOpen) return;
      await this._loadScene();
      if (!this.isOpen) return;
      this._buildHud();
      this._buildInteraction();
    }, 300) ?? (() => {});
    for (const hook of ["createLevel", "updateLevel", "deleteLevel"]) {
      this._on(hook, (doc) => inScene(doc) && reloadForLevel());
    }

    this._on("updateScene", (doc, changes) => {
      if (doc.id !== canvas.scene?.id) return;
      const raw = foundry.utils.getProperty(changes, `flags.${MODULE_ID}.heights`);
      if (raw !== undefined) {
        const next = normalizeHeightMap(doc.getFlag(MODULE_ID, "heights"), this.view.grid.cols, this.view.grid.rows);
        const pending = this._pendingHeights?.scene === doc ? this._pendingHeights.map : null;
        if (!pending || heightMapsEqual(next, pending)) this.view.setHeights(next);
      }
      if (foundry.utils.hasProperty(changes, "environment") || "darkness" in changes) this._refreshDarkness();
      if ("tokenVision" in changes) this._queueFog();
      // The scene's 3D theme / texture picks, and Foundry's weather
      const flags = changes.flags?.[MODULE_ID] ?? {};
      if ("style" in flags || "-=style" in flags) this.applyWallStyle();
      if ("weather" in changes) this.view.setWeather(doc.weather);
    });

    // Scene switched or redrawn (grid/background/dimension changes trigger a redraw).
    this._on("canvasReady", async () => {
      if (!this.isOpen) return;
      if (!canvas.scene || !isSupportedGrid(canvas.scene)) return this.close();
      await this._loadScene();
      if (!this.isOpen) return;
      this._buildHud();
      this._buildInteraction();
      this.lightSampler._savedView = null;
      this._startSampling();
      this._unpatchPings();
      this._patchPings();
    });

    // Combat: follow the active combatant and mark it.
    for (const hook of ["combatStart", "combatTurn", "combatRound", "deleteCombat", "createCombat"]) {
      this._on(hook, () => setTimeout(() => this._syncCombat(true), 50));
    }
    this._on("updateCombat", (combat, changes) => {
      if ("turn" in changes || "round" in changes || "started" in changes || "combatants" in changes) setTimeout(() => this._syncCombat(true), 50);
    });
    // Foundry's Token HUD: keep it over the 3D standee while the view is open.
    this._on("renderTokenHUD", (hud) => this._positionTokenHUD(hud));
    this._on("sightRefresh", () => {
      this.syncVisibility();
      this._queueFog();
    });
  }

  /* ---------------------------------------------------------------------------------------- */
  /* Heights: saving them in the scene, and the Import button                                 */
  /* ---------------------------------------------------------------------------------------- */

  /** `scene` comes along because the GM may be on another one by the time it is saved. */
  _queueSaveHeights(scene, map) {
    this._pendingHeights = { scene, map };
    clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(() => this._flushHeights(), 400);
  }

  _flushHeights() {
    clearTimeout(this._saveTimer);
    const pending = this._pendingHeights;
    this._pendingHeights = null;
    if (!pending || !game.user.isGM) return;
    const { cols, rows, data } = pending.map;
    pending.scene.update({ [`flags.${MODULE_ID}.heights`]: { cols, rows, data } });
  }

  /** Heights from a file, as one step of the toolbar's Undo, unless the GM left the scene meanwhile. */
  _importHeights(scene) {
    return importHeights(scene, {
      getHeights: () => (this.hud && canvas.scene === scene ? this.view.getHeights() : null),
      apply: (map) => this.hud.applyHeights(map),
    });
  }
}

// The controller is one class written in several files: these parts add their methods to it.
mixin(Tactics3DController, ActionsPart, PlayPart, VisionPart);
