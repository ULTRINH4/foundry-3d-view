/**
 * Which picture a token shows in 3D: its own (the one on the 2D map) or its actor's portrait.
 * The token's choice (flag `artSource`) wins over the world's default. Pure: no Foundry.
 */
import { MODULE_ID } from "./constants.mjs";

export const ART_SOURCES = Object.freeze(["token", "portrait"]);

/** Foundry's placeholder: an actor with it has no portrait. */
const NO_PORTRAIT = /(^|\/)icons\/svg\/mystery-man(-black)?\.svg$/;

/** The actor's portrait, or null when it has none. Works for tokens and prototype tokens. */
export function portraitOf(doc) {
  const img = doc?.actor?.img;
  return typeof img === "string" && img && !NO_PORTRAIT.test(img) ? img : null;
}

/** The token's own choice: "token", "portrait", or "" (the world's default). */
export function chosenArt(flags) {
  return ART_SOURCES.includes(flags?.artSource) ? flags.artSource : "";
}

/**
 * The picture to show: the portrait only when there is one.
 * @param {object} doc         token document (or plain object)
 * @param {string} [fallback]  the world's default
 * @returns {{source:"token"|"portrait", src:string|null, chosen:boolean}} chosen: picked on this token
 */
export function tokenArt(doc, fallback = "token") {
  const own = chosenArt(doc.flags?.[MODULE_ID]);
  const portrait = (own || fallback) === "portrait" ? portraitOf(doc) : null;
  return portrait
    ? { source: "portrait", src: portrait, chosen: own === "portrait" }
    : { source: "token", src: doc.texture?.src ?? doc.src ?? null, chosen: own === "token" };
}
