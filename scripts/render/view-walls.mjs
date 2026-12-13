/**
 * Walls and doors of the 3D view: the instanced wall batches, door leaves, window frames and glass,
 * their materials and textures, and the cutaway (which walls stand, sink or hide).
 *
 * A part of View3D (render/view3d.mjs): the view is one class written in several files, and these
 * methods are copied onto it (see core/mixin.mjs). `this` is the view.
 */
import * as THREE from "../../vendor/three/three.module.js";
import { unitsToWorldY, worldToCanvas } from "../core/coords.mjs";
import { wallBaseHeight } from "../core/heights.mjs";
import {
  wallBox, doorPose, isRenderableWall, isDoor, showAsDoor, wallMaterialKey, glassMaterialKey, windowSections, WALL_KIND, parseTexKey, parseDoorKey,
} from "../core/walls.mjs";
import { CUT_MODES, normalizeCutMode, roomMap } from "../core/cutaway.mjs";
import { librarySize, isLibrarySrc, libraryEntry } from "../core/library.mjs";
import { updateCutSet } from "./cutaway-view.mjs";
import { WALL_UV_PARS, WALL_MAP_VERTEX, WALL_TEX_VERTEX } from "./shaders.mjs";
import { tileContainsPoint, levelFloorY } from "../core/scene-extras.mjs";

const _m = new THREE.Matrix4();
const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);

export class WallsPart {
  _wallBase(w) {
    const li = w.levelIndex ?? 0;
    if (li > 0 && this.model?.levels?.[li]) return levelFloorY(this.model.levels[li], this.grid);
    return unitsToWorldY(this.grid, wallBaseHeight(this.heights, this.grid, w.c));
  }

