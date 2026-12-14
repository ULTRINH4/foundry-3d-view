/**
 * GM asset tool in the 3D view: a panel of 3D props (thumbnails); pick one and click squares to
 * place it (each becomes a Foundry tile). Nature props get a random turn and size; the scatter
 * brush drops several around the clicked square. Clicking a placed prop selects it: R turns it,
 * +/- resizes it, Delete removes it. Esc or right-click stops placing / clears the selection.
 * The adapter (Foundry or the dev page) does the actual creating, updating and deleting.
 */
import { BUILTIN_MODEL_IDS, NATURE_MODELS, modelThumbnails } from "../render/models.mjs";

/**
 * @param {HTMLElement} root   overlay element
 * @param {import("../render/view3d.mjs").View3D} view
 * @param {object} o
 * @param {(key:string)=>string} o.t
 * @param {(items:{model:string,col:number,row:number,rotation:number,scale:number}[])=>void} o.onPlace
 * @param {(tileId:string, change:{rotation?:number, scale?:number})=>void} o.onTransform
 * @param {(tileId:string)=>void} o.onDelete
 * @param {(id:string)=>({rotation:number, scale:number}|null)} o.getTile   current rotation/size of a placed prop
 * @param {()=>boolean} [o.isBusy]   another tool owns the pointer (height painting)
 */
