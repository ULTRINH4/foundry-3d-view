// End-to-end test against a REAL Foundry VTT server, driven by headless Edge/Chrome through
// playwright-core. It never touches your own worlds: point it at a throwaway data folder.
//
//   1. Start Foundry with a separate data path that has your license, a game system and this module
//      (symlinked into Data/modules/foundry-3d-view). Example (Windows, portable build):
//        node <Foundry>/App/resources/app/main.mjs --dataPath=<testdata> --port=30013 --noupnp --noupdate
//   2. FOUNDRY_URL=http://localhost:30013 FOUNDRY_SYSTEM=<systemId> npm run e2e
//      The pages draw on the graphics card (a full run takes a few minutes). F3D_GL=software draws
//      in software instead: the same on every machine, but about half an hour (tools/browser.mjs).
//
// The script creates (or reuses) a world "f3d-test", enables the module, builds the sample dungeon as
// a real scene (walls, doors, actors + tokens, lights, tiles, heights), then tests the 3D view as the
// GM and as a player in a second browser session, with real mouse and keyboard input.
import { chromium } from "playwright-core";
import { mkdirSync, readFileSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { findBrowser, glArgs } from "./browser.mjs";

const URL = process.env.FOUNDRY_URL ?? "http://localhost:30013";
const WORLD = process.env.FOUNDRY_WORLD ?? "f3d-test";
const SYSTEM = process.env.FOUNDRY_SYSTEM ?? "ordemparanormal";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const shots = join(root, "dev", "screenshots");
mkdirSync(shots, { recursive: true });
const browserPath = findBrowser();

let GEN = "v13"; // set from game.release once connected; screenshots are named per version
const results = [];
const check = (name, ok, info = "") => {
  results.push({ name, ok: !!ok, info });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${info ? `  (${info})` : ""}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Pages with a Foundry client: atRest() waits for the 3D view of each. */
const pages3d = [];
const noFrames = new Map(); // page -> times in a row it drew nothing while we waited
const view3dFrame = () => globalThis.game?.modules?.get?.("foundry-3d-view")?.api?._controller?.view?.frame ?? null;
/**
 * Wait at least `min` ms, then until every open 3D view has drawn a frame and is at rest (textures
 * in, camera, tokens, doors and walls stopped: View3D#settled). How fast a page draws depends on
 * the machine (hundreds of frames a second on a graphics card, about one in software), so a fixed
 * pause is either too short (a false failure) or wasteful; this waits for what the next check
 * actually depends on.
 */
async function atRest(min = 300, max = 20000) {
  await sleep(min);
  for (const page of pages3d) {
    if (page.isClosed()) continue;
    const from = await page.evaluate(view3dFrame).catch(() => null);
    if (from === null) continue; // no 3D view open on this page (or it is navigating)
    if ((noFrames.get(page) ?? 0) < 2) {
      // a frame drawn after the pause: what changed has reached the view's own state
      const drew = await page.waitForFunction((from) => {
        const now = globalThis.game?.modules?.get?.("foundry-3d-view")?.api?._controller?.view?.frame ?? null;
        return now === null || now > from;
      }, from, { timeout: 5000 }).then(() => true, () => false);
      noFrames.set(page, drew ? 0 : (noFrames.get(page) ?? 0) + 1);
      if (!drew && noFrames.get(page) === 2) console.log("note  atRest: a page is not drawing frames; from here on it is only asked whether its view is at rest");
    }
    const rested = await page.waitForFunction(() => {
      const v = globalThis.game?.modules?.get?.("foundry-3d-view")?.api?._controller?.view;
      return !v || v.settled !== false;
    }, null, { timeout: max }).then(() => true, () => false);
    if (!rested) console.log(`note  atRest: a 3D view was still busy after ${max} ms`);
  }
}

const browser = await chromium.launch({
  executablePath: browserPath,
  headless: true,
  args: [...glArgs(), "--autoplay-policy=no-user-gesture-required"],
});

const moduleDeprecations = [];
function watchConsole(page, label) {
  const errors = [];
  page.on("console", (m) => {
    const txt = m.text();
    if (m.type() === "warning" && /deprecat|compatib/i.test(txt) && /foundry-3d-view/.test(txt)) {
      moduleDeprecations.push(`[${label}] ${txt.slice(0, 300)}`);
    }
    if (m.type() !== "error") return;
    const t = m.text();
    errors.push(t);
    if (/foundry-3d-view|f3d|view3d|three/i.test(t)) console.log(`[${label} console.error] ${t.slice(0, 400)}`);
  });
  page.on("pageerror", (e) => {
    errors.push(String(e));
    console.log(`[${label} pageerror] ${(e.stack ?? String(e)).slice(0, 900)}`);
  });
  return errors;
}

async function post(page, path, body) {
  return page.evaluate(async ({ path, body }) => {
    const r = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return { status: r.status, text: (await r.text()).slice(0, 300) };
  }, { path, body });
}

async function ensureWorldRunning(page) {
  await page.goto(`${URL}/`, { waitUntil: "networkidle" });
  if (page.url().includes("/setup")) {
    const exists = await page.evaluate((w) => game.worlds?.has(w), WORLD);
    if (!exists) {
      const body = { action: "createWorld", id: WORLD, title: "F3D Test", system: SYSTEM };
      let r = await post(page, "/setup", body); // v13
      if (r.text.includes("Unsupported")) r = await post(page, "/create", body); // v14 moved it to /create
      if ((r.status !== 200 || r.text.includes('"error"')) && !r.text.includes("already exists")) throw new Error("createWorld failed: " + r.text);
    }
    const r = await post(page, "/setup", { action: "launchWorld", world: WORLD });
    if (r.status !== 200 || r.text.includes("error")) throw new Error("launchWorld failed: " + r.text);
    for (let i = 0; i < 60; i++) {
      await atRest(500);
      await page.goto(`${URL}/`, { waitUntil: "networkidle" });
      if (page.url().includes("/join") || page.url().includes("/game")) break;
    }
  }
}

async function joinAs(page, userName) {
  // The join form is rendered after load (and v14 can be slow with another session active): retry.
  for (let attempt = 0; attempt < 4; attempt++) {
    await page.goto(`${URL}/join`, { waitUntil: "networkidle" });
    const ok = await page.waitForFunction((name) => [...document.querySelectorAll("select[name=userid] option, select[name=userId] option")].some((o) => o.textContent.trim() === name), userName, { timeout: 20000 }).then(() => true, () => false);
    if (ok) break;
  }
  const userid = await page.evaluate((name) => {
    const opt = [...document.querySelectorAll("select[name=userid] option, select[name=userId] option")].find((o) => o.textContent.trim() === name);
    return opt?.value;
  }, userName);
  if (!userid) {
    const opts = await page.evaluate(() => [...document.querySelectorAll("select[name=userid] option, select[name=userId] option")].map((o) => o.textContent.trim()));
    throw new Error(`user ${userName} not found on /join (options: ${JSON.stringify(opts)})`);
  }
  const r = await post(page, "/join", { action: "join", userid, userId: userid, password: "" }); // v13 userid, v14 userId
  if (r.status !== 200) throw new Error("join failed: " + r.text);
  await page.goto(`${URL}/game`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => globalThis.game?.ready === true && canvas?.ready, null, { timeout: 120000 });
  await atRest(1500);
  await closePopups(page);
  // Some systems open welcome dialogs (v1 Dialogs) late; keep closing them during the test.
  // The module's own dialogs are ApplicationV2 and are not in ui.windows, so they are untouched.
  await page.evaluate(() => setInterval(() => {
    for (const w of Object.values(ui.windows ?? {})) if (w?.element?.[0]?.getAttribute?.("role") === "dialog" || w?.constructor?.name?.includes("Dialog")) w.close?.();
  }, 500));
}

/** Close system welcome dialogs and similar popups (v1 windows) so they don't cover the board. */
async function closePopups(page) {
  // Headless browsers get a permanent "no hardware acceleration" notification at the top centre;
  // hide notifications so they don't swallow test clicks.
  await page.addStyleTag({ content: "#notifications { display: none !important; }" });
  await page.evaluate(async () => {
    for (const w of Object.values(ui.windows ?? {})) await w.close?.().catch?.(() => {});
    for (const app of foundry.applications.instances?.values?.() ?? []) {
      if (app.hasFrame && app.rendered && app.options?.window?.frame !== false && !app.id?.startsWith?.("sidebar")) {
        await app.close?.().catch?.(() => {});
      }
    }
  });
}

/* ------------------------------------------------------------------------------------------ */
/* GM session: enable module, build the scene                                                  */
/* ------------------------------------------------------------------------------------------ */
const gmCtx = await browser.newContext({ viewport: { width: 1600, height: 900 } });
const gm = await gmCtx.newPage();
pages3d.push(gm);
const gmErrors = watchConsole(gm, "gm");
await ensureWorldRunning(gm);
await joinAs(gm, "Gamemaster");
check("GM joined world", await gm.evaluate(() => game.user.isGM));
GEN = "v" + (await gm.evaluate(() => game.release?.generation ?? 13));
console.log(`Foundry ${GEN} (${await gm.evaluate(() => game.version)})`);

const enabled = await gm.evaluate(async () => {
  const cfg = game.settings.get("core", "moduleConfiguration");
  if (cfg["foundry-3d-view"]) return true;
  const req = [...(game.system.relationships?.requires ?? [])].map((r) => r.id);
  const next = { ...cfg, "foundry-3d-view": true };
  for (const id of req) next[id] = true;
  await game.settings.set("core", "moduleConfiguration", next);
  return false;
});
if (!enabled) {
  await gm.reload({ waitUntil: "domcontentloaded" });
  await gm.waitForFunction(() => globalThis.game?.ready === true && canvas?.ready, null, { timeout: 120000 });
  await atRest(1500);
}
check("module active", await gm.evaluate(() => game.modules.get("foundry-3d-view")?.active && !!game.modules.get("foundry-3d-view").api));
// A world is paused when its server has just started: the pause banner would sit in the pictures.
await gm.evaluate(() => {
  if (game.paused) game.togglePause(false, { broadcast: true });
});

const ids = await gm.evaluate(async () => {
  const MOD = "/modules/foundry-3d-view";
  const { modelFromJSON } = await import(`${MOD}/scripts/core/scene-model.mjs`);
  const art = await import(`${MOD}/dev/art.mjs`);
  const json = await fetch(`${MOD}/dev/sample-scene.json`).then((r) => r.json());
  const FP = foundry.applications.apps.FilePicker.implementation;
  try {
    await FP.createDirectory("data", "f3d-assets");
  } catch {
    /* exists */
  }
  const upload = async (canvasEl, name) => {
    const blob = await new Promise((ok) => canvasEl.toBlob(ok, "image/png"));
    await FP.upload("data", "f3d-assets", new File([blob], name, { type: "image/png" }), {}, { notify: false });
    return `f3d-assets/${name}`;
  };
  const m = modelFromJSON(json);
  const bg = await upload(art.drawDungeon(m), "dungeon.png");
  const imgs = {};
  for (const t of json.tokens) imgs[t._id] = await upload(art.drawToken({ ...t, src: `gen:${t._id}` }), `token-${t._id}.png`);
  const rug = await upload(art.drawRug(), "rug.png");
  const bricks = await upload(art.drawBricks(), "bricks.png");
  const planks = await upload(art.drawPlanks(), "planks.png");
  const roof = await upload(art.drawRoof(), "roof.png");

  // Player user
  let player = game.users.getName("Player");
  if (!player) player = await User.create({ name: "Player", role: CONST.USER_ROLES.PLAYER });

  // Clean previous run
  const old = game.scenes.getName("F3D Sample");
  if (old) await old.delete();
  for (const a of game.actors.filter((a) => a.getFlag("foundry-3d-view", "e2e"))) await a.delete();

  const actorType = game.documentTypes.Actor.find((t) => t !== "base");
  const g = json.grid;
  const scene = await Scene.create({
    name: "F3D Sample",
    background: { src: bg },
    width: g.sceneWidth,
    height: g.sceneHeight,
    padding: 0.08,
    grid: { size: g.size, type: 1, distance: g.distance, units: "ft" },
    tokenVision: true,
    fog: { exploration: true },
    environment: { darknessLevel: 0.3, globalLight: { enabled: true } },
    foregroundElevation: 20,
    flags: { "foundry-3d-view": { heights: json.heights } },
  });
  // v14 keeps the background on the scene's level; creating with `background` doesn't fill it.
  if (scene.levels?.size) {
    await scene.initialLevel.update({ background: { src: bg, color: "#121214" }, elevation: { top: 20 } });
  }
  // The sample is authored with 200px padding; Foundry decides the real padding, so shift by it.
  const dim = scene.getDimensions?.() ?? scene.dimensions;
  const dx = dim.sceneX - g.sceneX, dy = dim.sceneY - g.sceneY;
  const sx = (c) => [c[0] + dx, c[1] + dy, c[2] + dx, c[3] + dy];
  const walls = await scene.createEmbeddedDocuments("Wall", json.walls.filter((w) => !w.level).map((w) => ({
    c: sx(w.c), door: w.door ?? 0, ds: w.ds ?? 0, move: w.move ?? 20, sight: w.sight ?? 20, light: w.light ?? 20, sound: 20, flags: w.flags ?? {},
  })));
  const tokens = [];
  for (const t of json.tokens.filter((t) => !t.level)) {
    const friendly = t.disposition === 1;
    // Every token gets an actor (some systems, e.g. CoC7 on v14, throw on actor-less tokens).
    const actor = await Actor.create({
      name: t.name, type: actorType, img: imgs[t._id],
      ownership: friendly ? { default: 0, [player.id]: 3 } : { default: 0 },
      prototypeToken: { actorLink: friendly, sight: { enabled: friendly }, texture: { src: imgs[t._id] } },
      flags: { "foundry-3d-view": { e2e: true } },
    });
    const actorId = actor.id;
    tokens.push({
      name: t.name, x: t.x + dx, y: t.y + dy, width: t.width ?? 1, height: t.height ?? 1, elevation: t.elevation ?? 0,
      hidden: !!t.hidden, disposition: t.disposition, actorId, actorLink: friendly,
      texture: { src: imgs[t._id] }, sight: { enabled: friendly }, light: t.light ?? {},
      flags: { "foundry-3d-view": { key: t._id } },
    });
  }
  const tokenDocs = await scene.createEmbeddedDocuments("Token", tokens);
  await scene.createEmbeddedDocuments("Tile", [
    { x: json.tiles[0].x + dx, y: json.tiles[0].y + dy, width: json.tiles[0].width, height: json.tiles[0].height, rotation: 15, texture: { src: rug }, elevation: 0, sort: 1 },
    { x: json.tiles[1].x + dx, y: json.tiles[1].y + dy, width: json.tiles[1].width, height: json.tiles[1].height, texture: { src: roof }, elevation: 20, sort: 2 },
  ]);
  await scene.createEmbeddedDocuments("AmbientLight", json.lights.map((l) => ({ x: l.x + dx, y: l.y + dy, config: l.config })));
  await scene.activate();
  const byKey = Object.fromEntries(tokenDocs.map((d) => [d.getFlag("foundry-3d-view", "key"), d.id]));
  const wallAt = (c) => walls.find((w) => w.c.join() === sx(c).join())?.id;
  return {
    scene: scene.id,
    corridorDoor: wallAt([1500, 700, 1500, 800]), // w15: corridor -> room B
    secretDoor: wallAt([700, 1100, 800, 1100]), // w7: room A -> room C
    tokens: byKey,
    player: player.id,
    bricks,
    planks,
    plainWall: wallAt([400, 400, 1100, 400]), // w1: room A north wall
    windowWall: wallAt([500, 1100, 500, 1600]), // room C west wall (sight: proximity)
    halfWall: wallAt([1600, 900, 1800, 900]), // parapet, 3D height 0.5
    glassWall: wallAt([1600, 1400, 1800, 1400]), // invisible wall (sight: none)
    sceneX: dim.sceneX,
    sceneY: dim.sceneY,
  };
});
await gm.waitForFunction((id) => canvas.ready && canvas.scene?.id === id, ids.scene, { timeout: 60000 }).catch(async () => {
  console.log("scene not viewed yet:", await gm.evaluate(() => JSON.stringify({ ready: canvas.ready, viewed: canvas.scene?.id, loading: canvas.loading })));
  await gm.evaluate((id) => game.scenes.get(id).view(), ids.scene);
  await gm.waitForFunction((id) => canvas.ready && canvas.scene?.id === id, ids.scene, { timeout: 60000 });
});
await atRest(2500);
check("scene built in Foundry", true, `scene ${ids.scene}, ${Object.keys(ids.tokens).length} tokens`);

/* ------------------------------------------------------------------------------------------ */
/* GM tests                                                                                    */
/* ------------------------------------------------------------------------------------------ */
const toolSel = '[data-tool="f3dToggle"]';
await gm.evaluate(() => ui.controls.activate?.({ control: "tokens" }));
await atRest(500);
const toolVisible = await gm.locator(toolSel).count();
check("cube button in Token controls (v13 getSceneControlButtons)", toolVisible > 0);
if (toolVisible) await gm.locator(toolSel).first().click();
else await gm.evaluate(() => game.modules.get("foundry-3d-view").api.open());
await gm.waitForFunction(() => game.modules.get("foundry-3d-view").api.isOpen, null, { timeout: 30000 });
await gm.waitForFunction(() => !!game.modules.get("foundry-3d-view").api._controller?.interaction, null, { timeout: 60000 });
// With no token selected the GM's view starts on the scene's first token, and Foundry lists the
// tokens in the order of their random ids: start on the same one every run, for the pictures.
await gm.evaluate((id) => {
  const doc = canvas.scene.tokens.get(id), size = canvas.dimensions.size;
  game.modules.get("foundry-3d-view").api._controller.view.resetCamera({ x: doc.x + (doc.width * size) / 2, y: doc.y + (doc.height * size) / 2 });
}, ids.tokens.mage);
await atRest(1500);
// Interface: first-time welcome card, the toolbar docked above Foundry's hotbar, the GM's building
// strip, the shortcuts panel
const ui = await gm.evaluate(async () => {
  const q = (s) => document.querySelector(s);
  const box = (e) => {
    const r = e?.getBoundingClientRect();
    return r && r.width > 0 && r.height > 0 ? { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom) } : null;
  };
  const out = { welcome: !!q("#f3d-overlay .f3d-welcome"), demoOffer: !!q("#f3d-overlay .f3d-welcome-demo") };
  q(".f3d-welcome-ok")?.click();
  await new Promise((r) => setTimeout(r, 800));
  out.welcomeGone = !q("#f3d-overlay .f3d-welcome") && game.settings.get("foundry-3d-view", "seenWelcome") === true;
  const bar = q(".f3d-hud .f3d-bar");
  out.bars = document.querySelectorAll(".f3d-hud .f3d-bar").length;
  out.sets = [...bar.querySelectorAll(":scope > .f3d-set:not([hidden])")].map((s) => s.dataset.set).join(" ");
  out.folded = [...document.querySelectorAll(".f3d-hud .f3d-more > .f3d-set")].map((s) => s.dataset.set).join(" ");
  out.bar = box(bar);
  out.hotbar = box(q("#hotbar"));
  // what Foundry has at the sides: its controls (their frames are larger, and let clicks through)
  const sides = () => [...document.querySelectorAll("#ui-left .ui-control, #players-active, #players-inactive, #sidebar-tabs > menu, #sidebar-content, #chat-notifications .chat-input")].map(box).filter(Boolean);
  out.sides = sides();
  const shown = (key) => !!q(`.f3d-btn[data-key="${key}"]`)?.offsetParent;
  out.drawerClosed = !shown("painting") && !shown("assets");
  out.playersButton = shown("players");
  q('.f3d-btn[data-key="gm"]').click();
  out.drawerOpen = shown("painting") && shown("assets");
  await new Promise((r) => setTimeout(r, 100)); // the strip takes its place
  out.strip = box(q(".f3d-hud .f3d-strip"));
  q('.f3d-btn[data-key="help"]').click();
  out.help = document.querySelectorAll("#f3d-overlay .f3d-help kbd").length;
  out.helpBox = box(q("#f3d-overlay .f3d-help"));
  q('.f3d-btn[data-key="help"]').click();
  out.helpGone = !q("#f3d-overlay .f3d-help");
  const g = getComputedStyle(bar);
  out.themed = g.backgroundColor !== "rgba(0, 0, 0, 0)" && g.borderTopWidth === "1px";
  const move = q('.f3d-btn[data-key="move"]');
  out.move = { named: getComputedStyle(move.querySelector(".f3d-name")).display !== "none", key: move.querySelector(".f3d-key")?.textContent, dimmed: move.getAttribute("aria-disabled"), selected: canvas.tokens.controlled.length };
  out.spriteButton = !!q('.f3d-hud [data-key="spriteFacing"]');
  out.pictures = document.querySelectorAll(".f3d-hud .f3d-btn > svg.f3d-ico").length;
  out.iconFont = !!q(".f3d-hud i[class*='fa-']");
  window._f3dShot = true;
  return out;
});
const overlaps = (a, b) => !!a && !!b && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
check("first open shows the welcome card once (saved per player)", ui.welcome && ui.welcomeGone, JSON.stringify(ui));
check("toolbar: one bar in groups (move, camera, view, GM, the rest), nothing folded away at this size",
  ui.bars === 1 && ui.sets === "play camera view gm app end" && ui.folded === "" && ui.themed, JSON.stringify({ sets: ui.sets, folded: ui.folded }));
check("toolbar sits right above Foundry's hotbar, centred on it, clear of Foundry's side columns",
  !!ui.bar && !!ui.hotbar && ui.bar.bottom <= ui.hotbar.top && ui.hotbar.top - ui.bar.bottom <= 14
    && Math.abs((ui.bar.left + ui.bar.right) / 2 - (ui.hotbar.left + ui.hotbar.right) / 2) <= 2 && !ui.sides.some((s) => overlaps(ui.bar, s)),
  JSON.stringify({ bar: ui.bar, hotbar: ui.hotbar, sides: ui.sides.length }));
check("Move is the main button (named, key M), dimmed while no token is selected", ui.move.named && ui.move.key === "M" && ui.move.selected === 0 && ui.move.dimmed === "true", JSON.stringify(ui.move));
check("toolbar pictures are drawn by the module (no icon font); no sprite-facing button", ui.pictures >= 15 && !ui.iconFont && !ui.spriteButton, JSON.stringify({ pictures: ui.pictures, iconFont: ui.iconFont, sprite: ui.spriteButton }));
check("GM tools folded in a strip above the bar until asked for", ui.drawerClosed && ui.drawerOpen && !!ui.strip && ui.strip.bottom <= ui.bar.top, JSON.stringify(ui));
check("GM: the welcome card offers the demo scene, the toolbar has 'Open for players'", ui.demoOffer && ui.playersButton, JSON.stringify(ui));
check("shortcuts panel (?) opens above the toolbar, beside Foundry's controls, and closes",
  ui.help >= 10 && ui.helpGone && !!ui.helpBox && ui.helpBox.bottom <= ui.strip.top && ui.helpBox.left < 200 && ui.sides.length > 10 && !ui.sides.some((s) => overlaps(ui.helpBox, s)),
  JSON.stringify({ help: ui.help, box: ui.helpBox, strip: ui.strip, sides: ui.sides.length }));
await gm.mouse.move(800, 300); // no Foundry tooltip in the picture
await atRest(600);
await gm.screenshot({ path: join(shots, `foundry-real-${GEN}-toolbar.png`) }).catch((e) => console.log("screenshot failed:", e.message));
await gm.locator('.f3d-btn[data-key="gm"]').click(); // fold the strip again
// A button's name, with its key, comes up in Foundry's own tooltip
await gm.locator('.f3d-btn[data-key="rotateLeft"]').hover();
await gm.waitForFunction(() => document.querySelector("#tooltip")?.classList.contains("active"), null, { timeout: 5000 }).catch(() => {});
const tip = await gm.evaluate(() => {
  const el = document.querySelector("#tooltip"), b = document.querySelector('.f3d-btn[data-key="rotateLeft"]');
  return { active: !!el?.classList.contains("active"), text: el?.textContent.trim(), key: el?.querySelector("kbd")?.textContent, want: game.i18n.localize("F3D.HUD.RotateLeft"), title: b.title, label: b.getAttribute("aria-label") };
});
check("buttons are named in Foundry's tooltip, with their key", tip.active && tip.text?.startsWith(tip.want) && tip.key === "Q" && !tip.title && tip.label === tip.want, JSON.stringify(tip));
await gm.mouse.move(800, 300);
// Foundry's light interface theme, then a larger interface scale: the toolbar follows both
const uiCfg = await gm.evaluate(() => foundry.utils.deepClone(game.settings.get("core", "uiConfig")));
const darkBar = await gm.evaluate(() => getComputedStyle(document.querySelector(".f3d-hud .f3d-bar")).backgroundColor);
await gm.evaluate((cfg) => game.settings.set("core", "uiConfig", { ...cfg, colorScheme: { ...cfg.colorScheme, interface: "light" } }), uiCfg);
await atRest(1200);
const lightUi = await gm.evaluate(() => ({
  foundry: document.querySelector("#interface").classList.contains("theme-light"),
  overlay: document.querySelector("#f3d-overlay").classList.contains("f3d-light"),
  bar: getComputedStyle(document.querySelector(".f3d-hud .f3d-bar")).backgroundColor,
}));
check("toolbar follows Foundry's light interface theme", lightUi.foundry && lightUi.overlay && lightUi.bar !== darkBar, JSON.stringify({ ...lightUi, darkBar }));
await gm.locator('.f3d-btn[data-key="gm"]').click();
await gm.mouse.move(800, 300);
await atRest(400);
await gm.screenshot({ path: join(shots, `foundry-real-${GEN}-toolbar-light.png`) }).catch((e) => console.log("screenshot failed:", e.message));
await gm.locator('.f3d-btn[data-key="gm"]').click();
await gm.evaluate((cfg) => game.settings.set("core", "uiConfig", { ...cfg, uiScale: 1.25 }), uiCfg);
await atRest(1500);
const scaledUi = await gm.evaluate(() => {
  const box = (e) => e.getBoundingClientRect();
  const bar = box(document.querySelector(".f3d-hud .f3d-bar")), hot = box(document.querySelector("#hotbar"));
  return {
    light: document.querySelector("#f3d-overlay").classList.contains("f3d-light"),
    scale: new DOMMatrix(getComputedStyle(document.querySelector(".f3d-hud")).transform).a,
    foundry: document.body.style.getPropertyValue("--ui-scale"),
    gap: Math.round(hot.top - bar.bottom), offCentre: Math.round(Math.abs((bar.left + bar.right) / 2 - (hot.left + hot.right) / 2)), barHeight: Math.round(bar.height),
    inView: bar.left >= 0 && bar.right <= innerWidth,
  };
});
check("toolbar follows Foundry's interface scale (and goes back to the dark theme)",
  !scaledUi.light && Math.abs(scaledUi.scale - 1.25) < 0.01 && scaledUi.gap >= 0 && scaledUi.gap <= 18 && scaledUi.offCentre <= 2 && scaledUi.inView, JSON.stringify(scaledUi));
await gm.evaluate((cfg) => game.settings.set("core", "uiConfig", cfg), uiCfg);
await atRest(1500);
check("toolbar back at Foundry's own scale", await gm.evaluate(() => Math.abs(new DOMMatrix(getComputedStyle(document.querySelector(".f3d-hud")).transform).a - Number(document.body.style.getPropertyValue("--ui-scale") || 1)) < 0.01));
// "Configure 3D View": tabs built from the settings, saving what changed
const cfg = await gm.evaluate(async () => {
  const api = game.modules.get("foundry-3d-view").api;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const out = { inList: [...game.settings.settings.values()].filter((s) => s.namespace === "foundry-3d-view" && s.config).length };
  out.menu = game.settings.menus.has("foundry-3d-view.configure");
  api.openSettings();
  let dlg = null;
  for (let i = 0; i < 40 && !dlg; i++) { await wait(250); dlg = document.querySelector(".f3d-settings-dialog"); }
  if (!dlg) return out;
  out.tabs = [...dlg.querySelectorAll(".f3d-tab")].map((b) => b.dataset.tab);
  out.rows = dlg.querySelectorAll(".form-group[data-setting]").length;
  out.perf = !!dlg.querySelector('[name="f3d.quality"]') && !!dlg.querySelector('[name="f3d.fpsHint"]');
  const help = dlg.querySelector('.f3d-tab-pane[data-tab="help"]');
  out.help = {
    demo: !!help?.querySelector('[data-f3d-action="demo"]'), diagnostics: !!help?.querySelector('[data-f3d-action="diagnostics"]'),
    links: [...(help?.querySelectorAll(".f3d-help-links a") ?? [])].map((a) => a.getAttribute("href")),
    autoOpenOption: !!dlg.querySelector('.f3d-tab-pane[data-tab="camera"] [name="f3d.autoOpen"]'),
  };
  // "Copy diagnostics" through the window's own button (the clipboard is watched, not used)
  const copy = game.clipboard.copyPlainText;
  const wallTexture = game.settings.get("foundry-3d-view", "wallTexture");
  await game.settings.set("foundry-3d-view", "wallTexture", "f3d-assets/bricks.png"); // a file of this world: must not show
  await wait(300);
  game.clipboard.copyPlainText = async (text) => (out.diagnostics = text);
  help?.querySelector('[data-f3d-action="diagnostics"]')?.click();
  for (let i = 0; i < 20 && !out.diagnostics; i++) await wait(100);
  game.clipboard.copyPlainText = copy;
  await game.settings.set("foundry-3d-view", "wallTexture", wallTexture);
  out.names = { world: game.world.id, title: game.world.title, scene: canvas.scene.name, user: game.user.name, system: game.system.id,
    version: game.modules.get("foundry-3d-view").version, foundry: game.version };
  dlg.querySelector('.f3d-tab[data-tab="ambience"]').click();
  out.switched = dlg.querySelector('.f3d-tab-pane[data-tab="ambience"]').classList.contains("active") && !dlg.querySelector('.f3d-tab-pane[data-tab="camera"]').classList.contains("active");
  const before = game.settings.get("foundry-3d-view", "dust3d");
  const box = dlg.querySelector('[name="f3d.dust3d"]');
  box.checked = !before;
  dlg.querySelector('[name="f3d.moveRange"]').value = "7";
  out.shot = true;
  window._f3dCfg = { before, range: game.settings.get("foundry-3d-view", "moveRange") };
  return out;
});
await gm.screenshot({ path: join(shots, `foundry-real-${GEN}-settings.png`) }).catch((e) => console.log("screenshot failed:", e.message));
const cfgSaved = await gm.evaluate(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const dlg = document.querySelector(".f3d-settings-dialog");
  if (!dlg) return {};
  dlg.querySelector('button[data-action="save"]').click();
  for (let i = 0; i < 40 && document.querySelector(".f3d-settings-dialog"); i++) await wait(250);
  await wait(500);
  const out = { dust: game.settings.get("foundry-3d-view", "dust3d") === !window._f3dCfg.before, range: game.settings.get("foundry-3d-view", "moveRange") === 7,
    closed: !document.querySelector(".f3d-settings-dialog") };
  await game.settings.set("foundry-3d-view", "dust3d", window._f3dCfg.before);
  await game.settings.set("foundry-3d-view", "moveRange", window._f3dCfg.range);
  return out;
});
const quality = await gm.evaluate(async () => {
  const c = game.modules.get("foundry-3d-view").api._controller, v = c.view;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const out = { tab: !!window._f3dPerfTab, pr0: v.renderer.getPixelRatio() };
  await game.settings.set("foundry-3d-view", "quality", "low");
  await wait(600);
  out.low = v.options.quality === "low" && v.renderer.getPixelRatio() <= 1 && v.fogUniforms.f3dAoOn.value === 0;
  await game.settings.set("foundry-3d-view", "quality", "high");
  await wait(600);
  out.high = v.options.quality === "high" && v.renderer.getPixelRatio() === out.pr0 && v.fogUniforms.f3dAoOn.value === 1;
  // the low-FPS hint: once per session, and only when the player wants it
  const info = ui.notifications.info;
  let said = 0;
  ui.notifications.info = (...a) => { said++; return info.apply(ui.notifications, a); };
  c._fpsHinted = false;
  c._onLowFps(9);
  c._onLowFps(9);
  out.hintOnce = said === 1;
  ui.notifications.info = info;
  return out;
});
check("quality preset applies live (low and back to high)", quality.low && quality.high, JSON.stringify(quality));
check("low FPS suggests a lighter quality, once", quality.hintOnce, JSON.stringify(quality));
check("settings: one 'Configure 3D View' menu instead of a long list", cfg.menu && cfg.inList === 0, JSON.stringify(cfg));
check("settings window: tabs built from the settings", cfg.tabs?.length === 7 && cfg.perf && cfg.rows > 25, JSON.stringify({ ...cfg, diagnostics: undefined }));
check("settings window: Help tab (demo scene, diagnostics, guide and report links) and the player's 'let the GM open it' option",
  cfg.tabs?.at(-1) === "help" && cfg.help?.demo && cfg.help.diagnostics && cfg.help.autoOpenOption && cfg.help.links.length === 2
  && cfg.help.links.every((h) => h.startsWith("https://github.com/")), JSON.stringify(cfg.help));
{
  const d = cfg.diagnostics ?? "", n = cfg.names ?? {};
  check("diagnostics: versions, graphics card, frame rate, settings and active modules",
    d.includes(`**Module:** foundry-3d-view ${n.version}`) && d.includes(`**Foundry:** ${n.foundry}`) && d.includes(`**System:** ${n.system} `)
    && /\*\*Graphics:\*\* (?!unknown)\S/.test(d) && /\*\*3D view:\*\* open, (\d+ FPS|FPS not measured yet), quality /.test(d) && d.includes("quality=") && /Active modules \(\d+\):\*\* .*foundry-3d-view/.test(d),
    d.replace(/\n/g, " | ").slice(0, 900));
  check("diagnostics: no world, scene or user name and no file path",
    !!d && ![n.world, n.title, n.scene, n.user, "f3d-assets", "bricks"].some((s) => s && d.includes(s)) && d.includes("wallTexture=(custom)"),
    JSON.stringify(n));
}
check("settings window: tabs switch, Save stores what changed", cfg.switched && cfgSaved.dust && cfgSaved.range && cfgSaved.closed, JSON.stringify(cfgSaved));

