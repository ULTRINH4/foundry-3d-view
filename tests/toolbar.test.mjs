import { describe, it, expect } from "vitest";
import { foldGroups, dockPlace, clearSpan, FOLD_ORDER, GROUP_ORDER } from "../scripts/core/toolbar.mjs";

const WIDTHS = { play: 120, camera: 200, view: 250, gm: 80, app: 110, end: 40 };

describe("which groups leave the bar when it does not fit", () => {
  it("folds nothing while everything fits", () => {
    // 800 of groups + 5 dividers of 10 + 12 of padding = 862
    expect(foldGroups(WIDTHS, { available: 862, gap: 10, padding: 12, more: 36 })).toEqual([]);
    expect(foldGroups(WIDTHS, { available: 5000, gap: 10, padding: 12, more: 36 })).toEqual([]);
  });

  it("folds the GM group first, then the quiet buttons, then walls and levels, then the camera", () => {
    const o = { gap: 10, padding: 12, more: 36 };
    expect(foldGroups(WIDTHS, { ...o, available: 861 })).toEqual(["gm"]);
    // without gm: 720 + 4*10 + 12 + 36 = 808
    expect(foldGroups(WIDTHS, { ...o, available: 808 })).toEqual(["gm"]);
    expect(foldGroups(WIDTHS, { ...o, available: 807 })).toEqual(["gm", "app"]);
    // without gm, app: 610 + 3*10 + 12 + 36 = 688
    expect(foldGroups(WIDTHS, { ...o, available: 687 })).toEqual(["gm", "app", "view"]);
    // without gm, app, view: 360 + 2*10 + 12 + 36 = 428
    expect(foldGroups(WIDTHS, { ...o, available: 427 })).toEqual(["gm", "app", "view", "camera"]);
  });

  it("never folds Move or the end of the bar, however little room there is", () => {
    const folded = foldGroups(WIDTHS, { available: 10, gap: 10, padding: 12, more: 36 });
    expect(folded).toEqual(FOLD_ORDER);
    expect(folded).not.toContain("play");
    expect(folded).not.toContain("end");
  });

  it("counts the room the more button itself takes", () => {
    // Everything fits in 862, but one px less folds gm, and then the more button (36) has to fit too.
    const tight = { play: 100, gm: 30, end: 40 }; // 170 + 2*10 = 190
    expect(foldGroups(tight, { available: 190, gap: 10, more: 100 })).toEqual([]);
    expect(foldGroups(tight, { available: 189, gap: 10, more: 100 })).toEqual(["gm"]); // 140 + 10 + 100 = 250: still too wide, nothing left to fold
  });

  it("skips groups that are not there (a player has no GM group)", () => {
    const player = { play: 120, camera: 200, view: 250, app: 110, end: 40 };
    expect(foldGroups(player, { available: 700, gap: 10, padding: 12, more: 36 })).toEqual(["app"]);
    expect(foldGroups({ ...player, gm: 0 }, { available: 700, gap: 10, padding: 12, more: 36 })).toEqual(["app"]);
  });

  it("folds nothing when the room is unknown", () => {
    expect(foldGroups(WIDTHS, { available: NaN })).toEqual([]);
    expect(foldGroups(WIDTHS, {})).toEqual([]);
    expect(foldGroups(WIDTHS)).toEqual([]);
  });

  it("keeps every folding group inside the layout order", () => {
    for (const k of FOLD_ORDER) expect(GROUP_ORDER).toContain(k);
    expect(GROUP_ORDER[0]).toBe("play");
    expect(GROUP_ORDER.at(-1)).toBe("end");
  });
});

describe("where the bar sits", () => {
  const view = { left: 0, top: 0, right: 1600, bottom: 900 };
  const hotbar = { left: 418, right: 1182, top: 824, bottom: 884 };

  it("sits just above Foundry's hotbar, centred on it", () => {
    const p = dockPlace(view, hotbar, { gap: 10, margin: 12 });
    expect(p.bottom).toBe(900 - 824 + 10);
    expect(p.center).toBe(800);
    expect(p.width).toBe(1600 - 24);
  });

  it("follows a hotbar that is off centre, taking the room that keeps it centred there", () => {
    const p = dockPlace(view, { left: 300, right: 1000, top: 824, bottom: 884 }, { gap: 10, margin: 12 });
    expect(p.center).toBe(650);
    expect(p.width).toBe(2 * (650 - 12));
  });

  it("stays between Foundry's side columns", () => {
    const p = dockPlace(view, hotbar, { gap: 10, margin: 12, keepOut: { left: 220, right: 1290 } });
    expect(p.center).toBe(800);
    // 232..1278 around 800: the tighter side (right, 478) decides
    expect(p.width).toBe(2 * 478);
    // A hotbar outside the free span: the bar is pulled inside it.
    const q = dockPlace(view, { left: 0, right: 200, top: 824, bottom: 884 }, { margin: 12, keepOut: { left: 220 } });
    expect(q.center).toBe(232);
    expect(q.width).toBe(0);
  });

  it("falls back to the bottom of the view without a usable hotbar", () => {
    const expected = { bottom: 14, center: 800, width: 1576 };
    expect(dockPlace(view, null, { fallback: 14, margin: 12 })).toEqual(expected);
    // hidden (an empty box), or somewhere outside the view
    expect(dockPlace(view, { left: 0, right: 0, top: 0, bottom: 0 }, { fallback: 14, margin: 12 })).toEqual(expected);
    expect(dockPlace(view, { left: 418, right: 1182, top: 1824, bottom: 1884 }, { fallback: 14, margin: 12 })).toEqual(expected);
    expect(dockPlace(view, { left: 2000, right: 2400, top: 824, bottom: 884 }, { fallback: 14, margin: 12 })).toEqual(expected);
  });

  it("works for a view that is a small window somewhere on the page", () => {
    const small = { left: 700, top: 300, right: 1280, bottom: 810 };
    // The hotbar is below the small window: not something to sit above.
    const p = dockPlace(small, hotbar, { fallback: 10, margin: 8 });
    expect(p).toEqual({ bottom: 10, center: 290, width: 580 - 16 });
  });

  it("gives no room rather than a negative one", () => {
    const p = dockPlace({ left: 0, top: 0, right: 20, bottom: 900 }, null, { margin: 12 });
    expect(p.width).toBe(0);
    expect(p.center).toBe(10);
  });
});

describe("the room left between what Foundry draws at the sides", () => {
  const band = { top: 760, bottom: 815 };

  it("ignores what does not reach the bar's height", () => {
    const boxes = [
      { left: 0, right: 300, top: 0, bottom: 700 }, // scene controls, higher up
      { left: 1300, right: 1600, top: 820, bottom: 900 }, // below the bar
    ];
    expect(clearSpan(boxes, band, 800)).toEqual({});
  });

  it("stops at the nearest thing on each side", () => {
    const boxes = [
      { left: 16, right: 216, top: 780, bottom: 884 }, // players list
      { left: 16, right: 120, top: 700, bottom: 790 },
      { left: 1252, right: 1600, top: 0, bottom: 900 }, // sidebar
      { left: 1400, right: 1600, top: 0, bottom: 900 },
    ];
    expect(clearSpan(boxes, band, 800)).toEqual({ left: 216, right: 1252 });
  });

  it("skips empty boxes and anything lying across the centre", () => {
    const boxes = [
      { left: 0, right: 0, top: 0, bottom: 0 },
      { left: 418, right: 1182, top: 700, bottom: 884 }, // spans the centre: not a side column
      null,
    ];
    expect(clearSpan(boxes, band, 800)).toEqual({});
  });
});
