/**
 * Module entry point: settings, keybinding, scene control button, public API.
 */
import { MODULE_ID } from "./core/constants.mjs";
import { Tactics3DController } from "./foundry/controller.mjs";
import { injectWallConfig, openBulkWallDialog } from "./foundry/wall-config.mjs";
import { installLibraryButtons, injectSettingsButtons } from "./foundry/library-picker.mjs";
import { injectSceneConfig } from "./foundry/scene-config.mjs";
import { settingsMenuClass, openSettingsMenu } from "./foundry/settings-menu.mjs";
import { injectTokenHudButton } from "./foundry/base-picker.mjs";
import { injectModelHudButton } from "./foundry/model-picker.mjs";
import { TOKEN_BASES } from "./core/library.mjs";
import { ART_SOURCES } from "./core/token-art.mjs";
import { injectTokenConfig } from "./foundry/token-config.mjs";
import { injectTileConfig, exportModelsToData } from "./foundry/tile-config.mjs";
import { createDemoScene } from "./foundry/demo-scene.mjs";
import { installAutoOpen, openForPlayers } from "./foundry/open-for-players.mjs";
import { copyDiagnostics } from "./foundry/diagnostics.mjs";

const controller = new Tactics3DController();
const TOOL = "f3dToggle";
// A scene marked "Open in 3D for players", and the GM's "Open for players" button.
installAutoOpen(controller);

