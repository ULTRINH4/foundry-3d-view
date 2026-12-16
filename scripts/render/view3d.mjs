/**
 * three.js renderer for a scene model (see core/scene-model.mjs). Knows nothing about Foundry:
 * the Foundry adapter and the dev page both drive it through this API.
 *
 * Features: terrain with per-square heights, walls and animated doors, tokens as paper standees,
 * per-square fog of war, lights + darkness, wall cutaway toward the camera, tiles (floor + roofs),
 * stacked levels, picking (tokens/doors/cells), selection rings and a ruler.
 */
import * as THREE from "../../vendor/three/three.module.js";
import { OrbitControls } from "../../vendor/three/OrbitControls.js";
import { makeGrid, canvasToWorld, worldToCanvas, unitsToWorldY, worldToCell, cellRect, cellCenter } from "../core/coords.mjs";
import { maxHeightUnderRect, normalizeHeightMap, getHeight } from "../core/heights.mjs";
import { createBuiltinModel, isCustomModel, loadCustomModel } from "./models.mjs";
import { CUT_MODES } from "../core/cutaway.mjs";
import { isLibrarySrc, flickerFactor, TOKEN_BASES } from "../core/library.mjs";
import { loadLibraryTexture } from "./texture-library.mjs";
import { Ambience } from "./ambience.mjs";
import { PlayOverlays } from "./overlays.mjs";
import { FOG_VERTEX_PARS, FOG_FRAGMENT_PARS, FOG_SHADOW_FRAGMENT_PARS } from "./shaders.mjs";
import { qualityPreset, normalizeQuality, effectivePixelRatio, createFpsMonitor, createFpsCounter } from "../core/quality.mjs";
import { SPRITE_FACING, tokenFacingYaw, directionRow, animationColumn, sheetCellUV, snapTacticsYaw } from "../core/sprites.mjs";
import { isOverheadTile, tilePlacement, tileContainsPoint, levelFloorY } from "../core/scene-extras.mjs";
import { mixin } from "../core/mixin.mjs";
import { WallsPart } from "./view-walls.mjs";
import { TokensPart } from "./view-tokens.mjs";
import { forgetCharacters } from "./characters.mjs";
import { TerrainPart } from "./view-terrain.mjs";
import { LightingPart } from "./view-lighting.mjs";

const DEFAULTS = {
  wallHeight: 1.5, // world units (squares)
  wallThickness: 0.12,
  showGrid: true,
  isGM: false,
  tokenBase: "mini", // base under standees (see TOKEN_BASES)
  tokenBaseColor: "", // "" / "disposition", "art", "neutral" or "#rrggbb"
  tokenBaseHeight: "normal", // low, normal, tall
  wallShading: true, // darker band at the base of walls (cheap ambient occlusion)
  lightFlicker: true, // lights animated as torches/flames in Foundry flicker in 3D too
  quality: "high", // preset (core/quality.mjs): pixel ratio, relief maps, particles, flicker, wall shading
  weather3d: true, // Foundry scene weather as 3D particles
  dust3d: true, // dust in the air when the scene's theme asks for it
  shadows3d: true, // walls, doors, props and token bases cast shadows (off in the low quality preset)
  wallTextureFit: "repeat", // wall textures: "repeat" (keeps proportions) or "height" (spans the wall)
  doorTextureMode: "fit", // door textures: "fit" (one image per leaf) or "repeat"
  cutMode: "cutaway", // walls: "up", "cutaway" (The Sims: front walls of each room sink) or "down"
  showRoofs: true,
  cutawayHeight: 0.3, // world units walls are lowered to (about 1/5 of a wall)
  maxLights: 8,
  // Wall look: "map" (inherit the scene image), "texture" (tiled wallTexture) or "flat".
  wallMode: "map",
  windowTexture: "",
  glassTexture: "",
  invisibleWalls: "glass", // "glass" (see-through panel with volume) or "hide"
  windowOpenings: true, // window walls get an opening with a glass pane
  useLevelHeight: false, // v14: walls span their level's height
  cameraMode: "free", // "free" (perspective orbit) or "tactics" (orthographic, fixed angle, 90° turns)
  spriteFacing: "camera", // see SPRITE_FACING
  tacticsElevation: 30, // degrees above the ground for the tactics camera
  portraits: false, // Fire Emblem-style portrait diamond above each standee
  wallTexture: "",
  doorTexture: "",
  wallTextureScale: 1, // squares covered by one repeat of a wall texture (times a library texture's own size)
  resolveSrc: (src) => src, // maps stored paths (e.g. Foundry data paths) to loadable URLs
  // Players: start with everything fogged and tokens hidden until the first visibility update,
  // so nothing leaks while the scene loads.
  startHidden: false,
  pixelRatio: Math.min(globalThis.devicePixelRatio ?? 1, 2),
};

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);