const gmState = await gm.evaluate(() => {
  const c = game.modules.get("foundry-3d-view").api._controller;
  const v = c.view;
  const sidebar = document.getElementById("sidebar");
  const r = sidebar?.getBoundingClientRect();
  const hit = r ? document.elementFromPoint(r.left + r.width / 2, r.top + 80) : null;
  const ctrl = document.querySelector("#scene-controls, #controls");
  const btn = ctrl?.querySelector("button, [data-control]");
  const cr = btn?.getBoundingClientRect();
  const hitCtrl = cr ? document.elementFromPoint(cr.left + cr.width / 2, cr.top + cr.height / 2) : null;
  return {
    overlayAfterBoard: document.getElementById("board")?.nextElementSibling?.id === "f3d-overlay",
    walls: v.walls.size, tokens: v.tokens.size, tiles: v.tiles.size, lights: v.lights.length,
    bgLoaded: !!v.bgTexture, darkness: v.darkness,
    sidebarOnTop: !!hit && !!sidebar?.contains(hit),
    controlsOnTop: !!hitCtrl && !!ctrl?.contains(hitCtrl),
    hud: !!document.querySelector(".f3d-hud"),
  };
});
check("3D overlay opened right after #board", gmState.overlayAfterBoard && gmState.hud);
check("scene loaded into 3D (walls/tokens/tiles/lights/background)", gmState.walls > 20 && gmState.tokens === 5 && gmState.tiles === 2 && gmState.lights >= 4 && gmState.bgLoaded,
  JSON.stringify({ walls: gmState.walls, tokens: gmState.tokens, tiles: gmState.tiles, lights: gmState.lights, bg: gmState.bgLoaded }));
check("Foundry sidebar stays clickable above the overlay", gmState.sidebarOnTop);
check("Foundry scene controls stay clickable above the overlay", gmState.controlsOnTop);
check("darkness read from Foundry", Math.abs(gmState.darkness - 0.3) < 0.05, `darkness ${gmState.darkness}`);
await gm.screenshot({ path: join(shots, `foundry-real-${GEN}-gm.png`) }).catch((e) => console.log("screenshot failed:", e.message));

// Door: update in Foundry -> door swings in 3D
const doorSwing = await gm.evaluate(async (id) => {
  const v = game.modules.get("foundry-3d-view").api._controller.view;
  const e = v.walls.get(id);
  if (!e?.door) return "entry=" + JSON.stringify(e && { instanced: e.instanced, data: e.data }) + " doc=" + JSON.stringify(canvas.scene.walls.get(id)?.toObject());
  const before = v.walls.get(id).door.target;
  await canvas.scene.walls.get(id).update({ ds: 1 });
  const after = v.walls.get(id).door.target;
  await canvas.scene.walls.get(id).update({ ds: 0 });
  return Math.abs(after - before - Math.PI / 2) < 1e-6;
}, ids.corridorDoor);
check("updateWall: door swings in 3D", doorSwing === true, typeof doorSwing === "string" ? doorSwing : "");
// Opening a door: the leaf turns 90° and rests against the wall end instead of cutting into it,
// and the closed door has its own look (the module's wooden door), not the wall's.
const leaf = await gm.evaluate(async (id) => {
  const v = game.modules.get("foundry-3d-view").api._controller.view;
  const doc = canvas.scene.walls.get(id);
  const e = v.walls.get(id);
  const closedKey = e.materialKey;
  const hasArt = !!e.mesh.material.map;
  await doc.update({ ds: 1 });
  await new Promise((r) => setTimeout(r, 2500));
  e.mesh.updateWorldMatrix(true, false);
  // Leaf corners on the ground, in canvas px
  const g = v.grid, pts = [];
  for (const x of [0, 1]) for (const z of [-0.5, 0.5]) {
    const p = e.mesh.localToWorld(new e.mesh.position.constructor(x - 0.5, 0, z));
    pts.push({ x: p.x * g.size + g.centerX, y: p.z * g.size + g.centerY });
  }
  await doc.update({ ds: 0 });
  await new Promise((r) => setTimeout(r, 1500));
  const [x1, y1, x2, y2] = doc.c;
  // Open, the leaf stands across the wall line: its far end is about one door length away from it
  const dist = (p) => Math.abs((y2 - y1) * p.x - (x2 - x1) * p.y + x2 * y1 - y2 * x1) / Math.hypot(x2 - x1, y2 - y1);
  return { closedKey, hasArt, far: Math.max(...pts.map(dist)) / g.size, near: Math.min(...pts.map(dist)) / g.size };
}, ids.corridorDoor);
check("door has its own look (not the wall's) and opens flat against the wall end", leaf.closedKey === "door" && leaf.hasArt && leaf.far > 0.7 && leaf.near < 0.15, JSON.stringify(leaf));

// Token animation: standee follows refreshToken during Foundry's movement animation
const anim = await gm.evaluate(async (id) => {
  const v = game.modules.get("foundry-3d-view").api._controller.view;
  const doc = canvas.scene.tokens.get(id);
  const startX = v.tokens.get(id).target.x;
  const tok = canvas.tokens.get(id);
  const x0 = tok.x, size = canvas.dimensions.size;
  // Headless Foundry runs at ~1 fps, so its own 2D animation may finish in a frame or two:
  // check that the standee tracks the animated 2D token at every sample instead.
  const p = doc.update({ x: doc.x + 300 }, { animation: { duration: 2500 } });
  const samples = [];
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 100));
    samples.push([v.tokens.get(id).target.x - startX, (tok.x - x0) / size]);
  }
  await p;
  await new Promise((r) => setTimeout(r, 1200));
  const end = v.tokens.get(id).target.x;
  const mid = samples.every(([a, b]) => Math.abs(a - b) < 0.35) && samples.some(([a]) => a > 0.05);
  await doc.update({ x: doc.x - 300 }, { animate: false });
  return { startX, end, mid, samples: samples.map(([a, b]) => `${Math.round(a * 100) / 100}/${Math.round(b * 100) / 100}`) };
}, ids.tokens.goblin);
check("updateToken: standee ends on the new square", Math.abs(anim.end - anim.startX - 3) < 0.01, `start ${anim.startX} end ${anim.end}`);
check("refreshToken: standee follows the movement animation", anim.mid, anim.samples.join(","));
// Safety net: a 2D animation that stops short (last refreshToken at an old spot) must not leave
// the standee behind once things settle.
const settle = await gm.evaluate(async (id) => {
  const v = game.modules.get("foundry-3d-view").api._controller.view;
  const doc = canvas.scene.tokens.get(id);
  Hooks.callAll("refreshToken", { document: doc, x: doc.x - 300, y: doc.y, controlled: false });
  const stale = v.tokens.get(id).data.x === doc.x - 300;
  await new Promise((r) => setTimeout(r, 900));
  return { stale, fixed: v.tokens.get(id).data.x === doc.x && v.tokens.get(id).data.y === doc.y };
}, ids.tokens.goblin);
check("standee settles on the token's real square after an interrupted animation", settle.stale && settle.fixed, JSON.stringify(settle));

