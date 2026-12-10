/**
 * Foundry glue: builds the overlay, feeds the View3D from the current scene and keeps it in sync
 * through document hooks. Everything Foundry-specific lives here and in main.mjs.
 */
import { MODULE_ID, GRID_TYPE, DOOR_STATE, WALL_DOOR } from "../core/constants.mjs";
import { buildSceneModel, tokenData } from "../core/scene-model.mjs";
import { wallData } from "../core/walls.mjs";
import { heightMapsEqual, normalizeHeightMap, getHeight } from "../core/heights.mjs";
import { visibleCells, fogStates, losVisibilityTest } from "../core/vision.mjs";
import { lightLevels } from "../core/lighting.mjs";
import {
  tileData, lightData, tokenLightData, levelIndexFor, gridSquares, formatDistance, DIAGONALS,
} from "../core/scene-extras.mjs";
import { cellCenter, tokenCenter } from "../core/coords.mjs";
import { View3D } from "../render/view3d.mjs";
import { createHud } from "../ui/hud.mjs";
import { createInteraction } from "../ui/interact.mjs";
import { createAssetTool } from "../ui/assets.mjs";
import { MODEL_LIGHTS } from "../render/models.mjs";
import { EffectsBridge } from "./effects-bridge.mjs";
import { FoundryLightSampler } from "./light-sampler.mjs";
import { resolveSceneStyle } from "../core/library.mjs";
import { templateData, templatePolygon, barInfo } from "../core/templates.mjs";
import { sceneStyleFlags } from "./scene-config.mjs";
import { openSettingsMenu } from "./settings-menu.mjs";
import { lowerQuality } from "../core/quality.mjs";
import { reachable, attackRing, wallBlocker, diagonalCostFor, tokenAnchorCell, tokenPositionForCell, tokenCellKeys, remainingMove } from "../core/movement.mjs";

