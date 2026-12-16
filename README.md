# Foundry 3D View

A Foundry VTT module that shows the current scene in 3D, tactics-RPG style. The map becomes terrain
you can raise square by square, walls are extruded, doors open and close live, and tokens stand
on the map as paper standees. Players see the scene through fog of war. You can select and move
tokens and open doors directly in 3D. The 2D scene stays as it is: the 3D view is an overlay you
toggle on and off.

- **Foundry:** v14 is the tested version (build 371, end to end on a real server). The v13 compatibility code is kept, but v13 has not been tested since the 0.14 release: releases are tested on v14 only. Square or gridless scenes. Works with any system.
- **No build step:** plain ES modules. three.js r187 is vendored in `vendor/three/` (MIT, see `vendor/three/LICENSE`).
- **Original code:** written from scratch against Foundry's public API and three.js. It is not derived from any other 3D module.

![The demo scene in 3D: the camera turns around the dungeon, the walls are cut away, a door opens and a token walks](dev/screenshots/demo.webp)

**Em português:** [LEIAME.md](LEIAME.md) (guia rápido: instalar, primeiros passos, atalhos e perguntas comuns).

## Quick start

1. **Install.** In Foundry's setup screen, open **Add-on Modules → Install Module**, paste this into **Manifest URL** and click **Install**:

   ```
   https://github.com/ULTRINH4/foundry-3d-view/releases/latest/download/module.json
   ```

2. **Enable** *Foundry 3D View* in your world (**Manage Modules**).
3. **Open the 3D view:** the **cube button** in the Token controls, or **Shift+V**.
4. **No map with walls yet?** Click **Create demo scene** on the welcome card (it is also in *Configure 3D View → Help*). It builds a small dungeon with walls, doors, windows, lights, heights, tokens and 3D props. Only the GM sees it until it is activated.
5. **Look around:** drag to move the camera, wheel to zoom, **Q / E** to turn it, **C** to cut or lower the walls.
6. **Play:** click your token, then click it again (or press **M**) to see where it can go, and click a blue square. Click a door to open it. Press and hold on the ground to ping that spot.
7. **Bring the players in (GM):** the **Open for players** button on the 3D toolbar, or **Open in 3D for players** in the Scene configuration.

The 3D toolbar sits at the bottom, right above Foundry's hotbar. Its **?** button lists every shortcut, and the gear opens **Configure 3D View**.

![Orbit view of the sample scene](dev/screenshots/dev-page-orbit.png)

![Tactics movement: reachable squares, attack band and path](dev/screenshots/dev-page-fire-emblem.png)

## Features

