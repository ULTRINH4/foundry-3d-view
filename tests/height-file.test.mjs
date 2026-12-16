import { describe, it, expect } from "vitest";
import { createHeightMap } from "../scripts/core/heights.mjs";
import {
  HeightFileError, writeHeightFile, readHeightFile, fitHeightMap, unitScale, suggestFit, heightFileName,
} from "../scripts/core/height-file.mjs";

const map = { cols: 3, rows: 2, data: [0, 0, 5, 0, 2.5, 10] };
const about = { scene: 'The "Old" Keep', distance: 5, units: "ft" };
/** Code and data of the error a text gives. */
const problem = (value) => {
  try {
    readHeightFile(typeof value === "string" ? value : JSON.stringify(value));
  } catch (e) {
    expect(e).toBeInstanceOf(HeightFileError);
    return { code: e.code, ...e.data };
  }
  return null;
};

describe("writing a height file", () => {
  it("is JSON that says what it is, with the map drawn one row per line", () => {
    const text = writeHeightFile(map, about);
    expect(JSON.parse(text)).toEqual({
      type: "foundry-3d-view/heights", version: 1, scene: 'The "Old" Keep', cols: 3, rows: 2, distance: 5, units: "ft",
      heights: [[0, 0, 5], [0, 2.5, 10]],
    });
    expect(text).toContain("    [  0,   0,   5],\n    [  0, 2.5,  10]\n");
  });
  it("comes back the same, flat scenes too", () => {
    for (const m of [map, createHeightMap(4, 3), createHeightMap(1, 1, 7)]) {
      expect(readHeightFile(writeHeightFile(m, about))).toEqual({ ...m, distance: 5, units: "ft", negatives: 0 });
    }
  });
  it("is named after the scene", () => {
    expect(heightFileName("Masmorra do Dragão (nível 1)")).toBe("masmorra-do-dragao-nivel-1-heights.json");
    expect(heightFileName("  ../Keep: part 2  ")).toBe("keep-part-2-heights.json");
    expect(heightFileName("龍の城")).toBe("龍の城-heights.json");
    for (const none of ["", "???", null, undefined]) expect(heightFileName(none)).toBe("scene-heights.json");
  });
});

describe("reading a height file", () => {
  it("takes the drawing alone, the stored map, and a scene exported by Foundry", () => {
    const bare = { ...map, distance: null, units: "", negatives: 0 };
    expect(readHeightFile("[[0, 0, 5], [0, 2.5, 10]]")).toEqual(bare);
    expect(readHeightFile(JSON.stringify(map))).toEqual(bare);
    expect(readHeightFile(JSON.stringify({ heights: map }))).toEqual(bare);
    const scene = { name: "Keep", grid: { size: 100, distance: 5, units: "ft" }, walls: [], flags: { "foundry-3d-view": { heights: map } } };
    expect(readHeightFile(JSON.stringify(scene))).toEqual({ ...bare, distance: 5, units: "ft" });
  });
  it("goes by the drawing, not by the size written beside it", () => {
    expect(readHeightFile(JSON.stringify({ cols: 99, rows: 99, heights: [[1, 2]] }))).toMatchObject({ cols: 2, rows: 1, data: [1, 2] });
  });
  it("empty squares are flat, numbers as text count, decimals are rounded like the paint's", () => {
    expect(readHeightFile('[[null, "", "5", 0.30000000000000004]]').data).toEqual([0, 0, 5, 0.3]);
  });
  it("nothing goes below the ground, and it says how many did", () => {
    expect(readHeightFile("[[-5, 5, -0.5]]")).toMatchObject({ data: [0, 5, 0], negatives: 2 });
  });
  it("says what is wrong, and where", () => {
    for (const text of ["{ heights: [", "", "[[0, 1],]"]) expect(problem(text), text).toEqual({ code: "json", detail: expect.stringMatching(/JSON/) });
    for (const none of [{}, [], null, 5, "\"text\"", [1, 2], [[]], { heights: "tall" }, { heights: [] }, { cols: 0, rows: 2, data: [] }, { cols: 1.5, rows: 2, data: [1, 2, 3] }, { name: "Scene", flags: {} }]) {
      expect(problem(none), JSON.stringify(none)).toEqual({ code: "none" });
    }
    expect(problem([[0, 0, 0], [0, 0]])).toEqual({ code: "row", row: 2, found: 2, expected: 3 });
    expect(problem([[0, 0], 5])).toEqual({ code: "row", row: 2, found: 0, expected: 2 });
    expect(problem({ cols: 3, rows: 2, data: [1, 2, 3] })).toEqual({ code: "size", cols: 3, rows: 2, found: 3, expected: 6 });
    expect(problem([[0, 0], [0, "high"]])).toEqual({ code: "value", row: 2, col: 2, value: '"high"' });
    for (const bad of ['[["1,5"]]', "[[true]]", "[[[5]]]", "[[{}]]", "[[1e9]]", "[[1e999]]"]) expect(problem(bad)?.code, bad).toBe("value");
    expect(problem({ type: "foundry-3d-view/heights", version: 2, heights: [[1]] })).toEqual({ code: "newer" });
  });
});

describe("a file on a scene", () => {
  const file = { cols: 2, rows: 2, data: [1, 2, 3, 4], distance: 5, units: "ft" };
  const grid = (cols, rows, distance = 5, units = "ft") => ({ cols, rows, distance, units });

  it("same size: as it is", () => {
    for (const fit of ["keep", "stretch"]) expect(fitHeightMap(file, grid(2, 2), fit)).toEqual({ cols: 2, rows: 2, data: [1, 2, 3, 4] });
  });
  it("keep: from the top left corner, cut or left flat", () => {
    expect(fitHeightMap(file, grid(3, 1))).toEqual({ cols: 3, rows: 1, data: [1, 2, 0] });
    expect(fitHeightMap(file, grid(1, 3))).toEqual({ cols: 1, rows: 3, data: [1, 3, 0] });
  });
  it("stretch: the whole scene, finer or coarser", () => {
    expect(fitHeightMap(file, grid(4, 2), "stretch").data).toEqual([1, 1, 2, 2, 3, 3, 4, 4]);
    expect(fitHeightMap(file, grid(3, 3), "stretch").data).toEqual([1, 2, 2, 3, 4, 4, 3, 4, 4]);
    expect(fitHeightMap({ cols: 4, rows: 1, data: [1, 2, 3, 4] }, grid(2, 1), "stretch").data).toEqual([2, 4]);
  });
  it("another unit goes by squares; the same unit, or an unknown one, stays", () => {
    expect(fitHeightMap(file, grid(2, 2, 1.5, "m")).data).toEqual([0.3, 0.6, 0.9, 1.2]);
    expect(unitScale(file, grid(2, 2, 10, " FT "))).toBe(1);
    expect(unitScale(file, grid(2, 2, 1, ""))).toBe(0.2);
    expect(unitScale({ ...file, distance: null, units: "" }, grid(2, 2, 1.5, "m"))).toBe(1);
  });
  it("suggests stretching only for the same map on another grid", () => {
    const of = (cols, rows) => ({ cols, rows });
    expect(suggestFit(of(24, 20), grid(48, 40))).toBe("stretch");
    expect(suggestFit(of(48, 40), grid(24, 20))).toBe("stretch");
    expect(suggestFit(of(24, 20), grid(49, 41))).toBe("stretch"); // a square more by rounding
    expect(suggestFit(of(24, 20), grid(25, 21))).toBe("keep"); // an edge added
    expect(suggestFit(of(24, 20), grid(48, 20))).toBe("keep"); // another shape
  });
});
