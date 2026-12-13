/**
 * The text "Copy diagnostics" puts on the clipboard: what a bug report needs, and nothing that
 * says who you are or what your game is about. No names of worlds, scenes, users, actors or
 * tokens, and no file paths: a setting that holds one is reported as "(custom)". Pure.
 */

/** A setting's value as it may be shown: choices, numbers, switches and library picks only. */
export function safeSettingValue(value, choices = null) {
  if (typeof value === "boolean" || typeof value === "number") return String(value);
  if (value === null || value === undefined || value === "") return "-";
  if (typeof value !== "string") return "(custom)";
  if (choices && Object.prototype.hasOwnProperty.call(choices, value)) return value;
  if (/^f3d:[a-z0-9/-]+$/i.test(value)) return value; // a picture of the module's own library
  return "(custom)";
}

const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const known = (v) => (v === null || v === undefined || v === "" ? "unknown" : String(v));

/**
 * @param {object} d
 * @param {{id:string, version:string}} d.module
 * @param {{version:string, generation?:number}} d.foundry
 * @param {{id:string, version:string}|null} d.system
 * @param {boolean} d.isGM
 * @param {string} [d.browser]                    the browser's user agent
 * @param {{renderer?:string, version?:string, maxTextureSize?:number}|null} [d.graphics]
 * @param {{width:number, height:number, pixelRatio:number}|null} [d.screen]
 * @param {{fps?:number|null, quality?:string, pixelRatio?:number, width?:number, height?:number, contextLost?:boolean, drawCalls?:number}|null} [d.view]
 *   the open 3D view, or null when it is closed
 * @param {{grid:string, size:number, cols:number, rows:number, walls:number, tokens:number, tiles:number, lights:number, levels:number, darkness:number}|null} [d.scene]
 * @param {{key:string, value:any, choices?:object|null, scope?:string}[]} [d.settings]
 * @param {{id:string, version:string}[]} [d.modules]   the active modules
 * @returns {string} Markdown, a few lines
 */
export function formatDiagnostics(d = {}) {
  const lines = ["### 3D View diagnostics"];
  const add = (label, text) => lines.push(`- **${label}:** ${text}`);
  add("Module", `${known(d.module?.id)} ${known(d.module?.version)}`);
  add("Foundry", `${known(d.foundry?.version)}${d.foundry?.generation ? ` (generation ${d.foundry.generation})` : ""}`);
  add("System", d.system ? `${known(d.system.id)} ${known(d.system.version)}` : "unknown");
  add("User", d.isGM ? "GM" : "player");
  add("Browser", known(d.browser));
  const gfx = d.graphics;
  add("Graphics", gfx ? `${known(gfx.renderer)}; ${known(gfx.version)}${gfx.maxTextureSize ? `; textures up to ${gfx.maxTextureSize} px` : ""}` : "unknown (no WebGL)");
  if (d.screen) add("Screen", `${d.screen.width} x ${d.screen.height}, pixel ratio ${d.screen.pixelRatio}`);
  const v = d.view;
  add("3D view", v
    ? [
      v.contextLost ? "open, graphics context lost" : "open",
      Number.isFinite(v.fps) ? `${Math.round(v.fps)} FPS` : "FPS not measured yet",
      `quality ${known(v.quality)}`,
      `${v.width} x ${v.height} px at pixel ratio ${v.pixelRatio}`,
      ...(Number.isFinite(v.drawCalls) ? [count(v.drawCalls, "draw call")] : []),
    ].join(", ")
    : "closed");
  const s = d.scene;
  add("Scene", s
    ? [
      `${s.grid} grid`, `${s.cols} x ${s.rows} squares of ${s.size} px`, count(s.walls, "wall"), count(s.tokens, "token"), count(s.tiles, "tile"),
      count(s.lights, "light"), count(s.levels, "level"), `darkness ${Math.round(s.darkness * 100) / 100}`,
    ].join(", ")
    : "none");
  const settings = (d.settings ?? []).map((x) => `${x.key}=${safeSettingValue(x.value, x.choices)}`);
  add("Settings", settings.length ? settings.join(", ") : "none");
  const modules = (d.modules ?? []).map((m) => `${m.id} ${known(m.version)}`).sort();
  add(`Active modules (${modules.length})`, modules.length ? modules.join(", ") : "none");
  return lines.join("\n");
}