  upsertWall(w) {
    this._indoor = null; // rooms may have changed
    this._wallsVersion = (this._wallsVersion ?? 0) + 1;
    this._capsDirty = true;
    this.allWalls.set(w.id, w); // every wall, drawn or not, so style changes can bring them back
    const existing = this.walls.get(w.id);
    if (!isRenderableWall(w, { invisible: this.options.invisibleWalls })) {
      if (existing) this._dropWall(w.id);
      return;
    }
    const lv = this.options.useLevelHeight ? this.model?.levels?.[w.levelIndex ?? 0] : null;
    const opts = { height: this.options.wallHeight, base: this._wallBase(w), level: lv ? { bottom: lv.bottom, top: lv.top } : null };
    const asDoor = isDoor(w) && showAsDoor(w, this.options.isGM);
    const key = wallMaterialKey(w, {
      mode: this.options.wallMode,
      wallTexture: this.options.wallTexture,
      doorTexture: this.options.doorTexture,
      windowTexture: this.options.windowTexture,
      asDoor,
      hasMap: !!this.bgTexture,
      wallFit: this.options.wallTextureFit,
      wallScale: this.options.wallTextureScale,
      doorMode: this.options.doorTextureMode,
    });
    const doorMat = this._wallMaterial(key);
    const isGlass = w.kind === WALL_KIND.INVISIBLE;
    const isWindow = w.kind === WALL_KIND.WINDOW && this.options.windowOpenings;

    // Doors keep their object so the swing can animate; anything else is rebuilt (cheap).
    if (existing && existing.door && asDoor) {
      existing.data = w;
      const pose = doorPose(w, this.grid, opts);
      existing.height = pose.top - pose.bottom;
      this._placeDoorLeaf(existing.door.pivot, existing.mesh, pose, existing.height * existing.cut);
      existing.mesh.material = doorMat;
      this._fogShadow(existing.mesh);
      existing.materialKey = key;
      existing.door.target = pose.angle;
      existing.object.visible = this._levelVisible(w.levelIndex);
      return;
    }
    const cut = existing?.cut ?? 1;
    if (!asDoor && !isGlass && !isWindow && existing?.instanced && existing.batchKey === key) {
      // Reuse the instance slot.
      const box = wallBox(w, this.grid, { ...opts, thickness: this.options.wallThickness });
      Object.assign(existing, { data: w, box, height: box.top - box.bottom, center: { x: box.cx, z: box.cz } });
      this._writeWallMatrix(existing);
      return;
    }
    if (existing) this._dropWall(w.id);

    let entry;
    if (asDoor) {
      const pose = doorPose(w, this.grid, opts);
      const pivot = new THREE.Group();
      pivot.rotation.y = pose.angle;
      const mesh = new THREE.Mesh(this.boxGeometry, doorMat);
      mesh.castShadow = mesh.receiveShadow = true;
      this._fogShadow(mesh);
      const height = pose.top - pose.bottom;
      this._placeDoorLeaf(pivot, mesh, pose, height * cut);
      mesh.userData.wallId = w.id;
      mesh.userData.isDoor = true;
      pivot.add(mesh);
      this.wallGroup.add(pivot);
      const box = wallBox(w, this.grid, opts);
      entry = { data: w, object: pivot, mesh, height, cut, box, materialKey: key, center: { x: box.cx, z: box.cz }, door: { pivot, target: pose.angle } };
    } else if (isGlass) {
      // Invisible wall: a see-through panel so it still has volume in 3D.
      const box = wallBox(w, this.grid, { ...opts, thickness: this.options.wallThickness * 0.5 });
      const gkey = glassMaterialKey(w, { glassTexture: this.options.glassTexture });
      const mesh = new THREE.Mesh(this.boxGeometry, this._wallMaterial(gkey));
      mesh.castShadow = mesh.receiveShadow = true;
      this._fogShadow(mesh);
      const height = box.top - box.bottom;
      mesh.position.set(box.cx, box.bottom, box.cz);
      mesh.rotation.y = box.angle;
      mesh.scale.set(box.length, height * cut, box.thickness);
      mesh.renderOrder = 3;
      mesh.userData.wallId = w.id;
      this.wallGroup.add(mesh);
      entry = { data: w, object: mesh, mesh, height, cut, box, materialKey: gkey, center: { x: box.cx, z: box.cz } };
    } else if (isWindow) {
      // Window: solid below the sill and above the lintel, a glass pane in the opening.
      const box = wallBox(w, this.grid, { ...opts, thickness: this.options.wallThickness });
      const height = box.top - box.bottom;
      const sec = windowSections(0, height);
      const group = new THREE.Group();
      group.position.set(box.cx, box.bottom, box.cz);
      group.rotation.y = box.angle;
      const part = (s, mat, thick) => {
        const m = new THREE.Mesh(this.boxGeometry, mat);
        m.castShadow = !mat.transparent; // the frame casts a shadow, the glass does not
        if (m.castShadow) this._fogShadow(m);
        m.receiveShadow = true;
        m.position.y = s.bottom;
        m.scale.set(box.length + (thick === box.thickness ? box.thickness : 0), s.top - s.bottom, thick);
        m.userData.wallId = w.id;
        group.add(m);
        return m;
      };
      const solid = this._wallMaterial(key);
      const gkey = glassMaterialKey(w, { glassTexture: this.options.glassTexture });
      part(sec.lower, solid, box.thickness);
      part(sec.upper, solid, box.thickness);
      const pane = part(sec.glass, this._wallMaterial(gkey), box.thickness * 0.3);
      pane.renderOrder = 3;
      group.scale.y = cut;
      this.wallGroup.add(group);
      entry = {
        data: w, object: group, mesh: group, height, cut, box, materialKey: key, isWindow: true,
        center: { x: box.cx, z: box.cz }, applyCut: (c) => (group.scale.y = c),
      };
    } else {
      const box = wallBox(w, this.grid, { ...opts, thickness: this.options.wallThickness });
      const batch = this._ensureWallBatch(key, this._wallCount(key) + 1);
      const slot = batch.mesh.count++;
      batch.ids[slot] = w.id;
      entry = { data: w, instanced: true, batchKey: key, slot, box, height: box.top - box.bottom, cut, center: { x: box.cx, z: box.cz } };
      this.walls.set(w.id, entry);
      this._writeWallMatrix(entry);
      return;
    }
    entry.object.visible = this._levelVisible(w.levelIndex);
    this.walls.set(w.id, entry);
  }

