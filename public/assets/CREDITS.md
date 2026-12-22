# Asset credits and licences

The two road cars in `vehicles/road/` are original approximations generated locally by `npm run cars` from the project geometry. They contain no third-party car meshes and are not manufacturer scans.
`vehicles/road/car-fiat500-2016.glb` (פיאט 500) is likewise original geometry built by `npm run cars` (recipe `tools/assets/road/fiat500.mjs`): no third-party meshes, logos or wordmarks.
`vehicles/road/car-mx5-2019.glb` (Mazda MX-5 ND2) is generated the same way from original procedural geometry (`src/catalog/items/road/mx5*.ts`, `tools/assets/road/mx5.mjs`): no third-party meshes, textures, logos or scans.
`vehicles/road/car-defender110-2020.glb` (Land Rover Defender 110) is made the same way (`npm run cars -- defender`, from published dimensions only): no third-party meshes or textures, no logos or lettering.

Every other file under `public/assets/` was downloaded once, converted for the web and committed; nothing is fetched
from the network at runtime. All files are **CC0 1.0** (public domain dedication) except the oak and bush
models (`plants/oak*.glb`, `plants/bush*.glb`), which are **CC BY 4.0** and need the attribution below wherever
the game is published.

Conversion tools (not shipped): glTF-Transform (meshopt, quantization, WebP), Pillow (resizing, WebP, colour
grading), three.js `FBXLoader` / `GLTFExporter` (FBX → glTF), a small RGBE script (HDRI 2k → 1k).

## Vehicles – `vehicles/` (CC0)

From the Innerscene Free Parts Library (https://www.innerscene.com/tools/library – "everything is public domain
(CC0)", terms: https://www.innerscene.com/tools/library/terms). Obtained through the CC0 re-exports in
https://github.com/mohammedemara48-code/police-command (`public/models/`, CREDITS.md there), which already had the
interiors removed and a lighter `-lo` variant.

| File | Source model | Licence |
|---|---|---|
| `hatch.glb`, `hatch-lo.glb` (מכונית קטנה) | "Silver five-door compact hatchback", Innerscene – https://www.innerscene.com/tools/library/3d-parts/silver-five-door-compact-hatchback-6bf4a878 | CC0 1.0 |
| `sedan.glb`, `sedan-lo.glb` (מכונית משפחתית) | "White four-door sedan", Innerscene – https://www.innerscene.com/tools/library/3d-parts/white-four-door-sedan-1f271353 | CC0 1.0 |
| `van.glb`, `van-lo.glb` (מיניבוס) | "Passenger van with side windows", Innerscene – https://www.innerscene.com/tools/library/3d-parts/passenger-van-with-side-windows-474dd4a2 | CC0 1.0 |

Changes: scaled (hatch 0.94, sedan 0.95), centred, front turned to +Z, body joined per material, one wheel
re-pivoted on its axle (the game mirrors it for all four), textures dropped (the game assigns its own
materials), meshopt-compressed.

More Innerscene vehicles (same library and licence), converted with `tools/assets/process-vehicle.mjs`
(settings per model in `tools/assets/vehicles.json`). The original files were obtained through CC0 re-exports on
GitHub: https://github.com/gnouv-fpt/ChatAIProject (branch `PRN-dev`, `content-animations/models/`, original files
with their manifest), https://github.com/ahzs645/brandkit (`src/mockups/models/crew-cab-pickup.glb`, original
file) and https://github.com/Romkalis/VisuMap (`public/models/car-roadster.glb`, joined per material and
scaled up there – scaled back to its real 4.1 m here).

