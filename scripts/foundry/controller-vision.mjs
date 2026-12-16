/**
 * What each user sees: Foundry's lights and darkness, which tokens are visible, fog of war, and
 * lighting sampled from Foundry's own canvas.
 *
 * A part of the controller (foundry/controller.mjs): the controller is one class written in several
 * files, and these methods are copied onto it (see core/mixin.mjs). `this` is the controller.
 */
import { MODULE_ID } from "../core/constants.mjs";
import { wallData } from "../core/walls.mjs";
import { visibleCells, fogStates, losVisibilityTest } from "../core/vision.mjs";
import { lightLevels } from "../core/lighting.mjs";
import { lightData, tokenLightData } from "../core/scene-extras.mjs";
import { cellCenter } from "../core/coords.mjs";
import { FoundryLightSampler } from "./light-sampler.mjs";
import { fogExplorationOn, gmLooksThroughTokens, currentDarkness, sightRadiusPx } from "./controller-helpers.mjs";

export class VisionPart {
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
    this.view.setLightMap(levels, { vision: visible, ambience: FoundryLightSampler.ambience() });
  }
}
