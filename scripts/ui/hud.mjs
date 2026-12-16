/**
 * Toolbar over the 3D view + the GM height painting tool. Plain DOM so it works both inside
 * Foundry and on the standalone dev page.
 *
 * One bar, docked above Foundry's hotbar (or at the bottom of the view when there is none):
 *   Move | camera | walls, roofs, levels | GM | shortcuts, settings, window | more, close
 * The GM's building tools open in a strip above the bar, with the paint hint on a line between
 * the two. When the bar does not fit, whole groups leave it for the list behind the "more" button
 * instead of wrapping (which groups, and where the bar goes: scripts/core/toolbar.mjs).
 */
import { bumpBrush, createHeightMap, autoHeightsFromWalls, HeightHistory } from "../core/heights.mjs";
import { CUT_MODE_LIST, normalizeCutMode } from "../core/cutaway.mjs";
import { foldGroups, dockPlace, clearSpan, GROUP_ORDER } from "../core/toolbar.mjs";
import { icon } from "./hud-icons.mjs";

const BRUSHES = [1, 3, 5];
const WALL_ICONS = { up: "wallsUp", cutaway: "wallsCutaway", down: "wallsDown" };
const GAP = 10; // px between Foundry's hotbar and the bar (times the interface scale)
const MARGIN = 12; // px kept free at the sides of the view, and under the bar when there is no hotbar
const PANEL_TOP = 64; // px from the top of the view where the side panels may start

/**
 * @param {HTMLElement} root        overlay element
 * @param {object} o
 * @param {import("../render/view3d.mjs").View3D} o.view
 * @param {(key:string)=>string} o.t           localization function
 * @param {boolean} o.isGM
 * @param {number} o.step                      paint step in grid distance units
 * @param {string} o.unitLabel                 e.g. "ft"
 * @param {()=>object[]} o.getWalls            current wallData()[]
 * @param {(heights:object)=>void} o.onHeightsChanged
 * @param {()=>void} o.onImportHeights         GM: ask for a height file (it comes back through applyHeights)
 * @param {()=>void} o.onExportHeights         GM: save the heights as a file
 * @param {{id:string,name:string}[]} [o.levels]  scene levels (shown as a picker when > 1)
 * @param {number|null} [o.viewedLevelIndex]      level the picker starts at (v14 viewed level)
 * @param {(settings:{cutMode:string, showRoofs:boolean, cameraMode:string})=>void} [o.onViewSettings]
 *   persist what the walls, roofs and tactics buttons chose
 * @param {{cutMode?:string, cutaway?:boolean, showRoofs?:boolean, cameraMode?:string}} [o.initial]
 * @param {()=>{x:number,y:number}|null} [o.getFocus]
 * @param {()=>boolean} [o.onToggleAssets]  GM asset panel (returns whether it is open now)
 * @param {boolean} [o.showWelcome]         first time: show the welcome card
 * @param {()=>void} [o.onWelcomeDone]
 * @param {()=>void} [o.onCreateDemo]       GM: the welcome card offers the demo scene
 * @param {()=>void} [o.onOpenForPlayers]   GM: button that opens the 3D view for the players here
 * @param {()=>void} [o.onOpenSettings]     gear button: the "Configure 3D View" window
 * @param {()=>void} [o.onToggleMove]       Move button (move mode for the selected token)
 * @param {boolean} [o.canMove]             is there a token to move right now (default: yes)
 * @param {()=>boolean} [o.onToggleWindowed]  window button; returns whether the view is a small window now
 * @param {boolean} [o.windowed]            the view starts as a small window
 * @param {()=>({anchor?:object|null, obstacles?:object[]})} [o.getDock]  boxes in page pixels: what the
 *   bar sits above (Foundry's hotbar) and what stands at the sides (players list, sidebar)
 * @param {boolean} [o.foundryTooltips]     Foundry's tooltips show the names (else the title attribute)
 * @param {()=>void} [o.onClose]
 * @param {(msg:string)=>Promise<boolean>} [o.confirm]
 */