// Real mouse: click the hero standee to control it, click a square to move, hover ruler, right-click release
const screenOf = (kind, arg) => gm.evaluate(({ kind, arg }) => {
  const c = game.modules.get("foundry-3d-view").api._controller;
  const v = c.view;
  v.camera.updateMatrixWorld();
  const project = (x, y, z) => {
    const vec = v.camera.position.clone().set(x, y, z).project(v.camera);
    const r = v.renderer.domElement.getBoundingClientRect();
    return { x: r.left + ((vec.x + 1) / 2) * r.width, y: r.top + ((1 - vec.y) / 2) * r.height };
  };
  if (kind === "token") {
    const p = v.tokens.get(arg).group.position;
    return project(p.x, p.y + 0.1, p.z);
  }
  if (kind === "door") {
    const m = v.walls.get(arg).mesh;
    const p = m.getWorldPosition(m.position.clone());
    return project(p.x, p.y + 0.4, p.z);
  }
  const g = v.grid;
  const wx = (g.sceneX + (arg.col + 0.5) * g.size - g.centerX) / g.size;
  const wz = (g.sceneY + (arg.row + 0.5) * g.size - g.centerY) / g.size;
  const h = (v.getHeights().data[arg.row * g.cols + arg.col] || 0) / g.distance;
  return project(wx, h, wz);
}, { kind, arg });

// Top-down makes clicks unambiguous.
await gm.locator('.f3d-btn[data-key="topDown"]').click();
await gm.evaluate(() => {
  const v = game.modules.get("foundry-3d-view").api._controller.view;
  v.resetCamera({ x: 900, y: 800 });
});
await atRest(1500);
let pt = await screenOf("token", ids.tokens.hero);
await gm.mouse.click(pt.x, pt.y);
await atRest(500);
check("click on standee controls the Foundry token", await gm.evaluate((id) => canvas.tokens.get(id)?.controlled, ids.tokens.hero));
check("selection ring shown", await gm.evaluate((id) => game.modules.get("foundry-3d-view").api._controller.view.tokens.get(id).ring.visible, ids.tokens.hero));
check("selecting doesn't show the move range", await gm.evaluate(() => {
  const c = game.modules.get("foundry-3d-view").api._controller;
  return !c.interaction.moveMode && !c.view.moveMesh?.visible;
}));
// Second click on the selected token: move mode (blue squares, Move button lit)
pt = await screenOf("token", ids.tokens.hero);
await gm.mouse.click(pt.x, pt.y);
await atRest(500);
check("second click on the token turns move mode on", await gm.evaluate((id) => {
  const c = game.modules.get("foundry-3d-view").api._controller;
  return c.interaction.moveMode === id && c.view.moveMesh?.visible && document.querySelector('.f3d-btn[data-key="move"]')?.classList.contains("active");
}, ids.tokens.hero));
pt = await screenOf("cell", { col: 3, row: 3 });
await gm.mouse.move(pt.x, pt.y);
await gm.mouse.move(pt.x + 2, pt.y + 1);
await atRest(400);
const ruler = await gm.evaluate(() => document.querySelector(".f3d-ruler-label")?.textContent ?? "");
check("hover ruler uses Foundry measurement", /ft/.test(ruler), ruler);
await gm.screenshot({ path: join(shots, `foundry-real-${GEN}-ruler.png`) }).catch((e) => console.log("screenshot failed:", e.message));
pt = await screenOf("cell", { col: 7, row: 7 });
await gm.mouse.click(pt.x, pt.y);
await atRest(2500);
const heroPos = await gm.evaluate((id) => ({ x: canvas.scene.tokens.get(id).x, y: canvas.scene.tokens.get(id).y }), ids.tokens.hero);
check("click on a square moves the token in Foundry", heroPos.x === ids.sceneX + 700 && heroPos.y === ids.sceneY + 700, JSON.stringify(heroPos));
check("move mode ends after the move", await gm.evaluate(() => !game.modules.get("foundry-3d-view").api._controller.interaction.moveMode));
// Outside move mode a click on the floor doesn't move the token
pt = await screenOf("cell", { col: 5, row: 7 });
await gm.mouse.click(pt.x, pt.y);
await atRest(1200);
check("click on the floor outside move mode doesn't move", await gm.evaluate((id) => canvas.scene.tokens.get(id).x, ids.tokens.hero) === ids.sceneX + 700);
// Right-click on the token opens Foundry's Token HUD at its normal size, around the standee.
pt = await screenOf("token", ids.tokens.hero);
await gm.mouse.click(pt.x, pt.y, { button: "right" });
await atRest(800);
const hudBox = await gm.evaluate((id) => {
  const hud = canvas.tokens.hud;
  const el = hud?.element instanceof HTMLElement ? hud.element : hud?.element?.[0];
  if (!hud?.rendered || !el) return null;
  const btn = el.querySelector(".control-icon");
  const r = el.getBoundingClientRect(), b = btn?.getBoundingClientRect();
  const s = game.modules.get("foundry-3d-view").api._controller.view.tokenScreenRect(id);
  return { w: r.width, h: r.height, btn: b ? Math.round(b.width) : 0, left: r.left, top: r.top, sx: s.x, sy: s.y, sw: s.width };
}, ids.tokens.hero);
check("Token HUD opens at normal size around the standee",
  !!hudBox && hudBox.btn >= 30 && hudBox.left <= hudBox.sx && hudBox.left + hudBox.w >= hudBox.sx + hudBox.sw, JSON.stringify(hudBox));
await gm.screenshot({ path: join(shots, `foundry-real-${GEN}-token-hud.png`) }).catch((e) => console.log("screenshot failed:", e.message));
await gm.evaluate(() => canvas.tokens.hud.close());
await atRest(300);
// Right-click an empty square to release (right-click on a token opens Foundry's Token HUD).
pt = await screenOf("cell", { col: 3, row: 6 });
await gm.mouse.click(pt.x, pt.y, { button: "right" });
await atRest(400);
check("right-click releases control", await gm.evaluate(() => canvas.tokens.controlled.length === 0));

// Frame the whole map (still top-down) for the next clicks.
await gm.evaluate(() => game.modules.get("foundry-3d-view").api._controller.view.resetCamera());
await atRest(1200);
// Click the corridor door in 3D
pt = await screenOf("door", ids.corridorDoor);
await gm.mouse.click(pt.x, pt.y);
await atRest(800);
check("click on a door opens it in Foundry", await gm.evaluate((id) => canvas.scene.walls.get(id).ds === 1, ids.corridorDoor));
await gm.evaluate((id) => canvas.scene.walls.get(id).update({ ds: 0 }), ids.corridorDoor);

// Paint heights with the real mouse, check the scene flag
await gm.locator('.f3d-btn[data-key="gm"]').click();
await gm.locator('.f3d-btn[data-key="painting"]').click();
pt = await screenOf("cell", { col: 11, row: 9 });
const hBefore = await gm.evaluate(() => canvas.scene.getFlag("foundry-3d-view", "heights").data[9 * 24 + 11]);
await gm.mouse.click(pt.x, pt.y);
await atRest(3000); // debounce + server round trip
const hAfter = await gm.evaluate(() => canvas.scene.getFlag("foundry-3d-view", "heights").data[9 * 24 + 11]);
check("height paint saved to the scene flag", hAfter === hBefore + 2.5, `${hBefore} -> ${hAfter}`);
await gm.locator('.f3d-btn[data-key="undo"]').click();
await atRest(1500);
await atRest(3000); // debounce + server round trip
check("undo restores the scene flag", (await gm.evaluate(() => canvas.scene.getFlag("foundry-3d-view", "heights").data[9 * 24 + 11])) === hBefore);
await gm.locator('.f3d-btn[data-key="painting"]').click();

// The painted heights as a .json file, through the browser's own download and file window
{
  const flag = () => gm.evaluate(() => canvas.scene.getFlag("foundry-3d-view", "heights"));
  const start = await flag();
  const isStart = async () => JSON.stringify(await flag()) === JSON.stringify(start);
  const download = async (act) => {
    const [file] = await Promise.all([gm.waitForEvent("download", { timeout: 15000 }), act()]);
    return { name: file.suggestedFilename(), text: readFileSync(await file.path(), "utf8") };
  };
  /** Import a file; the buttons of the question it raised (none when it went straight in) and the notices. */
  const importFile = async (name, content) => {
    await gm.evaluate(() => ui.notifications.clear());
    const [chooser] = await Promise.all([gm.waitForEvent("filechooser", { timeout: 15000 }), gm.locator('.f3d-btn[data-key="importHeights"]').click()]);
    await chooser.setFiles({ name, mimeType: "application/json", buffer: Buffer.from(typeof content === "string" ? content : JSON.stringify(content)) });
    await atRest(800);
    return gm.evaluate(() => ({
      asks: [...document.querySelectorAll(".application.dialog footer button[data-action]")].map((b) => b.dataset.action).join(),
      first: document.querySelector(".application.dialog footer button[data-action][autofocus]")?.dataset.action,
      notes: [...document.querySelectorAll("#notifications .notification")].map((n) => n.textContent.trim()).join(" | "),
    }));
  };
  const answer = async (action) => {
    await gm.locator(`.application.dialog footer button[data-action="${action}"]`).click();
    await atRest(1500); // debounce + server round trip
  };
  const undo = async () => {
    await gm.locator('.f3d-btn[data-key="undo"]').click();
    await atRest(1500);
  };

  const out = await download(() => gm.locator('.f3d-btn[data-key="exportHeights"]').click());
  const drawing = JSON.parse(out.text);
  check("heights file: Export downloads a .json named after the scene, with the map drawn in it", out.name === "f3d-sample-heights.json" && drawing.distance === 5 && drawing.units === "ft"
    && drawing.heights.length === start.rows && JSON.stringify(drawing.heights.flat()) === JSON.stringify(start.data), out.text.slice(0, 160).replace(/\s+/g, " "));
  const again = await importFile(out.name, out.text);
  const scene = await download(() => gm.evaluate(() => canvas.scene.exportToJSON()));
  const fromScene = await importFile(scene.name, scene.text);
  check("heights file: the same heights are recognised, in that file and in a scene exported by Foundry", !again.asks && /already/.test(again.notes) && !fromScene.asks && /already/.test(fromScene.notes) && await isStart(),
    JSON.stringify({ again, fromScene }));

  drawing.heights[2][2] += 7.5;
  const asked = await importFile("by-hand.json", drawing);
  await answer("cancel");
  const cancelled = await isStart();
  await importFile("by-hand.json", drawing);
  await answer("keep");
  const changed = (await flag()).data.flatMap((v, i) => (v !== start.data[i] ? [[i, v]] : []));
  const ground = await gm.evaluate(() => { const v = game.modules.get("foundry-3d-view").api._controller.view, g = v.grid; return v.terrainYAt(g.sceneX + 2.5 * g.size, g.sceneY + 2.5 * g.size) * g.distance; });
  await undo();
  check("heights file: Import asks before replacing painted heights, saves them in the scene, and Undo takes it back",
    asked.asks === "keep,cancel" && cancelled && JSON.stringify(changed) === JSON.stringify([[2 * 24 + 2, drawing.heights[2][2]]]) && ground === drawing.heights[2][2] && await isStart(),
    JSON.stringify({ asked, cancelled, changed, ground }));

  // the same map on a coarser grid, in metres, with a hole: 1.5 m a square there, 5 ft here
  const coarse = { distance: 1.5, units: "m", heights: Array.from({ length: start.rows / 2 }, (_, r) => Array.from({ length: start.cols / 2 }, (_, c) => (r === 0 && c === 0 ? -3 : r === c ? 3 : 0))) };
  const other = await importFile("coarse.json", coarse);
  await gm.screenshot({ path: join(shots, `foundry-real-${GEN}-heights-import.png`) }).catch((e) => console.log("screenshot failed:", e.message));
  await answer("stretch");
  const wide = await flag();
  const fits = wide.cols === start.cols && wide.rows === start.rows
    && wide.data.every((v, i) => { const c = i % wide.cols, r = Math.floor(i / wide.cols), k = Math.floor(c / 2); return v === (k === Math.floor(r / 2) && k > 0 ? 10 : 0); });
  const said = await gm.evaluate(() => document.querySelector("#notifications .notification")?.textContent.trim());
  await undo();
  check("heights file: another size and unit: asks to stretch or keep, two squares high stays two squares high", other.asks === "stretch,keep,cancel" && other.first === "stretch" && fits && /1\.5 m.*5 ft/.test(said ?? "") && await isStart(),
    JSON.stringify({ other, fits, said }));

  const broken = [["{ heights: [", /not a valid/], [{ name: "x" }, /no painted heights/], [[[0, 0], [0]], /row 2 has 1/], [[[0, "<b>tall</b>"]], /row 1, square 2: "<b>tall<\/b>" is not a height/]];
  const errors = [];
  for (const [content, says] of broken) {
    const r = await importFile("broken.json", content);
    errors.push(!r.asks && says.test(r.notes) ? "" : JSON.stringify(r));
  }
  check("heights file: a file that cannot be used says why and changes nothing", errors.every((x) => !x) && await isStart(), errors.join(" "));
  await gm.evaluate(() => ui.notifications.clear());
}
await gm.locator('.f3d-btn[data-key="gm"]').click();
await gm.locator('.f3d-btn[data-key="topDown"]').click();
await gm.evaluate(() => game.modules.get("foundry-3d-view").api._controller.view.resetCamera());
await atRest(800);

// Walls: The Sims cutaway by default (front walls of each room sink, back walls stay up),
// following the camera; the button cycles cutaway -> down -> up and persists per client.
await atRest(1500);
const sims = await gm.evaluate(async () => {
  const v = game.modules.get("foundry-3d-view").api._controller.view;
  const cutIds = () => new Set([...v.walls].filter(([, w]) => w.cut < 0.5).map(([id]) => id));
  const a = cutIds();
  const out = { mode: v.cutMode, cut: a.size, up: [...v.walls.values()].filter((w) => w.cut > 0.99).length, caps: v.capMesh?.count ?? 0 };
  v.rotateBy(180, { animate: false });
  // walls wait for the camera to settle, hold 1.5 s after a change, then ease over 0.4 s
  await new Promise((r) => setTimeout(r, 3500));
  const b = cutIds();
  out.follows = b.size > 0 && [...a].some((id) => !b.has(id)) && [...b].some((id) => !a.has(id));
  v.rotateBy(-180, { animate: false });
  await new Promise((r) => setTimeout(r, 3500));
  return out;
});
check("The Sims cutaway is the default: front walls cut, back walls up", sims.mode === "cutaway" && sims.cut > 0 && sims.up > 0 && sims.caps > 0, JSON.stringify(sims));
check("cutaway follows the camera (turning around swaps front and back walls)", sims.follows);
// A wall pinned "always up" in its Wall config stays up in the cutaway; C cycles the wall modes
const pinned = await gm.evaluate(async () => {
  const c = game.modules.get("foundry-3d-view").api._controller, v = c.view;
  const id = [...v.walls].find(([, w]) => w.cut < 0.5 && !w.door)?.[0];
  if (!id) return { id: null };
  await canvas.scene.walls.get(id).setFlag("foundry-3d-view", "cut", "up");
  await new Promise((r) => setTimeout(r, 2500));
  const up = v.walls.get(id).cut > 0.95;
  await canvas.scene.walls.get(id).unsetFlag("foundry-3d-view", "cut");
  await new Promise((r) => setTimeout(r, 1000));
  c.interaction.setHovering(true);
  const m0 = v.cutMode;
  document.body.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyC", key: "c", bubbles: true, cancelable: true }));
  const m1 = v.cutMode;
  for (let i = 0; i < 2; i++) document.body.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyC", key: "c", bubbles: true, cancelable: true }));
  c.interaction.setHovering(false);
  return { id, up, cycles: m1 !== m0, back: v.cutMode === m0 };
});
check("a wall pinned 'always up' stays up in the cutaway", !!pinned.id && pinned.up, JSON.stringify(pinned));
check("C cycles the wall modes", pinned.cycles && pinned.back, JSON.stringify(pinned));
await gm.screenshot({ path: join(shots, `foundry-real-${GEN}-cutaway.png`) }).catch((e) => console.log("screenshot failed:", e.message));
// The walls control has its three modes side by side, the current one lit
const lit = () => gm.evaluate(() => [...document.querySelectorAll('.f3d-hud [data-key="cutaway"] .f3d-btn.active')].map((b) => b.dataset.key).join());
check("walls control: three parts, the current mode lit", (await lit()) === "cutaway-cutaway" && (await gm.locator('.f3d-hud [data-key="cutaway"] .f3d-btn').count()) === 3, await lit());
await gm.locator('.f3d-btn[data-key="cutaway-down"]').click();
check("walls down: every wall lowered, saved to client settings", await gm.waitForFunction(() => {
  const v = game.modules.get("foundry-3d-view").api._controller.view;
  return v.cutMode === "down" && [...v.walls.values()].every((w) => w.height * w.cut <= v.options.cutawayHeight + 0.02) && game.settings.get("foundry-3d-view", "cutMode") === "down";
}, null, { timeout: 10000 }).then(() => true, () => false) && (await lit()) === "cutaway-down");
await gm.locator('.f3d-btn[data-key="cutaway-up"]').click();
check("walls up: every wall back up", await gm.waitForFunction(() => [...game.modules.get("foundry-3d-view").api._controller.view.walls.values()].every((w) => w.cut > 0.95), null, { timeout: 10000 }).then(() => true, () => false) && (await lit()) === "cutaway-up");
await gm.locator('.f3d-btn[data-key="cutaway-cutaway"]').click();

// Darkness change follows Foundry
await gm.evaluate(() => canvas.scene.update({ environment: { darknessLevel: 0.8 } }));
await atRest(3500);
const dark = await gm.evaluate(() => game.modules.get("foundry-3d-view").api._controller.view.darkness);
check("darkness change reaches the 3D lights", dark > 0.6, `darkness ${dark}`);

// Foundry's rendered lighting and the selected token's vision in 3D (GM)
await gm.evaluate(async () => {
  await canvas.scene.update({ environment: { darknessLevel: 0.85, globalLight: { enabled: false } } });
  canvas.tokens.releaseAll();
});
await atRest(3000);
const cellLight = (c, r) => gm.evaluate(({ c, r }) => {
  const v = game.modules.get("foundry-3d-view").api._controller.view;
  const s = v.lightSample;
  if (!s) return null;
  const x = Math.floor((c + 0.5) * s.k), y = Math.floor((r + 0.5) * s.k);
  const i = (y * s.w + x) * 4;
  return { illum: (s.illum[i] + s.illum[i + 1] + s.illum[i + 2]) / 3, color: s.color[i] + s.color[i + 1] + s.color[i + 2] };
}, { c, r });
const lit0 = await gm.evaluate(() => {
  const c = game.modules.get("foundry-3d-view").api._controller;
  return { source: c.view.lightSource, sampling: c._sampling, fog: c.view.fogUniforms.f3dFogOn.value };
});
check("lighting comes from Foundry's own rendering", lit0.source === "foundry" && lit0.sampling, JSON.stringify(lit0));
const heroRoom = await cellLight(5, 5), rock = await cellLight(23, 15), dais = await cellLight(19, 4);
check("room lit by the hero's torch is bright, far rock is dark", heroRoom?.illum > 180 && rock?.illum < 140, JSON.stringify({ heroRoom, rock }));
check("coloured light (torch) reaches the 3D colour map", heroRoom?.color > 10, JSON.stringify(heroRoom));
check("GM without a selected token sees every light (no fog)", lit0.fog === 0 && dais?.illum > 180, JSON.stringify({ dais, fog: lit0.fog }));
// Adaptive: turning the brazier off darkens the dais in 3D
const brazierId = await gm.evaluate(() => canvas.scene.lights.find((l) => l.config.dim === 40 && l.config.bright === 20)?.id);
await gm.evaluate((id) => canvas.scene.lights.get(id).update({ hidden: true }), brazierId);
await atRest(2500);
const daisOff = await cellLight(19, 4);
check("light turned off in Foundry darkens the 3D view", daisOff?.illum < dais.illum - 40, JSON.stringify({ before: dais?.illum, after: daisOff?.illum }));
await gm.evaluate((id) => canvas.scene.lights.get(id).update({ hidden: false }), brazierId);
// Token vision: the GM selects the hero -> 3D shows only what the hero sees
await gm.evaluate((id) => canvas.tokens.get(id).control({ releaseOthers: true }), ids.tokens.hero);
await atRest(3000);
const tv = await gm.evaluate((ids) => {
  const c = game.modules.get("foundry-3d-view").api._controller;
  const v = c.view;
  const g = v.grid;
  return {
    tokenVision: canvas.visibility.tokenVision,
    fog: v.fogUniforms.f3dFogOn.value,
    heroRoom: v.fogStates?.[5 * g.cols + 5],
    roomB: v.fogStates?.[10 * g.cols + 19],
    goblin: v.tokens.get(ids.tokens.goblin).group.visible,
    hero: v.tokens.get(ids.tokens.hero).group.visible,
  };
}, ids);
check("GM selecting a token: 3D fog follows that token's vision", tv.tokenVision && tv.fog === 1 && tv.heroRoom === 2 && tv.roomB !== 2, JSON.stringify(tv));
check("GM selecting a token: tokens it can't see are hidden in 3D", tv.hero && !tv.goblin, JSON.stringify(tv));
await gm.screenshot({ path: join(shots, `foundry-real-${GEN}-gm-token-vision.png`) }).catch((e) => console.log("screenshot failed:", e.message));
await gm.evaluate(() => canvas.tokens.releaseAll());
await atRest(2500);
const tv2 = await gm.evaluate((ids) => {
  const v = game.modules.get("foundry-3d-view").api._controller.view;
  return { fog: v.fogUniforms.f3dFogOn.value, goblin: v.tokens.get(ids.tokens.goblin).group.visible };
}, ids);
check("releasing the token gives the GM the full view back", tv2.fog === 0 && tv2.goblin, JSON.stringify(tv2));
await gm.evaluate(() => {
  const v = game.modules.get("foundry-3d-view").api._controller.view;
  v.setTopDown(false);
  v.resetCamera();
});
await atRest(1500);
await gm.screenshot({ path: join(shots, `foundry-real-${GEN}-foundry-lighting.png`) }).catch((e) => console.log("screenshot failed:", e.message));
await gm.evaluate(() => canvas.scene.update({ environment: { darknessLevel: 0.3, globalLight: { enabled: true } } }));