  /**
   * Door leaf geometry. The leaf stops half a wall thickness short of each end (where the
   * neighbouring walls overlap) and hinges on its face, so it neither cuts into the wall when
   * closed nor sticks through it when it swings open: open, it rests flat against the wall end.
   */
  _placeDoorLeaf(pivot, mesh, pose, height) {
    const t = this.options.wallThickness, dt = t * 0.7;
    const len = Math.max(0.2, pose.length - t);
    const a = pose.closedAngle;
    const dx = Math.cos(a), dz = -Math.sin(a); // along the wall
    const nx = Math.sin(a), nz = Math.cos(a); // the leaf's local +Z when closed
    pivot.position.set(pose.hx + dx * (t / 2) - nx * (dt / 2), pose.bottom, pose.hz + dz * (t / 2) - nz * (dt / 2));
    mesh.scale.set(len, height, dt);
    mesh.position.set(len / 2, 0, dt / 2);
  }

  /** The wall was deleted from the scene. */
  removeWall(id) {
    this.allWalls.delete(id);
    this._dropWall(id);
  }

  /** Remove a wall's 3D object (it may come back on the next upsert). */
  _dropWall(id) {
    const w = this.walls.get(id);
    if (!w) return;
    this._indoor = null;
    this._capsDirty = true;
    this.walls.delete(id);
    if (!w.instanced) {
      w.object.removeFromParent();
      return;
    }
    // Swap-remove: move the last instance into the freed slot.
    const batch = this.wallBatches.get(w.batchKey);
    if (!batch) return;
    const mesh = batch.mesh;
    const last = mesh.count - 1;
    if (w.slot !== last) {
      mesh.getMatrixAt(last, _m);
      mesh.setMatrixAt(w.slot, _m);
      const movedId = batch.ids[last];
      batch.ids[w.slot] = movedId;
      const moved = this.walls.get(movedId);
      if (moved) moved.slot = w.slot;
    }
    batch.ids.length = last;
    mesh.count = last;
    mesh.instanceMatrix.needsUpdate = true;
  }

  _wallCount(key) {
    return this.wallBatches.get(key)?.mesh.count ?? 0;
  }

  /**
   * Material for a wall/door material key (see wallMaterialKey). "map" and "tex:" materials are
   * created on demand and shared by every wall using them.
   */
  _wallMaterial(key) {
    if (key === "flat") return this.materials.wall;
    if (key === "secretDoor") return this.materials.secretDoor;
    let mat = this.wallMaterials.get(key);
    if (mat) return mat;
    const door = key === "door" ? { mode: "fit", src: null } : parseDoorKey(key);
    const tex = parseTexKey(key);
    if (door) {
      if (door.mode === "fit") {
        // One image stretched over each door leaf (the box's own UVs), no world-space tiling.
        mat = this._fogged(new THREE.MeshLambertMaterial({ color: 0xffffff }), "dilate", { key: "door", ao: true });
        const src = door.src || "f3d:door/wood"; // the module's wooden door by default
        if (libraryEntry(src)?.alpha) {
          // See-through doors (iron gate): cut out, visible from both sides
          mat.alphaTest = 0.5;
          mat.side = THREE.DoubleSide;
        }
        this._loadWallTexture(key, mat, src, { repeat: false });
      } else {
        const uniforms = { ...this.wallUniforms, f3dTexP: { value: new THREE.Vector4(1, 1, 1, 1) } };
        mat = this._fogged(new THREE.MeshLambertMaterial({ color: 0xffffff }), "dilate",
          { key: "tex", pars: WALL_UV_PARS, uniforms, vertex: WALL_TEX_VERTEX, ao: true });
        if (libraryEntry(door.src)?.alpha) {
          mat.alphaTest = 0.5;
          mat.side = THREE.DoubleSide;
        }
        const scale = (this.options.wallTextureScale || 1) * librarySize(door.src);
        this._loadWallTexture(key, mat, door.src, { onImage: (aspect) => uniforms.f3dTexP.value.set(1 / (scale * aspect), 1 / scale, 1, 1) });
      }
    } else if (key === "map") {
      mat = this._fogged(new THREE.MeshLambertMaterial({ map: this.bgTexture, color: 0xd8d8d8 }), "dilate",
        { key: "map", pars: WALL_UV_PARS, uniforms: this.wallUniforms, vertex: WALL_MAP_VERTEX, ao: true });
    } else if (key === "glass" || key.startsWith("glass:")) {
      // See-through panels (invisible walls, window panes). A texture keeps its own alpha.
      const src = key.startsWith("glass:") ? key.slice(6) : null;
      mat = this._fogged(new THREE.MeshLambertMaterial({
        color: src ? 0xffffff : 0xbfe3ff, transparent: true, opacity: src ? 0.9 : 0.28,
        depthWrite: false, side: THREE.DoubleSide,
      }), "dilate", src ? { key: "tex", pars: WALL_UV_PARS, uniforms: this._texUniforms("repeat", this.options.wallTextureScale), vertex: WALL_TEX_VERTEX } : null);
      if (src) this._loadWallTexture(key, mat, src, { onImage: (aspect) => this._setTexP(mat, "repeat", this.options.wallTextureScale, aspect) });
    } else if (tex) {
      // a library texture brings its own size (squares per repeat); the scale setting multiplies it
      const scale = (tex.scale > 0 ? tex.scale : 1) * librarySize(tex.src);
      const uniforms = this._texUniforms(tex.fit, scale);
      mat = this._fogged(new THREE.MeshLambertMaterial({ color: 0xffffff }), "dilate",
        { key: "tex", pars: WALL_UV_PARS, uniforms, vertex: WALL_TEX_VERTEX, ao: true });
      mat.userData.texUniforms = uniforms;
      this._loadWallTexture(key, mat, tex.src, { onImage: (aspect) => this._setTexP(mat, tex.fit, scale, aspect, uniforms) });
    } else {
      return this.materials.wall;
    }
    this.wallMaterials.set(key, mat);
    return mat;
  }

