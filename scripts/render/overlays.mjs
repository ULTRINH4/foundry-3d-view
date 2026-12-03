/**
 * Play overlays in the 3D view, mirroring Foundry's own: measured templates (spell areas) on the
 * ground, pings, target reticles, and token nameplates with resource bars.
 */
import * as THREE from "../../vendor/three/three.module.js";
import { canvasToWorld } from "../core/coords.mjs";

export class PlayOverlays {
  /** @param {import("./view3d.mjs").View3D} view */
  constructor(view) {
    this.view = view;
    this.group = new THREE.Group();
    this.group.name = "play-overlays";
    view.scene.add(this.group);
    this.templates = new Map(); // id -> { group }
    this.pings = []; // { mesh, beam, age }
    this.targets = new Map(); // tokenId -> mesh (child of the token group)
    this.labels = new Map(); // tokenId -> { sprite, key }
  }

  /* --- measured templates ------------------------------------------------------------------ */

  /**
   * @param {{id:string, points:{x:number,y:number}[], fillColor:string, borderColor:string, x:number, y:number}} t
   *   points in canvas px (see core/templates.mjs)
   */
  upsertTemplate(t) {
    this.removeTemplate(t.id);
    const v = this.view, g = v.grid;
    if (!g || !t.points?.length) return;
    const shape = new THREE.Shape();
    const w = t.points.map((p) => canvasToWorld(g, p.x, p.y));
    w.forEach((p, i) => (i ? shape.lineTo(p.x, p.z) : shape.moveTo(p.x, p.z)));
    shape.closePath();
    const geo = new THREE.ShapeGeometry(shape);
    geo.rotateX(Math.PI / 2); // shape (x, y) -> ground (x, z)
    // Lay it on the highest ground under its outline, so it isn't buried by raised terrain.
    let y = v.terrainYAt(t.x, t.y);
    for (const p of t.points) y = Math.max(y, v.terrainYAt(p.x, p.y));
    const group = new THREE.Group();
    const fill = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
      color: new THREE.Color(t.fillColor), transparent: true, opacity: 0.32, side: THREE.DoubleSide, depthWrite: false,
    }));
    const line = new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints(w.map((p) => new THREE.Vector3(p.x, 0, p.z))),
      new THREE.LineBasicMaterial({ color: new THREE.Color(t.fillColor).lerp(new THREE.Color(0xffffff), 0.35), transparent: true, opacity: 0.95 }),
    );
    group.add(fill, line);
    group.position.y = y + 0.05;
    group.renderOrder = 6;
    group.userData.templateId = t.id;
    this.group.add(group);
    this.templates.set(t.id, { group });
  }

  removeTemplate(id) {
    const e = this.templates.get(id);
    if (!e) return;
    e.group.removeFromParent();
    e.group.traverse((o) => {
      o.geometry?.dispose();
      o.material?.dispose();
    });
    this.templates.delete(id);
  }

  clearTemplates() {
    for (const id of [...this.templates.keys()]) this.removeTemplate(id);
  }

  /* --- pings --------------------------------------------------------------------------------- */

  /** A ping at a canvas point: expanding rings on the ground and a short beam. */
  ping(x, y, color = "#ffcc33") {
    const v = this.view, g = v.grid;
    if (!g) return;
    const w = canvasToWorld(g, x, y);
    const c = new THREE.Color(color);
    const ringGeo = new THREE.RingGeometry(0.42, 0.5, 40);
    ringGeo.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 1, side: THREE.DoubleSide, depthTest: false, depthWrite: false }));
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 3, 8), new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.85, depthWrite: false }));
    beam.position.y = 1.5;
    const group = new THREE.Group();
    group.add(mesh, beam);
    group.position.set(w.x, v.terrainYAt(x, y) + 0.06, w.z);
    group.renderOrder = 9;
    this.group.add(group);
    this.pings.push({ group, mesh, beam, age: 0 });
  }

  /* --- targets ------------------------------------------------------------------------------- */

  /** Reticle under a targeted token, in the targeting user's colour (empty list clears it). */
  setTargets(tokenId, colors = []) {
    const entry = this.view.tokens.get(tokenId);
    const cur = this.targets.get(tokenId);
    if (!colors.length || !entry) {
      if (cur) {
        cur.removeFromParent();
        cur.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
        this.targets.delete(tokenId);
      }
      return;
    }
    if (cur?.userData.color === colors[0] && cur.parent === entry.group) return;
    if (cur) this.setTargets(tokenId, []);
    const color = new THREE.Color(colors[0]);
    const mat = new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, transparent: true, opacity: 0.95, depthWrite: false });
    const g = new THREE.Group();
    const ring = new THREE.RingGeometry(0.56, 0.62, 40);
    ring.rotateX(-Math.PI / 2);
    g.add(new THREE.Mesh(ring, mat));
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      const tri = new THREE.Mesh(new THREE.CircleGeometry(0.12, 3), mat);
      tri.rotation.x = -Math.PI / 2;
      tri.rotation.z = -a + Math.PI; // point inwards
      tri.position.set(Math.cos(a) * 0.7, 0, Math.sin(a) * 0.7);
      g.add(tri);
    }
    g.userData.color = colors[0];
    g.userData.isTarget = true;
    entry.group.add(g);
    this.targets.set(tokenId, g);
  }

  /* --- nameplates and bars ------------------------------------------------------------------- */

  /**
   * Name and resource bars over a token (null hides it).
   * @param {{name?:string|null, bars?:({pct:number,color:string}|null)[]}|null} label
   */
  setLabel(tokenId, label) {
    const entry = this.view.tokens.get(tokenId);
    const cur = this.labels.get(tokenId);
    const bars = (label?.bars ?? []).filter(Boolean);
    const key = label && (label.name || bars.length) ? JSON.stringify([label.name ?? "", bars]) : null;
    if (!key || !entry) {
      if (cur) {
        cur.sprite.removeFromParent();
        cur.sprite.material.map.dispose();
        cur.sprite.material.dispose();
        this.labels.delete(tokenId);
      }
      return;
    }
    if (cur?.key === key && cur.sprite.parent === entry.group) return;
    if (cur) this.setLabel(tokenId, null);
    const c = document.createElement("canvas");
    c.width = 320;
    c.height = 112;
    const g = c.getContext("2d");
    let y = 44;
    if (label.name) {
      g.font = "600 34px Signika, 'Segoe UI', sans-serif";
      g.textAlign = "center";
      g.lineWidth = 7;
      g.strokeStyle = "rgba(0,0,0,0.85)";
      g.fillStyle = "#ffffff";
      g.strokeText(label.name, 160, 36, 300);
      g.fillText(label.name, 160, 36, 300);
      y = 52;
    } else y = 20;
    for (const b of bars.slice(0, 2)) {
      g.fillStyle = "rgba(0,0,0,0.75)";
      g.fillRect(40, y, 240, 20);
      g.fillStyle = b.color;
      g.fillRect(43, y + 3, 234 * b.pct, 14);
      g.strokeStyle = "rgba(0,0,0,0.9)";
      g.lineWidth = 2;
      g.strokeRect(40, y, 240, 20);
      y += 26;
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false }));
    sprite.scale.set(1.6, 0.56, 1);
    sprite.renderOrder = 12;
    sprite.userData.isLabel = true;
    entry.group.add(sprite);
    this.labels.set(tokenId, { sprite, key });
  }

  /* --- per frame ----------------------------------------------------------------------------- */

  update(dt, time) {
    for (let i = this.pings.length - 1; i >= 0; i--) {
      const p = this.pings[i];
      p.age += dt;
      const t = (p.age % 0.9) / 0.9;
      p.mesh.scale.setScalar(0.4 + t * 2.4);
      p.mesh.material.opacity = (1 - t) * Math.max(0, 1 - p.age / 2.7);
      p.beam.material.opacity = 0.85 * Math.max(0, 1 - p.age / 2.7);
      if (p.age > 2.7) {
        p.group.removeFromParent();
        p.group.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
        this.pings.splice(i, 1);
      }
    }
    for (const [id, g] of this.targets) {
      const e = this.view.tokens.get(id);
      if (!e) continue;
      g.rotation.y = time * 0.9;
      g.position.y = (e.baseTop ?? 0.06) + 0.03;
      const r = Math.max(e.data.width, e.data.height);
      g.scale.setScalar(r * (1 + 0.04 * Math.sin(time * 5)));
    }
    for (const [id, l] of this.labels) {
      const e = this.view.tokens.get(id);
      if (!e) continue;
      l.sprite.position.y = (e.card.position.y ?? 0.06) + Math.abs(e.card.scale.y) + 0.34;
    }
  }

  /** The scene was rebuilt: token groups (and what hung on them) are gone. */
  reset() {
    this.clearTemplates();
    this.targets.clear();
    this.labels.clear();
  }

  destroy() {
    this.clearTemplates();
    for (const id of [...this.targets.keys()]) this.setTargets(id, []);
    for (const id of [...this.labels.keys()]) this.setLabel(id, null);
    for (const p of this.pings) p.group.removeFromParent();
    this.pings = [];
    this.group.removeFromParent();
  }
}
