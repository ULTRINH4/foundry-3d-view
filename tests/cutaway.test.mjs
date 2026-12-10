import { describe, it, expect } from "vitest";
import { makeGrid } from "../scripts/core/coords.mjs";
import { indoorMap, roomMap, wallCutDecision, occludingWalls, normalizeCutMode, realRooms, holdCuts } from "../scripts/core/cutaway.mjs";

const grid = makeGrid({ size: 100, sceneX: 0, sceneY: 0, sceneWidth: 1000, sceneHeight: 1000, distance: 5 });
const K = (c, r) => r * grid.cols + c;
// A room from (200,200) to (600,600): columns/rows 2..5
const north = { c: [200, 200, 600, 200] };
const south = { c: [200, 600, 600, 600] };
const west = { c: [200, 200, 200, 600] };
const east = { c: [600, 200, 600, 600] };
const room = [north, south, west, east];

describe("indoor map", () => {
  it("squares inside a closed room are indoors", () => {
    const m = indoorMap(room, grid);
    expect(m[K(3, 3)]).toBe(1);
    expect(m[K(5, 5)]).toBe(1);
    expect(m[K(1, 1)]).toBe(0);
    expect(m[K(6, 3)]).toBe(0);
  });
  it("a gap in the walls leaves the room outdoors", () => {
    const m = indoorMap([north, west, east, { c: [200, 600, 400, 600] }], grid);
    expect(m[K(3, 3)]).toBe(0);
  });
  it("walls along the scene edge don't turn the yard into a room", () => {
    const border = [{ c: [0, 0, 1000, 0] }, { c: [1000, 0, 1000, 1000] }, { c: [1000, 1000, 0, 1000] }, { c: [0, 1000, 0, 0] }];
    const m = indoorMap([...border, ...room], grid);
    expect(m[K(0, 0)]).toBe(0); // the yard
    expect(m[K(3, 3)]).toBe(1); // the house
  });
  it("rooms get their own ids", () => {
    const two = [...room, { c: [200, 600, 200, 900] }, { c: [600, 600, 600, 900] }, { c: [200, 900, 600, 900] }];
    const r = roomMap(two, grid);
    expect(r[K(3, 3)]).toBeGreaterThan(0);
    expect(r[K(3, 7)]).toBeGreaterThan(0);
    expect(r[K(3, 3)]).not.toBe(r[K(3, 7)]);
    expect(r[K(0, 0)]).toBe(0);
  });
});

describe("which walls are cut", () => {
  const m = indoorMap(room, grid);
  it("camera to the south: south wall (front) cut, north wall (back) stays", () => {
    const cam = { x: 400, y: 5000 };
    expect(wallCutDecision(south.c, cam, m, grid)).toBe(true);
    expect(wallCutDecision(north.c, cam, m, grid)).toBe(false);
  });
  it("turning the camera around swaps them", () => {
    const cam = { x: 400, y: -5000 };
    expect(wallCutDecision(south.c, cam, m, grid)).toBe(false);
    expect(wallCutDecision(north.c, cam, m, grid)).toBe(true);
  });
  it("diagonal (tactics) camera cuts the two front walls", () => {
    const cam = { x: 5000, y: 5000 };
    expect(wallCutDecision(south.c, cam, m, grid)).toBe(true);
    expect(wallCutDecision(east.c, cam, m, grid)).toBe(true);
    expect(wallCutDecision(north.c, cam, m, grid)).toBe(false);
    expect(wallCutDecision(west.c, cam, m, grid)).toBe(false);
  });
  it("edge-on walls keep their previous state (null)", () => {
    expect(wallCutDecision(east.c, { x: 600, y: 50000 }, m, grid)).toBeNull();
  });
  it("inner walls only sink in front of the room in focus", () => {
    const two = [...room, { c: [200, 600, 200, 900] }, { c: [600, 600, 600, 900] }, { c: [200, 900, 600, 900] }];
    const r = roomMap(two, grid);
    const north = { x: 400, y: -5000 };
    const southRoom = r[K(3, 7)], northRoom = r[K(3, 3)];
    // The shared wall (y=600) hides the southern room from a camera to the north:
    // up while we look at the northern room, down when the southern room is in focus.
    expect(wallCutDecision(south.c, north, r, grid, { focusRooms: new Set([northRoom]) })).toBe(false);
    expect(wallCutDecision(south.c, north, r, grid, { focusRooms: new Set([southRoom]) })).toBe(true);
    // Outer front walls sink whatever the focus; the far wall of the southern room stays up
    expect(wallCutDecision([200, 200, 600, 200], north, r, grid, { focusRooms: new Set() })).toBe(true);
    expect(wallCutDecision([200, 900, 600, 900], north, r, grid, { focusRooms: new Set([southRoom]) })).toBe(false);
  });
});

