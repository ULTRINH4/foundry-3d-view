import { describe, it, expect } from "vitest";
import { chosenArt, portraitOf, tokenArt } from "../scripts/core/token-art.mjs";
import { tokenData } from "../scripts/core/scene-model.mjs";

const doc = (flags = {}, img = "portrait.webp") => ({ id: "t", texture: { src: "token.webp", scaleX: -1.5, scaleY: 1.5 }, actor: { img }, flags: { "foundry-3d-view": flags } });

describe("which picture a token shows in 3D", () => {
  it("the token's own picture unless told otherwise", () => {
    expect(tokenArt(doc())).toEqual({ source: "token", src: "token.webp", chosen: false });
    expect(tokenArt({ src: "plain.png" }).src).toBe("plain.png");
  });
  it("the world's default, and the token's choice over it", () => {
    expect(tokenArt(doc(), "portrait").src).toBe("portrait.webp");
    expect(tokenArt(doc({ artSource: "token" }), "portrait").src).toBe("token.webp");
    expect(tokenArt(doc({ artSource: "portrait" }))).toEqual({ source: "portrait", src: "portrait.webp", chosen: true });
    expect(chosenArt({ artSource: "nonsense" })).toBe("");
  });
  it("no portrait (none, no actor, or Foundry's placeholder): the token's picture", () => {
    for (const img of [null, "", "icons/svg/mystery-man.svg"]) expect(tokenArt(doc({ artSource: "portrait" }, img)).src).toBe("token.webp");
    expect(portraitOf({})).toBeNull();
  });
  it("the size and mirroring set for the token's picture don't apply to the portrait", () => {
    expect(tokenData(doc())).toMatchObject({ src: "token.webp", scaleX: 1.5, mirrorX: true });
    expect(tokenData(doc({ artSource: "portrait" }))).toMatchObject({ src: "portrait.webp", scaleX: 1, scaleY: 1, mirrorX: false });
  });
  it("a sprite sheet gives way to a portrait picked on the token, not to the world's default", () => {
    const sheet = { src: "sheet.png", directions: 4 };
    expect(tokenData(doc({ sheet }), { art: "portrait" }).sheet?.src).toBe("sheet.png");
    expect(tokenData(doc({ sheet, artSource: "portrait" })).sheet).toBeNull();
  });
  it("a 3D model keeps the size and stand-in of the token's picture", () => {
    expect(tokenData(doc({ modelSrc: "hero.glb", artSource: "portrait" }))).toMatchObject({ src: "token.webp", scaleX: 1.5 });
  });
});