const t = (key) => game.i18n.localize(key);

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
    this._pendingHeights = null;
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
    const distance = canvas.dimensions.distance ?? canvas.scene.grid.distance;
    this.hud = createHud(this.overlay, {
      view: this.view,
      t,
      isGM: game.user.isGM,
      step: Math.round((Number(game.settings.get(MODULE_ID, "heightStep")) || 0.5) * distance * 1000) / 1000,
      unitLabel: canvas.scene.grid?.units ?? "",
      levels: this.model.levels,
      viewedLevelIndex: this.model.viewedLevelIndex,
      initial: {
        cutMode: game.settings.get(MODULE_ID, "cutMode"),
        showRoofs: game.settings.get(MODULE_ID, "showRoofs"),
        cameraMode: game.settings.get(MODULE_ID, "cameraMode"),
        spriteFacing: game.settings.get(MODULE_ID, "spriteFacing"),
      },
      onViewSettings: ({ cutMode, showRoofs, cameraMode, spriteFacing }) => {
        game.settings.set(MODULE_ID, "cutMode", cutMode);
        game.settings.set(MODULE_ID, "showRoofs", showRoofs);
        if (cameraMode) game.settings.set(MODULE_ID, "cameraMode", cameraMode);
        if (spriteFacing) game.settings.set(MODULE_ID, "spriteFacing", spriteFacing);
      },
      getWalls: () => Array.from(canvas.scene.walls).map(wallData).filter((w) => !w.levelIndex),
      getFocus: () => this._focusPoint(),
      onHeightsChanged: (h) => this._queueSaveHeights(h),
      onClose: () => this.close(),
      onToggleAssets: game.user.isGM ? () => this.assets?.toggle() : undefined,
      showWelcome: !game.settings.get(MODULE_ID, "seenWelcome"),
      onWelcomeDone: () => game.settings.set(MODULE_ID, "seenWelcome", true),
      onOpenSettings: () => openSettingsMenu(),
      onToggleMove: () => this.interaction?.toggleMoveMode(),
      confirm: (msg) => confirmDialog(msg),
    });
    this._addWindowToggle();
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
      onCycleWalls: () => this.hud?.button("cutaway")?.click(),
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
    });
  }

  _addWindowToggle() {
    const group = document.createElement("div");
    group.className = "f3d-group";
    const b = document.createElement("button");
    b.type = "button";
    b.className = "f3d-btn";
    b.title = t("F3D.HUD.Windowed");
    b.innerHTML = `<i class="fa-solid fa-window-restore"></i><span>${t("F3D.HUD.Windowed")}</span>`;
    b.addEventListener("click", () => {
      const on = !this.overlay.classList.contains("f3d-windowed");
      // Full screen: frame the hidden 2D view on the scene for sampling; window: give it back.
      if (on) this.lightSampler.restoreView();
      else if (this._samplingWanted()) setTimeout(() => this.lightSampler.frameScene(), 0);
      this.overlay.classList.toggle("f3d-windowed", on);
      game.settings.set(MODULE_ID, "windowed", on);
    });
    group.appendChild(b);
    this.hud.element.insertBefore(group, this.hud.element.lastChild);
  }

  async _loadScene() {
    const model = buildSceneModel(canvas.scene, canvas.dimensions, { viewedLevelId: canvas.level?.id ?? null });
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
    this.view = this.hud = this.overlay = this.interaction = this.model = null;
    ui.controls?.render?.();
  }

  /* ---------------------------------------------------------------------------------------- */
  /* Actions from the 3D view                                                                 */
  /* ---------------------------------------------------------------------------------------- */

  /**
   * Fire Emblem-style movement range of a token: blue squares it can reach (walls, closed doors,
   * ledges and enemies block) and red squares it can attack. Null when ranges are turned off.
   */
  _computeRange(id) {
    if (!game.settings.get(MODULE_ID, "limitMovement")) return null;
    const doc = canvas.scene?.tokens.get(id);
    if (!doc || !this.view?.grid) return null;
    const g = this.view.grid;
    const flags = doc.flags?.[MODULE_ID] ?? {};
    const full = Number(flags.moveRange ?? game.settings.get(MODULE_ID, "moveRange")) || 6;
    // In combat: what's left of this turn's movement.
    const move = remainingMove(full, flags.moveSpent, this._turnKey(doc));
    const atk = Number(flags.attackRange ?? game.settings.get(MODULE_ID, "attackRange"));
    const start = tokenAnchorCell(g, doc);
    if (!start) return null;
    const occupied = new Set();
    for (const other of canvas.scene.tokens) {
      if (other.id === id || other.hidden || other.disposition === doc.disposition) continue;
      for (const k of tokenCellKeys(g, other)) occupied.add(k);
    }
    const walls = Array.from(canvas.scene.walls).map(wallData);
    const step = (Number(game.settings.get(MODULE_ID, "heightStep")) || 0.5) * g.distance;
    const blocked = wallBlocker(walls, g);
    const reach = reachable(g, start, move, {
      blocked,
      heights: this.view.getHeights(),
      climbUnits: step + 1e-6,
      diagonalCost: diagonalCostFor(canvas.scene.grid?.diagonals ?? game.settings.get("core", "gridDiagonals")),
      occupied,
      size: { w: doc.width, h: doc.height }, // big tokens move with their whole body
    });
    return { reach, attack: attackRing(g, reach, Number.isFinite(atk) ? atk : 1, { blocked }) };
  }

  /**
   * Move a token. With a path (list of squares from the 3D arrow) it walks square by square
   * through Foundry's movement API (waypoints), so the 2D and 3D animations follow the path.
   */
  async _moveToken(id, cell, path = null, cost = 0) {
    const p = canvas.tokens?.get(id);
    if (!p) return;
    const doc = p.document;
    if (!game.user.isGM && game.paused) return ui.notifications.warn(t("F3D.Notify.Paused"));
    const g = canvas.dimensions;
    const grid = this.view?.grid ?? g;
    // Cells are the square under the token's center: convert back to its top-left corner.
    const { x, y } = tokenPositionForCell(grid, doc, cell);
    if (x === doc.x && y === doc.y) return;
    if (path && path.length > 1 && typeof doc.move === "function") {
      const waypoints = path.slice(1).map((c) => tokenPositionForCell(grid, doc, c));
      try {
        await doc.move(waypoints);
        await this._spendMovement(doc, cost);
        return;
      } catch (e) {
        console.warn("foundry-3d-view | waypoint move failed, moving directly", e);
      }
    }
    // Respect walls for players, like dragging in 2D does.
    const dest = { x: x + (doc.width * g.size) / 2, y: y + (doc.height * g.size) / 2 };
    if (!game.user.isGM && typeof p.checkCollision === "function") {
      try {
        if (p.checkCollision(dest, { type: "move", mode: "any" })) return ui.notifications.warn(t("F3D.Notify.Blocked"));
      } catch (e) {
        console.warn("foundry-3d-view | collision check failed", e);
      }
    }
    // The GM may move a token anywhere. A plain position update is stopped at the first wall (the
    // token would rest against it, off the grid), so ask for a move that ignores walls and cost.
    if (game.user.isGM && typeof doc.move === "function") {
      try {
        await doc.move([{ x, y }], { constrainOptions: { ignoreWalls: true, ignoreCost: true } });
        await this._spendMovement(doc, cost);
        return;
      } catch (e) {
        console.warn("foundry-3d-view | free move failed, updating the position directly", e);
      }
    }
    await doc.update({ x, y });
    await this._spendMovement(doc, cost);
  }

  /**
   * After Foundry's movement animation ends, put the standee exactly on the token's real
   * position (an interrupted 2D animation must not leave it behind) and recompute the range of
   * a controlled token from there.
   */
  _queueSettle(tok) {
    const id = tok.document.id;
    this._settle ??= new Map();
    clearTimeout(this._settle.get(id));
    this._settle.set(id, setTimeout(() => {
      this._settle.delete(id);
      if (!this.view) return;
      if (tok.animationContexts?.size) return this._queueSettle(tok); // still animating
      const doc = canvas.scene?.tokens.get(id);
      const entry = this.view.tokens.get(id);
      if (doc && entry && (entry.data.x !== doc.x || entry.data.y !== doc.y)) {
        this.view.moveToken(id, { x: doc.x, y: doc.y, elevation: doc.elevation });
      }
      if (tok.controlled) this.interaction?.refresh();
    }, 300));
  }

  /**
   * Place 3D props from the asset tool: one tile per prop, centred on its square, sized and turned
   * as asked. Props that give light (campfire, torch, lamppost) also get a Foundry light, tied to
   * the tile so it goes away with it.
   */
  async _placeAssets(items) {
    const g = canvas.dimensions, grid = this.view.grid;
    const data = items.map((it) => {
      const size = Math.round(g.size * it.scale);
      const cx = grid.sceneX + (it.col + 0.5) * g.size, cy = grid.sceneY + (it.row + 0.5) * g.size;
      return {
        x: Math.round(cx - size / 2), y: Math.round(cy - size / 2), width: size, height: size, rotation: it.rotation,
        ...(canvas.level?.id ? { levels: [canvas.level.id] } : {}),
        flags: { [MODULE_ID]: { model: it.model } },
      };
    });
    const tiles = await canvas.scene.createEmbeddedDocuments("Tile", data);
    const lights = [];
    for (const tile of tiles) {
      const L = MODEL_LIGHTS[tile.getFlag(MODULE_ID, "model")];
      if (!L) continue;
      lights.push({
        x: tile.x + tile.width / 2, y: tile.y + tile.height / 2,
        ...(canvas.level?.id ? { levels: [canvas.level.id] } : {}),
        config: {
          dim: L.dim * g.distance, bright: L.bright * g.distance, color: L.color, alpha: 0.5,
          animation: L.animation ? { type: L.animation, speed: 5, intensity: 5 } : { type: null },
        },
        flags: { [MODULE_ID]: { forTile: tile.id } },
      });
    }
    if (lights.length) await canvas.scene.createEmbeddedDocuments("AmbientLight", lights);
    return tiles;
  }

  /** Turn or resize a placed prop around its centre. */
  async _transformAsset(id, { rotation, scale } = {}) {
    const d = canvas.scene.tiles.get(id);
    if (!d) return;
    const u = {};
    if (rotation !== undefined) u.rotation = rotation;
    if (scale !== undefined) {
      const size = Math.round(canvas.dimensions.size * scale);
      const cx = d.x + d.width / 2, cy = d.y + d.height / 2;
      Object.assign(u, { x: Math.round(cx - size / 2), y: Math.round(cy - size / 2), width: size, height: size });
    }
    await d.update(u);
  }

  /**
   * One keyboard step (arrows / WASD, relative to the screen). Players stay within their range
   * (walls, closed doors, enemies, and in combat the movement left this turn); the GM steps
   * freely. A step in flight ignores key repeats.
   */
  async _stepToken(id, cell) {
    if (this._stepping?.has(id)) return;
    const g = this.view?.grid;
    if (!g || cell.col < 0 || cell.row < 0 || cell.col >= g.cols || cell.row >= g.rows) return;
    let cost = 1;
    if (!game.user.isGM) {
      const r = this._computeRange(id);
      if (r) {
        const e = r.reach.get(cell.row * g.cols + cell.col);
        if (!e) return ui.notifications.warn(t("F3D.Notify.OutOfRange"));
        cost = e.cost;
      }
    }
    (this._stepping ??= new Set()).add(id);
    try {
      await this._moveToken(id, cell, null, cost);
    } finally {
      setTimeout(() => this._stepping.delete(id), 120);
    }
  }

  /* ---------------------------------------------------------------------------------------- */
  /* Templates, pings, targets, nameplates                                                    */
  /* ---------------------------------------------------------------------------------------- */

  _upsertTemplate(doc) {
    if (!this.view) return;
    const t = templateData(doc);
    if (t.hidden && !game.user.isGM) return this.view.overlays.removeTemplate(t.id);
    const d = canvas.dimensions;
    this.view.overlays.upsertTemplate({ ...t, points: templatePolygon(t, { size: d.size, distance: d.distance }) });
  }

  _syncTemplates() {
    if (!this.view) return;
    this.view.overlays.clearTemplates();
    // v13: MeasuredTemplate documents. v14 merged them into Regions (Scene#templates is deprecated there).
    if ((game.release?.generation ?? 13) < 14) for (const doc of canvas.scene?.templates ?? []) this._upsertTemplate(doc);
    this._syncRegions();
  }

  /**
   * Regions the user can currently see on the canvas (in v14 that includes spell areas), drawn
   * on the ground from their polygons.
   */
  _syncRegions() {
    if (!this.view) return;
    const ov = this.view.overlays;
    for (const id of [...ov.templates.keys()]) if (id.startsWith("region:")) ov.removeTemplate(id);
    for (const doc of canvas.scene?.regions ?? []) {
      const p = canvas.regions?.get(doc.id);
      if (!p || p.visible === false || p.isVisible === false) continue;
      let polys = [];
      try {
        polys = doc.polygons ?? p.polygons ?? [];
      } catch {
        polys = [];
      }
      const color = doc.color?.css ?? doc.color ?? "#ff6400";
      polys.forEach((poly, i) => {
        const flat = poly.points ?? poly;
        const points = [];
        for (let k = 0; k + 1 < flat.length; k += 2) points.push({ x: flat[k], y: flat[k + 1] });
        if (points.length < 3) return;
        ov.upsertTemplate({ id: `region:${doc.id}:${i}`, points, fillColor: color, borderColor: color, x: points[0].x, y: points[0].y });
      });
    }
  }

  /** Target reticles, in the colours of the users targeting each token. */
  _syncTargets() {
    if (!this.view) return;
    for (const doc of canvas.scene.tokens) {
      const p = canvas.tokens.get(doc.id);
      const users = p ? [...(p.targeted ?? [])] : [];
      const mine = users.filter((u) => u.id === game.user.id);
      const list = [...mine, ...users.filter((u) => u.id !== game.user.id)];
      this.view.overlays.setTargets(doc.id, list.map((u) => u.color?.css ?? u.color ?? "#ff4040"));
    }
  }

  /** Names and resource bars over the standees, following each token's Foundry display rules. */
  /** Sustained low frame rate: suggest a lighter quality preset, once per session. */
  _onLowFps(fps) {
    if (this._fpsHinted || !game.settings.get(MODULE_ID, "fpsHint")) return;
    const next = lowerQuality(game.settings.get(MODULE_ID, "quality"));
    if (!next) return;
    this._fpsHinted = true;
    ui.notifications.info(game.i18n.format("F3D.Notify.LowFps", { fps: Math.round(fps), quality: t(`F3D.Settings.Quality.${next}`) }));
  }

  _syncLabels() {
    if (!this.view) return;
    const on = game.settings.get(MODULE_ID, "labels3d");
    for (const doc of canvas.scene.tokens) {
      const p = canvas.tokens.get(doc.id);
      const entry = this.view.tokens.get(doc.id);
      if (!on || !p || !entry?.group.visible) {
        this.view.overlays.setLabel(doc.id, null);
        continue;
      }
      let name = null, bars = [];
      try {
        const can = (mode) => (typeof p._canViewMode === "function" ? p._canViewMode(mode) : false);
        const secret = doc.disposition === CONST.TOKEN_DISPOSITIONS?.SECRET && !doc.isOwner;
        if (!secret && can(doc.displayName)) name = doc.name;
        if (!secret && doc.actor && can(doc.displayBars)) {
          bars = ["bar1", "bar2"].map((b, i) => {
            const attr = doc.getBarAttribute?.(b);
            return attr?.type === "bar" ? barInfo(attr, i) : null;
          });
        }
      } catch (e) {
        console.warn("foundry-3d-view | token label failed", e);
      }
      this.view.overlays.setLabel(doc.id, { name, bars });
    }
  }

  /** Mirror Foundry's pings (ours and other users') in 3D. */
  _patchPings() {
    const layer = canvas.controls;
    if (!layer || layer._f3dDrawPing || typeof layer.drawPing !== "function") return;
    const original = layer.drawPing;
    layer._f3dDrawPing = original;
    const self = this;
    layer.drawPing = function (position, options = {}) {
      try {
        self.view?.overlays.ping(position.x, position.y, options.user?.color?.css ?? options.color ?? "#ffcc33");
      } catch (e) {
        console.warn("foundry-3d-view | ping failed", e);
      }
      return original.call(this, position, options);
    };
    this._pingLayer = layer;
  }

  _unpatchPings() {
    const layer = this._pingLayer;
    if (layer?._f3dDrawPing) {
      layer.drawPing = layer._f3dDrawPing;
      delete layer._f3dDrawPing;
    }
    this._pingLayer = null;
  }

  /** Key of the current combat turn when this token is in the combat, else null. */
  _turnKey(doc) {
    const combat = game.combat;
    if (!combat?.started || (combat.scene && combat.scene.id !== canvas.scene?.id)) return null;
    if (!combat.combatants.some((c) => (c.tokenId ?? c.token?.id) === doc.id)) return null;
    return `${combat.id}:${combat.round}:${combat.turn}`;
  }

  /** Count the squares walked this combat turn (a token flag, so every client agrees). */
  async _spendMovement(doc, cost) {
    const key = this._turnKey(doc);
    if (!key || !(cost > 0)) return;
    const prev = doc.getFlag(MODULE_ID, "moveSpent");
    const total = (prev?.key === key ? Number(prev.cost) || 0 : 0) + cost;
    try {
      await doc.setFlag(MODULE_ID, "moveSpent", { key, cost: total });
    } catch (e) {
      console.warn("foundry-3d-view | could not record movement", e);
    }
  }

  async _toggleDoor(id) {
    const wall = canvas.scene.walls.get(id);
    if (!wall || wall.door === WALL_DOOR.NONE) return;
    if (!game.user.isGM) {
      if (game.paused) return ui.notifications.warn(t("F3D.Notify.Paused"));
      if (wall.ds === DOOR_STATE.LOCKED) return ui.notifications.info(t("F3D.Notify.DoorLocked"));
      if (wall.door === WALL_DOOR.SECRET && wall.ds !== DOOR_STATE.OPEN) return;
    }
    const ds = wall.ds === DOOR_STATE.OPEN ? DOOR_STATE.CLOSED : DOOR_STATE.OPEN;
    await wall.update({ ds });
  }

  _measure(from, to) {
    const g = canvas.dimensions;
    const a = cellCenter(this.view.grid, from.col, from.row);
    const b = cellCenter(this.view.grid, to.col, to.row);
    let squares = null;
    let distance = null;
    try {
      const r = canvas.grid.measurePath?.([a, b]);
      if (r && Number.isFinite(r.distance)) distance = r.distance;
    } catch {
      /* fall back below */
    }
    if (distance === null) {
      const rule = canvas.scene.grid?.diagonals ?? game.settings.get("core", "gridDiagonals") ?? DIAGONALS.EQUIDISTANT;
      squares = gridSquares(from, to, rule);
      distance = squares * g.distance;
    }
    const h = this.view.getHeights();
    const dh = getHeight(h, to.col, to.row) - getHeight(h, from.col, from.row);
    return formatDistance(distance / g.distance, g.distance, canvas.scene.grid?.units ?? "", dh);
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

  _registerHooks() {
    const inScene = (doc) => doc?.parent?.id === canvas.scene?.id;
    const wall = (doc) => {
      const w = wallData(doc);
      return this._withLevel({ level: doc.level, levels: doc.levels, elevation: w.bottom ?? 0 }, w);
    };

    this._on("createWall", (doc) => inScene(doc) && (this.view.upsertWall(wall(doc)), this._queueFog()));
    this._on("updateWall", (doc) => inScene(doc) && (this.view.upsertWall(wall(doc)), this._queueFog()));
    this._on("deleteWall", (doc) => inScene(doc) && (this.view.removeWall(doc.id), this._queueFog()));

    const token = (doc) => {
      const data = this._withLevel(doc, tokenData(doc));
      data.src = resolveSrc(data.src);
      if (data.sheet) data.sheet.src = resolveSrc(data.sheet.src);
      return data;
    };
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
    this._on("updateActor", () => this._syncLabels());
    this._patchPings();
    this._on("deleteToken", (doc) => {
      if (!inScene(doc)) return;
      this.view.removeToken(doc.id);
      this._refreshLights();
    });

    // Follow Foundry's own token movement animation frame by frame.
    this._on("refreshToken", (tok) => {
      if (!tok?.document || tok.document.parent?.id !== canvas.scene?.id) return;
      const x = Number.isFinite(tok.x) ? tok.x : tok.document.x;
      const y = Number.isFinite(tok.y) ? tok.y : tok.document.y;
      this.view.moveToken(tok.document.id, { x, y, elevation: tok.document.elevation });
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
        if (!this._pendingHeights || heightMapsEqual(next, this._pendingHeights)) this.view.setHeights(next);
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

  /** Mark the combatant whose turn it is and (optionally) pan the camera to it. */
  _syncCombat(pan) {
    if (!this.view) return;
    const combat = game.combat;
    const active = combat?.started && (!combat.scene || combat.scene.id === canvas.scene?.id) ? combat.combatant : null;
    const id = active?.tokenId ?? active?.token?.id ?? null;
    const shown = id && this.view.tokens.get(id)?.group.visible;
    this.view.setActiveToken(shown ? id : null);
    // A player's turn starts: select their token and turn move mode on.
    const turnKey = active ? `${combat.id}:${combat.round}:${combat.turn}` : null;
    if (pan && shown && !game.user.isGM && turnKey !== this._autoMoveTurn) {
      const p = canvas.tokens?.get(id);
      if (p?.isOwner) {
        this._autoMoveTurn = turnKey; // once per turn, so the player can still turn it off
        p.control({ releaseOthers: true });
        setTimeout(() => this.interaction?.setMoveMode(id), 100);
      }
    }
    if (pan && shown && game.settings.get(MODULE_ID, "combatFollow")) {
      const doc = canvas.scene.tokens.get(id);
      if (doc) this.view.panToCanvasPoint(...Object.values(tokenCenter(canvas.grid, doc)));
    }
  }

  /** Right-click on a standee: control it and open Foundry's Token HUD over it. */
  _openTokenHUD(id) {
    const p = canvas.tokens?.get(id);
    if (!p || !(game.user.isGM || p.isOwner)) return;
    if (!p.controlled) p.control({ releaseOthers: true });
    const hud = canvas.tokens.hud ?? canvas.hud?.token;
    if (!hud) return;
    if (hud.object === p && hud.rendered) return hud.close?.();
    hud.bind(p);
  }

  /** Move the Token HUD (drawn in canvas coordinates under #hud) onto the standee's screen rect. */
  _positionTokenHUD(hud) {
    if (!this.view || !hud?.object) return;
    // Foundry repositions the HUD on its own (canvas pan, token refresh): run ours after it.
    if (!hud._f3dSetPosition && typeof hud.setPosition === "function") {
      hud._f3dSetPosition = hud.setPosition;
      hud.setPosition = (...args) => {
        const out = hud._f3dSetPosition.apply(hud, args);
        if (this.view) this._positionTokenHUD(hud);
        return out;
      };
      this._patchedHUD = hud;
    }
    const rect = this.view.tokenScreenRect(hud.object.document.id);
    const el = hud.element instanceof HTMLElement ? hud.element : hud.element?.[0];
    if (!rect || !el || !canvas.stage) return;
    const inv = canvas.stage.worldTransform;
    const a = inv.applyInverse({ x: rect.x, y: rect.y });
    const b = inv.applyInverse({ x: rect.x + rect.width, y: rect.y + rect.height });
    // The 2D view behind is zoomed out (framed on the whole scene), and #hud scales with it:
    // undo that scale so the HUD keeps its normal size, with some room around the standee.
    const scale = canvas.stage.scale.x || 1;
    const pad = Math.max(24, rect.width * 0.2);
    const w = rect.width + pad * 2, h = rect.height + pad;
    const origin = inv.applyInverse({ x: rect.x - pad, y: rect.y - pad / 2 });
    Object.assign(el.style, {
      left: `${origin.x}px`, top: `${origin.y}px`, width: `${w}px`, height: `${h}px`,
      transform: `scale(${1 / scale})`, transformOrigin: "0 0",
    });
    el.dataset.f3d = "1";
  }

  _syncSelection() {
    if (!this.view) return;
    for (const [id] of this.view.tokens) this.view.setTokenSelected(id, !!canvas.tokens?.get(id)?.controlled);
  }

  /** Roofs fade over the tokens this user is looking through. */
  _updateRoofFocus() {
    if (!this.view || !canvas.tokens) return;
    const toks = canvas.tokens.controlled.length
      ? canvas.tokens.controlled
      : canvas.tokens.placeables.filter((p) => !game.user.isGM && p.isOwner);
    this.view.setRoofFocus(toks.map((p) => ({ x: p.center.x, y: p.center.y })));
  }

  _refreshLights() {
    if (!this.view) return;
    const lights = [
      ...Array.from(canvas.scene.lights ?? []).map(lightData),
      ...Array.from(canvas.scene.tokens ?? []).map(tokenLightData).filter(Boolean),
    ];
    this.view.setLights(lights, currentDarkness());
  }

  _refreshDarkness() {
    if (!this.view) return;
    const d = currentDarkness();
    if (Math.abs(d - this.view.darkness) > 0.01) this.view.setLights(this.view.lights, d);
  }

  /**
   * Players only see tokens their vision allows (Foundry's own Token#isVisible). The GM sees
   * everything; hidden tokens are drawn as ghosts.
   */
  syncVisibility() {
    if (!this.view || !canvas.tokens) return;
    const isGM = game.user.isGM;
    const owned = [];
    for (const doc of canvas.scene.tokens) {
      const placeable = canvas.tokens.get(doc.id);
      if (isGM) {
        // A GM looking through a selected token sees what that token sees (like the 2D canvas).
        const looking = gmLooksThroughTokens();
        const seen = !looking || (placeable ? (placeable.isVisible ?? placeable.visible) : false);
        this.view.setTokenVisibility(doc.id, !!seen, doc.hidden);
        this.view.setTokenDetected(doc.id, looking && !!seen && !!placeable?.detectionFilter);
        continue;
      }
      // v14 only creates placeables for the viewed level: no placeable means another level, which
      // a player must not see (falling back to !hidden would leak tokens from other floors).
      const visible = placeable ? (placeable.isVisible ?? placeable.visible) : false;
      this.view.setTokenVisibility(doc.id, !!visible && !doc.hidden, false);
      if (placeable?.isOwner) owned.push(doc.id);
      // Perceived only through a special sense (tremorsense, blindsight...): a silhouette.
      this.view.setTokenDetected(doc.id, !!visible && !!placeable?.detectionFilter);
    }
    // A player's own tokens clear the walls hiding them in the cutaway.
    this.view.setImportantTokens(owned);
    this._syncLabels();
  }

  /* ---------------------------------------------------------------------------------------- */
  /* Fog of war in 3D                                                                         */
  /* ---------------------------------------------------------------------------------------- */

  _queueFog() {
    if (this._fogQueued) return;
    this._fogQueued = true;
    setTimeout(() => {
      this._fogQueued = false;
      this._updateFog();
    }, 120);
  }

  /**
   * Fog applies when the scene uses token vision and the user is looking through tokens: always
   * for players, and for the GM while a token with vision is selected (like the 2D canvas).
   */
  _fogEnabled() {
    if (!canvas.scene?.tokenVision || !game.settings.get(MODULE_ID, "fog3d")) return false;
    return !game.user.isGM || gmLooksThroughTokens();
  }

  _samplingWanted() {
    return FoundryLightSampler.supported() && game.settings.get(MODULE_ID, "foundryLighting");
  }

  /** Start reading Foundry's rendered lighting and vision (when the 3D view covers the screen). */
  _startSampling() {
    clearInterval(this._sampleTimer);
    if (!this._samplingWanted()) return;
    if (!this.overlay.classList.contains("f3d-windowed")) this.lightSampler.frameScene();
    this._sampleTimer = setInterval(() => this._sampleFoundry(), 150);
  }

  _sampleFoundry() {
    if (!this.view?.grid || !canvas.ready) return;
    const windowed = this.overlay?.classList.contains("f3d-windowed");
    let s = null;
    if (!windowed && this.lightSampler.sceneOnScreen()) {
      try {
        s = this.lightSampler.sample(this.view.grid.cols, this.view.grid.rows);
      } catch (e) {
        console.warn("foundry-3d-view | lighting sample failed, using computed lighting", e);
      }
    }
    if (!s) {
      if (this._sampling) {
        this._sampling = false;
        this._updateFog(); // back to the computed fallback
      }
      return;
    }
    this._sampling = true;
    const g = this.view.grid;
    if (this._fogEnabled()) {
      const visible = FoundryLightSampler.visibleCells(s, g.cols, g.rows);
      const id = canvas.scene.id;
      // Foundry's saved exploration (every few seconds): what was explored in earlier sessions
      // stays explored in 3D, like on the 2D canvas.
      const now = performance.now();
      if (now - (this._savedFogAt ?? 0) > 3000 && fogExplorationOn()) {
        this._savedFogAt = now;
        const saved = this.lightSampler.sampleExplored(g.cols, g.rows);
        if (saved) {
          const cur = this._explored.get(id);
          if (cur && cur.length === saved.length) for (let i = 0; i < saved.length; i++) saved[i] = saved[i] || cur[i];
          this._explored.set(id, saved);
        }
      }
      const fog = fogStates(this._explored.get(id) ?? null, visible);
      this._explored.set(id, fog.explored);
      this.view.setFog(fog.states);
    } else {
      this.view.setFog(null);
    }
    this.view.setSampledLighting(s);
  }

  /**
   * Per-square fog: a square is "visible" if Foundry's visibility test passes for any of a few
   * points inside it (this honours lights, darkvision, walls and every vision mode). Squares seen
   * before stay "explored" for the rest of the session.
   */
  _updateFog() {
    if (!this.view?.grid) return;
    if (this._sampling) return; // lighting and vision come from Foundry's rendering
    if (!this._fogEnabled()) {
      this.view.setFog(null);
      this._updateLighting(null);
      return;
    }
    const g = this.view.grid;
    let test;
    const vis = canvas.visibility;
    if (vis?.testVisibility) {
      test = (x, y) => vis.testVisibility({ x, y }, { tolerance: 1 });
    } else {
      // Fallback: our own line of sight from owned tokens with vision.
      const sources = canvas.tokens.placeables
        .filter((p) => p.isOwner && p.document.sight?.enabled !== false)
        .map((p) => ({ x: p.center.x, y: p.center.y, radius: sightRadiusPx(p.document) }));
      test = losVisibilityTest(sources, Array.from(canvas.scene.walls).map(wallData), g);
    }
    const id = canvas.scene.id;
    const visible = visibleCells(g, test);
    const fog = fogStates(this._explored.get(id) ?? null, visible);
    this._explored.set(id, fog.explored);
    this.view.setFog(fog.states);
    this._updateLighting(visible);
  }

  /**
   * Shade the 3D view with Foundry's lighting: each square is lit by the real light sources
   * (ambient lights and token lights, clipped by walls), unlit squares get the scene darkness, and
   * for players squares seen without light (darkvision) show in greys.
   * @param {Uint8Array|null} visible  squares the player sees (null for the GM)
   */
  _updateLighting(visible) {
    if (!this.view?.grid) return;
    const darkness = currentDarkness();
    const global = !!canvas.environment?.globalLightSource?.active;
    if (!game.settings.get(MODULE_ID, "foundryLighting") || darkness < 0.05 || global) {
      this.view.setLightMap(null);
      return;
    }
    const sources = [];
    for (const src of canvas.effects?.lightSources?.values?.() ?? []) {
      if (!src?.active || src.isGlobal || src.isDarkness || src.constructor?.name === "GlobalLightSource") continue;
      const d = src.data ?? {};
      const shape = src.shape;
      sources.push({
        x: Number(d.x) || 0, y: Number(d.y) || 0, bright: Number(d.bright) || 0, dim: Number(d.dim) || 0,
        contains: typeof shape?.contains === "function" ? (x, y) => shape.contains(x, y) : null,
      });
    }
    const levels = lightLevels(this.view.grid, sources);
    // Magical darkness areas (v12+ darkness sources) stay dark.
    if (typeof canvas.effects?.testInsideDarkness === "function") {
      const g = this.view.grid;
      for (let r = 0; r < g.rows; r++) {
        for (let c = 0; c < g.cols; c++) {
          const i = r * g.cols + c;
          if (!levels[i]) continue;
          const p = cellCenter(g, c, r);
          try {
            if (canvas.effects.testInsideDarkness({ x: p.x, y: p.y })) levels[i] = 0;
          } catch {
            /* API differences: ignore */
          }
        }
      }
    }
    this.view.setLightMap(levels, { vision: visible });
  }

  /* ---------------------------------------------------------------------------------------- */
  /* Heights persistence                                                                      */
  /* ---------------------------------------------------------------------------------------- */

  _queueSaveHeights(heights) {
    this._pendingHeights = heights;
    clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(() => this._flushHeights(), 400);
  }

  _flushHeights() {
    clearTimeout(this._saveTimer);
    const heights = this._pendingHeights;
    this._pendingHeights = null;
    if (!heights || !game.user.isGM || !canvas.scene) return;
    canvas.scene.update({ [`flags.${MODULE_ID}.heights`]: { cols: heights.cols, rows: heights.rows, data: heights.data } });
  }
}

/** Wall look from the module settings. */
/** Does this scene keep fog exploration (v13+: scene.fog.exploration; older: fogExploration)? */
function fogExplorationOn() {
  const fog = canvas.scene?.fog;
  // v14: fog.mode (0 = disabled; fog.exploration is deprecated there). v13: fog.exploration.
  if (fog && "mode" in fog) return fog.mode !== (CONST.FOG_EXPLORATION_MODES?.DISABLED ?? 0);
  return (fog?.exploration ?? canvas.scene?.fogExploration) !== false;
}

/** View options that come from the (scene-resolved) wall style. */
const STYLE_OPTION_KEYS = ["wallMode", "wallTexture", "doorTexture", "windowTexture", "glassTexture", "wallTextureScale", "wallTextureFit", "doorTextureMode"];

/** Client ambience toggles. */
export function ambienceSettings() {
  return {
    wallShading: game.settings.get(MODULE_ID, "wallShading"),
    lightFlicker: game.settings.get(MODULE_ID, "lightFlicker"),
    weather3d: game.settings.get(MODULE_ID, "weather3d"),
    dust3d: game.settings.get(MODULE_ID, "dust3d"),
    shadows3d: game.settings.get(MODULE_ID, "shadows3d"),
  };
}

/** World wall settings, overridden by the current scene's theme and picks. */
function wallStyle() {
  return resolveSceneStyle(worldWallStyle(), sceneStyleFlags(canvas?.scene));
}

function worldWallStyle() {
  return {
    wallMode: game.settings.get(MODULE_ID, "wallMode"),
    wallTexture: game.settings.get(MODULE_ID, "wallTexture"),
    doorTexture: game.settings.get(MODULE_ID, "doorTexture"),
    wallTextureScale: Number(game.settings.get(MODULE_ID, "wallTextureScale")) || 1,
    wallTextureFit: game.settings.get(MODULE_ID, "wallTextureFit"),
    doorTextureMode: game.settings.get(MODULE_ID, "doorTextureMode"),
    windowTexture: game.settings.get(MODULE_ID, "windowTexture"),
    glassTexture: game.settings.get(MODULE_ID, "glassTexture"),
    windowOpenings: game.settings.get(MODULE_ID, "windowOpenings"),
    invisibleWalls: game.settings.get(MODULE_ID, "invisibleWalls"),
    useLevelHeight: game.settings.get(MODULE_ID, "useLevelHeight"),
  };
}

/**
 * Is the GM currently seeing through tokens? canvas.visibility.tokenVision only mirrors the scene
 * setting; what matters is whether any vision source is active (a selected token with vision).
 */
function gmLooksThroughTokens() {
  if (!canvas.scene?.tokenVision || !canvas.visibility?.tokenVision) return false;
  for (const src of canvas.effects?.visionSources?.values?.() ?? []) if (src?.active) return true;
  return false;
}

function isSupportedGrid(scene) {
  const type = scene.grid?.type ?? canvas.grid?.type;
  return type === GRID_TYPE.SQUARE || type === GRID_TYPE.GRIDLESS;
}

/** Live darkness (animated transitions included) with fallbacks for older APIs. */
function currentDarkness() {
  const d = canvas.environment?.darknessLevel ?? canvas.darknessLevel ?? canvas.scene?.environment?.darknessLevel ?? canvas.scene?.darkness ?? 0;
  return Number(d) || 0;
}

/** Token sight range in px (Infinity when unlimited). */
function sightRadiusPx(doc) {
  const range = Number(doc.sight?.range);
  if (!Number.isFinite(range) || range <= 0) return Infinity;
  return (range / canvas.dimensions.distance) * canvas.dimensions.size;
}

/** Foundry stores paths relative to the data folder; make them loadable by three.js. */
export function resolveSrc(src) {
  if (!src || typeof src !== "string") return src;
  if (/^(https?:|data:|blob:|\/|f3d:)/i.test(src)) return src; // f3d: = the module's texture library
  const route = foundry.utils?.getRoute;
  return route ? route(src) : `/${src}`;
}

async function confirmDialog(message) {
  const DialogV2 = foundry.applications?.api?.DialogV2;
  if (DialogV2) return !!(await DialogV2.confirm({ window: { title: game.i18n.localize("F3D.Title") }, content: `<p>${message}</p>` }));
  return window.confirm(message);
}