// Wall look: default inherits the map; module settings switch to textures; the Wall config sheet
// gets a "3D texture" field whose value overrides one wall.
const keyOf = (id) => gm.evaluate((id) => game.modules.get("foundry-3d-view").api._controller.view.wallMaterialKeyOf(id), id);
check("walls inherit the map by default", (await keyOf(ids.plainWall)) === "map", await keyOf(ids.plainWall));
await gm.evaluate(async (ids) => {
  await game.settings.set("foundry-3d-view", "wallTexture", ids.bricks);
  await game.settings.set("foundry-3d-view", "doorTexture", ids.planks);
  await game.settings.set("foundry-3d-view", "wallMode", "texture");
}, ids);
await atRest(1500);
check("wall/door texture settings apply live (doors separate from walls)", (await keyOf(ids.plainWall)) === `tex:repeat:1:${ids.bricks}` && (await keyOf(ids.corridorDoor)) === `door:fit:${ids.planks}`,
  `${await keyOf(ids.plainWall)} / ${await keyOf(ids.corridorDoor)}`);
check("wall texture loaded from Foundry", await gm.evaluate((src) => !!game.modules.get("foundry-3d-view").api._controller.view.wallMaterials.get(`tex:repeat:1:${src}`)?.map?.image, ids.bricks));
await gm.evaluate(() => {
  const v = game.modules.get("foundry-3d-view").api._controller.view;
  v.setTopDown(false);
  v.resetCamera({ x: 1000, y: 800 });
});
await atRest(1500);
await gm.screenshot({ path: join(shots, `foundry-real-${GEN}-walls-texture.png`) }).catch((e) => console.log("screenshot failed:", e.message));

await gm.evaluate((id) => canvas.scene.walls.get(id).sheet.render(true), ids.plainWall);
await gm.waitForSelector('[name="flags.foundry-3d-view.texture"]', { timeout: 15000 }).catch(() => {});
const fieldInfo = await gm.evaluate(() => {
  const el = document.querySelector('[name="flags.foundry-3d-view.texture"]');
  return el ? el.tagName.toLowerCase() : null;
});
check("Wall config sheet has the 3D texture field", !!fieldInfo, String(fieldInfo));
await gm.screenshot({ path: join(shots, `foundry-real-${GEN}-wall-config.png`) }).catch((e) => console.log("screenshot failed:", e.message));
if (fieldInfo) {
  await gm.evaluate((src) => {
    const el = document.querySelector('[name="flags.foundry-3d-view.texture"]');
    el.value = src;
    const input = el.querySelector?.("input") ;
    if (input) input.value = src;
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }, ids.planks);
  const form = gm.locator('[name="flags.foundry-3d-view.texture"]').locator("xpath=ancestor::form[1]");
  await form.locator('button[type="submit"]').first().click();
  await atRest(1500);
  const flag = await gm.evaluate((id) => canvas.scene.walls.get(id).getFlag("foundry-3d-view", "texture"), ids.plainWall);
  check("saving the sheet stores the wall flag", flag === ids.planks, String(flag));
  check("per-wall texture overrides the setting in 3D", (await keyOf(ids.plainWall)) === `tex:repeat:1:${ids.planks}`, await keyOf(ids.plainWall));
  await gm.evaluate((id) => canvas.scene.walls.get(id).unsetFlag("foundry-3d-view", "texture"), ids.plainWall);
}
await gm.evaluate(async () => {
  await game.settings.set("foundry-3d-view", "wallMode", "map");
  await game.settings.set("foundry-3d-view", "doorTexture", "");
});
await atRest(800);
check("back to map look", (await keyOf(ids.plainWall)) === "map");

// Texture library: the Library button in the Wall config sheet opens the thumbnails; picking one
// fills the field with its f3d: path.
await gm.evaluate((id) => canvas.scene.walls.get(id).sheet.render(true), ids.plainWall);
await gm.waitForSelector('.f3d-lib-btn[data-target="flags.foundry-3d-view.texture"]', { timeout: 15000 }).catch(() => {});
await gm.locator('.f3d-lib-btn[data-target="flags.foundry-3d-view.texture"]').first().click().catch(() => {});
await gm.waitForSelector(".f3d-lib-item", { timeout: 15000 }).catch(() => {});
const libDialog = await gm.evaluate(() => ({
  items: document.querySelectorAll(".f3d-lib-item").length,
  thumbs: [...document.querySelectorAll(".f3d-lib-item img")].filter((i) => /\/assets\/textures\/wall-[a-z-]+\.webp$/.test(i.src)).length,
}));
await gm.screenshot({ path: join(shots, `foundry-real-${GEN}-library.png`) }).catch((e) => console.log("screenshot failed:", e.message));
await gm.locator('.f3d-lib-item[data-src="f3d:wall/marble"]').click().catch(() => {});
await atRest(600);
const picked = await gm.evaluate(() => {
  const el = document.querySelector('[name="flags.foundry-3d-view.texture"]');
  return el?.value ?? el?.querySelector?.("input")?.value ?? null;
});
check("texture library: 24 wall pictures, picking one fills the field", libDialog.items === 24 && libDialog.thumbs === 24 && picked === "f3d:wall/marble", JSON.stringify({ ...libDialog, picked }));
await gm.evaluate((id) => canvas.scene.walls.get(id).sheet.close(), ids.plainWall);
await atRest(500);

// Scene config: the 3D section with ambience themes; saving a theme restyles this scene in 3D
await gm.evaluate(() => canvas.scene.sheet.render(true));
await gm.waitForSelector('.f3d-scene-style select[name="flags.foundry-3d-view.style.theme"]', { timeout: 15000 }).catch(() => {});
const sceneField = await gm.evaluate(() => {
  const sel = document.querySelector('.f3d-scene-style select[name="flags.foundry-3d-view.style.theme"]');
  return sel ? sel.options.length : 0;
});
check("Scene config has 'Open in 3D for players'",
  await gm.evaluate(() => document.querySelector('.f3d-scene-style input[type="checkbox"][name="flags.foundry-3d-view.autoOpen"]')?.checked === false));
let themed = null;
if (sceneField) {
  await gm.evaluate(() => {
    const sel = document.querySelector('.f3d-scene-style select[name="flags.foundry-3d-view.style.theme"]');
    sel.value = "dungeon";
    sel.dispatchEvent(new Event("change", { bubbles: true }));
  });
  const form = gm.locator(".f3d-scene-style").locator("xpath=ancestor::form[1]");
  await form.locator('button[type="submit"]').first().click().catch(() => {});
  await atRest(3000);
  // the pictures (wall and floor) load on their own time; the relief comes with the picture
  await gm.waitForFunction((id) => {
    const v = game.modules.get("foundry-3d-view").api._controller.view;
    return !!v.wallMaterials.get(v.wallMaterialKeyOf(id))?.normalMap;
  }, ids.plainWall, { timeout: 30000 }).catch(() => {});
  themed = await gm.evaluate((ids) => {
    const v = game.modules.get("foundry-3d-view").api._controller.view;
    return {
      flag: canvas.scene.getFlag("foundry-3d-view", "style")?.theme,
      wall: v.wallMaterialKeyOf(ids.plainWall), door: v.wallMaterialKeyOf(ids.corridorDoor),
      relief: !!v.wallMaterials.get(v.wallMaterialKeyOf(ids.plainWall))?.normalMap,
      // squares covered by one repeat of the wall texture (1 / the V scale the shader uses)
      size: 1 / (v.wallMaterials.get(v.wallMaterialKeyOf(ids.plainWall))?.userData.texUniforms?.f3dTexP.value.y ?? NaN),
      sky: v.scene.background.getHexString(), dust: !!v.ambience.dust,
    };
  }, ids);
  await gm.evaluate(() => canvas.scene.sheet?.close?.());
}
check("Scene config has the 3D theme section", sceneField === 8, String(sceneField));
check("library textures keep their own size (dungeon stone: 2 squares a repeat)", !!themed && Math.abs(themed.size - 2) < 1e-6, String(themed?.size));
check("scene theme 'Dungeon': stone walls with relief, reinforced doors, dark sky, dust", !!themed && themed.flag === "dungeon"
  && themed.wall === "tex:repeat:1:f3d:wall/dungeon-stone" && themed.door === "door:fit:f3d:door/reinforced" && themed.relief && themed.sky === "07070b" && themed.dust,
  JSON.stringify(themed));
await gm.evaluate(() => { const v = game.modules.get("foundry-3d-view").api._controller.view; v.setTopDown(false); v.resetCamera({ x: 1000, y: 800 }); });
await atRest(2000);
await gm.screenshot({ path: join(shots, `foundry-real-${GEN}-theme-dungeon.png`) }).catch((e) => console.log("screenshot failed:", e.message));
// Foundry weather -> 3D particles
await gm.evaluate(() => canvas.scene.update({ weather: "rain" }));
await atRest(2000);
const rain = await gm.evaluate(() => game.modules.get("foundry-3d-view").api._controller.view.ambience.weatherCount);
check("scene weather (rain) falls in 3D", rain > 500, String(rain));
await gm.screenshot({ path: join(shots, `foundry-real-${GEN}-weather-rain.png`) }).catch((e) => console.log("screenshot failed:", e.message));
await gm.evaluate(async () => {
  await canvas.scene.update({ weather: "", "flags.foundry-3d-view.-=style": null });
});
await atRest(2500);
check("clearing the theme and weather restores the world look", await gm.evaluate((id) => {
  const v = game.modules.get("foundry-3d-view").api._controller.view;
  return v.wallMaterialKeyOf(id) === "map" && !v.ambience.weather && !v.ambience.dust;
}, ids.plainWall));

// Wall kinds from real Foundry walls
const kinds = await gm.evaluate((ids) => {
  const v = game.modules.get("foundry-3d-view").api._controller.view;
  const w = (id) => v.walls.get(id);
  return {
    window: !!w(ids.windowWall)?.isWindow && w(ids.windowWall).object.children.length === 3,
    glass: !!w(ids.glassWall) && w(ids.glassWall).mesh.material.transparent,
    half: Math.abs((w(ids.halfWall)?.height ?? 0) - 0.5) < 1e-6,
  };
}, ids);
check("window wall drawn with an opening and glass", kinds.window);
check("invisible wall drawn as glass", kinds.glass);
check("half wall (3D height flag) drawn at half height", kinds.half);

// Height field in the Wall config sheet
await gm.evaluate((id) => canvas.scene.walls.get(id).sheet.render(true), ids.plainWall);
await gm.waitForSelector('[name="flags.foundry-3d-view.height"]', { timeout: 15000 }).catch(() => {});
const hasHeightField = await gm.evaluate(() => !!document.querySelector('[name="flags.foundry-3d-view.height"]'));
check("Wall config sheet has the 3D height field", hasHeightField);
if (hasHeightField) {
  await gm.fill('[name="flags.foundry-3d-view.height"]', "0.25");
  await gm.locator('[name="flags.foundry-3d-view.height"]').locator("xpath=ancestor::form[1]").locator('button[type="submit"]').first().click();
  await atRest(1500);
  const h = await gm.evaluate((id) => ({
    flag: canvas.scene.walls.get(id).getFlag("foundry-3d-view", "height"),
    view: game.modules.get("foundry-3d-view").api._controller.view.walls.get(id)?.height,
  }), ids.plainWall);
  check("saving the 3D height stores the flag and lowers the wall", h.flag === 0.25 && Math.abs(h.view - 0.25) < 1e-6, JSON.stringify(h));
  await gm.evaluate((id) => canvas.scene.walls.get(id).unsetFlag("foundry-3d-view", "height"), ids.plainWall);
}

// Bulk tool: select walls in the Walls controls, open the tool, apply "half wall" + texture
await gm.evaluate(() => game.modules.get("foundry-3d-view").api.close());
await gm.evaluate(() => ui.controls.activate?.({ control: "walls" }));
await atRest(800);
await gm.evaluate((ids) => {
  canvas.walls.releaseAll?.();
  for (const id of [ids.plainWall, ids.corridorDoor]) canvas.walls.get(id)?.control({ releaseOthers: false });
}, ids);
const toolBtn = gm.locator('[data-tool="f3dWallStyle"]');
check("bulk wall tool button in Walls controls", (await toolBtn.count()) > 0);
if (await toolBtn.count()) {
  await toolBtn.first().click();
  await gm.waitForSelector('select[name="preset"]', { timeout: 10000 }).catch(() => {});
  await gm.selectOption('select[name="preset"]', "half").catch(() => {});
  await gm.evaluate(({ wall, door }) => {
    const set = (name, src) => {
      const el = document.querySelector(`dialog [name="${name}"], .application [name="${name}"]`);
      if (el) { el.value = src; el.querySelector?.("input") && (el.querySelector("input").value = src); }
    };
    set("texture", wall);
    set("doorTexture", door);
  }, { wall: ids.bricks, door: ids.planks });
  await gm.locator('button[data-action="apply"]').first().click().catch(() => {});
  await atRest(1500);
  const bulk = await gm.evaluate((ids) => [ids.plainWall, ids.corridorDoor].map((id) => {
    const d = canvas.scene.walls.get(id);
    return { h: d.getFlag("foundry-3d-view", "height"), t: d.getFlag("foundry-3d-view", "texture"), dt: d.getFlag("foundry-3d-view", "doorTexture") };
  }), ids);
  check("bulk tool: height on all, wall texture on the wall, door texture on the door",
    bulk.every((b) => b.h === 0.5) && bulk[0].t === ids.bricks && !bulk[0].dt && !bulk[1].t && bulk[1].dt === ids.planks, JSON.stringify(bulk));
  await gm.evaluate(async (ids) => {
    await canvas.scene.updateEmbeddedDocuments("Wall", [ids.plainWall, ids.corridorDoor].map((id) => ({
      _id: id, "flags.foundry-3d-view.-=height": null, "flags.foundry-3d-view.-=texture": null, "flags.foundry-3d-view.-=doorTexture": null,
    })));
    canvas.walls.releaseAll?.();
  }, ids);
}
await gm.evaluate(() => ui.controls.activate?.({ control: "tokens" }));
await gm.evaluate(() => game.modules.get("foundry-3d-view").api.open());
await gm.waitForFunction(() => !!game.modules.get("foundry-3d-view").api._controller?.interaction, null, { timeout: 60000 });
await atRest(1500);

// 3D models: export the built-ins as .glb through the Tiles tool, then use one as a custom model
const exported = await gm.evaluate(() => game.modules.get("foundry-3d-view").api.exportModels());
check("built-in models exported as .glb files", Array.isArray(exported) && exported.length >= 10, String(exported?.length));
const models = await gm.evaluate(async (files) => {
  const dim = canvas.dimensions;
  const [builtin, custom] = await canvas.scene.createEmbeddedDocuments("Tile", [
    { x: dim.sceneX + 1000, y: dim.sceneY + 100, width: 100, height: 100, flags: { "foundry-3d-view": { model: "tree" } } },
    { x: dim.sceneX + 1200, y: dim.sceneY + 100, width: 100, height: 100, flags: { "foundry-3d-view": { modelFile: files.find((f) => f.endsWith("crate.glb")) } } },
  ]);
  const v = game.modules.get("foundry-3d-view").api._controller.view;
  // Custom models load asynchronously: wait for them (up to ~10 s when the page draws in software).
  for (let i = 0; i < 40 && !(v.tiles.get(custom.id)?.mesh && v.tiles.get(builtin.id)?.mesh); i++) await new Promise((ok) => setTimeout(ok, 250));
  const a = v.tiles.get(builtin.id), b = v.tiles.get(custom.id);
  const meshes = (e) => { let n = 0; e?.mesh?.traverse((o) => o.isMesh && n++); return n; };
  const out = { builtin: !!a?.isModel && meshes(a) > 0, builtinEntry: !!a, builtinIsModel: !!a?.isModel, builtinMeshes: meshes(a), custom: !!b?.isModel && meshes(b) > 0, file: custom.getFlag("foundry-3d-view", "modelFile"), customEntry: !!b, customMesh: !!b?.mesh };
  await canvas.scene.deleteEmbeddedDocuments("Tile", [builtin.id, custom.id]);
  return out;
}, exported ?? []);
check("tile with a built-in 3D model rendered", models.builtin, JSON.stringify(models));

// 3D asset tool (GM): panel of props; a campfire brings its own Foundry light, removed with it
const assetRes = await gm.evaluate(async () => {
  const c = game.modules.get("foundry-3d-view").api._controller;
  document.querySelector('.f3d-btn[data-key="assets"]')?.click();
  await new Promise((r) => setTimeout(r, 800));
  const thumbs = [...document.querySelectorAll(".f3d-asset img")].filter((i) => i.src.startsWith("data:image")).length;
  document.querySelector('.f3d-btn[data-key="assets"]')?.click();
  const [tile] = await c._placeAssets([{ model: "campfire", col: 20, row: 3, rotation: 0, scale: 1 }]);
  await new Promise((r) => setTimeout(r, 1500));
  const light = canvas.scene.lights.find((l) => l.getFlag("foundry-3d-view", "forTile") === tile.id);
  const rendered = !!c.view.tiles.get(tile.id)?.isModel;
  await c._transformAsset(tile.id, { rotation: 45, scale: 1.2 });
  await new Promise((r) => setTimeout(r, 800));
  const turned = canvas.scene.tiles.get(tile.id)?.rotation === 45 && canvas.scene.tiles.get(tile.id)?.width === Math.round(canvas.dimensions.size * 1.2);
  await tile.delete();
  await new Promise((r) => setTimeout(r, 1500));
  return { thumbs, rendered, light: !!light, flicker: light?.config.animation?.type, turned, lightGone: !canvas.scene.lights.some((l) => l.getFlag("foundry-3d-view", "forTile") === tile.id) };
});
check("asset panel with model thumbnails", assetRes.thumbs >= 30, String(assetRes.thumbs));
check("placing a campfire creates the 3D prop and a flickering Foundry light", assetRes.rendered && assetRes.light && assetRes.flicker === "torch", JSON.stringify(assetRes));
check("turning / resizing a prop updates its tile; deleting it removes its light", assetRes.turned && assetRes.lightGone, JSON.stringify(assetRes));

