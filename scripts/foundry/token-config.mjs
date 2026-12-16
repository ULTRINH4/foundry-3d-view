/**
 * "Foundry 3D View" fields in the Token configuration sheet (token and prototype token):
 * a directional / animated sprite sheet used by the 3D view instead of the token image.
 * Stored in flags.foundry-3d-view.sheet = { src, directions, frames, fps }.
 */
import { MODULE_ID } from "../core/constants.mjs";
import { TOKEN_BASES, BASE_COLOR_MODES, BASE_HEIGHTS } from "../core/library.mjs";
import { MODEL_LIMITS } from "../core/character.mjs";
import { ART_SOURCES, chosenArt } from "../core/token-art.mjs";
import { MODEL_FLAGS, openModelPicker } from "./model-picker.mjs";

const P = `flags.${MODULE_ID}.sheet`;
const t = (k) => game.i18n.localize(k);
const esc = (v) => foundry.utils.escapeHTML?.(String(v ?? "")) ?? String(v ?? "");

const options = (list, value) => list.map(([v, l]) => `<option value="${v}"${(value ?? "") === v ? " selected" : ""}>${esc(l)}</option>`).join("");
const baseOptions = (value) => options([["", t("F3D.WallConfig.UseSetting")], ...TOKEN_BASES.map((k) => [k, t(`F3D.TokenBase.${k}`)])], value);
const colorOptions = (value) => options([["", t("F3D.WallConfig.UseSetting")], ...BASE_COLOR_MODES.map((k) => [k, t(`F3D.BaseColor.${k}`)])], value);
const heightOptions = (value) => options([["", t("F3D.WallConfig.UseSetting")], ...Object.keys(BASE_HEIGHTS).map((k) => [k, t(`F3D.BaseHeight.${k}`)])], value);
const artOptions = (value) => options([["", t("F3D.WallConfig.UseSetting")], ...ART_SOURCES.map((k) => [k, t(`F3D.TokenArt.${k}`)])], value);
const modelNumber = (key, flag, value) => {
  const l = MODEL_LIMITS[key];
  return `<input type="number" name="flags.${MODULE_ID}.${flag}" min="${l.min}" max="${l.max}" step="any" placeholder="${l.value}" value="${esc(value ?? "")}">`;
};
const filePicker = (name, value) => customElements.get("file-picker")
  ? `<file-picker name="${name}" type="any" value="${esc(value)}"></file-picker>`
  : `<input type="text" name="${name}" value="${esc(value)}" placeholder="bases/oak.png">`;

