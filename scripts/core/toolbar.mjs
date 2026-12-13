/**
 * Pure helpers for the toolbar: which groups fold into the "more" menu when the bar does not fit,
 * and where the bar sits above Foundry's own bottom bar. No DOM here, so vitest can check it.
 */

/** Groups in the order they leave the bar when room runs out. "play" (Move) and "end" (more, close) never leave. */
export const FOLD_ORDER = ["gm", "app", "view", "camera"];

/** Groups in the order they are laid out in the bar. */
export const GROUP_ORDER = ["play", "camera", "view", "gm", "app", "end"];

/**
 * Decide which groups fold away so the bar fits.
 * @param {Record<string, number>} widths  natural width of each group that exists, in px
 * @param {object} o
 * @param {number} o.available   room for the whole bar, px
 * @param {number} [o.gap]       what a divider between two groups takes, px
 * @param {number} [o.padding]   the bar's own padding and border, both sides together, px
 * @param {number} [o.more]      how much wider the "end" group gets once the "more" button shows, px
 * @param {string[]} [o.order]   fold order
 * @returns {string[]} the groups to fold, first folded first (empty when everything fits)
 */
export function foldGroups(widths, { available, gap = 0, padding = 0, more = 0, order = FOLD_ORDER } = {}) {
  const shown = new Set(Object.keys(widths).filter((k) => widths[k] > 0));
  const folded = [];
  const total = () => {
    let sum = padding + (folded.length ? more : 0);
    for (const k of shown) sum += widths[k];
    return sum + Math.max(0, shown.size - 1) * gap;
  };
  if (!Number.isFinite(available)) return folded;
  for (const k of order) {
    if (total() <= available) break;
    if (!shown.has(k)) continue;
    shown.delete(k);
    folded.push(k);
  }
  return folded;
}

/**
 * How far the bar may spread sideways: the nearest edge, on each side of `center`, of the boxes
 * that reach the bar's height (Foundry's players list, its sidebar). Boxes above or below the
 * band, empty boxes and boxes lying across the centre do not count.
 * @param {({left:number, right:number, top:number, bottom:number}|null)[]} boxes
 * @param {{top:number, bottom:number}} band   the bar's top and bottom
 * @param {number} center                      x the bar is centred on
 * @returns {{left?:number, right?:number}} for dockPlace's keepOut
 */
export function clearSpan(boxes, band, center) {
  const out = {};
  for (const b of boxes ?? []) {
    if (!b || b.right <= b.left || b.bottom <= b.top) continue;
    if (b.top >= band.bottom || b.bottom <= band.top) continue;
    if (b.right <= center) out.left = Math.max(out.left ?? -Infinity, b.right);
    else if (b.left >= center) out.right = Math.min(out.right ?? Infinity, b.left);
  }
  return out;
}

/**
 * Where the bar goes: its distance from the bottom of the view and the room it may take, given
 * the box of the view and the box of whatever it must sit above (Foundry's hotbar).
 * @param {{left:number, right:number, top:number, bottom:number}} view   the 3D view's box
 * @param {{left:number, right:number, top:number, bottom:number}|null} anchor  the bar to sit above; null when there is none
 * @param {object} [o]
 * @param {number} [o.gap]        space between the anchor and the bar
 * @param {number} [o.margin]     space kept at the sides of the view
 * @param {number} [o.fallback]   distance from the bottom when there is no usable anchor
 * @param {{left?:number, right?:number}} [o.keepOut]  x positions the bar must stay between (Foundry's side columns)
 * @returns {{bottom:number, center:number, width:number}} bottom: px above the view's bottom edge;
 *   center: px from the view's left edge; width: the room for the bar
 */
export function dockPlace(view, anchor, { gap = 8, margin = 12, fallback = 12, keepOut = {} } = {}) {
  const vw = view.right - view.left;
  const usable = !!anchor && anchor.bottom > anchor.top && anchor.right > anchor.left
    && anchor.top > view.top && anchor.top <= view.bottom && anchor.left < view.right && anchor.right > view.left;
  const min = Math.max(view.left + margin, Number.isFinite(keepOut.left) ? keepOut.left + margin : -Infinity);
  const max = Math.min(view.right - margin, Number.isFinite(keepOut.right) ? keepOut.right - margin : Infinity);
  if (max <= min) return { bottom: usable ? view.bottom - anchor.top + gap : fallback, center: vw / 2, width: Math.max(0, vw - 2 * margin) };
  // Centred on the anchor when there is one, pulled inside the free span when it would stick out.
  let center = usable ? (anchor.left + anchor.right) / 2 : (min + max) / 2;
  center = Math.min(Math.max(center, min), max);
  const width = 2 * Math.min(center - min, max - center);
  return { bottom: usable ? view.bottom - anchor.top + gap : fallback, center: center - view.left, width: Math.max(0, width) };
}
