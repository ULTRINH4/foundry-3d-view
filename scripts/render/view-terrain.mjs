/**
 * The ground of the 3D view: the terrain mesh with per-square heights, the grid lines, the floors
 * of upper levels, which levels are shown, and the floor texture of scenes without a map.
 *
 * A part of View3D (render/view3d.mjs): the view is one class written in several files, and these
 * methods are copied onto it (see render/view-mixin.mjs). `this` is the view.
 */
import * as THREE from "../../vendor/three/three.module.js";
import { canvasToWorld, unitsToWorldY } from "../core/coords.mjs";
import { heightMapsEqual, normalizeHeightMap, getHeight } from "../core/heights.mjs";
import { buildTerrainArrays, buildGridLines } from "../core/terrain.mjs";
import { floorRepeat, floorSize } from "../core/library.mjs";
import { levelFloorY } from "../core/scene-extras.mjs";

export class TerrainPart {
  _buildTerrain() {
    if (this.terrainMesh) {
      this.terrainMesh.removeFromParent();
      this.terrainMesh.geometry.dispose();
    }
    if (this.gridLines) {
      this.gridLines.removeFromParent();
      this.gridLines.geometry.dispose();
      this.gridLines = null;
    }
    const arr = buildTerrainArrays(this.heights, this.grid, this.model.background ?? {
      x: this.grid.sceneX, y: this.grid.sceneY, width: this.grid.sceneWidth, height: this.grid.sceneHeight,
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(arr.positions, 3));
    geo.setAttribute("normal", new THREE.BufferAttribute(arr.normals, 3));
    geo.setAttribute("uv", new THREE.BufferAttribute(arr.uvs, 2));
    geo.setIndex(new THREE.BufferAttribute(arr.indices, 1));
    for (const gr of arr.groups) geo.addGroup(gr.start, gr.count, gr.materialIndex);
    geo.computeBoundingSphere();
    this.terrainMesh = new THREE.Mesh(geo, this.terrainMaterials);
    this.terrainMesh.receiveShadow = true;
    this.terrainMesh.name = "terrain";
    this._shadowKey = null; // new scene bounds: place the shadow map again
    this.world.add(this.terrainMesh);

    if (this.options.showGrid) {
      const lg = new THREE.BufferGeometry();
      lg.setAttribute("position", new THREE.BufferAttribute(buildGridLines(this.heights, this.grid), 3));
      this.gridLines = new THREE.LineSegments(lg, this.materials.gridLine);
      this.world.add(this.gridLines);
    }
  }

  /** Upper levels (index >= 1) are flat floors textured with the level's background. */
  async _buildLevelFloors(levels) {
    const g = this.grid;
    for (let i = 1; i < levels.length; i++) {
      const lv = levels[i];
      const src = lv.background?.src;
      const tex = src ? await this.loadTexture(src).catch(() => null) : null;
      if (!tex) continue;
      const mat = this._fogged(new THREE.MeshLambertMaterial({ map: tex, transparent: true, alphaTest: 0.5 }), "strict");
      const mesh = new THREE.Mesh(this.planeGeometry, mat);
      mesh.receiveShadow = true;
      const bg = lv.background;
      const c = canvasToWorld(g, (bg.x ?? g.sceneX) + (bg.width ?? g.sceneWidth) / 2, (bg.y ?? g.sceneY) + (bg.height ?? g.sceneHeight) / 2);
      mesh.position.set(c.x, levelFloorY(lv, g), c.z);
      mesh.scale.set((bg.width ?? g.sceneWidth) / g.size, 1, (bg.height ?? g.sceneHeight) / g.size);
      mesh.userData.levelIndex = i;
      mesh.name = "levelFloor";
      this.world.add(mesh);
      this.levelFloors.push({ index: i, mesh });
    }
    this._applyLevelCutoff();
  }

  /** Replace terrain heights; walls, tokens and tiles are re-seated. */
  setHeights(heights) {
    if (!this.grid) return;
    const next = normalizeHeightMap(heights, this.grid.cols, this.grid.rows);
    if (heightMapsEqual(next, this.heights)) return;
    this.heights = next;
    this._buildTerrain();
    // Snapshot first: upsertWall re-inserts keys, which a live Map iterator would visit forever.
    for (const w of [...this.allWalls.values()]) this.upsertWall(w);
    for (const [, t] of this.tokens) this._placeToken(t, false);
    for (const t of [...this.tiles.values()].map((e) => e.data)) this.upsertTile(t);
  }

  getHeights() {
    return this.heights;
  }

  /** Terrain height (world Y) of a canvas point on the base level. */
  terrainYAt(px, py) {
    const g = this.grid;
    const col = Math.floor((px - g.sceneX) / g.size);
    const row = Math.floor((py - g.sceneY) / g.size);
    return unitsToWorldY(g, getHeight(this.heights, col, row));
  }

  /** Show only levels with index <= `index` (Infinity = all). */
  setLevelCutoff(index) {
    this.levelCutoff = index ?? Infinity;
    this._applyLevelCutoff();
  }

  _levelVisible(i) {
    return (i ?? 0) <= this.levelCutoff;
  }

  _applyLevelCutoff() {
    for (const f of this.levelFloors) f.mesh.visible = this._levelVisible(f.index);
    for (const [, w] of this.walls) {
      if (w.instanced) this._writeWallMatrix(w);
      else w.object.visible = this._levelVisible(w.data.levelIndex);
    }
    for (const [, t] of this.tiles) t.levelHidden = !this._levelVisible(t.data.levelIndex);
    for (const [, t] of this.tokens) t.levelHidden = !this._levelVisible(t.data.levelIndex);
    for (const [, t] of this.tokens) this._applyTokenVisible(t);
  }

  /**
   * Floor texture (a library "f3d:floor/..." or any image path), tiled over the ground. Only used
   * when the scene has no background image: a map always wins. Null goes back to the plain ground.
   */
  async setFloorTexture(src) {
    this.options.floorTexture = src || null;
    if (!this.terrainMaterials || this.bgTexture) return false;
    const want = this.options.floorTexture;
    let tex = null, normal = null;
    if (want) {
      const base = await this.loadTexture(want).catch((e) => {
        console.warn("foundry-3d-view | floor texture failed", want, e);
        return null;
      });
      if (this._disposed || this.options.floorTexture !== want || !this.terrainMaterials) return false;
      if (base) {
        const g = this.grid;
        const rep = floorRepeat(g.sceneWidth, g.sceneHeight, g.size, floorSize(want));
        tex = base.clone();
        tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
        tex.repeat.set(rep.x, rep.y);
        tex.needsUpdate = true;
        // relief of a library floor, tiled like the picture (the ground only: cliffs stay smooth)
        const n = this.libraryNormals.get(want);
        if (n) {
          normal = n.clone();
          normal.wrapS = normal.wrapT = THREE.RepeatWrapping;
          normal.repeat.set(rep.x, rep.y);
          normal.needsUpdate = true;
        }
      }
    }
    this._floorTexture?.dispose();
    this._floorTexture = tex;
    this._floorNormal?.dispose();
    this._floorNormal = normal;
    const [top, side] = this.terrainMaterials;
    top.userData.f3dNormal = normal;
    top.normalMap = normal && this.quality.normalMaps ? normal : null;
    top.map = side.map = tex;
    top.color.set(tex ? 0xffffff : 0x556b2f);
    side.color.set(tex ? 0x9a9a9a : 0x3b4a20);
    top.needsUpdate = side.needsUpdate = true;
    return !!tex;
  }
}
