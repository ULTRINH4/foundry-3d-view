/**
 * Light in the 3D view: Foundry light sources and darkness, the per-square light map, fog of war,
 * and the sun with its shadow map.
 *
 * A part of View3D (render/view3d.mjs): the view is one class written in several files, and these
 * methods are copied onto it (see core/mixin.mjs). `this` is the view.
 */
import * as THREE from "../../vendor/three/three.module.js";
import { canvasToWorld, unitsToWorldY, worldToCanvas } from "../core/coords.mjs";
import { NO_AMBIENCE, unlitBrightness } from "../core/lighting.mjs";
import { FOG } from "../core/vision.mjs";
import { shadowWindow, SUN_DIR } from "../core/quality.mjs";
import { selectLights, ambientForDarkness } from "../core/scene-extras.mjs";

const FOG_VALUE = { [FOG.UNSEEN]: 0, [FOG.EXPLORED]: 110, [FOG.VISIBLE]: 255 };

export class LightingPart {
  /**
   * @param {object[]} lights  lightData()/tokenLightData() entries (canvas px, radii in units)
   * @param {number} darkness  scene darkness level 0..1
   */
  setLights(lights, darkness = this.darkness) {
    this.lights = lights ?? [];
    this.darkness = Math.min(1, Math.max(0, Number(darkness) || 0));
    this._applyAmbient();
    this._updateLights();
  }

  _applyAmbient() {
    // With a light map, darkness is applied per square (lit squares stay bright).
    const a = this.lightMapOn ? 1 : ambientForDarkness(this.darkness);
    // With shadows on, more of the light comes from the sun (same brightness on open floor), so
    // the shadows read clearly; without them the old even balance is kept.
    const sh = this.sun.castShadow;
    this.hemi.intensity = (sh ? 1.1 : 1.6) * a;
    this.sun.intensity = (sh ? 2.2 : 1.6) * a;
    this.sun.shadow.intensity = 0.9 * (1 - 0.4 * Math.min(1, Math.max(0, this.darkness ?? 0))); // softer at night
    this.fogUniforms.f3dUnlit.value = unlitBrightness(this.darkness);
  }