| File | Source model | Licence |
|---|---|---|
| `roadster.glb`, `roadster-lo.glb` (מכונית ספורט פתוחה) | "Generic convertible roadster", Innerscene – https://www.innerscene.com/tools/library/3d-parts/generic-convertible-roadster-05aace60 | CC0 1.0 |
| `pickup.glb`, `pickup-lo.glb` (טנדר) | "Crew-cab pickup with tonneau cover", Innerscene – https://www.innerscene.com/tools/library/3d-parts/crew-cab-pickup-with-tonneau-cover-059c14f0 | CC0 1.0 |
| `ambulance.glb`, `ambulance-lo.glb` (אמבולנס) | "Box-body ambulance", Innerscene – https://www.innerscene.com/tools/library/3d-parts/box-body-ambulance-dc8d7b19 | CC0 1.0 |
| `firetruck.glb`, `firetruck-lo.glb` (כבאית) | "Fire engine (pumper)", Innerscene – https://www.innerscene.com/tools/library/3d-parts/fire-engine-pumper-ad69949b | CC0 1.0 |
| `citybus.glb`, `citybus-lo.glb` (אוטובוס עירוני) | "12 m low-floor city bus", Innerscene – https://www.innerscene.com/tools/library/3d-parts/12-m-low-floor-city-bus-8e3c7229 | CC0 1.0 |
| `panelvan.glb`, `panelvan-lo.glb` (משאית גלידה) | "High-roof cargo panel van", Innerscene – https://www.innerscene.com/tools/library/3d-parts/high-roof-cargo-panel-van-c4d5145f | CC0 1.0 |

Changes: front turned to +Z, origin at the footprint centre on the floor, the bus scaled to 0.88 and mirrored
(left-hand drive), split into tagged parts (body, bumpers, lamps, glass, interior), one wheel re-pivoted on its axle
(the bus also has its twin rear wheel), screws / sensors / bulbs dropped, simplified (full ≈30–45 % of the
triangles, wheels ≈30 %, `-lo` ≈5–10 % without the cabin), textures dropped (the game assigns its own materials), quantized and
meshopt-compressed.

Downloaded directly from the Innerscene library (same licence; each GLB also carries Innerscene's CC0 notice in
its `asset.copyright`) and converted the same way:

| File | Source model | Licence |
|---|---|---|
| `formula.glb`, `formula-lo.glb` (מכונית מירוץ פורמולה) | "Open-wheel single-seat race car with halo (generic formula style)", Innerscene – https://www.innerscene.com/tools/library/3d-parts/open-wheel-single-seat-race-car-with-halo-generic-formula-st-0b3a4561 | CC0 1.0 |
| `gtrace.glb`, `gtrace-lo.glb` (מכונית מירוץ GT) | "GT endurance race car (generic, numbers blank)", Innerscene – https://www.innerscene.com/tools/library/3d-parts/gt-endurance-race-car-generic-numbers-blank-8da589c4 | CC0 1.0 |
| `jeep.glb`, `jeep-lo.glb` (ג'יפ שטח) | "Generic 1940s 4x4 utility car", Innerscene – https://www.innerscene.com/tools/library/3d-parts/generic-1940s-4x4-utility-car-5d09c7cb | CC0 1.0 |
| `garbage.glb`, `garbage-lo.glb` (משאית זבל) | "Refuse collection truck", Innerscene – https://www.innerscene.com/tools/library/3d-parts/refuse-collection-truck-eeacf549 | CC0 1.0 |
| `motosport.glb`, `motosport-lo.glb` (אופנוע ספורט) | "Sport motorcycle", Innerscene – https://www.innerscene.com/tools/library/3d-parts/sport-motorcycle-e21e8303 | CC0 1.0 |
| `motocruiser.glb`, `motocruiser-lo.glb` (אופנוע כביש – צ׳ופר) | "Cruiser motorcycle", Innerscene – https://www.innerscene.com/tools/library/3d-parts/cruiser-motorcycle-96e47436 | CC0 1.0 |
| `motodirt.glb`, `motodirt-lo.glb` (אופנוע שטח) | "Dirt motorcycle", Innerscene – https://www.innerscene.com/tools/library/3d-parts/dirt-motorcycle-0a9c8589 | CC0 1.0 |
| `motoscooter.glb`, `motoscooter-lo.glb` (קטנוע וספה) | "Urban motor scooter", Innerscene – https://www.innerscene.com/tools/library/3d-parts/urban-motor-scooter-9dd945f9 | CC0 1.0 |

Changes: as above; also the driver's helmet dropped (formula), the jeep and the truck mirrored (driver on the
left), the motorcycles split into the frame and a steering group (fork, bars, lamps) with front and rear wheel
templates, bulbs / reflectors / chain rollers dropped. Numbers and stripes on the race cars are the game's own.

