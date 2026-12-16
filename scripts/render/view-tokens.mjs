/**
 * Tokens of the 3D view: paper standees (a card with the token picture) or 3D characters (a .glb
 * picked on the token) on a base, their movement, visibility, selection ring, portrait and shadow.
 *
 * A part of View3D (render/view3d.mjs): the view is one class written in several files, and these
 * methods are copied onto it (see core/mixin.mjs). `this` is the view.
 */
import * as THREE from "../../vendor/three/three.module.js";
import { canvasToWorld, unitsToWorldY, tokenCenter } from "../core/coords.mjs";
import { maxHeightUnderRect } from "../core/heights.mjs";
import { loadCustomModel } from "./models.mjs";
import { tokenBaseFor, TOKEN_BASES, BASE_HEIGHTS, isModelBase } from "../core/library.mjs";
import { buildBase, imageMainColor } from "./token-bases.mjs";
import { SUN_DIR } from "../core/quality.mjs";
import { SPRITE_FACING } from "../core/sprites.mjs";
import { headingFor, shortestTurn, stepYaw } from "../core/character.mjs";
import { Character, characterAsset, silhouetteMaterial } from "./characters.mjs";

const DISPOSITION_COLORS = { "-2": 0x8e44ad, "-1": 0xc0392b, 0: 0xd4ac0d, 1: 0x2e86c1 };
/** A standee turned to face the sun (upright): what its shadow is drawn from. */
const _sunFacing = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(SUN_DIR.x, SUN_DIR.z));
const _shadowAt = new THREE.Vector3();
const _shadowM = new THREE.Matrix4();
/** Which way each character last looked (token id -> heading): kept while the scene is rebuilt. */
const HEADINGS = new Map();

export class TokensPart {
  async upsertToken(t, { snap = false } = {}) {
    let entry = this.tokens.get(t.id);
    if (!entry) {
      entry = this._createStandee(t);
      this.tokens.set(t.id, entry);
      snap = true;
    }
    const artKey = (d) => `${d?.src}|${d?.sheet ? JSON.stringify(d.sheet) : ""}`;
    const srcChanged = artKey(entry.data) !== artKey(t) || !entry.textureApplied;
    entry.data = t;
    this._ensureBase(entry);
    entry.levelHidden = !this._levelVisible(t.levelIndex);
    this._applyTokenVisible(entry);
    this._ensureModel(entry);
    this._placeToken(entry, snap);
    if (srcChanged) await this._applyTokenTexture(entry);
  }

  /** The base under a standee, rebuilt when its style, colour, file or height changes. */
  _ensureBase(entry) {
    const t = entry.data;
    const disp = DISPOSITION_COLORS[String(t.disposition ?? 0)] ?? 0xd4ac0d;
    const world = { style: this.options.tokenBase, color: this.options.tokenBaseColor, height: this.options.tokenBaseHeight };
    let { style, color, src, height } = tokenBaseFor(t, world, { disposition: disp, art: entry.artColor ?? null });
    // A custom file loads first; until then the token keeps the world's base.
    let asset = null;
    if (style === "custom") {
      asset = this._baseAsset(src);
      if (!asset) style = TOKEN_BASES.includes(world.style) ? world.style : "mini";
    }
    const key = `${style}|${color}|${style === "custom" ? src : ""}|${height}`;
    if (entry.base && entry.baseKey === key) return;
    const opacity = entry.base?.userData.opacity ?? 1;
    if (entry.base) {
      entry.base.removeFromParent();
      entry.base.traverse((o) => {
        if (!o.isMesh || o.userData.sharedAsset) return;
        o.geometry.dispose();
        [].concat(o.material).forEach((m) => m.dispose());
      });
    }
    const base = buildBase(style, {
      color,
      map: asset?.map ?? null,
      sideColor: asset?.sideColor ?? 0x2b2b30,
      model: asset?.model ? asset.model.clone(true) : null,
    });
    base.traverse((o) => {
      if (!o.isMesh) return;
      o.userData.tokenId = t.id;
      if (asset?.model) {
        // a shared model: fog-aware copies of its materials, geometry stays shared
        o.userData.sharedAsset = true;
        o.material = Array.isArray(o.material) ? o.material.map((m) => this._fogged(m.clone(), false, entry.lit)) : this._fogged(o.material.clone(), false, entry.lit);
        return;
      }
      o.material = Array.isArray(o.material) ? o.material.map((m) => this._fogged(m, false, entry.lit)) : this._fogged(o.material, false, entry.lit);
    });
    const factor = BASE_HEIGHTS[height] ?? 1;
    const r = Math.max(t.width, t.height) * 0.45;
    base.scale.set(r / 0.45, factor, r / 0.45);
    base.userData.tokenId = t.id;
    base.traverse((o) => {
      if (o.isMesh) o.castShadow = true;
    });
    entry.base = base;
    entry.baseTop = base.userData.top * factor;
    entry.baseKey = key;
    entry.group.add(base);
    this._setBaseOpacity(entry, opacity);
    entry.ring.position.y = entry.baseTop + 0.006;
    if (entry.card) {
      entry.card.position.y = Math.max(0.06, entry.baseTop);
      this._syncOutline(entry);
    }
    if (entry.character) this._sizeCard(entry);
  }

