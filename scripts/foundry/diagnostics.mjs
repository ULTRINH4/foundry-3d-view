/**
 * "Copy diagnostics": gathers what a bug report needs (versions, graphics card, frame rate, this
 * module's settings, the active modules) and puts it on the clipboard as a few lines of text.
 * What goes in, and what is kept out, is decided in scripts/core/diagnostics.mjs.
 */
import { MODULE_ID, GRID_TYPE } from "../core/constants.mjs";
import { formatDiagnostics } from "../core/diagnostics.mjs";
import { currentDarkness } from "./controller-helpers.mjs";

/** The graphics card and WebGL version, read from the open view or from a throwaway canvas. */
function graphicsInfo(view) {
  let gl = view?.renderer?.getContext?.() ?? null;
  let spare = null;
  if (!gl || gl.isContextLost?.()) {
    spare = document.createElement("canvas");
    gl = spare.getContext("webgl2") ?? spare.getContext("webgl");
  }
  if (!gl) return null;
  try {
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    return {
      renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
      version: gl.getParameter(gl.VERSION),
      maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE),
    };
  } catch {
    return null;
  } finally {
    if (spare) gl.getExtension("WEBGL_lose_context")?.loseContext(); // give the spare context back now
  }
}

function sceneInfo() {
  const scene = canvas?.scene;
  const d = canvas?.dimensions;
  if (!scene || !d) return null;
  const type = scene.grid?.type ?? canvas.grid?.type;
  const grid = type === GRID_TYPE.SQUARE ? "square" : type === GRID_TYPE.GRIDLESS ? "gridless" : `other (type ${type})`;
  return {
    grid,
    size: d.size,
    cols: Math.round(d.sceneWidth / d.size),
    rows: Math.round(d.sceneHeight / d.size),
    walls: scene.walls?.size ?? 0,
    tokens: scene.tokens?.size ?? 0,
    tiles: scene.tiles?.size ?? 0,
    lights: scene.lights?.size ?? 0,
    levels: scene.levels?.size ?? 1,
    darkness: currentDarkness(),
  };
}

/** Every setting of this module that has a name (the ones in "Configure 3D View"), as it is now. */
function settingsInfo() {
  const out = [];
  for (const [id, def] of game.settings.settings) {
    if (!id.startsWith(`${MODULE_ID}.`) || !def.name) continue;
    const key = id.slice(MODULE_ID.length + 1);
    let value;
    try {
      value = game.settings.get(MODULE_ID, key);
    } catch {
      continue;
    }
    out.push({ key, value, choices: def.choices ?? null, scope: def.scope });
  }
  return out.sort((a, b) => a.key.localeCompare(b.key));
}

/** The facts, as scripts/core/diagnostics.mjs wants them. */
export function collectDiagnostics(controller) {
  const view = controller?.view ?? null;
  const size = view?.renderer?.domElement;
  return {
    module: { id: MODULE_ID, version: game.modules.get(MODULE_ID)?.version },
    foundry: { version: game.version ?? game.release?.version, generation: game.release?.generation },
    system: game.system ? { id: game.system.id, version: game.system.version } : null,
    isGM: !!game.user?.isGM,
    browser: navigator.userAgent,
    graphics: graphicsInfo(view),
    screen: { width: window.screen?.width ?? 0, height: window.screen?.height ?? 0, pixelRatio: window.devicePixelRatio ?? 1 },
    view: view
      ? {
        fps: view.fps,
        quality: view.options.quality,
        pixelRatio: view.renderer.getPixelRatio(),
        width: size?.clientWidth ?? 0,
        height: size?.clientHeight ?? 0,
        contextLost: !!view.contextLost,
        drawCalls: view.renderer.info?.render?.calls,
      }
      : null,
    scene: sceneInfo(),
    settings: settingsInfo(),
    modules: [...(game.modules?.values() ?? [])].filter((m) => m?.active).map((m) => ({ id: m.id, version: m.version })),
  };
}

/**
 * Copy the diagnostics to the clipboard and say so. When the browser refuses the clipboard, the
 * text goes to the console instead.
 * @returns {Promise<string>} the text
 */
export async function copyDiagnostics(controller) {
  const text = formatDiagnostics(collectDiagnostics(controller));
  try {
    if (game.clipboard?.copyPlainText) await game.clipboard.copyPlainText(text);
    else await navigator.clipboard.writeText(text);
    ui.notifications.info(game.i18n.localize("F3D.Diag.Copied"));
  } catch (err) {
    console.log(text);
    console.warn(`${MODULE_ID} | clipboard`, err);
    ui.notifications.warn(game.i18n.localize("F3D.Diag.Failed"));
  }
  return text;
}
