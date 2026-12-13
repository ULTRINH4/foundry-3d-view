/**
 * "Open the 3D view for the players", two ways:
 *  - a scene marked "Open in 3D for players" (Scene configuration): a player who arrives at it
 *    gets the view opened, and so do the players already there when the GM turns the mark on;
 *  - the GM's "Open for players" button in the 3D toolbar: every player viewing this scene gets
 *    it opened right then (a message through the module's socket).
 * The GM's own view is never opened this way; a player can close the view again, and can turn
 * the whole thing off for themselves ("Let the GM open the 3D view for me"). When a client may
 * open is decided in scripts/core/auto-open.mjs.
 */
import { MODULE_ID } from "../core/constants.mjs";
import { OPEN_REQUEST, AUTO_OPEN_FLAG, canAutoOpen, autoOpenOnArrival, autoOpenOnRequest } from "../core/auto-open.mjs";
import { isSupportedGrid } from "./controller-helpers.mjs";

const SOCKET = `module.${MODULE_ID}`;

/** Listen for arrivals at a scene, for the scene's mark being turned on, and for the GM's button. */
export function installAutoOpen(controller) {
  let lastSceneId = null;
  const client = () => ({
    isGM: game.user.isGM,
    allowed: game.settings.get(MODULE_ID, "autoOpen"),
    isOpen: controller.isOpen || !!controller._opening,
    supported: !!canvas?.ready && !!canvas.scene && isSupportedGrid(canvas.scene),
  });
  const marked = (scene) => scene?.getFlag(MODULE_ID, AUTO_OPEN_FLAG) === true;

  Hooks.on("canvasReady", () => {
    const now = autoOpenOnArrival(lastSceneId, { sceneId: canvas.scene?.id ?? null, marked: marked(canvas.scene), ...client() });
    lastSceneId = now.lastSceneId;
    if (now.open) controller.open();
  });
  Hooks.on("updateScene", (doc, changes) => {
    if (doc.id !== canvas?.scene?.id || changes.flags?.[MODULE_ID]?.[AUTO_OPEN_FLAG] !== true) return;
    if (canAutoOpen(client())) controller.open();
  });
  Hooks.once("ready", () => {
    game.socket?.on(SOCKET, async (message) => {
      const sender = game.users?.get(message?.userId);
      if (!autoOpenOnRequest(message, { senderIsGM: !!sender?.isGM, viewedSceneId: canvas?.scene?.id ?? null, ...client() })) return;
      await controller.open();
      if (controller.isOpen) ui.notifications.info(game.i18n.format("F3D.Notify.OpenedByGM", { name: sender.name }));
    });
  });
}

/**
 * The GM's button: ask every player viewing this scene to open the 3D view.
 * @returns {number} how many players are on the scene (0 for a player, who cannot ask)
 */
export function openForPlayers() {
  if (!game.user.isGM || !canvas?.scene) return 0;
  const here = game.users.filter((u) => u.active && !u.isGM && u.viewedScene === canvas.scene.id).length;
  game.socket?.emit(SOCKET, { action: OPEN_REQUEST, sceneId: canvas.scene.id, userId: game.user.id });
  ui.notifications.info(here ? game.i18n.format("F3D.Notify.OpenedForPlayers", { count: here }) : game.i18n.localize("F3D.Notify.NoPlayersHere"));
  return here;
}