  _setBaseOpacity(entry, opacity) {
    if (!entry.base) return;
    entry.base.userData.opacity = opacity;
    entry.base.traverse((o) => {
      if (!o.isMesh) return;
      for (const m of [].concat(o.material)) {
        m.userData.baseOpacity ??= m.opacity;
        m.opacity = m.userData.baseOpacity * opacity;
        m.transparent = true;
      }
    });
  }

  /**
   * A custom base file (an image for the top, or a .glb model), loaded once and shared. Returns
   * the asset, or null while it loads (every token using it is rebuilt when it is ready).
   */
  _baseAsset(src) {
    this._baseAssets ??= new Map();
    const hit = this._baseAssets.get(src);
    if (hit) return hit.ready ? hit : null;
    const rec = { ready: false };
    this._baseAssets.set(src, rec);
    let url = src;
    try {
      url = this.options.resolveSrc(src) ?? src;
    } catch {
      /* raw path */
    }
    const done = () => {
      rec.ready = true;
      for (const [, e] of this.tokens) {
        if (e.data.baseSrc === src) {
          e.baseKey = null;
          this._ensureBase(e);
        }
      }
    };
    if (isModelBase(src)) {
      loadCustomModel(url).then((model) => {
        rec.model = model;
        done();
      }).catch((e) => console.warn("foundry-3d-view | base model failed", src, e));
    } else {
      this.loadTexture(url).then((tex) => {
        rec.map = tex;
        rec.sideColor = imageMainColor(tex.image) ?? 0x2b2b30;
        done();
      }).catch((e) => console.warn("foundry-3d-view | base image failed", src, e));
    }
    return null;
  }

