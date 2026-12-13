/**
 * Foundry's play tools shown in 3D: spell areas, regions, targets, name plates and bars, pings, the
 * combat turn, the Token HUD, the selection and which roof is open.
 *
 * A part of the controller (foundry/controller.mjs): the controller is one class written in several
 * files, and these methods are copied onto it (see core/mixin.mjs). `this` is the controller.
 */
import { MODULE_ID } from "../core/constants.mjs";
import { tokenCenter } from "../core/coords.mjs";
import { templateData, templatePolygon, barInfo } from "../core/templates.mjs";
import { t } from "./controller-helpers.mjs";

export class PlayPart {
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
        // "arrow" is the marker at the edge of the 2D view for a ping outside it: not a place
        if (options.style !== "arrow") self.view?.overlays.ping(position.x, position.y, options.user?.color?.css ?? options.color ?? "#ffcc33");
      } catch (e) {
        console.warn("foundry-3d-view | ping failed", e);
      }
      return original.call(this, position, options);
    };
    // A "pull" ping (the GM holds Shift) brings every 2D view to the spot: the 3D camera goes too.
    if (typeof layer.handlePing === "function") {
      const handle = layer.handlePing;
      layer._f3dHandlePing = handle;
      layer.handlePing = function (user, position, data = {}) {
        try {
          if (data.pull && position && (user?.isGM || user?.isSelf) && canvas.scene?.id === data.scene) self.view?.panToCanvasPoint(position.x, position.y);
        } catch (e) {
          console.warn("foundry-3d-view | ping pull failed", e);
        }
        return handle.call(this, user, position, data);
      };
    }
    this._pingLayer = layer;
  }

  _unpatchPings() {
    const layer = this._pingLayer;
    if (layer?._f3dDrawPing) {
      layer.drawPing = layer._f3dDrawPing;
      delete layer._f3dDrawPing;
    }
    if (layer?._f3dHandlePing) {
      layer.handlePing = layer._f3dHandlePing;
      delete layer._f3dHandlePing;
    }
    this._pingLayer = null;
  }

  /**
   * Press and hold on the ground: Foundry's own ping at that canvas point, sent to everyone on
   * the scene (it reads the keys itself: Shift pulls the views there, Alt makes it an alert).
   */
  _ping(point) {
    if (!canvas?.ping || !point || !game.user.hasPermission?.("PING_CANVAS")) return;
    Promise.resolve(canvas.ping(point)).catch((e) => console.warn("foundry-3d-view | ping failed", e));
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
}
