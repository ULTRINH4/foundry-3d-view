/**
 * What a click in the 3D view does in Foundry: movement range and moving a token (with its cost),
 * stepping with the keys, opening doors, measuring, and placing or turning 3D models.
 *
 * A part of the controller (foundry/controller.mjs): the controller is one class written in several
 * files, and these methods are copied onto it (see core/mixin.mjs). `this` is the controller.
 */
import { MODULE_ID, DOOR_STATE, WALL_DOOR } from "../core/constants.mjs";
import { wallData } from "../core/walls.mjs";
import { getHeight } from "../core/heights.mjs";
import { gridSquares, formatDistance, DIAGONALS } from "../core/scene-extras.mjs";
import { cellCenter } from "../core/coords.mjs";
import { MODEL_LIGHTS } from "../render/models.mjs";
import {
  reachable, attackRing, wallBlocker, diagonalCostFor, tokenAnchorCell, tokenPositionForCell, tokenCellKeys, remainingMove,
} from "../core/movement.mjs";
import { t } from "./controller-helpers.mjs";

export class ActionsPart {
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
}
