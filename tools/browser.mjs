// Shared by the test and screenshot tools: which browser to drive, and which WebGL it draws with.
import { existsSync } from "node:fs";

const CANDIDATES = [
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
];

/** Path of the Chrome/Edge to use: BROWSER=path, else the first one installed. */
export function findBrowser() {
  const found = [process.env.BROWSER, ...CANDIDATES].filter(Boolean).find((p) => existsSync(p));
  if (!found) throw new Error("No Chrome/Edge found; set BROWSER=/path/to/browser");
  return found;
}

/** True when F3D_GL=software asks for software drawing even on a machine with a graphics card. */
export const softwareGL = process.env.F3D_GL === "software";

/**
 * Browser flags for WebGL. By default the page draws on the machine's graphics card and falls back
 * to software drawing (SwiftShader) when there is none. F3D_GL=software forces the software path:
 * the same on every machine, but about fifty times slower (a few frames a second).
 */
export function glArgs() {
  return softwareGL ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] : ["--enable-unsafe-swiftshader"];
}