export function createHud(root, o) {
  const { view, t } = o;
  const state = {
    painting: false,
    topDown: !!view.topDown, // the view keeps its camera when the bar is rebuilt
    cutMode: normalizeCutMode(o.initial?.cutMode ?? o.initial?.cutaway),
    tactics: o.initial?.cameraMode === "tactics",
    showRoofs: o.initial?.showRoofs ?? true,
    brush: 1,
    level: Number.isInteger(o.viewedLevelIndex) ? String(o.viewedLevelIndex) : "all",
    canMove: o.canMove ?? true,
    folded: [], // groups that are in the "more" list right now
  };
  const history = new HeightHistory(50);
  let destroyed = false;

  // Everything of the toolbar lives in this element: strip, hint, bar and the two lists.
  const dock = el("div", "f3d-hud");
  dock.dataset.tooltipDirection = "UP";
  const bar = el("div", "f3d-bar");
  bar.setAttribute("role", "toolbar");
  bar.setAttribute("aria-label", t("F3D.HUD.Toolbar"));
  root.appendChild(dock);
  view.setCutMode(state.cutMode);
  view.setShowRoofs(state.showRoofs);

  /* ---------------------------------------------------------------------------------------- */
  /* Building blocks                                                                          */
  /* ---------------------------------------------------------------------------------------- */

  /** Name of a control for screen readers and for the tooltip, with its shortcut when it has one. */
  const describe = (b, label, keys = "", note = "") => {
    b.setAttribute("aria-label", label);
    if (keys) b.setAttribute("aria-keyshortcuts", keys);
    else b.removeAttribute("aria-keyshortcuts");
    const text = note || (keys ? `${label} (${keys})` : label);
    if (!o.foundryTooltips) {
      b.title = text;
      return;
    }
    // Foundry reads the HTML one first, then the plain text; the last is for older versions.
    b.dataset.tooltip = esc(text);
    b.dataset.tooltipText = text;
    if (keys && !note) b.dataset.tooltipHtml = `${esc(label)} <kbd class="f3d-tip-key">${esc(keys)}</kbd>`;
    else delete b.dataset.tooltipHtml;
  };

  /**
   * One button: a picture, its name (shown only where the stylesheet asks for it) and, for a
   * control with a shortcut, a key cap.
   * @param {string|null} ico   picture name (hud-icons.mjs), or null for a button of text only
   * @param {string} label      full name: tooltip and screen readers
   * @param {(b:HTMLButtonElement)=>void} onClick
   * @param {{key?:string, cls?:string, cap?:string, keys?:string, text?:string}} [opt]
   *   key: data-key; cap: letter drawn on the button; keys: shortcut named in the tooltip (defaults
   *   to cap); text: what is written on the button when it differs from the label
   */
  const button = (ico, label, onClick, opt = {}) => {
    const b = el("button", `f3d-btn ${opt.cls ?? ""}`.trim());
    b.type = "button";
    if (opt.key) b.dataset.key = opt.key;
    if (ico) b.innerHTML = icon(ico);
    const name = el("span", "f3d-name");
    name.textContent = opt.text ?? label;
    b.append(name);
    if (opt.cap) {
      const cap = el("kbd", "f3d-key");
      cap.textContent = opt.cap;
      cap.setAttribute("aria-hidden", "true");
      b.append(cap);
    }
    describe(b, label, opt.keys ?? opt.cap ?? "");
    b.addEventListener("click", (ev) => {
      ev.preventDefault();
      if (b.getAttribute("aria-disabled") === "true") return;
      onClick(b);
    });
    return b;
  };
  const setOn = (b, on) => {
    b.classList.toggle("active", !!on);
    b.setAttribute("aria-pressed", on ? "true" : "false");
  };
  const toggle = (ico, label, key, apply, opt = {}) => {
    const b = button(ico, label, () => {
      state[key] = !state[key];
      setOn(b, state[key]);
      apply(state[key]);
      save();
    }, { key, ...opt });
    setOn(b, state[key]);
    return b;
  };
  /**
   * A control in parts, every choice in sight and the current one lit.
   * @param {string} key      data-key of the whole control; each part is `${key}-${value}`
   * @param {string} label    what it sets
   * @param {{value:any, label:string, ico?:string, text?:string}[]} choices
   * @param {(value:any)=>void} onPick
   * @param {string} [cap]    key that goes round the choices
   */
  const segmented = (key, label, choices, onPick, cap = "") => {
    const box = el("div", "f3d-seg");
    box.setAttribute("role", "group");
    box.setAttribute("aria-label", label);
    box.dataset.key = key;
    const parts = new Map();
    for (const c of choices) {
      const b = button(c.ico ?? null, c.label, () => onPick(c.value), { key: `${key}-${c.value}`, text: c.text, keys: cap, cls: c.ico ? "" : "f3d-glyph" });
      parts.set(c.value, b);
      box.append(b);
    }
    if (cap) {
      const k = el("kbd", "f3d-key");
      k.textContent = cap;
      k.setAttribute("aria-hidden", "true");
      box.append(k);
    }
    return {
      box,
      show(value) {
        box.dataset.value = String(value);
        for (const [v, b] of parts) setOn(b, v === value);
      },
    };
  };
  const divider = () => {
    const d = el("i", "f3d-div");
    d.setAttribute("aria-hidden", "true");
    return d;
  };

  const viewSettings = () => ({ cutMode: state.cutMode, showRoofs: state.showRoofs, cameraMode: state.tactics ? "tactics" : "free" });
  const save = () => o.onViewSettings?.(viewSettings());

  /* ---------------------------------------------------------------------------------------- */
  /* The bar                                                                                  */
  /* ---------------------------------------------------------------------------------------- */

  /** The bar's groups, in layout order; a thin line parts them (drawn by the stylesheet). */
  const sets = {};
  for (const k of GROUP_ORDER) {
    const s = el("div", "f3d-set");
    s.dataset.set = k;
    s.setAttribute("role", "group");
    sets[k] = s;
  }
  for (const [k, id] of [["play", "Play"], ["camera", "Camera"], ["view", "View"], ["gm", "GM"]]) {
    sets[k].setAttribute("aria-label", t(`F3D.HUD.Group.${id}`));
    sets[k].dataset.label = t(`F3D.HUD.Group.${id}`); // heading when the group is in the "more" list
  }

  // Move: the one thing a player does all session, so it is the big button with its name on it.
  let moveBtn = null;
  if (o.onToggleMove) {
    moveBtn = button("move", t("F3D.HUD.Move"), () => o.onToggleMove(), { key: "move", cls: "f3d-primary", cap: "M" });
    setOn(moveBtn, false);
    sets.play.append(moveBtn);
  }
  const setMoveEnabled = (on) => {
    state.canMove = !!on;
    if (!moveBtn) return;
    moveBtn.setAttribute("aria-disabled", on ? "false" : "true");
    describe(moveBtn, t("F3D.HUD.Move"), "M", on ? "" : t("F3D.HUD.MoveNoToken"));
  };
  setMoveEnabled(state.canMove);

  // Camera
  const tacticsBtn = toggle("tactics", t("F3D.HUD.Tactics"), "tactics", (on) => view.setCameraMode(on ? "tactics" : "free"));
  sets.camera.append(
    toggle("topDown", t("F3D.HUD.TopDown"), "topDown", (on) => view.setTopDown(on)),
    tacticsBtn,
    button("turnLeft", t("F3D.HUD.RotateLeft"), () => view.rotateBy(state.tactics ? -90 : -45), { key: "rotateLeft", cap: "Q" }),
    button("turnRight", t("F3D.HUD.RotateRight"), () => view.rotateBy(state.tactics ? 90 : 45), { key: "rotateRight", cap: "E" }),
    button("recenter", t("F3D.HUD.Recenter"), () => view.resetCamera(o.getFocus?.() ?? null), { key: "recenter" }),
  );
  const setTactics = (on) => {
    if (state.tactics === !!on) return;
    state.tactics = !!on;
    setOn(tacticsBtn, state.tactics);
    view.setCameraMode(state.tactics ? "tactics" : "free");
  };

  // Walls up / cutaway (The Sims) / down, roofs, visible levels
  const walls = segmented("cutaway", t("F3D.HUD.Walls"), CUT_MODE_LIST.map((mode) => ({
    value: mode, ico: WALL_ICONS[mode], label: `${t("F3D.HUD.Walls")}: ${t(`F3D.HUD.WallsMode.${mode}`)}`,
  })), (mode) => setCutMode(mode), "C");
  function setCutMode(mode, { persist = true } = {}) {
    state.cutMode = normalizeCutMode(mode);
    view.setCutMode(state.cutMode);
    walls.show(state.cutMode);
    walls.box.dataset.mode = state.cutMode;
    if (persist) save();
  }
  const cycleWalls = () => setCutMode(CUT_MODE_LIST[(CUT_MODE_LIST.indexOf(state.cutMode) + 1) % CUT_MODE_LIST.length]);
  walls.show(state.cutMode);
  walls.box.dataset.mode = state.cutMode;
  sets.view.append(walls.box, toggle("roofs", t("F3D.HUD.Roofs"), "showRoofs", (on) => view.setShowRoofs(on)));

  const hasLevels = !!o.levels && o.levels.length > 1;
  const levelName = (value) => (value === "all" ? t("F3D.HUD.AllLevels") : `≤ ${o.levels[Number(value)]?.name ?? ""}`);
  let levelBtn = null;
  if (hasLevels) {
    if (state.level !== "all" && !o.levels[Number(state.level)]) state.level = "all";
    levelBtn = button("levels", t("F3D.HUD.Levels"), () => toggleMenu("levels"), { key: "level", cls: "f3d-level f3d-text", text: levelName(state.level) });
    levelBtn.insertAdjacentHTML("beforeend", icon("caret"));
    levelBtn.lastElementChild.classList.add("f3d-caret");
    levelBtn.setAttribute("aria-haspopup", "menu");
    levelBtn.setAttribute("aria-expanded", "false");
    levelBtn.value = state.level;
    sets.view.append(levelBtn);
  }
  /** Show the levels up to this one ("all", or an index into o.levels). */
  function setLevel(value) {
    if (!hasLevels) return;
    const v = value === "all" || value === Infinity || value == null ? "all" : String(value);
    if (v !== "all" && !o.levels[Number(v)]) return;
    state.level = v;
    levelBtn.value = v;
    levelBtn.querySelector(".f3d-name").textContent = levelName(v);
    view.setLevelCutoff(v === "all" ? Infinity : Number(v));
  }

  // Shortcuts, settings, window; then what closes the list of groups: more and close.
  const helpBtn = button("help", t("F3D.HUD.Help"), () => toggleHelp(), { key: "help", cls: "f3d-quiet" });
  setOn(helpBtn, false);
  sets.app.append(helpBtn);
  if (o.onOpenSettings) sets.app.append(button("settings", t("F3D.SettingsMenu.Title"), () => o.onOpenSettings(), { key: "settings", cls: "f3d-quiet" }));
  let windowBtn = null;
  if (o.onToggleWindowed) {
    windowBtn = button("windowed", t("F3D.HUD.Windowed"), () => setOn(windowBtn, !!o.onToggleWindowed()), { key: "windowed", cls: "f3d-quiet" });
    setOn(windowBtn, !!o.windowed);
    sets.app.append(windowBtn);
  }
  const moreBtn = button("more", t("F3D.HUD.More"), () => toggleMenu("more"), { key: "more", cls: "f3d-quiet" });
  moreBtn.setAttribute("aria-haspopup", "menu");
  moreBtn.setAttribute("aria-expanded", "false");
  moreBtn.hidden = true;
  sets.end.append(moreBtn);
  if (o.onClose) sets.end.append(button("close", t("F3D.HUD.Close"), () => o.onClose(), { key: "close", cls: "f3d-quiet f3d-close" }));

  /* ---------------------------------------------------------------------------------------- */
  /* Shortcuts panel ("?") and the first-time welcome card                                    */
  /* ---------------------------------------------------------------------------------------- */

  let helpPanel = null;
  const SHORTCUTS = [
    ["Q / E", "rotate"], ["C", "walls"], ["M", "move"], ["W A S D / ← ↑ → ↓", "step"], ["Enter", "confirm"], ["Esc", "cancel"], ["F3D.Help.DragTokenKey", "dragToken"],
    ["T", "target"], ["F3D.Help.HoldKey", "ping"], ["F3D.Help.RightClick", "hud"], ["F3D.Help.Drag", "pan"], ["F3D.Help.Wheel", "zoom"], ["Shift + V", "toggle"],
    ...(o.isGM ? [["R · + / − · Delete", "assets"]] : []),
  ];
  const keyLabel = (k) => (k.startsWith("F3D.") ? t(k) : k);
  function toggleHelp(on = !helpPanel) {
    helpPanel?.remove();
    helpPanel = null;
    setOn(helpBtn, !!on);
    if (!on) return;
    helpPanel = el("div", "f3d-panel f3d-help");
    helpPanel.setAttribute("role", "dialog");
    helpPanel.setAttribute("aria-label", t("F3D.Help.Title"));
    helpPanel.innerHTML = `
      <header><strong>${t("F3D.Help.Title")}</strong><button type="button" class="f3d-panel-close" aria-label="${t("F3D.HUD.Close")}">${icon("close")}</button></header>
      <dl>${SHORTCUTS.map(([k, id]) => `<dt><kbd>${keyLabel(k)}</kbd></dt><dd>${t(`F3D.Help.${id}`)}</dd>`).join("")}</dl>`;
    helpPanel.querySelector(".f3d-panel-close").addEventListener("click", () => toggleHelp(false));
    root.appendChild(helpPanel);
    layout(); // it goes beside whatever Foundry has at its height
  }
  let welcome = null;
  if (o.showWelcome) {
    welcome = el("div", "f3d-panel f3d-welcome");
    welcome.setAttribute("role", "dialog");
    welcome.setAttribute("aria-label", t("F3D.Welcome.Title"));
    welcome.innerHTML = `
      <header><strong>${t("F3D.Welcome.Title")}</strong></header>
      <ol>${[1, 2, 3, 4, 5].map((i) => `<li>${t(`F3D.Welcome.Tip${i}`)}</li>`).join("")}</ol>
      ${o.onCreateDemo ? `<p class="f3d-welcome-demo-hint">${t("F3D.Welcome.Demo")}</p>` : ""}
      <footer>${o.onCreateDemo ? `<button type="button" class="f3d-welcome-demo">${t("F3D.Demo.Button")}</button>` : ""}<button type="button" class="f3d-welcome-ok">${t("F3D.Welcome.Ok")}</button></footer>`;
    const done = () => {
      welcome?.remove();
      welcome = null;
      o.onWelcomeDone?.();
    };
    welcome.querySelector(".f3d-welcome-ok").addEventListener("click", done);
    // The demo scene: the card has done its job, and the scene it makes opens in this view.
    welcome.querySelector(".f3d-welcome-demo")?.addEventListener("click", () => {
      done();
      o.onCreateDemo();
    });
    root.appendChild(welcome);
  }

  /* ---------------------------------------------------------------------------------------- */
  /* GM: the building strip and the height painting tool                                      */
  /* ---------------------------------------------------------------------------------------- */

  let strip = null;
  let hint = null;
  let brush = null;
  let applyHeights = null;
  const cleanup = []; // what destroy() has to undo
  if (o.isGM) {
    // The building tools stay folded away until asked for (or while one of them is in use).
    const gmBtn = button("gm", t("F3D.HUD.GMTools"), (b) => {
      const open = !dock.classList.contains("f3d-gm-open");
      dock.classList.toggle("f3d-gm-open", open);
      setOn(b, open);
      relayout();
    }, { key: "gm" });
    setOn(gmBtn, false);
    sets.gm.append(gmBtn);
    if (o.onOpenForPlayers) sets.gm.append(button("players", t("F3D.HUD.OpenForPlayers"), () => o.onOpenForPlayers(), { key: "players" }));

    strip = el("div", "f3d-strip");
    strip.setAttribute("role", "toolbar");
    strip.setAttribute("aria-label", t("F3D.HUD.Group.Build"));
    const tag = el("span", "f3d-tag");
    tag.textContent = t("F3D.HUD.Group.Build");
    tag.setAttribute("aria-hidden", "true");
    const stepLabel = el("span", "f3d-step");
    stepLabel.textContent = `${t("F3D.HUD.Step")}: ${o.step} ${o.unitLabel ?? ""}`.trim();
    const paintBtn = button("heights", t("F3D.HUD.PaintHeights"), (b) => {
      state.painting = !state.painting;
      setOn(b, state.painting);
      root.classList.toggle("f3d-painting", state.painting);
      if (!state.painting) view.highlightCell(null);
      relayout();
    }, { key: "painting", cls: "f3d-text", text: t("F3D.HUD.Short.Heights") });
    setOn(paintBtn, false);
    applyHeights = (map) => {
      history.push(view.getHeights());
      view.setHeights(map);
      o.onHeightsChanged(view.getHeights());
      undoBtn.disabled = history.size === 0;
    };
    const undo = () => {
      const prev = history.pop();
      if (!prev) return;
      view.setHeights(prev);
      o.onHeightsChanged(view.getHeights());
      undoBtn.disabled = history.size === 0;
    };
    const auto = (mode) => applyHeights(autoHeightsFromWalls(o.getWalls(), view.grid, { mode, step: o.step }));
    const brushLabel = el("span", "f3d-field");
    brushLabel.textContent = t("F3D.HUD.Brush");
    brushLabel.setAttribute("aria-hidden", "true");
    brush = segmented("brush", t("F3D.HUD.Brush"), BRUSHES.map((n) => ({ value: n, text: String(n), label: `${t("F3D.HUD.Brush")}: ${n}×${n}` })), (n) => setBrush(n));
    brush.show(state.brush);
    const undoBtn = button("undo", t("F3D.HUD.Undo"), undo, { key: "undo", keys: "Ctrl+Z" });
    undoBtn.disabled = true;
    const assetsBtn = o.onToggleAssets
      ? button("assets", t("F3D.HUD.Assets"), (b) => {
        // the strip stays while the panel is open: its button is the way to close it
        const open = !!o.onToggleAssets();
        setOn(b, open);
        dock.classList.toggle("f3d-assets-open", open);
        relayout();
      }, { key: "assets", cls: "f3d-text", text: t("F3D.HUD.Short.Assets") })
      : null;
    if (assetsBtn) setOn(assetsBtn, false);
    strip.append(
      tag,
      ...(assetsBtn ? [assetsBtn, divider()] : []),
      paintBtn,
      brushLabel,
      brush.box,
      stepLabel,
      undoBtn,
      divider(),
      button(null, t("F3D.HUD.AutoOutside"), () => auto("outside"), { key: "autoOutside", cls: "f3d-text", text: t("F3D.HUD.Short.AutoOutside") }),
      button(null, t("F3D.HUD.AutoRooms"), () => auto("rooms"), { key: "autoRooms", cls: "f3d-text", text: t("F3D.HUD.Short.AutoRooms") }),
      button("flatten", t("F3D.HUD.Clear"), async () => {
        if (o.confirm && !(await o.confirm(t("F3D.HUD.ClearConfirm")))) return;
        if (destroyed) return;
        applyHeights(createHeightMap(view.grid.cols, view.grid.rows));
      }, { key: "clear", cls: "f3d-text f3d-danger" }),
      divider(),
      button("importHeights", t("F3D.HUD.ImportHeights"), () => o.onImportHeights(), { key: "importHeights", cls: "f3d-text", text: t("F3D.HUD.Short.ImportHeights") }),
      button("exportHeights", t("F3D.HUD.ExportHeights"), () => o.onExportHeights(), { key: "exportHeights", cls: "f3d-text", text: t("F3D.HUD.Short.ExportHeights") }),
    );
    hint = el("div", "f3d-hint");
    hint.textContent = t("F3D.HUD.PaintHint");
    dock.append(strip, hint);

    // Click (not drag) on a cell paints. Left = raise, right or Shift = lower.
    const canvas = view.renderer.domElement;
    let down = null;
    const onDown = (ev) => {
      down = { x: ev.clientX, y: ev.clientY, button: ev.button };
    };
    const onUp = (ev) => {
      if (!state.painting || !down) return;
      const moved = Math.hypot(ev.clientX - down.x, ev.clientY - down.y);
      const btn = down.button;
      down = null;
      if (moved > 4 || (btn !== 0 && btn !== 2)) return;
      const cell = view.pickCell(ev.clientX, ev.clientY);
      if (!cell) return;
      const delta = btn === 2 || ev.shiftKey ? -o.step : o.step;
      applyHeights(bumpBrush(view.getHeights(), cell.col, cell.row, state.brush, delta, { min: 0 }));
      view.highlightCell(cell);
    };
    const onMove = (ev) => {
      if (!state.painting || ev.buttons) return;
      view.highlightCell(view.pickCell(ev.clientX, ev.clientY));
    };
    const onMenu = (ev) => ev.preventDefault();
    const onKey = (ev) => {
      if (state.painting && (ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "z") {
        ev.preventDefault();
        ev.stopPropagation();
        undo();
      }
    };
    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointerup", onUp);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("contextmenu", onMenu);
    window.addEventListener("keydown", onKey, true);
    cleanup.push(() => {
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("contextmenu", onMenu);
      window.removeEventListener("keydown", onKey, true);
      // The overlay outlives the bar when the bar is rebuilt: leave no paint mode behind.
      if (state.painting) {
        state.painting = false;
        root.classList.remove("f3d-painting");
        view.highlightCell(null);
      }
    });
    state.undo = undo;
  }
  function setBrush(n) {
    if (!brush || !BRUSHES.includes(n)) return;
    state.brush = n;
    brush.show(n);
  }

  /* ---------------------------------------------------------------------------------------- */
  /* The two lists that open above the bar: levels, and the groups that did not fit            */
  /* ---------------------------------------------------------------------------------------- */

  const menus = { more: el("div", "f3d-menu f3d-more"), levels: el("div", "f3d-menu f3d-levels") };
  menus.more.setAttribute("aria-label", t("F3D.HUD.More"));
  menus.levels.setAttribute("role", "menu");
  menus.levels.setAttribute("aria-label", t("F3D.HUD.Levels"));
  for (const m of Object.values(menus)) m.hidden = true;
  let openMenu = null; // "more" | "levels" | null
  /** The button a list hangs from: the level button, unless it is itself inside the "more" list. */
  const opener = (name) => (name === "levels" && levelBtn && !menus.more.contains(levelBtn) ? levelBtn : moreBtn);
  const uiScale = () => {
    const s = Number.parseFloat(getComputedStyle(dock).getPropertyValue("--ui-scale"));
    return s > 0 ? s : 1;
  };

  function closeMenus({ focus = false } = {}) {
    if (!openMenu) return;
    const from = opener(openMenu);
    menus[openMenu].hidden = true;
    for (const b of [moreBtn, levelBtn]) b?.setAttribute("aria-expanded", "false");
    openMenu = null;
    if (focus) from.focus({ preventScroll: true });
  }
  function toggleMenu(name) {
    const was = openMenu;
    const from = opener(name); // before closing: the level button may be inside the list being closed
    closeMenus();
    if (was === name) return;
    const m = menus[name];
    if (name === "levels") {
      // Like the floors of a building: the highest on top, everything at once above them.
      const rows = [["all", t("F3D.HUD.AllLevels")], ...o.levels.map((lv, i) => [String(i), `≤ ${lv.name}`]).reverse()];
      m.replaceChildren(...rows.map(([value, text]) => {
        const it = el("button", "f3d-menu-item");
        it.type = "button";
        it.setAttribute("role", "menuitemradio");
        it.setAttribute("aria-checked", String(state.level === value));
        it.dataset.level = value;
        it.textContent = text;
        it.addEventListener("click", () => {
          setLevel(value);
          closeMenus({ focus: true });
        });
        return it;
      }));
    }
    m.hidden = false;
    openMenu = name;
    (name === "levels" ? levelBtn : moreBtn).setAttribute("aria-expanded", "true");
    // Above the bar, over the button it hangs from, pulled back inside the view where it would stick
    // out, and no taller than the room above the bar (a small window has little): it scrolls instead.
    const s = uiScale();
    const d = dock.getBoundingClientRect();
    const a = from.getBoundingClientRect();
    const v = root.getBoundingClientRect();
    m.style.maxHeight = `${Math.max(90, Math.min(440, Math.floor((bar.getBoundingClientRect().top - v.top) / s) - 14))}px`;
    const w = m.offsetWidth;
    const min = (v.left + 8 - d.left) / s;
    const max = (v.right - 8 - d.left) / s - w;
    const left = Math.max(min, Math.min((a.left + a.width / 2 - d.left) / s - w / 2, max));
    m.style.left = `${Math.round(left)}px`;
    m.style.bottom = `${bar.offsetHeight + 6}px`;
    if (name === "levels") m.querySelector('[aria-checked="true"]')?.focus({ preventScroll: true });
  }
  // In the "more" list, a GM or window button opens something of its own: the list gets out of the
  // way. The camera and view buttons leave it open, to set several things in a row.
  menus.more.addEventListener("click", (ev) => {
    if (ev.target.closest(".f3d-btn")?.closest('[data-set="gm"], [data-set="app"]')) closeMenus({ focus: true });
  });
  // A press anywhere else closes the open list; so does Esc, and the arrows walk the levels.
  const onDocDown = (ev) => {
    if (!openMenu) return;
    const tgt = ev.target;
    if (menus[openMenu].contains(tgt) || moreBtn.contains(tgt) || levelBtn?.contains(tgt)) return;
    closeMenus();
  };
  const onDockKey = (ev) => {
    if (!openMenu) return;
    if (ev.key === "Escape") {
      ev.preventDefault();
      ev.stopPropagation();
      closeMenus({ focus: true });
      return;
    }
    if (openMenu !== "levels" || (ev.key !== "ArrowUp" && ev.key !== "ArrowDown")) return;
    const items = [...menus.levels.children];
    const i = items.indexOf(document.activeElement);
    ev.preventDefault();
    ev.stopPropagation();
    items[(i + (ev.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus({ preventScroll: true });
  };
  document.addEventListener("pointerdown", onDocDown, true);
  dock.addEventListener("keydown", onDockKey);
  cleanup.push(() => document.removeEventListener("pointerdown", onDocDown, true));

  for (const k of GROUP_ORDER) bar.append(sets[k]);
  dock.append(bar, menus.more, menus.levels);

  /* ---------------------------------------------------------------------------------------- */
  /* Where the bar goes and what fits in it                                                   */
  /* ---------------------------------------------------------------------------------------- */

  /** A group with nothing to show takes no room (and draws no dividing line). */
  const syncEmpty = () => {
    for (const k of GROUP_ORDER) sets[k].hidden = ![...sets[k].children].some((c) => !c.hidden);
  };
  /** Put the groups where they belong: the folded ones in the "more" list, the rest in the bar. */
  const place = (folded) => {
    const focused = dock.contains(document.activeElement) ? document.activeElement : null;
    for (const k of GROUP_ORDER) (folded.includes(k) ? menus.more : bar).append(sets[k]);
    moreBtn.hidden = !folded.length;
    syncEmpty();
    state.folded = folded;
    if (focused && document.activeElement !== focused) focused.focus({ preventScroll: true });
  };

  /**
   * Measure and place: the bar above Foundry's hotbar (or at the bottom of the view), the groups
   * that do not fit in the "more" list, and the room the side panels have. Runs by itself when the
   * view or the bar changes size; call it when something outside moved (Foundry's hotbar, its
   * sidebar, the interface scale).
   */
  function layout() {
    if (destroyed || !root.isConnected) return;
    const v = root.getBoundingClientRect();
    if (!v.width || !v.height) return; // hidden: nothing to measure
    const s = uiScale();
    const d = o.getDock?.() ?? {};
    const obstacles = d.obstacles ?? [];
    const opts = { gap: GAP * s, margin: MARGIN * s, fallback: MARGIN * s };
    // First where it would stand with the whole width, to know which boxes reach its height.
    const first = dockPlace(v, d.anchor ?? null, opts);
    const bottom = v.bottom - first.bottom;
    const band = { top: bottom - bar.offsetHeight * s, bottom };
    const at = dockPlace(v, d.anchor ?? null, { ...opts, keepOut: clearSpan(obstacles, band, v.left + first.center) });
    // It glides when what it sits on moves, but not when the view itself changed size.
    const box = [v.left, v.top, v.width, v.height].join();
    dock.classList.toggle("f3d-settled", box === lastBox);
    lastBox = box;
    dock.style.bottom = `${Math.round(at.bottom)}px`;
    dock.style.left = `${Math.round(at.center)}px`;
    dock.style.width = `${Math.floor(at.width / s)}px`;

    // Everything back in the bar to measure it whole, then fold what does not fit.
    if (state.folded.length) place([]);
    else syncEmpty();
    const widths = {};
    for (const k of GROUP_ORDER) widths[k] = sets[k].hidden ? 0 : sets[k].offsetWidth;
    const cs = getComputedStyle(bar);
    const px = (name) => Number.parseFloat(cs[name]) || 0;
    const gap = px("columnGap");
    moreBtn.hidden = false;
    sets.end.hidden = false;
    const more = sets.end.offsetWidth - widths.end + (widths.end ? 0 : gap);
    moreBtn.hidden = true;
    syncEmpty();
    const folded = foldGroups(widths, {
      available: Math.floor(at.width / s), gap, more,
      padding: px("paddingLeft") + px("paddingRight") + px("borderLeftWidth") + px("borderRightWidth"),
    });
    if (folded.length) place(folded);
    if (openMenu && (openMenu === "more" ? !folded.length : true)) closeMenus();

    // The side panels (shortcuts, 3D assets) end above the toolbar and beside what Foundry draws.
    // (Worked out from where the toolbar was just put: its own box lags behind while it glides.)
    const top = v.bottom - Math.round(at.bottom) - dock.offsetHeight * s;
    root.style.setProperty("--f3d-dock-top", `${Math.max(0, Math.round(v.bottom - top))}px`);
    // On the left the shortcuts panel, as tall as its text; on the right the asset panel, top to bottom.
    const mid = (v.left + v.right) / 2;
    const helpTop = helpPanel ? Math.max(v.top, top - MARGIN - helpPanel.offsetHeight) : v.top + PANEL_TOP;
    const left = clearSpan(obstacles, { top: helpTop, bottom: top }, mid);
    const right = clearSpan(obstacles, { top: v.top + PANEL_TOP, bottom: top }, mid);
    root.style.setProperty("--f3d-side-left", `${Math.round(Math.max(0, (left.left ?? v.left) - v.left) + MARGIN)}px`);
    root.style.setProperty("--f3d-side-right", `${Math.round(Math.max(0, v.right - (right.right ?? v.right)) + MARGIN)}px`);
  }
  let queued = false;
  let lastBox = "";
  /** Lay out again once the current change is through (several changes in a row cost one pass). */
  function relayout() {
    if (queued || destroyed) return;
    queued = true;
    Promise.resolve().then(() => {
      queued = false;
      layout();
    });
  }
  layout();
  // The view (a window that can be resized) or the bar (a longer level name, a font that arrived)
  // changed size; a class on the overlay changed what shows (painting, placing, windowed).
  if (typeof ResizeObserver === "function") {
    const sizes = new ResizeObserver(relayout);
    sizes.observe(root);
    sizes.observe(bar);
    if (strip) sizes.observe(strip);
    cleanup.push(() => sizes.disconnect());
  }
  if (typeof MutationObserver === "function") {
    const classes = new MutationObserver(relayout);
    classes.observe(root, { attributes: true, attributeFilter: ["class"] });
    cleanup.push(() => classes.disconnect());
  }

  return {
    element: dock,
    state,
    history,
    /** Find a control by its data-key, wherever it is (bar, building strip or the "more" list). */
    button: (key) => dock.querySelector(`[data-key="${key}"]`),
    /** Light up the Move button while move mode is on. */
    setMoveActive: (on) => moveBtn && setOn(moveBtn, on),
    /** Is there a token to move: the Move button is dimmed and explains itself when there is not. */
    setMoveEnabled,
    /** Walls "up", "cutaway" or "down" (saved through onViewSettings unless persist is false). */
    setCutMode,
    /** The C key: the next of the three wall modes. */
    cycleWalls,
    /** Height brush: 1, 3 or 5 squares wide. */
    setBrush,
    /** GM: replace the painted heights, as one step of Undo (null for a player). */
    applyHeights,
    /** Visible levels: "all", or the index of the highest one shown. */
    setLevel,
    /** Follow the camera mode chosen elsewhere (the settings window). */
    setTactics,
    /** Follow the small-window state chosen elsewhere. */
    setWindowed: (on) => windowBtn && setOn(windowBtn, on),
    layout,
    toggleHelp,
    closeMenus,
    destroy: () => {
      destroyed = true;
      for (const undo of cleanup) undo();
      helpPanel?.remove();
      welcome?.remove();
      dock.remove();
      for (const name of ["--f3d-dock-top", "--f3d-side-left", "--f3d-side-right"]) root.style.removeProperty(name);
    },
  };
}

function el(tag, cls) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  return e;
}

function esc(text) {
  return String(text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}