// Foundry's own play tools mirrored in 3D: spell areas, pings, targets, names and bars
const play = await gm.evaluate(async (ids) => {
  const c = game.modules.get("foundry-3d-view").api._controller, ov = c.view.overlays;
  const d = canvas.dimensions;
  const out = {};
  // v13: a MeasuredTemplate. v14 merged templates into Regions: a visible circle region.
  const v14 = (game.release?.generation ?? 13) >= 14;
  const count0 = ov.templates.size;
  const [tpl] = v14
    ? await canvas.scene.createEmbeddedDocuments("Region", [{ name: "F3D area", color: "#ff3300", visibility: CONST.REGION_VISIBILITY?.ALWAYS ?? 2,
      shapes: [{ type: "circle", x: d.sceneX + 700, y: d.sceneY + 700, radius: 200 }] }])
    : await canvas.scene.createEmbeddedDocuments("MeasuredTemplate", [{ t: "circle", x: d.sceneX + 700, y: d.sceneY + 700, distance: 10, fillColor: "#ff3300" }]);
  await new Promise((r) => setTimeout(r, 2000));
  out.template = ov.templates.size === count0 + 1;
  await tpl.delete();
  await new Promise((r) => setTimeout(r, 1200));
  out.templateGone = ov.templates.size === count0;
  canvas.ping({ x: d.sceneX + 700, y: d.sceneY + 700 });
  await new Promise((r) => setTimeout(r, 300));
  out.ping = ov.pings.length > 0;
  const hero = canvas.tokens.get(ids.tokens.hero);
  hero.setTarget(true, { releaseOthers: true });
  await new Promise((r) => setTimeout(r, 600));
  out.target = ov.targets.has(hero.id);
  hero.setTarget(false);
  await new Promise((r) => setTimeout(r, 600));
  out.targetGone = !ov.targets.has(hero.id);
  const before = { displayName: hero.document.displayName };
  await hero.document.update({ displayName: CONST.TOKEN_DISPLAY_MODES.ALWAYS });
  await new Promise((r) => setTimeout(r, 1200));
  const named = () => (ov.labels.get(hero.id)?.key ?? "").includes(JSON.stringify(hero.document.name));
  out.label = named();
  await hero.document.update({ displayName: CONST.TOKEN_DISPLAY_MODES.NONE });
  await new Promise((r) => setTimeout(r, 1200));
  out.labelGone = !named(); // its bars may still show: only the name follows displayName
  await hero.document.update(before);
  return out;
}, ids);
check("spell area (measured template) drawn in 3D and removed with it", play.template && play.templateGone, JSON.stringify(play));
check("pings show in 3D", play.ping);

// Ping from inside 3D: press and hold still on the ground. It is Foundry's own ping, so everyone
// on the scene sees it; a click or a camera drag is not one.
const hold = await gm.evaluate(() => {
  const c = game.modules.get("foundry-3d-view").api._controller, v = c.view, d = canvas.dimensions;
  const taken = (col, row) => canvas.tokens.placeables.some((t) => {
    const x = d.sceneX + (col + 0.5) * d.size, y = d.sceneY + (row + 0.5) * d.size;
    return x > t.document.x - d.size && x < t.document.x + (t.document.width + 1) * d.size && y > t.document.y - d.size && y < t.document.y + (t.document.height + 1) * d.size;
  });
  const cell = [[4, 6], [3, 3], [6, 7], [7, 3], [3, 7]].map(([col, row]) => ({ col, row })).find((k) => !taken(k.col, k.row));
  const real = canvas.ping;
  window._f3dHold = { real, topDown: v.topDown, calls: [] };
  canvas.ping = function (origin, options) {
    window._f3dHold.calls.push({ x: origin.x, y: origin.y });
    return real.call(this, origin, options);
  };
  v.setTopDown(true);
  v.resetCamera({ x: d.sceneX + (cell.col + 0.5) * d.size, y: d.sceneY + (cell.row + 0.5) * d.size });
  return { cell, x: d.sceneX + (cell.col + 0.5) * d.size, y: d.sceneY + (cell.row + 0.5) * d.size, size: d.size };
});
await atRest(1500);
pt = await screenOf("cell", hold.cell);
await gm.mouse.move(pt.x, pt.y);
await gm.mouse.down();
await sleep(250);
const holdEarly = await gm.evaluate(() => window._f3dHold.calls.length);
await sleep(500);
const holdDone = await gm.evaluate(() => ({ calls: window._f3dHold.calls, drawn: game.modules.get("foundry-3d-view").api._controller.view.overlays.pings.length }));
await gm.mouse.up();
await atRest(300);
await gm.mouse.click(pt.x, pt.y); // a click
await gm.mouse.move(pt.x, pt.y);
await gm.mouse.down();
await gm.mouse.move(pt.x + 80, pt.y, { steps: 5 }); // the camera is dragged
await sleep(700);
await gm.mouse.up();
const holdAfter = await gm.evaluate(() => {
  const v = game.modules.get("foundry-3d-view").api._controller.view;
  const n = window._f3dHold.calls.length;
  canvas.ping = window._f3dHold.real;
  v.setTopDown(window._f3dHold.topDown);
  v.resetCamera();
  delete window._f3dHold;
  return n;
});
await atRest(800);
check("press and hold on the ground pings that spot through Foundry, after half a second",
  holdEarly === 0 && holdDone.calls.length === 1 && holdDone.drawn > 0 && Math.abs(holdDone.calls[0].x - hold.x) < hold.size / 2 && Math.abs(holdDone.calls[0].y - hold.y) < hold.size / 2,
  JSON.stringify({ holdEarly, holdDone, hold }));
check("a click or a camera drag is not a ping", holdAfter === 1, String(holdAfter));
check("targets show a reticle in 3D", play.target && play.targetGone);
check("token name shown in 3D following its display mode", play.label && play.labelGone, JSON.stringify(play));

// Shadows, picture textures and the floor texture
const look = await gm.evaluate(async () => {
  const c = game.modules.get("foundry-3d-view").api._controller, v = c.view;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const out = { shadows: v.shadowsOn && !!v.sun.shadow.map && v.terrainMesh.receiveShadow };
  await game.settings.set("foundry-3d-view", "shadows3d", false);
  await wait(500);
  out.shadowsOff = !v.shadowsOn;
  await game.settings.set("foundry-3d-view", "shadows3d", true);
  await wait(500);
  out.shadowsBack = v.shadowsOn;
  const tex = await v.loadTexture("f3d:wall/sandstone").catch((e) => ({ error: String(e) }));
  out.picture = tex?.image?.width === 512 && v.libraryNormals.has("f3d:wall/sandstone");
  out.pictureError = tex?.error ?? null;
  const floor = await v.loadTexture("f3d:floor/grass").catch(() => null);
  out.floorPicture = floor?.image?.width === 512;
  const door = await v.loadTexture("f3d:door/reinforced").catch(() => null);
  out.doorPicture = door?.image?.width === 256 && door?.image?.height === 512; // one picture per door leaf
  await canvas.scene.setFlag("foundry-3d-view", "style", { floorTexture: "f3d:floor/grass" });
  await wait(1500);
  out.floorOption = v.options.floorTexture === "f3d:floor/grass";
  out.mapWins = !!v.bgTexture && v.terrainMaterials[0].map === v.bgTexture; // this scene has a map
  await canvas.scene.unsetFlag("foundry-3d-view", "style");
  await wait(1500);
  out.floorCleared = !v.options.floorTexture;
  return out;
});
check("shadows are cast, and follow the client setting", look.shadows && look.shadowsOff && look.shadowsBack, JSON.stringify(look));
const cardShadows = await gm.evaluate((ids) => {
  const v = game.modules.get("foundry-3d-view").api._controller.view;
  return { hero: v.tokens.get(ids.tokens.hero)?.card.castShadow, ghost: v.tokens.get(ids.tokens.ghost)?.card.castShadow };
}, ids);
check("tokens cast the shadow of their picture; a hidden token (GM ghost) casts none", cardShadows.hero === true && cardShadows.ghost === false, JSON.stringify(cardShadows));
check("picture textures load from the module's files (with relief): wall, floor and door", look.picture && look.floorPicture && look.doorPicture, JSON.stringify(look));
check("floor texture follows the scene style; a map still wins", look.floorOption && look.mapWins && look.floorCleared, JSON.stringify(look));

// Drag ruler: drag your token with the real mouse, it shows the range and distance, drop moves it
{
  const plan = await gm.evaluate((id) => {
    const c = game.modules.get("foundry-3d-view").api._controller, v = c.view, g = v.grid;
    c.interaction.setMoveMode(null);
    canvas.tokens.get(id).control({ releaseOthers: true });
    const doc = canvas.scene.tokens.get(id);
    const r = c._computeRange(id);
    let best = null;
    for (const [k, e] of r?.reach ?? []) {
      if (!(e.cost > 0)) continue;
      const cell = { col: k % g.cols, row: Math.floor(k / g.cols) };
      if (!best || e.cost < best.cost) best = { ...cell, cost: e.cost };
    }
    // earlier steps leave the camera wherever they looked last: put the hero in the middle of the screen
    v.resetCamera({ x: doc.x + (doc.width * g.size) / 2, y: doc.y + (doc.height * g.size) / 2 });
    return { x: doc.x, y: doc.y, target: best };
  }, ids.tokens.hero);
  await atRest(1500);
  // a page drawing in software shows about one frame a second: wait until the camera stops, and press again
  // if the press missed the token (the camera stays enabled when no drag was armed)
  let from = null, to = null, armed = false;
  for (let attempt = 0; attempt < 4 && !armed && plan.target; attempt++) {
    let last = null;
    for (let i = 0; i < 12; i++) {
      await atRest(700);
      from = await screenOf("token", ids.tokens.hero);
      if (last && Math.abs(last.x - from.x) < 1 && Math.abs(last.y - from.y) < 1) break;
      last = from;
    }
    to = await screenOf("cell", { col: plan.target.col, row: plan.target.row });
    await gm.mouse.move(from.x, from.y);
    await gm.mouse.down();
    armed = await gm.evaluate(() => game.modules.get("foundry-3d-view").api._controller.view.controls.enabled === false);
    if (!armed) await gm.mouse.up();
  }
  let dragInfo = {}, dropped = null;
  if (to) {
    if (!armed) { await gm.mouse.move(from.x, from.y); await gm.mouse.down(); }
    await gm.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 });
    await gm.mouse.move(to.x, to.y, { steps: 4 });
    await atRest(600);
    dragInfo = await gm.evaluate((id) => {
      const c = game.modules.get("foundry-3d-view").api._controller;
      return { mode: c.interaction.moveMode === id, range: !!c.view.moveMesh?.visible, label: document.querySelector(".f3d-ruler-label")?.textContent ?? "", cam: c.view.controls.enabled };
    }, ids.tokens.hero);
    await gm.screenshot({ path: join(shots, `foundry-real-${GEN}-drag-ruler.png`) }).catch((e) => console.log("screenshot failed:", e.message));
    await gm.mouse.up();
    // wait for the walk to end: the token rests on a grid square again, away from where it started
    await gm.waitForFunction(({ id, x0, y0 }) => {
      const g = game.modules.get("foundry-3d-view").api._controller.view.grid, doc = canvas.scene.tokens.get(id);
      return (doc.x !== x0 || doc.y !== y0) && (doc.x - g.sceneX) % g.size === 0 && (doc.y - g.sceneY) % g.size === 0;
    }, { id: ids.tokens.hero, x0: plan.x, y0: plan.y }, { timeout: 20000 }).catch(() => {});
    await atRest(1000);
    dropped = await gm.evaluate(({ id, t, x0, y0 }) => {
      const c = game.modules.get("foundry-3d-view").api._controller, g = c.view.grid, doc = canvas.scene.tokens.get(id);
      // it walks to the square under the pointer (the blue square it was dropped on)
      return { moved: (doc.x !== x0 || doc.y !== y0) && (doc.x - g.sceneX) % g.size === 0 && (doc.y - g.sceneY) % g.size === 0, x: doc.x, y: doc.y,
        exact: doc.x === g.sceneX + t.col * g.size && doc.y === g.sceneY + t.row * g.size, mode: c.interaction.moveMode, cam: c.view.controls.enabled };
    }, { id: ids.tokens.hero, t: plan.target, x0: plan.x, y0: plan.y });
    // put it back, through walls if the drop crossed one (a plain update would stop against the wall)
    await gm.evaluate(({ id, x, y }) => canvas.scene.tokens.get(id).move([{ x, y }], { constrainOptions: { ignoreWalls: true, ignoreCost: true }, animate: false }), { id: ids.tokens.hero, x: plan.x, y: plan.y });
    await gm.waitForFunction(({ id, x, y }) => { const d = canvas.scene.tokens.get(id); return d.x === x && d.y === y && !canvas.tokens.get(id).animationContexts?.size; }, { id: ids.tokens.hero, x: plan.x, y: plan.y }, { timeout: 20000 }).catch(() => {});
    await atRest(1000);
  }
  check("drag ruler: dragging your token shows its squares and the distance, camera held", !!to && dragInfo.mode && dragInfo.range && /\d/.test(dragInfo.label) && dragInfo.cam === false, JSON.stringify({ plan, dragInfo, armed, from, to }));
  check("drag ruler: dropping moves the token in Foundry, to a whole square", !!dropped?.moved && !dropped.mode && dropped.cam === true, JSON.stringify(dropped));
}

// GM free move (no path: outside the range) goes through walls and still lands on a square
const gmFree = await gm.evaluate(async (id) => {
  const c = game.modules.get("foundry-3d-view").api._controller, g = c.view.grid;
  const doc = canvas.scene.tokens.get(id), tok = canvas.tokens.get(id);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const start = { x: doc.x, y: doc.y };
  let cell = null;
  for (const [dc, dr] of [[3, 0], [-3, 0], [0, 3], [0, -3]]) {
    const x = doc.x + dc * g.size, y = doc.y + dr * g.size;
    if (x < g.sceneX || y < g.sceneY || x >= g.sceneX + g.sceneWidth || y >= g.sceneY + g.sceneHeight) continue;
    if (tok.checkCollision({ x: x + g.size / 2, y: y + g.size / 2 }, { type: "move", mode: "any" })) { cell = { col: (x - g.sceneX) / g.size, row: (y - g.sceneY) / g.size, x, y }; break; }
  }
  if (!cell) return { skipped: true };
  await c._moveToken(id, { col: cell.col, row: cell.row }, null, 0);
  for (let i = 0; i < 30 && tok.animationContexts?.size; i++) await wait(500);
  await wait(800);
  const out = { wall: true, landed: doc.x === cell.x && doc.y === cell.y, at: [doc.x, doc.y], want: [cell.x, cell.y] };
  // back through the wall: a plain update would stop against it
  await doc.move([start], { constrainOptions: { ignoreWalls: true, ignoreCost: true }, animate: false });
  for (let i = 0; i < 30 && tok.animationContexts?.size; i++) await wait(500);
  await wait(1000);
  out.restored = doc.x === start.x && doc.y === start.y;
  return out;
}, ids.tokens.hero);
check("GM free move crosses a wall and lands on the square (not stopped against the wall)", gmFree.skipped || (gmFree.landed && gmFree.restored), JSON.stringify(gmFree));

// Token base: world setting
await gm.evaluate(() => game.settings.set("foundry-3d-view", "tokenBase", "stone"));
await atRest(800);
check("token base setting: stone pedestal", await gm.evaluate((id) => game.modules.get("foundry-3d-view").api._controller.view.tokens.get(id).base.userData.style === "stone", ids.tokens.hero));
await gm.evaluate(() => game.settings.set("foundry-3d-view", "tokenBase", "none"));
await atRest(800);
check("token base setting: none hides it", await gm.evaluate((id) => {
  let n = 0;
  game.modules.get("foundry-3d-view").api._controller.view.tokens.get(id).base.traverse((o) => o.isMesh && n++);
  return n === 0;
}, ids.tokens.hero));
await gm.evaluate(() => game.settings.set("foundry-3d-view", "tokenBase", "mini"));
await atRest(500);
check("default token base is the classic miniature", await gm.evaluate((id) => game.modules.get("foundry-3d-view").api._controller.view.tokens.get(id).base.userData.style === "mini", ids.tokens.hero));

// "3D base" in Foundry's Token HUD: the picker lists the built-in bases and the world's bases;
// picking a world base (an image) and a tall height saves the token's flags and lifts the standee
const hudBase = await gm.evaluate(async ({ id, planks }) => {
  const v = game.modules.get("foundry-3d-view").api._controller.view;
  await game.settings.set("foundry-3d-view", "worldBases", planks);
  const p = canvas.tokens.get(id);
  p.control({ releaseOthers: true });
  const hud = canvas.tokens.hud;
  hud.bind(p);
  await new Promise((r) => setTimeout(r, 1000));
  const el = hud.element instanceof HTMLElement ? hud.element : hud.element?.[0];
  const btn = el?.querySelector(".f3d-hud-base");
  btn?.click();
  await new Promise((r) => setTimeout(r, 1500));
  const dlg = document.querySelector(".f3d-base-dialog");
  const out = { btn: !!btn, styles: dlg?.querySelectorAll(".f3d-base-item[data-style]").length ?? 0, world: dlg?.querySelectorAll(".f3d-base-item[data-src]").length ?? 0 };
  dlg?.querySelector(`.f3d-base-item[data-src="${planks}"]`)?.click();
  const h = dlg?.querySelector('[name="height"]');
  if (h) h.value = "tall";
  dlg?.querySelector('button[data-action="apply"]')?.click();
  await new Promise((r) => setTimeout(r, 3000));
  const doc = canvas.scene.tokens.get(id), e = v.tokens.get(id);
  Object.assign(out, { src: doc.getFlag("foundry-3d-view", "baseSrc"), height: doc.getFlag("foundry-3d-view", "baseHeight"), style: e.base.userData.style, top: e.baseTop, cardY: e.card.position.y });
  await doc.update({ "flags.foundry-3d-view.baseSrc": "", "flags.foundry-3d-view.baseHeight": "" });
  await game.settings.set("foundry-3d-view", "worldBases", "");
  hud.close?.();
  canvas.tokens.releaseAll();
  await new Promise((r) => setTimeout(r, 800));
  return out;
}, { id: ids.tokens.hero, planks: ids.planks });
check("Token HUD '3D base' button opens the picker with built-in and world bases", hudBase.btn && hudBase.styles === 15 && hudBase.world === 1, JSON.stringify(hudBase));
check("picking a world base (image) and a tall height applies it in 3D", hudBase.src === ids.planks && hudBase.height === "tall" && hudBase.style === "custom" && hudBase.top > 0.2 && hudBase.cardY >= hudBase.top - 1e-6, JSON.stringify(hudBase));

// "3D model" in the Token HUD: a .glb (a rigged person with standing and walking animations) instead
// of the picture. The file is uploaded to the test world the way a GM would do it.
const modelSrc = await gm.evaluate(async (world) => {
  const { characterFile } = await import("/modules/foundry-3d-view/dev/character.mjs");
  const FP = foundry.applications.apps.FilePicker.implementation;
  const blob = await fetch(await characterFile()).then((r) => r.blob());
  const res = await FP.upload("data", `worlds/${world}`, new File([blob], "person.glb", { type: "model/gltf-binary" }), {}, { notify: false });
  return res?.path ?? null;
}, WORLD);
check("a .glb character can be uploaded to Foundry", !!modelSrc && modelSrc.endsWith("person.glb"), String(modelSrc));
// The token's picture or its actor's portrait: picked in the same window, per token or for the world
const artRes = await gm.evaluate(async (id) => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (fn) => { for (let i = 0; i < 60 && !fn(); i++) await wait(100); return !!fn(); };
  const MOD = "foundry-3d-view", v = game.modules.get(MOD).api._controller.view, doc = canvas.scene.tokens.get(id), actor = doc.actor, own = actor.img;
  const FP = foundry.applications.apps.FilePicker.implementation;
  const portrait = async (name, color, w, h) => {
    const c = document.createElement("canvas");
    Object.assign(c, { width: w, height: h });
    const g = c.getContext("2d");
    g.fillStyle = color; g.fillRect(0, 0, w, h);
    g.fillStyle = "#f0d2b0"; g.beginPath(); g.arc(w / 2, h * 0.36, w * 0.24, 0, 7); g.fill();
    g.fillStyle = "#3b2a52"; g.fillRect(w * 0.15, h * 0.62, w * 0.7, h * 0.38);
    const blob = await new Promise((ok) => c.toBlob(ok, "image/png"));
    await FP.upload("data", "f3d-assets", new File([blob], name, { type: "image/png" }), {}, { notify: false });
    return `f3d-assets/${name}`;
  };
  const tall = await portrait("portrait-a.png", "#4a7d6a", 200, 300), wide = await portrait("portrait-b.png", "#8a4a3a", 300, 200);
  const shown = () => v.tokens.get(id).data.src.split("/").pop();
  const ratio = () => Math.abs(v.tokens.get(id).card.scale.y / v.tokens.get(id).card.scale.x);
  const out = { was: shown() };
  await actor.update({ img: tall });
  await wait(500);
  out.untouched = shown() === out.was;
  const open = async () => {
    canvas.tokens.hud.bind(canvas.tokens.get(id));
    await wait(800);
    const hud = canvas.tokens.hud.element instanceof HTMLElement ? canvas.tokens.hud.element : canvas.tokens.hud.element?.[0];
    hud.querySelector(".f3d-hud-model").click();
    await until(() => document.querySelector(".f3d-model-dialog [data-art].active"));
    return document.querySelector(".f3d-model-dialog");
  };
  const apply = async (dlg) => {
    dlg.querySelector('button[data-action="apply"]').click();
    await until(() => !document.querySelector(".f3d-model-dialog"));
    canvas.tokens.hud.close?.();
    await wait(1200);
  };
  let dlg = await open();
  out.start = dlg.querySelector("[data-art].active").dataset.art;
  dlg.querySelector('[data-art="portrait"]').click();
  await wait(400);
  const stage = dlg.querySelector(".f3d-model-picture");
  out.stage = !stage.hidden && stage.naturalHeight === 300 && stage.getBoundingClientRect().height > 100;
  window._f3dArtDialog = { apply: () => apply(dlg) };
  out.map2d = doc.texture.src;
  window._f3dArt = { out, doc, actor, own, tall, wide, shown, ratio, open, apply, wait };
  return out;
}, ids.tokens.mage).catch((e) => ({ error: String(e) }));
await gm.screenshot({ path: join(shots, `foundry-real-${GEN}-token-art.png`) }).catch((e) => console.log("screenshot failed:", e.message));
const artRes2 = await gm.evaluate(async () => {
  const { out, doc, actor, own, wide, shown, ratio, open, apply, wait } = window._f3dArt;
  await window._f3dArtDialog.apply();
  out.portrait = [shown(), ratio(), doc.flags["foundry-3d-view"].artSource];
  out.map2dKept = doc.texture.src === out.map2d;
  await actor.update({ img: wide }); // a new portrait is followed
  await wait(1200);
  out.followed = [shown(), ratio()];
  await game.settings.set("foundry-3d-view", "tokenArt", "portrait");
  const dlg = await open();
  dlg.querySelector('[data-art="token"]').click();
  await apply(dlg);
  out.back = [shown(), doc.flags["foundry-3d-view"].artSource]; // its own choice wins over the world's
  await doc.update({ "flags.foundry-3d-view.artSource": "" });
  await wait(1000);
  out.world = shown();
  await game.settings.set("foundry-3d-view", "tokenArt", "token");
  await wait(1000);
  out.worldBack = shown();
  await doc.sheet.render(true);
  await wait(1200);
  const el = doc.sheet.element instanceof HTMLElement ? doc.sheet.element : doc.sheet.element?.[0];
  const sel = el?.querySelector('[name="flags.foundry-3d-view.artSource"]');
  out.sheet = [...(sel?.options ?? [])].map((o) => o.value).join();
  if (sel) sel.value = "portrait";
  el?.querySelector('button[type="submit"]')?.click();
  await wait(1500);
  if (doc.sheet.rendered) await doc.sheet.close();
  out.sheetSaved = [doc.flags["foundry-3d-view"].artSource, shown()];
  await doc.update({ "flags.foundry-3d-view.artSource": "" });
  await actor.update({ img: own });
  await wait(800);
  out.end = shown();
  return out;
}).catch((e) => ({ error: String(e) }));
const artInfo = JSON.stringify({ artRes, artRes2 });
check("3D model window: shows the token's picture and the actor's portrait to choose from", artRes.untouched && artRes.start === "token" && artRes.stage, artInfo);
check("choosing the portrait shows it in 3D in its own shape; the 2D map keeps the token's picture", artRes2.portrait?.[0] === "portrait-a.png" && Math.abs(artRes2.portrait[1] - 1.5) < 0.02
  && artRes2.portrait[2] === "portrait" && artRes2.map2dKept, artInfo);
