// Browser smoke tests (headless Edge/Chrome, real WebGL: the graphics card, or software drawing
// with F3D_GL=software, see tools/browser.mjs):
//  - dev/?selftest=1                    renderer + toolbar + pointer interaction on the sample scene
//  - dev/foundry-mock.html?selftest=1   the real module (main.mjs + controller) against fake Foundry
//                                       globals, as GM, as a player, and with v14-like levels
// Usage: npm run selftest   (set BROWSER=path/to/chrome.exe to override)
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { startServer } from "./serve.mjs";
import { findBrowser, glArgs, softwareGL } from "./browser.mjs";

const browser = findBrowser();

const pages = process.argv.slice(2).length ? process.argv.slice(2) : [
  "dev/?selftest=1",
  "dev/foundry-mock.html?selftest=1",
  "dev/foundry-mock.html?selftest=1&gm=0",
  "dev/foundry-mock.html?selftest=1&levels=1",
  "dev/perf.html",
];

const port = 8176;
const server = await startServer(port);
const run = promisify(execFile);
// Headless Edge/Chrome sometimes hangs on a page (more so when it draws in software), so a page
// gets a few tries; one that never answers fails instead of stopping the whole run.
const TRIES = 3, TIMEOUT = softwareGL ? 300000 : 120000;
async function dump(page) {
  for (let attempt = 1; attempt <= TRIES; attempt++) {
    try {
      return await run(browser, [
        "--headless=new", ...glArgs(), "--enable-logging=stderr",
        "--window-size=1400,850", "--virtual-time-budget=30000", "--dump-dom",
        `http://127.0.0.1:${port}/${page}`,
      ], { timeout: TIMEOUT, maxBuffer: 1e8 });
    } catch (e) {
      console.log(`  try ${attempt} failed (${e.killed ? "timed out" : `exit code ${e.code}`})`);
    }
  }
  return null;
}
let allOk = true;
try {
  for (const page of pages) {
    console.log(`\n== ${page}`);
    const out = await dump(page);
    if (!out) {
      console.log(`FAIL  the browser did not finish the page in ${TRIES} tries`);
      allOk = false;
      continue;
    }
    const { stdout, stderr } = out;
    const lines = stderr.split(/\r?\n/).filter((l) => l.includes("CONSOLE") && l.includes("127.0.0.1") && !l.includes("GPU stall"));
    for (const l of lines) console.log("page:", l.replace(/^.*?CONSOLE[^\]]*\] /, ""));
    const m = stdout.match(/data-selftest="([^"]*)"/);
    if (!m) {
      console.log("FAIL  page did not report (load error?)");
      allOk = false;
      continue;
    }
    const results = JSON.parse(m[1].replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">"));
    for (const [k, v] of Object.entries(results)) {
      if (typeof v !== "boolean") {
        console.log(`info  ${k}: ${v}`);
        if (k === "error") allOk = false;
        continue;
      }
      console.log(`${v ? "PASS" : "FAIL"}  ${k}`);
      allOk &&= v;
    }
  }
  process.exitCode = allOk ? 0 : 1;
} finally {
  server.close();
}
