import { describe, it, expect } from "vitest";
import { OPEN_REQUEST, AUTO_OPEN_FLAG, canAutoOpen, autoOpenOnArrival, autoOpenOnRequest } from "../scripts/core/auto-open.mjs";

const player = { isGM: false, allowed: true, isOpen: false, supported: true };

describe("opening the 3D view for the players", () => {
  it("only opens by itself for a player who allows it, on a scene the view can draw, when it is closed", () => {
    expect(canAutoOpen(player)).toBe(true);
    expect(canAutoOpen({ ...player, isGM: true })).toBe(false); // the GM's view is left alone
    expect(canAutoOpen({ ...player, allowed: false })).toBe(false); // the player said no
    expect(canAutoOpen({ ...player, isOpen: true })).toBe(false);
    expect(canAutoOpen({ ...player, supported: false })).toBe(false); // a hex map
    expect(canAutoOpen()).toBe(true);
  });

  it("opens on arriving at a marked scene, once", () => {
    const first = autoOpenOnArrival(null, { sceneId: "A", marked: true, ...player });
    expect(first).toEqual({ open: true, lastSceneId: "A" });
    // Foundry draws the same scene again (new background, changed grid): a closed view stays closed
    expect(autoOpenOnArrival(first.lastSceneId, { sceneId: "A", marked: true, ...player })).toEqual({ open: false, lastSceneId: "A" });
    // away and back is a new arrival
    const away = autoOpenOnArrival("A", { sceneId: "B", marked: false, ...player });
    expect(away).toEqual({ open: false, lastSceneId: "B" });
    expect(autoOpenOnArrival(away.lastSceneId, { sceneId: "A", marked: true, ...player }).open).toBe(true);
  });

  it("does not open on arrival when the scene is not marked, for the GM, or when the player refuses", () => {
    expect(autoOpenOnArrival(null, { sceneId: "A", marked: false, ...player }).open).toBe(false);
    expect(autoOpenOnArrival(null, { sceneId: "A", marked: true, ...player, isGM: true }).open).toBe(false);
    expect(autoOpenOnArrival(null, { sceneId: "A", marked: true, ...player, allowed: false }).open).toBe(false);
    expect(autoOpenOnArrival(null, { sceneId: "A", marked: true, ...player, isOpen: true })).toEqual({ open: false, lastSceneId: "A" });
    expect(autoOpenOnArrival("A", { sceneId: null, marked: true, ...player })).toEqual({ open: false, lastSceneId: null }); // no scene
    expect(autoOpenOnArrival(null)).toEqual({ open: false, lastSceneId: null });
  });

  it("opens when a GM asks, for the scene this player is viewing", () => {
    const ask = { action: OPEN_REQUEST, sceneId: "A", userId: "gm" };
    const here = { senderIsGM: true, viewedSceneId: "A", ...player };
    expect(autoOpenOnRequest(ask, here)).toBe(true);
    expect(autoOpenOnRequest(ask, { ...here, viewedSceneId: "B" })).toBe(false); // the GM is on another scene
    expect(autoOpenOnRequest(ask, { ...here, senderIsGM: false })).toBe(false); // a player cannot ask
    expect(autoOpenOnRequest(ask, { ...here, allowed: false })).toBe(false);
    expect(autoOpenOnRequest(ask, { ...here, isOpen: true })).toBe(false);
    expect(autoOpenOnRequest(ask, { ...here, isGM: true })).toBe(false);
    expect(autoOpenOnRequest({ action: "close", sceneId: "A" }, here)).toBe(false);
    expect(autoOpenOnRequest({ action: OPEN_REQUEST }, { ...here, viewedSceneId: null })).toBe(false);
    expect(autoOpenOnRequest(null, here)).toBe(false);
    expect(autoOpenOnRequest(undefined)).toBe(false);
  });

  it("names the scene flag and the message", () => {
    expect(AUTO_OPEN_FLAG).toBe("autoOpen");
    expect(OPEN_REQUEST).toBe("open");
  });
});