| Feature | Notes |
|---|---|
| Toggle the 3D view | **Token controls → cube button**, or the keybinding **Shift+V** (rebindable). There is also an API, `game.modules.get("foundry-3d-view").api`: `open()`, `close()`, `toggle()`, `isOpen`, `openSettings()`, `exportModels()`, `createDemoScene()`, `openForPlayers()` and `copyDiagnostics()`. You can switch between full screen and a window (picture-in-picture). |
| **Demo scene** | **Create demo scene** (GM), on the welcome card and in *Configure 3D View → Help*, builds a ready-made dungeon from files shipped with the module: 25 walls with 3 doors and windows, 4 lights (one of them a flickering camp fire), heights, the Dungeon theme, 28 props and 4 tokens. Each token gets an actor of the game system's default type (heroes owned by everybody, monsters by the GM), kept in their own Actor folder. The scene opens for the GM only: it is **not activated**, so the players stay where they are. Asking again finds the scene already made instead of making another. |
| **Open for players** | Two ways for the GM to bring the players into the 3D view. **Per scene:** *Open in 3D for players*, in the Scene configuration ("3D view" section), opens the view for each player who arrives at that scene, and for those already there when it is turned on. **Right now:** the **Open for players** button on the 3D toolbar opens it for every player viewing the scene, and tells the GM how many were asked. The GM's own view is never opened this way. A player can close the view again (the scene being drawn again does not reopen it), and can refuse the whole thing with **Let the GM open the 3D view for me** (*Configure 3D View → Camera*). The camera is not shared: each player keeps their own. |
| Floor | The scene background is a textured ground at the correct scale: grid size, padding and background offset are all applied. |
| Heights per square | Stored in the scene flag `flags.foundry-3d-view.heights` as `{cols, rows, data[]}`, in grid distance units (the same units as token elevation). Tokens stand on `max(terrain under the token, elevation)`. |
| GM height tool | **Paint heights**: left-click raises a square, right-click or Shift+click lowers it. The **Brush** can be 1×1, 3×3 or 5×5. **Undo** (also Ctrl+Z) keeps 50 steps. **Auto: raise outside** / **Auto: raise rooms** make a rough first pass from the walls. **Flatten** resets everything to 0. **Import** and **Export** keep the heights in a `.json` file: see [Heights as a file](#heights-as-a-file-json). |
| Walls | Each wall that blocks sight becomes a box. Invisible walls are skipped. Plain walls are drawn as one instanced mesh, so there is one draw call for all of them. If a wall has `wall-height` flags (from the Wall Height module), those set its top and bottom. |
| **Wall look** | Pick one in the **Configure 3D View** window. **Inherit from the map** is the default: wall tops show the map exactly, and the wall faces take the colours of the wall as drawn on the battlemap. **Wall texture** tiles an image of your choice in world space, so it continues across walls without seams. **Flat** is plain grey. **Rectangular textures** keep their proportions (a 2:1 image makes tiles twice as wide as tall), and the **texture fit** setting picks **Repeat** (tiles sized by the **texture size** setting, in squares) or **Wall height** (the image spans the wall's height and repeats along it: good for wall strips with a baseboard and moulding). **Per wall:** the Wall configuration sheet gets a **3D texture** field, with Foundry's file picker, plus the fit and size for that wall. Walls that share a look are still drawn as one instanced mesh. |
| **Doors** | Doors are **separate from walls**: they never take the wall look or a wall's texture. Without a door texture they are the module's own **wooden door** (planks, braces and a handle), so they stand out from the wall. The **door texture** setting, or the **3D door texture** field in a door's Wall config sheet, sets an image that is **fitted once on each door leaf** (for pictures of a door), or **repeated like a wall** (door texture mode). Opening a door swings the leaf 90° on its hinge; it **rests flat against the wall end** instead of cutting into it. |
| **Texture library** | **44 built-in textures.** 39 are **painted pictures** shipped with the module (`assets/textures`, WebP; generated with AI through the Antigravity CLI, see License): all 24 walls, both window frames, 7 of the 8 floors (512 px, tileable) and 6 doors (one picture per door leaf). The rest (iron gate, checkered tiles, glass) are drawn in code. Each has a **relief map**, so torchlight picks out mortar joints and wood grain (on floors too). Each wall and floor of the library also has its **own size** (bricks stay brick-sized, a timber frame spans the wall, one checker of the tiles is one square); the *Wall texture size* setting multiplies it. **New walls:** burnt brick, mossy stone, dark wood panelling, rusty metal, ice, sandstone, ship hull, old plaster and brick, fieldstone, adobe, obsidian, mansion wallpaper. **Floors** (new, 8: flagstone, wooden boards, grass, dirt, sand, snow, cobblestone, checkered tiles): pick one per scene in the Scene configuration (themes bring their own); it is tiled over the ground **when the scene has no background image**, a map always wins. **Walls:** stone blocks, dungeon stone, red brick, mossy brick, wooden planks, log cabin, whitewashed plaster, timber frame, cave rock, castle marble, metal panels, hedge. **Doors:** wooden, reinforced, ornate double, **iron gate** (see-through), stone, sci-fi, barn. **Window frames:** wood, stone. **Glass:** clear, frosted, stained. A **Library** button (swatch icon) next to every texture field (module settings, Wall config, bulk tool, Scene config) opens a window of **thumbnails**: click one to use it. Your own image files still work as before. |
| **Ambience themes (per scene)** | The **Scene configuration** gets a **3D view** section with one-click themes: **Dungeon, Tavern, Castle, Cave, Village (timber frame), Mansion, Sci-fi ship**. A theme sets that scene's walls, doors, window frames, glass, **sky colour** and **dust in the air**; each can also be picked on its own there. Scenes without a theme follow the world settings. |
| **Ambience extras** | **Shading at the base of walls** (walls darken near the floor, for depth). **Flickering flames:** lights animated as torches or flames in Foundry flicker in 3D too. **Weather:** the scene's Foundry weather (**rain, storm, snow, blizzard, leaves, fog**) falls as particles in 3D. **Dust** floats in the air in themed scenes (dungeons, caves). Each is a client setting, for slower machines. |
| **Wall kinds** | Walls are drawn by their Foundry type. **Windows** (Foundry's Window tool, sight = proximity) get an **opening with a glass pane**: solid below the sill and above the lintel. This is a setting, and when it is off windows are solid walls. **Invisible walls** (block movement, not sight) become **see-through glass panels**, so they keep their volume; a setting can hide them instead. Ethereal walls are not drawn. **Texture overrides:** separate textures for walls, doors, window frames and **glass**; window frames follow the wall fit. Use a PNG with transparency for frosted or stained glass. Per wall, the Wall config sheet has a 3D texture field. |
| **Wall heights (half walls)** | The Wall config sheet has a **3D height** field, in squares above the ground: 0.5 is a half wall, 0.25 a low wall. Wall Height module flags still win. In **Foundry v14**, walls have no height of their own, because height comes from **scene levels**. The "Walls span their level" setting makes a wall without its own height fill its level's height. |
| **Bulk wall tool** | In the **Walls controls**, select several walls and click the paint-roller button (GM). Apply a **wall texture** (with its fit and size) to the walls, a **door texture** to the doors, and/or a height preset (full, 1.5, half, low, custom, module default) to all of them at once, or remove their 3D textures. Walls never get the door texture and doors never get the wall texture. |
| Doors | Each door is its own mesh, hinged at the first point of the wall. It swings open or closed with an animation on `updateWall`. To players, a closed secret door looks like a plain wall. |
| **Walls: up / cutaway / down (The Sims style)** | The walls control on the toolbar shows its three modes side by side, with the current one lit. **Cutaway** (the default) works like The Sims: the module finds the rooms from the walls and sinks the **outer front walls** (the ones hiding a room from the camera) to a low stub with a light cap, while the **back walls stay up**. **Inner walls** (rooms on both sides) only sink in front of the **room in focus**: the selected token's room, else the active combatant's, else the last one (panning the camera never moves it), so the rest of the building keeps its rooms. **Calm by design:** nothing changes while the camera moves (walls are re-decided once it has been still for 0.3 s); only the tokens that matter (selected, your own, the active combatant) lower the walls hiding them, with a margin before the wall rises again; a wall that just changed holds for 1.5 s; walls ease down and up over 0.4 s. **C** (mouse over the 3D view) cycles Up / Cutaway / Down. **Per wall**, the Wall config has "In the cutaway: automatic / always up / always cut". An area touching the scene's edge counts as outdoors, so maps with walls along their border still work. It follows the camera: turn it and the walls that end up in front sink, the others rise, animated. Walls standing between the camera and a visible token sink too, so maps without closed rooms (caves, loose walls) work. Doors stay clickable when cut. **Down** lowers every wall, **Up** shows them all. It applies to the viewed level; the fog of war still hides what players haven't seen. |
| Tokens | Token art is shown as a card on a **base**. **15 built-in bases**: **classic miniature** (the default: a dark bevelled base with a thin accent rim, like a painted mini), bronze rim, hexagonal plinth, grass, cobblestone, sand and snow dioramas, a slowly turning **magic rune circle**, glass, plus the coloured disc, thin ring, stone and wooden pedestals, soft shadow or none. **Accent colour:** the disposition, the **main colour of the token's art**, neutral (none) or any colour. **Height:** low, normal or a **tall pedestal** (the standee stands on top). **Your own base:** an image seen from above (it becomes the top, its main colour the sides) or a **.glb model**. Players pick it from the **"3D base" button in Foundry's Token HUD** (thumbnails of every base, the GM's **World bases** list, and "Import…" for users allowed to browse files) or in the Token config; the GM sets the world defaults. Cards follow Foundry's movement animation (`refreshToken`). Selected tokens get a yellow ring. **Sprite facing** (setting and toolbar): **Standee** turns toward the camera and leans back when seen from above. **Billboard** is always parallel to the screen, like **Final Fantasy Tactics / Doom** sprites. **Fixed** is a paper standee that follows the token's rotation. **Animated tokens:** video (webm) token art plays in 3D. |
| **Token picture or portrait** | Each token can show **its own picture or its actor's portrait** in 3D. Pick it, with thumbnails, in the window of the **"3D model" button of Foundry's Token HUD** (the GM and the token's owners), or in the Token config and the prototype token. A world setting (Configure 3D View › Tokens) sets the default for every token. The 2D map keeps the token's picture, a portrait keeps its own proportions, and changing the actor's portrait updates the 3D view right away. Without a portrait, the token's picture is used. |
| **3D characters (.glb)** | A token can show a **3D model** in the 3D view instead of its picture: any `.glb` / `.gltf`, for example one made with **Tripo**, Meshy or Blender. Generate it there, download it as GLB and pick the file with the **"3D model" button in Foundry's Token HUD**, in the Token config or in the actor's prototype token. The window shows a **preview** (drag to look around; the arrow is the front) with **size, turn and height**. The 2D map keeps the picture, and the picture also stands in while the file loads, when it can't be used, and on the Low quality preset. The model is made **as tall as the token's picture** and stands on the token's base. It **turns to where it walks** and keeps looking there; rotating the token in Foundry turns it. **Animations:** the ones for standing and walking are found by name (or picked in the window); a model without any rocks a little as it moves. Tokens with the same file load it once. The window warns about **heavy files** (over 100,000 triangles, 25 MB or 4096 px textures). The GM's **World models** list is there for players who may not browse files. Files compressed with Draco, meshopt or KTX2 are not supported. |
| **Directional & animated sprites (Doom-style)** | The Token config sheet (Appearance tab) can take a **sprite sheet**: rows are view directions (1, 4 or 8) and columns are animation frames. With 4 directions the rows are front, left, back, right. With 8 they are front, front-left, left, back-left, back, back-right, right, front-right. The 3D view picks the row from the angle between the token's facing (its rotation, 0 = facing down the map) and the camera. Columns loop at the fps you set. |
| **Tactics-style movement** | Inspired by the tactics RPGs (Fire Emblem, FFT). **Selecting and moving are separate**: a click on your token only selects it. **Move mode** turns on with a **second click on the selected token**, the **M** key, or the toolbar's **Move** button (the big one with the shoe prints; it is dimmed while none of your tokens is selected). Then the squares it can reach turn **blue**, with a **red** band around them (attack reach). A **grid cursor** follows the mouse, or the **arrow keys / WASD**: "up" always means "away from the camera", whatever the angle, and the camera follows the cursor. A **yellow arrow** shows the path to the cursor, with the distance and height difference. **Click or Enter** on a blue square and the token **walks there square by square** (Foundry waypoints), hopping up and down ledges; move mode then ends. **Esc**, right-click or **M** leave it. Outside move mode a click on the floor does nothing, so no accidental moves, and the **arrow keys / WASD step the selected token one square in the direction of the screen** ("up" = away from the camera, whatever the angle; players stay within their range). **In combat**, a player's turn turns move mode on by itself, and the blue shows the **movement left this turn** (it resets on the next turn; squares walked from the 3D view count). Walls, closed doors and enemies block; climbing a ledge higher than the height step costs +1; diagonals follow the scene rule; tokens bigger than one square move from the square under their center and need room for their **whole body** (a 2×2 token doesn't fit through a one-square gap). Players stay inside the blue area (and a paused game refuses moves); the GM can move anywhere. Range: **world setting** (default 6 squares, red band 1) or **per token** in the Token config ("3D view" fieldset). **Click a door** to open or close it; locked doors are refused for players. |
| **Fog of war & vision** | The 3D view shows **what the selected token sees**. For players this is always on. For the **GM**, it applies while a token with vision is selected and switches off when it is released, just like the 2D canvas. Tokens the viewer can't see are hidden. Visibility is read from Foundry's own vision mask (or `testVisibility` as a fallback), so walls, lights, darkvision and vision modes all count (checked on real Foundry: darkvision shows a dark room around the token, as in 2D). Tokens perceived **only through a special sense** (tremorsense, blindsight, sense invisibility: Foundry's detection modes) show as a **dark silhouette with a magenta outline**, like Foundry's detection filter. Explored squares stay dimmed, and **Foundry's saved fog exploration is read**, so what was explored in earlier sessions stays explored, like on the 2D canvas. Walls, roofs and upper floors over unseen squares are not drawn. |
| **Lights & darkness (Foundry lighting)** | The 3D view uses **Foundry's own rendered lighting**. While the 3D view covers the screen, the 2D canvas behind it is framed on the whole scene. Several times a second, the module reads Foundry's illumination, coloured light and vision layers at up to 4 samples per square and applies them to the 3D terrain, walls, props and tokens. So animated lights, light colours, darkness, global illumination, darkness regions, vision modes and adaptive lights look the same as in 2D. The colours are worked out with **Foundry's own sum**, including the scene's day and night ambience, so a map, a wall or a token has the same brightness in both views. Two things differ, on tokens only: in the dark they never get too dark to find, and strong light does not bleach their art to white. In window mode, or if sampling isn't possible, it falls back to a light map computed from the light sources. World setting. |
| **Tiles** | Floor tiles lie on the terrain, with rotation, mirroring, alpha and sort order. Overhead tiles (elevation at or above the scene's foreground elevation) become roofs at wall height. A roof fades out when your token is under it, when the walls are cut or down, or when the **Roofs** toggle is off. To players, hidden tiles are not shown. |
| **3D models (props)** | **Asset tool (GM):** **Props**, in the toolbar's Build strip (the wrench), opens a panel of **33 built-in props** with thumbnails: nature (tree, pine, bush, dead tree, stump, fallen log, flowers, tall grass, rock, boulders, mushrooms, crystals), buildings (fence, well, tent, statue, altar, gravestone, pillar, lamp post) and furniture (crate, barrel, table, chair, bench, chest, bookshelf, bed, banner, bones, campfire, torch stand, car). Pick one and click squares to place it; nature props get a random turn and size, and the **Scatter (3×3)** brush drops several at once. Click a placed prop to select it: **R** turns it, **+ / -** resizes it, **Delete** removes it. A **campfire, torch stand or lamp post** also creates a flickering **Foundry light**, removed with the prop. Each prop is a normal Foundry tile. In the Tile config sheet you can also choose a built-in model or a **custom .glb/.gltf** file. The tile is drawn as that model, filling its footprint and following its rotation, with a height multiplier. Models stand on the terrain and respect fog and lighting. **Export:** the cubes button in the Tiles controls, or `game.modules.get("foundry-3d-view").api.exportModels()`, saves the built-in models as **.glb files** to `foundry-3d-view-models/`, ready to use as assets in Foundry or elsewhere. |
| **Levels (v14)** | Native scene levels are supported. Each upper level is a floor plane at its elevation, using the level's image; transparent parts stay see-through. Walls, tiles and lights are placed by their `levels`, tokens by their `level`. A wall with no levels sits on the ground. **The 3D view follows the level you are viewing in Foundry.** When you switch level, the floors above it, and their walls and tokens, are hidden. Roofs use the viewed level's top as their height. The **Visible levels** selector starts at the viewed level and can show all levels. Players never see tokens on other levels (v14 gives them no placeable). Editing a level rebuilds the view. The background and scene colour are read from the levels, so the deprecated v14 `Scene#background` / `backgroundColor` / `foregroundElevation` getters are never touched. |
| Camera | **Free camera:** orbit (left-drag), pan (right-drag), zoom (wheel), animated 45° turns, recenter, and top-down. **Tactics camera (Final Fantasy Tactics style, the default):** an orthographic camera at a fixed 30° elevation on a diagonal, with **animated 90° turns** (toolbar buttons, or **Q/E** with the mouse over the 3D view), wheel zoom, drag to pan (left or middle button) and top-down. Toggle it from the toolbar, or pick the free camera in the settings. Billboard sprites are the default facing (Configure 3D View › Camera has the other two). |
| **Foundry's play tools in 3D** | **Spell areas** (measured templates: circle, cone, ray, rectangle) are drawn on the ground. **Pings** show as expanding rings with a beam, in the user's colour. **Ping from 3D:** press and hold still on the ground for half a second, as on the 2D canvas. It is Foundry's own ping, so everyone on the scene sees it, in 2D or in 3D, and Foundry's keys apply: with **Shift** a GM pulls everyone's view to the spot (their 3D camera goes there too), with **Alt** it is an alert. **Targets:** press **T** over a token (Shift keeps the others), and targeted tokens get a turning reticle in the targeting user's colour. **Names and resource bars** float over the standees, following each token's display mode (client setting). **Door sounds** set in Foundry play as usual. **v14:** when your token changes level, the view follows it (client setting). |
| **Interface** | **One toolbar, in the style of Foundry's own controls**, docked right above Foundry's hotbar. It follows the hotbar when Foundry moves it, keeps clear of the players list, the sidebar and the chat, and lets clicks through around it. It follows Foundry's **light or dark interface theme** and its **interface scale**. From left to right: **Move** (the main button, with its name and key), the **camera** (top-down, tactics, turn left and right, recenter), the **view** (walls up / cutaway / down side by side, roofs, and the level picker: a button that opens a list), the **GM** buttons (the wrench opens a **Build** strip above the bar with Props, Heights, the brush size, Undo, Raise outside, Raise rooms, Flatten, Import and Export; then Open for players), and at the quiet end shortcuts (**?**), settings (gear), small window and close. Buttons with a shortcut carry a **key cap** (M, Q, E, C), and every name comes up, with its key, in Foundry's tooltip. When room is short (a narrow window, the sidebar open), whole groups move into a **…** list instead of wrapping; in the small window the bar sits at the bottom of the window. The pictures are drawn by the module, with no icon font. The bar fades out of the way while Foundry's Token HUD is open. A **welcome card** with five tips shows the first time each player opens the view (for the GM it also offers the demo scene), and the **?** button lists every shortcut. All options live in one tabbed window, **Configure 3D View** (Module Settings, or the gear on the toolbar): Camera, Walls & doors, Tokens, Ambience, Movement, Performance and **Help** (the demo scene, *Copy diagnostics*, and links to the guide and the issue tracker). Players only see their own options. |
| **Drag ruler** | **Drag one of your tokens** and its reachable squares, the path arrow and the **distance** follow the pointer, as on the 2D canvas; let go on a blue square and it walks there (same rules and turn budget as move mode). Esc cancels. Dragging anywhere else still moves the camera. |
| **Shadows** | Walls, doors, props, token bases and **the tokens themselves** (the silhouette of the token picture) **cast soft shadows** on the ground and on each other; they soften as the scene gets darker. A token's shadow stays steady while you turn the camera. One shadow map (2048 px on High, 1024 on Medium, off on Low), and a per-player toggle in Ambience. A wall the fog of war still hides casts no shadow, so a tall wall the player has not discovered does not give itself away. |
| **Performance** | **Quality presets** per player (Configure 3D View › Performance): **High** (full resolution, every effect), **Medium** (lower resolution, softer shadows, fewer weather particles) and **Low** (resolution capped, no shadows, no texture relief, few particles, no flicker, no wall shading, token pictures instead of 3D characters). If the frame rate stays low for a while, the module **suggests a lighter preset** once per session (can be turned off). **Graphics context:** if the browser takes the WebGL context away (a driver reset, a laptop waking up), the view says so instead of staying black, draws again when the context comes back, and offers a **Reopen the 3D view** button in case it does not. |
| **Diagnostics for bug reports** | **Copy diagnostics** (*Configure 3D View → Help*, or `api.copyDiagnostics()`) copies a short text to paste into a bug report: the Foundry, game system and module versions, the browser, the graphics card, the screen size, the state of the 3D view (frame rate, quality, size), how much is on the scene (counts only), this module's settings and the active modules. It has no names (world, scenes, users, tokens) and no file paths: a setting that holds a file shows as `(custom)`. |
| **Combat & HUDs** | During combat the camera **pans to the combatant whose turn it is**, if you can see it, and a **green pulsing ring** marks it (client setting). Foundry's **combat tracker**, the **Carousel Combat Tracker** (combat-tracker-dock), **Token Action HUD** and other UI stay above the 3D view. **Right-click a token** in 3D to open **Foundry's Token HUD over the 3D standee**; it stays glued to the standee while you move the camera. Right-click an empty square to release. The HUD keeps its **normal size** whatever the 2D zoom behind, with room around the standee. The toolbar is compact: big icons, with Foundry tooltips on hover. An optional **portrait** (client setting, off by default) floats over each standee. |
| **Combat animations (Sequencer / Automated Animations)** | Effects played through **Sequencer** are **mirrored in 3D** with the same video the 2D effect plays: position, size, rotation, `stretchTo` lines, opacity and sprite-sheet frames. Sequencer is what Automated Animations and many other modules use. Ended effects are removed. Client setting. |

Settings:
- **World:** wall height, wall look, wall/door/window/glass textures, texture size, wall texture fit, door texture mode, windows with an opening, invisible walls (glass/hidden), walls span their level (v14), height paint step, fog of war in 3D, Foundry lighting in 3D, limit movement to the reachable squares, movement range and attack reach, token bases, world bases and world models.
- **Per client:** camera (tactics/free), sprite facing, follow combat turns, combat animations in 3D, portraits over tokens, show grid, let the GM open the 3D view for me, wall-base shading, flickering flames, weather in 3D, dust in the air, quality and the low frame rate hint.
- **Per scene** (Scene configuration, "3D view"): open in 3D for players, ambience theme, wall/door/window/glass textures, sky colour, dust.
The walls mode, roofs and window toggles are remembered per client.
UI text is in English and pt-BR (`lang/`).

### Heights as a file (.json)

In the **Build** strip (GM), **Export** downloads the painted heights of the scene and **Import** puts the heights of a file on it. Use them to keep a copy, to carry heights to another scene or world, or to make them in a text editor or another program.

The file is a drawing of the map, one row of squares per line, top row first:

```json
{
  "type": "foundry-3d-view/heights",
  "version": 1,
  "scene": "Keep",
  "cols": 4,
  "rows": 3,
  "distance": 5,
  "units": "ft",
  "heights": [
    [ 5,  5,  5,  5],
    [ 5,  0,  0,  5],
    [ 5,  5, 10, 10]
  ]
}
```

- **To write one yourself, `heights` is enough** (`{ "heights": [[0, 5], [5, 10]] }`, or only the rows). A square left as `null` is flat, and nothing goes below 0. `scene`, `cols` and `rows` are there for whoever opens the file: the size used is the drawing's. Exporting a flat scene gives a file of the right size to fill in.
- **Units:** heights are in `units`, and `distance` is how much one square measures. On a scene that measures in another unit they are converted by squares: 10 ft on a 5 ft grid become 3 m on a 1.5 m grid (two squares high in both).
- **Another size:** Import asks whether to **Stretch** the file's map over the whole scene (the same map on a finer or coarser grid) or to **Keep the size**, square by square from the top left corner.
- **Nothing is lost by accident:** it asks before replacing painted heights, and the whole import is one step of **Undo**.
- **It also reads** a scene exported by Foundry (*Export Data*) that has painted heights, and the map as the scene flag stores it (`{cols, rows, data}`).
- A file that cannot be used changes nothing, and the notice says why, with the row and the square when it is one of them.

## Installing into Foundry

### From the manifest URL (recommended: Foundry updates it for you)

In Foundry's setup screen, go to **Add-on Modules → Install Module**. Paste this into **Manifest URL** and click **Install**:

```
https://github.com/ULTRINH4/foundry-3d-view/releases/latest/download/module.json
```

That URL always points at the newest release. When a new version comes out, **Update** (or **Update All**) in Foundry's Add-on Modules tab installs it.

### For development (symlink)

To install from source, put this folder in your Foundry data folder under `Data/modules/foundry-3d-view` (the folder name must equal the `id` in `module.json`).

Windows, with a symlink so edits show up right away (run in an admin PowerShell, or with Developer Mode on):

```powershell
New-Item -ItemType SymbolicLink `
  -Path "$env:LOCALAPPDATA\FoundryVTT\Data\modules\foundry-3d-view" `
  -Target "C:\path\to\this\repo"
```

Linux/macOS:

```sh
ln -s /path/to/this/repo ~/.local/share/FoundryVTT/Data/modules/foundry-3d-view      # Linux
ln -s /path/to/this/repo ~/Library/Application\ Support/FoundryVTT/Data/modules/foundry-3d-view  # macOS
```

You can also copy the folder there instead. Only `module.json`, `scripts/`, `styles/`, `lang/`, `assets/` and `vendor/` are needed at runtime (`assets/` holds the library pictures and the demo scene).
Then restart Foundry, enable **Foundry 3D View** in *Manage Modules*, open a scene, and click the cube button in the Token controls.

## How it was tested

**Real Foundry: `npm run e2e` passes on v14 build 371 (196 checks, CoC7 system), including native levels, wall kinds, half walls, the bulk wall tool, 3D models, the drag ruler, shadows, the demo scene, opening the view for the players and pinging from 3D. `tools/foundry-compat.mjs` adds 12 compatibility checks, all passing on v14. v13 (build 351, Ordem Paranormal system) has not been run since the 0.14 release.**
The script `tools/foundry-e2e.mjs` drives a real Foundry server through headless Edge (playwright-core), using real mouse and keyboard input. The browser draws on the machine's graphics card (an NVIDIA RTX 4060 here: the whole run takes about 4 minutes). `F3D_GL=software` makes every tool draw in software (SwiftShader) instead: the same on any machine, and about seven times slower for this run. Between steps it waits until the 3D view is at rest (textures loaded, camera and tokens stopped, doors and walls done moving) instead of sleeping for a fixed time. It runs in a throwaway data folder, never in your own worlds. It:
- creates a world;
- enables the module (and the system's required modules);
- builds the sample dungeon as a real scene: walls, doors, actors and tokens, lights, tiles and heights;
- tests the 3D view as the GM;
- tests it again as a player, in a second browser session at the same time.

What it covers:
- **Toolbar and overlay:**
  - one bar, right above Foundry's hotbar and centred on it, clear of Foundry's side columns, with nothing folded away at 1600×900;
  - Move named with its key and dimmed while no token is selected; the pictures drawn by the module;
  - a button's name and key in Foundry's own tooltip (real mouse);
  - Foundry's light interface theme and a larger interface scale followed, and back;
  - the cube button in the v13 scene controls;
  - the overlay placement, with the sidebar and scene controls still clickable;
  - the scene loading into 3D.
- **Live sync from Foundry:**
  - `updateWall` door swings;
  - `updateToken` and the `refreshToken` animation;
  - darkness changes.
- **Real mouse clicks in 3D:**
  - clicking a standee to control the token;
  - clicking a square to move it;
  - the hover ruler (Foundry measurement);
  - right-click on a standee opens the Token HUD at its normal size;
  - right-click to release;
  - clicking a door to open it.
- **Tactics movement:** selecting only selects; a second click, M or the Move button turns move mode on; blue and red squares, walls limiting the blue area, the keyboard cursor, the path arrow, Enter walking the token along Foundry waypoints and ending move mode, a floor click outside move mode ignored, a far square refused, Esc clearing the range.
- **Light on the tokens:** the colour of a token's picture measured in 2D and in 3D at dusk, by a torch, in a blue light, in a dark room and with darkvision.
- **Combat movement (player):** move mode turns on at the start of the player's turn, the blue shrinks after walking 2 squares, and resets on the next turn.
- **GM tools:** height paint saved to the scene flag, plus undo; heights painted right before switching scene saved on their own scene.
- **Heights as a file:** a real download and a real file choice: the exported drawing, the same heights recognised (also in a scene exported by Foundry), the question before replacing, another size and unit stretched to the scene, undo, and files that cannot be used.
- **Walls modes:** The Sims cutaway by default (front walls cut, back walls up, caps drawn), following the camera when it turns around; walls down and up; the mode saved as a client setting.
- **Wall look:**
  - walls inherit the map by default;
  - the wall and door texture settings apply live, and textures uploaded to Foundry load;
  - the Wall config sheet shows the **3D texture** field, and saving the sheet stores the flag, which overrides that wall in 3D;
  - doors keep their own look (the wooden door, or the door texture) and open flat against the wall end; the bulk tool gives walls the wall texture and doors the door texture.
- **As a player:**
  - the Shift+V keybinding;
  - fog of war;
  - Foundry's `isVisible` for enemies and hidden tokens;
  - the secret door shown as a wall;
  - no GM tools;
  - actions refused while the game is paused;
  - moves through walls refused, while free moves work;
  - opening a door, which reveals the next room in the fog;
  - a locked door staying locked;
  - the GM closing a door and the player's 3D door following.
- **Demo scene:**
  - one click on the welcome card makes it, shows it to the GM and keeps the 3D view open;
  - its walls, doors, tokens, pictures, props and lights line up with the map, and the scene has its heights and the Dungeon look;
  - every token has an actor of the game system's type: heroes for everybody, monsters for the GM;
  - asking again finds the same scene, and the player is not taken there.
- **Open for players:**
  - marking the scene opens the 3D view of the player on it, and not the GM's;
  - the scene drawn again does not reopen a view the player closed, and a player arriving at the scene gets the view;
  - the GM's button opens the player's view and says how many players were asked;
  - a player who turned the option off is left alone.
- **Ping from 3D:**
  - holding the real mouse still on the ground pings that spot through Foundry after half a second, and not before;
  - a click or a camera drag is not a ping;
  - the player's 3D view shows the GM's ping, and a pull ping moves its camera to the spot.
- **Help and diagnostics:** the Help tab with its buttons and links; *Copy diagnostics*, through the window's own button, gives the versions, the graphics card, the frame rate, the settings and the modules, without the world, scene or user names and without the path of a custom texture.
- **v14 levels:**
  - both levels are read;
  - viewing the ground hides the floor above it, with its wall and token;
  - the selector starts at the viewed level;
  - an upper token stands at its level's height;
  - switching the viewed level in Foundry keeps the 3D view open and follows it;
  - the roof height follows the viewed level;
  - editing a level rebuilds the view;
  - a player does not see a token on another level.
- No console errors from the module, and **no deprecation warnings caused by the module**. This check found a v13 one, `TileDocument#overhead`, which is fixed now.

Running it against real Foundry found bugs that the mock could not:
- **Toggle fired twice.** In v13 the cube button opened and immediately closed the view, because v13 calls both `onChange` and the legacy `onClick`.
- **Toolbar hidden by notifications.** Foundry's notifications (top centre) covered the toolbar, so it moved to the bottom centre.
- **Content visible while loading.** For a player, tokens and the map were visible for a moment while the scene loaded. Players now start fully fogged and hidden until the first visibility update.
- **Light grey sky.** The default scene colour made the 3D sky light grey; it is darkened now.
- **v14-specific findings:**
  - Scene colour, background and roof height moved into levels.
  - Tokens on other levels have no placeable, so falling back to "not hidden" would have leaked them to players.
  - The Wall config body is now a scrollable `.standard-form`, so the 3D texture field goes inside it.
  - The test harness itself had to change: v14 creates worlds through `/create`, and the join form field is `userId`.
- **A module's messages need the server to know about them.** *Open for players* passed on the mock and failed on the real server. Foundry only passes a module's socket messages on when `module.json` says `"socket": true`, and it reads that when the server starts (or when Foundry itself installs or updates the module). A server started before the line was added dropped the request without a word.
- It also confirmed real behaviour that the module already handled. Foundry chooses its own padding (`sceneX` was 300, not 200), and the module uses `canvas.dimensions`. In v13, `token.x` changes during the movement animation.

How to run it yourself (Windows, portable Foundry):

```powershell
# a separate data folder: Config/license.json (copy of yours), Config/options.json,
# Data/systems/<system>, Data/modules/foundry-3d-view -> this repo (junction)
node "<Foundry>/App/resources/app/main.mjs" --dataPath="<testdata>" --port=30013 --noupnp --noupdate
$env:FOUNDRY_URL="http://localhost:30013"; $env:FOUNDRY_SYSTEM="ordemparanormal"; npm run e2e
```

Foundry v14 needs Node 24: run the installed app's `resources/app/main.mjs` as above, with `FOUNDRY_SYSTEM=CoC7` or any v14 system. (Foundry v13 needs Node 20 to 22 and refuses Node 24; a portable Node 22 works.) Restart the server after changing `module.json` by hand: Foundry reads it when it starts.

Other layers:
1. **Unit tests** (`npm test`, 250, vitest). They cover the pure logic: coordinates, walls and doors, heights, brush and undo, the height file, the auto pass, the terrain mesh, line of sight and fog, the cutaway (rooms, front/back walls, walls hiding tokens), lights, tiles, levels, measurement, the scene model, the demo scene's documents, when the view may open by itself, the diagnostics text, and the toolbar's layout (where it docks, what folds away), 3D characters (size, animations, facing), and which picture a token shows (its own or the portrait).
2. **Dev page** (`dev/index.html`). The renderer, toolbar and interaction on a generated sample dungeon, with no Foundry needed.
3. **Mock Foundry harness** (`dev/foundry-mock.html`). The real module runs against fake Foundry globals, as GM, as a player, and with v14-style levels.
4. **Headless self-tests** (`npm run selftest`, 518 checks over 5 pages). They include losing the WebGL context and getting it back, and a performance page: a 120×120 map with 2400 walls and 150 tokens loads in about 0.7 s and renders a frame in about 10 ms on the RTX 4060.

### Compatibility test (real Foundry + other modules)

`node tools/foundry-compat.mjs` (with `FOUNDRY_URL`) runs against a real server with Sequencer, Carousel Combat Tracker (combat-tracker-dock), Token Action HUD core, socketlib and lib-wrapper enabled. It checks:
- a real Sequencer `stretchTo` effect is mirrored in 3D between the two tokens, and removed when it ends;
- starting combat and taking the next turn mark the active combatant and pan the camera to it;
- the combat tracker and the combat dock stay visible above the 3D view;
- with the sidebar open, the 3D toolbar keeps clear of the hotbar, the sidebar and the chat input;
- right-clicking a standee opens Foundry's Token HUD over it;
- the module logs no errors.

All 12 checks pass on v14.

### Still unverified
- **Other graphics cards and other systems.** The browser runs now draw on a real graphics card, but only one: an NVIDIA RTX 4060 on Windows (through ANGLE and Direct3D 11). Integrated graphics, AMD and Apple hardware, Linux and macOS are untested. Only CoC7 (v14) is tested now; Ordem Paranormal (v13) has not been run since the 0.14 release.
- **Losing the graphics context for real.** The recovery is tested with the browser's own switch for it (`WEBGL_lose_context`), not with a driver reset or a laptop waking up.
- **3D characters straight from Tripo.** They are tested with a rigged test character uploaded to Foundry and, on the dev page, with public sample models (rigged, textured, animated). No file exported by Tripo itself has been tried yet.
- **Open for players with many players.** It is tested with one player session next to the GM's.
- **v14 levels:** level `visibility.levels` (seeing other levels through a level) and the level `fit`/`scale`/`rotation` texture options are not used. Each level's image is drawn over the whole scene rectangle, offset by `textures.offsetX/Y`.
- **Floor textures on a real scene without a map.** The test scene has a background image, so the floor texture is only exercised on the dev page.

## Development

```sh
npm install          # three + vitest (dev only)
npm test             # unit tests
npm run selftest     # headless browser checks: dev page, mock Foundry (GM, player, levels), performance
npm run e2e          # end-to-end against a running real Foundry server (see above)
node tools/foundry-compat.mjs   # compatibility with Sequencer / combat dock / Token HUD (real server)
npm run screenshot   # renders dev/screenshots/*.png
npm run demo         # rebuilds the demo scene's files (assets/demo) from the sample scene
npm run animation    # records dev/screenshots/demo.webp, the animation at the top of this page
npm run dev          # static server → http://localhost:8173/dev/  (and /dev/foundry-mock.html, /dev/perf.html)
npm run vendor       # re-copy three.js from node_modules into vendor/three
npm run build        # dist/foundry-3d-view.zip + dist/module.json for the current version
npm run release -- 0.3.2   # bump version, commit, tag v0.3.2, push, create the GitHub release
node dev/make-sample.mjs   # regenerate dev/sample-scene.json
```

The browser tools (selftest, e2e, screenshot, demo, animation) draw on the graphics card; set `F3D_GL=software` to draw in software instead, and `BROWSER=<path>` to pick the Chrome or Edge to use.

Dev page URL params: `?player=1` (fog and vision on), `?topdown=1`, `?cutaway=1` (The Sims cutaway), `?cut=up|cutaway|down`, `?paint=1`, `?az=<deg>`, `?select=hero&hover=11,5`, `?scene=demo` (the module's demo scene instead of the sample).
The page's buttons simulate the Foundry hooks: door update, token move, player view, darkness.

Screenshots (`dev/screenshots/`):

| File | What it shows |
|---|---|
| `demo.webp` | The animation at the top of this page: the demo scene on the dev page, recorded by `npm run animation` |
| `dev-page-orbit.png` | GM orbit view with the roof, balcony and lights |
| `dev-page-topdown.png` | Top-down view |
| `dev-page-theme-dungeon.png`, `dev-page-theme-village.png`, `dev-page-theme-scifi.png` | Ambience themes (the scifi one with rain) |
| `dev-page-library.png` | The built-in texture library (colour and relief maps) |
| `dev-page-walls-texture.png` | Wall look "texture": bricks on walls, a planks image fitted on the doors |
| `dev-page-walls-map.png` | Wall look "inherit from the map" |
| `dev-page-cutaway.png` | The Sims cutaway: front walls of each room cut, back walls up |
| `dev-page-ruler.png` | Ruler with distance |
| `dev-page-fog.png` | Player fog, top-down |
| `dev-page-player.png` | Player fog, in perspective |
| `dev-page-paint.png` | Height paint mode |
| `foundry-mock-gm.png` | The real module in the mock Foundry, as GM |
| `foundry-mock-player.png` | The real module in the mock Foundry, as a player |
| `foundry-real-v14-gm.png` | **Real Foundry v14**: the GM with the 3D view open |
| `foundry-real-v14-ruler.png` | Real Foundry: a selected token and the hover ruler |
| `foundry-real-v14-drag-ruler.png` | Real Foundry: dragging a token, with its squares and the distance |
| `foundry-real-v14-cutaway.png` | Real Foundry: The Sims cutaway |
| `foundry-real-v14-walls-texture.png` | Real Foundry: textured walls |
| `foundry-real-v14-theme-dungeon.png` | Real Foundry: the Dungeon theme |
| `foundry-real-v14-library.png` | Real Foundry: the texture library window |
| `foundry-real-v14-wall-config.png` | Real Foundry: the "3D texture" field in the Wall config sheet |
| `foundry-real-v14-toolbar.png`, `foundry-real-v14-toolbar-light.png`, `foundry-real-v14-settings.png` | Real Foundry: the toolbar above the hotbar with the Build strip open, the same in Foundry's light interface theme, and the "Configure 3D View" window |
| `foundry-real-v14-demo.png` | Real Foundry: the scene made by "Create demo scene" |
| `foundry-real-v14-player.png` | Real Foundry: the player view with fog |
| `foundry-real-v14-player-door.png` | Real Foundry: the player after opening the door from 3D |
| `foundry-real-v14-foundry-lighting.png`, `foundry-real-v14-gm-token-vision.png` | Real Foundry: lighting sampled from Foundry, and the GM seeing through a token's eyes |
| `foundry-real-v14-weather-rain.png` | Real Foundry: scene weather as 3D particles |
| `foundry-real-v14-levels-ground.png` | v14: viewing the ground level, with the balcony hidden |
| `foundry-real-v14-levels-upper.png` | v14: after switching to the balcony level in Foundry |
| `foundry-real-v14-levels-player.png` | v14: the player on the ground, with the archer upstairs hidden |
| `foundry-real-v14-sequencer.png` | v14: a Sequencer fire effect (stretchTo) mirrored in 3D |
| `foundry-real-v14-combat.png` | v14: combat, with the active combatant ringed, the tracker and the combat dock on top |
| `foundry-real-v14-token-art.png` | v14: the "3D model" window with the actor's portrait chosen instead of the token's picture |
| `foundry-real-v14-model-window.png`, `foundry-real-v14-model.png` | v14: the "3D model" window with its preview, and the test character in the scene |
| `foundry-real-v14-token-hud.png` | v14: Foundry's Token HUD over the 3D standee |
| `foundry-real-v14-heights-import.png` | v14: importing heights drawn on a grid of another size, with the Build strip open |
| `dev-page-fire-emblem.png` | Tactics movement: blue reachable squares, red attack band, yellow path arrow and the grid cursor |
| `dev-page-tactics.png` | Tactics (FFT-style) camera with billboard sprites, window glass, a half wall and 3D props |

### Releasing a new version

Run `npm run release -- <version>`. It needs a clean working tree and the `gh` CLI logged in. It:
1. writes `version`, `manifest`, `download`, `url` and `bugs` into `module.json` (and the version into `package.json`), then commits;
2. builds `dist/foundry-3d-view.zip`. The zip holds only the runtime files (`module.json` at its root, plus `scripts/`, `styles/`, `lang/`, `assets/`, `vendor/`, `LICENSE`, `README.md` and `LEIAME.md`), and its paths use forward slashes so Linux servers can install it;
3. tags `v<version>`, pushes `main` and the tag, and creates the GitHub release with `module.json` and the zip as assets.

Foundry reads `manifest` (`releases/latest/download/module.json`) to look for updates, and `download` (the zip of that exact version) to install. **The repository must be public** for Foundry to download the files.

The install and update path was tested against a real Foundry v13 server. It installed 0.3.1 from a manifest URL, updated it to 0.3.2, and opened the 3D view from the installed zip.

### Layout

```
module.json
scripts/main.mjs               settings, keybinding, scene control, API
scripts/foundry/controller.mjs overlay, scene loading, Foundry hooks (Foundry-only code lives in scripts/foundry)
scripts/foundry/controller-actions.mjs, controller-play.mjs, controller-vision.mjs
                               parts of the same controller class (what a click does; spell areas, targets, labels,
                               pings and combat; lights, visibility and fog), with controller-helpers.mjs
scripts/render/view3d.mjs      three.js renderer (knows nothing about Foundry): scene loading, camera, picking, the frame loop
scripts/render/view-walls.mjs, view-tokens.mjs, view-terrain.mjs, view-lighting.mjs
                               parts of the same View3D class (walls and doors, tokens, the ground, light and shadows),
                               added to it by core/mixin.mjs
scripts/render/characters.mjs  3D character models: loading, animated copies, the window's preview (pure parts in
                               core/character.mjs); the window itself is foundry/model-picker.mjs
scripts/render/cutaway-view.mjs  which walls the cutaway lowers each frame (pure parts in core/cutaway.mjs)
assets/textures/               the library pictures (WebP)
assets/demo/                   the demo scene: scene.json and its pictures (built by tools/make-demo.mjs)
scripts/foundry/demo-scene.mjs, open-for-players.mjs, diagnostics.mjs
                               "Create demo scene", "Open for players" and "Copy diagnostics"; what they decide
                               is in core/demo-scene.mjs, core/auto-open.mjs and core/diagnostics.mjs
scripts/render/shaders.mjs     GLSL snippets (fog, sampled lighting, wall UV modes)
scripts/core/quality.mjs       quality presets + low-FPS detector
scripts/foundry/settings-menu.mjs  the tabbed "Configure 3D View" window
scripts/ui/hud.mjs             toolbar + GM height painter (plain DOM); its pictures are in ui/hud-icons.mjs,
                               where it docks and what folds away in core/toolbar.mjs, and the boxes of
                               Foundry's interface it keeps clear of in foundry/interface.mjs
scripts/foundry/height-files.mjs  the Import and Export buttons of the height painter; the file itself is in
                               core/height-file.mjs, and the browser's download and file window in ui/files.mjs
scripts/ui/interact.mjs        click to select / move / open doors, hover ruler
scripts/core/*.mjs             pure logic, unit-tested: coords, heights, walls, terrain, vision, scene-extras, scene-model
vendor/three/                  three.module.js, three.core.js, OrbitControls.js (import rewritten), LICENSE
dev/                           dev page, mock Foundry harness, perf page, sample scene, art, screenshots
tools/                         release, the tests in a browser and on real Foundry, screenshots, the demo scene, the animation
tests/                         vitest
LEIAME.md                      the short guide in Portuguese
```

Coordinates: one world unit is one grid square. World x = canvas x, world z = canvas y, and y is up.
The origin is the centre of the scene rect. Vertical values are in grid distance units divided by `grid.distance`.

## Known limits and next ideas

- **Fog is per square.** Edges are softened by filtering, but it is not the exact vision polygon.
- **Lights** don't cast shadows of the tokens and props in 3D (only the sun does); walls stop them as in Foundry. A light's own luminosity, contrast, saturation and shadows settings (the Advanced tab) don't change the picture under it in 3D.
- **Cutaway rooms come from the walls.** An enclosed area only counts as a room when it has a door on its edge or a token inside, so blocks of solid rock (common on dungeon maps) are left alone; a sealed, empty secret room is treated the same until someone is in it.
- **Shadows** come from one sun. Roofs neither cast nor take them.
- **Upper levels** (v14) are drawn from each level's own image; a level without an image has no floor in 3D, so the floor texture only covers the ground.
- **Doors and tokens** are separate meshes. That is fine for normal scenes; a map with hundreds of doors adds draw calls.
- **Not done yet:**
  - token rings / dynamic ring art;
  - a sloped stair or ramp tool;
  - drawing spell areas from inside the 3D view (they are made in 2D and shown in 3D);
  - sharing the GM's camera with the players (*Open for players* opens the view, each player keeps their own camera).

## License

MIT for this module's code (see `LICENSE`). The pictures in `assets/textures` were generated with AI (Google Antigravity CLI) for this module and are released under the same terms. The demo scene's pictures (`assets/demo`) are drawn by this module's own code (`dev/art.mjs`). three.js is MIT, © three.js authors (`vendor/three/LICENSE`). Some of the toolbar's pictures are icons from [Font Awesome Free](https://fontawesome.com) 6.7.2 (CC BY 4.0, © Fonticons, Inc.), kept as path data in `scripts/ui/hud-icons.mjs`; the others are drawn for this module.
