/**
 * "The Sims"-style wall cutaway. Pure, so it can be unit-tested.
 *
 * 1. `indoorMap` finds the squares enclosed by walls (rooms): a flood fill from outside the
 *    scene; whatever it can't reach without crossing a wall is indoors. Every wall counts,
 *    doors too (open or not), so a room keeps its shape when a door opens.
 * 2. `wallCutDecision` cuts a wall when the square just behind it (on the side away from the
 *    camera) is indoors: the front walls of each room sink, the back walls stay up.
 * 3. `occludingWalls` also cuts walls standing between the camera and a token, for maps
 *    without closed rooms (caves, loose walls).
 */
import { segmentsIntersect } from "./heights.mjs";

export const CUT_MODES = Object.freeze({ UP: "up", CUTAWAY: "cutaway", DOWN: "down" });
export const CUT_MODE_LIST = [CUT_MODES.UP, CUT_MODES.CUTAWAY, CUT_MODES.DOWN];

/** Accept old boolean settings and unknown values. */
export function normalizeCutMode(v) {
  if (v === true) return CUT_MODES.CUTAWAY;
  if (v === false) return CUT_MODES.UP;
  return CUT_MODE_LIST.includes(v) ? v : CUT_MODES.CUTAWAY;
}

/**
 * Rooms: squares enclosed by walls, numbered by connected area (walls and doors separate them).
 * A flood fill from a ring around the scene marks the outdoors (0); every other connected area
 * gets its own id (1, 2, ...).
 * @param {{c:number[]}[]} walls   wall segments in canvas px
 * @param {object} grid            makeGrid() result
 * @returns {Int32Array}            room id per square (0 = outdoors), index row * cols + col
 */
export function roomMap(walls, grid) {
  const { cols, rows, size, sceneX, sceneY } = grid;
  // Work on a grid with a one-square ring around the scene: the ring is "outside".
  const W = cols + 2, H = rows + 2;
  const cx = (c) => sceneX + (c - 0.5) * size; // ring index -> canvas center
  const cy = (r) => sceneY + (r - 0.5) * size;
  // Bucket walls by the ring cells their bounding box touches, so each step tests a few walls.
  const buckets = new Map();
  const segs = walls.map((w) => w.c).filter((c) => Array.isArray(c) && c.length >= 4);
  segs.forEach((s, i) => {
    const c0 = Math.floor((Math.min(s[0], s[2]) - sceneX) / size) + 1, c1 = Math.floor((Math.max(s[0], s[2]) - sceneX) / size) + 1;
    const r0 = Math.floor((Math.min(s[1], s[3]) - sceneY) / size) + 1, r1 = Math.floor((Math.max(s[1], s[3]) - sceneY) / size) + 1;
    for (let r = Math.max(0, r0 - 1); r <= Math.min(H - 1, r1 + 1); r++) {
      for (let c = Math.max(0, c0 - 1); c <= Math.min(W - 1, c1 + 1); c++) {
        const k = r * W + c;
        let b = buckets.get(k);
        if (!b) buckets.set(k, (b = []));
        b.push(i);
      }
    }
  });
  const blocked = (c1, r1, c2, r2) => {
    const b = buckets.get(r1 * W + c1);
    if (!b) return false;
    const ax = cx(c1), ay = cy(r1), bx = cx(c2), by = cy(r2);
    for (const i of b) {
      const s = segs[i];
      if (segmentsIntersect(ax, ay, bx, by, s[0], s[1], s[2], s[3])) return true;
    }
    return false;
  };
  const label = new Int32Array(W * H).fill(-1);
  const fill = (start, id) => {
    const stack = [start];
    label[start] = id;
    while (stack.length) {
      const k = stack.pop();
      const c = k % W, r = (k - c) / W;
      for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nc = c + dc, nr = r + dr;
        if (nc < 0 || nr < 0 || nc >= W || nr >= H) continue;
        const nk = nr * W + nc;
        if (label[nk] !== -1 || blocked(c, r, nc, nr)) continue;
        label[nk] = id;
        stack.push(nk);
      }
    }
  };
  fill(0, 0); // outdoors
  let next = 1;
  for (let k = 0; k < label.length; k++) if (label[k] === -1) fill(k, next++);
  // An area touching the scene's edge counts as outdoors too: maps often have walls drawn along
  // their border, which would otherwise turn the whole yard into one big "room".
  const edge = new Set([0]);
  for (let c = 1; c <= cols; c++) edge.add(label[1 * W + c]).add(label[rows * W + c]);
  for (let r = 1; r <= rows; r++) edge.add(label[r * W + 1]).add(label[r * W + cols]);
  const out = new Int32Array(cols * rows);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const v = label[(r + 1) * W + c + 1];
      out[r * cols + c] = edge.has(v) ? 0 : v;
    }
  }
  return out;
}