export function injectTokenConfig(app, html) {
  const root = html instanceof HTMLElement ? html : html?.[0];
  const doc = app.document ?? app.token ?? app.object;
  if (!root || !doc || root.querySelector(`[name="${P}.src"]`)) return;
  const sheet = foundry.utils.getProperty(doc, P) ?? doc.flags?.[MODULE_ID]?.sheet ?? {};
  const f3d = doc.flags?.[MODULE_ID] ?? {};
  const picker = customElements.get("file-picker")
    ? `<file-picker name="${P}.src" type="imagevideo" value="${esc(sheet.src)}"></file-picker>`
    : `<input type="text" name="${P}.src" value="${esc(sheet.src)}">`;
  const opt = (v) => `<option value="${v}" ${Number(sheet.directions ?? 1) === v ? "selected" : ""}>${v}</option>`;
  const fs = document.createElement("fieldset");
  fs.className = "f3d-token-sheet";
  fs.innerHTML = `
    <legend>${t("F3D.TokenConfig.Legend")}</legend>
    <div class="form-group"><label>${t("F3D.TokenConfig.Art")}</label>
      <div class="form-fields"><select name="flags.${MODULE_ID}.artSource">${artOptions(chosenArt(f3d))}</select></div>
      <p class="hint">${t("F3D.TokenConfig.ArtHint")}</p></div>
    <div class="form-group f3d-token-model"><label>${t("F3D.TokenConfig.Model")}</label>
      <div class="form-fields">${filePicker(`flags.${MODULE_ID}.modelSrc`, f3d.modelSrc ?? "")}</div>
      <p class="hint">${t("F3D.TokenConfig.ModelHint")}</p></div>
    <div class="form-group"><label>${t("F3D.TokenConfig.ModelFit")}</label>
      <div class="form-fields">${modelNumber("scale", "modelScale", f3d.modelScale)}${modelNumber("yaw", "modelYaw", f3d.modelYaw)}${modelNumber("y", "modelY", f3d.modelY)}
      <input type="hidden" name="flags.${MODULE_ID}.modelIdle" value="${esc(f3d.modelIdle ?? "")}"><input type="hidden" name="flags.${MODULE_ID}.modelWalk" value="${esc(f3d.modelWalk ?? "")}">
      <button type="button" class="f3d-model-open"><i class="fa-solid fa-person"></i> ${t("F3D.TokenConfig.ModelOpen")}</button></div></div>
    <p class="hint">${t("F3D.TokenConfig.Hint")}</p>
    <div class="form-group"><label>${t("F3D.TokenConfig.Sheet")}</label><div class="form-fields">${picker}</div></div>
    <div class="form-group"><label>${t("F3D.TokenConfig.Directions")}</label>
      <div class="form-fields"><select name="${P}.directions" data-dtype="Number">${opt(1)}${opt(4)}${opt(8)}</select></div></div>
    <div class="form-group"><label>${t("F3D.TokenConfig.Frames")}</label>
      <div class="form-fields"><input type="number" name="${P}.frames" min="1" step="1" value="${esc(sheet.frames ?? 1)}"></div></div>
    <div class="form-group"><label>${t("F3D.TokenConfig.Fps")}</label>
      <div class="form-fields"><input type="number" name="${P}.fps" min="0" step="1" value="${esc(sheet.fps ?? 8)}"></div></div>
    <div class="form-group"><label>${t("F3D.TokenConfig.MoveRange")}</label>
      <div class="form-fields"><input type="number" name="flags.${MODULE_ID}.moveRange" min="1" step="1" placeholder="${t("F3D.WallConfig.HeightDefault")}" value="${esc(doc.flags?.[MODULE_ID]?.moveRange ?? "")}"></div></div>
    <div class="form-group"><label>${t("F3D.TokenConfig.AttackRange")}</label>
      <div class="form-fields"><input type="number" name="flags.${MODULE_ID}.attackRange" min="0" step="1" placeholder="${t("F3D.WallConfig.HeightDefault")}" value="${esc(doc.flags?.[MODULE_ID]?.attackRange ?? "")}"></div></div>
    <div class="form-group"><label>${t("F3D.TokenConfig.Base")}</label>
      <div class="form-fields"><select name="flags.${MODULE_ID}.baseStyle">${baseOptions(f3d.baseStyle)}</select>
      <select name="flags.${MODULE_ID}.baseHeight">${heightOptions(f3d.baseHeight)}</select></div>
      <p class="hint">${t("F3D.TokenConfig.BaseHint")}</p></div>
    <div class="form-group"><label>${t("F3D.BasePicker.Color")}</label>
      <div class="form-fields"><select name="flags.${MODULE_ID}.baseColorMode">${colorOptions(f3d.baseColorMode)}</select>
      <input type="text" name="flags.${MODULE_ID}.baseColor" placeholder="#3d7dd8" value="${esc(f3d.baseColor ?? "")}"></div></div>
    <div class="form-group"><label>${t("F3D.TokenConfig.BaseFile")}</label>
      <div class="form-fields">${filePicker(`flags.${MODULE_ID}.baseSrc`, f3d.baseSrc ?? "")}</div>
      <p class="hint">${t("F3D.TokenConfig.BaseFileHint")}</p></div>`;
  // Prefer the Appearance tab (v13/v14 TokenConfig); otherwise the end of the form body.
  const tab = root.querySelector('.tab[data-tab="appearance"]') ?? root.querySelector(".tab.active") ?? root.querySelector("form") ?? root;
  tab.appendChild(fs);
  // The "3D model" window works on the sheet's fields: they are saved with the rest of the sheet.
  const field = (flag) => fs.querySelector(`[name="flags.${MODULE_ID}.${flag}"]`);
  fs.querySelector(".f3d-model-open").addEventListener("click", () => {
    openModelPicker(doc, Object.fromEntries(MODEL_FLAGS.map((k) => [k, field(k).value])), (flags) => {
      for (const [k, v] of Object.entries(flags)) {
        field(k).value = String(v);
        field(k).dispatchEvent(new Event("change", { bubbles: true }));
      }
    });
  });
}