Aircraft from the same Innerscene library (CC0), downloaded from the library pages below and converted with
`tools/assets/process-aircraft.mjs` (settings per model in `tools/assets/aircraft.json`).

| File | Source model | Licence |
|---|---|---|
| `plane_trainer.glb`, `plane_trainer-lo.glb` (מטוס אימון) | "High-wing 4-seat light aircraft, tricycle gear", Innerscene – https://www.innerscene.com/tools/library/3d-parts/high-wing-4-seat-light-aircraft-tricycle-gear-a5cb4424 | CC0 1.0 |
| `plane_sport.glb`, `plane_sport-lo.glb` (מטוס ספורט אקרובטי) | "Low-wing 4-seat light aircraft", Innerscene – https://www.innerscene.com/tools/library/3d-parts/low-wing-4-seat-light-aircraft-6b6636a0 | CC0 1.0 |
| `plane_jet.glb`, `plane_jet-lo.glb` (מטוס סילון עסקי) | "Business jet, light, 6-seat, T-tail", Innerscene – https://www.innerscene.com/tools/library/3d-parts/business-jet-light-6-seat-t-tail-a8395995 | CC0 1.0 |
| `plane_sea.glb`, `plane_sea-lo.glb` (מטוס ימי) | "High-wing 4-seat floatplane, twin floats", Innerscene – https://www.innerscene.com/tools/library/3d-parts/high-wing-4-seat-floatplane-twin-floats-8fde8873 | CC0 1.0 |
| `heli_light.glb`, `heli_light-lo.glb` (מסוק קטן) | "Helicopter, light piston, 2-seat", Innerscene – https://www.innerscene.com/tools/library/3d-parts/helicopter-light-piston-2-seat-e5e67310 | CC0 1.0 |
| `heli_rescue.glb`, `heli_rescue-lo.glb` (מסוק חילוץ) | "Helicopter, medical (EMS), twin-engine, with skids", Innerscene – https://www.innerscene.com/tools/library/3d-parts/helicopter-medical-ems-twin-engine-with-skids-5fa54f51 | CC0 1.0 |
| `heli_police.glb`, `heli_police-lo.glb` (מסוק משטרה) | "Helicopter, light single-turbine, 5-seat", Innerscene – https://www.innerscene.com/tools/library/3d-parts/helicopter-light-single-turbine-5-seat-86b19f82 | CC0 1.0 |

Changes: reoriented (nose to +Z), origin at the footprint centre on the ground, the moving parts split off and
pivoted on their hinges / hubs (propellers, main and tail rotors, ailerons, flaps, elevator, rudder, the jet's
landing gear), the positions of the lamps and the pilot's seat measured into the file, textures dropped (the game
assigns its own materials and liveries), simplified, quantized and meshopt-compressed; `-lo` ≈30 % of the triangles
without the cabin.

## Plants – `plants/` (CC BY 4.0 – attribution required)

| File | Source | Author | Licence |
|---|---|---|---|
| `oak.glb` (עץ נשיר) | "Oak trees pack (17var, LODs, seasons, gameready)" – https://sketchfab.com/3d-models/oak-trees-pack-17var-lods-seasons-gameready-a5e4e64f9f1d4089bdcc6170a9333393 | LOLIPOP (@lolipop_1707) | CC BY 4.0 |
| `bush.glb` (שיח) | "Bush models pack (gameready, LODs)" – https://sketchfab.com/3d-models/bush-models-pack-gameready-lods-f2d9ffd3e6a94cf0b9464ccd66a4c2f8 | LOLIPOP (@lolipop_1707) | CC BY 4.0 |

