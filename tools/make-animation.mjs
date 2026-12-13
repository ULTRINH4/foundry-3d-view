// Records the animation at the top of the README (dev/screenshots/demo.webp): the module's demo
// scene on the dev page, with the walls cut away, a door opening, a token walking through it and
// the camera turning. The page is drawn frame by frame on a clock of its own, so the result is the
// same on a fast or a slow machine. The frames are packed into an animated WebP here; a frame
// holds only the part of the picture that changed, and no other program is needed.
// Usage: npm run animation   (BROWSER=path/to/chrome.exe, F3D_GL=software: see tools/browser.mjs)
import { chromium } from "playwright-core";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { startServer } from "./serve.mjs";
import { findBrowser, glArgs } from "./browser.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, "dev", "screenshots");
const outFile = join(outDir, "demo.webp");
mkdirSync(outDir, { recursive: true });

const WIDTH = 800, HEIGHT = 450; // the picture, drawn at twice this size and scaled down
const FPS = 15;
const QUALITY = 0.7; // WebP quality of each frame, 0 to 1
const TOLERANCE = 7; // a colour step smaller than this (of 255) is not worth a new frame
const ZOOM = 1.32; // closer than the view's own "whole scene" framing
const LIFT = 0.6; // squares the camera looks above the ground, so the walls at the back fit in the picture
const WALK_TO = { col: 15, row: 5 }; // where the mage goes: through the door, into the hall

/**
 * What happens, in seconds from the start. `page` steps run in the page with the dev page's
 * handles (window.__f3d); `mouse` steps use the real mouse over a square.
 */
const STORY = [
  { at: 0.9, page: () => window.__f3d.hud.button("cutaway").click() }, // walls: up -> cutaway
  { at: 2.0, page: () => { // the mage, in move mode: the squares she can reach
    const f = window.__f3d;
    f.select("mage");
    f.interaction.setMoveMode("mage");
  } },
  { at: 3.0, page: () => { // the door to the hall opens: more squares
    const f = window.__f3d;
    f.toggleDoor(f.model.walls.find((w) => w.door === 1 && w.ds === 0).id);
    f.interaction.refresh();
  } },
  { at: 3.9, mouse: "move", cell: WALK_TO }, // the cursor and the path arrow
  { at: 4.6, mouse: "click", cell: WALK_TO }, // she walks there
  { at: 6.6, page: () => window.__f3d.view.rotateBy(90) },
  { at: 8.4, page: () => window.__f3d.view.rotateBy(90) },
];
const LENGTH = 10.2; // seconds

/* --- animated WebP ----------------------------------------------------------------------------- */

const chunk = (name, body) => {
  const head = Buffer.alloc(8);
  head.write(name, 0, "ascii");
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat(body.length & 1 ? [head, body, Buffer.alloc(1)] : [head, body]);
};
const u24 = (n) => Buffer.from([n & 255, (n >> 8) & 255, (n >> 16) & 255]);

/** The picture chunks of a still WebP file (ALPH, VP8, VP8L), as they go inside an animation frame. */
function pictureChunks(file) {
  if (file.toString("ascii", 0, 4) !== "RIFF" || file.toString("ascii", 8, 12) !== "WEBP") throw new Error("not a WebP file");
  const parts = [];
  for (let at = 12; at + 8 <= file.length;) {
    const name = file.toString("ascii", at, at + 4), size = file.readUInt32LE(at + 4);
    if (name === "ALPH" || name === "VP8 " || name === "VP8L") parts.push(chunk(name, file.subarray(at + 8, at + 8 + size)));
    at += 8 + size + (size & 1);
  }
  if (!parts.length) throw new Error("no picture in the WebP file");
  return Buffer.concat(parts);
}

/**
 * An animated WebP that plays forever.
 * @param {{x:number, y:number, w:number, h:number, ms:number, picture:Buffer}[]} frames
 *   each one replaces a rectangle of the picture (x and y even) and stays for `ms`
 */