Hooks.once("init", () => {
  game.settings.register(MODULE_ID, "wallHeight", {
    name: "F3D.Settings.WallHeight.Name",
    hint: "F3D.Settings.WallHeight.Hint",
    scope: "world",
    config: false, // shown in the "Configure 3D View" window (settings-menu.mjs)
    type: Number,
    default: 1.5,
    range: { min: 0.25, max: 10, step: 0.25 },
  });
  game.settings.register(MODULE_ID, "heightStep", {
    name: "F3D.Settings.HeightStep.Name",
    hint: "F3D.Settings.HeightStep.Hint",
    scope: "world",
    config: false, // shown in the "Configure 3D View" window (settings-menu.mjs)
    type: Number,
    default: 0.5,
    range: { min: 0.1, max: 4, step: 0.1 },
  });
  const restyle = () => controller.applyWallStyle();
  game.settings.register(MODULE_ID, "wallMode", {
    name: "F3D.Settings.WallMode.Name",
    hint: "F3D.Settings.WallMode.Hint",
    scope: "world",
    config: false, // shown in the "Configure 3D View" window (settings-menu.mjs)
    type: String,
    choices: {
      map: "F3D.Settings.WallMode.Map",
      texture: "F3D.Settings.WallMode.Texture",
      flat: "F3D.Settings.WallMode.Flat",
    },
    default: "map",
    onChange: restyle,
  });
  game.settings.register(MODULE_ID, "wallTexture", {
    name: "F3D.Settings.WallTexture.Name",
    hint: "F3D.Settings.WallTexture.Hint",
    scope: "world",
    config: false, // shown in the "Configure 3D View" window (settings-menu.mjs)
    type: String,
    filePicker: "image",
    default: "",
    onChange: restyle,
  });
  game.settings.register(MODULE_ID, "doorTexture", {
    name: "F3D.Settings.DoorTexture.Name",
    hint: "F3D.Settings.DoorTexture.Hint",
    scope: "world",
    config: false, // shown in the "Configure 3D View" window (settings-menu.mjs)
    type: String,
    filePicker: "image",
    default: "",
    onChange: restyle,
  });
  game.settings.register(MODULE_ID, "wallTextureScale", {
    name: "F3D.Settings.WallTextureScale.Name",
    hint: "F3D.Settings.WallTextureScale.Hint",
    scope: "world",
    config: false, // shown in the "Configure 3D View" window (settings-menu.mjs)
    type: Number,
    default: 1,
    range: { min: 0.25, max: 4, step: 0.25 },
    onChange: restyle,
  });
  // Performance (per player)
  game.settings.register(MODULE_ID, "quality", {
    name: "F3D.Settings.Quality.Name",
    hint: "F3D.Settings.Quality.Hint",
    scope: "client",
    config: false,
    type: String,
    choices: { high: "F3D.Settings.Quality.high", medium: "F3D.Settings.Quality.medium", low: "F3D.Settings.Quality.low" },
    default: "high",
    onChange: (v) => controller.view?.setQuality(v),
  });
  game.settings.register(MODULE_ID, "fpsHint", {
    name: "F3D.Settings.FpsHint.Name",
    hint: "F3D.Settings.FpsHint.Hint",
    scope: "client",
    config: false,
    type: Boolean,
    default: true,
  });
  game.settings.register(MODULE_ID, "seenWelcome", { scope: "client", config: false, type: Boolean, default: false });
  // One tabbed window instead of a long list in Foundry's module settings
  game.settings.registerMenu?.(MODULE_ID, "configure", {
    name: "F3D.SettingsMenu.Title",
    label: "F3D.SettingsMenu.Open",
    hint: "F3D.SettingsMenu.Hint",
    icon: "fa-solid fa-cube",
    type: settingsMenuClass(),
    restricted: false,
  });
  // Token bases (world defaults; each token can override in its Token config)
  game.settings.register(MODULE_ID, "tokenArt", {
    name: "F3D.Settings.TokenArt.Name",
    hint: "F3D.Settings.TokenArt.Hint",
    scope: "world",
    config: false, // shown in the "Configure 3D View" window (settings-menu.mjs)
    type: String,
    choices: Object.fromEntries(ART_SOURCES.map((k) => [k, `F3D.TokenArt.${k}`])),
    default: "token",
    onChange: () => controller.syncTokenArt(),
  });
  game.settings.register(MODULE_ID, "tokenBase", {
    name: "F3D.Settings.TokenBase.Name",
    hint: "F3D.Settings.TokenBase.Hint",
    scope: "world",
    config: false, // shown in the "Configure 3D View" window (settings-menu.mjs)
    type: String,
    choices: Object.fromEntries(TOKEN_BASES.map((k) => [k, `F3D.TokenBase.${k}`])),
    default: "mini",
    onChange: (v) => controller.view?.setTokenBase({ style: v }),
  });
  game.settings.register(MODULE_ID, "tokenBaseColor", {
    name: "F3D.Settings.TokenBaseColor.Name",
    hint: "F3D.Settings.TokenBaseColor.Hint",
    scope: "world",
    config: false, // shown in the "Configure 3D View" window (settings-menu.mjs)
    type: String,
    choices: { disposition: "F3D.BaseColor.disposition", art: "F3D.BaseColor.art", neutral: "F3D.BaseColor.neutral" },
    default: "disposition",
    onChange: (v) => controller.view?.setTokenBase({ color: v }),
  });
  game.settings.register(MODULE_ID, "tokenBaseHeight", {
    name: "F3D.Settings.TokenBaseHeight.Name",
    hint: "F3D.Settings.TokenBaseHeight.Hint",
    scope: "world",
    config: false, // shown in the "Configure 3D View" window (settings-menu.mjs)
    type: String,
    choices: { low: "F3D.BaseHeight.low", normal: "F3D.BaseHeight.normal", tall: "F3D.BaseHeight.tall" },
    default: "normal",
    onChange: (v) => controller.view?.setTokenBase({ height: v }),
  });
  game.settings.register(MODULE_ID, "worldBases", {
    name: "F3D.Settings.WorldBases.Name",
    hint: "F3D.Settings.WorldBases.Hint",
    scope: "world",
    config: false, // shown in the "Configure 3D View" window (settings-menu.mjs)
    type: String,
    default: "",
  });
  game.settings.register(MODULE_ID, "worldModels", {
    name: "F3D.Settings.WorldModels.Name",
    hint: "F3D.Settings.WorldModels.Hint",
    scope: "world",
    config: false, // shown in the "Configure 3D View" window (settings-menu.mjs)
    type: String,
    default: "",
  });
  game.settings.register(MODULE_ID, "labels3d", {
    name: "F3D.Settings.labels3d.Name",
    hint: "F3D.Settings.labels3d.Hint",
    scope: "client",
    config: false, // shown in the "Configure 3D View" window (settings-menu.mjs)
    type: Boolean,
    default: true,
    onChange: () => controller._syncLabels?.(),
  });
  game.settings.register(MODULE_ID, "followLevel", {
    name: "F3D.Settings.followLevel.Name",
    hint: "F3D.Settings.followLevel.Hint",
    scope: "client",
    config: false, // shown in the "Configure 3D View" window (settings-menu.mjs)
    type: Boolean,
    default: true,
  });
  // "Open for players": each player may refuse it
  game.settings.register(MODULE_ID, "autoOpen", {
    name: "F3D.Settings.autoOpen.Name",
    hint: "F3D.Settings.autoOpen.Hint",
    scope: "client",
    config: false, // shown in the "Configure 3D View" window (settings-menu.mjs)
    type: Boolean,
    default: true,
  });
  // Ambience (per client, for performance)
  for (const [key, def] of [["shadows3d", true], ["wallShading", true], ["lightFlicker", true], ["weather3d", true], ["dust3d", true]]) {
    game.settings.register(MODULE_ID, key, {
      name: `F3D.Settings.${key}.Name`,
      hint: `F3D.Settings.${key}.Hint`,
      scope: "client",
      config: false, // shown in the "Configure 3D View" window (settings-menu.mjs)
      type: Boolean,
      default: def,
      onChange: (v) => controller.view?.setAmbienceOptions({ [key]: v }),
    });
  }
  game.settings.register(MODULE_ID, "wallTextureFit", {
    name: "F3D.Settings.WallTextureFit.Name",
    hint: "F3D.Settings.WallTextureFit.Hint",
    scope: "world",
    config: false, // shown in the "Configure 3D View" window (settings-menu.mjs)
    type: String,
    choices: { repeat: "F3D.TextureFit.repeat", height: "F3D.TextureFit.height" },
    default: "repeat",
    onChange: restyle,
  });
  game.settings.register(MODULE_ID, "doorTextureMode", {
    name: "F3D.Settings.DoorTextureMode.Name",
    hint: "F3D.Settings.DoorTextureMode.Hint",
    scope: "world",
    config: false, // shown in the "Configure 3D View" window (settings-menu.mjs)
    type: String,
    choices: { fit: "F3D.DoorTextureMode.fit", repeat: "F3D.DoorTextureMode.repeat" },
    default: "fit",
    onChange: restyle,
  });
  game.settings.register(MODULE_ID, "windowTexture", {
    name: "F3D.Settings.WindowTexture.Name",
    hint: "F3D.Settings.WindowTexture.Hint",
    scope: "world",
    config: false, // shown in the "Configure 3D View" window (settings-menu.mjs)
    type: String,
    filePicker: "image",
    default: "",
    onChange: restyle,
  });
  game.settings.register(MODULE_ID, "windowOpenings", {
    name: "F3D.Settings.WindowOpenings.Name",
    hint: "F3D.Settings.WindowOpenings.Hint",
    scope: "world",
    config: false, // shown in the "Configure 3D View" window (settings-menu.mjs)
    type: Boolean,
    default: true,
    onChange: restyle,
  });
  game.settings.register(MODULE_ID, "invisibleWalls", {
    name: "F3D.Settings.InvisibleWalls.Name",
    hint: "F3D.Settings.InvisibleWalls.Hint",
    scope: "world",
    config: false, // shown in the "Configure 3D View" window (settings-menu.mjs)
    type: String,
    choices: { glass: "F3D.Settings.InvisibleWalls.Glass", hide: "F3D.Settings.InvisibleWalls.Hide" },
    default: "glass",
    onChange: restyle,
  });
  game.settings.register(MODULE_ID, "glassTexture", {
    name: "F3D.Settings.GlassTexture.Name",
    hint: "F3D.Settings.GlassTexture.Hint",
    scope: "world",
    config: false, // shown in the "Configure 3D View" window (settings-menu.mjs)
    type: String,
    filePicker: "image",
    default: "",
    onChange: restyle,
  });
  game.settings.register(MODULE_ID, "useLevelHeight", {
    name: "F3D.Settings.UseLevelHeight.Name",
    hint: "F3D.Settings.UseLevelHeight.Hint",
    scope: "world",
    config: false, // shown in the "Configure 3D View" window (settings-menu.mjs)
    type: Boolean,
    default: false,
    onChange: restyle,
  });
  game.settings.register(MODULE_ID, "showGrid", {
    name: "F3D.Settings.ShowGrid.Name",
    hint: "F3D.Settings.ShowGrid.Hint",
    scope: "client",
    config: false, // shown in the "Configure 3D View" window (settings-menu.mjs)
    type: Boolean,
    default: true,
  });
  game.settings.register(MODULE_ID, "fog3d", {
    name: "F3D.Settings.Fog3d.Name",
    hint: "F3D.Settings.Fog3d.Hint",
    scope: "world",
    config: false, // shown in the "Configure 3D View" window (settings-menu.mjs)
    type: Boolean,
    default: true,
  });
  game.settings.register(MODULE_ID, "foundryLighting", {
    name: "F3D.Settings.FoundryLighting.Name",
    hint: "F3D.Settings.FoundryLighting.Hint",
    scope: "world",
    config: false, // shown in the "Configure 3D View" window (settings-menu.mjs)
    type: Boolean,
    default: true,
  });
  game.settings.register(MODULE_ID, "combatFollow", {
    name: "F3D.Settings.CombatFollow.Name",
    hint: "F3D.Settings.CombatFollow.Hint",
    scope: "client",
    config: false, // shown in the "Configure 3D View" window (settings-menu.mjs)
    type: Boolean,
    default: true,
  });
  game.settings.register(MODULE_ID, "mirrorAnimations", {
    name: "F3D.Settings.MirrorAnimations.Name",
    hint: "F3D.Settings.MirrorAnimations.Hint",
    scope: "client",
    config: false, // shown in the "Configure 3D View" window (settings-menu.mjs)
    type: Boolean,
    default: true,
  });
  game.settings.register(MODULE_ID, "limitMovement", {
    name: "F3D.Settings.LimitMovement.Name",
    hint: "F3D.Settings.LimitMovement.Hint",
    scope: "world",
    config: false, // shown in the "Configure 3D View" window (settings-menu.mjs)
    type: Boolean,
    default: true,
  });
  game.settings.register(MODULE_ID, "moveRange", {
    name: "F3D.Settings.MoveRange.Name",
    hint: "F3D.Settings.MoveRange.Hint",
    scope: "world",
    config: false, // shown in the "Configure 3D View" window (settings-menu.mjs)
    type: Number,
    default: 6,
    range: { min: 1, max: 30, step: 1 },
  });
  game.settings.register(MODULE_ID, "attackRange", {
    name: "F3D.Settings.AttackRange.Name",
    hint: "F3D.Settings.AttackRange.Hint",
    scope: "world",
    config: false, // shown in the "Configure 3D View" window (settings-menu.mjs)
    type: Number,
    default: 1,
    range: { min: 0, max: 20, step: 1 },
  });
  game.settings.register(MODULE_ID, "portraits", {
    name: "F3D.Settings.Portraits.Name",
    hint: "F3D.Settings.Portraits.Hint",
    scope: "client",
    config: false, // shown in the "Configure 3D View" window (settings-menu.mjs)
    type: Boolean,
    default: false,
    onChange: (v) => controller.view?.setPortraits(v),
  });
  // Walls: "up", "cutaway" (The Sims) or "down": the toolbar has a button for each, and C goes round them.
  game.settings.register(MODULE_ID, "cutMode", { scope: "client", config: false, type: String, default: "cutaway" });
  game.settings.register(MODULE_ID, "cameraMode", {
    name: "F3D.Settings.CameraMode.Name",
    hint: "F3D.Settings.CameraMode.Hint",
    scope: "client",
    config: false, // shown in the "Configure 3D View" window (settings-menu.mjs)
    type: String,
    choices: { free: "F3D.Settings.CameraMode.Free", tactics: "F3D.Settings.CameraMode.Tactics" },
    default: "tactics",
    onChange: (v) => controller.hud?.setTactics(v === "tactics"), // chosen in the settings window: the open view follows
  });
  game.settings.register(MODULE_ID, "spriteFacing", {
    name: "F3D.Settings.SpriteFacing.Name",
    hint: "F3D.Settings.SpriteFacing.Hint",
    scope: "client",
    config: false, // shown in the "Configure 3D View" window (settings-menu.mjs)
    type: String,
    choices: {
      camera: "F3D.HUD.Facing.camera",
      billboard: "F3D.HUD.Facing.billboard",
      standee: "F3D.HUD.Facing.standee",
    },
    default: "billboard",
    onChange: (v) => controller.view?.setSpriteFacing(v),
  });
  game.settings.register(MODULE_ID, "showRoofs", { scope: "client", config: false, type: Boolean, default: true });
  game.settings.register(MODULE_ID, "windowed", {
    name: "F3D.Settings.Windowed.Name",
    hint: "F3D.Settings.Windowed.Hint",
    scope: "client",
    config: false, // shown in the "Configure 3D View" window (settings-menu.mjs); the toolbar's window button switches it too
    type: Boolean,
    default: false,
    onChange: (v) => controller.setWindowed(v, { save: false }),
  });

  game.keybindings.register(MODULE_ID, "toggle", {
    name: "F3D.Keybind.Toggle",
    editable: [{ key: "KeyV", modifiers: ["Shift"] }],
    onDown: () => {
      controller.toggle();
      return true;
    },
  });
});

