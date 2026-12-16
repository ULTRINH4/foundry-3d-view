/**
 * "Configure 3D View": one window with tabs instead of a long flat list in Foundry's module
 * settings. Every setting is still a normal Foundry setting (registered in main.mjs with
 * config: false); this window renders them from their own definitions and saves what changed.
 */
import { MODULE_ID } from "../core/constants.mjs";
import { libraryButton } from "./library-picker.mjs";
import { createDemoScene } from "./demo-scene.mjs";
import { copyDiagnostics } from "./diagnostics.mjs";
import { guideUrl } from "../core/help.mjs";

const t = (k) => game.i18n.localize(k);
const esc = (v) => foundry.utils.escapeHTML?.(String(v ?? "")) ?? String(v ?? "");

/** Which settings go in which tab, in order. */
export const SETTINGS_TABS = Object.freeze({
  camera: ["cameraMode", "spriteFacing", "showGrid", "labels3d", "portraits", "combatFollow", "followLevel", "autoOpen", "windowed"],
  walls: ["wallMode", "wallTexture", "wallTextureFit", "wallTextureScale", "doorTexture", "doorTextureMode", "windowTexture", "windowOpenings",
    "glassTexture", "invisibleWalls", "wallHeight", "useLevelHeight", "heightStep"],
  tokens: ["tokenArt", "tokenBase", "tokenBaseColor", "tokenBaseHeight", "worldBases", "worldModels"],
  ambience: ["foundryLighting", "fog3d", "shadows3d", "wallShading", "lightFlicker", "weather3d", "dust3d", "mirrorAnimations"],
  movement: ["limitMovement", "moveRange", "attackRange"],
  performance: ["quality", "fpsHint"],
});
const TAB_ICONS = {
  camera: "fa-video", walls: "fa-dungeon", tokens: "fa-chess-pawn", ambience: "fa-cloud-sun", movement: "fa-shoe-prints", performance: "fa-gauge-high",
  help: "fa-circle-question",
};
const TEXTURE_KIND = { wallTexture: "wall", doorTexture: "door", windowTexture: "window", glassTexture: "glass" };

function definition(key) {
  return game.settings.settings.get(`${MODULE_ID}.${key}`);
}

/** One form row for a setting, from its Foundry definition. */
function row(key) {
  const def = definition(key);
  if (!def) return "";
  if (def.scope === "world" && !game.user.isGM) return ""; // players only see their own options
  const value = game.settings.get(MODULE_ID, key);
  const name = `f3d.${key}`;
  let field;
  if (def.choices) {
    field = `<select name="${name}">${Object.entries(def.choices).map(([v, label]) =>
      `<option value="${esc(v)}"${String(value) === String(v) ? " selected" : ""}>${esc(t(label))}</option>`).join("")}</select>`;
  } else if (def.type === Boolean) {
    field = `<input type="checkbox" name="${name}"${value ? " checked" : ""}>`;
  } else if (def.type === Number && def.range) {
    field = `<input type="range" name="${name}" min="${def.range.min}" max="${def.range.max}" step="${def.range.step}" value="${value}"
      oninput="this.nextElementSibling.textContent=this.value"><span class="f3d-range-value">${value}</span>`;
  } else if (def.type === Number) {
    field = `<input type="number" name="${name}" value="${value}" step="any">`;
  } else if (def.filePicker && customElements.get("file-picker")) {
    field = `<file-picker name="${name}" type="${def.filePicker === true ? "any" : def.filePicker}" value="${esc(value)}"></file-picker>${TEXTURE_KIND[key] ? libraryButton(name, TEXTURE_KIND[key]) : ""}`;
  } else {
    field = `<input type="text" name="${name}" value="${esc(value)}">${TEXTURE_KIND[key] ? libraryButton(name, TEXTURE_KIND[key]) : ""}`;
  }
  return `
    <div class="form-group" data-setting="${key}">
      <label>${esc(t(def.name))}${def.scope === "world" ? "" : ` <i class="fa-solid fa-user f3d-client" data-tooltip="${esc(t("F3D.SettingsMenu.PerPlayer"))}"></i>`}</label>
      <div class="form-fields">${field}</div>
      ${def.hint ? `<p class="hint">${esc(t(def.hint))}</p>` : ""}
    </div>`;
}

function readValue(root, key) {
  const def = definition(key);
  const el = root.querySelector(`[name="f3d.${key}"]`);
  if (!def || !el) return undefined;
  if (def.type === Boolean && !def.choices) return el.checked;
  const raw = el.value ?? el.querySelector?.("input")?.value ?? "";
  if (def.type === Number) return Number(raw);
  return raw;
}