  /**
   * The 3D character of a token, when it has one and the quality preset draws them. The picture
   * stays until the file has loaded, and comes back when it cannot be used.
   */
  _ensureModel(entry) {
    const want = this.quality.models ? entry.data.model ?? null : null;
    const key = want ? JSON.stringify(want) : "";
    if (entry.modelKey === key) return;
    entry.modelKey = key;
    if (want) {
      const heading = headingFor(HEADINGS.get(entry.data.id), entry.data.rotation);
      HEADINGS.set(entry.data.id, heading);
    }
    if (want && entry.character && entry.modelSrc === want.src) {
      entry.character.setClips(want); // same file, other settings
      this._sizeCard(entry);
      return;
    }
    this._dropCharacter(entry);
    entry.modelSrc = want?.src ?? null;
    entry.modelError = null;
    if (!want) {
      if (entry.textureApplied) this._sizeCard(entry);
      return;
    }
    let url = want.src;
    try {
      url = this.options.resolveSrc(want.src) ?? want.src;
    } catch {
      /* raw path */
    }
    const current = () => !this._disposed && this.tokens.get(entry.data.id) === entry && entry.modelSrc === want.src && !entry.character;
    this._loading(characterAsset(url).then((asset) => {
      if (!current()) return;
      const character = new Character(asset, { material: (m) => this._fogged(m, false, { ...entry.lit, plain: true, key: "character" }) });
      character.setClips(entry.data.model);
      character.heading = null; // looks straight away where it should, then turns
      entry.character = character;
      // A simple upright shape catches the pointer: testing every triangle of an animated body is slow.
      const hit = new THREE.Mesh(this.boxGeometry, this.materials.hit);
      hit.visible = false;
      hit.userData.tokenId = entry.data.id;
      character.hit = hit;
      entry.group.add(character.root, hit);
      this._applyFigureLook(entry);
      this._sizeCard(entry);
    }).catch((e) => {
      if (!current()) return;
      entry.modelError = e;
      console.warn(`foundry-3d-view | 3D model of "${entry.data.name}" could not be used, showing its picture`, want.src, e);
    }));
  }

  _dropCharacter(entry) {
    if (!entry.character) return;
    entry.character.hit.removeFromParent();
    entry.character.dispose();
    entry.character = null;
    this._applyFigureLook(entry);
  }

  /** Picture or character, solid, ghost or silhouette. */
  _applyFigureLook(entry) {
    const c = entry.character;
    entry.card.visible = !c;
    if (entry.outline) entry.outline.visible = !!entry.detected && !c;
    if (!c) {
      this._syncOutline(entry);
      return;
    }
    c.setOpacity(entry.ghost ? 0.45 : 1);
    c.setSilhouette(entry.detected ? (this.materials.silhouette ??= silhouetteMaterial()) : null);
  }

  /** The quality preset changed: characters come and go with it. */
  _refreshModels() {
    for (const [, entry] of this.tokens) this._ensureModel(entry);
  }

  /** Height of the top of a token's figure above its group: for what floats over it. */
  figureTop(entry) {
    return entry.character ? entry.character.root.position.y + entry.character.top : entry.card.position.y + Math.abs(entry.card.scale.y);
  }

  /** Turn a character toward where it walks (or where Foundry rotated it) and play its animations. */
  _stepCharacter(entry, fromX, fromZ, dt) {
    if (!entry.data.model) return;
    let heading = headingFor(HEADINGS.get(entry.data.id), entry.data.rotation);
    const pos = entry.group.position;
    const yaw = entry.teleported ? null : stepYaw(pos.x - fromX, pos.z - fromZ, dt * 0.35); // faster than a third of a square a second
    entry.teleported = false;
    if (yaw !== null) {
      heading = { yaw, rotation: heading.rotation };
      entry.walkHold = 0.12; // Foundry's own steps come unevenly: don't stutter between them
    } else {
      entry.walkHold = Math.max(0, (entry.walkHold ?? 0) - dt);
    }
    HEADINGS.set(entry.data.id, heading);
    const c = entry.character;
    if (!c) return;
    c.heading = c.heading === null ? heading.yaw : c.heading + shortestTurn(c.heading, heading.yaw) * (1 - Math.exp(-dt * 12));
    c.root.rotation.y = c.heading;
    if (entry.group.visible) c.update(dt, entry.walkHold > 0);
  }

  /** World defaults for token bases (style, colour) — rebuilds every base. */
  setTokenBase({ style, color, height } = {}) {
    if (style !== undefined) this.options.tokenBase = style;
    if (color !== undefined) this.options.tokenBaseColor = color || "";
    if (height !== undefined) this.options.tokenBaseHeight = height || "normal";
    for (const [, entry] of this.tokens) this._ensureBase(entry);
  }

