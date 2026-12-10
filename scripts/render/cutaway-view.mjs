/**
 * The cutaway's decision for a View3D: which walls are lowered right now. Split from view3d.mjs;
 * the geometry tests are pure (core/cutaway.mjs), this part reads the view's walls, tokens and
 * camera and keeps the timing state on the view (_camKey, _cutCheck, _indoor, _lastFocus, _cutSet).
 */
import { worldToCanvas } from "../core/coords.mjs";
import { roomMap, wallCutDecision, occludingWalls, realRooms, holdCuts } from "../core/cutaway.mjs";

/**
 * Calm by design:
 *  - nothing changes while the camera moves; walls are re-decided once it has been still for
 *    0.3 s (and twice a second after that, for moving tokens);
 *  - inner walls follow the focus room: the selected token's, else the active combatant's,
 *    else the last one (never the camera centre, so panning doesn't flip them);
 *  - only the tokens that matter (selected, the viewer's own, the active combatant) cut the
 *    walls hiding them, and a wall cut for a token keeps a margin before it rises again;
 *  - a wall that just changed holds its state for 1.5 s;
 *  - per-wall overrides ("always up" / "always cut") win.
 * @param {import("./view3d.mjs").View3D} view
 * @param {number} dt  seconds since the last frame
 */
export function updateCutSet(view, dt) {
  // Real time: holds and the settle delay must not stretch when the frame rate is low.
  const now = view._clock ?? 0;
  const cam = view.camera.position, tgt = view.controls.target;
  // 0.1 precision: the orbit damping's last tiny drift doesn't count as moving
  const key = [cam.x, cam.y, cam.z, tgt.x, tgt.z, view.camera.zoom ?? 1].map((v) => v.toFixed(1)).join(",");
  if (key !== view._camKey) {
    view._camKey = key;
    view._camMovedAt = now;
  }
  view._cutCheck = (view._cutCheck ?? Infinity) + dt;
  const force = !view._cutSet || !view._indoor || view._cutDirty;
  if (!force) {
    if (now - (view._camMovedAt ?? -Infinity) < 0.3) return; // the camera is moving: keep the walls as they are
    if (view._cutCheck < 0.5 && view._cutDoneKey === key) return;
  }
  view._cutCheck = 0;
  view._cutDoneKey = key;
  view._cutDirty = false;
  if (!view._indoor) {
    // Rooms per level, from every drawn wall (doors included, open or not).
    const byLevel = new Map();
    for (const [, w] of view.walls) {
      const lv = w.data.levelIndex ?? 0;
      if (!byLevel.has(lv)) byLevel.set(lv, []);
      byLevel.get(lv).push(w.data);
    }
    view._indoor = new Map([...byLevel].map(([lv, list]) => [lv, roomMap(list, view.grid)]));
    view._lastFocus = null;
  }
  const g = view.grid;
  // Rooms that count: a block of solid rock enclosed by walls has no door and nobody in it, so
  // it is treated as outdoors (its walls behave like back walls). Rooms with a door on their
  // edge or a token inside are real. With no such room at all, every enclosed area counts.
  const roomsByLevel = new Map();
  for (const [lv, raw] of view._indoor) {
    const doors = [], points = [];
    for (const [, w] of view.walls) if (w.data.door > 0 && (w.data.levelIndex ?? 0) === lv) doors.push(w.data.c);
    for (const [, t] of view.tokens) if ((t.data.levelIndex ?? 0) === lv) points.push(worldToCanvas(g, t.group.position.x, t.group.position.z));
    roomsByLevel.set(lv, realRooms(raw, g, doors, points));
  }
  // An orthographic (tactics) camera looks along one direction: decide from a point far along
  // it, so panning doesn't change which side of a wall faces the camera.
  const eye = view.camera.isOrthographicCamera
    ? tgt.clone().add(cam.clone().sub(tgt).normalize().multiplyScalar(500))
    : cam;
  const camCanvas = worldToCanvas(g, eye.x, eye.z);
  const roomAtToken = (t, rooms) => {
    const p = worldToCanvas(g, t.group.position.x, t.group.position.z);
    const col = Math.floor((p.x - g.sceneX) / g.size), row = Math.floor((p.y - g.sceneY) / g.size);
    return col >= 0 && row >= 0 && col < g.cols && row < g.rows ? rooms[row * g.cols + col] : 0;
  };
  // Focus: selected tokens, else the active combatant, else keep the last focus.
  let focusTokens = [...view.tokens.values()].filter((t) => t.ring.visible && t.group.visible);
  if (!focusTokens.length && view.activeTokenId) {
    const a = view.tokens.get(view.activeTokenId);
    if (a?.group.visible) focusTokens = [a];
  }
  let focusByLevel = view._lastFocus ?? new Map();
  if (focusTokens.length) {
    focusByLevel = new Map();
    for (const [lv, rooms] of roomsByLevel) {
      const set = new Set();
      for (const t of focusTokens) {
        const r = roomAtToken(t, rooms);
        if (r > 0) set.add(r);
      }
      focusByLevel.set(lv, set);
    }
    view._lastFocus = focusByLevel;
  }
  const prev = view._cutSet ?? new Set();
  const want = new Set();
  const segs = [];
  for (const [id, w] of view.walls) {
    if (!view._levelVisible(w.data.levelIndex)) continue;
    const override = w.data.cutOverride;
    if (override === "down") want.add(id);
    if (override) continue;
    const rooms = roomsByLevel.get(w.data.levelIndex ?? 0);
    const d = rooms ? wallCutDecision(w.data.c, camCanvas, rooms, g, { focusRooms: focusByLevel.get(w.data.levelIndex ?? 0) ?? new Set() }) : false;
    if (d === true || (d === null && prev.has(id))) want.add(id);
    if (w.box) {
      // A wall already cut for a token keeps a margin (longer, taller) before it rises again.
      const m = prev.has(id) ? 0.35 : 0;
      const hx = (Math.cos(w.box.angle) * (w.box.length / 2 + m)), hz = (-Math.sin(w.box.angle) * (w.box.length / 2 + m));
      segs.push({ id, ax: w.box.cx - hx, az: w.box.cz - hz, bx: w.box.cx + hx, bz: w.box.cz + hz, top: w.box.top + (m ? 0.3 : 0) });
    }
  }
  // Walls hiding a token that matters (selected, the viewer's own, the active combatant).
  const pts = [];
  for (const [id, t] of view.tokens) {
    if (!t.group.visible) continue;
    if (!(t.ring.visible || id === view.activeTokenId || view.importantTokens?.has(id))) continue;
    pts.push({ x: t.group.position.x, y: t.group.position.y + 0.45, z: t.group.position.z });
  }
  for (const id of occludingWalls(segs, pts, eye)) want.add(id);
  // A wall that just changed holds its state for a moment.
  const held = holdCuts(prev, want,
    [...view.walls].map(([id, w]) => ({ id, pinned: !!w.data.cutOverride, changedAt: w.cutChangedAt })), now);
  for (const id of held.changed) view.walls.get(id).cutChangedAt = now;
  const next = held.next;
  view._cutSet = next;
}
