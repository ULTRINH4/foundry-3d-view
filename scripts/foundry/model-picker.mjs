/**
 * "3D model" window: choose what a token shows in 3D: its own picture, its actor's portrait, or a
 * .glb instead of a picture (a file made with Tripo, Meshy, Blender...), see it on a little stage, and set its size, turn, height and
 * animations. Opened from Foundry's Token HUD (saves the token) and from the token sheet (fills in
 * the sheet's fields). The GM and the token's owners can use it; who may not browse files picks
 * from the world's models.
 */
import { MODULE_ID } from "../core/constants.mjs";
import { MODEL_LIMITS, NO_CLIP, isModelFile, parseWorldModels, tokenModelData, heavyReasons, modelErrorKind } from "../core/character.mjs";
import { chosenArt, portraitOf, tokenArt } from "../core/token-art.mjs";
import { characterAsset, createCharacterPreview } from "../render/characters.mjs";
import { canBrowse } from "./base-picker.mjs";
import { resolveSrc } from "./controller-helpers.mjs";

const t = (k, data) => (data ? game.i18n.format(k, data) : game.i18n.localize(k));
const esc = (v) => foundry.utils.escapeHTML?.(String(v ?? "")) ?? String(v ?? "");
const fileName = (src) => {
  const name = String(src).split(/[?#]/)[0].split("/").pop();
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
};

/** Can an <img> show it? (a video or a wildcard path can't) */
const isStill = (src) => !!src && !/\.(webm|mp4|m4v|ogv)([?#]|$)/i.test(src) && !src.includes("*");

/** The flags the window edits, in the order it saves them. */
export const MODEL_FLAGS = Object.freeze(["artSource", "modelSrc", "modelScale", "modelYaw", "modelY", "modelIdle", "modelWalk"]);

/** Height of the token's picture in squares, as the 3D view draws it (its model is made as tall). */
async function pictureHeight(doc) {
  const tex = doc.texture ?? {};
  const width = (Number(doc.width) || 1) * Math.abs(Number(tex.scaleX ?? 1) || 1);
  const ratio = Math.abs(Number(tex.scaleY ?? 1) || 1) / Math.abs(Number(tex.scaleX ?? 1) || 1);
  try {
    const img = new Image();
    img.src = resolveSrc(tex.src);
    await img.decode();
    return width * (img.naturalHeight / img.naturalWidth || 1) * ratio;
  } catch {
    return width * ratio; // no picture, or a video
  }
}

/**
 * Open the window. Resolves when it closes.
 * @param {object} doc       token (or prototype token) document: its picture and size set the scale
 * @param {object} flags     the model flags to start from
 * @param {(flags:object) => any} onApply   gets the chosen flags
 */
export function openModelPicker(doc, flags, onApply) {
  const start = tokenModelData(flags);
  const state = { src: start?.src ?? "", idle: start?.idle ?? "", walk: start?.walk ?? "", art: chosenArt(flags) };
  const pictureDoc = { texture: doc.texture, actor: doc.actor };
  const pictures = { token: doc.texture?.src ?? null, portrait: portraitOf(doc) };
  const shownArt = () => tokenArt({ ...pictureDoc, flags: { [MODULE_ID]: { artSource: state.art } } }, game.settings.get(MODULE_ID, "tokenArt")).source;
  const world = () => parseWorldModels(game.settings.get(MODULE_ID, "worldModels"));
  const slider = (name, key, value, unit) => {
    const l = MODEL_LIMITS[key];
    return `
      <div class="f3d-model-row"><label for="f3d-${name}">${t(`F3D.ModelPicker.${name}`)}</label>
        <input type="range" id="f3d-${name}" name="${name}" min="${l.min}" max="${l.max}" step="${l.step}" value="${value ?? l.value}">
        <output data-unit="${unit}"></output></div>`;
  };
  const artButton = (source) => {
    const src = pictures[source];
    const tip = src ? "" : ` data-tooltip="${esc(t("F3D.ModelPicker.NoPortrait"))}"`;
    return `<button type="button" class="f3d-model-art" data-art="${source}"${src ? "" : " disabled"}${tip}>
      ${isStill(src) ? `<img src="${esc(resolveSrc(src))}" alt="">` : '<i class="fa-solid fa-image"></i>'}<span>${t(`F3D.TokenArt.${source}`)}</span></button>`;
  };
  const content = `
    <div class="f3d-model-picker">
      <div class="f3d-model-top">
        <div class="f3d-model-stage"><img class="f3d-model-picture" alt="" hidden><p class="f3d-model-empty"></p></div>
        <div class="f3d-model-side">
          <div class="f3d-model-arts" role="group" aria-label="${esc(t("F3D.TokenConfig.Art"))}">${artButton("token")}${artButton("portrait")}</div>
          <div class="f3d-model-files"></div>
          <div class="f3d-model-buttons">
            ${canBrowse() ? `<button type="button" data-do="import"><i class="fa-solid fa-file-import"></i> ${t("F3D.ModelPicker.Import")}</button>` : ""}
            ${game.user.isGM ? `<button type="button" data-do="share"><i class="fa-solid fa-users"></i> ${t("F3D.ModelPicker.Share")}</button>` : ""}
          </div>
        </div>
      </div>
      <p class="f3d-model-note" role="status"></p>
      <fieldset class="f3d-model-fields">
        ${slider("Size", "scale", start?.scale, "×")}
        ${slider("Turn", "yaw", start?.yaw, "°")}
        ${slider("Height", "y", start?.y, "")}
        <div class="f3d-model-row"><label>${t("F3D.ModelPicker.Idle")}</label><select name="idle"></select></div>
        <div class="f3d-model-row"><label>${t("F3D.ModelPicker.Walk")}</label><select name="walk"></select>
          <button type="button" data-do="walk" aria-pressed="false"><i class="fa-solid fa-person-walking"></i> ${t("F3D.ModelPicker.TryWalk")}</button></div>
      </fieldset>
    </div>`;
  const DialogV2 = foundry.applications?.api?.DialogV2;
  return new Promise((resolve) => {
    let preview = null;
    const closed = () => {
      preview?.dispose();
      preview = null;
      resolve();
    };
    const read = (root) => {
      const num = (name) => Number(root.querySelector(`[name="${name}"]`).value);
      return { scale: num("Size"), yaw: num("Turn"), y: num("Height"), idle: state.idle, walk: state.walk };
    };
    const apply = (root) => {
      const v = read(root);
      // without a model nothing of it stays behind on the token
      return onApply(state.src
        ? { artSource: state.art, modelSrc: state.src, modelScale: v.scale, modelYaw: v.yaw, modelY: v.y, modelIdle: v.idle, modelWalk: v.walk }
        : { artSource: state.art, modelSrc: "", modelScale: 1, modelYaw: 0, modelY: 0, modelIdle: "", modelWalk: "" });
    };
    const dialog = new DialogV2({
      window: { title: t("F3D.ModelPicker.Title"), resizable: true, icon: "fa-solid fa-person" },
      position: { width: 600 },
      content,
      buttons: [
        { action: "apply", label: t("F3D.BasePicker.Apply"), default: true, callback: (ev, button, dlg) => apply(dlg.element ?? button.form) },
        { action: "cancel", label: t("Cancel") },
      ],
      submit: closed,
    });
    dialog.addEventListener?.("close", closed);
    dialog.render(true).then(() => {
      const root = dialog.element;
      root.classList.add("f3d-model-dialog");
      const $ = (sel) => root.querySelector(sel);
      const note = $(".f3d-model-note"), empty = $(".f3d-model-empty"), fields = $(".f3d-model-fields");
      const footprint = Math.max(Number(doc.width) || 1, Number(doc.height) || 1);
      try {
        const canvas = document.createElement("canvas"); // Foundry strips it from a dialog's content
        $(".f3d-model-stage").prepend(canvas);
        preview = createCharacterPreview(canvas);
        preview.set({ footprint, height: 1 });
        pictureHeight(doc).then((height) => preview?.set({ height }));
      } catch (e) {
        console.warn("foundry-3d-view | no preview", e); // the choice still works without it
      }

      const refresh = () => {
        root.querySelectorAll(".f3d-model-row output").forEach((o) => {
          const v = Number(o.previousElementSibling.value);
          o.textContent = o.dataset.unit === "×" ? `${Math.round(v * 100)}%` : o.dataset.unit === "°" ? `${v}°` : v.toFixed(2);
        });
        preview?.set(read(root));
      };
      const say = (text, kind = "") => {
        note.textContent = text;
        note.dataset.kind = kind;
      };
      const clipOptions = (name, names) => {
        const el = $(`[name="${name}"]`);
        el.disabled = !names?.length;
        if (!names) return (el.innerHTML = ""); // not known yet: what was chosen stays
        const opts = [["", t("F3D.ModelPicker.ByName")], [NO_CLIP, t("F3D.ModelPicker.NoClip")], ...names.map((n) => [n, n])];
        el.innerHTML = opts.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join("");
        if (!opts.some(([v]) => v === state[name])) state[name] = "";
        el.value = state[name];
      };
      const listFiles = () => {
        const list = world();
        if (state.src && !list.includes(state.src)) list.unshift(state.src);
        const box = $(".f3d-model-files");
        box.innerHTML = list.length
          ? list.map((src) => `<button type="button" class="f3d-model-file${src === state.src ? " active" : ""}" data-src="${esc(src)}" data-tooltip="${esc(src)}"><i class="fa-solid fa-cube"></i> <span>${esc(fileName(src))}</span></button>`).join("")
          : `<p class="hint">${t(canBrowse() ? "F3D.ModelPicker.HowTo" : "F3D.ModelPicker.AskGM")}</p>`;
        box.querySelectorAll("[data-src]").forEach((b) => b.addEventListener("click", () => choose(b.dataset.src)));
        const share = $('[data-do="share"]');
        if (share) share.disabled = !state.src || world().includes(state.src);
      };
      // Without a model the stage shows the picture the token will have.
      const showPicture = () => {
        const art = shownArt(), img = $(".f3d-model-picture"), still = !state.src && isStill(pictures[art]);
        root.querySelectorAll("[data-art]").forEach((b) => {
          const on = !state.src && b.dataset.art === art;
          b.classList.toggle("active", on);
          b.setAttribute("aria-pressed", String(on));
        });
        img.hidden = !still;
        if (still) img.src = resolveSrc(pictures[art]);
      };
      const choose = async (src) => {
        const changed = src !== state.src;
        state.src = src;
        showPicture();
        if (changed) state.idle = state.walk = "";
        listFiles();
        fields.disabled = !src;
        preview?.show(null);
        clipOptions("idle", null);
        clipOptions("walk", null);
        refresh();
        empty.textContent = src ? t("F3D.ModelPicker.Loading") : "";
        say("");
        if (!src) return;
        try {
          const asset = await characterAsset(resolveSrc(src));
          if (state.src !== src || !root.isConnected) return;
          clipOptions("idle", asset.names);
          clipOptions("walk", asset.names);
          empty.textContent = "";
          preview?.show(asset);
          refresh();
          const facts = t("F3D.ModelPicker.Facts", {
            triangles: asset.stats.triangles.toLocaleString(game.i18n.lang), size: (asset.stats.bytes / 1048576).toFixed(1), clips: asset.names.length,
          });
          const heavy = heavyReasons(asset.stats);
          say(heavy.length ? `${facts} ${t("F3D.ModelPicker.Heavy")} ${heavy.map((h) => t(`F3D.ModelPicker.HeavyTip.${h}`)).join(" ")}` : facts, heavy.length ? "warn" : "");
        } catch (e) {
          if (state.src !== src || !root.isConnected) return;
          console.warn("foundry-3d-view | 3D model could not be read", src, e);
          empty.textContent = "";
          say(t(`F3D.ModelPicker.Error.${modelErrorKind(e)}`), "error");
        }
      };

      root.querySelectorAll('input[type="range"]').forEach((i) => i.addEventListener("input", refresh));
      for (const name of ["idle", "walk"]) $(`[name="${name}"]`).addEventListener("change", (ev) => {
        state[name] = ev.target.value;
        refresh();
      });
      $('[data-do="walk"]').addEventListener("click", (ev) => {
        const on = ev.currentTarget.getAttribute("aria-pressed") !== "true";
        ev.currentTarget.setAttribute("aria-pressed", String(on));
        ev.currentTarget.classList.toggle("active", on);
        preview?.setWalking(on);
      });
      root.querySelectorAll("[data-art]").forEach((b) => b.addEventListener("click", () => {
        state.art = b.dataset.art;
        choose("");
      }));
      $(".f3d-model-picture").addEventListener("error", (ev) => (ev.target.hidden = true));
      $('[data-do="share"]')?.addEventListener("click", async () => {
        const list = world();
        if (!state.src || list.includes(state.src)) return;
        await game.settings.set(MODULE_ID, "worldModels", [...list, state.src].join(", "));
        listFiles();
      });
      $('[data-do="import"]')?.addEventListener("click", () => {
        const FP = foundry.applications?.apps?.FilePicker?.implementation ?? globalThis.FilePicker;
        new FP({
          type: "any",
          current: state.src || "",
          callback: (path) => (isModelFile(path) ? choose(path) : say(t("F3D.ModelPicker.Error.type"), "error")),
        }).render(true);
      });
      choose(state.src);
    });
  });
}

/** Add the "3D model" button to Foundry's Token HUD (owners only). */
export function injectModelHudButton(hud, html) {
  const root = html instanceof HTMLElement ? html : html?.[0] ?? hud.element;
  const doc = hud.object?.document;
  if (!root || !doc?.isOwner || root.querySelector(".f3d-hud-model")) return;
  const col = root.querySelector(".col.right") ?? root.querySelector(".right") ?? root;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "control-icon f3d-hud-model";
  btn.ariaLabel = btn.dataset.tooltip = t("F3D.ModelPicker.Title");
  btn.innerHTML = '<i class="fa-solid fa-person"></i>';
  btn.addEventListener("click", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    openModelPicker(doc, doc.flags?.[MODULE_ID], (flags) => doc.update(Object.fromEntries(Object.entries(flags).map(([k, v]) => [`flags.${MODULE_ID}.${k}`, v]))));
  });
  col.appendChild(btn);
}