  _createStandee(t) {
    // Its materials take the light and fog of the squares it stands on (x, z, half its size), not of
    // the other side of a wall it touches; see f3dApplyLight.
    const lit = { token: true, uniforms: { f3dTokenAt: { value: new THREE.Vector4() } } };
    const group = new THREE.Group(); // at the token's foot position
    const yaw = new THREE.Group(); // rotates with the camera (screen-aligned billboard)
    const pivot = new THREE.Group(); // tilts the card back when looking from above
    const card = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      this._fogged(new THREE.MeshBasicMaterial({ transparent: true, alphaTest: 0.08, side: THREE.DoubleSide, color: 0xffffff }), false, lit),
    );
    card.geometry.translate(0, 0.5, 0); // pivot at the bottom edge
    card.userData.tokenId = t.id;
    // The card casts the shadow of its picture (three.js cuts it out with the same alpha test).
    // A card turns with the camera, so its real shadow would thin out and swing around as you
    // orbit: for the shadow pass only, it stands upright facing the sun, a steady full silhouette.
    // (A standee that faces where the token looks, or a card lying flat seen from above, is a real
    // object in the scene and keeps its own shadow.)
    card.castShadow = true;
    card.onBeforeShadow = (_renderer, object, _camera, shadowCamera) => {
      if (this._cardsFlat || this.options.spriteFacing === SPRITE_FACING.STANDEE) return;
      group.getWorldPosition(_shadowAt);
      _shadowAt.y += card.position.y;
      _shadowM.compose(_shadowAt, _sunFacing, card.scale);
      object.modelViewMatrix.multiplyMatrices(shadowCamera.matrixWorldInverse, _shadowM);
    };
    pivot.add(card);
    yaw.add(pivot);
    const ring = new THREE.Mesh(this.ringGeometry, this.materials.ring);
    ring.position.y = 0.075;
    ring.visible = false;
    group.add(ring, yaw);
    this.tokenGroup.add(group);
    return {
      data: t, lit, group, yaw, pivot, card, base: null, ring, target: new THREE.Vector3(),
      allowed: !this.options.startHidden, levelHidden: false, textureApplied: false,
    };
  }

  async _applyTokenTexture(entry) {
    const sheet = entry.data.sheet;
    const src = sheet?.src || entry.data.src;
    let tex = null;
    if (src) {
      try {
        tex = await this.loadTexture(src);
      } catch (e) {
        console.warn("foundry-3d-view | token texture failed", src, e);
      }
    }
    if (this._disposed || (entry.data.sheet?.src || entry.data.src) !== src) return;
    entry.sheetTex?.dispose();
    entry.sheetTex = null;
    if (tex && sheet && (sheet.directions > 1 || sheet.frames > 1)) {
      // Own copy so this token can show its own cell of the sheet.
      tex = tex.clone();
      tex.needsUpdate = true;
      entry.sheetTex = tex;
      entry.sheetRow = entry.sheetCol = -1;
      entry.phase = Math.random() * 10; // tokens don't animate in lockstep
    }
    entry.card.material.map = tex;
    entry.card.material.color.set(entry.detected ? 0x1a1a1a : tex ? 0xffffff : 0x999999);
    // "Colour from the token's art" for its base
    const img = tex?.image;
    if (img && !(img instanceof HTMLVideoElement)) {
      const c = imageMainColor(img);
      if (c !== entry.artColor) {
        entry.artColor = c;
        this._ensureBase(entry);
      }
    }
    if (entry.outline) entry.outline.material.map = tex;
    this._updatePortrait(entry, entry.data.sheet ? null : tex);
    entry.card.material.needsUpdate = true;
    entry.textureApplied = true;
    this._sizeCard(entry);
  }

  _sizeCard(entry) {
    const t = entry.data;
    const img = entry.card.material.map?.image;
    let aspect = img && img.width ? (img.videoHeight || img.height) / (img.videoWidth || img.width) : 1;
    // A sheet cell is (height / directions) by (width / frames).
    if (entry.sheetTex && t.sheet) aspect *= t.sheet.frames / t.sheet.directions;
    const w = t.width * t.scaleX;
    entry.card.scale.set(w * (t.mirrorX ? -1 : 1), w * aspect * (t.scaleY / t.scaleX), 1);
    entry.card.position.y = Math.max(0.06, entry.baseTop ?? 0.06);
    this._syncOutline(entry);
    const r = Math.max(t.width, t.height) * 0.45;
    entry.base.scale.set(r / 0.45, 1, r / 0.45);
    entry.ring.scale.set(r / 0.45, 1, r / 0.45);
    const c = entry.character;
    if (c && t.model) {
      const side = Math.max(t.width, t.height);
      c.setFit({ height: Math.abs(entry.card.scale.y), footprint: side, ...t.model });
      c.root.position.y = entry.baseTop ?? 0;
      const wide = Math.min(side, Math.max(side * 0.4, c.width * 0.75));
      c.hit.scale.set(wide, c.top, wide);
      c.hit.position.y = c.root.position.y;
    }
    if (entry.portrait) {
      const ps = 0.55 * Math.max(t.width, t.height);
      entry.portrait.scale.set(ps, ps, 1);
      entry.portrait.position.set(0, c ? this.figureTop(entry) + 0.4 : Math.abs(entry.card.scale.y) + 0.45, 0);
    }
  }

  /** Fire Emblem-style portrait diamond floating above the standee (option). */
  _updatePortrait(entry, tex) {
    if (!entry.portrait) {
      const mat = new THREE.SpriteMaterial({ transparent: true, depthTest: false, rotation: 0 });
      entry.portrait = new THREE.Sprite(mat);
      entry.portrait.renderOrder = 7;
      entry.group.add(entry.portrait);
    }
    if (tex) {
      entry.portrait.material.map = tex;
      entry.portrait.material.needsUpdate = true;
    }
    entry.portrait.visible = !!this.options.portraits && !!entry.portrait.material.map;
  }

  /** Show/hide the portrait diamonds. */
  setPortraits(on) {
    this.options.portraits = !!on;
    for (const [, t] of this.tokens) if (t.portrait) t.portrait.visible = !!on && !!t.portrait.material.map;
  }

  /** Compute the world target position of a token from its data and the terrain. */
  _placeToken(entry, snap) {
    const t = entry.data;
    const g = this.grid;
    const c = tokenCenter(g, t);
    const li = t.levelIndex ?? 0;
    const terrain = li > 0 ? 0 : maxHeightUnderRect(this.heights, g, t.x, t.y, t.width * g.size, t.height * g.size);
    const footUnits = Math.max(terrain, t.elevation ?? 0);
    const w = canvasToWorld(g, c.x, c.y);
    entry.target.set(w.x, unitsToWorldY(g, footUnits), w.z);
    entry.snapY = !!snap;
    if (snap) {
      entry.group.position.copy(entry.target);
      entry.teleported = true; // not a step: a character doesn't turn toward it
      entry.hop = null;
      entry.queue = null;
    }
    this._litAt(entry);
    // Clear the snap flag next frame so later height changes hop.
    if (snap) requestAnimationFrame(() => (entry.snapY = false));
    this._sizeCard(entry);
  }

  /**
   * Move a standee: walks queued waypoints square by square at a steady pace (Fire Emblem
   * style) and hops when the ground height changes; otherwise eases toward its target.
   */
  _stepToken(t, dt, k) {
    const pos = t.group.position;
    if (t.queue?.length) {
      const next = t.queue[0];
      const g = this.grid;
      const c = canvasToWorld(g, next.x + (t.data.width * g.size) / 2, next.y + (t.data.height * g.size) / 2);
      const dx = c.x - pos.x, dz = c.z - pos.z;
      const dist = Math.hypot(dx, dz);
      const stepLen = dt * 6; // squares per second
      if (dist <= stepLen) {
        t.data = { ...t.data, x: next.x, y: next.y };
        t.queue.shift();
        this._placeToken(t, false);
        pos.x = c.x;
        pos.z = c.z;
      } else {
        pos.x += (dx / dist) * stepLen;
        pos.z += (dz / dist) * stepLen;
      }
    } else {
      pos.x += (t.target.x - pos.x) * k;
      pos.z += (t.target.z - pos.z) * k;
    }
    // Vertical: hop over height changes, otherwise ease.
    const goalY = t.target.y;
    if (t.hop) {
      t.hop.t = Math.min(1, t.hop.t + dt / 0.28);
      const e = t.hop.t;
      pos.y = t.hop.from + (t.hop.to - t.hop.from) * e + Math.sin(Math.PI * e) * 0.4;
      if (e >= 1) t.hop = null;
    } else if (Math.abs(goalY - pos.y) > 0.05 && !t.snapY) {
      t.hop = { from: pos.y, to: goalY, t: 0 };
    } else {
      pos.y += (goalY - pos.y) * k;
    }
    if (t.hop && Math.abs(t.hop.to - goalY) > 1e-6) t.hop.to = goalY;
    this._litAt(t);
  }

  /** Where a token stands now, for its light and fog. */
  _litAt({ lit, group, data }) {
    lit.uniforms.f3dTokenAt.value.set(group.position.x, group.position.z, data.width / 2, data.height / 2);
  }

  /**
   * Walk a token along a path of squares ({col,row} list, start first). The token's data ends
   * on the last square. Used by the dev page; in Foundry the movement animation drives it.
   */
  moveTokenAlong(id, cells) {
    const entry = this.tokens.get(id);
    if (!entry || !cells?.length) return;
    const g = this.grid;
    entry.queue = cells.slice(1).map((c) => ({ x: g.sceneX + c.col * g.size, y: g.sceneY + c.row * g.size }));
  }

  /** Live update while Foundry animates a token: position (canvas px top-left), height, turn and size. */
  moveToken(id, changes = {}, { snap = false } = {}) {
    const entry = this.tokens.get(id);
    if (!entry) return;
    const live = {};
    for (const k of ["x", "y", "elevation", "rotation", "width", "height"]) if (Number.isFinite(changes[k])) live[k] = changes[k];
    entry.data = { ...entry.data, ...live };
    this._placeToken(entry, snap);
  }

  /**
   * @param {string} id
   * @param {boolean} visible  false hides the standee entirely
   * @param {boolean} [ghost]  true renders it semi-transparent (GM view of hidden tokens)
   */
  setTokenVisibility(id, visible, ghost = false) {
    const entry = this.tokens.get(id);
    if (!entry) return;
    entry.allowed = !!visible;
    const opacity = ghost ? 0.45 : 1;
    entry.card.material.opacity = opacity;
    entry.card.castShadow = !ghost; // a hidden token the GM sees as a ghost casts nothing
    if (!!entry.ghost !== !!ghost) {
      entry.ghost = !!ghost;
      entry.character?.setOpacity(opacity);
    }
    this._setBaseOpacity(entry, opacity);
    this._applyTokenVisible(entry);
  }

  /**
   * A token perceived only through a special sense (Foundry's detection modes: tremorsense,
   * blindsight, sense invisibility...): a dark silhouette with a glowing outline, like Foundry's
   * detection filter, instead of the full picture.
   */
  setTokenDetected(id, detected) {
    const entry = this.tokens.get(id);
    if (!entry || !!entry.detected === !!detected) return;
    entry.detected = !!detected;
    const card = entry.card;
    if (detected) {
      if (!entry.outline) {
        entry.outline = new THREE.Mesh(card.geometry, new THREE.MeshBasicMaterial({
          color: 0xe040ff, transparent: true, opacity: 0.95, alphaTest: 0.08, depthWrite: false, side: THREE.DoubleSide,
        }));
        entry.outline.userData.tokenId = id;
        entry.outline.renderOrder = -1;
        card.parent.add(entry.outline);
      }
      entry.outline.material.map = card.material.map;
      entry.outline.material.needsUpdate = true;
      entry.outline.visible = true;
      card.material.color.set(0x1a1a1a);
      card.material.opacity = 0.6;
    } else {
      if (entry.outline) entry.outline.visible = false;
      card.material.color.set(card.material.map ? 0xffffff : 0x999999);
      card.material.opacity = 1;
    }
    this._applyFigureLook(entry);
    this._syncOutline(entry);
  }

  /** Keep the silhouette outline just behind the card, a little larger. */
  _syncOutline(entry) {
    if (!entry.outline?.visible) return;
    entry.outline.position.copy(entry.card.position);
    entry.outline.position.z -= 0.01;
    entry.outline.scale.set(entry.card.scale.x * 1.1, entry.card.scale.y * 1.06, 1);
    entry.outline.position.x -= 0; // centred: the card geometry is centred on x
  }

  _applyTokenVisible(entry) {
    entry.group.visible = entry.allowed && !entry.levelHidden;
  }

  /** Yellow selection ring under a token. */
  setTokenSelected(id, selected) {
    const entry = this.tokens.get(id);
    if (entry) entry.ring.visible = !!selected;
  }

  removeToken(id) {
    const entry = this.tokens.get(id);
    if (!entry) return;
    entry.group.removeFromParent();
    this._dropCharacter(entry);
    entry.card.geometry.dispose();
    entry.card.material.dispose();
    entry.base?.traverse((o) => {
      if (!o.isMesh) return;
      if (!o.userData.sharedAsset) o.geometry.dispose();
      [].concat(o.material).forEach((m) => m.dispose());
    });
    this.tokens.delete(id);
  }

  /** Sprite facing mode (see SPRITE_FACING). */
  setSpriteFacing(mode) {
    this.options.spriteFacing = Object.values(SPRITE_FACING).includes(mode) ? mode : SPRITE_FACING.CAMERA;
  }

  /** Green pulsing ring under the token whose turn it is (null clears it). */
  setActiveToken(id) {
    this.activeTokenId = id ?? null;
    if (!this.activeRing) {
      const mat = new THREE.MeshBasicMaterial({ color: 0x3ddc84, side: THREE.DoubleSide, transparent: true, opacity: 0.9, depthWrite: false });
      this.activeRing = new THREE.Mesh(new THREE.RingGeometry(0.58, 0.7, 48).rotateX(-Math.PI / 2), mat);
      this.activeRing.renderOrder = 4;
      this.activeRing.userData.r = 1;
    }
    const entry = id ? this.tokens.get(id) : null;
    this.activeRing.removeFromParent();
    this.activeRing.visible = !!entry;
    if (entry) {
      const t = entry.data;
      this.activeRing.userData.r = Math.max(t.width, t.height);
      this.activeRing.position.set(0, 0.08, 0);
      entry.group.add(this.activeRing);
    }
  }

  /** Screen rectangle (client px) around a token's standee, or null when not shown. */
  tokenScreenRect(id) {
    const entry = this.tokens.get(id);
    if (!entry || !entry.group.visible) return null;
    this.camera.updateMatrixWorld();
    entry.group.updateMatrixWorld(true);
    const box = new THREE.Box3();
    if (entry.character) box.expandByObject(entry.character.hit).expandByObject(entry.base); // the picture is only hidden, not what is seen
    else box.setFromObject(entry.group);
    const r = this.renderer.domElement.getBoundingClientRect();
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
      const p = new THREE.Vector3(x, y, z).project(this.camera);
      const sx = r.left + ((p.x + 1) / 2) * r.width, sy = r.top + ((1 - p.y) / 2) * r.height;
      x0 = Math.min(x0, sx); y0 = Math.min(y0, sy); x1 = Math.max(x1, sx); y1 = Math.max(y1, sy);
    }
    return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
  }
}