  /** Per-material texture uniforms (shared map uniforms + this texture's tiling). */
  _texUniforms(fit, scale) {
    const u = { ...this.wallUniforms, f3dTexP: { value: new THREE.Vector4(1, 1, 0, 0) } };
    this._setTexP(null, fit, scale, 1, u);
    return u;
  }

  /** Tiling for an image of the given aspect (width / height): see WALL_TEX_VERTEX. */
  _setTexP(mat, fit, scale, aspect, uniforms = mat?.userData.texUniforms) {
    if (!uniforms) return;
    const a = aspect > 0 ? aspect : 1;
    if (fit === "height") {
      const h = this.options.wallHeight || 1.5;
      uniforms.f3dTexP.value.set(1 / (h * a), 1 / h, 1, 0);
    } else {
      const s = scale > 0 ? scale : 1;
      uniforms.f3dTexP.value.set(1 / (s * a), 1 / s, 0, 0);
    }
  }

  /** Load a texture into a cached wall/door material (tiling unless `repeat` is false). */
  _loadWallTexture(key, mat, src, { repeat = true, onImage = null } = {}) {
    let resolved = src;
    if (!isLibrarySrc(src)) {
      try {
        resolved = this.options.resolveSrc(src) ?? src;
      } catch {
        /* keep the raw path */
      }
    }
    this.loadTexture(resolved).then((tex) => {
      if (this.wallMaterials.get(key) !== mat) return;
      // Tiling needs repeat wrapping; clone so a texture shared with tokens/tiles keeps clamping.
      const t = tex.clone();
      t.wrapS = t.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
      t.needsUpdate = true;
      const img = t.image;
      onImage?.((img?.videoWidth || img?.width || 1) / (img?.videoHeight || img?.height || 1));
      mat.map = t;
      // Library textures come with relief (a normal map), lit by the 3D lights.
      const n = this.libraryNormals.get(resolved);
      if (n) {
        const nt = n.clone();
        nt.wrapS = nt.wrapT = t.wrapS;
        nt.needsUpdate = true;
        mat.userData.f3dNormal = nt; // kept so the quality preset can switch relief on and off
        if (this.quality.normalMaps) mat.normalMap = nt;
      }
      mat.needsUpdate = true;
    }).catch((e) => console.warn("foundry-3d-view | wall texture failed", src, e));
  }

