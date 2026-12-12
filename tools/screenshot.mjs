// Renders the dev page headless (Edge or Chrome, SwiftShader WebGL) and saves screenshots to
// dev/screenshots/. Usage: npm run screenshot   (set BROWSER=path/to/chrome.exe to override)
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { existsSync, mkdirSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { startServer } from "./serve.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, "dev", "screenshots");
mkdirSync(outDir, { recursive: true });

const candidates = [
  process.env.BROWSER,
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].filter(Boolean);
const browser = candidates.find((p) => existsSync(p));
if (!browser) throw new Error("No Chrome/Edge found; set BROWSER=/path/to/browser");

const port = 8174;
const server = await startServer(port);
const shots = [
  ["dev-page-orbit.png", ""],
  ["dev-page-tactics.png", "?camera=tactics&sprites=billboard&cutaway=1"],
  ["dev-page-fire-emblem.png", "?camera=tactics&sprites=billboard&cutaway=1&select=hero&hover=7,7&nolightmap=1"],
  ["dev-page-theme-dungeon.png", "?camera=tactics&sprites=billboard&cut=cutaway&theme=dungeon"],
  ["dev-page-theme-village.png", "?camera=tactics&sprites=billboard&cut=cutaway&theme=village&weather=leaves"],
  ["dev-page-theme-scifi.png", "?camera=tactics&sprites=billboard&cut=cutaway&theme=scifi&weather=rain"],
  ["dev-page-library.png", "library.html"],
  ["dev-page-walls-texture.png", "?walls=texture&cutaway=1&az=-20"],
  ["dev-page-walls-map.png", "?walls=map&cutaway=1&az=-20"],
  ["dev-page-topdown.png", "?topdown=1"],
  ["dev-page-player.png", "?player=1&az=-70"],
  ["dev-page-paint.png", "?paint=1&az=150"],
  ["dev-page-fog.png", "?player=1&topdown=1"],
  ["dev-page-cutaway.png", "?cutaway=1&az=-20"],
  ["dev-page-ruler.png", "?select=hero&hover=11,5&az=10"],
  ["foundry-mock-gm.png", "foundry-mock.html?open=1"],
  ["foundry-mock-player.png", "foundry-mock.html?open=1&gm=0"],
];
// Headless Edge/Chrome sometimes hangs on a page (SwiftShader draws about a frame a second), so each
// shot gets a few tries; one that never works is reported at the end instead of stopping the rest.
const run = promisify(execFile);
const failed = [];
try {
  for (const [name, query] of shots) {
    const args = [
      "--headless=new",
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
      "--hide-scrollbars",
      "--window-size=1400,850",
      "--virtual-time-budget=6000",
      `--screenshot=${join(outDir, name)}`,
      `http://127.0.0.1:${port}/dev/${query}`,
    ];
    let saved = false, why = "";
    for (let attempt = 1; attempt <= 3 && !saved; attempt++) {
      try {
        await run(browser, args, { timeout: 120000 });
        saved = true;
      } catch (e) {
        why = e.killed ? "timed out" : `exit code ${e.code}`;
        console.log(`  ${name}: try ${attempt} failed (${why})`);
      }
    }
    if (saved) console.log(`saved dev/screenshots/${name}`);
    else failed.push(`${name} (${why})`);
  }
} finally {
  server.close();
}
if (failed.length) {
  console.error(`not saved: ${failed.join(", ")}`);
  process.exitCode = 1;
}