export class View3D {
  /**
   * @param {HTMLElement} container  element the canvas is appended to (sized by CSS)
   * @param {object} options         see DEFAULTS
   */
  constructor(container, options = {}) {
    this.options = { ...DEFAULTS, ...options };
    this.options.quality = normalizeQuality(this.options.quality);
    this.quality = qualityPreset(this.options.quality);
    this._fps = createFpsMonitor();
    this._fpsCounter = createFpsCounter();
    this.container = container;
    this.model = null;
    this.grid = null;
    this.heights = null;
    this.walls = new Map(); // id -> { data, object, mesh, center, height, cut, door? } (drawn walls)
    this.allWalls = new Map(); // id -> wallData for every wall, drawn or not
    this.tokens = new Map(); // id -> standee entry
    this.tiles = new Map(); // id -> { data, group, mesh, overhead, opacity }
    this.levelFloors = []; // [{ index, mesh }]
    this.levelCutoff = Infinity;
    this.lights = [];
    this.darkness = 0;
    this.roofFocus = []; // canvas points; roofs above them fade out
    this.textureCache = new Map();
    this.effects = new Map(); // id -> { mesh, texture } (mirrored canvas animations, e.g. Sequencer)
    this.activeTokenId = null; // combatant whose turn it is
    this.onFrame = null; // callback(dt) before each render (the adapter syncs effects here)
    this._pan = null;
    this.topDown = false;
    this._saved = null;
    this._disposed = false;
    this._lightTimer = 0;

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, preserveDrawingBuffer: !!options.preserveDrawingBuffer });
    this.renderer.setPixelRatio(Math.min(this.options.pixelRatio, this.quality.pixelRatio));
    this.renderer.domElement.classList.add("f3d-canvas");
    container.appendChild(this.renderer.domElement);
    // The browser can take the WebGL context away (a driver reset, the video memory needed
    // elsewhere, a laptop waking up): nothing is drawn until it gives it back. three.js then
    // rebuilds its own state; the view says what happened (onContextLost / onContextRestored)
    // so the adapter can tell the user instead of leaving a black screen.
    this.contextLost = false;
    this.onContextLost = null;
    this.onContextRestored = null;
    this._onContextLost = (ev) => {
      ev.preventDefault(); // asks the browser to restore the context
      this.contextLost = true;
      this.onContextLost?.();
    };
    this._onContextRestored = () => {
      this.contextLost = false;
      this._shadowKey = null; // the shadow map is gone with the context: place and draw it again
      this.renderer.shadowMap.needsUpdate = true;
      this._fps.reset(); // the first frames compile and upload everything again: not a slow machine
      this.onContextRestored?.();
    };
    this.renderer.domElement.addEventListener("webglcontextlost", this._onContextLost);
    this.renderer.domElement.addEventListener("webglcontextrestored", this._onContextRestored);

    this.scene = new THREE.Scene();
    this.perspCamera = new THREE.PerspectiveCamera(40, 1, 0.05, 2000);
    // Tactics camera: parallel projection, so the map keeps its proportions like a classic SRPG.
    this.orthoCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.05, 4000);
    this.orthoHeight = 14; // squares visible vertically at zoom 1
    this.camera = this.perspCamera;
    this.cameraMode = "free";
    this._rotAnim = null;
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.screenSpacePanning = false; // pan across the ground plane
    this.controls.maxPolarAngle = THREE.MathUtils.degToRad(85);
    this.controls.minDistance = 2;
    this.controls.zoomSpeed = 1.15;
    this.controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.PAN };

    this.hemi = new THREE.HemisphereLight(0xffffff, 0x404050, 1.6);
    this.sun = new THREE.DirectionalLight(0xffffff, 1.6);
    this.sun.position.set(-0.6, 1, 0.35);
    this.scene.add(this.hemi, this.sun, this.sun.target);
    // Shadows from the "sun": one shadow map; _applyShadows / _updateShadows keep it set up.
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.04;
    this._applyShadows();
    // Fixed pool so the shader light count never changes (no recompiles while lights move).
    this.lightPool = [];
    for (let i = 0; i < this.options.maxLights; i++) {
      const pl = new THREE.PointLight(0xffffff, 0, 1, 1);
      this.scene.add(pl);
      this.lightPool.push(pl);
    }

    this.world = new THREE.Group();
    this.scene.add(this.world);
    this.wallGroup = new THREE.Group();
    this.tokenGroup = new THREE.Group();
    this.tileGroup = new THREE.Group();
    this.overlayGroup = new THREE.Group();
    this.world.add(this.wallGroup, this.tileGroup, this.tokenGroup, this.overlayGroup);

    // Fog of war: one texel per grid square, shared by every fog-aware material.
    this.fogUniforms = {
      f3dLightMap: { value: null },
      f3dColorMap: { value: null },
      f3dLightOn: { value: 0 },
      f3dUnlit: { value: 1 },
      f3dAmbience: { value: new THREE.Vector4(1, 0, 0, 0) },
      f3dAmbienceTint: { value: new THREE.Vector3(1, 1, 1) },
      f3dFogMap: { value: null },
      f3dFogOn: { value: 0 },
      f3dFogMin: { value: new THREE.Vector2() },
      f3dFogSize: { value: new THREE.Vector2(1, 1) },
      f3dAoOn: { value: this.options.wallShading !== false && this.quality.wallShading ? 1 : 0 },
    };
    this._fogDepth = new Map(); // material uuid ("" = shared) -> its shadow-pass material (see _fogShadow)

    this.materials = {
      wall: this._fogged(new THREE.MeshLambertMaterial({ color: 0x8a8580, vertexColors: true }), "dilate", { key: "flat", ao: true }),
      door: this._fogged(new THREE.MeshLambertMaterial({ color: 0x8b5a2b }), "dilate", { key: "flat", ao: true }),
      secretDoor: this._fogged(new THREE.MeshLambertMaterial({ color: 0x7d6a8c }), "dilate"),
      gridLine: this._fogged(new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.25 })),
      hover: new THREE.LineBasicMaterial({ color: 0xffe066 }),
      ruler: new THREE.LineBasicMaterial({ color: 0xffe066, depthTest: false, transparent: true }),
      hit: new THREE.MeshBasicMaterial(), // never drawn: the shape of a 3D character under the pointer
      ring: new THREE.MeshBasicMaterial({ color: 0xffd34d, side: THREE.DoubleSide, transparent: true, opacity: 0.95, depthWrite: false }),
    };
    this.boxGeometry = new THREE.BoxGeometry(1, 1, 1);
    this.boxGeometry.translate(0, 0.5, 0); // origin at the bottom face
    // Plain walls share one InstancedMesh (a single draw call); the top face is darker through
    // vertex colours so no second material is needed.
    this.wallGeometry = this.boxGeometry.clone();
    const nrm = this.wallGeometry.attributes.normal;
    const vc = new Float32Array(nrm.count * 3);
    for (let i = 0; i < nrm.count; i++) vc.fill(nrm.getY(i) > 0.5 ? 0.62 : 1, i * 3, i * 3 + 3);
    this.wallGeometry.setAttribute("color", new THREE.BufferAttribute(vc, 3));
    this.wallBatches = new Map(); // material key -> { mesh, capacity, ids, key }
    this.wallMaterials = new Map(); // material key -> material ("map", "tex:<src>")
    this.wallUniforms = {
      f3dMapMin: { value: new THREE.Vector2() },
      f3dMapSize: { value: new THREE.Vector2(1, 1) },
      f3dTile: { value: 1 / (this.options.wallTextureScale || 1) },
    };
    this.planeGeometry = new THREE.PlaneGeometry(1, 1);
    this.planeGeometry.rotateX(-Math.PI / 2); // lying flat, facing up
    this.ringGeometry = new THREE.RingGeometry(0.47, 0.56, 40);
    this.ringGeometry.rotateX(-Math.PI / 2);

    this.rulerLabel = document.createElement("div");
    this.rulerLabel.className = "f3d-ruler-label";
    this.rulerLabel.style.display = "none";
    container.appendChild(this.rulerLabel);

    this.raycaster = new THREE.Raycaster();
    this._resizeObserver = new ResizeObserver(() => this.resize());
    this._resizeObserver.observe(container);
    this.resize();

    this.ambience = new Ambience(this);
    this.overlays = new PlayOverlays(this);
    this.libraryNormals = new Map();

    this._last = performance.now();
    this._loop = this._loop.bind(this);
    this.renderer.setAnimationLoop(this._loop);
  }

  /**
   * Inject the fog-of-war lookup into a built-in material's shaders.
   * @param {false|"strict"|"dilate"} [hideUnseen]  discard (instead of blacken) where never seen, so
   *   unexplored geometry neither leaks layout nor blocks the view. "dilate" (walls) keeps geometry
   *   next to seen squares; "strict" (roofs, upper floors) only over seen squares.
   */
  _fogged(material, hideUnseen = false, extra = null) {
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.fogUniforms, extra?.uniforms ?? {});
      // Basic/line materials only declare objectNormal under some defines; Lambert always does.
      // `plain` (characters): fogged and lit by the square they stand on, whichever way a face looks.
      const hasNormal = !!material.isMeshLambertMaterial && !extra?.plain;
      shader.vertexShader = FOG_VERTEX_PARS + shader.vertexShader.replace(
        "#include <project_vertex>",
        `#include <project_vertex>
        #ifdef USE_INSTANCING
          vF3dWorld = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
          vF3dNormal = ${hasNormal ? "normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal)" : "vec3(0.0, 1.0, 0.0)"};
        #else
          vF3dWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
          vF3dNormal = ${hasNormal ? "normalize(mat3(modelMatrix) * objectNormal)" : "vec3(0.0, 1.0, 0.0)"};
        #endif
        ${extra?.vertex ?? ""}`,
      );
      if (extra?.pars) shader.vertexShader = extra.pars + shader.vertexShader;
      if (extra?.ao) {
        // Height above the object's own base (walls, doors), for a darker band near the floor.
        shader.vertexShader = "varying float vF3dBaseH;\nvarying float vF3dSide;\n" + shader.vertexShader.replace(
          "#include <project_vertex>",
          `#include <project_vertex>
          #ifdef USE_INSTANCING
            vF3dBaseH = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).y - (modelMatrix * instanceMatrix)[3].y;
          #else
            vF3dBaseH = (modelMatrix * vec4(transformed, 1.0)).y - modelMatrix[3].y;
          #endif
          vF3dSide = abs(objectNormal.y) < 0.5 ? 1.0 : 0.0;`,
        );
      }
      shader.fragmentShader = (extra?.ao ? "varying float vF3dBaseH;\nvarying float vF3dSide;\nuniform float f3dAoOn;\n" : "") + FOG_FRAGMENT_PARS + shader.fragmentShader.replace(
        "#include <opaque_fragment>",
        "#include <opaque_fragment>\n" +
          // characters keep part of their own colours in the shade, like the pictures of other tokens
          (extra?.plain ? "  gl_FragColor.rgb = mix(gl_FragColor.rgb, diffuseColor.rgb, 0.5);\n" : "") +
          (extra?.ao ? "  gl_FragColor.rgb *= mix(1.0, mix(0.52, 1.0, smoothstep(0.0, 0.5, vF3dBaseH)), vF3dSide * f3dAoOn);\n" : "") +
          (hideUnseen ? `  if (f3dFogOn > 0.5 && ${hideUnseen === "dilate" ? "f3dFogCellDilated" : "f3dFogCell"}() < 0.04) discard;\n` : "") +
          `  gl_FragColor.rgb = f3dApplyFog(f3dApplyLight(gl_FragColor.rgb, ${!!extra?.token}), ${!!extra?.token});`,
      );
    };
    material.customProgramCacheKey = () => `f3d-fog-${hideUnseen || "show"}-${extra?.key ?? ""}${extra?.ao ? "-ao" : ""}${extra?.token ? "-token" : ""}`;
    return material;
  }

  /**
   * What the fog hides throws no shadow. The shadow pass draws casters with a depth material that
   * knows nothing about the fog, so a tall wall the player has not discovered yet would still
   * darken ground they can see. This gives a caster a depth material with the walls' own "never
   * seen" test (see _fogged and FOG_SHADOW_FRAGMENT_PARS).
   * @param {THREE.Mesh} mesh        a mesh drawn with a _fogged(..., "dilate") material
   * @param {boolean} [shared]       many meshes with their own copies of a material (props): use
   *   one depth material for all of them, unless the mesh is a cut-out
   */
  _fogShadow(mesh, shared = false) {
    const src = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    if (!src) return;
    // three.js copies the picture and its cut-out threshold onto the depth material while it draws,
    // so meshes with different pictures cannot share one: a depth material per source material.
    const cutOut = src.alphaTest > 0 && !!(src.map || src.alphaMap);
    const key = shared && !cutOut ? "" : src.uuid;
    let depth = this._fogDepth.get(key);
    if (!depth) {
      depth = new THREE.MeshDepthMaterial();
      depth.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, this.fogUniforms);
        shader.vertexShader = FOG_VERTEX_PARS + shader.vertexShader.replace(
          "#include <project_vertex>",
          `#include <project_vertex>
          #ifdef USE_INSTANCING
            vF3dWorld = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
            vec3 f3dN = mat3(modelMatrix) * mat3(instanceMatrix) * normal;
          #else
            vF3dWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
            vec3 f3dN = mat3(modelMatrix) * normal;
          #endif
          vF3dNormal = dot(f3dN, f3dN) > 0.0 ? normalize(f3dN) : vec3(0.0, 1.0, 0.0);`,
        );
        shader.fragmentShader = FOG_SHADOW_FRAGMENT_PARS + shader.fragmentShader.replace(
          "#include <clipping_planes_fragment>",
          "#include <clipping_planes_fragment>\n  if (f3dFogOn > 0.5 && f3dFogCaster() < 0.04) discard;",
        );
      };
      depth.customProgramCacheKey = () => "f3d-fog-shadow";
      this._fogDepth.set(key, depth);
      if (key) {
        const drop = () => {
          src.removeEventListener("dispose", drop);
          if (this._fogDepth.get(key) === depth) this._fogDepth.delete(key);
          depth.dispose();
        };
        src.addEventListener("dispose", drop);
      }
    }
    mesh.customDepthMaterial = depth;
  }

  /* ---------------------------------------------------------------------------------------- */
  /* Scene building                                                                           */
  /* ---------------------------------------------------------------------------------------- */

  /** Full (re)build from a model. The view is not settled until the whole build is done. */
  load(model) {
    return this._loading(this._build(model));
  }

  async _build(model) {
    this.clear();
    this.model = model;
    this.grid = model.grid.cols !== undefined ? model.grid : makeGrid(model.grid);
    this.heights = normalizeHeightMap(model.heights, this.grid.cols, this.grid.rows);
    // Foundry's default scene colour is a light grey: darken it so the 3D "sky" stays unobtrusive.
    this.scene.background = this._sky ? new THREE.Color(this._sky) : new THREE.Color(model.backgroundColor ?? "#1b1b1f").multiplyScalar(0.08);
    const g = this.grid;

    // Fog texture sized to the grid.
    const fogData = new Uint8Array(g.cols * g.rows).fill(this.options.startHidden ? 0 : 255);
    const fogTex = new THREE.DataTexture(fogData, g.cols, g.rows, THREE.RedFormat, THREE.UnsignedByteType);
    fogTex.magFilter = THREE.LinearFilter;
    fogTex.minFilter = THREE.LinearFilter;
    fogTex.needsUpdate = true;
    this.fogUniforms.f3dFogMap.value?.dispose();
    this.fogUniforms.f3dFogMap.value = fogTex;
    this._ensureLightTextures(g.cols, g.rows);
    this.fogUniforms.f3dLightOn.value = 0;
    this.lightMapOn = false;
    const min = canvasToWorld(g, g.sceneX, g.sceneY);
    this.fogUniforms.f3dFogMin.value.set(min.x, min.z);
    this.fogUniforms.f3dFogSize.value.set(g.cols, g.rows);
    this.fogUniforms.f3dFogOn.value = this.options.startHidden ? 1 : 0;

    // Padding ground (outside the scene rect), slightly below 0 to avoid z-fighting.
    const pad = new THREE.Mesh(
      new THREE.PlaneGeometry(g.width / g.size, g.height / g.size),
      this._fogged(new THREE.MeshLambertMaterial({ color: new THREE.Color(model.backgroundColor ?? "#1b1b1f").multiplyScalar(0.8) })),
    );
    pad.rotation.x = -Math.PI / 2;
    const padCenter = canvasToWorld(g, g.width / 2, g.height / 2);
    pad.position.set(padCenter.x, -0.02, padCenter.z);
    this.padMesh = pad;
    this.world.add(pad);

    this.bgTexture = model.background?.src ? await this.loadTexture(model.background.src).catch((e) => {
      console.warn("foundry-3d-view | background failed to load", e);
      return null;
    }) : null;
    if (this._disposed) return;
    const bgr = model.background ?? { x: g.sceneX, y: g.sceneY, width: g.sceneWidth, height: g.sceneHeight };
    const bgMin = canvasToWorld(g, bgr.x, bgr.y);
    this.wallUniforms.f3dMapMin.value.set(bgMin.x, bgMin.z);
    this.wallUniforms.f3dMapSize.value.set(bgr.width / g.size, bgr.height / g.size);
    this.terrainMaterials = [
      this._fogged(new THREE.MeshLambertMaterial({ map: this.bgTexture, color: this.bgTexture ? 0xffffff : 0x556b2f })),
      this._fogged(new THREE.MeshLambertMaterial({ map: this.bgTexture, color: this.bgTexture ? 0x9a9a9a : 0x3b4a20 })),
    ];
    this._buildTerrain();
    if (this.options.floorTexture) await this.setFloorTexture(this.options.floorTexture);
    if (this._disposed) return;
    await this._buildLevelFloors(model.levels ?? []);

    for (const w of model.walls ?? []) this.upsertWall(w);
    await Promise.all([
      ...(model.tokens ?? []).map((t) => this.upsertToken(t, { snap: true })),
      ...(model.tiles ?? []).map((t) => this.upsertTile(t)),
    ]);
    this.setLights(model.lights ?? [], model.darkness ?? 0);
    // v14: show the viewed level and the ones below it (Foundry redraws on level change).
    this.setLevelCutoff(Number.isInteger(model.viewedLevelIndex) ? model.viewedLevelIndex : Infinity);
    if (this.options.cameraMode === "tactics") this.setCameraMode("tactics");
    this.resetCamera();
  }

  clear() {
    this.overlays?.reset();
    for (const id of [...this.walls.keys()]) this.removeWall(id);
    this.allWalls.clear();
    for (const b of this.wallBatches.values()) {
      b.mesh.removeFromParent();
      b.mesh.dispose();
    }
    this.wallBatches.clear();
    for (const [key, m] of this.wallMaterials) {
      if (key !== "map") m.map?.dispose?.(); // "map" shares the background texture; others are clones
      (m.userData.f3dNormal ?? m.normalMap)?.dispose?.();
      m.dispose();
    }
    this.wallMaterials.clear();
    for (const id of [...this.tokens.keys()]) this.removeToken(id);
    for (const id of [...this.tiles.keys()]) this.removeTile(id);
    for (const f of this.levelFloors) {
      f.mesh.removeFromParent();
      f.mesh.material.dispose();
    }
    this.levelFloors = [];
    for (const obj of [this.terrainMesh, this.gridLines, this.padMesh, this.hoverLine, this.rulerLine]) {
      if (!obj) continue;
      obj.removeFromParent();
      obj.geometry?.dispose();
    }
    this.padMesh?.material?.dispose();
    this.terrainMesh = this.gridLines = this.padMesh = this.hoverLine = this.rulerLine = null;
    this.terrainMaterials?.forEach((m) => m.dispose());
    this._floorTexture?.dispose();
    this._floorNormal?.dispose();
    this._floorTexture = this._floorNormal = null;
  }

  /* ---------------------------------------------------------------------------------------- */
  /* Combat & HUD helpers                                                                     */
  /* ---------------------------------------------------------------------------------------- */

  /** Smoothly move the camera so it looks at a canvas point (keeps angle and zoom). */
  panToCanvasPoint(px, py) {
    if (!this.grid) return;
    const w = canvasToWorld(this.grid, px, py);
    this._pan = new THREE.Vector3(w.x, this.controls.target.y, w.z);
  }

  /* ---------------------------------------------------------------------------------------- */
  /* Fire Emblem-style movement overlays                                                      */
  /* ---------------------------------------------------------------------------------------- */

  _cellWorld(col, row, lift = 0.03) {
    const g = this.grid;
    const w = canvasToWorld(g, g.sceneX + (col + 0.5) * g.size, g.sceneY + (row + 0.5) * g.size);
    return new THREE.Vector3(w.x, unitsToWorldY(g, getHeight(this.heights, col, row)) + lift, w.z);
  }

  _rangeMesh(color, opacity) {
    const n = this.grid.cols * this.grid.rows;
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide });
    const mesh = new THREE.InstancedMesh(this.planeGeometry, mat, n);
    mesh.count = 0;
    mesh.renderOrder = 5;
    mesh.frustumCulled = false;
    this.overlayGroup.add(mesh);
    return mesh;
  }

  /**
   * Blue squares the selected unit can reach and red squares it can attack.
   * @param {Iterable<number>} move    cell keys (row * cols + col)
   * @param {Iterable<number>} attack  cell keys
   */
  showMoveRange(move, attack = []) {
    if (!this.grid) return;
    this.moveMesh ??= this._rangeMesh(0x2f6bff, 0.42);
    this.attackMesh ??= this._rangeMesh(0xff3434, 0.38);
    const fill = (mesh, keys) => {
      let i = 0;
      for (const k of keys) {
        const c = k % this.grid.cols, r = Math.floor(k / this.grid.cols);
        _m.compose(this._cellWorld(c, r, 0.025), _q.identity(), _s.set(0.94, 1, 0.94));
        mesh.setMatrixAt(i++, _m);
      }
      mesh.count = i;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.visible = i > 0;
    };
    fill(this.moveMesh, move);
    fill(this.attackMesh, attack);
    this.moveRangeKeys = new Set(move);
  }

  clearMoveRange() {
    if (this.moveMesh) this.moveMesh.visible = false;
    if (this.attackMesh) this.attackMesh.visible = false;
    this.moveRangeKeys = null;
    this.showPath(null);
  }

  /** Yellow arrow along a path of squares ({col,row} list, start first); null hides it. */
  showPath(cells) {
    if (this.pathMesh) {
      this.pathMesh.removeFromParent();
      this.pathMesh.geometry.dispose();
      this.pathMesh = null;
    }
    if (!cells || cells.length < 2 || !this.grid) return;
    const pts = cells.map((c) => this._cellWorld(c.col, c.row, 0.08));
    const half = 0.11, head = 0.3, headLen = 0.42;
    const pos = [];
    const quad = (a, b, c, d) => pos.push(...a, ...b, ...c, ...a, ...c, ...d);
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1].clone();
      const dir = b.clone().sub(a);
      dir.y = 0;
      const len = dir.length();
      dir.normalize();
      const n = new THREE.Vector3(-dir.z, 0, dir.x).multiplyScalar(half);
      const last = i === pts.length - 2;
      if (last) b.sub(dir.clone().multiplyScalar(Math.min(headLen, len * 0.8)));
      const a0 = i === 0 ? a : a.clone().sub(dir.clone().multiplyScalar(half)); // overlap joints
      quad(a0.clone().add(n).toArray(), a0.clone().sub(n).toArray(), b.clone().sub(n).toArray(), b.clone().add(n).toArray());
      if (last) {
        const tip = pts[i + 1];
        const hn = n.clone().normalize().multiplyScalar(head);
        pos.push(...b.clone().add(hn).toArray(), ...b.clone().sub(hn).toArray(), ...tip.toArray());
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    const mat = new THREE.MeshBasicMaterial({ color: 0xffd23f, transparent: true, opacity: 0.95, depthTest: false, side: THREE.DoubleSide });
    this.pathMesh = new THREE.Mesh(geo, mat);
    this.pathMesh.renderOrder = 9;
    this.overlayGroup.add(this.pathMesh);
  }

  /** Grid cursor (pulsing square frame), or null to hide. */
  setCursor(cell) {
    if (!this.cursorMesh) {
      const shape = new THREE.Shape([new THREE.Vector2(-0.5, -0.5), new THREE.Vector2(0.5, -0.5), new THREE.Vector2(0.5, 0.5), new THREE.Vector2(-0.5, 0.5)]);
      shape.holes.push(new THREE.Path([new THREE.Vector2(-0.41, -0.41), new THREE.Vector2(-0.41, 0.41), new THREE.Vector2(0.41, 0.41), new THREE.Vector2(0.41, -0.41)]));
      const geo = new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2);
      this.cursorMesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xfff1b0, transparent: true, opacity: 0.95, depthTest: false, side: THREE.DoubleSide }));
      this.cursorMesh.renderOrder = 10;
      this.overlayGroup.add(this.cursorMesh);
    }
    this.cursorCell = cell ?? null;
    this.cursorMesh.visible = !!cell;
    if (cell) this.cursorMesh.position.copy(this._cellWorld(cell.col, cell.row, 0.1));
  }

  /* ---------------------------------------------------------------------------------------- */
  /* Mirrored canvas effects (combat animations)                                              */
  /* ---------------------------------------------------------------------------------------- */

  /**
   * Show an effect in 3D. `source` is the element the 2D effect plays (video, image or canvas),
   * so the 3D copy stays in sync with it.
   */
  addEffect(id, source) {
    this.removeEffect(id);
    let texture;
    if (source instanceof HTMLVideoElement) texture = new THREE.VideoTexture(source);
    else if (source instanceof HTMLCanvasElement) texture = new THREE.CanvasTexture(source);
    else texture = new THREE.Texture(source);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.needsUpdate = true;
    const mat = new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(this.planeGeometry, mat);
    mesh.renderOrder = 6;
    mesh.visible = false;
    this.overlayGroup.add(mesh);
    this.effects.set(id, { mesh, texture, source });
    return true;
  }

  /**
   * Place an effect: canvas centre, size (px), rotation (radians, clockwise on screen), opacity,
   * optional texture frame (for sprite sheets) and elevation (units).
   */
  updateEffect(id, { x, y, width, height, rotation = 0, alpha = 1, visible = true, frame = null, elevation = 0 }) {
    const fx = this.effects.get(id);
    if (!fx || !this.grid) return;
    const g = this.grid;
    const w = canvasToWorld(g, x, y);
    const ground = Math.max(this.terrainYAt(x, y), unitsToWorldY(g, elevation));
    fx.mesh.position.set(w.x, ground + 0.35, w.z);
    fx.mesh.rotation.set(0, -rotation, 0);
    fx.mesh.scale.set(Math.max(0.01, width / g.size), 1, Math.max(0.01, height / g.size));
    fx.mesh.material.opacity = alpha;
    fx.mesh.visible = visible && alpha > 0.01;
    if (frame) {
      fx.texture.repeat.set(frame.w, frame.h);
      fx.texture.offset.set(frame.x, 1 - frame.y - frame.h);
    }
    if (!(fx.source instanceof HTMLVideoElement)) fx.texture.needsUpdate = fx.source instanceof HTMLCanvasElement;
  }

  removeEffect(id) {
    const fx = this.effects.get(id);
    if (!fx) return;
    fx.mesh.removeFromParent();
    fx.mesh.material.dispose();
    fx.texture.dispose();
    this.effects.delete(id);
  }

  /* ---------------------------------------------------------------------------------------- */
  /* Tiles                                                                                    */
  /* ---------------------------------------------------------------------------------------- */

  async upsertTile(t) {
    const existing = this.tiles.get(t.id);
    if (existing) this.removeTile(t.id);
    if (t.model && !(t.hidden && !this.options.isGM) && t.width > 0 && t.height > 0) return this._upsertModelTile(t);
    if (!t.src || (t.hidden && !this.options.isGM) || t.width <= 0 || t.height <= 0) return;
    const g = this.grid;
    const overhead = isOverheadTile(t, this.model?.foregroundElevation);
    const li = t.levelIndex ?? 0;
    const levelY = li > 0 && this.model?.levels?.[li] ? levelFloorY(this.model.levels[li], g) : null;
    const ground = levelY ?? unitsToWorldY(g, maxHeightUnderRect(this.heights, g, t.x, t.y, t.width, t.height));
    const p = tilePlacement(t, g, { floorY: ground, roofY: ground + this.options.wallHeight, overhead });
    const mat = this._fogged(new THREE.MeshLambertMaterial({
      transparent: true, alphaTest: 0.02, side: THREE.DoubleSide, depthWrite: !overhead,
      opacity: t.alpha * (t.hidden ? 0.5 : 1),
    }), overhead ? "strict" : false);
    const mesh = new THREE.Mesh(this.planeGeometry, mat);
    mesh.receiveShadow = !overhead; // floor art takes shadows; roofs neither cast nor take them
    mesh.scale.set(p.width * (p.mirrorX ? -1 : 1), 1, p.depth * (p.mirrorY ? -1 : 1));
    const group = new THREE.Group();
    group.position.set(p.cx, p.y, p.cz);
    group.rotation.y = p.angle;
    group.add(mesh);
    mesh.renderOrder = overhead ? 2 : 1;
    this.tileGroup.add(group);
    const entry = { data: t, group, mesh, overhead, baseOpacity: mat.opacity, levelHidden: !this._levelVisible(li) };
    this.tiles.set(t.id, entry);
    try {
      const tex = await this.loadTexture(t.src);
      if (this.tiles.get(t.id) !== entry) return;
      mat.map = tex;
      mat.needsUpdate = true;
    } catch (e) {
      console.warn("foundry-3d-view | tile texture failed", t.src, e);
    }
  }

  /** A tile drawn as a 3D model filling its footprint (rotation and mirroring follow the tile). */
  async _upsertModelTile(t) {
    const g = this.grid;
    const li = t.levelIndex ?? 0;
    const levelY = li > 0 && this.model?.levels?.[li] ? levelFloorY(this.model.levels[li], g) : null;
    const ground = levelY ?? unitsToWorldY(g, maxHeightUnderRect(this.heights, g, t.x, t.y, t.width, t.height));
    const p = tilePlacement(t, g, { floorY: ground, overhead: false });
    const group = new THREE.Group();
    group.position.set(p.cx, ground, p.cz);
    group.rotation.y = p.angle;
    group.scale.set(p.width * (p.mirrorX ? -1 : 1), ((p.width + p.depth) / 2) * (t.modelHeight || 1), p.depth * (p.mirrorY ? -1 : 1));
    this.tileGroup.add(group);
    const entry = { data: t, group, mesh: null, isModel: true, overhead: false, baseOpacity: 1, levelHidden: !this._levelVisible(li) };
    this.tiles.set(t.id, entry);
    let model = null;
    try {
      if (isCustomModel(t.model)) {
        let url = t.model;
        try {
          url = this.options.resolveSrc(t.model) ?? t.model;
        } catch {
          /* raw path */
        }
        this._modelCache ??= new Map();
        if (!this._modelCache.has(url)) this._modelCache.set(url, loadCustomModel(url));
        model = (await this._modelCache.get(url)).clone(true);
      } else {
        model = createBuiltinModel(t.model);
      }
    } catch (e) {
      console.warn("foundry-3d-view | 3D model failed", t.model, e);
    }
    if (this.tiles.get(t.id) !== entry || !model) return;
    // Fog/light-aware copies of the model's materials; picking ignores props.
    model.traverse((o) => {
      if (!o.isMesh) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      const fogged = mats.map((m) => this._fogged(m.clone(), "dilate"));
      o.material = Array.isArray(o.material) ? fogged : fogged[0];
    });
    model.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = o.receiveShadow = true;
      this._fogShadow(o, true);
    });
    group.add(model);
    entry.mesh = model;
    if (this._tileBox?.userData.tileId === t.id) this.highlightTile(t.id); // keep the selection outline
  }

  /** The 3D prop (model tile) under the pointer, or null. */
  pickTile(clientX, clientY) {
    const targets = [];
    for (const [, e] of this.tiles) if (e.isModel && e.group.visible && e.mesh) targets.push(e.group);
    if (!targets.length) return null;
    this._ray(clientX, clientY);
    const hit = this.raycaster.intersectObjects(targets, true)[0];
    if (!hit) return null;
    for (let o = hit.object; o; o = o.parent) {
      for (const [id, e] of this.tiles) if (e.group === o) return id;
    }
    return null;
  }

  /** Outline a selected 3D prop (null clears it). */
  highlightTile(id) {
    if (this._tileBox) {
      this._tileBox.removeFromParent();
      this._tileBox.geometry.dispose();
      this._tileBox = null;
    }
    const e = id ? this.tiles.get(id) : null;
    if (!e?.group) return;
    this._tileBox = new THREE.BoxHelper(e.group, 0xffd34d);
    this._tileBox.material.depthTest = false;
    this._tileBox.renderOrder = 10;
    this._tileBox.userData.tileId = id;
    this.scene.add(this._tileBox);
  }

  removeTile(id) {
    const e = this.tiles.get(id);
    if (!e) return;
    e.group.removeFromParent();
    if (e.isModel) {
      // Materials are per-tile copies; geometry of custom models is shared with the cache.
      e.mesh?.traverse((o) => o.isMesh && [].concat(o.material).forEach((m) => m.dispose()));
      this.tiles.delete(id);
      return;
    }
    e.mesh.material.dispose();
    this.tiles.delete(id);
  }

  setShowRoofs(on) {
    this.options.showRoofs = !!on;
  }

  /** Canvas points (e.g. the user's tokens); roofs covering any of them fade out. */
  setRoofFocus(points) {
    this.roofFocus = points ?? [];
  }

  /* ---------------------------------------------------------------------------------------- */
  /* Textures                                                                                 */
  /* ---------------------------------------------------------------------------------------- */

  /** @param {string|HTMLCanvasElement|HTMLImageElement} src */
  loadTexture(src) {
    if (typeof src !== "string") {
      if (this.textureCache.has(src)) return this.textureCache.get(src);
      const tex = src instanceof HTMLCanvasElement ? new THREE.CanvasTexture(src) : new THREE.Texture(src);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
      tex.needsUpdate = true;
      const p = Promise.resolve(tex);
      this.textureCache.set(src, p);
      return p;
    }
    if (this.textureCache.has(src)) return this.textureCache.get(src);
    if (isLibrarySrc(src)) {
      // Built-in library texture (a picture file or drawn in code), with its normal map kept aside.
      const lp = loadLibraryTexture(src).then((drawn) => {
        if (!drawn) throw new Error(`library texture unavailable: ${src}`);
        const tex = new THREE.CanvasTexture(drawn.color);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
        if (drawn.normal) {
          const n = new THREE.CanvasTexture(drawn.normal);
          n.colorSpace = THREE.NoColorSpace;
          this.libraryNormals.set(src, n);
        }
        return tex;
      });
      this.textureCache.set(src, lp);
      lp.catch(() => this.textureCache.delete(src));
      return this._loading(lp);
    }
    const p = /\.(webm|mp4|m4v|ogv)(\?|$)/i.test(src) ? this._loadVideoTexture(src) : new THREE.TextureLoader().loadAsync(src);
    const done = p.then((tex) => {
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
      return tex;
    });
    this.textureCache.set(src, done);
    done.catch(() => this.textureCache.delete(src));
    return this._loading(done);
  }

  /** Frames a second over the last second or so; null until a second has been drawn. */
  get fps() {
    return this._fpsCounter.value;
  }

  /** Count something that is still loading, a texture or the whole scene (see `settled`). */
  _loading(promise) {
    this._loads = (this._loads ?? 0) + 1;
    const done = () => {
      this._loads--;
    };
    promise.then(done, done);
    return promise;
  }

  /**
   * True when nothing is loading or still moving: textures are in, the camera has stopped, tokens
   * stand where they should, doors and walls have finished swinging and sinking. Ambient motion
   * (weather, flicker, animated sprites) does not count. For tests and screenshots, which should
   * look at the scene only once it is at rest.
   */
  get settled() {
    if (this._loads > 0 || this._rotAnim || this._pan || this._wallsMoving) return false;
    for (const [, t] of this.tokens) {
      if (t.queue?.length || t.hop) return false;
      const p = t.group.position;
      if (Math.abs(p.x - t.target.x) > 0.01 || Math.abs(p.z - t.target.z) > 0.01 || Math.abs(p.y - t.target.y) > 0.01) return false;
    }
    return true;
  }

  _loadVideoTexture(src) {
    return new Promise((resolve, reject) => {
      const video = document.createElement("video");
      video.src = src;
      video.loop = true;
      video.muted = true;
      video.playsInline = true;
      video.crossOrigin = "anonymous";
      video.addEventListener("loadeddata", () => {
        video.play().catch(() => {});
        resolve(new THREE.VideoTexture(video));
      }, { once: true });
      video.addEventListener("error", () => reject(new Error(`video failed: ${src}`)), { once: true });
    });
  }

  /* ---------------------------------------------------------------------------------------- */
  /* Camera                                                                                   */
  /* ---------------------------------------------------------------------------------------- */

  /** Current camera yaw (atan2(x, z) of the camera offset from the target). */
  cameraYaw() {
    const o = this.camera.position.clone().sub(this.controls.target);
    return Math.atan2(o.x, o.z);
  }

  /** Polar angle used by the tactics camera (from straight up). */
  _tacticsPolar() {
    return this.topDown ? 0 : THREE.MathUtils.degToRad(90 - (this.options.tacticsElevation || 30));
  }

  /** Put the active camera at `dist` from the target with the given polar/azimuth. */
  _placeCamera(polar, azimuth, dist) {
    const t = this.controls.target;
    this.camera.position.set(
      t.x + dist * Math.sin(polar) * Math.sin(azimuth),
      t.y + dist * Math.cos(polar) + (polar === 0 ? 0 : 0),
      t.z + dist * Math.sin(polar) * Math.cos(azimuth) + (polar === 0 ? 1e-3 : 0),
    );
  }

  /**
   * "free": perspective orbit camera. "tactics": orthographic camera at a fixed elevation on a
   * diagonal, rotated in 90° steps (Final Fantasy Tactics style). Zoom and pan work in both.
   */
  setCameraMode(mode) {
    mode = mode === "tactics" ? "tactics" : "free";
    if (mode === this.cameraMode && this.camera === (mode === "tactics" ? this.orthoCamera : this.perspCamera)) return;
    const yaw = this.cameraYaw();
    const dist = this.camera.position.distanceTo(this.controls.target);
    this.cameraMode = mode;
    this.options.cameraMode = mode;
    this._rotAnim = null;
    if (mode === "tactics") {
      this.camera = this.orthoCamera;
      this.controls.object = this.orthoCamera;
      // Keep roughly the same framing: visible height ≈ what the perspective camera showed.
      this.orthoCamera.zoom = THREE.MathUtils.clamp(this.orthoHeight / Math.max(4, dist * 0.7), 0.15, 6);
      this.orthoCamera.updateProjectionMatrix();
      const polar = this._tacticsPolar();
      this._placeCamera(polar, snapTacticsYaw(yaw), 200);
      this.controls.minPolarAngle = this.controls.maxPolarAngle = polar;
      this.controls.enableRotate = false;
      this.controls.minZoom = 0.1;
      this.controls.maxZoom = 8;
      // Tactics: any drag pans (no free rotation that would break the diagonal); Q/E rotate.
      this.controls.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.PAN };
    } else {
      this.camera = this.perspCamera;
      this.controls.object = this.perspCamera;
      this.controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.PAN };
      const d = Math.max(6, this.orthoHeight / Math.max(0.1, this.orthoCamera.zoom) / 0.7);
      this.controls.minPolarAngle = 0;
      this.controls.maxPolarAngle = THREE.MathUtils.degToRad(85);
      this.controls.enableRotate = !this.topDown;
      this._placeCamera(this.topDown ? 0 : THREE.MathUtils.degToRad(55), yaw, d);
      if (this.topDown) this._applyTopDown();
    }
    this.controls.update();
  }

  /** Look at the scene (or a canvas point) from a classic tactics angle. */
  resetCamera(focus = null) {
    const g = this.grid;
    if (!g) return;
    const target = focus ? canvasToWorld(g, focus.x, focus.y) : { x: 0, z: 0 };
    const span = focus ? 10 : Math.max(g.cols, g.rows);
    const dist = Math.max(6, span * 0.95);
    this.controls.target.set(target.x, 0, target.z);
    this.controls.maxDistance = Math.max(g.cols, g.rows) * 3;
    if (this.cameraMode === "tactics") {
      this.orthoCamera.zoom = THREE.MathUtils.clamp(this.orthoHeight / Math.max(4, span * 0.75), 0.1, 8);
      this.orthoCamera.updateProjectionMatrix();
      this._placeCamera(this._tacticsPolar(), snapTacticsYaw(this.cameraYaw()), 200);
    } else {
      this._placeCamera(THREE.MathUtils.degToRad(55), THREE.MathUtils.degToRad(35), dist);
      if (this.topDown) this._applyTopDown();
    }
    this.controls.update();
  }

  /** Move the orbit target to a canvas point, keeping the current angle. */
  focusCanvasPoint(px, py) {
    const w = canvasToWorld(this.grid, px, py);
    const offset = this.camera.position.clone().sub(this.controls.target);
    this.controls.target.set(w.x, this.controls.target.y, w.z);
    this.camera.position.copy(this.controls.target).add(offset);
    this.controls.update();
  }

  setTopDown(on) {
    on = !!on;
    if (on === this.topDown) return;
    this.topDown = on;
    if (this.cameraMode === "tactics") {
      const polar = this._tacticsPolar();
      this._placeCamera(polar, on ? 0 : snapTacticsYaw(this._savedTacticsYaw ?? Math.PI / 4), 200);
      if (on) this._savedTacticsYaw = this.cameraYaw();
      this.controls.minPolarAngle = this.controls.maxPolarAngle = polar;
      this.controls.update();
      return;
    }
    if (on) {
      this._saved = { offset: this.camera.position.clone().sub(this.controls.target) };
      this._applyTopDown();
    } else {
      this.controls.minPolarAngle = 0;
      this.controls.maxPolarAngle = THREE.MathUtils.degToRad(85);
      this.controls.enableRotate = true;
      const offset = this._saved?.offset ?? new THREE.Vector3(5, 7, 5);
      this.camera.position.copy(this.controls.target).add(offset);
    }
    this.controls.update();
  }

  _applyTopDown() {
    const dist = this.camera.position.distanceTo(this.controls.target);
    this.camera.position.set(this.controls.target.x, this.controls.target.y + dist, this.controls.target.z + 1e-3);
    this.controls.minPolarAngle = 0;
    this.controls.maxPolarAngle = 0;
    this.controls.enableRotate = false;
  }

  /**
   * Rotate the camera around the target by `deg` degrees. Animated by default; in tactics mode the
   * end angle snaps to a diagonal.
   */
  rotateBy(deg, { animate = true } = {}) {
    const rad = THREE.MathUtils.degToRad(deg);
    if (!animate) {
      this._rotateCamera(rad);
      if (this.cameraMode === "tactics" && !this.topDown) this._snapTactics();
      this.controls.update();
      return;
    }
    const pending = this._rotAnim?.left ?? 0;
    this._rotAnim = { left: pending + rad };
  }

  _rotateCamera(rad) {
    const offset = this.camera.position.clone().sub(this.controls.target);
    offset.applyAxisAngle(_up, rad);
    this.camera.position.copy(this.controls.target).add(offset);
  }

  _snapTactics() {
    const dist = this.camera.position.distanceTo(this.controls.target);
    this._placeCamera(this._tacticsPolar(), snapTacticsYaw(this.cameraYaw()), dist);
  }

  /* ---------------------------------------------------------------------------------------- */
  /* Picking                                                                                  */
  /* ---------------------------------------------------------------------------------------- */

  _ray(clientX, clientY) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.camera.updateMatrixWorld();
    this.world.updateMatrixWorld();
    this.raycaster.setFromCamera(ndc, this.camera);
  }

  _cellFromHit(hit) {
    // Nudge against the face normal so clicks on a side face pick the raised cell.
    const p = hit.point.clone();
    if (hit.face) p.addScaledVector(hit.face.normal, -0.01);
    return worldToCell(this.grid, p.x, p.z);
  }

  /** Grid cell under a client (screen) point, or null. */
  pickCell(clientX, clientY) {
    if (!this.terrainMesh) return null;
    this._ray(clientX, clientY);
    const targets = [this.terrainMesh, ...this.levelFloors.filter((f) => f.mesh.visible).map((f) => f.mesh)];
    // Upper floors are mostly transparent images: only their opaque parts catch the pointer.
    const hit = this.raycaster.intersectObjects(targets, false).find((h) => h.object.name !== "levelFloor" || this._opaqueAt(h));
    return hit ? this._cellFromHit(hit) : null;
  }

  /**
   * What is under the pointer: a visible token, a door, or a terrain cell (in that priority for
   * the nearest hit). Plain walls block picking of what is behind them. A cell comes with the
   * exact canvas point that was hit (x, y).
   * @returns {{type:"token",id:string}|{type:"door",id:string}|{type:"cell",col:number,row:number,x:number,y:number}|null}
   */
  pick(clientX, clientY) {
    if (!this.terrainMesh) return null;
    this._ray(clientX, clientY);
    const targets = [this.terrainMesh, ...this.levelFloors.filter((f) => f.mesh.visible).map((f) => f.mesh)];
    for (const [, t] of this.tokens) {
      if (!t.group.visible) continue;
      targets.push(t.character?.hit ?? t.card);
      t.base?.traverse((o) => o.isMesh && o.visible && targets.push(o));
    }
    for (const b of this.wallBatches.values()) if (b.mesh.count) targets.push(b.mesh);
    for (const [, w] of this.walls) {
      if (w.instanced || !w.object.visible) continue;
      if (w.door) targets.push(w.mesh);
      else w.object.traverse((o) => o.isMesh && targets.push(o));
    }
    const hits = this.raycaster.intersectObjects(targets, false);
    for (const hit of hits) {
      const ud = hit.object.userData;
      if (ud.tokenId) {
        // Ignore clicks on transparent parts of the card.
        if (hit.object === this.tokens.get(ud.tokenId)?.card && !this._opaqueAt(hit)) continue;
        return { type: "token", id: ud.tokenId };
      }
      if (ud.wallId) return ud.isDoor ? { type: "door", id: ud.wallId } : null;
      if (ud.isWallBatch) return null; // a plain wall blocks the click
      if (hit.object.name === "levelFloor" && !this._opaqueAt(hit)) continue;
      const cell = this._cellFromHit(hit);
      return cell ? { type: "cell", ...cell, ...worldToCanvas(this.grid, hit.point.x, hit.point.z) } : null;
    }
    return null;
  }

  /** Alpha test for a hit on a textured plane (falls back to "opaque" if the image is unreadable). */
  _opaqueAt(hit) {
    const img = hit.object.material.map?.image;
    if (!img || !hit.uv) return true;
    try {
      this._alphaCache ??= new WeakMap();
      let ctx = this._alphaCache.get(img);
      const w = img.videoWidth || img.width, h = img.videoHeight || img.height;
      if (!ctx) {
        // Downscale big images: alpha picking does not need full resolution.
        const k = Math.min(1, 512 / Math.max(w, h));
        const cv = document.createElement("canvas");
        cv.width = Math.max(1, Math.round(w * k));
        cv.height = Math.max(1, Math.round(h * k));
        ctx = cv.getContext("2d", { willReadFrequently: true });
        ctx.drawImage(img, 0, 0, cv.width, cv.height);
        this._alphaCache.set(img, ctx);
      }
      const cw = ctx.canvas.width, ch = ctx.canvas.height;
      const x = Math.min(cw - 1, Math.max(0, Math.floor(hit.uv.x * cw)));
      const y = Math.min(ch - 1, Math.max(0, Math.floor((1 - hit.uv.y) * ch)));
      return ctx.getImageData(x, y, 1, 1).data[3] > 20;
    } catch {
      return true; // tainted canvas (cross-origin image): accept the hit
    }
  }

  /** Outline a cell (hover); pass null to hide. */
  highlightCell(cell) {
    if (!cell) {
      if (this.hoverLine) this.hoverLine.visible = false;
      return;
    }
    const g = this.grid;
    const r = cellRect(g, cell.col, cell.row);
    const a = canvasToWorld(g, r.x, r.y);
    const b = canvasToWorld(g, r.x + r.width, r.y + r.height);
    const h = unitsToWorldY(g, getHeight(this.heights, cell.col, cell.row)) + 0.02;
    const pts = [a.x, h, a.z, b.x, h, a.z, b.x, h, b.z, a.x, h, b.z];
    if (!this.hoverLine) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(12), 3));
      this.hoverLine = new THREE.LineLoop(geo, this.materials.hover);
      this.overlayGroup.add(this.hoverLine);
    }
    this.hoverLine.geometry.attributes.position.array.set(pts);
    this.hoverLine.geometry.attributes.position.needsUpdate = true;
    this.hoverLine.geometry.computeBoundingSphere();
    this.hoverLine.visible = true;
  }

  /**
   * Draw a ruler through cell centres (on top of the terrain) with a label at the end.
   * @param {{col:number,row:number}[]|null} cells  null hides it
   * @param {string} [label]
   */
  showRuler(cells, label = "", { line = true } = {}) {
    if (!cells || cells.length < 2) {
      if (this.rulerLine) this.rulerLine.visible = false;
      this.rulerLabel.style.display = "none";
      this._rulerEnd = null;
      return;
    }
    const g = this.grid;
    const pts = [];
    for (const c of cells) {
      const p = cellCenter(g, c.col, c.row);
      const w = canvasToWorld(g, p.x, p.y);
      pts.push(new THREE.Vector3(w.x, unitsToWorldY(g, getHeight(this.heights, c.col, c.row)) + 0.12, w.z));
    }
    if (this.rulerLine) {
      this.rulerLine.geometry.dispose();
      this.rulerLine.geometry = new THREE.BufferGeometry().setFromPoints(pts);
    } else {
      this.rulerLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), this.materials.ruler);
      this.rulerLine.renderOrder = 10;
      this.overlayGroup.add(this.rulerLine);
    }
    this.rulerLine.visible = line;
    this._rulerEnd = pts[pts.length - 1].clone().add(new THREE.Vector3(0, 0.35, 0));
    this.rulerLabel.textContent = label;
    this.rulerLabel.style.display = label ? "block" : "none";
  }

  /* ---------------------------------------------------------------------------------------- */
  /* Loop                                                                                     */
  /* ---------------------------------------------------------------------------------------- */

  resize() {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.perspCamera.aspect = w / h;
    this.perspCamera.updateProjectionMatrix();
    const oh = this.orthoHeight / 2;
    Object.assign(this.orthoCamera, { left: -oh * (w / h), right: oh * (w / h), top: oh, bottom: -oh });
    this.orthoCamera.updateProjectionMatrix();
  }

  _loop(now) {
    const rawDt = Math.max(0, (now - this._last) / 1000);
    const dt = Math.min(0.1, rawDt);
    this._last = now;
    this._clock = (this._clock ?? 0) + rawDt; // real elapsed time (dt is capped for animations)
    this.frame = (this.frame ?? 0) + 1; // frames drawn so far
    this._updateShadows();
    this._fpsCounter.tick(rawDt);
    const lowFps = this._fps.sample(rawDt, globalThis.document?.hidden === true);
    if (lowFps !== null) this.options.onLowFps?.(lowFps);
    if (this._rotAnim) {
      const step = Math.sign(this._rotAnim.left) * Math.min(Math.abs(this._rotAnim.left), dt * Math.PI * 1.6);
      this._rotateCamera(step);
      this._rotAnim.left -= step;
      if (Math.abs(this._rotAnim.left) < 1e-4) {
        this._rotAnim = null;
        if (this.cameraMode === "tactics" && !this.topDown) this._snapTactics();
      }
    }
    if (this._pan) {
      // Smooth camera pan (combat turns): move target and camera together.
      // Time-based (not frame-based) so it arrives on time even at low frame rates.
      const step = 1 - Math.exp(-Math.min(rawDt, 1) * 6);
      const d = this._pan.clone().sub(this.controls.target).multiplyScalar(step);
      this.controls.target.add(d);
      this.camera.position.add(d);
      if (this._pan.distanceTo(this.controls.target) < 0.02) {
        this.controls.target.copy(this._pan);
        this._pan = null;
      }
    }
    this.controls.update();
    const k = 1 - Math.exp(-dt * 14);
    const target = this.controls.target;
    const cam = this.camera.position;
    this._time = (this._time ?? 0) + dt;
    if (this.options.lightFlicker !== false && this.quality.flicker) {
      for (const pl of this.lightPool) {
        if (pl.userData.anim && pl.userData.base) pl.intensity = pl.userData.base * flickerFactor(pl.userData.anim, this._time, pl.userData.seed);
      }
    }
    this.ambience?.update(dt, this._time);
    this.overlays?.update(dt, this._time);
    for (const [, t] of this.tokens) for (const m of t.base?.userData.spin ?? []) m.rotation.z += dt * 0.35;
    try {
      this.onFrame?.(dt);
    } catch (e) {
      console.warn("foundry-3d-view | frame callback failed", e);
    }
    if (this.cursorMesh?.visible) {
      const p = 1 + 0.05 * Math.sin(this._time * 6);
      this.cursorMesh.scale.set(p, 1, p);
    }
    if (this.activeRing?.visible) {
      const s = 1 + 0.08 * Math.sin(this._time * 5);
      this.activeRing.scale.set(this.activeRing.userData.r * s, 1, this.activeRing.userData.r * s);
    }

    // Camera polar angle drives how far standees lean back (flat when seen from straight above).
    const offset = cam.clone().sub(target);
    const polar = Math.acos(THREE.MathUtils.clamp(offset.y / (offset.length() || 1), -1, 1));
    const lean = THREE.MathUtils.clamp((0.75 - polar) / 0.5, 0, 1) * (Math.PI / 2);
    const f = lean / (Math.PI / 2);
    this._cardsFlat = f > 0.5; // seen from above the cards lie down (their shadow is then their own)

    // All standees share the camera's yaw (screen-aligned, like sprites in tactics games), so in
    // top-down view they all lie flat with their top toward the top of the screen.
    const yaw = Math.atan2(offset.x, offset.z);
    const facing = this.options.spriteFacing;
    // Billboard: parallel to the screen (tilted back by the camera's elevation), like FFT/Doom.
    const billboardLean = Math.PI / 2 - polar;
    for (const [, t] of this.tokens) {
      const fromX = t.group.position.x, fromZ = t.group.position.z;
      this._stepToken(t, dt, k);
      this._stepCharacter(t, fromX, fromZ, dt);
      const faceYaw = tokenFacingYaw(t.data.rotation);
      let l = lean, ff = f;
      if (facing === SPRITE_FACING.BILLBOARD) {
        l = billboardLean;
        ff = THREE.MathUtils.clamp((0.75 - polar) / 0.5, 0, 1);
        t.yaw.rotation.y = yaw;
      } else if (facing === SPRITE_FACING.STANDEE) {
        t.yaw.rotation.y = faceYaw;
      } else {
        t.yaw.rotation.y = yaw;
      }
      t.pivot.rotation.x = -l;
      // When lying down, slide the card so its centre (not its foot) sits on the token, on top of
      // the base (which would hide it otherwise).
      t.pivot.position.set(0, ff * (t.card.position.y + 0.02), ff * (Math.abs(t.card.scale.y) / 2 + t.card.position.y));
      // Directional / animated sprite sheet: pick the cell for this view angle and time.
      if (t.sheetTex) {
        const sh = t.data.sheet;
        const viewYaw = this.cameraMode === "tactics"
          ? yaw
          : Math.atan2(cam.x - t.group.position.x, cam.z - t.group.position.z);
        const row = directionRow(sh.directions, faceYaw, viewYaw);
        const col = animationColumn(sh.frames, sh.fps, this._time + t.phase);
        if (row !== t.sheetRow || col !== t.sheetCol) {
          const uv = sheetCellUV(sh.frames, sh.directions, col, row);
          t.sheetTex.repeat.set(uv.repeat[0], uv.repeat[1]);
          t.sheetTex.offset.set(uv.offset[0], uv.offset[1]);
          t.sheetRow = row;
          t.sheetCol = col;
        }
      }
    }

    // Doors swing; walls sink with the cutaway (The Sims: front walls of each room) or all down.
    const mode = this.topDown ? CUT_MODES.UP : this.options.cutMode;
    const cutaway = mode !== CUT_MODES.UP;
    if (mode === CUT_MODES.CUTAWAY) this._updateCutSet(dt);
    let capsDirty = this._capsDirty ?? true;
    let wallsMoving = false; // a door still swinging or a wall still sinking / rising (see `settled`)
    for (const [id, w] of this.walls) {
      if (w.door) {
        w.door.pivot.rotation.y += (w.door.target - w.door.pivot.rotation.y) * k;
        if (Math.abs(w.door.target - w.door.pivot.rotation.y) > 0.01) wallsMoving = true;
      }
      const low = Math.min(1, this.options.cutawayHeight / (w.height || 1));
      // An open door stays whole in the cutaway: a leaf sticking out of a low wall reads as a door.
      const openDoor = !!w.door && w.data.ds === 1;
      const down = mode === CUT_MODES.DOWN ? w.data.cutOverride !== "up" : mode === CUT_MODES.CUTAWAY && !openDoor && !!this._cutSet?.has(id);
      // Ease the wall down or up over ~0.4 s (no snapping).
      w.cutT ??= w.cut < 0.999 ? 1 : 0;
      const goalT = down ? 1 : 0;
      const goal = 1 - (1 - low) * (w.cutT * w.cutT * (3 - 2 * w.cutT));
      if (w.cutT !== goalT || Math.abs(goal - w.cut) > 1e-3) {
        const step = Math.min(1, dt / 0.4);
        w.cutT = goalT > w.cutT ? Math.min(goalT, w.cutT + step) : Math.max(goalT, w.cutT - step);
        const e = w.cutT * w.cutT * (3 - 2 * w.cutT);
        w.cut = 1 - (1 - low) * e;
        if (w.instanced) this._writeWallMatrix(w);
        else if (w.applyCut) w.applyCut(w.cut);
        else w.mesh.scale.y = w.height * w.cut;
        capsDirty = true;
        wallsMoving = true;
      }
    }
    this._wallsMoving = wallsMoving;
    if (capsDirty) this._updateWallCaps();
    this._capsDirty = false;

    // Roofs fade out when disabled, in cutaway, or when one of the focus tokens is under them.
    for (const [, t] of this.tiles) {
      if (t.isModel) {
        t.group.visible = !t.levelHidden;
        continue;
      }
      let goal = t.baseOpacity;
      if (t.levelHidden) goal = 0;
      else if (t.overhead) {
        const under = this.roofFocus.some((p) => tileContainsPoint(t.data, p.x, p.y));
        if (!this.options.showRoofs || cutaway || under) goal = 0;
      }
      const m = t.mesh.material;
      m.opacity += (goal - m.opacity) * k;
      t.group.visible = m.opacity > 0.02;
    }

    this._lightTimer += dt;
    if (this._lightTimer > 0.25) {
      this._lightTimer = 0;
      this._updateLights();
    }

    if (this._rulerEnd && this.rulerLabel.style.display !== "none") {
      const p = this._rulerEnd.clone().project(this.camera);
      const w = this.container.clientWidth, h = this.container.clientHeight;
      this.rulerLabel.style.transform = `translate(${((p.x + 1) / 2) * w}px, ${((1 - p.y) / 2) * h}px) translate(-50%, -100%)`;
    }
    this.renderer.render(this.scene, this.camera);
  }

  /* ---------------------------------------------------------------------------------------- */
  /* Ambience                                                                                 */
  /* ---------------------------------------------------------------------------------------- */

  /** Background colour of the 3D "sky" (a theme's), or null for the scene's own (darkened). */
  setSky(color) {
    this._sky = color || null;
    const base = this.model?.backgroundColor ?? "#1b1b1f";
    this.scene.background = this._sky ? new THREE.Color(this._sky) : new THREE.Color(base).multiplyScalar(0.08);
  }

  /** Foundry scene weather id, or null. Ignored when the weather client setting is off. */
  setWeather(id) {
    this._weatherId = id || null;
    this.ambience.setWeather(this.options.weather3d !== false ? this._weatherId : null);
  }

  /** Dust in the air (from the scene's theme). Ignored when the dust client setting is off. */
  setDust(on) {
    this._dustOn = !!on;
    this.ambience.setDust(this.options.dust3d !== false && this._dustOn);
  }

  /**
   * Quality preset ("low" | "medium" | "high"): pixel ratio, relief maps, particle amount,
   * flicker and wall shading. A preset only switches things off; the Ambience toggles still apply.
   */
  setQuality(q) {
    this.options.quality = normalizeQuality(q);
    this.quality = qualityPreset(this.options.quality);
    this.renderer.setPixelRatio(effectivePixelRatio(this.options.quality, this.options.pixelRatio));
    this.resize();
    this.fogUniforms.f3dAoOn.value = this.options.wallShading !== false && this.quality.wallShading ? 1 : 0;
    if (!this.quality.flicker) for (const pl of this.lightPool) if (pl.userData.base) pl.intensity = pl.userData.base;
    for (const m of [...this.wallMaterials.values(), ...(this.terrainMaterials ?? [])]) {
      const want = this.quality.normalMaps ? m.userData.f3dNormal ?? null : null;
      if (!m.userData.f3dNormal || m.normalMap === want) continue;
      m.normalMap = want;
      m.needsUpdate = true;
    }
    this.ambience.setParticleScale(this.quality.particles);
    this._refreshModels();
    this._applyShadows();
    this._fps.reset();
  }

  /** Client toggles: wallShading, lightFlicker, weather3d, dust3d, shadows3d. */
  setAmbienceOptions({ wallShading, lightFlicker, weather3d, dust3d, shadows3d } = {}) {
    if (shadows3d !== undefined) {
      this.options.shadows3d = !!shadows3d;
      this._applyShadows();
    }
    if (wallShading !== undefined) {
      this.options.wallShading = !!wallShading;
      this.fogUniforms.f3dAoOn.value = wallShading && this.quality.wallShading ? 1 : 0;
    }
    if (lightFlicker !== undefined) {
      this.options.lightFlicker = !!lightFlicker;
      if (!lightFlicker) for (const pl of this.lightPool) if (pl.userData.base) pl.intensity = pl.userData.base;
    }
    if (weather3d !== undefined) {
      this.options.weather3d = !!weather3d;
      this.setWeather(this._weatherId);
    }
    if (dust3d !== undefined) {
      this.options.dust3d = !!dust3d;
      this.setDust(this._dustOn);
    }
  }

  dispose() {
    this._disposed = true;
    this.ambience?.destroy();
    this.overlays?.destroy();
    for (const id of [...this.effects.keys()]) this.removeEffect(id);
    this.onFrame = null;
    this.renderer.setAnimationLoop(null);
    this.renderer.domElement.removeEventListener("webglcontextlost", this._onContextLost);
    this.renderer.domElement.removeEventListener("webglcontextrestored", this._onContextRestored);
    this.onContextLost = this.onContextRestored = null;
    this._resizeObserver.disconnect();
    this.clear();
    forgetCharacters();
    for (const m of this._fogDepth.values()) m.dispose();
    this._fogDepth.clear();
    this.controls.dispose();
    this.boxGeometry.dispose();
    this.wallGeometry.dispose();
    for (const b of this.wallBatches.values()) b.mesh.dispose();
    this.planeGeometry.dispose();
    this.ringGeometry.dispose();
    Object.values(this.materials).forEach((m) => m.dispose());
    for (const p of this.textureCache.values()) p.then((t) => t.dispose()).catch(() => {});
    this.textureCache.clear();
    this.bgTexture?.dispose();
    this.fogUniforms.f3dFogMap.value?.dispose();
    this.fogUniforms.f3dLightMap.value?.dispose();
    this.fogUniforms.f3dColorMap.value?.dispose();
    for (const n of this.libraryNormals.values()) n.dispose();
    this.libraryNormals.clear();
    this.capMesh?.dispose();
    this.capMaterial?.dispose();
    this.highlightTile(null);
    this.rulerLabel.remove();
    this.renderer.dispose();
    // Free the WebGL context now (browsers cap live contexts; reopening the view must not pile them up)
    if (!this.contextLost) this.renderer.forceContextLoss?.();
    this.renderer.domElement.remove();
  }
}

// The view is one class written in several files: these parts add their methods to it.
mixin(View3D, WallsPart, TokensPart, TerrainPart, LightingPart);
