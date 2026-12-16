/**
 * Token base picker: a "3D base" button in Foundry's Token HUD opens a window with thumbnails of
 * the built-in bases, the world's bases (set by the GM) and "Import…" (for users allowed to use
 * the file browser). Colour and height are chosen there too. Saves the token's flags.
 */
import { MODULE_ID } from "../core/constants.mjs";
import { TOKEN_BASES, BASE_COLOR_MODES, BASE_HEIGHTS, parseWorldBases, isModelBase } from "../core/library.mjs";
import { baseThumbnails } from "../render/token-bases.mjs";

const t = (k) => game.i18n.localize(k);
const esc = (v) => foundry.utils.escapeHTML?.(String(v ?? "")) ?? String(v ?? "");
const F = (k) => `flags.${MODULE_ID}.${k}`;

/** Can this user pick files from the server (Foundry's "Use File Browser" permission)? */
export function canBrowse() {
  try {
    return game.user.isGM || game.user.can("FILES_BROWSE");
  } catch {
    return false;
  }
}

/**
 * Open the picker for a token document. Resolves when the window closes.
 * @param {TokenDocument} doc
 */
export function openBasePicker(doc) {
  if (!doc?.isOwner) return;
  const flags = doc.flags?.[MODULE_ID] ?? {};
  const thumbs = baseThumbnails();
  const world = parseWorldBases(game.settings.get(MODULE_ID, "worldBases"));
  const state = {
    style: flags.baseSrc ? null : flags.baseStyle || "",
    src: flags.baseSrc || "",
    colorMode: flags.baseColorMode || "",
    color: flags.baseColor || "",
    height: flags.baseHeight || "",
  };
  const styleItems = TOKEN_BASES.map((s) => `
    <button type="button" class="f3d-base-item" data-style="${s}">
      <img src="${thumbs[s] ?? ""}" alt=""><span>${t(`F3D.TokenBase.${s}`)}</span>
    </button>`).join("");
  const worldItems = world.map((src) => `
    <button type="button" class="f3d-base-item" data-src="${esc(src)}">
      ${isModelBase(src) ? '<i class="fa-solid fa-cube f3d-base-model"></i>' : `<img src="${esc(src)}" alt="">`}
      <span>${esc(src.split("/").pop())}</span>
    </button>`).join("");
  const opt = (v, label, cur) => `<option value="${v}"${cur === v ? " selected" : ""}>${esc(label)}</option>`;
  const content = `
    <div class="f3d-base-picker">
      <div class="f3d-base-grid">${styleItems}</div>
      ${world.length ? `<h4>${t("F3D.BasePicker.World")}</h4><div class="f3d-base-grid">${worldItems}</div>` : ""}
      <div class="f3d-base-row">
        <label>${t("F3D.BasePicker.Color")}</label>
        <select name="colorMode">
          ${opt("", t("F3D.WallConfig.UseSetting"), state.colorMode)}
          ${BASE_COLOR_MODES.map((m) => opt(m, t(`F3D.BaseColor.${m}`), state.colorMode)).join("")}
        </select>
        <input type="color" name="color" value="${/^#[0-9a-f]{6}$/i.test(state.color) ? state.color : "#3d7dd8"}">
      </div>
      <div class="f3d-base-row">
        <label>${t("F3D.BasePicker.Height")}</label>
        <select name="height">
          ${opt("", t("F3D.WallConfig.UseSetting"), state.height)}
          ${Object.keys(BASE_HEIGHTS).map((h) => opt(h, t(`F3D.BaseHeight.${h}`), state.height)).join("")}
        </select>
        ${canBrowse() ? `<button type="button" class="f3d-base-import"><i class="fa-solid fa-file-import"></i> ${t("F3D.BasePicker.Import")}</button>` : ""}
      </div>
      <p class="hint f3d-base-current"></p>
    </div>`;
  const DialogV2 = foundry.applications?.api?.DialogV2;
  return new Promise((resolve) => {
    const save = async (root) => {
      const colorMode = root.querySelector('[name="colorMode"]').value;
      const update = {
        [F("baseStyle")]: state.style || "",
        [F("baseSrc")]: state.src || "",
        [F("baseColorMode")]: colorMode,
        [F("baseColor")]: colorMode === "custom" ? root.querySelector('[name="color"]').value : state.color,
        [F("baseHeight")]: root.querySelector('[name="height"]').value,
      };
      await doc.update(update);
    };
    const dialog = new DialogV2({
      window: { title: t("F3D.BasePicker.Title"), resizable: true },
      position: { width: 560 },
      content,
      buttons: [
        { action: "apply", label: t("F3D.BasePicker.Apply"), default: true, callback: (ev, button, dlg) => save(dlg.element ?? button.form) },
        { action: "cancel", label: t("Cancel") },
      ],
      submit: () => resolve(),
    });
    dialog.addEventListener?.("close", () => resolve());
    dialog.render(true).then(() => {
      const root = dialog.element;
      root.classList.add("f3d-base-dialog");
      const current = root.querySelector(".f3d-base-current");
      const mark = () => {
        root.querySelectorAll(".f3d-base-item").forEach((b) => b.classList.toggle("active",
          (!!state.src && b.dataset.src === state.src) || (!state.src && !!state.style && b.dataset.style === state.style)));
        current.textContent = state.src ? `${t("F3D.BasePicker.Custom")}: ${state.src}` : state.style ? t(`F3D.TokenBase.${state.style}`) : t("F3D.WallConfig.UseSetting");
      };
      root.querySelectorAll(".f3d-base-item").forEach((b) => b.addEventListener("click", () => {
        if (b.dataset.src) {
          state.src = b.dataset.src;
          state.style = null;
        } else {
          state.style = b.dataset.style;
          state.src = "";
        }
        mark();
      }));
      root.querySelector('[name="color"]').addEventListener("input", () => (root.querySelector('[name="colorMode"]').value = "custom"));
      root.querySelector(".f3d-base-import")?.addEventListener("click", () => {
        const FP = foundry.applications?.apps?.FilePicker?.implementation ?? globalThis.FilePicker;
        new FP({
          type: "any",
          current: state.src || "",
          callback: (path) => {
            state.src = path;
            state.style = null;
            mark();
          },
        }).render(true);
      });
      mark();
    });
  });
}

/** Add the "3D base" button to Foundry's Token HUD (owners only). */
export function injectTokenHudButton(hud, html) {
  const root = html instanceof HTMLElement ? html : html?.[0] ?? hud.element;
  const doc = hud.object?.document;
  if (!root || !doc?.isOwner || root.querySelector(".f3d-hud-base")) return;
  const col = root.querySelector(".col.right") ?? root.querySelector(".right") ?? root;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "control-icon f3d-hud-base";
  btn.ariaLabel = btn.dataset.tooltip = t("F3D.BasePicker.Title");
  btn.innerHTML = '<i class="fa-solid fa-circle-dot"></i>';
  btn.addEventListener("click", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    openBasePicker(doc);
  });
  col.appendChild(btn);
}