export function createAssetTool(root, view, o) {
  const state = { open: false, placing: null, scatter: false, selected: null };
  const panel = document.createElement("div");
  panel.className = "f3d-assets";
  panel.hidden = true;
  root.appendChild(panel);
  let thumbs = null;

  const render = () => {
    thumbs ??= modelThumbnails();
    panel.innerHTML = `
      <div class="f3d-assets-head">
        <strong>${o.t("F3D.Assets.Title")}</strong>
        <label><input type="checkbox" data-key="scatter" ${state.scatter ? "checked" : ""}> ${o.t("F3D.Assets.Scatter")}</label>
      </div>
      <div class="f3d-assets-grid">${BUILTIN_MODEL_IDS.map((id) => `
        <button type="button" class="f3d-asset${state.placing === id ? " active" : ""}" data-model="${id}" title="${o.t(`F3D.Models.${id}`)}">
          <img src="${thumbs[id] ?? ""}" alt=""><span>${o.t(`F3D.Models.${id}`)}</span>
        </button>`).join("")}
      </div>
      <p class="f3d-assets-hint">${o.t("F3D.Assets.Hint")}</p>`;
    panel.querySelector('[data-key="scatter"]').addEventListener("change", (ev) => (state.scatter = ev.target.checked));
    panel.querySelectorAll(".f3d-asset").forEach((b) => b.addEventListener("click", () => setPlacing(state.placing === b.dataset.model ? null : b.dataset.model)));
  };

  const setPlacing = (id) => {
    state.placing = id;
    root.classList.toggle("f3d-placing", !!id);
    if (!id) view.highlightCell(null);
    if (state.open) render();
    select(null);
  };

  const select = (tileId) => {
    state.selected = tileId;
    view.highlightTile(tileId);
  };

  const canvas = view.renderer.domElement;
  let down = null;
  const onDown = (ev) => (down = { x: ev.clientX, y: ev.clientY, button: ev.button });
  const onMove = (ev) => {
    if (!state.placing || ev.buttons) return;
    view.highlightCell(view.pickCell(ev.clientX, ev.clientY));
  };
  // A click this tool uses is marked with preventDefault (interact.mjs then leaves it alone), never
  // stopped: the orbit controls listen for pointerup on the document, and without it they go on
  // turning the camera with the mouse after the button is let go.
  const onUp = (ev) => {
    if (!down || o.isBusy?.()) return (down = null);
    const moved = Math.hypot(ev.clientX - down.x, ev.clientY - down.y);
    const btn = down.button;
    down = null;
    if (moved > 4) return;
    if (state.placing) {
      ev.preventDefault();
      if (btn === 2) return setPlacing(null);
      if (btn !== 0) return;
      const cell = view.pickCell(ev.clientX, ev.clientY);
      if (cell) o.onPlace(placements(state.placing, cell, state.scatter));
      return;
    }
    if (btn !== 0) {
      if (state.selected) select(null);
      return;
    }
    const id = view.pickTile(ev.clientX, ev.clientY);
    if (id) {
      ev.preventDefault();
      select(id === state.selected ? null : id);
    } else if (state.selected) select(null);
  };
  const onKey = (ev) => {
    const focused = document.activeElement;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(focused?.tagName ?? "") || focused?.isContentEditable || focused?.closest?.(".f3d-menu")) return;
    if (ev.code === "Escape" && (state.placing || state.selected)) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      if (state.placing) setPlacing(null);
      else select(null);
      return;
    }
    const id = state.selected;
    if (!id) return;
    const cur = o.getTile(id);
    if (!cur) return select(null);
    const take = () => {
      ev.preventDefault();
      ev.stopImmediatePropagation();
    };
    if (ev.code === "KeyR") {
      take();
      o.onTransform(id, { rotation: (cur.rotation + (ev.shiftKey ? -45 : 45) + 360) % 360 });
    } else if (ev.key === "+" || ev.key === "=" || ev.code === "NumpadAdd") {
      take();
      o.onTransform(id, { scale: Math.min(4, Math.round((cur.scale * 1.1) * 100) / 100) });
    } else if (ev.key === "-" || ev.code === "NumpadSubtract") {
      take();
      o.onTransform(id, { scale: Math.max(0.25, Math.round((cur.scale / 1.1) * 100) / 100) });
    } else if (ev.code === "Delete" || ev.code === "Backspace") {
      take();
      o.onDelete(id);
      select(null);
    }
  };
  canvas.addEventListener("pointerdown", onDown, true);
  canvas.addEventListener("pointermove", onMove);
  canvas.addEventListener("pointerup", onUp, true);
  window.addEventListener("keydown", onKey, true);

  return {
    state,
    get placing() {
      return state.placing;
    },
    /** Toolbar button: show / hide the panel (hiding it also stops placing). */
    toggle(on = !state.open) {
      state.open = !!on;
      panel.hidden = !state.open;
      if (state.open) render();
      else setPlacing(null);
      return state.open;
    },
    setPlacing,
    select,
    /** For tests: place as if a square were clicked. */
    placeAt: (cell) => state.placing && o.onPlace(placements(state.placing, cell, state.scatter)),
    destroy() {
      canvas.removeEventListener("pointerdown", onDown, true);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("keydown", onKey, true);
      view.highlightTile(null);
      // the overlay outlives this tool when the toolbar is rebuilt: leave no placing mode behind
      if (state.placing) {
        root.classList.remove("f3d-placing");
        view.highlightCell(null);
      }
      panel.remove();
    },
  };
}

/**
 * Where a click places props: the square itself, or (scatter) 3 to 5 distinct squares of the 3×3
 * around it. Nature props get a random turn and ±15% size.
 */
export function placements(model, cell, scatter = false, rnd = Math.random) {
  const cells = [cell];
  if (scatter) {
    const around = [];
    for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) if (dc || dr) around.push({ col: cell.col + dc, row: cell.row + dr });
    const n = 2 + Math.floor(rnd() * 3);
    for (let i = 0; i < n && around.length; i++) cells.push(around.splice(Math.floor(rnd() * around.length), 1)[0]);
  }
  const natural = NATURE_MODELS.includes(model);
  return cells.map((c) => ({
    model,
    col: c.col,
    row: c.row,
    rotation: natural ? Math.round(rnd() * 360) % 360 : 0,
    scale: natural ? Math.round((0.85 + rnd() * 0.3) * 100) / 100 : 1,
  }));
}
