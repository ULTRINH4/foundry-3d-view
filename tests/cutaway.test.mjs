import { describe, it, expect } from "vitest";
import { makeGrid } from "../scripts/core/coords.mjs";
import { indoorMap, roomMap, wallCutDecision, occludingWalls, normalizeCutMode } from "../scripts/core/cutaway.mjs";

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
