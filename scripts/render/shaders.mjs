/**
 * GLSL snippets injected into three.js materials by view3d.mjs (fog of war + sampled lighting,
 * and the wall UV modes). Strings only.
 */
export const FOG_VERTEX_PARS = "varying vec3 vF3dWorld;\nvarying vec3 vF3dNormal;\n";
/* The fog-of-war lookup: which square a fragment belongs to and whether it has been seen. Shared by
 * the colour pass (FOG_FRAGMENT_PARS) and the shadow pass (FOG_SHADOW_FRAGMENT_PARS). */
const FOG_LOOKUP = `
uniform sampler2D f3dFogMap;
uniform float f3dFogOn;
uniform vec2 f3dFogMin;
uniform vec2 f3dFogSize;
varying vec3 vF3dWorld;
varying vec3 vF3dNormal;
vec2 f3dFogUV() {
  // Sample slightly in front of the surface so a wall face takes the fog of the room it faces.
  vec2 p = vF3dWorld.xz + vF3dNormal.xz * 0.35;
  return (p - f3dFogMin) / f3dFogSize;
}
float f3dFogValue() {
  vec2 uv = f3dFogUV();
  return (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) ? 0.0 : texture2D(f3dFogMap, uv).r;
}
// Fog state of one square (no filtering): crisp test for hiding unseen geometry.
float f3dFogAt(vec2 cell) {
  if (cell.x < 0.0 || cell.y < 0.0 || cell.x >= f3dFogSize.x || cell.y >= f3dFogSize.y) return 0.0;
  return texture2D(f3dFogMap, (cell + 0.5) / f3dFogSize).r;
}
float f3dFogCell() {
  return f3dFogAt(floor(f3dFogUV() * f3dFogSize));
}
// Same, but a square next to a seen square counts as seen: walls bounding what you can see stay whole.
float f3dFogDilatedAt(vec2 c) {
  return max(f3dFogAt(c), max(max(f3dFogAt(c + vec2(1.0, 0.0)), f3dFogAt(c - vec2(1.0, 0.0))),
                              max(f3dFogAt(c + vec2(0.0, 1.0)), f3dFogAt(c - vec2(0.0, 1.0)))));
}
float f3dFogCellDilated() {
  return f3dFogDilatedAt(floor(f3dFogUV() * f3dFogSize));
}
`;
export const FOG_FRAGMENT_PARS = `
uniform sampler2D f3dLightMap;
uniform sampler2D f3dColorMap;
uniform float f3dLightOn;
uniform float f3dUnlit;
uniform vec4 f3dAmbience;
uniform vec3 f3dAmbienceTint;
uniform vec4 f3dTokenAt;
${FOG_LOOKUP}
// Foundry lighting, with Foundry's own sum (its 2D canvas works on screen colours, so this does too,
// not on three.js's linear ones, where the same numbers would wash dark colours out):
//   colour * light + coloured light * how bright the colour is.
// Light map: rgb = light factor, a = seen only by vision (darkvision greys). Colour map: the lights'
// plain colours. token: never too dark to find, and strong light never washes its art out.
vec3 f3dToScreen(vec3 c) {
  c = max(c, 0.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
vec3 f3dToLinear(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
}
float f3dMax(vec3 c) {
  return max(c.r, max(c.g, c.b));
}
// The scene's ambience (Foundry's scene settings, day and night), applied to the picture before the
// lights. f3dAmbience: x = brightness, y = saturation, z = shadows, w = tint strength.
vec3 f3dApplyAmbience(vec3 c) {
  const vec3 W = vec3(0.2126, 0.7152, 0.0722);
  if (f3dAmbience.z > 0.0) c *= min(dot(c * c, W) / f3dAmbience.z, 1.0);
  c = min(c * f3dAmbience.x, 1.0);
  if (f3dAmbience.y == 0.0 && f3dAmbience.w <= 0.0) return c;
  c = f3dToLinear(c);
  c = clamp(mix(vec3(dot(c, W)), c, 1.0 + f3dAmbience.y), 0.0, 1.0);
  if (f3dAmbience.w > 0.0) {
    float t = clamp(dot(f3dAmbienceTint, W), 0.001, 0.999), l = dot(c, W);
    c = mix(c, l < t ? f3dAmbienceTint * (l / t) : mix(f3dAmbienceTint, vec3(1.0), (l - t) / (1.0 - t)), f3dAmbience.w);
  }
  return f3dToScreen(c);
}
// A place on a token, kept that many squares inside the squares it stands on.
vec2 f3dTokenUV(float inset) {
  vec2 room = max(f3dTokenAt.zw - inset, 0.0);
  return (clamp(vF3dWorld.xz, f3dTokenAt.xy - room, f3dTokenAt.xy + room) - f3dFogMin) / f3dFogSize;
}
vec3 f3dApplyLight(vec3 col, bool token) {
  if (f3dLightOn < 0.5) return col;
  vec2 uv = token ? f3dTokenUV(0.25) : f3dFogUV();
  bool outside = uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0;
  vec4 lv = outside ? vec4(vec3(f3dUnlit), 0.0) : texture2D(f3dLightMap, uv);
  vec3 colr = outside ? vec3(0.0) : texture2D(f3dColorMap, uv).rgb;
  vec3 c = f3dApplyAmbience(f3dToScreen(col));
  float lum = sqrt(dot(c * c, vec3(0.2126, 0.7152, 0.0722))); // Foundry's perceived brightness
  float seen = smoothstep(0.15, 0.6, dot(lv.rgb, vec3(0.3333))); // real light on it, for darkvision
  if (token) {
    lv.rgb = max(lv.rgb, vec3(0.38));
    // one torch passes whole; several lights on top of each other do not turn the art white
    colr *= min(1.0, 0.8 / max(sqrt(dot(colr * colr, vec3(0.2126, 0.7152, 0.0722))), 0.001));
  }
  vec3 lit = c * lv.rgb;
  // Darkvision: visible without light shows in greys, like Foundry's vision modes.
  if (lv.a > 0.5) lit = mix(vec3(lum) * 0.8, lit, seen);
  lit += colr * lum;
  if (token) {
    // Where 2D would clip to white, ease into it (half way): shades and hue remain.
    float top = f3dMax(lv.rgb + colr), m = f3dMax(lit), d = m - 0.7;
    if (top > 1.0 && d > 0.0) lit = mix(min(lit, 1.0), lit * (0.7 + d / (1.0 + d * (1.0 / 0.3 - 1.0 / (top - 0.7)))) / m, 0.6);
  }
  return f3dToLinear(min(lit, 1.0));
}
vec3 f3dApplyFog(vec3 c, bool token) {
  if (f3dFogOn < 0.5) return c;
  float v = f3dFogValue();
  if (token) v = max(v, texture2D(f3dFogMap, f3dTokenUV(0.5)).r);
  float lum = dot(c, vec3(0.299, 0.587, 0.114));
  vec3 explored = vec3(lum) * 0.5;
  vec3 col = mix(explored, c, smoothstep(0.6, 0.95, v));
  return col * smoothstep(0.0, 0.35, v);
}
`;

