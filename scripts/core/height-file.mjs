/**
 * Painted heights as a .json file: what the GM's "Export" button writes and "Import" reads.
 *
 * The file is a drawing of the map, one row of squares per line, top row first, so it can be
 * changed in a text editor or written by another program:
 *   { "type": "foundry-3d-view/heights", "version": 1, "scene": "Keep", "cols": 3, "rows": 2,
 *     "distance": 5, "units": "ft",
 *     "heights": [
 *       [0, 0,  5],
 *       [0, 5, 10]
 *     ] }
 * Heights are in "units", the ones of the scene; "distance" is how many of them a square measures.
 * "scene", "cols" and "rows" are there for whoever opens the file: the size read is the drawing's.
 *
 * Also read: the drawing alone ([[0, 0, 5], [0, 5, 10]]), the map as the module stores it
 * ({ cols, rows, data }), and a whole scene exported by Foundry (its heights are in the flags).
 * Pure: no Foundry.
 */
import { MODULE_ID } from "./constants.mjs";
import { createHeightMap, getHeight, roundHeight } from "./heights.mjs";

export const HEIGHT_FILE_TYPE = `${MODULE_ID}/heights`;
export const HEIGHT_FILE_VERSION = 1;

/** More bytes than this is not a height file (nor a scene with one): not worth opening. */
export const MAX_FILE_BYTES = 50 * 1024 * 1024;

/** A square higher than this is a mistake in the file, and would hide the rest of the map. */
const MAX_HEIGHT = 1e5;

/** Why a file cannot be used: `code` names the text (F3D.HeightFile.Error.<code>), `data` fills it in. */
export class HeightFileError extends Error {
  constructor(code, data = {}) {
    super(`height file: ${code} ${JSON.stringify(data)}`);
    this.name = "HeightFileError";
    this.code = code;
    this.data = data;
  }
}

/**
 * The file's text.
 * @param {{cols:number, rows:number, data:number[]}} map
 * @param {{scene?:string, distance?:number, units?:string}} [about]
 */
export function writeHeightFile(map, { scene = "", distance = 1, units = "" } = {}) {
  const head = { type: HEIGHT_FILE_TYPE, version: HEIGHT_FILE_VERSION, scene, cols: map.cols, rows: map.rows, distance, units };
  const numbers = map.data.map((v) => String(roundHeight(v || 0)));
  const width = numbers.reduce((w, n) => Math.max(w, n.length), 1); // columns in line, so the map can be seen
  const lines = [];
  for (let r = 0; r < map.rows; r++) {
    lines.push(`    [${numbers.slice(r * map.cols, (r + 1) * map.cols).map((n) => n.padStart(width)).join(", ")}]`);
  }
  return `{\n${Object.entries(head).map(([k, v]) => `  "${k}": ${JSON.stringify(v)},\n`).join("")}  "heights": [\n${lines.join(",\n")}\n  ]\n}\n`;
}

/**
 * Read a file's text.
 * @returns {{cols:number, rows:number, data:number[], distance:number|null, units:string, negatives:number}}
 *   negatives: squares below 0 in the file (the ground starts at 0: they are read as 0)
 * @throws {HeightFileError}
 */
export function readHeightFile(text) {
  let json;
  try {
    json = JSON.parse(text);
  } catch (e) {
    throw new HeightFileError("json", { detail: e.message }); // the browser says what it tripped on
  }
  const { heights, distance, units } = findHeights(json);
  const { cols, rows, data } = Array.isArray(heights) ? fromDrawing(heights) : fromStored(heights);
  let negatives = 0;
  return {
    cols,
    rows,
    data: data.map((v, i) => {
      const h = toHeight(v);
      if (!(Math.abs(h) <= MAX_HEIGHT)) {
        throw new HeightFileError("value", { row: Math.floor(i / cols) + 1, col: (i % cols) + 1, value: JSON.stringify(v).slice(0, 40) });
      }
      if (h < 0) negatives++;
      return Math.max(0, roundHeight(h));
    }),
    distance: Number(distance) > 0 ? Number(distance) : null,
    units: typeof units === "string" ? units.trim() : "",
    negatives,
  };
}