/**
 * The last tab holds no settings: the demo scene (GM), the diagnostics for a bug report, and
 * where to read more or report a problem (the links of module.json).
 */
function helpTab() {
  const mod = game.modules.get(MODULE_ID);
  const action = (id, icon, label, hint) => `
    <div class="f3d-help-action">
      <button type="button" data-f3d-action="${id}"><i class="fa-solid ${icon}"></i> ${esc(t(label))}</button>
      <p class="hint">${esc(t(hint))}</p>
    </div>`;
  const link = (url, icon, label) => (url ? `<a href="${esc(url)}" target="_blank" rel="noopener"><i class="fa-solid ${icon}"></i> ${esc(t(label))}</a>` : "");
  return `
    ${game.user.isGM ? action("demo", "fa-dungeon", "F3D.Demo.Button", "F3D.Demo.Hint") : ""}
    ${action("diagnostics", "fa-clipboard-list", "F3D.Diag.Button", "F3D.Diag.Hint")}
    <p class="f3d-help-links">${link(guideUrl(mod, game.i18n?.lang), "fa-book", "F3D.HelpTab.Guide")}${link(mod?.bugs, "fa-bug", "F3D.HelpTab.Report")}</p>`;
}

/** Open the window. Resolves when it closes. */
export function openSettingsMenu() {
  const tabs = Object.entries(SETTINGS_TABS)
    .map(([id, keys]) => ({ id, body: keys.map(row).join("") }))
    .filter((tab) => tab.body.trim());
  tabs.push({ id: "help", body: helpTab() });
  const nav = tabs.map((tab, i) => `
    <button type="button" class="f3d-tab${i ? "" : " active"}" data-tab="${tab.id}"><i class="fa-solid ${TAB_ICONS[tab.id]}"></i> ${esc(t(`F3D.SettingsMenu.Tab.${tab.id}`))}</button>`).join("");
  const panes = tabs.map((tab, i) => `<section class="f3d-tab-pane${i ? "" : " active"}" data-tab="${tab.id}">${tab.body}</section>`).join("");
  const content = `<div class="f3d-settings"><nav class="f3d-tabs">${nav}</nav><div class="f3d-tab-panes">${panes}</div></div>`;
  const DialogV2 = foundry.applications.api.DialogV2;
  return new Promise((resolve) => {
    const save = async (root) => {
      for (const keys of Object.values(SETTINGS_TABS)) {
        for (const key of keys) {
          const v = readValue(root, key);
          if (v === undefined || (typeof v === "number" && Number.isNaN(v))) continue;
          if (v !== game.settings.get(MODULE_ID, key)) await game.settings.set(MODULE_ID, key, v);
        }
      }
    };
    const dialog = new DialogV2({
      window: { title: t("F3D.SettingsMenu.Title"), resizable: true, icon: "fa-solid fa-cube" },
      position: { width: 640 },
      content,
      buttons: [
        { action: "save", label: t("F3D.SettingsMenu.Save"), icon: "fa-solid fa-floppy-disk", default: true, callback: (ev, button, dlg) => save(dlg.element ?? button.form) },
        { action: "cancel", label: t("Cancel") },
      ],
      submit: () => resolve(),
    });
    dialog.addEventListener?.("close", () => resolve());
    dialog.render(true).then(() => {
      const root = dialog.element;
      root.classList.add("f3d-settings-dialog");
      root.querySelectorAll(".f3d-tab").forEach((b) => b.addEventListener("click", () => {
        root.querySelectorAll(".f3d-tab, .f3d-tab-pane").forEach((e) => e.classList.toggle("active", e.dataset.tab === b.dataset.tab));
      }));
      // The demo scene opens in the 3D view: this window gets out of its way first.
      root.querySelector('[data-f3d-action="demo"]')?.addEventListener("click", async () => {
        await dialog.close();
        createDemoScene();
      });
      root.querySelector('[data-f3d-action="diagnostics"]')?.addEventListener("click", () => copyDiagnostics(game.modules.get(MODULE_ID)?.api?._controller));
    });
  });
}

/** Menu entry class for game.settings.registerMenu (it only has to open the window). */
export function settingsMenuClass() {
  const Base = foundry.applications?.api?.ApplicationV2 ?? globalThis.FormApplication ?? class {};
  return class F3DSettingsMenu extends Base {
    async render() {
      openSettingsMenu();
      return this;
    }
  };
}
