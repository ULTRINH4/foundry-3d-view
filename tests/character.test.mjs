import { describe, it, expect } from "vitest";
import {
  tokenModelData, isModelFile, parseWorldModels, modelFitScale, footAnchor, findClip, chooseClips, removeDrift, stepYaw,
  shortestTurn, headingFor, heavyReasons, modelErrorKind, HEAVY_MODEL, NO_CLIP,
} from "../scripts/core/character.mjs";
import { tokenData } from "../scripts/core/scene-model.mjs";

describe("token 3D model flags", () => {
  it("no model, or a file that is not a model: the picture stays", () => {
    for (const f of [undefined, {}, { modelSrc: "" }, { modelSrc: "  " }, { modelSrc: "hero.png" }, { modelSrc: "hero.fbx" }, { modelSrc: 3 }]) {
      expect(tokenModelData(f)).toBeNull();
    }
    expect(isModelFile("worlds/x/Hero.GLB")).toBe(true);
    expect(isModelFile("https://h/x.glb?v=2")).toBe(true);
    expect(isModelFile("x.glb.png")).toBe(false);
  });
  it("defaults, and values outside the window's limits are pulled in", () => {
    expect(tokenModelData({ modelSrc: " a.glb " })).toEqual({ src: "a.glb", scale: 1, yaw: 0, y: 0, idle: "", walk: "" });
    const m = tokenModelData({ modelSrc: "a.glb", modelScale: 99, modelYaw: "-500", modelY: "0.2", modelIdle: "Rest", modelWalk: NO_CLIP });
    expect(m).toEqual({ src: "a.glb", scale: 4, yaw: -180, y: 0.2, idle: "Rest", walk: NO_CLIP });
    expect(tokenModelData({ modelSrc: "a.glb", modelScale: "", modelY: null }).scale).toBe(1);
    expect(tokenModelData({ modelSrc: "a.glb", modelScale: "x" }).scale).toBe(1);
  });
  it("reaches the token data of the scene model", () => {
    expect(tokenData({ id: "a", flags: { "foundry-3d-view": { modelSrc: "a.glb" } } }).model.src).toBe("a.glb");
    expect(tokenData({ id: "a" }).model).toBeNull();
  });
  it("world models list: model files only, once each", () => {
    expect(parseWorldModels("a.glb, b.png; c.gltf\na.glb")).toEqual(["a.glb", "c.gltf"]);
    expect(parseWorldModels(undefined)).toEqual([]);
  });
});

describe("fit", () => {
  it("as tall as the picture, whatever units the file uses", () => {
    expect(modelFitScale({ x: 60, y: 180, z: 30 }, 1.5, 1) * 180).toBeCloseTo(1.5);
    expect(modelFitScale({ x: 60, y: 180, z: 30 }, 1.5, 1, 2) * 180).toBeCloseTo(3);
  });
  it("a long creature is held by its length", () => {
    expect(modelFitScale({ x: 2, y: 1, z: 6 }, 2, 2) * 6).toBeCloseTo(3.2);
  });
  it("flat or empty sizes give a usable number", () => {
    expect(modelFitScale({ x: 1, y: 0, z: 1 }, 1, 1)).toBeCloseTo(1.6);
    expect(modelFitScale({ x: 0, y: 0, z: 0 }, 1, 1)).toBe(1);
  });
  it("stands on its own origin when that is under the body, else on the middle", () => {
    expect(footAnchor(-0.5, 0.9)).toBe(0);
    expect(footAnchor(2, 4)).toBe(3);
    expect(footAnchor(0, 1)).toBe(0.5);
  });
});

