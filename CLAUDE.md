# Dream House Builder – working notes

Hebrew-first (RTL) browser game: design houses in 2D, view/furnish in 3D, walk inside with a character.
Product requirements: `docs/requirements.md`. Architecture + roadmap: `docs/architecture.md`.

## Commands
- `npm run dev` – Vite dev server (port 5173)
- `npm test` – Vitest unit tests (`tests/`)
- `npm run build` – `tsc --noEmit` + production build into `dist/` (relative base, static hosting friendly)

## Conventions
- All lengths in meters, angles in radians. Plan `(x, y)` maps to 3D `(x, z)`; +Y is up.
- Furniture: origin at footprint center on the floor, front faces local +Z. Plan rotation θ ⇒ `rotation.y = -θ`.
- `Project` in the Zustand store is the single source of truth; never mutate it outside `update()` (Immer).
  Use `{ transient: true }` + one `checkpoint()` for drags so a gesture is one undo step.
- Rooms are derived from walls (`model/graph.ts`), never stored. Room styling is anchored by a point (`RoomStyle`).
- `src/catalog/types.ts` and `src/materials/types.ts` are contracts – extend with optional fields only.
- Assets: most content is procedural. Real assets (GLB models, PBR textures, HDRIs) may be used where they matter most; they are
  downloaded once, compressed and committed under `public/assets/` (loaded with `src/assets/loader.ts`, never fetched from the
  internet at runtime), CC0 or CC-BY only, each listed in `public/assets/CREDITS.md`. Builds must stay synchronous with a
  procedural fallback (Node tests have no DOM/fetch).
- UI strings are Hebrew; keep code, comments and identifiers in English.
- The saved file format is versioned (`version: 2`); structural changes need a migration in `io/storage.ts#parseProject`.
- Saving is per browser (localStorage, no server). Several tabs may have the same project open: only a tab's own changes
  are saved (`flushSave`), every save carries a revision, a clean tab follows saves from other tabs and a tab whose save
  would erase another tab's work keeps it as a copy (`io/storage.ts`, end of `store/store.ts`). Player progress and game
  records are merged on write, never overwritten.
- Two edit scopes: `site` (neighborhood map; items in site coordinates) and `building` (inside one building; building-local
  coordinates). Convert with `toSite` / `toLocal` from `model/types.ts`.
- Balconies (`Level.balconies`, optional) hang on an exterior wall by `wallId` + `offset` (+ `side`); all geometry is in
  `model/balcony.ts` (pure), 3D in `render3d/buildBalcony.ts`, editing in `store/balconyActions.ts` (adding one also adds a
  door out). In walk mode decks extend the floors and railings are walk walls.
- Stairs and vehicles are catalog items (`stair` / `vehicle` on `FurnitureDef`, both `noBake`). Kit `box()` takes the height of
  the box's BOTTOM, not its center.
- Lifts (`lift` on `FurnitureDef`, `catalog/items/lifts.ts`) stand on one level and serve the levels above up to `item.liftTop`;
  slab cuts and plan hints in `model/liftPlan.ts`, walk-mode rides in `render3d/Lifts.ts` driving `userData.lift` (play state only).
- Vehicles in walk mode: every catalog vehicle is in the picker (B / "🚗 כלי רכב", `src/game/vehicleMenu.ts`); summoned and
  borrowed (traffic) vehicles are play state (`WalkVehicle.transient`), never written to `Project`. Mini-games use
  `engine.summonVehicle(catalogId, { at?, heading?, mount? })` / `dismissVehicle()`; spawn / exit spots come from
  `render3d/vehicleSpots.ts` (never in walls, boxes, water). Q = siren / tune (`VehicleSpec.special`), H = horn.
- Driving: motor vehicles run the pure `physics/vehicleSim.ts` (class params in `physics/vehicleParams.ts`, the engine fitted to the real 0–100 / top speed table `PERF` by `tunedParams`) through `render3d/drive/MotorDriver.ts`; Space = handbrake (bikes and boards hop). Damage (`physics/damage.ts`, reads `userData.vehiclePart` tags), tyre marks and repairs (X) are play state in `render3d/drive/`; the easy / realistic assist is a device setting (`store/driveSettings.ts`, localStorage `dhb.drive`).
  Speeds are real: read `topSpeedOf` / `simplePerf` / `paceOf`, never `vehicle.maxSpeed`; games tune with `perf` / `limit` (`VehicleTune`). Walk mode runs in `render3d/gameTicks.ts` ticks (≤ 50 ms, frame-rate independent).
- Aircraft: catalog vehicles with `VehicleSpec.aircraft` (`catalog/items/aircraft/`, rig in `rig.ts`), flown by the pure `physics/flight.ts` through `render3d/flight/FlightSystem.ts` (arrows pitch / roll, Z/X yaw, 1–5 power, E auto-lands); airfields and roof helidecks are site props installed by `model/airfields.ts#installAirfields` (idempotent, also from "להרחיב לעיר").
- Placed items can be resized and mirrored (`item.size`, `item.mirror`); always read sizes through `itemSize(def, item)` and
  item-local points through `src/catalog/placed.ts` (never `def.size` / `def.seats` / `def.light` directly for a placed item).
  `parametric` items rebuild at the size and publish `userData.anchors`; the rest are stretched (docs/catalog-authoring.md).