describe("walls hiding tokens", () => {
  const walls = [{ id: "w", ax: -1, az: 1, bx: 1, bz: 1, top: 2 }];
  it("a tall wall between the token and the camera hides it", () => {
    expect(occludingWalls(walls, [{ x: 0, y: 0.5, z: 0 }], { x: 0, y: 3, z: 3 }).has("w")).toBe(true);
  });
  it("a wall behind the token doesn't", () => {
    expect(occludingWalls(walls, [{ x: 0, y: 0.5, z: 0 }], { x: 0, y: 3, z: -3 }).size).toBe(0);
  });
  it("a camera high above sees over a low wall", () => {
    expect(occludingWalls([{ ...walls[0], top: 0.6 }], [{ x: 0, y: 0.5, z: 0 }], { x: 0, y: 30, z: 3 }).size).toBe(0);
  });
});

describe("modes", () => {
  it("old boolean setting maps to the new modes", () => {
    expect(normalizeCutMode(true)).toBe("cutaway");
    expect(normalizeCutMode(false)).toBe("up");
    expect(normalizeCutMode("down")).toBe("down");
    expect(normalizeCutMode(undefined)).toBe("cutaway");
  });
});

describe("rooms that count (realRooms)", () => {
  const grid = { sceneX: 0, sceneY: 0, size: 100, cols: 4, rows: 2 };
  // two enclosed areas: room 1 (cols 0-1) and room 2 (col 3); col 2 is outdoors
  const raw = Int32Array.from([1, 1, 0, 2, 1, 1, 0, 2]);
  it("with no door and nobody inside anywhere, every enclosed area counts", () => {
    expect(realRooms(raw, grid, [], [])).toBe(raw);
  });
  it("a room with a door on its edge is real; a sealed block becomes outdoors", () => {
    const out = realRooms(raw, grid, [[200, 0, 200, 100]], []); // door between col 1 and col 2
    expect([...out]).toEqual([1, 1, 0, 0, 1, 1, 0, 0]);
  });
  it("a token inside makes its room real", () => {
    const out = realRooms(raw, grid, [], [{ x: 350, y: 150 }]);
    expect([...out]).toEqual([0, 0, 0, 2, 0, 0, 0, 2]);
    expect(realRooms(raw, grid, [], [{ x: 250, y: 50 }, { x: -50, y: 50 }])).toBe(raw); // outdoors / off the map
  });
});

describe("holding a wall's state (holdCuts)", () => {
  const walls = (changedAt, pinned = false) => [{ id: "a", pinned, changedAt }];
  it("a wall that changed long ago follows what is wanted", () => {
    expect(holdCuts(new Set(), new Set(["a"]), walls(0), 10)).toEqual({ next: new Set(["a"]), changed: ["a"] });
    expect(holdCuts(new Set(["a"]), new Set(), walls(0), 10)).toEqual({ next: new Set(), changed: ["a"] });
  });
  it("a wall that just changed keeps its state", () => {
    expect(holdCuts(new Set(), new Set(["a"]), walls(9.5), 10)).toEqual({ next: new Set(), changed: [] });
    expect(holdCuts(new Set(["a"]), new Set(), walls(9.5), 10)).toEqual({ next: new Set(["a"]), changed: [] });
  });
  it("pinned walls never wait, and an unchanged wall is not reported", () => {
    expect(holdCuts(new Set(), new Set(["a"]), walls(9.9, true), 10).next.has("a")).toBe(true);
    expect(holdCuts(new Set(["a"]), new Set(["a"]), walls(9.9), 10)).toEqual({ next: new Set(["a"]), changed: [] });
  });
});