/** Indoor squares (1 = inside some room). */
export function indoorMap(walls, grid) {
  return Uint8Array.from(roomMap(walls, grid), (v) => (v > 0 ? 1 : 0));
}

/**
 * Should this wall be cut? `true`/`false`, or `null` when the camera looks along the wall
 * (edge-on: keep whatever it was, so walls don't flicker at the threshold).
 *
 * The square just behind the wall (away from the camera) decides:
 *  - outdoors behind it: a back wall, stays up;
 *  - a room behind and outdoors in front: an outer front wall, it sinks;
 *  - rooms on both sides (an inner wall): it sinks only in front of a room in `focusRooms` (the
 *    room being looked at), so the rest of the building keeps its inner walls.
 * @param {number[]} c          wall segment [x1, y1, x2, y2] (canvas px)
 * @param {{x:number,y:number}} cam  camera position on the ground (canvas px)
 * @param {Int32Array|Uint8Array} rooms  roomMap() (or indoorMap(): every inner wall then counts)
 * @param {object} grid
 * @param {{edgeOn?:number, focusRooms?:Set<number>|null}} [opts]  focusRooms null = every room
 */
export function wallCutDecision(c, cam, rooms, grid, opts = {}) {
  const { edgeOn = 0.15, focusRooms = null } = typeof opts === "number" ? { edgeOn: opts } : opts;
  const [ax, ay, bx, by] = c;
  const len = Math.hypot(bx - ax, by - ay);
  if (len < 1e-6) return false;
  const nx = -(by - ay) / len, ny = (bx - ax) / len;
  const steps = Math.max(1, Math.round(len / grid.size));
  const roomAt = (x, y) => {
    const col = Math.floor((x - grid.sceneX) / grid.size), row = Math.floor((y - grid.sceneY) / grid.size);
    if (col < 0 || row < 0 || col >= grid.cols || row >= grid.rows) return 0;
    return rooms[row * grid.cols + col];
  };
  let edge = 0;
  for (let i = 0; i < steps; i++) {
    const t = (i + 0.5) / steps;
    const px = ax + (bx - ax) * t, py = ay + (by - ay) * t;
    const tx = cam.x - px, ty = cam.y - py;
    const d = Math.hypot(tx, ty);
    if (d < 1e-6) continue;
    const dot = (nx * tx + ny * ty) / d;
    if (Math.abs(dot) < edgeOn) {
      edge++;
      continue;
    }
    // Half a square behind the wall (away from the camera) and half a square in front of it.
    const s = dot > 0 ? -1 : 1, h = grid.size * 0.5;
    const behind = roomAt(px + s * nx * h, py + s * ny * h);
    if (!behind) continue;
    const front = roomAt(px - s * nx * h, py - s * ny * h);
    if (!front) return true; // outer front wall
    if (!focusRooms || focusRooms.has(behind)) return true; // inner wall in front of the focus room
  }
  return edge === steps ? null : false;
}

/**
 * Walls standing between the camera and a token (world coordinates, y up).
 * @param {{id:string, ax:number, az:number, bx:number, bz:number, top:number}[]} walls
 * @param {{x:number, y:number, z:number}[]} points  token chests
 * @param {{x:number, y:number, z:number}} cam
 * @returns {Set<string>}
 */
