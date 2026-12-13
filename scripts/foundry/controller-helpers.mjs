/**
 * Small Foundry lookups shared by the controller and its parts: the module settings read as view
 * options, the scene's fog and darkness, a token's sight range, data paths, a confirm dialog.
 */
import { MODULE_ID, GRID_TYPE } from "../core/constants.mjs";
import { resolveSceneStyle } from "../core/library.mjs";
import { sceneStyleFlags } from "./scene-config.mjs";

export const t = (key) => game.i18n.localize(key);

/** Does this scene keep fog exploration (v13+: scene.fog.exploration; older: fogExploration)? */
export function fogExplorationOn() {
  const fog = canvas.scene?.fog;
  // v14: fog.mode (0 = disabled; fog.exploration is deprecated there). v13: fog.exploration.
  if (fog && "mode" in fog) return fog.mode !== (CONST.FOG_EXPLORATION_MODES?.DISABLED ?? 0);
  return (fog?.exploration ?? canvas.scene?.fogExploration) !== false;
}

/** View options that come from the (scene-resolved) wall style. */
export const STYLE_OPTION_KEYS = ["wallMode", "wallTexture", "doorTexture", "windowTexture", "glassTexture", "wallTextureScale", "wallTextureFit", "doorTextureMode"];

/** Client ambience toggles. */
export function ambienceSettings() {
  return {
    wallShading: game.settings.get(MODULE_ID, "wallShading"),
    lightFlicker: game.settings.get(MODULE_ID, "lightFlicker"),
    weather3d: game.settings.get(MODULE_ID, "weather3d"),
    dust3d: game.settings.get(MODULE_ID, "dust3d"),
    shadows3d: game.settings.get(MODULE_ID, "shadows3d"),
  };
}

/** World wall settings, overridden by the current scene's theme and picks. */
export function wallStyle() {
  return resolveSceneStyle(worldWallStyle(), sceneStyleFlags(canvas?.scene));
}

export function worldWallStyle() {
  return {
    wallMode: game.settings.get(MODULE_ID, "wallMode"),
    wallTexture: game.settings.get(MODULE_ID, "wallTexture"),
    doorTexture: game.settings.get(MODULE_ID, "doorTexture"),
    wallTextureScale: Number(game.settings.get(MODULE_ID, "wallTextureScale")) || 1,
    wallTextureFit: game.settings.get(MODULE_ID, "wallTextureFit"),
    doorTextureMode: game.settings.get(MODULE_ID, "doorTextureMode"),
    windowTexture: game.settings.get(MODULE_ID, "windowTexture"),
    glassTexture: game.settings.get(MODULE_ID, "glassTexture"),
    windowOpenings: game.settings.get(MODULE_ID, "windowOpenings"),
    invisibleWalls: game.settings.get(MODULE_ID, "invisibleWalls"),
    useLevelHeight: game.settings.get(MODULE_ID, "useLevelHeight"),
  };
}

/**
 * Is the GM currently seeing through tokens? canvas.visibility.tokenVision only mirrors the scene
 * setting; what matters is whether any vision source is active (a selected token with vision).
 */
export function gmLooksThroughTokens() {
  if (!canvas.scene?.tokenVision || !canvas.visibility?.tokenVision) return false;
  for (const src of canvas.effects?.visionSources?.values?.() ?? []) if (src?.active) return true;
  return false;
}

export function isSupportedGrid(scene) {
  const type = scene.grid?.type ?? canvas.grid?.type;
  return type === GRID_TYPE.SQUARE || type === GRID_TYPE.GRIDLESS;
}

/** Live darkness (animated transitions included) with fallbacks for older APIs. */
export function currentDarkness() {
  const d = canvas.environment?.darknessLevel ?? canvas.darknessLevel ?? canvas.scene?.environment?.darknessLevel ?? canvas.scene?.darkness ?? 0;
  return Number(d) || 0;
}

/** Token sight range in px (Infinity when unlimited). */
export function sightRadiusPx(doc) {
  const range = Number(doc.sight?.range);
  if (!Number.isFinite(range) || range <= 0) return Infinity;
  return (range / canvas.dimensions.distance) * canvas.dimensions.size;
}

/** Foundry stores paths relative to the data folder; make them loadable by three.js. */
export function resolveSrc(src) {
  if (!src || typeof src !== "string") return src;
  if (/^(https?:|data:|blob:|\/|f3d:)/i.test(src)) return src; // f3d: = the module's texture library
  const route = foundry.utils?.getRoute;
  return route ? route(src) : `/${src}`;
}

export async function confirmDialog(message) {
  const DialogV2 = foundry.applications?.api?.DialogV2;
  if (DialogV2) return !!(await DialogV2.confirm({ window: { title: game.i18n.localize("F3D.Title") }, content: `<p>${message}</p>` }));
  return window.confirm(message);
}