/** Where each kind of file keeps its heights (the kinds are listed at the top). */
function findHeights(json) {
  if (Array.isArray(json)) return { heights: json };
  const inScene = json?.flags?.[MODULE_ID]?.heights;
  if (inScene) return { heights: inScene, distance: json.grid?.distance, units: json.grid?.units };
  if (json?.type === HEIGHT_FILE_TYPE && json.version > HEIGHT_FILE_VERSION) throw new HeightFileError("newer");
  if (json?.heights) return { heights: json.heights, distance: json.distance, units: json.units };
  if (json?.data) return { heights: json };
  throw new HeightFileError("none");
}

function fromDrawing(drawing) {
  const cols = Array.isArray(drawing[0]) ? drawing[0].length : 0;
  if (!cols) throw new HeightFileError("none");
  drawing.forEach((line, r) => {
    const found = Array.isArray(line) ? line.length : 0;
    if (found !== cols) throw new HeightFileError("row", { row: r + 1, found, expected: cols });
  });
  return { cols, rows: drawing.length, data: drawing.flat() };
}

function fromStored({ cols, rows, data }) {
  if (!Array.isArray(data) || !(Number.isInteger(cols) && cols > 0) || !(Number.isInteger(rows) && rows > 0)) throw new HeightFileError("none");
  if (data.length !== cols * rows) throw new HeightFileError("size", { cols, rows, expected: cols * rows, found: data.length });
  return { cols, rows, data };
}

/** A square left empty is flat ground; numbers written as text are what a spreadsheet gives. */
function toHeight(v) {
  if (v === null || v === "") return 0;
  return typeof v === "number" || typeof v === "string" ? Number(v) : NaN;
}

/**
 * How much the file's heights are multiplied by on this scene. The same unit stays as it is; from
 * one unit to another (a 5 ft map on a 1.5 m scene) two squares high stays two squares high.
 */
export function unitScale(file, grid) {
  const plain = (u) => String(u ?? "").trim().toLowerCase();
  if (!(file.distance > 0) || !(grid.distance > 0) || plain(file.units) === plain(grid.units)) return 1;
  return grid.distance / file.distance;
}

/**
 * The file's heights on a scene.
 * @param {object} file  what readHeightFile() gave
 * @param {{cols:number, rows:number, distance:number, units:string}} grid  the scene's
 * @param {"keep"|"stretch"} [fit]  for a file of another size. keep: square by square from the top
 *   left corner (what does not fit is left out, the rest of the scene stays flat); stretch: the
 *   file's map covers the whole scene
 */
export function fitHeightMap(file, grid, fit = "keep") {
  const k = unitScale(file, grid);
  const out = createHeightMap(grid.cols, grid.rows);
  const from = (i, there, here) => (fit === "stretch" ? Math.floor(((i + 0.5) * there) / here) : i);
  for (let row = 0; row < grid.rows; row++) {
    for (let col = 0; col < grid.cols; col++) {
      out.data[row * grid.cols + col] = roundHeight(getHeight(file, from(col, file.cols, grid.cols), from(row, file.rows, grid.rows)) * k);
    }
  }
  return out;
}

/**
 * The likelier choice for a file of another size: "stretch" for the same map on a finer or coarser
 * grid (same proportions, a good deal bigger or smaller), "keep" for a map that gained or lost a
 * few squares at its edges.
 */
export function suggestFit(file, grid) {
  const x = grid.cols / file.cols, y = grid.rows / file.rows;
  return Math.abs(x / y - 1) < 0.06 && Math.abs(x - 1) > 0.15 ? "stretch" : "keep";
}

/** File name for a scene's heights: "Keep of the Dragon" -> keep-of-the-dragon-heights.json */
export function heightFileName(scene) {
  const name = String(scene ?? "")
    .normalize("NFD").replace(/[̀-ͯ]/g, "").normalize("NFC") // ã -> a
    .toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, "-").slice(0, 60).replace(/^-|-$/g, "");
  return `${name || "scene"}-heights.json`;
}