check("a new portrait on the actor reaches the 3D view", artRes2.followed?.[0] === "portrait-b.png" && Math.abs(artRes2.followed[1] - 2 / 3) < 0.02, artInfo);
check("world default for the picture, and the token's own choice over it", artRes2.back?.[0] === artRes2.was && artRes2.world === "portrait-b.png" && artRes2.worldBack === artRes2.was, artInfo);
check("token sheet: the picture can be chosen and is saved", artRes2.sheet === ",token,portrait" && artRes2.sheetSaved?.[0] === "portrait" && artRes2.sheetSaved[1] === "portrait-b.png" && artRes2.end === artRes2.was, artInfo);

const hudModel = await gm.evaluate(async ({ id, src }) => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (fn) => { for (let i = 0; i < 60 && !fn(); i++) await wait(100); return !!fn(); };
  await game.settings.set("foundry-3d-view", "worldModels", src);
  const p = canvas.tokens.get(id);
  p.control({ releaseOthers: true });
  canvas.tokens.hud.bind(p);
  await wait(1000);
  const hud = canvas.tokens.hud.element instanceof HTMLElement ? canvas.tokens.hud.element : canvas.tokens.hud.element?.[0];
  const btn = hud?.querySelector(".f3d-hud-model");
  btn?.click();
  await until(() => document.querySelector(".f3d-model-dialog .f3d-model-file"));
  const dlg = document.querySelector(".f3d-model-dialog");
  const out = { btn: !!btn, files: dlg?.querySelectorAll(".f3d-model-file").length ?? 0, importBtn: !!dlg?.querySelector('[data-do="import"]'), off: dlg?.querySelector(".f3d-model-fields")?.disabled };
  dlg?.querySelector(".f3d-model-file")?.click();
  await until(() => dlg.querySelector('[name="walk"]').options.length > 2);
  out.clips = [...dlg.querySelector('[name="walk"]').options].map((o) => o.textContent);
  out.note = dlg.querySelector(".f3d-model-note").textContent;
  const size = dlg.querySelector('[name="Size"]');
  size.value = "1.5";
  size.dispatchEvent(new Event("input", { bubbles: true }));
  out.sizeShown = size.nextElementSibling.textContent;
  await wait(500);
  // is the character drawn on the window's little stage? (opaque pixels well above the floor)
  const cv = dlg.querySelector("canvas"), shot = document.createElement("canvas");
  shot.width = shot.height = 60;
  for (let i = 0; i < 30 && cv && !out.drawn; i++) {
    const data = await new Promise((r) => requestAnimationFrame(() => {
      const g = shot.getContext("2d", { willReadFrequently: true });
      g.clearRect(0, 0, 60, 60);
      g.drawImage(cv, 0, 0, 60, 60);
      r(g.getImageData(25, 10, 10, 15).data);
    }));
    out.drawn = data.some((v, k) => k % 4 === 3 && v > 200);
  }
  return out;
}, { id: ids.tokens.hero, src: modelSrc });
await gm.screenshot({ path: join(shots, `foundry-real-${GEN}-model-window.png`) }).catch((e) => console.log("screenshot failed:", e.message));
check("Token HUD '3D model' button opens the window with the world's models", hudModel.btn && hudModel.files === 1 && hudModel.importBtn && hudModel.off === true, JSON.stringify(hudModel));
check("choosing a model lists its animations and says how heavy it is", hudModel.clips.length === 4 && /\d+ \S+/.test(hudModel.note) && hudModel.sizeShown === "150%" && hudModel.drawn, JSON.stringify(hudModel));
const appliedModel = await gm.evaluate(async (id) => {
  const c = game.modules.get("foundry-3d-view").api._controller, v = c.view, doc = canvas.scene.tokens.get(id);
  document.querySelector('.f3d-model-dialog button[data-action="apply"]').click();
  for (let i = 0; i < 80 && (!v.tokens.get(id).character || document.querySelector(".f3d-model-dialog")); i++) await new Promise((r) => setTimeout(r, 100));
  canvas.tokens.hud.close?.();
  const e = v.tokens.get(id);
  return { flags: doc.flags["foundry-3d-view"], shown: !!e.character, card: e.card.visible, ratio: e.character ? e.character.height / Math.abs(e.card.scale.y) : 0,
    clips: e.character?.clips, picture2d: !!canvas.tokens.get(id).mesh?.texture, closed: !document.querySelector(".f3d-model-dialog") };
}, ids.tokens.hero);
check("applying it shows the character in 3D at the chosen size; the 2D map keeps the picture", appliedModel.shown && !appliedModel.card && Math.abs(appliedModel.ratio - 1.5) < 0.01
  && appliedModel.flags.modelScale === 1.5 && appliedModel.picture2d && appliedModel.closed, JSON.stringify(appliedModel));
await atRest(500);
const walked = await gm.evaluate(async (id) => {
  const v = game.modules.get("foundry-3d-view").api._controller.view, doc = canvas.scene.tokens.get(id), e = v.tokens.get(id);
  const from = { x: doc.x, y: doc.y };
  const out = { walk: 0 };
  const go = async (to) => {
    const done = doc.update(to);
    for (let i = 0; i < 40; i++) {
      out.walk = Math.max(out.walk, e.character.walk);
      await new Promise((r) => setTimeout(r, 50));
    }
    await done;
  };
  await go({ x: from.x - 200 });
  out.left = e.character.root.rotation.y;
  out.stopped = e.character.walk;
  await doc.update({ rotation: 180 });
  await new Promise((r) => setTimeout(r, 1200));
  out.rotated = e.character.root.rotation.y;
  await doc.update({ rotation: 0 });
  await go(from);
  out.right = e.character.root.rotation.y;
  return out;
}, ids.tokens.hero);
const sameYaw = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b))) < 0.1;
check("moving the token in Foundry: the character walks and turns to where it goes, then stands", walked.walk > 0.8 && walked.stopped < 0.05
  && sameYaw(walked.left, -Math.PI / 2) && sameYaw(walked.right, Math.PI / 2), JSON.stringify(walked));
check("rotating the token in Foundry turns the character", sameYaw(walked.rotated, Math.PI), JSON.stringify(walked));
await atRest(500);
await gm.screenshot({ path: join(shots, `foundry-real-${GEN}-model.png`) }).catch((e) => console.log("screenshot failed:", e.message));

// The same fields in the token sheet, where the window fills them in
const sheetModel = await gm.evaluate(async (id) => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const doc = canvas.scene.tokens.get(id);
  const out = {};
  for (const [kind, sheet] of [["token", doc.sheet], ["prototype", new CONFIG.Token.prototypeSheetClass({ prototype: doc.actor.prototypeToken })]]) {
    await sheet.render(true);
    await wait(1200);
    const el = sheet.element instanceof HTMLElement ? sheet.element : sheet.element?.[0];
    const f = (k) => el?.querySelector(`[name="flags.foundry-3d-view.${k}"]`);
    const r = (out[kind] = { before: f("modelSrc")?.value, size: f("modelScale")?.value });
    el?.querySelector(".f3d-model-open")?.click();
    for (let i = 0; i < 40 && !document.querySelector(".f3d-model-dialog .f3d-model-file"); i++) await wait(100);
    const dlg = document.querySelector(".f3d-model-dialog");
    r.opened = !!dlg;
    if (dlg) {
      dlg.querySelector(".f3d-model-file").click();
      await wait(1000);
      dlg.querySelector('[name="Turn"]').value = "90";
      dlg.querySelector('button[data-action="apply"]').click();
      await wait(600);
    }
    r.after = f("modelSrc")?.value;
    r.turn = f("modelYaw")?.value;
    el?.querySelector('button[type="submit"]')?.click();
    await wait(1200);
    if (sheet.rendered) await sheet.close();
  }
  const proto = doc.actor.prototypeToken;
  out.savedToken = doc.flags["foundry-3d-view"]?.modelYaw;
  out.savedProto = [proto.flags["foundry-3d-view"]?.modelSrc, proto.flags["foundry-3d-view"]?.modelYaw];
  await doc.actor.update({ "prototypeToken.flags.foundry-3d-view.modelSrc": "" });
  return out;
}, ids.tokens.hero).catch((e) => ({ error: String(e) }));
check("token sheet: the window fills in the model fields and the sheet saves them", sheetModel.token?.before === modelSrc && sheetModel.token.opened && Number(sheetModel.token.turn) === 90
  && Number(sheetModel.savedToken) === 90, JSON.stringify(sheetModel));
check("prototype token sheet: the same, for every new token of the actor", sheetModel.prototype?.opened && sheetModel.prototype.after === modelSrc
  && sheetModel.savedProto?.[0] === modelSrc && Number(sheetModel.savedProto[1]) === 90, JSON.stringify(sheetModel));

// Vision modes: darkvision shows the dark room around the token; tremorsense shows a silhouette
const visionRes = await gm.evaluate(async (ids) => {
  const v = game.modules.get("foundry-3d-view").api._controller.view;
  const scene = canvas.scene, hero = scene.tokens.get(ids.tokens.hero);
  const saved = { darkness: scene.environment?.darknessLevel ?? scene.darkness, sight: hero.sight.toObject?.() ?? { ...hero.sight }, dm: foundry.utils.deepClone(hero._source.detectionModes),
    lights: scene.lights.map((l) => ({ _id: l.id, hidden: l.hidden })), tokenLights: scene.tokens.map((t) => ({ _id: t.id, "light.dim": t.light.dim, "light.bright": t.light.bright })) };
  const dm = Array.isArray(hero._source.detectionModes)
    ? [{ id: "basicSight", enabled: true, range: 30 }, { id: "feelTremor", enabled: true, range: 80 }]
    : { basicSight: { enabled: true, range: 30 }, feelTremor: { enabled: true, range: 80 } };
  await hero.update({ sight: { enabled: true, range: 30, visionMode: "darkvision" }, detectionModes: dm });
  await scene.update({ tokenVision: true, "environment.darknessLevel": 1 });
  await scene.updateEmbeddedDocuments("AmbientLight", scene.lights.map((l) => ({ _id: l.id, hidden: true })));
  await scene.updateEmbeddedDocuments("Token", scene.tokens.map((t) => ({ _id: t.id, "light.dim": 0, "light.bright": 0 })));
  canvas.tokens.get(hero.id).control({ releaseOthers: true });
  await new Promise((r) => setTimeout(r, 4000));
  const g = v.grid, cols = g.cols;
  const hc = Math.floor((hero.x + 50 - g.sceneX) / g.size), hr = Math.floor((hero.y + 50 - g.sceneY) / g.size);
  const out = {
    heroCell: v.fogStates?.[hr * cols + hc], near: v.fogStates?.[hr * cols + hc - 2],
    roomB: v.fogStates?.[5 * cols + 15],
    goblinDetected: !!v.tokens.get(ids.tokens.goblin)?.detected, goblinShown: v.tokens.get(ids.tokens.goblin)?.group.visible,
    foundryDetected: !!canvas.tokens.get(ids.tokens.goblin)?.detectionFilter,
  };
  canvas.tokens.releaseAll();
  if (Array.isArray(hero._source.detectionModes)) await hero.update({ sight: saved.sight, detectionModes: saved.dm });
  else {
    // v14 keeps detection modes in an object: updating merges, so remove the added sense explicitly
    await hero.update({ sight: saved.sight, detectionModes: saved.dm });
    if (!saved.dm?.feelTremor) await hero.update({ "detectionModes.-=feelTremor": null });
  }
  await scene.update({ "environment.darknessLevel": saved.darkness ?? 0 });
  await scene.updateEmbeddedDocuments("AmbientLight", saved.lights);
  await scene.updateEmbeddedDocuments("Token", saved.tokenLights);
  await new Promise((r) => setTimeout(r, 2000));
  return out;
}, ids);
check("darkvision in a dark room: the token's surroundings are visible in 3D", visionRes.heroCell === 2 && visionRes.near === 2, JSON.stringify(visionRes));
check("tremorsense: a token felt through the walls shows as a silhouette (like Foundry's detection filter)", visionRes.foundryDetected && visionRes.goblinDetected && visionRes.goblinShown, JSON.stringify(visionRes));

// The light on the tokens: the same colours as Foundry's 2D canvas, measured on the pictures (a torch,
// a coloured light, a dark room, and what a token with darkvision sees).
const lightRes = await gm.evaluate(async (ids) => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const c = game.modules.get("foundry-3d-view").api._controller, v = c.view, scene = canvas.scene, R = canvas.app.renderer, g = v.grid;
  const mage = scene.tokens.get(ids.tokens.mage); // shown as a picture (the hero wears a 3D model by now)
  const saved = { darkness: scene.environment?.darknessLevel ?? scene.darkness, sight: mage.sight.toObject?.() ?? { ...mage.sight },
    lights: scene.lights.map((l) => ({ _id: l.id, hidden: l.hidden })), tokenLights: scene.tokens.map((t) => ({ _id: t.id, light: t.light.toObject() })) };
  const topWas = v.topDown;
  const button = () => document.querySelector('.f3d-btn[data-key="topDown"]').click();
  if (!topWas) button();
  // The colour on screen in 2D, on the body of the token's picture (the whole canvas, without its interface).
  const in2D = (doc) => {
    const shown = canvas.interface.visible;
    canvas.interface.visible = false;
    const rt = PIXI.RenderTexture.create({ width: R.screen.width, height: R.screen.height, resolution: 1 });
    R.render(canvas.stage, { renderTexture: rt, clear: true, skipUpdateTransform: true });
    canvas.interface.visible = shown;
    const p = canvas.stage.worldTransform.apply({ x: doc.x + (doc.width * g.size) / 2, y: doc.y + doc.height * g.size * 0.8 });
    const px = R.extract.pixels(rt, new PIXI.Rectangle(Math.round(p.x), Math.round(p.y), 1, 1));
    rt.destroy(true);
    return [...px.slice(0, 3)];
  };
  // ... and in 3D, on the same place of the picture.
  const in3D = (doc) => {
    const tok = v.tokens.get(doc.id), gl = v.renderer.getContext(), px = new Uint8Array(4);
    v.renderer.render(v.scene, v.camera);
    const p = tok.card.localToWorld(tok.card.position.clone().set(0, 0.2, 0)).project(v.camera);
    gl.readPixels(Math.round(((p.x + 1) / 2) * gl.drawingBufferWidth), Math.round(((p.y + 1) / 2) * gl.drawingBufferHeight), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return [...px.slice(0, 3)];
  };
  const measure = async (doc) => {
    v.resetCamera({ x: doc.x + (doc.width * g.size) / 2, y: doc.y + (doc.height * g.size) / 2 });
    await wait(2500);
    const a = in2D(doc), b = in3D(doc);
    return { two: a, three: b, off: Math.max(...a.map((x, i) => Math.abs(x - b[i]))) };
  };
  const out = {};
  canvas.tokens.releaseAll();
  await scene.update({ "environment.darknessLevel": 0.5 });
  await scene.updateEmbeddedDocuments("AmbientLight", scene.lights.map((l) => ({ _id: l.id, hidden: true })));
  await scene.updateEmbeddedDocuments("Token", scene.tokens.map((t) => ({ _id: t.id, "light.dim": 0, "light.bright": 0 })));
  await wait(2500);
  out.dusk = await measure(mage);
  await mage.update({ light: { dim: 20, bright: 10, color: "#ff9329", alpha: 0.4, animation: { type: null } } });
  out.torch = await measure(mage);
  await mage.update({ light: { color: "#2060ff", alpha: 0.5 } });
  out.blue = await measure(mage);
  await mage.update({ light: { dim: 0, bright: 0 } });
  await scene.update({ "environment.darknessLevel": 1 });
  out.night = await measure(mage);
  await mage.update({ sight: { enabled: true, range: 60, visionMode: "darkvision" } });
  canvas.tokens.get(mage.id).control({ releaseOthers: true });
  out.darkvision = await measure(mage);
  canvas.tokens.releaseAll();
  await mage.update({ sight: saved.sight });
  await scene.update({ "environment.darknessLevel": saved.darkness ?? 0 });
  await scene.updateEmbeddedDocuments("AmbientLight", saved.lights);
  await scene.updateEmbeddedDocuments("Token", saved.tokenLights);
  if (!topWas) button();
  v.resetCamera();
  await wait(2000);
  return out;
}, ids).catch((e) => ({ error: String(e) }));
const lightInfo = JSON.stringify(lightRes);
check("token colours at dusk: 3D the same as 2D", lightRes.dusk?.off <= 8, lightInfo);
check("token colours by a torch: 3D the same as 2D, not washed out", lightRes.torch?.off <= 20, lightInfo);
check("token colours in a blue light: 3D the same as 2D", lightRes.blue?.off <= 20, lightInfo);
check("token in a dark room: dark like in 2D, but still to be found", lightRes.night && Math.max(...lightRes.night.three) < 75 && Math.max(...lightRes.night.three) >= Math.max(...lightRes.night.two), lightInfo);
check("token with darkvision in a dark room, next to a wall: 3D the same as 2D", lightRes.darkvision?.off <= 20, lightInfo);
check("tile with an exported .glb (custom model) loaded and rendered", models.custom, JSON.stringify(models));

check("GM sees the hidden token as a ghost", await gm.evaluate((id) => {
  const t = game.modules.get("foundry-3d-view").api._controller.view.tokens.get(id);
  return t.group.visible && t.card.material.opacity < 1;
}, ids.tokens.ghost));