  /** (Re)create the RGBA light and colour textures at w × h samples over the scene. */
  _ensureLightTextures(w, h) {
    const cur = this.fogUniforms.f3dLightMap.value;
    if (cur && cur.image.width === w && cur.image.height === h) return;
    const make = () => {
      const t = new THREE.DataTexture(new Uint8Array(w * h * 4), w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
      t.magFilter = THREE.LinearFilter;
      t.minFilter = THREE.LinearFilter;
      t.needsUpdate = true;
      return t;
    };
    this.fogUniforms.f3dLightMap.value?.dispose();
    this.fogUniforms.f3dColorMap.value?.dispose();
    this.fogUniforms.f3dLightMap.value = make();
    this.fogUniforms.f3dColorMap.value = make();
  }

  /** @param {object} [a]  ambienceAt() result: what the scene's day/night settings do to the picture */
  _setAmbience(a = NO_AMBIENCE) {
    this.fogUniforms.f3dAmbience.value.set(a.brightness, a.saturation, a.shadows, a.intensity);
    this.fogUniforms.f3dAmbienceTint.value.fromArray(a.tint);
  }

  _lightOff() {
    this.lightMapOn = false;
    this.lightSource = null;
    this.fogUniforms.f3dLightOn.value = 0;
    this._applyAmbient();
  }

  /**
   * Per-square lighting computed from light sources (fallback when Foundry's rendered lighting
   * can't be sampled).
   * @param {Uint8Array|null} levels  lightLevels() result (cols*rows), or null to turn it off
   * @param {{vision?:Uint8Array|null, ambience?:object}} [o]  vision: squares seen without light
   *        (darkvision), 1 = yes; ambience: see _setAmbience
   */
  setLightMap(levels, { vision = null, ambience } = {}) {
    if (!levels || !this.grid) return this._lightOff();
    const g = this.grid;
    this._ensureLightTextures(g.cols, g.rows);
    const unlit = unlitBrightness(this.darkness);
    const L = this.fogUniforms.f3dLightMap.value.image.data;
    const C = this.fogUniforms.f3dColorMap.value.image.data;
    const n = Math.min(levels.length, g.cols * g.rows);
    for (let i = 0; i < n; i++) {
      const f = Math.round((unlit + (1 - unlit) * Math.min(1, (levels[i] / 255) * 1.15)) * 255);
      L[i * 4] = L[i * 4 + 1] = L[i * 4 + 2] = f;
      L[i * 4 + 3] = vision && vision[i] && levels[i] < 64 ? 255 : 0;
      C[i * 4] = C[i * 4 + 1] = C[i * 4 + 2] = C[i * 4 + 3] = 0;
    }
    this.fogUniforms.f3dLightMap.value.needsUpdate = true;
    this.fogUniforms.f3dColorMap.value.needsUpdate = true;
    this.lightLevels = levels;
    this.lightMapOn = true;
    this.lightSource = "computed";
    this._setAmbience(ambience);
    this.fogUniforms.f3dLightOn.value = 1;
    this._applyAmbient();
  }

  /**
   * Lighting sampled from Foundry's own rendering (exactly what the 2D canvas shows).
   * @param {{w:number,h:number,illum:Uint8Array,color:Uint8Array,ambience?:object}|null} s  RGBA samples over the scene
   */
  setSampledLighting(s) {
    if (!s || !this.grid) return this._lightOff();
    this._ensureLightTextures(s.w, s.h);
    const L = this.fogUniforms.f3dLightMap.value.image.data;
    const C = this.fogUniforms.f3dColorMap.value.image.data;
    const n = s.w * s.h;
    for (let i = 0; i < n; i++) {
      L[i * 4] = s.illum[i * 4];
      L[i * 4 + 1] = s.illum[i * 4 + 1];
      L[i * 4 + 2] = s.illum[i * 4 + 2];
      // Seen through vision but barely lit (darkvision): greys.
      const lum = (s.illum[i * 4] + s.illum[i * 4 + 1] + s.illum[i * 4 + 2]) / 3;
      L[i * 4 + 3] = s.vision?.[i] && lum < 90 ? 255 : 0;
      C[i * 4] = s.color[i * 4];
      C[i * 4 + 1] = s.color[i * 4 + 1];
      C[i * 4 + 2] = s.color[i * 4 + 2];
      C[i * 4 + 3] = 255;
    }
    this.fogUniforms.f3dLightMap.value.needsUpdate = true;
    this.fogUniforms.f3dColorMap.value.needsUpdate = true;
    this.lightSample = s;
    this.lightMapOn = true;
    this.lightSource = "foundry";
    this._setAmbience(s.ambience);
    this.fogUniforms.f3dLightOn.value = 1;
    this._applyAmbient();
  }

  _updateLights() {
    if (!this.grid) return;
    const g = this.grid;
    const focus = worldToCanvas(g, this.controls.target.x, this.controls.target.z);
    const resolved = this.lights.map((l) => {
      if (!l.tokenId) return l;
      const tok = this.tokens.get(l.tokenId);
      if (!tok || !tok.group.visible) return { ...l, hidden: true };
      const p = worldToCanvas(g, tok.group.position.x, tok.group.position.z);
      return { ...l, x: p.x, y: p.y, _y: tok.group.position.y };
    });
    const chosen = selectLights(resolved, focus, this.lightPool.length);
    // Lights matter most in the dark; in daylight they only add a gentle tint.
    // Foundry's own light map already holds their light and colour; the computed one only the light,
    // so there the point lights add the colour.
    const strength = (0.6 + 2.4 * this.darkness) * (this.lightSource === "foundry" ? 0 : this.lightMapOn ? 0.35 : 1);
    this.lightPool.forEach((pl, i) => {
      const l = chosen[i];
      if (!l) {
        pl.intensity = 0;
        return;
      }
      const w = canvasToWorld(g, l.x, l.y);
      const y = l._y ?? Math.max(this.terrainYAt(l.x, l.y), unitsToWorldY(g, l.elevation));
      pl.position.set(w.x, y + 1.1, w.z);
      pl.color.setHex(l.color);
      pl.distance = Math.max(l.dim, l.bright) / g.distance + 0.5;
      pl.decay = 1;
      pl.intensity = strength * (0.6 + Math.min(1, l.alpha ?? 0.5));
      pl.userData.base = pl.intensity;
      pl.userData.anim = l.animation ?? null;
      pl.userData.seed = i * 3.7;
    });
  }

  /**
   * @param {Uint8Array|null} states  per-cell FOG states (cols*rows), or null to disable fog
   */
  setFog(states) {
    const tex = this.fogUniforms.f3dFogMap.value;
    if (!states || !tex) {
      this.fogUniforms.f3dFogOn.value = 0;
      return;
    }
    const data = tex.image.data;
    const n = Math.min(states.length, data.length);
    for (let i = 0; i < n; i++) data[i] = FOG_VALUE[states[i]] ?? 0;
    tex.needsUpdate = true;
    this.fogUniforms.f3dFogOn.value = 1;
    this.fogStates = states;
  }

  /** Are shadows drawn right now (the player's toggle and the quality preset both allow them)? */
  get shadowsOn() {
    return this.sun.castShadow;
  }

  /** Turn the sun's shadow map on/off and size it, from the toggle and the quality preset. */
  _applyShadows() {
    const size = this.options.shadows3d !== false ? this.quality.shadows : 0;
    const on = size > 0;
    if (on && this.sun.shadow.mapSize.x !== size) {
      this.sun.shadow.mapSize.set(size, size);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
    }
    if (!on && this.sun.castShadow) {
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
    }
    this.sun.castShadow = on;
    this._shadowKey = null;
    if (this.fogUniforms) this._applyAmbient();
  }

  /** Keep the shadow map over the scene (or, on a big one, over what the camera looks at). */
  _updateShadows() {
    if (!this.sun.castShadow || !this.grid) return;
    const g = this.grid;
    const a = canvasToWorld(g, g.sceneX, g.sceneY), b = canvasToWorld(g, g.sceneX + g.sceneWidth, g.sceneY + g.sceneHeight);
    const w = shadowWindow({ minX: Math.min(a.x, b.x), minZ: Math.min(a.z, b.z), maxX: Math.max(a.x, b.x), maxZ: Math.max(a.z, b.z) },
      this.controls.target, this.sun.shadow.mapSize.x);
    const key = `${w.x}|${w.z}|${w.extent}`;
    if (key === this._shadowKey) return;
    this._shadowKey = key;
    const D = 80;
    this.sun.target.position.set(w.x, 0, w.z);
    this.sun.position.set(w.x + SUN_DIR.x * D, SUN_DIR.y * D, w.z + SUN_DIR.z * D);
    this.sun.target.updateMatrixWorld();
    const cam = this.sun.shadow.camera;
    cam.left = cam.bottom = -w.extent;
    cam.right = cam.top = w.extent;
    cam.near = 1;
    cam.far = D * 2.6;
    cam.updateProjectionMatrix();
  }
}