- Walk-mode behaviour of items is declared with `FurnitureDef.actions` + animated `Kit.part(...)` pieces and run by
  `render3d/Interactions.ts` (guide: `docs/catalog-authoring.md`). Self-simulating things carry a runtime in `userData`:
  play equipment (`ride` + `userData.ride: RideRuntime`) and realistic pets (`pet` + `userData.pet: PetRuntime`).
  Play state (lamp on, tap running, ball/pet position) is never written to `Project`.
- Time of day is a continuous hour in `view.timeOfDay`; `Atmosphere` derives sun, sky and `night` (0..1) from it.
- Player progress (avatar look, sticker album, stars) lives in `src/game/progress.ts` (localStorage `dhb.player`), not in the project file.
- Two procedural sound engines: `sound` (`src/audio/sound.ts`: item effects, instruments, music) and `audio`
  (`src/audio/index.ts`, contract `src/audio/types.ts`: footsteps, ambience, vehicles, game sfx). Both stay silent until the first user gesture; mute both together.
- Lamps do not own `PointLight`s: `LightManager` assigns a pool of 8 lights to the nearest lit sources.
- Shaders are compiled ahead of the frame by `render3d/render/ShaderWarmup.ts` (new objects wait on layer 31 until ready: never
  use layer 31 elsewhere). Keep the light count / types constant at runtime (every change recompiles every program); a light
  that joins the scene by itself needs a `warm.variants` entry (see `WindowLights.flipVisibility`).
- Quality: "auto" (default) starts by the device tier (`render3d/render/deviceTier.ts`) and steps down / carefully back up via
  `render3d/render/AdaptiveQuality.ts` (resolution first); the idle editor draws less often. Downloads follow the network tier
  (`src/assets/tiers.ts`): every new texture needs a `*-lo.webp` half-size copy (`loader.ts#tieredPath`).
- Streaming: fetch assets via `loader.ts` (queue in `assets/downloads.ts`; preloads `PRIORITY.ahead`), swap models in with
  `applySoon(fn, placeOf(root))`, never straight from a promise. Lost requests are asked for again until they arrive
  (`assets/lost.ts`; a promise may stay pending for minutes): pass `tries` for a piece others wait for but can do without. Offline / installable: `src/pwa/` (build writes `sw.js`).
- Terrain (optional `Site.terrain`, `model/terrain/`): only features are stored (hills, ridges, flats, lakes, streams, paths,
  patches, forests); heights, surfaces, water and trees are derived by `TerrainField` (`makeTerrainField(site, geom)`, memoised).
  The city, roads and areas stay level (`wildness` 0). 3D `render3d/terrain/`, 2D `editor2d/terrainMap.ts`, Rapier heightfields
  per 64 m chunk in `physics/world.ts`. The sample's open country is `model/terrain/wilds.ts#installWilds` (idempotent).
- Water (`render3d/render/Water.ts`): one material for every lake, stream and pool; lakes and streams get their depth and current from
  `render3d/terrain/waterGeometry.ts` (measured within the frame budget). The wild grass and flowers of the open country are
  `render3d/terrain/Meadow.ts` (one instanced draw round the camera, how much follows the quality). The sky's clock is `Atmosphere.ts#skyClock`:
  `atmosphere.night` = lamps and people, `atmosphere.dark` = the sky itself (later).
- Boats: catalog vehicles with `VehicleSpec.boat` (`catalog/items/boats.ts`), pure `physics/boat.ts`, driven by
  `WalkController#driveBoat` through `walk.waterAt` (`Engine#waterOf`: terrain water or a painted water area). No Rapier body;
  exit only near a shore / pier; summoned boats spawn via `vehicleSpots.ts#findWaterSpot`.
- Streets: grid cells `Site.roads` + the optional network `Site.streets` (curves, junctions, roundabouts, bridges); every consumer
  reads both through `model/roads/query.ts#roadQuery(site)` (ground, lanes, walk decks). 3D `render3d/roads/`, editing `model/roads/edit.ts`.
- Neighborhood mini-games: `src/game/minigames/` (contract `types.ts`, one folder per game, venues installed into plots by
  `plots.ts#installVenue`, runtime `render3d/MiniGames.ts`). Game modules are imported by `sampleProject()`: never import
  `store/store.ts` from them at module level (circular import) – use the `MiniGameContext`. Vehicle games list their
  vehicles by catalog id in `MiniGameDef.vehicles`; shared helpers (round-owned objects, vehicle choice) are in `gkit.ts`.
- Magic furnishing ("לרהט לי את החדר"): pure engine `src/model/furnish/` (`furnishRoom`; recipes per room kind, 6 styles, placement
  scored in `layout.ts`), session store `store/furnish.ts` (one undo step per session), panel `ui/FurnishPanel.tsx`. What a room is
  for is guessed in `model/home/roomKind.ts`; new catalog items join by adding their id to a recipe.