describe("animations", () => {
  it("finds standing and walking by name", () => {
    expect(findClip(["Armature|Attack", "Armature|mixamo.com|WalkCycle"], "walk")).toBe("Armature|mixamo.com|WalkCycle");
    expect(findClip(["preset:run", "preset:walk", "preset:idle"], "walk")).toBe("preset:walk");
    expect(findClip(["preset:run"], "walk")).toBe("preset:run");
    expect(findClip(["Breathing Idle"], "idle")).toBe("Breathing Idle");
    expect(findClip(["Standing"], "idle")).toBe("Standing");
    expect(findClip(["Understanding", "Grunt", "Forest"], "idle")).toBeNull();
    expect(findClip(["Grunting", "Pruned"], "walk")).toBeNull();
  });
  it("the window's choice wins; a choice the file does not have falls back to the names", () => {
    const names = ["Idle", "Walk", "Dance"];
    expect(chooseClips(names)).toEqual({ idle: "Idle", walk: "Walk" });
    expect(chooseClips(names, { idle: "Dance", walk: NO_CLIP })).toEqual({ idle: "Dance", walk: null });
    expect(chooseClips(names, { idle: "Gone" }).idle).toBe("Idle");
  });
  it("a single animation with an unhelpful name plays all the time; a lone walk does not", () => {
    expect(chooseClips(["Take 001"])).toEqual({ idle: "Take 001", walk: null });
    expect(chooseClips(["Take 001"], { idle: NO_CLIP })).toEqual({ idle: null, walk: null });
    expect(chooseClips(["Walk"])).toEqual({ idle: null, walk: "Walk" });
    expect(chooseClips([])).toEqual({ idle: null, walk: null });
  });
  it("a walk that travels stays in place, and its bounce stays", () => {
    const v = removeDrift([0, 1, 2], [0, 1, 0, 0, 1.2, 5, 0, 1, 10]);
    expect([...v]).toEqual([0, 1, 0, 0, 1.2, 0, 0, 1, 0]);
    const loop = [0, 1, 0, 3, 1, 0, 0, 1, 0];
    expect(removeDrift([0, 1, 2], [...loop])).toEqual(loop);
    expect(removeDrift([0], [1, 2, 3])).toEqual([1, 2, 3]);
  });
});

describe("heading", () => {
  it("looks where it walks (0 = down the map, toward +x grows)", () => {
    expect(stepYaw(0, 1)).toBeCloseTo(0);
    expect(stepYaw(1, 0)).toBeCloseTo(Math.PI / 2);
    expect(stepYaw(0, 0)).toBeNull();
  });
  it("turns the short way round", () => {
    expect(shortestTurn(0.1, 2 * Math.PI - 0.1)).toBeCloseTo(-0.2);
    expect(shortestTurn(-3, 3)).toBeCloseTo(6 - 2 * Math.PI);
    expect(shortestTurn(0, Math.PI)).toBeCloseTo(Math.PI);
  });
  it("keeps where it last walked until the token is rotated in Foundry", () => {
    const walked = { yaw: 1.2, rotation: 0 };
    expect(headingFor(walked, 0)).toBe(walked);
    expect(headingFor(walked, 90).yaw).toBeCloseTo(-Math.PI / 2);
    expect(headingFor(null, 0).yaw).toBeCloseTo(0);
  });
});

describe("heavy and broken files", () => {
  it("says what makes a file heavy", () => {
    expect(heavyReasons({ triangles: 20000, bytes: 5e6, texture: 2048 })).toEqual([]);
    expect(heavyReasons({ triangles: HEAVY_MODEL.triangles + 1, bytes: 1e9, texture: 4096 })).toEqual(["triangles", "bytes", "texture"]);
    expect(heavyReasons()).toEqual([]);
  });
  it("names the reason a file cannot be used", () => {
    expect(modelErrorKind(new Error("THREE.GLTFLoader: No DRACOLoader instance provided."))).toBe("compressed");
    expect(modelErrorKind(new Error("THREE.GLTFLoader: setMeshoptDecoder must be called before loading compressed files"))).toBe("compressed");
    expect(modelErrorKind(new Error("HTTP 404"))).toBe("missing");
    expect(modelErrorKind(new TypeError("Failed to fetch"))).toBe("missing");
    expect(modelErrorKind(new SyntaxError("Unexpected token"))).toBe("broken");
    expect(modelErrorKind(new Error("empty model"))).toBe("empty");
  });
});