Hooks.once("ready", () => {
  const mod = game.modules.get(MODULE_ID);
  if (mod) {
    mod.api = {
      open: () => controller.open(),
      close: () => controller.close(),
      toggle: () => controller.toggle(),
      /** Export the built-in 3D models as .glb files into the data folder (GM). */
      exportModels: () => exportModelsToData(),
      /** Open the tabbed "Configure 3D View" window. */
      openSettings: () => openSettingsMenu(),
      /** GM: make (or find) the demo scene, show it and open the 3D view. Resolves with the scene. */
      createDemoScene: (options) => createDemoScene(options),
      /** GM: open the 3D view for every player viewing this scene. Returns how many there are. */
      openForPlayers: () => openForPlayers(),
      /** Copy the diagnostics for a bug report to the clipboard. Resolves with the text. */
      copyDiagnostics: () => copyDiagnostics(controller),
      get isOpen() {
        return controller.isOpen;
      },
      /** Internal handle for debugging and the dev harness; not a stable API. */
      _controller: controller,
    };
  }
});

// Scene control button in the Token controls. v13+ passes an object keyed by control name;
// older versions passed an array (kept for safety).
Hooks.on("getSceneControlButtons", (controls) => {
  const tool = {
    name: TOOL,
    title: "F3D.Control.Toggle",
    icon: "fa-solid fa-cube",
    order: 100,
    button: true,
    visible: true,
    // v13 calls onChange (and, for compatibility, a legacy onClick too): only define onChange there.
    onChange: () => controller.toggle(),
  };
  if (Array.isArray(controls)) {
    // Older array-based API (v12 and earlier) used onClick for button tools.
    const tokens = controls.find((c) => c.name === "token" || c.name === "tokens");
    tokens?.tools.push({ ...tool, onChange: undefined, onClick: () => controller.toggle() });
  } else {
    const tokens = controls.tokens ?? controls.token;
    if (tokens?.tools) tokens.tools[TOOL] = tool;
    // Walls controls: apply a 3D texture/height to every selected wall (GM only).
    const tiles = controls.tiles;
    if (tiles?.tools && game.user.isGM) {
      tiles.tools.f3dExportModels = {
        name: "f3dExportModels",
        title: "F3D.TileConfig.ExportTool",
        icon: "fa-solid fa-cubes",
        order: 100,
        button: true,
        visible: true,
        onChange: () => exportModelsToData(),
      };
    }
    const walls = controls.walls;
    if (walls?.tools && game.user.isGM) {
      walls.tools.f3dWallStyle = {
        name: "f3dWallStyle",
        title: "F3D.WallTools.Title",
        icon: "fa-solid fa-paint-roller",
        order: 100,
        button: true,
        visible: true,
        onChange: () => openBulkWallDialog(),
      };
    }
  }
});