function animatedWebp(width, height, frames) {
  const alpha = frames.some((f) => f.picture.toString("ascii", 0, 4) === "ALPH");
  const body = [
    Buffer.from("WEBP", "ascii"),
    chunk("VP8X", Buffer.concat([Buffer.from([0x02 | (alpha ? 0x10 : 0), 0, 0, 0]), u24(width - 1), u24(height - 1)])),
    chunk("ANIM", Buffer.from([0, 0, 0, 0, 0, 0])), // background colour (not used), loop count 0 = forever
  ];
  for (const f of frames) {
    // flags 0x02: the rectangle replaces what is under it, and stays when the next frame comes
    const head = Buffer.concat([u24(f.x / 2), u24(f.y / 2), u24(f.w - 1), u24(f.h - 1), u24(f.ms), Buffer.from([0x02])]);
    body.push(chunk("ANMF", Buffer.concat([head, f.picture])));
  }
  const all = Buffer.concat(body);
  const riff = Buffer.alloc(8);
  riff.write("RIFF", 0, "ascii");
  riff.writeUInt32LE(all.length, 4);
  return Buffer.concat([riff, all]);
}

/* --- recording --------------------------------------------------------------------------------- */

const port = 8179;
const server = await startServer(port);
const browser = await chromium.launch({ executablePath: findBrowser(), headless: true, args: glArgs() });
try {
  const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 2 });
  page.on("pageerror", (e) => console.log("page error:", e.message));
  await page.goto(`http://127.0.0.1:${port}/dev/?scene=demo&camera=tactics&sprites=billboard&cut=up`);
  await page.waitForFunction(() => window.__f3d?.view.settled, null, { timeout: 120000 });
  // Only the 3D picture is recorded: the page's buttons would just be in the mouse's way.
  await page.addStyleTag({ content: ".f3d-hud, #dev-panel { display: none !important; }" });

  // From here the page draws only when told to, 1/FPS of a second at a time.
  await page.evaluate(async ({ WIDTH, HEIGHT, ZOOM, LIFT }) => {
    const THREE = await import("/vendor/three/three.module.js");
    const { canvasToWorld } = await import("/scripts/core/coords.mjs");
    const { view } = window.__f3d;
    view.renderer.setAnimationLoop(null);
    // Motes of dust and flickering flames change the whole picture a little on every frame, which
    // an animated picture pays for dearly: leave them out.
    view.setDust(false);
    view.setAmbienceOptions({ lightFlicker: false });
    view.orthoCamera.zoom *= ZOOM;
    view.orthoCamera.updateProjectionMatrix();
    view.controls.target.y += LIFT;
    view.camera.position.y += LIFT;
    view.controls.update();

    const whole = new OffscreenCanvas(WIDTH, HEIGHT);
    const ctx = whole.getContext("2d", { alpha: false, willReadFrequently: true });
    ctx.imageSmoothingQuality = "high";
    let shown = null; // what the viewer has on screen: the frames so far, one over the other

    window.__rec = {
      step(ms) {
        view._loop(view._last + ms);
      },
      /** Where the middle of a square is on the screen. */
      screenOf({ col, row }) {
        const g = view.grid;
        const w = canvasToWorld(g, g.sceneX + (col + 0.5) * g.size, g.sceneY + (row + 0.5) * g.size);
        const p = new THREE.Vector3(w.x, 0, w.z).project(view.camera);
        const r = view.renderer.domElement.getBoundingClientRect();
        return { x: r.left + ((p.x + 1) / 2) * r.width, y: r.top + ((1 - p.y) / 2) * r.height };
      },
      /** The part of the picture that changed since the last frame, as a WebP; null when nothing did. */
      async frame(quality, tolerance) {
        ctx.drawImage(view.renderer.domElement, 0, 0, WIDTH, HEIGHT);
        const now = ctx.getImageData(0, 0, WIDTH, HEIGHT);
        let x0 = 0, y0 = 0, x1 = WIDTH - 1, y1 = HEIGHT - 1;
        if (shown) {
          x0 = WIDTH; y0 = HEIGHT; x1 = y1 = -1;
          const a = now.data, b = shown.data;
          for (let y = 0, i = 0; y < HEIGHT; y++) {
            for (let x = 0; x < WIDTH; x++, i += 4) {
              if (Math.abs(a[i] - b[i]) <= tolerance && Math.abs(a[i + 1] - b[i + 1]) <= tolerance && Math.abs(a[i + 2] - b[i + 2]) <= tolerance) continue;
              if (x < x0) x0 = x;
              if (x > x1) x1 = x;
              if (y < y0) y0 = y;
              if (y > y1) y1 = y;
            }
          }
          if (x1 < 0) return null;
          x0 -= x0 % 2; // a frame's corner sits on even pixels
          y0 -= y0 % 2;
        }
        const w = x1 - x0 + 1, h = y1 - y0 + 1;
        const part = new OffscreenCanvas(w, h);
        part.getContext("2d", { alpha: false }).putImageData(now, -x0, -y0, x0, y0, w, h);
        const blob = await part.convertToBlob({ type: "image/webp", quality });
        if (!shown) shown = now;
        else for (let y = y0; y <= y1; y++) shown.data.set(now.data.subarray((y * WIDTH + x0) * 4, (y * WIDTH + x1 + 1) * 4), (y * WIDTH + x0) * 4);
        const bytes = new Uint8Array(await blob.arrayBuffer());
        let text = "";
        for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        return { x: x0, y: y0, w, h, data: btoa(text) };
      },
      /** How far a picture is from what the viewer should have on screen now: the mean colour step, of 255. */
      distance(image) {
        ctx.drawImage(image, 0, 0, WIDTH, HEIGHT);
        const a = ctx.getImageData(0, 0, WIDTH, HEIGHT).data, b = shown.data;
        let sum = 0;
        for (let i = 0; i < a.length; i += 4) sum += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
        return sum / ((a.length / 4) * 3);
      },
    };
  }, { WIDTH, HEIGHT, ZOOM, LIFT });

  const frameMs = Math.round(1000 / FPS);
  const frames = [];
  const story = [...STORY];
  const total = Math.round(LENGTH * FPS);
  for (let n = 0; n < total; n++) {
    while (story.length && story[0].at <= n / FPS) {
      const step = story.shift();
      if (step.page) await page.evaluate(step.page);
      else {
        const at = await page.evaluate((cell) => window.__rec.screenOf(cell), step.cell);
        if (step.mouse === "move") await page.mouse.move(at.x, at.y);
        else await page.mouse.click(at.x, at.y);
      }
    }
    await page.evaluate((ms) => window.__rec.step(ms), frameMs);
    const frame = await page.evaluate(([q, tol]) => window.__rec.frame(q, tol), [QUALITY, TOLERANCE]);
    if (frame) frames.push({ x: frame.x, y: frame.y, w: frame.w, h: frame.h, ms: frameMs, picture: pictureChunks(Buffer.from(frame.data, "base64")) });
    else frames.at(-1).ms += frameMs; // nothing moved: the last frame stays longer
  }

  const file = animatedWebp(WIDTH, HEIGHT, frames);
  // The browser reads the file back: every frame must be there and decode, and the last one, put
  // together from all the rectangles before it, must be the picture the page drew last.
  const read = await page.evaluate(async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const decoder = new ImageDecoder({ data: bytes, type: "image/webp" });
    await decoder.tracks.ready;
    const track = decoder.tracks.selectedTrack;
    let ms = 0, last = null;
    for (let i = 0; i < track.frameCount; i++) {
      last?.close();
      last = (await decoder.decode({ frameIndex: i })).image;
      ms += last.duration / 1000;
    }
    return { frames: track.frameCount, animated: track.animated, ms: Math.round(ms), width: last.displayWidth, height: last.displayHeight, off: window.__rec.distance(last) };
  }, file.toString("base64"));
  const { off, ...got } = read;
  const want = { frames: frames.length, animated: true, ms: frames.reduce((sum, f) => sum + f.ms, 0), width: WIDTH, height: HEIGHT };
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`the browser reads ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`);
  if (!(off < 4)) throw new Error(`the last frame is not the picture that was drawn (mean colour step ${off.toFixed(1)} of 255)`);

  writeFileSync(outFile, file);
  const whole = frames.filter((f) => f.w === WIDTH && f.h === HEIGHT).length;
  console.log(`saved dev/screenshots/demo.webp  ${WIDTH}x${HEIGHT}, ${(want.ms / 1000).toFixed(1)} s, ${frames.length} frames (${whole} of the whole picture), ${Math.round(file.length / 1024)} KB; last frame off by ${off.toFixed(2)} of 255`);
} finally {
  await browser.close();
  server.close();
}