/* ------------------------------------------------------------------------------------------ */
/* Player session                                                                              */
/* ------------------------------------------------------------------------------------------ */
const plCtx = await browser.newContext({ viewport: { width: 1600, height: 900 } });
const pl = await plCtx.newPage();
pages3d.push(pl);
const plErrors = watchConsole(pl, "player");
await joinAs(pl, "Player");
check("player joined", await pl.evaluate(() => !game.user.isGM));
await pl.evaluate(() => game.settings.set("foundry-3d-view", "seenWelcome", true)); // the card is tested as the GM
await closePopups(gm);
await pl.waitForFunction((id) => canvas.scene?.id === id, ids.scene, { timeout: 60000 });
await atRest(2500);
await pl.mouse.click(800, 450); // focus the game board
await pl.keyboard.press("Shift+KeyV");
await pl.waitForFunction(() => game.modules.get("foundry-3d-view").api.isOpen, null, { timeout: 30000 }).catch(() => {});
check("player opens the view with the Shift+V keybinding", await pl.evaluate(() => game.modules.get("foundry-3d-view").api.isOpen));
// Wait until the scene is fully loaded (the toolbar is built after loading).
await pl.waitForFunction(() => !!game.modules.get("foundry-3d-view").api._controller?.interaction, null, { timeout: 60000 }).catch(async (e) => {
  console.log("player load stuck:", await pl.evaluate(() => {
    const c = game.modules.get("foundry-3d-view").api._controller;
    return JSON.stringify({ open: c.isOpen, opening: !!c._opening, view: !!c.view, model: !!c.model, hud: !!c.hud, bg: c.view?.bgTexture ? 1 : 0,
      canvasReady: canvas.ready, scene: canvas.scene?.name, level: canvas.level?.id, overlay: !!document.getElementById("f3d-overlay") });
  }));
  throw e;
});
await atRest(2000);
const plState = await pl.evaluate((ids) => {
  const c = game.modules.get("foundry-3d-view").api._controller;
  const v = c.view;
  const vis = (k) => v.tokens.get(ids.tokens[k])?.group.visible;
  const g = v.grid;
  const st = v.fogStates;
  return {
    fogOn: v.fogUniforms.f3dFogOn.value === 1,
    hero: vis("hero"), mage: vis("mage"), goblin: vis("goblin"), boss: vis("boss"), ghost: vis("ghost"),
    secretIsWall: !v.walls.get(ids.secretDoor)?.door,
    heroCellVisible: st?.[7 * g.cols + 7] === 2,
    roomBUnseen: st?.[10 * g.cols + 19] === 0,
    noPaintTool: !document.querySelector('[data-key="painting"]') && !document.querySelector('[data-key="gm"]'),
    foundryAgrees: canvas.tokens.get(ids.tokens.goblin)?.isVisible === false,
  };
}, ids);
check("player: fog of war on", plState.fogOn);
check("player: own tokens visible", plState.hero && plState.mage);
check("player: enemy behind closed door hidden (matches Foundry isVisible)", !plState.goblin && plState.foundryAgrees);
check("player: hidden token not shown", !plState.ghost);
check("player: secret door looks like a wall", plState.secretIsWall);
check("player: fog states (own room visible, closed room unseen)", plState.heroCellVisible && plState.roomBUnseen);
check("player: no GM paint tools", plState.noPaintTool);
// The character the GM chose reaches the player, who can change their own token's from the world's list
const plModel = await pl.evaluate(async (ids) => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const v = game.modules.get("foundry-3d-view").api._controller.view, id = ids.tokens.hero, doc = canvas.scene.tokens.get(id);
  for (let i = 0; i < 80 && !v.tokens.get(id).character; i++) await wait(100);
  const out = { shown: !!v.tokens.get(id).character, owner: doc.isOwner, browse: game.user.can("FILES_BROWSE") };
  canvas.tokens.hud.bind(canvas.tokens.get(id));
  await wait(1000);
  const hud = canvas.tokens.hud.element instanceof HTMLElement ? canvas.tokens.hud.element : canvas.tokens.hud.element?.[0];
  hud?.querySelector(".f3d-hud-model")?.click();
  for (let i = 0; i < 40 && !document.querySelector(".f3d-model-dialog .f3d-model-file"); i++) await wait(100);
  const dlg = document.querySelector(".f3d-model-dialog");
  Object.assign(out, { files: dlg?.querySelectorAll(".f3d-model-file").length, importBtn: !!dlg?.querySelector('[data-do="import"]'), share: !!dlg?.querySelector('[data-do="share"]') });
  dlg?.querySelector('[data-art="token"]')?.click();
  await wait(200);
  dlg?.querySelector('button[data-action="apply"]')?.click();
  await wait(1500);
  canvas.tokens.hud.close?.();
  Object.assign(out, { src: doc.flags["foundry-3d-view"]?.modelSrc, back: v.tokens.get(id).card.visible && !v.tokens.get(id).character });
  return out;
}, ids);
check("player: sees the character, and picks for their own token only from the world's models", plModel.shown && plModel.files === 1 && plModel.importBtn === plModel.browse && !plModel.share, JSON.stringify(plModel));
check("player: going back to the picture", plModel.src === "" && plModel.back, JSON.stringify(plModel));
await gm.evaluate(() => game.settings.set("foundry-3d-view", "worldModels", ""));
await pl.screenshot({ path: join(shots, `foundry-real-${GEN}-player.png`) }).catch((e) => console.log("screenshot failed:", e.message));

// Paused game: player actions are refused.
await gm.evaluate(() => game.togglePause(true, { broadcast: true }));
await pl.waitForFunction(() => game.paused, null, { timeout: 8000 }).catch(() => {});
const pausedRefused = await pl.evaluate(async (ids) => {
  if (!game.paused) return "not paused";
  const c = game.modules.get("foundry-3d-view").api._controller;
  const doc = canvas.scene.tokens.get(ids.tokens.hero);
  const before = doc.x;
  await c._moveToken(ids.tokens.hero, { col: 6, row: 6 });
  await new Promise((r) => setTimeout(r, 600));
  return doc.x === before;
}, ids);
check("player: actions refused while the game is paused", pausedRefused === true, String(pausedRefused));
await gm.evaluate(() => game.togglePause(false, { broadcast: true }));
check("game unpaused by the GM", await pl.waitForFunction(() => !game.paused, null, { timeout: 8000 }).then(() => true, () => false));

// Player tries to walk through a wall -> refused; a free move works; opens an unlocked door -> allowed
const plMove = await pl.evaluate(async (ids) => {
  const c = game.modules.get("foundry-3d-view").api._controller;
  const doc = canvas.scene.tokens.get(ids.tokens.hero);
  const before = { x: doc.x, y: doc.y };
  const warned = [];
  const orig = ui.notifications.warn.bind(ui.notifications);
  ui.notifications.warn = (m, o) => { warned.push(m); return orig(m, o); };
  await c._moveToken(ids.tokens.hero, { col: 7, row: 12 }); // through room A's south wall
  await new Promise((r) => setTimeout(r, 800));
  const blocked = doc.x === before.x && doc.y === before.y && warned.some((m) => /wall/i.test(m));
  ui.notifications.warn = orig;
  await c._moveToken(ids.tokens.hero, { col: 6, row: 6 }); // free square in the same room
  await new Promise((r) => setTimeout(r, 2500));
  const moved = doc.x === canvas.dimensions.sceneX + 600 && doc.y === canvas.dimensions.sceneY + 600;
  await c._toggleDoor(ids.corridorDoor);
  await new Promise((r) => setTimeout(r, 800));
  return { blocked, moved, door: canvas.scene.walls.get(ids.corridorDoor).ds };
}, ids);
check("player: move through a wall is refused (wall warning)", plMove.blocked);
check("player: free move from 3D works", plMove.moved);

// Fire Emblem-style movement: blue/red squares, keyboard cursor, walk along a path, out of range refused
const fe = await pl.evaluate(async (ids) => {
  const c = game.modules.get("foundry-3d-view").api._controller;
  const it = c.interaction, v = c.view;
  const doc = canvas.scene.tokens.get(ids.tokens.hero);
  canvas.tokens.get(ids.tokens.hero).control({ releaseOthers: true });
  await new Promise((r) => setTimeout(r, 300));
  it.refresh();
  const noRangeOnSelect = !v.moveMesh?.visible;
  it.setMoveMode(ids.tokens.hero);
  const out = { noRangeOnSelect, blue: v.moveMesh?.visible ? v.moveMesh.count : 0, red: v.attackMesh?.count ?? 0 };
  out.wallBlocks = !it.range?.reach?.has(12 * v.grid.cols + 7); // south of room A's wall
  it.setHovering(true);
  // Dispatched on the body like a real key press (window capture runs before Foundry's handler).
  const key = (code) => document.body.dispatchEvent(new KeyboardEvent("keydown", { code, key: code, bubbles: true, cancelable: true }));
  key("ArrowLeft");
  const c0 = { ...it.cursor };
  key("ArrowLeft");
  const c1 = { ...it.cursor };
  out.cursorMoves = Math.abs(c1.col - c0.col) + Math.abs(c1.row - c0.row) === 1;
  out.path = !!v.pathMesh?.visible;
  const target = { ...it.cursor };
  const start = { x: doc.x, y: doc.y };
  const moves = [];
  const hook = Hooks.on("updateToken", (d, ch) => { if (d.id === doc.id && ("x" in ch || "y" in ch)) moves.push([ch.x ?? d.x, ch.y ?? d.y]); });
  key("Enter");
  await new Promise((r) => setTimeout(r, 3500));
  Hooks.off("updateToken", hook);
  const g = canvas.dimensions;
  out.arrived = doc.x === g.sceneX + target.col * g.size && doc.y === g.sceneY + target.row * g.size;
  out.movedFrom = start;
  out.target = target;
  // Far away square: refused with a warning
  const warned = [];
  const orig = ui.notifications.warn.bind(ui.notifications);
  ui.notifications.warn = (m, o) => { warned.push(m); return orig(m, o); };
  out.modeEndedAfterMove = !it.moveMode;
  key("KeyM"); // back into move mode with the keyboard
  out.mKey = it.moveMode === ids.tokens.hero;
  for (let i = 0; i < 14; i++) key("ArrowDown");
  for (let i = 0; i < 14; i++) key("ArrowRight");
  const before = { x: doc.x, y: doc.y };
  key("Enter");
  await new Promise((r) => setTimeout(r, 1200));
  ui.notifications.warn = orig;
  out.farRefused = doc.x === before.x && doc.y === before.y && warned.length > 0;
  out.ctlBeforeEsc = canvas.tokens.controlled.length;
  key("Escape");
  await new Promise((r) => setTimeout(r, 300));
  out.cleared = !v.moveMesh?.visible;
  out.menuOpened = !!ui.menu?.rendered;
  if (out.menuOpened) ui.menu.close();
  it.setHovering(false);
  return out;
}, ids);
// Foundry's saved fog exploration is read, so explored areas persist like on the 2D canvas
const savedFog = await pl.evaluate(async () => {
  const c = game.modules.get("foundry-3d-view").api._controller, g = c.view.grid;
  await canvas.fog.commit?.();
  await new Promise((r) => setTimeout(r, 1500));
  const s = c.lightSampler.sampleExplored(g.cols, g.rows);
  return s ? s.reduce((n, v) => n + v, 0) : -1;
});
check("saved fog exploration is read from Foundry", savedFog > 0, String(savedFog));
check("FE: selecting only selects; move mode shows blue and red squares", fe.noRangeOnSelect && fe.blue > 5 && fe.red > 0, JSON.stringify(fe));
check("FE: move mode ends after walking, M turns it back on", fe.modeEndedAfterMove && fe.mKey);
check("FE: walls limit the blue squares", fe.wallBlocks);
check("FE: keyboard cursor moves one square", fe.cursorMoves);
check("FE: yellow path arrow to the cursor", fe.path);
check("FE: Enter walks the token to the cursor", fe.arrived, JSON.stringify(fe.target));
check("FE: player can't move out of range", fe.farRefused);
check("FE: Esc clears the range (and Foundry's menu stays closed)", fe.cleared && !fe.menuOpened, `controlled ${fe.ctlBeforeEsc}`);