- Residents: `Building.family` (optional id, `game/residents/families.ts`) is the only thing saved; wishes and hearts are derived from
  `model/home/facts.ts#houseFacts` + `game/residents/wishes.ts` (rules, nothing stored). In walk mode `render3d/residents/Residents.ts`
  (lazy, only the nearest inhabited house within 24 m, ≤ 5 people) runs a daily schedule (`day.ts`) on a grid path finder (`nav.ts`).
  Families the player makes are in `game/residents/own.ts` (localStorage `dhb.families`, never in a project, backup or house file: names
  are private); look every id up with `game/residents/find.ts#familyById`. Who stands where in a welcome: `game/residents/gather.ts`.
- One house as a file (`io/houseFile.ts`, format `dream-house-builder-house`): `cleanHouse` builds a new object from checked values, both
  when writing (privacy) and reading (untrusted). A new field of `Building` / `Level` / `FurnitureItem` must be added there or it is lost.
  Free ground for it: `model/freePlot.ts`. The plan on paper: `editor2d/planSheet.ts` (millimetres; `outlined()` = colouring page).
- Photo album (`io/photos.ts` = own IndexedDB `dhb-photos`, `store/photos.ts` = list + which photo hangs in which frame, localStorage
  `dhb.photos`): photos and what hangs where stay in this browser. The project only holds the empty frames (`catalog/items/photoFrames.ts`,
  action `photo`), so never put a photo id into `Project`. All frames share one atlas texture and one material (`render3d/photos/FramePhotos.ts`).
- Holidays and seasons: `model/calendar/` (pure: Hebrew calendar, which holiday, `porch.ts` = the front door as a place to decorate),
  choice in `store/festive.ts` (localStorage `dhb.festive`), 3D `render3d/holidays/` (tours only, lazy; one still mesh per 90 m of
  neighborhood with vertex colours, `decor.ts` holds what each holiday looks like). Nothing of it is in the project; no decoration on fasts or
  days of remembrance. Fires and candles are `LampSource`s for the pool of `LightManager`, never lights of their own.
- Neighbours' party (started from the same dialog): `render3d/holidays/Party.ts` (lazy), guests from `game/residents/guests.ts`, open ground
  from `model/calendar/ground.ts#partySpot`, state for the HUD in `store/party.ts`. Play state only: it ends with the tour, when a mini-game
  starts or when the player walks away.
- Tracing a real plan: picture in IndexedDB (`io/pictures.ts`, never in the project or the backup), `store/trace.ts` hooks into the plan
  view through `editor2d/underlay.ts`; walls are read out of the picture by the pure `model/trace/detect.ts`.
- Panels at the bottom of the stage set the CSS variable `--dock` (their height) on `.stage`; the viewport ends above it (`ui/home.css`).
- Vehicle workshop ("🛠️ בונים כלי"): a design is data (`src/craft/design.ts`, checked by `cleanDesign`), kept in this browser
  (`craft/garage.ts`, localStorage), never in the project. One pure chain reads it: `shape.ts` (geometry) → `model.ts` (masses, wings, thrust)
  → `analyse.ts` (what the mechanic says, one-tap fixes) and `sim.ts` (6-DOF flight / water / wheels) or `road.ts` (→ `physics/vehicleSim.ts`);
  `pilot.ts` test-flies it. Editing operations are in `edit.ts` (pure), 3D in `craft/build/`, UI in `ui/workshop/` (lazy; own small renderer).
  In the world a design is the catalog id `craft-…`: `await craftReady()` before summoning it or asking for its picture. Friends' files: `craft/file.ts`.
- Neighbour missions: `src/game/missions/` (story in `list.ts`, pure rules in `machine.ts`, places resolved at runtime by
  kind with fallbacks in `places.ts`), runtime `render3d/Missions.ts`, journal `ui/MissionsHud.tsx`. Progress is the
  `missions` field of player progress (merged per mission across tabs), never the project.
- Physics (walk mode only): Rapier in `src/physics/`, loaded lazily when walk mode starts. Mass/behaviour per catalog item is
  inferred in `src/physics/profile.ts` (optional `physics` field overrides). Moved / toppled props are play state: never written
  to `Project`, reset when walk mode ends.
  Crash response (no levering up, `crashBounce`, throws) is in `physics/world.ts` (`holdDown`, `holdThrow`), floating / fording in
  `physics/water.ts`, balls in `physics/ball.ts`, how passers-by take a near miss or a bump in `render3d/drive/nerves.ts`. Crash tests: `tests/crashKit.ts`.
- Several sessions may push to `main`: `git fetch` and merge before pushing, never force-push.
- Agents working in parallel share one scratchpad directory: use a private subfolder and never `pkill` by a generic name.

## Verifying visual changes
Chromium + Playwright are preinstalled. Launch with
`--use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader` for WebGL, drive the app through
`window.__store` (Zustand store), `window.__walk`, `window.__progress` and `window.__engine`, and look at screenshots before claiming a visual change works.