  /** Change how walls look and rebuild them. */
  setWallStyle({ wallMode, wallTexture, doorTexture, wallTextureScale, wallTextureFit, doorTextureMode, windowTexture, glassTexture, invisibleWalls, windowOpenings, useLevelHeight } = {}) {
    if (wallTextureFit !== undefined) this.options.wallTextureFit = wallTextureFit === "height" ? "height" : "repeat";
    if (doorTextureMode !== undefined) this.options.doorTextureMode = doorTextureMode === "repeat" ? "repeat" : "fit";
    if (windowTexture !== undefined) this.options.windowTexture = windowTexture || "";
    if (glassTexture !== undefined) this.options.glassTexture = glassTexture || "";
    if (invisibleWalls !== undefined) this.options.invisibleWalls = invisibleWalls;
    if (windowOpenings !== undefined) this.options.windowOpenings = !!windowOpenings;
    if (useLevelHeight !== undefined) this.options.useLevelHeight = !!useLevelHeight;
    if (wallMode !== undefined) this.options.wallMode = wallMode;
    if (wallTexture !== undefined) this.options.wallTexture = wallTexture || "";
    if (doorTexture !== undefined) this.options.doorTexture = doorTexture || "";
    if (wallTextureScale !== undefined) this.options.wallTextureScale = Number(wallTextureScale) || 1;
    this.wallUniforms.f3dTile.value = 1 / (this.options.wallTextureScale || 1);
    const all = [...this.allWalls.values()];
    for (const w of all) this._dropWall(w.id);
    for (const w of all) this.upsertWall(w);
  }

  /** Material key a wall is drawn with (for tests/debugging). */
  wallMaterialKeyOf(id) {
    const w = this.walls.get(id);
    return w ? (w.instanced ? w.batchKey : w.materialKey) : null;
  }

  /** Make sure the InstancedMesh for a material key can hold `min` walls (grows by doubling). */
  _ensureWallBatch(key, min) {
    const cur = this.wallBatches.get(key);
    if (cur && cur.capacity >= min) return cur;
    const capacity = Math.max(64, min, (cur?.capacity ?? 0) * 2);
    const mesh = new THREE.InstancedMesh(this.wallGeometry, this._wallMaterial(key), capacity);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.castShadow = mesh.receiveShadow = true;
    this._fogShadow(mesh);
    mesh.name = "walls";
    mesh.userData.isWallBatch = true;
    mesh.count = 0;
    const batch = { mesh, capacity, ids: [], key };
    if (cur) {
      for (let i = 0; i < cur.mesh.count; i++) {
        cur.mesh.getMatrixAt(i, _m);
        mesh.setMatrixAt(i, _m);
      }
      mesh.count = cur.mesh.count;
      batch.ids = cur.ids;
      cur.mesh.removeFromParent();
      cur.mesh.dispose();
    }
    this.wallGroup.add(mesh);
    this.wallBatches.set(key, batch);
    return batch;
  }

  /** Write one wall's instance matrix (level visibility and cutaway included). */
  _writeWallMatrix(entry) {
    const b = entry.box;
    const show = this._levelVisible(entry.data.levelIndex);
    _p.set(b.cx, b.bottom, b.cz);
    _q.setFromAxisAngle(_up, b.angle);
    // Slight overlap at the ends hides cracks at corners.
    if (show) _s.set(b.length + b.thickness, entry.height * entry.cut, b.thickness);
    else _s.set(0, 0, 0);
    _m.compose(_p, _q, _s);
    const batch = this.wallBatches.get(entry.batchKey);
    batch.mesh.setMatrixAt(entry.slot, _m);
    batch.mesh.instanceMatrix.needsUpdate = true;
  }

  /** Is a wall currently drawn (level filter)? */
  isWallShown(id) {
    const w = this.walls.get(id);
    if (!w) return false;
    return w.instanced ? this._levelVisible(w.data.levelIndex) : w.object.visible;
  }

  /** Old boolean API: on = The Sims cutaway, off = walls up. */
  setCutaway(on) {
    this.setCutMode(on ? CUT_MODES.CUTAWAY : CUT_MODES.UP);
  }

  /** Walls "up", "cutaway" (front walls of each room sink, The Sims style) or "down". */
  setCutMode(mode) {
    this.options.cutMode = normalizeCutMode(mode);
    this._cutDirty = true; // re-decide on the next frame, without the hold time
    for (const [, w] of this.walls) w.cutChangedAt = -Infinity;
  }