// Per-wall 3D texture field in the Wall configuration sheet (v13 ApplicationV2; v12 jQuery).
Hooks.on("renderWallConfig", (app, html) => injectWallConfig(app, html));
// Texture library: "Library" buttons next to texture fields, and the scene's 3D theme.
Hooks.once("ready", () => installLibraryButtons());
Hooks.on("renderSettingsConfig", (app, html) => injectSettingsButtons(html));
Hooks.on("renderSceneConfig", (app, html) => injectSceneConfig(app, html));
// "3D base" button in Foundry's Token HUD: pick a base, a world base, or import one
Hooks.on("renderTokenHUD", (hud, html) => injectTokenHudButton(hud, html));
// "3D model" button: a .glb instead of the token's picture
Hooks.on("renderTokenHUD", (hud, html) => injectModelHudButton(hud, html));
// A prop placed with the 3D asset tool can bring its own light: remove it with the prop.
Hooks.on("deleteTile", (doc) => {
  const gm = game.users?.activeGM;
  if (!game.user.isGM || (gm && !gm.isSelf)) return;
  const ids = (doc.parent?.lights ?? []).filter((l) => l.getFlag?.(MODULE_ID, "forTile") === doc.id).map((l) => l.id);
  if (ids.length) doc.parent.deleteEmbeddedDocuments("AmbientLight", ids);
});
// Directional / animated sprite sheet fields in the Token configuration sheets.
Hooks.on("renderTokenConfig", (app, html) => injectTokenConfig(app, html));
Hooks.on("renderPrototypeTokenConfig", (app, html) => injectTokenConfig(app, html));
// 3D model fields in the Tile configuration sheet.
Hooks.on("renderTileConfig", (app, html) => injectTileConfig(app, html));

// Leaving the game view (e.g. scene deleted) must not leave a stale overlay around.
Hooks.on("canvasTearDown", () => {
  if (controller.isOpen && !game.scenes?.viewed) controller.close();
});