export function occludingWalls(walls, points, cam) {
  const out = new Set();
  for (const p of points) {
    const minX = Math.min(p.x, cam.x), maxX = Math.max(p.x, cam.x);
    const minZ = Math.min(p.z, cam.z), maxZ = Math.max(p.z, cam.z);
    for (const w of walls) {
      if (out.has(w.id)) continue;
      if (Math.max(w.ax, w.bx) < minX || Math.min(w.ax, w.bx) > maxX || Math.max(w.az, w.bz) < minZ || Math.min(w.az, w.bz) > maxZ) continue;
      const s = segmentParam(p.x, p.z, cam.x, cam.z, w.ax, w.az, w.bx, w.bz);
      if (s === null || s <= 1e-4) continue;
      // Height of the line of sight where it crosses the wall.
      if (p.y + s * (cam.y - p.y) < w.top) out.add(w.id);
    }
  }
  return out;
}

/** Where segment P->Q crosses segment A->B, as a fraction along P->Q (null if it doesn't). */
function segmentParam(px, pz, qx, qz, ax, az, bx, bz) {
  const rx = qx - px, rz = qz - pz, sx = bx - ax, sz = bz - az;
  const den = rx * sz - rz * sx;
  if (Math.abs(den) < 1e-12) return null;
  const t = ((ax - px) * sz - (az - pz) * sx) / den;
  const u = ((ax - px) * rz - (az - pz) * rx) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : null;
}

/**
 * Rooms that count for the cutaway. A block of solid rock enclosed by walls has no door and
 * nobody in it, so it is treated as outdoors (its walls behave like back walls). Rooms with a door
 * on their edge or a token inside are real. With no such room at all, every enclosed area counts.
 * @param {Int32Array} raw       roomMap() result
 * @param {object} grid
 * @param {number[][]} doors     door segments [ax, ay, bx, by] (canvas px)
 * @param {{x:number,y:number}[]} points  token positions (canvas px)
 * @returns {Int32Array} raw itself, or a copy with the other rooms set to 0 (outdoors)
 */
export function realRooms(raw, grid, doors = [], points = []) {
  const g = grid;
  const real = new Set();
  const at = (x, y) => {
    const col = Math.floor((x - g.sceneX) / g.size), row = Math.floor((y - g.sceneY) / g.size);
    return col >= 0 && row >= 0 && col < g.cols && row < g.rows ? raw[row * g.cols + col] : 0;
  };
  for (const [ax, ay, bx, by] of doors) {
    const len = Math.hypot(bx - ax, by - ay) || 1;
    const nx = (-(by - ay) / len) * g.size * 0.5, ny = ((bx - ax) / len) * g.size * 0.5;
    const mx = (ax + bx) / 2, my = (ay + by) / 2;
    for (const side of [1, -1]) {
      const r = at(mx + side * nx, my + side * ny);
      if (r > 0) real.add(r);
    }
  }
  for (const p of points) {
    const r = at(p.x, p.y);
    if (r > 0) real.add(r);
  }
  return real.size ? Int32Array.from(raw, (v) => (real.has(v) ? v : 0)) : raw;
}

/**
 * A wall that just changed holds its state for a moment, so walls don't flap.
 * @param {Set<string>} prev   walls cut now
 * @param {Set<string>} want   walls that should be cut
 * @param {Iterable<{id:string, pinned:boolean, changedAt:number}>} walls
 * @param {number} now         seconds
 * @param {number} [hold]      seconds a wall keeps its state after changing
 * @returns {{next:Set<string>, changed:string[]}} the new cut set and the walls that changed now
 */
export function holdCuts(prev, want, walls, now, hold = 1.5) {
  const next = new Set(), changed = [];
  for (const w of walls) {
    const was = prev.has(w.id), will = want.has(w.id);
    if (was !== will && !w.pinned && now - (w.changedAt ?? -Infinity) < hold) {
      if (was) next.add(w.id);
      continue;
    }
    if (was !== will) changed.push(w.id);
    if (will) next.add(w.id);
  }
  return { next, changed };
}
