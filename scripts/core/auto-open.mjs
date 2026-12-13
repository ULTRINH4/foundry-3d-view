/**
 * "Open the 3D view for the players": when a client opens the view by itself. Pure.
 *
 * Two things can ask for it:
 *  - the scene is marked "open in 3D for players": asked when the player arrives at the scene, or
 *    when the GM turns the mark on while the player is there;
 *  - the GM presses "Open for players": asked right then, with a message to the players' clients.
 * Either way the GM's own view is left alone, a player can close the view again, and a player who
 * turned "let the GM open the 3D view for me" off keeps deciding alone.
 */

/** Message the GM's client sends to the others (through the module's socket). */
export const OPEN_REQUEST = "open";

/** Scene flag: flags.foundry-3d-view.autoOpen (a checkbox in the Scene configuration). */
export const AUTO_OPEN_FLAG = "autoOpen";

/**
 * May this client open the view by itself right now?
 * @param {object} c
 * @param {boolean} c.isGM        this user is a GM
 * @param {boolean} c.allowed     the player's own option (default on)
 * @param {boolean} c.isOpen      the view is open (or opening) already
 * @param {boolean} c.supported   the viewed scene has a grid the view can draw
 */
export function canAutoOpen({ isGM = false, allowed = true, isOpen = false, supported = true } = {}) {
  return !isGM && !!allowed && !isOpen && !!supported;
}

/**
 * The canvas is ready on a scene. Opens once for each arrival: Foundry redraws the same scene
 * for many reasons (a new background, a changed grid), and that must not reopen a view the
 * player closed.
 * @param {string|null} lastSceneId  the scene this client was on at the last call
 * @param {object} now               { sceneId, marked, ...client (see canAutoOpen) }
 * @returns {{open:boolean, lastSceneId:string|null}}
 */
export function autoOpenOnArrival(lastSceneId, { sceneId = null, marked = false, ...client } = {}) {
  const arrived = !!sceneId && sceneId !== lastSceneId;
  return { open: arrived && !!marked && canAutoOpen(client), lastSceneId: sceneId };
}

/**
 * A message from another client. Only a GM's request for the scene this client is viewing counts.
 * @param {object} message          { action, sceneId }
 * @param {object} c                { senderIsGM, viewedSceneId, ...client (see canAutoOpen) }
 */
export function autoOpenOnRequest(message, { senderIsGM = false, viewedSceneId = null, ...client } = {}) {
  return message?.action === OPEN_REQUEST && !!senderIsGM && !!viewedSceneId && message.sceneId === viewedSceneId && canAutoOpen(client);
}
