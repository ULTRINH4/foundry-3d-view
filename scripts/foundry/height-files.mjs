/**
 * The "Import" and "Export" buttons of the GM's height tool: the painted heights as a .json file on
 * the GM's computer. What the file holds and how it is read: scripts/core/height-file.mjs.
 */
import { heightMapsEqual, maxHeight } from "../core/heights.mjs";
import {
  HeightFileError, MAX_FILE_BYTES, fitHeightMap, heightFileName, readHeightFile, suggestFit, unitScale, writeHeightFile,
} from "../core/height-file.mjs";
import { pickFile, saveTextFile } from "../ui/files.mjs";

const esc = (v) => foundry.utils.escapeHTML?.(String(v)) ?? String(v);
/** A text with its values filled in, made safe to show: some come from the file. */
const t = (key, data = {}) => game.i18n.format(`F3D.HeightFile.${key}`, Object.fromEntries(Object.entries(data).map(([k, v]) => [k, esc(v)])));

/** How much a square of the scene measures. */
const measure = (scene) => ({ distance: Number(scene.grid.distance) || 1, units: scene.grid.units ?? "" });

/** Save a scene's heights. A flat scene gives a file too: a drawing to fill in. */
export function exportHeights(scene, map) {
  const file = heightFileName(scene.name);
  saveTextFile(file, writeHeightFile(map, { scene: scene.name, ...measure(scene) }));
  ui.notifications.info(t(maxHeight(map) > 0 ? "Saved" : "SavedFlat", { file }));
}

/**
 * Ask for a file and put its heights on the scene.
 * @param {Scene} scene
 * @param {object} view
 * @param {()=>object|null} view.getHeights  the scene's heights as they are now; null once the 3D
 *   view was closed or went to another scene, which it may do while the GM is choosing
 * @param {(map:object)=>void} view.apply
 */
export async function importHeights(scene, { getHeights, apply }) {
  const picked = await pickFile(".json,application/json");
  if (!picked) return;
  const file = picked.name;
  let read;
  try {
    if (picked.size > MAX_FILE_BYTES) throw new HeightFileError("big");
    read = readHeightFile(await picked.text());
  } catch (e) {
    const known = e instanceof HeightFileError;
    if (!known) console.warn("foundry-3d-view | height file could not be read", e);
    ui.notifications.error(known ? t(`Error.${e.code}`, { file, ...e.data }) : t("Error.unread", { file }));
    return;
  }

  const gone = () => ui.notifications.warn(t("SceneChanged"));
  const before = getHeights();
  if (!before) return gone();
  const grid = { cols: before.cols, rows: before.rows, ...measure(scene) };
  const sameSize = read.cols === grid.cols && read.rows === grid.rows;
  if (sameSize && heightMapsEqual(before, fitHeightMap(read, grid))) return ui.notifications.info(t("Same", { file }));
  const fit = sameSize && maxHeight(before) === 0 ? "keep" : await askFit(file, read, grid, { sameSize, replaces: maxHeight(before) > 0 });
  if (!fit) return;
  if (!getHeights()) return gone();

  apply(fitHeightMap(read, grid, fit));
  const converted = unitScale(read, grid) !== 1;
  const unit = ({ distance, units }) => `${distance} ${units}`.trim();
  ui.notifications.info([
    t("Applied", { file }),
    converted && t("Converted", { from: unit(read), to: unit(grid) }),
    read.negatives && t("Negatives", { count: read.negatives }),
  ].filter(Boolean).join(" "));
}

/**
 * What to do with a file of another size, and whether to replace what is painted.
 * @returns {Promise<"keep"|"stretch"|null>}  null: leave the scene as it is
 */
async function askFit(file, read, grid, { sameSize, replaces }) {
  const likely = sameSize ? "keep" : suggestFit(read, grid);
  const button = (fit, label, icon) => ({ action: fit, label, icon, default: fit === likely });
  const chosen = await foundry.applications.api.DialogV2.wait({
    window: { title: t("Title"), icon: "fa-solid fa-mountain" },
    position: { width: 540 },
    content: `<div>${[
      sameSize ? "" : `<p>${t("Size", { file, fileCols: read.cols, fileRows: read.rows, cols: grid.cols, rows: grid.rows })}</p>
        <ul>${["stretch", "keep"].map((fit) => `<li><strong>${t(`Fit.${fit}`)}</strong>: ${t(`FitHint.${fit}`)}</li>`).join("")}</ul>`,
      replaces ? `<p>${t("Replaces", { file })}</p>` : "",
    ].join("")}</div>`,
    buttons: [
      ...(sameSize
        ? [button("keep", t("Replace"), "fa-solid fa-check")]
        : [button("stretch", t("Fit.stretch"), "fa-solid fa-maximize"), button("keep", t("Fit.keep"), "fa-solid fa-table-cells")]),
      { action: "cancel", label: game.i18n.localize("Cancel"), icon: "fa-solid fa-xmark" },
    ],
    rejectClose: false,
  });
  return chosen === "cancel" ? null : chosen;
}