// Arrows / WASD outside move mode: one square, in the direction of the screen
const step = await pl.evaluate(async (ids) => {
  const c = game.modules.get("foundry-3d-view").api._controller, it = c.interaction, v = c.view;
  const { cursorStep } = await import("/modules/foundry-3d-view/scripts/core/movement.mjs");
  const doc = canvas.scene.tokens.get(ids.tokens.hero);
  canvas.tokens.get(doc.id).control({ releaseOthers: true });
  it.setMoveMode(null);
  it.setHovering(true);
  const g = canvas.dimensions;
  const cell = () => ({ col: Math.round((doc.x - g.sceneX) / g.size), row: Math.round((doc.y - g.sceneY) / g.size) });
  for (const [code, dir] of [["KeyW", "up"], ["KeyD", "right"], ["KeyS", "down"], ["KeyA", "left"]]) {
    const a = cell();
    document.body.dispatchEvent(new KeyboardEvent("keydown", { code, key: code.slice(-1).toLowerCase(), bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 2500));
    const b = cell();
    if (a.col !== b.col || a.row !== b.row) {
      const s = cursorStep(dir, v.cameraYaw());
      it.setHovering(false);
      return { moved: true, dir, expected: s, got: { dc: b.col - a.col, dr: b.row - a.row } };
    }
  }
  it.setHovering(false);
  return { moved: false };
}, ids);
check("WASD steps the token one square, following the screen's orientation", step.moved && step.got.dc === step.expected.dc && step.got.dr === step.expected.dr, JSON.stringify(step));

// Combat: the player's turn turns move mode on by itself; the blue shows what's left this turn.
const combatId = await gm.evaluate(async (ids) => {
  for (const c of game.combats.contents) if (c.scene?.id === canvas.scene.id) await c.delete();
  const combat = await Combat.create({ scene: canvas.scene.id, active: true });
  await combat.createEmbeddedDocuments("Combatant", [{ tokenId: ids.tokens.goblin, sceneId: canvas.scene.id }, { tokenId: ids.tokens.hero, sceneId: canvas.scene.id }]);
  await combat.startCombat();
  const idx = combat.turns.findIndex((t) => t.tokenId === ids.tokens.hero);
  await combat.update({ turn: idx });
  return combat.id;
}, ids);
const turn = await pl.evaluate(async (ids) => {
  const c = game.modules.get("foundry-3d-view").api._controller;
  const it = c.interaction;
  for (let i = 0; i < 40 && it.moveMode !== ids.tokens.hero; i++) await new Promise((r) => setTimeout(r, 150));
  const out = { auto: it.moveMode === ids.tokens.hero };
  const max = () => Math.max(...[...(it.range?.reach.values() ?? [])].map((e) => e.cost));
  out.fullMax = max();
  // Walk 2 squares (cost 2) along the arrow
  const { pathTo } = await import("/modules/foundry-3d-view/scripts/core/movement.mjs");
  const g = c.view.grid;
  let cell = null;
  for (const [k, e] of it.range.reach) if (e.cost === 2) { cell = { col: k % g.cols, row: Math.floor(k / g.cols) }; break; }
  await c._moveToken(ids.tokens.hero, cell, pathTo(g, it.range.reach, cell), 2);
  await new Promise((r) => setTimeout(r, 2500));
  it.setMoveMode(ids.tokens.hero);
  out.leftMax = max();
  out.spent = canvas.scene.tokens.get(ids.tokens.hero).getFlag("foundry-3d-view", "moveSpent")?.cost;
  return out;
}, ids);
await gm.evaluate(async () => { await game.combat.nextTurn(); await game.combat.nextTurn(); });
await atRest(1500);
const nextTurn = await pl.evaluate(async (ids) => {
  const it = game.modules.get("foundry-3d-view").api._controller.interaction;
  it.setMoveMode(ids.tokens.hero);
  return Math.max(...[...(it.range?.reach.values() ?? [])].map((e) => e.cost));
}, ids);
check("combat: the player's turn turns move mode on by itself", turn.auto, JSON.stringify(turn));
check("combat: after walking 2 squares the blue shows what's left", turn.spent === 2 && turn.leftMax <= turn.fullMax - 2 + 0.01 && turn.leftMax > 0, JSON.stringify(turn));
check("combat: the movement resets on the next turn", nextTurn > turn.leftMax, String(nextTurn));
await gm.evaluate((id) => game.combats.get(id)?.delete(), combatId);
await pl.evaluate(() => {
  game.modules.get("foundry-3d-view").api._controller.interaction.setMoveMode(null);
  canvas.tokens.releaseAll(); // back to seeing through every owned token
});
await atRest(800);
check("player: can open an unlocked door from 3D", plMove.door === 1, `ds ${plMove.door}`);
await atRest(2500);
// The mage in the corridor now sees into room B
const after = await pl.evaluate((ids) => {
  const v = game.modules.get("foundry-3d-view").api._controller.view;
  return { roomB: v.fogStates?.[5 * v.grid.cols + 15], goblin: v.tokens.get(ids.tokens.goblin).group.visible, boss: v.tokens.get(ids.tokens.boss).group.visible };
}, ids);
check("player: opening the door reveals room B in the fog", after.roomB === 2, JSON.stringify(after));
await pl.screenshot({ path: join(shots, `foundry-real-${GEN}-player-door.png`) }).catch((e) => console.log("screenshot failed:", e.message));

// Live sync: the GM closes the door -> the player's 3D door swings back
await gm.evaluate((id) => canvas.scene.walls.get(id).update({ ds: 0 }), ids.corridorDoor);
await atRest(1500);
check("live sync: GM closes door, player's 3D door follows", await pl.evaluate((id) => {
  const w = game.modules.get("foundry-3d-view").api._controller.view.walls.get(id);
  return Math.abs(w.door.target - w.door.pivot.rotation.y) < 1.6 && canvas.scene.walls.get(id).ds === 0;
}, ids.corridorDoor));
await pl.evaluate((id) => canvas.scene.walls.get(id).update({ ds: 2 }).catch(() => {}), ids.corridorDoor);
await gm.evaluate((id) => canvas.scene.walls.get(id).update({ ds: 2 }), ids.corridorDoor);
await atRest(500);
const locked = await pl.evaluate(async (id) => {
  await game.modules.get("foundry-3d-view").api._controller._toggleDoor(id);
  await new Promise((r) => setTimeout(r, 600));
  return canvas.scene.walls.get(id).ds;
}, ids.corridorDoor);
check("player: locked door stays locked", locked === 2);
await gm.evaluate((id) => canvas.scene.walls.get(id).update({ ds: 0 }), ids.corridorDoor);

// A GM "pull" ping (Shift + hold) brings every 2D view to the spot: the player's 3D camera goes too
{
  const spot = await gm.evaluate(() => ({ x: canvas.dimensions.sceneX + 1950, y: canvas.dimensions.sceneY + 1250 }));
  const before = await pl.evaluate(() => {
    const v = game.modules.get("foundry-3d-view").api._controller.view;
    return { x: v.controls.target.x, z: v.controls.target.z };
  });
  await gm.evaluate((spot) => canvas.ping(spot, { pull: true }), spot);
  await sleep(500);
  const pinged = await pl.evaluate(() => game.modules.get("foundry-3d-view").api._controller.view.overlays.pings.length);
  await atRest(1500);
  const pull = await pl.evaluate(({ spot, before }) => {
    const v = game.modules.get("foundry-3d-view").api._controller.view, g = v.grid;
    const want = { x: (spot.x - g.centerX) / g.size, z: (spot.y - g.centerY) / g.size };
    return {
      moved: Math.hypot(v.controls.target.x - before.x, v.controls.target.z - before.z),
      off: Math.hypot(v.controls.target.x - want.x, v.controls.target.z - want.z),
    };
  }, { spot, before });
  check("player: the GM's ping shows in the player's 3D view", pinged > 0, String(pinged));
  check("player: a GM pull ping moves the 3D camera to the spot", pull.moved > 1 && pull.off < 0.5, JSON.stringify(pull));
}

// Close from the HUD (system welcome dialogs can pop up late: close them first)
await closePopups(pl);
await pl.locator(".f3d-close").click();
await atRest(500);
check("close button removes the overlay", await pl.evaluate(() => !document.getElementById("f3d-overlay")));
await gm.evaluate(() => game.modules.get("foundry-3d-view").api.close());

// Open for players. A scene marked "Open in 3D for players" opens the view of the players on it,
// not the GM's; the same scene drawn again leaves a closed view closed; arriving opens it.
{
  const isOpen = () => game.modules.get("foundry-3d-view").api.isOpen;
  const opens = (page, timeout = 20000) => page.waitForFunction(isOpen, null, { timeout }).then(() => true, () => false);
  await gm.evaluate(() => canvas.scene.setFlag("foundry-3d-view", "autoOpen", true));
  check("scene marked 'Open in 3D for players': the view opens for the player on it", await opens(pl));
  await atRest(1500);
  check("scene marked 'Open in 3D for players': the GM's own view stays closed", await gm.evaluate(isOpen) === false);
  await pl.evaluate(() => game.modules.get("foundry-3d-view").api.close());
  await pl.evaluate(async () => {
    await canvas.draw();
  });
  await pl.waitForFunction(() => canvas.ready, null, { timeout: 60000 });
  await atRest(2000);
  check("the same scene drawn again does not reopen the view the player closed", await pl.evaluate(isOpen) === false);
  await pl.reload({ waitUntil: "domcontentloaded" });
  await pl.waitForFunction(() => globalThis.game?.ready === true && canvas?.ready, null, { timeout: 120000 });
  check("a player arriving at a marked scene gets the 3D view", await opens(pl, 30000));
  await pl.waitForFunction(() => !!game.modules.get("foundry-3d-view").api._controller?.interaction, null, { timeout: 60000 }).catch(() => {});
  await closePopups(pl);
  await pl.evaluate(() => game.modules.get("foundry-3d-view").api.close());
  await gm.evaluate(() => canvas.scene.unsetFlag("foundry-3d-view", "autoOpen"));
  await atRest(1000);

  // The GM's "Open for players" button, and the player's own "let the GM open it" option
  await gm.evaluate(() => game.modules.get("foundry-3d-view").api.open());
  await gm.waitForFunction(() => !!game.modules.get("foundry-3d-view").api._controller?.interaction, null, { timeout: 60000 });
  await atRest(1000);
  const said = await gm.evaluate(async () => {
    const info = ui.notifications.info;
    let text = "";
    ui.notifications.info = (m, ...rest) => { text = String(m); return info.call(ui.notifications, m, ...rest); };
    document.querySelector('.f3d-btn[data-key="players"]').click();
    await new Promise((r) => setTimeout(r, 200));
    ui.notifications.info = info;
    return text;
  });
  check("GM's 'Open for players' opens the view of the players on the scene", await opens(pl), said);
  check("GM is told how many players were asked", /\(1\)/.test(said), said);
  await pl.evaluate(async () => {
    game.modules.get("foundry-3d-view").api.close();
    await game.settings.set("foundry-3d-view", "autoOpen", false);
  });
  await gm.locator('.f3d-btn[data-key="players"]').click();
  await sleep(2500);
  check("a player who turned 'let the GM open it' off keeps deciding alone", await pl.evaluate(isOpen) === false);
  await pl.evaluate(() => game.settings.set("foundry-3d-view", "autoOpen", true));
  await gm.evaluate(() => game.modules.get("foundry-3d-view").api.close());
}

/* ------------------------------------------------------------------------------------------ */
/* Foundry v14: native scene levels                                                            */
/* ------------------------------------------------------------------------------------------ */
if (GEN >= "v14") {
  await gm.evaluate(() => game.modules.get("foundry-3d-view").api.close());
  await pl.evaluate(() => game.modules.get("foundry-3d-view").api.close());
  const lv = await gm.evaluate(async (ids) => {
    const old = game.scenes.getName("F3D Levels");
    if (old) await old.delete();
    const dungeon = canvas.scene.initialLevel.background.src;
    const MOD = "/modules/foundry-3d-view";
    const art = await import(`${MOD}/dev/art.mjs`);
    const { modelFromJSON } = await import(`${MOD}/scripts/core/scene-model.mjs`);
    const json = await fetch(`${MOD}/dev/sample-scene.json`).then((r) => r.json());
    const FP = foundry.applications.apps.FilePicker.implementation;
    const blob = await new Promise((ok) => art.drawBalcony(modelFromJSON(json)).toBlob(ok, "image/png"));
    await FP.upload("data", "f3d-assets", new File([blob], "balcony.png", { type: "image/png" }), {}, { notify: false });
    const scene = await Scene.create({
      name: "F3D Levels", width: 2400, height: 1600, padding: 0.08, tokenVision: true,
      grid: { size: 100, type: 1, distance: 5, units: "ft" },
      environment: { darknessLevel: 0, globalLight: { enabled: true } },
    });
    const ground = scene.initialLevel;
    await ground.update({ name: "Ground", background: { src: dungeon }, elevation: { bottom: 0, top: 10 } });
    const [upper] = await scene.createEmbeddedDocuments("Level", [
      { name: "Balcony", elevation: { bottom: 10, top: 20 }, background: { src: "f3d-assets/balcony.png" }, sort: 1 },
    ]);
    const dim = scene.getDimensions?.() ?? scene.dimensions;
    const X = (v) => dim.sceneX + v * 100, Y = (v) => dim.sceneY + v * 100;
    const walls = await scene.createEmbeddedDocuments("Wall", [
      { c: [X(2), Y(2), X(9), Y(2)], levels: [ground.id] },
      { c: [X(18), Y(8), X(22), Y(8)], levels: [upper.id] },
    ]);
    const actorType = game.documentTypes.Actor.find((t) => t !== "base");
    const player = game.users.getName("Player");
    const hero = await Actor.create({ name: "LvHero", type: actorType, ownership: { default: 0, [player.id]: 3 }, prototypeToken: { actorLink: true, sight: { enabled: true } }, flags: { "foundry-3d-view": { e2e: true } } });
    const foe = await Actor.create({ name: "LvArcher", type: actorType, flags: { "foundry-3d-view": { e2e: true } } });
    const toks = await scene.createEmbeddedDocuments("Token", [
      { name: "LvHero", actorId: hero.id, actorLink: true, x: X(5), y: Y(5), level: ground.id, sight: { enabled: true }, disposition: 1, texture: { src: canvas.scene.tokens.contents[0].texture.src } },
      { name: "LvArcher", actorId: foe.id, x: X(20), y: Y(10), elevation: 10, level: upper.id, disposition: -1, texture: { src: canvas.scene.tokens.contents[1].texture.src } },
    ]);
    await scene.activate();
    // Look documents up by content: creation order is not guaranteed.
    const byName = (n) => toks.find((t) => t.name === n)?.id;
    const wallOn = (lid) => walls.find((w) => w.levels.has(lid))?.id;
    return { scene: scene.id, ground: ground.id, upper: upper.id, groundWall: wallOn(ground.id), upperWall: wallOn(upper.id), hero: byName("LvHero"), archer: byName("LvArcher") };
  }, ids);
  const viewScene = async (page) => {
    await page.waitForFunction((id) => canvas.ready && canvas.scene?.id === id, lv.scene, { timeout: 30000 }).catch(async () => {
      await page.evaluate((id) => game.scenes.get(id).view(), lv.scene);
      await page.waitForFunction((id) => canvas.ready && canvas.scene?.id === id, lv.scene, { timeout: 60000 });
    });
    await atRest(1500);
  };
  await viewScene(gm);
  // GM views the ground level
  await gm.evaluate((lv) => (canvas.level?.id === lv.ground ? null : canvas.scene.view({ level: lv.ground })), lv);
  await gm.waitForFunction((id) => canvas.ready && canvas.level?.id === id, lv.ground, { timeout: 60000 });
  await atRest(1000);
  await gm.evaluate(() => game.modules.get("foundry-3d-view").api.open());
  await gm.waitForFunction(() => !!game.modules.get("foundry-3d-view").api._controller?.interaction, null, { timeout: 60000 });
  await atRest(2500);
  const onGround = await gm.evaluate((lv) => {
    const c = game.modules.get("foundry-3d-view").api._controller;
    const v = c.view;
    return {
      levels: c.model.levels.map((l) => l.name).join(","),
      viewed: c.model.viewedLevelIndex,
      floors: v.levelFloors.length,
      upperFloorVisible: v.levelFloors.some((f) => f.mesh.visible),
      archerVisible: v.tokens.get(lv.archer)?.group.visible,
      heroVisible: v.tokens.get(lv.hero)?.group.visible,
      upperWallShown: v.isWallShown(lv.upperWall),
      groundWallShown: v.isWallShown(lv.groundWall),
      archerY: v.tokens.get(lv.archer)?.target.y,
      selector: document.querySelector(".f3d-level")?.value,
      bg: !!v.bgTexture,
    };
  }, lv);
  check("v14 levels: both levels read from the scene", onGround.levels === "Ground,Balcony" && onGround.floors === 1 && onGround.bg, JSON.stringify(onGround));
  check("v14 levels: viewing the ground hides the floor above", onGround.viewed === 0 && !onGround.upperFloorVisible && !onGround.archerVisible && !onGround.upperWallShown && onGround.groundWallShown && onGround.heroVisible);
  check("v14 levels: selector starts at the viewed level", onGround.selector === "0", String(onGround.selector));
  // The level button opens the module's own list (the highest level on top); a row shows up to that level
  await gm.locator(".f3d-hud .f3d-level").click();
  const levelList = await gm.evaluate(() => {
    const m = document.querySelector(".f3d-hud .f3d-levels"), bar = document.querySelector(".f3d-hud .f3d-bar");
    return {
      open: !m.hidden, rows: [...m.querySelectorAll('[role="menuitemradio"]')].map((b) => b.textContent), checked: m.querySelector('[aria-checked="true"]')?.dataset.level,
      aboveBar: m.getBoundingClientRect().bottom <= bar.getBoundingClientRect().top, button: document.querySelector(".f3d-level .f3d-name").textContent,
    };
  });
  await gm.locator('.f3d-hud .f3d-levels [data-level="all"]').click();
  await atRest(800);
  const allLevels = await gm.evaluate((lv) => {
    const v = game.modules.get("foundry-3d-view").api._controller.view;
    return { closed: document.querySelector(".f3d-hud .f3d-levels").hidden, value: document.querySelector(".f3d-level").value, upperFloorVisible: v.levelFloors.some((f) => f.mesh.visible), archerVisible: v.tokens.get(lv.archer)?.group.visible };
  }, lv);
  await gm.locator(".f3d-hud .f3d-level").click();
  await gm.locator('.f3d-hud .f3d-levels [data-level="0"]').click();
  await atRest(800);
  const groundAgain = await gm.evaluate(() => ({ value: document.querySelector(".f3d-level").value, upperFloorVisible: game.modules.get("foundry-3d-view").api._controller.view.levelFloors.some((f) => f.mesh.visible) }));
  check("v14 levels: the level button opens a list above the bar, the highest level on top",
    levelList.open && levelList.rows.length === 3 && levelList.rows[1].includes("Balcony") && levelList.rows[2].includes("Ground") && levelList.checked === "0" && levelList.aboveBar && levelList.button.includes("Ground"), JSON.stringify(levelList));
  check("v14 levels: a row of the list shows up to that level", allLevels.closed && allLevels.value === "all" && allLevels.upperFloorVisible && allLevels.archerVisible && groundAgain.value === "0" && !groundAgain.upperFloorVisible,
    JSON.stringify({ allLevels, groundAgain }));
  check("v14 levels: upper token stands at its level height", Math.abs(onGround.archerY - 2) < 1e-6, String(onGround.archerY));
  await gm.screenshot({ path: join(shots, `foundry-real-${GEN}-levels-ground.png`) }).catch((e) => console.log("screenshot failed:", e.message));

  // Switch the viewed level in Foundry: the 3D view follows
  await gm.evaluate((lv) => canvas.scene.view({ level: lv.upper }), lv);
  await gm.waitForFunction((id) => canvas.ready && canvas.level?.id === id, lv.upper, { timeout: 60000 });
  await gm.waitForFunction((id) => game.modules.get("foundry-3d-view").api._controller?.model?.viewedLevelIndex === 1, null, { timeout: 30000 }).catch(() => {});
  await atRest(2500);
  const onUpper = await gm.evaluate((lv) => {
    const c = game.modules.get("foundry-3d-view").api._controller;
    const v = c.view;
    return {
      open: c.isOpen,
      viewed: c.model?.viewedLevelIndex,
      upperFloorVisible: v?.levelFloors.some((f) => f.mesh.visible),
      archerVisible: v?.tokens.get(lv.archer)?.group.visible,
      upperWallShown: v?.isWallShown(lv.upperWall),
      roofHeight: c.model?.foregroundElevation,
    };
  }, lv);
  check("v14 levels: changing the viewed level keeps the 3D view open and follows it", onUpper.open && onUpper.viewed === 1, JSON.stringify(onUpper));
  check("v14 levels: upper level floor, wall and token now shown", onUpper.upperFloorVisible && onUpper.archerVisible && onUpper.upperWallShown);
  check("v14 levels: roof height follows the viewed level", onUpper.roofHeight === 20, String(onUpper.roofHeight));
  await gm.screenshot({ path: join(shots, `foundry-real-${GEN}-levels-upper.png`) }).catch((e) => console.log("screenshot failed:", e.message));

  // Level edits rebuild the view
  await gm.evaluate((lv) => canvas.scene.levels.get(lv.upper).update({ name: "Balcony 2" }), lv);
  await atRest(2500);
  check("v14 levels: editing a level rebuilds the view", await gm.evaluate(() => game.modules.get("foundry-3d-view").api._controller.model?.levels?.[1]?.name === "Balcony 2"));
  await gm.evaluate((lv) => canvas.scene.view({ level: lv.ground }), lv);
  await gm.waitForFunction((id) => canvas.ready && canvas.level?.id === id, lv.ground, { timeout: 60000 });

  // Player on the ground level: the enemy upstairs has no placeable and must stay hidden
  await viewScene(pl);
  await pl.evaluate(() => game.modules.get("foundry-3d-view").api.open());
  await pl.waitForFunction(() => !!game.modules.get("foundry-3d-view").api._controller?.interaction, null, { timeout: 60000 });
  await atRest(2500);
  const plLv = await pl.evaluate((lv) => {
    const c = game.modules.get("foundry-3d-view").api._controller;
    c.syncVisibility();
    const v = c.view;
    return {
      viewedLevel: canvas.level?.id === lv.ground,
      archerPlaceable: !!canvas.tokens.get(lv.archer),
      archerVisible: v.tokens.get(lv.archer)?.group.visible,
      heroVisible: v.tokens.get(lv.hero)?.group.visible,
    };
  }, lv);
  check("v14 levels (player): token on another level has no placeable and stays hidden", plLv.viewedLevel && !plLv.archerPlaceable && !plLv.archerVisible && plLv.heroVisible, JSON.stringify(plLv));
  await pl.screenshot({ path: join(shots, `foundry-real-${GEN}-levels-player.png`) }).catch((e) => console.log("screenshot failed:", e.message));
  await pl.evaluate(() => game.modules.get("foundry-3d-view").api.close());
  await gm.evaluate(() => game.modules.get("foundry-3d-view").api.close());
}
// Demo scene: one click on the welcome card makes a furnished dungeon and shows it to the GM only
{
  const playerScene = await pl.evaluate(() => canvas.scene?.id);
  await gm.evaluate(async () => {
    // start clean: what an earlier run left behind
    for (const s of game.scenes.filter((s) => s.getFlag("foundry-3d-view", "demo"))) await s.delete();
    for (const a of game.actors.filter((a) => a.getFlag("foundry-3d-view", "demo"))) await a.delete();
    for (const f of game.folders.filter((f) => f.getFlag("foundry-3d-view", "demo"))) await f.delete();
    await game.settings.set("foundry-3d-view", "seenWelcome", false);
    await game.modules.get("foundry-3d-view").api.open();
  });
  await gm.waitForSelector("#f3d-overlay .f3d-welcome-demo", { timeout: 60000 });
  await closePopups(gm);
  await gm.locator("#f3d-overlay .f3d-welcome-demo").click();
  const made = await gm.waitForFunction(() => canvas.ready && canvas.scene?.getFlag("foundry-3d-view", "demo") === true && game.modules.get("foundry-3d-view").api.isOpen
    && !!game.modules.get("foundry-3d-view").api._controller?.interaction, null, { timeout: 90000 }).then(() => true, () => false);
  await atRest(3000);
  const demo = made ? await gm.evaluate(async () => {
    const api = game.modules.get("foundry-3d-view").api, scene = canvas.scene, v = api._controller.view, d = canvas.dimensions;
    const [a, b] = await Promise.all([api.createDemoScene(), api.createDemoScene()]); // asked again, twice at once
    const types = game.documentTypes.Actor.filter((t) => t !== "base");
    const wall = scene.walls.contents.find((w) => w.door === 2); // the secret door: (700,1100)-(800,1100) on a map drawn for a 200 px border
    return {
      once: a === scene && b === scene && game.scenes.filter((s) => s.getFlag("foundry-3d-view", "demo")).length === 1,
      walls: scene.walls.size, doors: scene.walls.filter((w) => w.door > 0).length, tokens: scene.tokens.size, tiles: scene.tiles.size, lights: scene.lights.size,
      aligned: !!wall && wall.c[0] - d.sceneX === 500 && wall.c[1] - d.sceneY === 900,
      actors: scene.tokens.filter((t) => !!t.actor).length,
      actorTypes: [...new Set(scene.tokens.map((t) => t.actor?.type))].join(),
      systemType: types.includes(CONFIG.Actor.defaultType) ? CONFIG.Actor.defaultType : types[0],
      folders: game.folders.filter((f) => f.getFlag("foundry-3d-view", "demo")).length,
      heroForAll: scene.tokens.find((t) => t.getFlag("foundry-3d-view", "demo") === "hero")?.actor?.ownership?.default === 3,
      ogreForGm: scene.tokens.find((t) => t.getFlag("foundry-3d-view", "demo") === "boss")?.actor?.ownership?.default === 0,
      background: scene.initialLevel?.background?.src ?? scene.background?.src,
      theme: scene.getFlag("foundry-3d-view", "style")?.theme,
      notActive: !scene.active,
      welcomeDone: game.settings.get("foundry-3d-view", "seenWelcome") === true && !document.querySelector("#f3d-overlay .f3d-welcome"),
      view: { walls: v.walls.size, tokens: v.tokens.size, tiles: v.tiles.size, props: [...v.tiles.values()].filter((t) => t.isModel).length, map: !!v.bgTexture,
        stone: v.wallMaterialKeyOf(scene.walls.contents.find((w) => !w.door).id), relief: [...v.getHeights().data].some((h) => h > 0) },
    };
  }) : null;
  await gm.evaluate(() => { const v = game.modules.get("foundry-3d-view").api._controller?.view; v?.resetCamera(); });
  await atRest(2000);
  await gm.screenshot({ path: join(shots, `foundry-real-${GEN}-demo.png`) }).catch((e) => console.log("screenshot failed:", e.message));
  check("demo scene: one click on the welcome card makes it, shows it and keeps the 3D view open", made && !!demo?.welcomeDone, JSON.stringify(demo));
  check("demo scene: walls, doors, tokens, pictures, 3D props and lights, lined up with the map",
    !!demo && demo.walls === 25 && demo.doors === 3 && demo.tokens === 4 && demo.tiles === 30 && demo.lights === 4 && demo.aligned
    && String(demo.background).endsWith("modules/foundry-3d-view/assets/demo/map.webp"), JSON.stringify(demo));
  check("demo scene: every token has an actor of the game system's type; heroes for everybody, monsters for the GM",
    !!demo && demo.actors === 4 && demo.actorTypes === demo.systemType && demo.folders === 1 && demo.heroForAll && demo.ogreForGm, JSON.stringify(demo));
  check("demo scene: drawn in 3D with its heights, props and the dungeon look",
    !!demo && demo.view.walls === 25 && demo.view.tokens === 4 && demo.view.tiles === 30 && demo.view.props === 28 && demo.view.map && demo.view.relief
    && demo.theme === "dungeon" && demo.view.stone === "tex:repeat:1:f3d:wall/dungeon-stone", JSON.stringify(demo?.view));
  check("demo scene: asking again finds it instead of making another", !!demo?.once);
  check("demo scene: only the GM is taken there (viewed, not activated)", !!demo?.notActive && (await pl.evaluate(() => canvas.scene?.id)) === playerScene);
  // Painted just before going to another scene: saved on the scene it was painted on, not on the new one
  const late = await gm.evaluate(async (back) => {
    const from = canvas.scene, to = game.scenes.get(back);
    const heights = (s) => JSON.stringify(s.getFlag("foundry-3d-view", "heights") ?? null);
    const before = [heights(from), heights(to)];
    document.querySelector('.f3d-btn[data-key="autoOutside"]').click();
    await to.view();
    await new Promise((r) => setTimeout(r, 2000));
    return { moved: canvas.scene === to, saved: heights(from) !== before[0], otherAsItWas: heights(to) === before[1] };
  }, playerScene);
  check("heights painted right before switching scene are saved on their own scene", late.moved && late.saved && late.otherAsItWas, JSON.stringify(late));
  await gm.evaluate(async (back) => {
    game.modules.get("foundry-3d-view").api.close();
    await game.scenes.get(back)?.view();
    for (const s of game.scenes.filter((s) => s.getFlag("foundry-3d-view", "demo"))) await s.delete();
    for (const a of game.actors.filter((a) => a.getFlag("foundry-3d-view", "demo"))) await a.delete();
    for (const f of game.folders.filter((f) => f.getFlag("foundry-3d-view", "demo"))) await f.delete();
  }, playerScene);
}
check("no deprecation warnings caused by the module", moduleDeprecations.length === 0, moduleDeprecations.slice(0, 2).join(" | "));

const moduleErrors = [...gmErrors, ...plErrors].filter((e) => /foundry-3d-view|view3d|f3d/i.test(e));
check("no console errors from the module", moduleErrors.length === 0, moduleErrors.slice(0, 3).join(" | "));

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exitCode = failed.length ? 1 : 0;