/* Shadow pass. A caster the fog hides throws no shadow: otherwise a tall wall the player has not
 * discovered would give itself away on ground they can see. The shadow pass draws the faces turned
 * away from the sun, so the test looks at the square in front of the face and at the one behind
 * it: a wall seen from either side keeps its whole shadow. */
export const FOG_SHADOW_FRAGMENT_PARS = `
${FOG_LOOKUP}
float f3dFogCaster() {
  vec2 off = vF3dNormal.xz * 0.35;
  vec2 front = floor(((vF3dWorld.xz + off - f3dFogMin) / f3dFogSize) * f3dFogSize);
  vec2 back = floor(((vF3dWorld.xz - off - f3dFogMin) / f3dFogSize) * f3dFogSize);
  return max(f3dFogDilatedAt(front), f3dFogDilatedAt(back));
}
`;

/* Wall UVs are computed from world position so textures tile seamlessly and "map" walls can
 * sample the scene image. f3dM is the wall's model(+instance) matrix: its X axis runs along the wall. */
export const WALL_UV_PARS = "uniform vec2 f3dMapMin;\nuniform vec2 f3dMapSize;\nuniform float f3dTile;\nuniform vec4 f3dTexP;\n";
export const WALL_UV_COMMON = `
    #ifdef USE_INSTANCING
      mat4 f3dM = modelMatrix * instanceMatrix;
    #else
      mat4 f3dM = modelMatrix;
    #endif
    vec3 f3dO = f3dM[3].xyz;
    vec2 f3dDir = normalize(f3dM[0].xz);
    vec2 f3dSideN = vec2(-f3dDir.y, f3dDir.x);
    vec2 f3dRel = vF3dWorld.xz - f3dO.xz;
    float f3dAlong = dot(f3dRel, f3dDir);`;
// "map": the top shows the map exactly; the faces take the map along the wall's line (the wall
// as drawn on the battlemap), so walls match the art they were traced from.
export const WALL_MAP_VERTEX = `
  #ifdef USE_MAP
  {${WALL_UV_COMMON}
    vec2 f3dP = vF3dWorld.xz;
    if (vF3dNormal.y < 0.5) {
      float f3dSide = clamp(dot(f3dRel, f3dSideN), -0.05, 0.05);
      f3dP = f3dO.xz + f3dDir * f3dAlong + f3dSideN * f3dSide;
    }
    vMapUv = vec2((f3dP.x - f3dMapMin.x) / f3dMapSize.x, 1.0 - (f3dP.y - f3dMapMin.y) / f3dMapSize.y);
  }
  #endif`;
// "texture": tiling on the faces (along the wall x height) and the top (x/z). f3dTexP =
// (1 / tile width, 1 / tile height, height measured from the wall's base?, u measured from the
// object's own origin?). Tile width follows the image's proportions, so rectangular textures
// aren't squashed; "height" fit spans the wall height; doors use their own origin so the texture
// turns with them instead of sliding.
export const WALL_TEX_VERTEX = `
  #ifdef USE_MAP
  {${WALL_UV_COMMON}
    if (vF3dNormal.y > 0.5) vMapUv = vF3dWorld.xz * f3dTexP.y;
    else {
      float f3dU = f3dTexP.w > 0.5 ? f3dAlong : dot(vF3dWorld.xz, f3dDir);
      float f3dV = f3dTexP.z > 0.5 ? vF3dWorld.y - f3dO.y : vF3dWorld.y;
      vMapUv = vec2(f3dU * f3dTexP.x, f3dV * f3dTexP.y);
    }
    #ifdef USE_NORMALMAP
      vNormalMapUv = vMapUv;
    #endif
  }
  #endif`;