**Attribution:** "Oak trees pack" and "Bush models pack" by LOLIPOP (@lolipop_1707), licensed under CC BY 4.0
(https://creativecommons.org/licenses/by/4.0/). Modified: one variant each, LOD0 + LOD1 only, converted from FBX
to glTF, textures resized to 1024 px WebP, meshopt-compressed. Obtained through the npm package
`com.mavrodiev.asset-library` 1.4.0 (its `Third Party Notices.md` lists the same source and licence).

## Generated plants – `plants/` (CC0)

Made for this game by an offline generator (space-colonisation branching, bark tubes, leaf cards on the twigs,
three levels of detail; `-lo` copies have the two lighter levels and half-size textures). Only the photographs
are third-party: leaf / twig / flower photos cut out of the Poly Haven atlases below, composed into twig cards
(1024 px RGBA WebP, colour-graded), and bark photos (512 px WebP colour + normal map). Hedge and flower-bed
plantings are generated the same way from the same leaf cards.

| File | Leaves / flowers from | Bark from | Licence |
|---|---|---|---|
| `olive.glb` (עץ זית) | "Shrub 02" – https://polyhaven.com/a/shrub_02 (Rico Cilliers) | "Bark Willow 02" – https://polyhaven.com/a/bark_willow_02 (Charlotte Baglioni) | CC0 1.0 |
| `lemon.glb` (עץ לימון) | "Island Tree 01" – https://polyhaven.com/a/island_tree_01 (Rob Tuytel, Rico Cilliers) | "Chinese Hackberry Bark" – https://polyhaven.com/a/chinese_hackberry_bark (Charlotte Baglioni) | CC0 1.0 |
| `ficus.glb` (עץ פיקוס), `hedge.glb` (גדר חיה), `ficus-potted.glb` (עציץ גדול) | "Island Tree 03" – https://polyhaven.com/a/island_tree_03 (Rob Tuytel, Rico Cilliers) | "Chinese Hackberry Bark" (as above) | CC0 1.0 |
| `pine.glb` (אורן ירושלים) | "Pine Tree 01" – https://polyhaven.com/a/pine_tree_01 (Rob Tuytel, Rico Cilliers) | "Pine Bark" – https://polyhaven.com/a/pine_bark (Dimitrios Savva) | CC0 1.0 |
| `cypress.glb` (ברוש) | "Fir Tree 01" – https://polyhaven.com/a/fir_tree_01 (Rob Tuytel, Rico Cilliers) | "Japanese Cedar Bark" – https://polyhaven.com/a/japanese_cedar_bark (Charlotte Baglioni) | CC0 1.0 |
| `flowers.glb` (ערוגת פרחים) | "Flower Gazania" – https://polyhaven.com/a/flower_gazania (James Ray Cock, Jenelle van Heerden); petals made neutral so the game can colour them | – | CC0 1.0 |

`oak-lo.glb` and `bush-lo.glb` are the CC BY models above with their textures halved (512 px).

## Furniture – `furniture/` (CC0)

Poly Haven models, joined per material, simplified with meshoptimizer, textures (colour, normal, AO / roughness /
metalness) resized to 1024 px WebP (`-lo`: 512 px and half the triangles), meshopt-compressed. The game stretches
them to the item's size and tints them by the item's colours.

| File | Source | Author | Licence |
|---|---|---|---|
| `sideboard.glb` (מזנון) | "Modern Wooden Cabinet" – https://polyhaven.com/a/modern_wooden_cabinet | Patrik Pangerl | CC0 1.0 |

## Texture sets – `textures/` (CC0)

Each set is `color.webp` (1024, ambient occlusion lightly baked in), `normal.webp` (1024, OpenGL convention) and
`rough.webp` (512), each with a half-resolution `*-lo.webp` copy (made here with Pillow, same licence) for slow
connections. Sources marked (D) were downloaded directly from Poly Haven (2k maps; normal maps of the
fine-grained ground sets are 512 px). Sources marked (M) came through the npm package `com.mavrodiev.asset-library` 1.4.0 (which
lists their origin and licence), (P) through https://github.com/mohammedemara48-code/police-command
(`public/textures/`, CC0).

| Folder | Used by finish | Source | Licence |
|---|---|---|---|
| `asphalt` | asphalt (neutral, darker, big stains evened out) | Poly Haven "Asphalt 04", Sergej Majboroda, Jenelle van Heerden – https://polyhaven.com/a/asphalt_04 (D) | CC0 1.0 |
| `grass` | grass (re-graded greener) | Poly Haven "Leafy Grass", Charlotte Baglioni – https://polyhaven.com/a/leafy_grass (M) | CC0 1.0 |
| `sand` | sand (colour matched) | Poly Haven "Playground Sand", eye-candy.xyz – https://polyhaven.com/a/playground_sand (D) | CC0 1.0 |
| `gravel` | gravel | Poly Haven "Gravel Floor 02", Dimitrios Savva, Jenelle van Heerden – https://polyhaven.com/a/gravel_floor_02 (D) | CC0 1.0 |
| `sandstone-blocks` | jerusalem-stone (colour matched) | Poly Haven "Sandstone Blocks 05" – https://polyhaven.com/a/sandstone_blocks_05 (P) | CC0 1.0 |
| `paving-stones` | pavers (sidewalks; graded to a light grey) | Poly Haven "Concrete Pavers 02", Amal Kumar – https://polyhaven.com/a/concrete_pavers_02 (D) | CC0 1.0 |
| `cobblestone` | cobblestone | Poly Haven "Cobblestone Square", Rob Tuytel – https://polyhaven.com/a/cobblestone_square (D) | CC0 1.0 |
| `soil` | soil | Poly Haven "Brown Mud Dry", Rob Tuytel – https://polyhaven.com/a/brown_mud_dry (D) | CC0 1.0 |
| `grass-dry` | grass-dry (colour matched) | Poly Haven "Withered Grass", Charlotte Baglioni – https://polyhaven.com/a/withered_grass (D) | CC0 1.0 |
| `park-path` | park-path (colour matched) | Poly Haven "Stony Dirt Path", eye-candy.xyz – https://polyhaven.com/a/stony_dirt_path (D) | CC0 1.0 |
| `pebbles` | pebbles | Poly Haven "River Small Rocks", Rob Tuytel, Rico Cilliers – https://polyhaven.com/a/river_small_rocks (D) | CC0 1.0 |
| `brick-red` | brick-red | ambientCG Bricks051 – https://ambientcg.com/view?id=Bricks051 (M) | CC0 1.0 |
| `brick-white` | brick-white | ambientCG Bricks060 – https://ambientcg.com/view?id=Bricks060 (M) | CC0 1.0 |
| `plaster` | stucco-white, stucco-sand (neutral grey, tinted per finish) | Poly Haven "Plaster Grey 04" – https://polyhaven.com/a/plaster_grey_04 (M) | CC0 1.0 |
| `marble` | marble-white | ambientCG Marble012 – https://ambientcg.com/view?id=Marble012 (M) | CC0 1.0 |
| `floor-tiles-large` | porcelain-grey | Poly Haven "Large Floor Tiles 02" – https://polyhaven.com/a/large_floor_tiles_02 (M) | CC0 1.0 |
| `floor-tiles-terracotta` | terracotta-tiles | Poly Haven "Floor Tiles 08" – https://polyhaven.com/a/floor_tiles_08 (M) | CC0 1.0 |
| `wood-planks` | oak-planks, walnut-planks (the grain cut into 15 cm x 0.9–1.5 m planks with joints, calmer contrast; walnut tinted) | ambientCG Wood048 – https://ambientcg.com/view?id=Wood048 (M) | CC0 1.0 |
| `carpet` | carpet-beige, carpet-grey, carpet-blue (neutral grey, tinted per finish) | ambientCG Carpet011 – https://ambientcg.com/view?id=Carpet011 (M) | CC0 1.0 |
| `concrete` | concrete-smooth, concrete-polished (neutral grey, tinted per finish) | ambientCG Concrete034 – https://ambientcg.com/view?id=Concrete034 (M) | CC0 1.0 |
| `kit/wood` | `M.wood` (neutral grey detail, tinted by the material colour) | ambientCG Wood048 – https://ambientcg.com/view?id=Wood048 (M) | CC0 1.0 |
| `kit/fabric` | `M.fabric` (the same) | ambientCG Fabric019 – https://ambientcg.com/view?id=Fabric019 (M) | CC0 1.0 |
| `kit/marble` | `M.marble` (the same) | ambientCG Marble012 – https://ambientcg.com/view?id=Marble012 (M) | CC0 1.0 |
| `forest-floor` | forest-floor (open-land woods) | Poly Haven "Forest Floor", eye-candy.xyz – https://polyhaven.com/a/forest_floor (D) | CC0 1.0 |
| `mud` | mud (open-land bogs and wet trails) | Poly Haven "Brown Mud 02", Rob Tuytel – https://polyhaven.com/a/brown_mud_02 (D) | CC0 1.0 |
| `rock` | rock (open-land cliffs and slopes; desaturated and brightened) | Poly Haven "Rock Face", Greg Zaal (photo), Dario Barresi (processing) – https://polyhaven.com/a/rock_face (D) | CC0 1.0 |
| `snow` | snow (mountain tops) | Poly Haven "Snow 02", Rob Tuytel – https://polyhaven.com/a/snow_02 (D) | CC0 1.0 |

## Visible sky – `sky/` (CC0)

Panoramas of the visible sky (`render3d/render/PhotoSky.ts`), made from the 4k HDRIs below: the upper
hemisphere down to 6° below the horizon, the photographed sun and its glare taken out (a radial glare profile
divided out, the disc filled by diffusion – the game draws its own sun), lightly sharpened, scaled into 8-bit
sRGB WebP at 4096 × 1024 (`*-lo.webp`: 2048 × 512). The night sky keeps its moon.

| File | Source | Author | Licence |
|---|---|---|---|
| `day.webp` | "Kloofendal 48d Partly Cloudy (Pure Sky)" – https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky | Greg Zaal (photo), Jarod Guest (sky edits), Poly Haven | CC0 1.0 |
| `dusk.webp` | "Kloppenheim 06 (Pure Sky)" – https://polyhaven.com/a/kloppenheim_06_puresky | Greg Zaal (photo), Jarod Guest (sky edits), Poly Haven | CC0 1.0 |
| `night.webp` | "Kloppenheim 02 (Pure Sky)" – https://polyhaven.com/a/kloppenheim_02_puresky | Greg Zaal (photo), Jarod Guest (sky edits), Poly Haven | CC0 1.0 |
| `overcast.webp` | "Kloofendal Overcast (Pure Sky)" – https://polyhaven.com/a/kloofendal_overcast_puresky | Greg Zaal, Poly Haven | CC0 1.0 |

## HDRIs – `hdri/` (CC0)

Downsampled from 2k to 1k (equirectangular Radiance `.hdr`).

| File | Source | Author | Licence |
|---|---|---|---|
| `kloofendal_48d_partly_cloudy_puresky_1k.hdr` (day) | https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky (M) | Greg Zaal, Poly Haven | CC0 1.0 |
| `highway_bridge_sunset_1k.hdr` (sunset) | https://polyhaven.com/a/highway_bridge_sunset (M) | Dario Barresi, Jenelle van Heerden, Poly Haven | CC0 1.0 |
| `modern_buildings_night_1k.hdr` (night) | https://polyhaven.com/a/modern_buildings_night (M) | Greg Zaal, Poly Haven | CC0 1.0 |

## People – `people/` (CC0)

The realistic characters are built from the MakeHuman assets, all released under **CC0 1.0** ("The base mesh and
proxies, targets and modifiers, textures, rigs […] have been released under CC0 1.0 Universal" – LICENSE.md of both
repositories): https://github.com/makehumancommunity/makehuman (`makehuman/data`, commit a8bc2d5) and
https://github.com/makehumancommunity/mpfb2 (`src/mpfb/data`, commit 3dd4b20). No MakeHuman / MPFB code is used.
Generated offline by `tools/people/build-humans.mjs` and `tools/people/bake-textures.py` (not shipped).

| File | Made from | Licence |
|---|---|---|
| `humans.bin` (gzip) | MPFB2 base mesh `3dobjs/base.obj` (hm08: body, eyelash and skirt / hair helper groups), `targets/macrodetails` (gender, age, muscle, weight, height, proportions, ethnic mixes for the face shapes), default rig weights `rigs/standard/weights.default.json`; MakeHuman high-poly eye proxy `eyes/high-poly`; MakeHuman face modifier targets (chin, cheek, eyebrows, eyes, forehead, head, mouth, neck, nose) from `assets/targets.pack` of the npm package [ara3d-data@1.3.0](https://www.npmjs.com/package/ara3d-data) (CC0 1.0, its LICENSE.txt) | CC0 1.0 |
| `skin.webp`, `skin-lo.webp`, `skin-mask.webp`, `skin-mask-lo.webp` | MPFB2 masks `textures/mpfb_lips.jpg`, `mpfb_eyelids.jpg`, `mpfb_ears.jpg`, `mpfb_fingernails.jpg`, `mpfb_toenails.jpg` + procedural detail, eyebrows, beard area | CC0 1.0 |
| `eye.webp`, `eye-lo.webp` | MakeHuman `eyes/materials/brown_eye.png` (iris desaturated for tinting, iris mask in alpha) | CC0 1.0 |
| `lashes.webp`, `lashes-lo.webp`, `knit.webp`, `denim.webp`, `fleece.webp`, `pores.webp` (+ `-lo`) | procedural (eyelash strands in the hm08 eyelash UVs, tiling fabric / pore normal maps) | CC0 1.0 |
| `hair.bin` (gzip), `hair-<style>.webp` + `-lo` (short-m, short-f, buzz, bob, long, ponytail, braid, afro, bun) | hair proxies and textures of the npm package [ara3d-data@1.3.0](https://www.npmjs.com/package/ara3d-data) (`assets/proxies`, `assets/textures`; "derived from MakeHuman … released under CC0 1.0", its LICENSE.txt): MakeHuman system hair short02, short03, short04, bob02, long01, ponytail01, braid01, afro01 and the community hair01 pack's bun by RehmanPolanski (pack authors: Margaret Toigo, Elvaerwyn, culturalibre, RehmanPolanski, aethelraed, mindfront, wdg) | CC0 1.0 |

Changes: the macro targets mixed into girl / boy / woman / man and four builds (regular, slim, heavy, athletic),
face modifiers per body type (men: stronger jaw, brow ridge, nose and neck; women: softer jaw, finer nose, fuller lips)
and per face shape (six),
re-posed into the game's rest pose, the rig weights folded onto the game's 30-bone rig, decimated into levels of
detail (meshoptimizer), quantised; textures resized and converted to WebP. Hair (`tools/people/build-hair.mjs`,
`bake-hair.py`): the proxies' fitting data re-indexed onto the game's vertex pool and quantised, levels of detail by
dropping the smallest card clusters, the dye maps turned into grey strand maps with the alpha coverage preserved,
resized to 512 / 256 px.
