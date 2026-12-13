// Builds the files of the demo scene (assets/demo): the map, token and tile pictures drawn by
// dev/art.mjs, saved as WebP, and scene.json: the sample dungeon of dev/sample-scene.json (one
// floor) furnished with built-in 3D props. The module turns these files into a real Foundry scene
// (scripts/core/demo-scene.mjs says how, scripts/foundry/demo-scene.mjs does it).
// Usage: npm run demo   (run again after changing the sample scene, its art or the props below)
import { chromium } from "playwright-core";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { startServer } from "./serve.mjs";
import { findBrowser } from "./browser.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "assets", "demo");
mkdirSync(out, { recursive: true });

const sample = JSON.parse(readFileSync(join(root, "dev", "sample-scene.json"), "utf8"));
const g = sample.grid;
const MODULE = "foundry-3d-view";

// The demo is one floor: the sample's upper level (balcony) and its hidden token stay out, and so
// does the mage's sprite sheet (a picture the demo does not ship).
const TOKENS = ["hero", "mage", "boss", "goblin"];

// 3D props, in squares from the scene's top-left corner: [model, column, row, size, turn in degrees].
// A model fills one square at size 1 and stands on the ground (or the ledge) under it.
const PROPS = [
  // room A: a study
  ["bookshelf", 2, 2], ["bookshelf", 3, 2], ["chest", 8, 2], ["table", 3, 7], ["chair", 2, 7, 1, 270], ["chair", 3, 8, 1, 180], ["barrel", 8, 8],
  // room B: the ogre's hall, banners on its ledge, a statue on the pillar, stores in the corner
  ["banner", 18, 4], ["banner", 18, 6], ["statue", 16, 9], ["crate", 21, 12, 1, 20], ["barrel", 21, 11], ["barrel", 20, 12], ["bones", 19, 8], ["bones", 14, 11, 1, 140],
  // room C: a bedroom under the roof
  ["bed", 3, 10], ["chest", 7, 13, 1, 180],
  // outside: trees to the north, a camp to the west, a well in the yard
  ["tree", 10, 1], ["pine", 11.4, 0.3, 1.1], ["bush", 9.1, 0.7, 0.9], ["rock", 12.2, 1.3, 0.9, 40],
  ["tent", 0.6, 10.2, 1.8, 90], ["campfire", 1, 12.5], ["log", 1.9, 13.3, 1, 30],
  ["well", 10.5, 11], ["tree", 9.3, 13.7, 1.2, 70], ["pine", 11.7, 14.1], ["bush", 12, 9.6, 0.8],
];
const prop = ([model, col, row, size = 1, rotation = 0]) => ({
  x: Math.round(g.sceneX + (col + 0.5 - size / 2) * g.size),
  y: Math.round(g.sceneY + (row + 0.5 - size / 2) * g.size),
  width: Math.round(size * g.size),
  height: Math.round(size * g.size),
  ...(rotation ? { rotation } : {}),
  flags: { [MODULE]: { model } },
});
// The camp fire gives light, like one placed with the module's own tool (render/models.mjs).
const campfire = prop(PROPS.find(([model]) => model === "campfire"));
const fireLight = {
  x: campfire.x + campfire.width / 2,
  y: campfire.y + campfire.height / 2,
  config: { dim: 6 * g.distance, bright: 3 * g.distance, color: "#ff9b3d", alpha: 0.5, animation: { type: "torch", speed: 5, intensity: 5 } },
};

const scene = {
  grid: g,
  backgroundColor: sample.backgroundColor,
  darkness: 0.3,
  foregroundElevation: sample.foregroundElevation,
  theme: "dungeon",
  heights: sample.heights,
  walls: sample.walls.filter((w) => !w.level).map(({ _id, level, ...w }) => w),
  tokens: sample.tokens.filter((t) => TOKENS.includes(t._id)).map(({ _id, level, flags, src, ...t }) => ({ key: _id, ...t })),
  lights: [...sample.lights.map(({ _id, ...l }) => l), fireLight],
  // picture tiles (the rug, the roof) name their file; the sample's own props give way to PROPS
  tiles: [
    ...sample.tiles.filter((t) => t.texture).map(({ _id, texture, ...t }) => ({ ...t, picture: String(texture.src).replace("gen:", "") })),
    ...PROPS.map(prop),
  ],
};
writeFileSync(join(out, "scene.json"), JSON.stringify(scene) + "\n");

const port = 8178;
const server = await startServer(port);
const browser = await chromium.launch({ executablePath: findBrowser(), headless: true });
try {
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${port}/dev/library.html`);
  const pictures = await page.evaluate(async (tokenIds) => {
    const art = await import("/dev/art.mjs");
    const { modelFromJSON } = await import("/scripts/core/scene-model.mjs");
    const json = await fetch("/dev/sample-scene.json").then((r) => r.json());
    const model = modelFromJSON(json);
    const webp = (canvas, q) => canvas.toDataURL("image/webp", q).split(",")[1];
    const files = { "map.webp": webp(art.drawDungeon(model), 0.82), "rug.webp": webp(art.drawRug(), 0.85), "roof.webp": webp(art.drawRoof(), 0.85) };
    for (const t of json.tokens.filter((t) => tokenIds.includes(t._id))) files[`token-${t._id}.webp`] = webp(art.drawToken({ ...t, src: `gen:${t._id}` }), 0.9);
    return files;
  }, TOKENS);
  let total = 0;
  for (const [name, b64] of Object.entries(pictures)) {
    const buf = Buffer.from(b64, "base64");
    writeFileSync(join(out, name), buf);
    total += buf.length;
    console.log(`assets/demo/${name}  ${Math.round(buf.length / 1024)} KB`);
  }
  console.log(`assets/demo/scene.json  (${scene.walls.length} walls, ${scene.tokens.length} tokens, ${scene.lights.length} lights, ${scene.tiles.length} tiles); pictures ${Math.round(total / 1024)} KB`);
} finally {
  await browser.close();
  server.close();
}