  get cutMode() {
    return this.options.cutMode;
  }

  /**
   * Which walls the cutaway lowers right now. Calm by design:
   *  - nothing changes while the camera moves; walls are re-decided once it has been still for
   *    0.3 s (and twice a second after that, for moving tokens);
   *  - inner walls follow the focus room: the selected token's, else the active combatant's,
   *    else the last one (never the camera centre, so panning doesn't flip them);
   *  - only the tokens that matter (selected, the viewer's own, the active combatant) cut the
   *    walls hiding them, and a wall cut for a token keeps a margin before it rises again;
   *  - a wall that just changed holds its state for 1.5 s;
   *  - per-wall overrides ("always up" / "always cut") win.
   */
  _updateCutSet(dt) {
    updateCutSet(this, dt);
  }

  /**
   * Is this ground point under cover (inside an enclosed area, or under a roof tile)? Weather
   * only falls in the open. The map is rebuilt when the walls or tiles change.
   */
  isCoveredAt(wx, wz) {
    const g = this.grid;
    if (!g) return false;
    if (!this._cover || this._coverWalls !== this._wallsVersion || this._coverTiles !== this.tiles.size) {
      const raw = roomMap([...this.walls.values()].filter((w) => (w.data.levelIndex ?? 0) === 0).map((w) => w.data), g);
      const cover = Uint8Array.from(raw, (v) => (v > 0 ? 1 : 0));
      for (const [, t] of this.tiles) {
        if (!t.overhead || t.isModel) continue;
        for (let r = 0; r < g.rows; r++) {
          for (let c = 0; c < g.cols; c++) {
            if (cover[r * g.cols + c]) continue;
            if (tileContainsPoint(t.data, g.sceneX + (c + 0.5) * g.size, g.sceneY + (r + 0.5) * g.size)) cover[r * g.cols + c] = 1;
          }
        }
      }
      this._cover = cover;
      this._coverWalls = this._wallsVersion;
      this._coverTiles = this.tiles.size;
    }
    const p = worldToCanvas(g, wx, wz);
    const col = Math.floor((p.x - g.sceneX) / g.size), row = Math.floor((p.y - g.sceneY) / g.size);
    if (col < 0 || row < 0 || col >= g.cols || row >= g.rows) return false;
    return this._cover[row * g.cols + col] === 1;
  }

  /** Tokens whose walls the cutaway clears even when not selected (a player's own tokens). */
  setImportantTokens(ids) {
    this.importantTokens = new Set(ids ?? []);
  }

  /** Light caps on top of lowered walls (the cut edge, like The Sims). */
  _updateWallCaps() {
    const list = [];
    for (const [, w] of this.walls) {
      if (w.door || !w.box || w.cut > 0.97) continue;
      if (w.instanced ? !this._levelVisible(w.data.levelIndex) : !w.object.visible) continue;
      list.push(w);
    }
    if (!this.capMesh || this.capMesh.instanceMatrix.count < list.length) {
      const cap = Math.max(64, list.length * 2);
      this.capMesh?.removeFromParent();
      this.capMesh?.dispose();
      const mat = this.capMaterial ?? (this.capMaterial = this._fogged(new THREE.MeshLambertMaterial({ color: 0xe3d3b0 })));
      this.capMesh = new THREE.InstancedMesh(this.boxGeometry, mat, cap);
      this.capMesh.frustumCulled = false;
      this.capMesh.userData.isWallCap = true;
      this.wallGroup.add(this.capMesh);
    }
    list.forEach((w, i) => {
      const b = w.box;
      _p.set(b.cx, b.bottom + w.height * w.cut, b.cz);
      _q.setFromAxisAngle(_up, b.angle);
      _s.set(b.length + b.thickness, 0.035, b.thickness * 1.15); // same length as the wall: no tips through the next wall
      _m.compose(_p, _q, _s);
      this.capMesh.setMatrixAt(i, _m);
    });
    this.capMesh.count = list.length;
    this.capMesh.instanceMatrix.needsUpdate = true;
  }
}
