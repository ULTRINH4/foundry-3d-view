/**
 * "Create demo scene": turns the files in assets/demo into a real scene of this world (walls,
 * doors, windows, lights, heights, a look, tokens and 3D props), so a GM can try the 3D view
 * without drawing a map first. The scene is shown to this GM only: it is viewed, not activated.
 */
import { MODULE_ID } from "../core/constants.mjs";
import {
  DEMO_FLAG, demoShift, demoSceneData, demoLevelData, demoWalls, demoActors, demoTokens, demoTiles, demoLights, demoActorType,
} from "../core/demo-scene.mjs";

const t = (k) => game.i18n.localize(k);
const SCENE_JSON = new URL("../../assets/demo/scene.json", import.meta.url).href;

let running = null;

/** The demo scene of this world, when it was made before. */
export function findDemoScene() {
  return game.scenes?.find((s) => s.getFlag(MODULE_ID, DEMO_FLAG)) ?? null;
}

/**
 * Make the demo scene (or find the one made before), show it to this GM and open the 3D view.
 * Two clicks make one scene.
 * @param {object} [o]
 * @param {boolean} [o.show=true]  view the scene and open the 3D view when it is ready
 * @returns {Promise<Scene|null>}  the scene; null for a player or when it could not be made
 */
export function createDemoScene(o) {
  running ??= make(o).finally(() => (running = null));
  return running;
}

async function make({ show = true } = {}) {
  if (!game.user?.isGM) {
    ui.notifications.warn(t("F3D.Demo.GmOnly"));
    return null;
  }
  let scene = findDemoScene();
  const existed = !!scene;
  if (!scene) {
    try {
      scene = await build();
    } catch (err) {
      console.error(`${MODULE_ID} | demo scene`, err);
      ui.notifications.error(game.i18n.format("F3D.Demo.Failed", { error: err?.message ?? String(err) }));
      return null;
    }
  }
  if (show) {
    await scene.view();
    await game.modules.get(MODULE_ID)?.api?.open();
  }
  ui.notifications.info(t(existed ? "F3D.Demo.Exists" : "F3D.Demo.Created"));
  return scene;
}

async function build() {
  const res = await fetch(SCENE_JSON);
  if (!res.ok) throw new Error(`assets/demo/scene.json: HTTP ${res.status}`);
  const json = await res.json();
  const names = Object.fromEntries(json.tokens.map((tok) => [tok.key, t(`F3D.Demo.Token.${tok.key}`)]));
  const scene = await Scene.create(demoSceneData(json, { name: t("F3D.Demo.SceneName") }));
  try {
    // v14 keeps the map on the scene's level; creating the scene with `background` does not fill it
    if (scene.levels?.size && scene.initialLevel) await scene.initialLevel.update(demoLevelData(json));
    const shift = demoShift(json, scene.getDimensions?.() ?? scene.dimensions);
    await scene.createEmbeddedDocuments("Wall", demoWalls(json, shift));
    await scene.createEmbeddedDocuments("Token", demoTokens(json, { ...shift, names, actorIds: await actorIds(json, names) }));
    await scene.createEmbeddedDocuments("Tile", demoTiles(json, shift));
    await scene.createEmbeddedDocuments("AmbientLight", demoLights(json, shift));
  } catch (err) {
    await scene.delete().catch(() => {}); // half a scene helps nobody: the next try starts clean
    throw err;
  }
  return scene;
}

/** Token key -> actor id: the demo's actors from an earlier time, the rest made now in one folder. */
async function actorIds(json, names) {
  const ids = {};
  for (const actor of game.actors ?? []) {
    const key = actor.getFlag(MODULE_ID, DEMO_FLAG);
    if (key) ids[key] ??= actor.id;
  }
  const tokens = json.tokens.filter((tok) => !ids[tok.key]);
  if (!tokens.length) return ids;
  try {
    const type = demoActorType(game.documentTypes?.Actor ?? [], CONFIG.Actor?.defaultType);
    const folder = game.folders?.find((f) => f.type === "Actor" && f.getFlag(MODULE_ID, DEMO_FLAG))
      ?? (await Folder.create({ name: t("F3D.Demo.SceneName"), type: "Actor", flags: { [MODULE_ID]: { [DEMO_FLAG]: true } } }));
    const made = await Actor.createDocuments(demoActors({ ...json, tokens }, { type, folder: folder?.id ?? null, names }));
    for (const actor of made) ids[actor.getFlag(MODULE_ID, DEMO_FLAG)] = actor.id;
  } catch (err) {
    // A game system can refuse a bare actor: the tokens are then placed without one.
    console.warn(`${MODULE_ID} | demo actors`, err);
  }
  return ids;
}
