/**
 * What the 3D view's toolbar needs to know about Foundry's own interface, read from the page:
 * where the hotbar is (the bar sits right above it), what stands at the sides (the bar and the
 * side panels keep clear of it), and whether the interface is in its light theme.
 *
 * Foundry has no single hook for "the interface moved": the hotbar changes rows with the window
 * width, slides aside for chat cards, and the sidebar slides open over a quarter of a second. So
 * the controller looks a few times a second and lays the toolbar out again when anything changed.
 */

/** Things at the sides of the screen that the toolbar must not run under. */
const SIDE_IDS = ["players", "scene-controls", "scene-navigation", "sidebar-tabs", "camera-views"];
/** How deep to look inside one of them for the parts that are really there (see solidBoxes). */
const MAX_DEPTH = 4;

/** The box of an element in page pixels, or null when it is missing or takes no room. */
function box(el) {
  // Before its first render an interface part is an empty <template> placeholder: no box.
  const r = el?.getBoundingClientRect?.();
  return r && r.width > 0 && r.height > 0 ? { left: r.left, right: r.right, top: r.top, bottom: r.bottom } : null;
}

/**
 * The boxes of what is really there inside a part of Foundry's interface. Foundry lays its
 * interface out in frames that let clicks through to the map (pointer-events: none) and are often
 * much larger, or smaller, than what they show: the scene controls' frame runs down the whole
 * screen, the players list is wider than its frame. What is drawn inside them catches the pointer.
 * So: a frame that lets clicks through is looked into, and the first parts that do not are the boxes.
 */
function solidBoxes(el, out, depth = 0) {
  if (!el) return out;
  if (getComputedStyle(el).pointerEvents === "none") {
    if (depth < MAX_DEPTH) for (const child of el.children) solidBoxes(child, out, depth + 1);
    return out;
  }
  const b = box(el);
  if (b) out.push(b);
  return out;
}

/**
 * @returns {{anchor: {left:number,right:number,top:number,bottom:number}|null, obstacles: object[]}}
 *   anchor: Foundry's hotbar; obstacles: the players list, scene controls, scene navigation,
 *   sidebar, camera dock and the chat input beside the sidebar. Not the chat cards that come up
 *   above that input for a few seconds: the bar would jump aside at every message.
 */
export function interfaceBoxes() {
  const obstacles = [];
  for (const id of SIDE_IDS) solidBoxes(document.getElementById(id), obstacles);
  solidBoxes(document.querySelector("#chat-notifications .chat-input"), obstacles);
  // The open sidebar counts whole: with the chat in it, it lets clicks through too, and looking
  // inside would mean every message (folded away, it lies beyond the edge of the screen).
  const open = box(document.getElementById("sidebar-content"));
  if (open) obstacles.push(open);
  return { anchor: box(document.getElementById("hotbar")), obstacles };
}

/** Is Foundry's interface (not its windows) in the light theme. No theme class means dark. */
export function interfaceIsLight() {
  return !!document.getElementById("interface")?.classList.contains("theme-light");
}

/**
 * Everything above as one string, plus the interface scale: when it differs from the last one,
 * something moved and the toolbar has to be laid out again.
 * @param {{anchor: object|null, obstacles: object[]}} boxes
 */
export function interfaceSignature({ anchor, obstacles }) {
  const one = (b) => (b ? [b.left, b.top, b.right, b.bottom].map(Math.round).join(",") : "-");
  return `${one(anchor)}|${obstacles.map(one).join(";")}|${document.body.style.getPropertyValue("--ui-scale")}`;
}
