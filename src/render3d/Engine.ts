import { CockpitView } from './drive/CockpitView';
import { roadRig } from '../catalog/items/_roadDetails';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Realism, snapToShadowTexels } from './render/Realism';
import { needsUpload, ShaderWarmup } from './render/ShaderWarmup';
import { warmVehicles } from './vehicleWarmup';
import { prebuilder } from './prebuild';
import { FrameGovernor, NEUTRAL_STEP, startLevelFor } from './render/AdaptiveQuality';
import { benchmarkGpu, collectDeviceInfo, deviceTier, type DeviceInfo, type DeviceTier } from './render/deviceTier';
// (`frameBudget` is the same object, for code where a local `budget` hides the import)
import { budget, budget as frameBudget, setBudget } from './render/budget';
import { addTime, endFrame, lap, stamp, systemTimes } from './render/frameStats';
import { PerfMonitor, type PerfSnapshot } from './render/perfMonitor';
import { GpuTimer } from './render/gpuTimer';
import { cullTheta, FarCuller, type CullEntry } from './render/farCull';
import { indoorView, Offstage } from './render/indoorView';
import { FarGlass } from './render/FarGlass';
import { farProxyFor, farProxyMaterial } from './render/farProxy';
import { shadowEvery, sunShadowBias, viewWide } from './render/viewRange';
import { QUALITY_STEPS } from './render/AdaptiveQuality';
import { loadAutoLevel, saveAutoLevel, useQualityInfo, type Quality } from '../store/quality';
import { applySoon, holdDownloadsFor, onAssetApplied, onAssetTierRefresh, pumpAssets, refreshAssetTier, setAssetDevice, setTextureUploader } from '../assets/loader';
import { loadPart } from '../assets/loadPart';
import { getFurniture, itemSize, type ItemAnchors } from '../catalog';
import { placedBoxes, placedLight, placedSeats } from '../catalog/placed';
import { setWindowGlow } from '../catalog/openings';
import { setCityGlow } from '../catalog/items/city/cityMaterials';
import { finishes, onFinishTexturesUpdated, pauseFinishUpgrades } from '../materials/finishes';
import { setMaxAnisotropy } from '../materials/textureGen';
import { snapTo } from '../model/geom';
import { getGraph, roomAt, styleOfRoom } from '../model/graph';
import { stairBarriers } from '../model/stairs';
import { balconyAt, balconyLook, balconyWalk, PLANTER_HEIGHT } from '../model/balcony';
import { audio } from '../audio';
import type { Surface } from '../audio/types';
import { useProgress } from '../game/progress';
import { levelElevation, ROAD_CELL, SLAB, toLocal, toSite, type Building, type FurnitureItem, type Level, type Vec2 } from '../model/types';
import {
  addFurniture,
  addProp,
  collisionFootprint,
  deleteSelection,
  setExterior,
  setRoomStyle,
  snapFurnitureToWall,
  updateBuilding,
  updateFurniture,
  updateProp,
} from '../store/actions';
import { currentBuilding, currentLevel, useStore, type Mode, type ViewOptions } from '../store/store';
import { Atmosphere } from './Atmosphere';
import { BuildingView, wayUp } from './BuildingView';
import { buildSite, DEPTH_LAYER, roadSet, setDepthLayer, SIDEWALK_HEIGHT } from './buildSite';
import { cellPieces } from '../model/roads/cells';
import { roadQuery, siteReach, type RoadQuery } from '../model/roads/query';
import { laneAt } from '../model/roads/geometry';
import { openRoad, openWater, type TestSpot } from './testGround';
import type { TerrainField } from '../model/terrain/field';
import { RoadView } from './roads/RoadView';
import { addSurfaces } from './walkSurfaces';
import { brushAt, updateEffects } from './effects';
import { ItemLayer, makeItemHolder, type ItemEntry } from './ItemLayer';
import { itemBatches, StaticBatches, type ShadowVolume } from './StaticBatches';
import { FarShadows } from './FarShadows';
import { StreetLights } from './StreetLights';
import { StreetDamage } from './StreetDamage';
import { listenerPosition } from './streetAudio';
import { Particles, Stars } from './Life';
import { Traffic } from './Traffic';
import { loadPhysics, physicsFailure, preloadPhysics, type ImpactEvent, type PhysicsWorld } from '../physics';
import { playCrash } from '../physics/feedback';
import { MiniGames } from './MiniGames';
import { useMiniGame } from '../game/minigames/store';
import type { MiniGameId } from '../game/minigames/meta';
import { installMiniGameVenue, needsVenue } from '../game/minigames/install';
import { randomLook } from './characterTypes';
import { LightManager, type LampSource } from './LightManager';
import { collideCircle, emptyWorld, seatsOf, WalkController, type WalkVehicle, type WalkWorld } from './WalkController';
import { VehicleSummoner } from './VehicleSummoner';
import { findSpawnSpot, findWaterSpot } from './vehicleSpots';
import { useVehicles, type VehicleRequest } from '../store/vehicles';
import { Interactions } from './Interactions';
import { Lifts } from './Lifts';
import { itemEvents } from './ItemLayer';
import { PlotEdges } from './plotEdges';
import { sound } from '../audio/sound';
import { useWalk } from '../store/walk';
import type { Standing } from '../store/hangPhoto';
import { refreshFestive, wishToday } from '../store/festive';
import { useParty } from '../store/party';
import { snap, usePhotos } from '../store/photos';
import { FramePhotos } from './photos/FramePhotos';
import { Character, normalizeLook, type Activity } from './Character';
import { bodyShadows } from './character/bodyShadows';

import { DAY_MOMENTS, momentOf, type TimeOfDay } from './dayMoments';
import { DriveSystem, isRepairSpot } from './drive/DriveSystem';
import { FlightSystem, flightRange } from './flight/FlightSystem';
import { Horizon } from './flight/Horizon';
import { floats as buoyancyOk } from '../craft/model';
import { installHelipads, liftChoices } from './flight/helipads';
import { runwayStarts } from '../model/airfields';
import { Weather } from './render/Weather';
import { roadWetness } from '../materials/finishes';
import { plantDensity, separatePlants } from '../physics/foliage';
import { groundKindAt } from './drive/ground';
import { useDriveSettings } from '../store/driveSettings';
import { gameTicks } from './gameTicks';
import { TerrainView } from './terrain/TerrainView';
export { DAY_MOMENTS, momentOf, type TimeOfDay };

const EMOTES: Record<string, { activity: Activity; seconds: number; text: string }> = {
  Digit1: { activity: 'wave', seconds: 2.5, text: '👋' },
  Digit2: { activity: 'dance', seconds: 60, text: '💃' },
  Digit3: { activity: 'clap', seconds: 2.5, text: '👏' },
  Digit4: { activity: 'cheer', seconds: 2.5, text: '🙌' },
  Digit5: { activity: 'stretch', seconds: 4, text: '🙆' },
};

interface FurnitureEntry {
  item: FurnitureItem;
  holder: THREE.Group;
  colorsKey: string;
}



type Picked =
  | { kind: 'furniture'; entry: ItemEntry }
  | { kind: 'prop'; entry: ItemEntry }
  | { kind: 'building'; building: Building };

/** Owns the WebGL scene: builds it from the project and handles 3D interaction. */
export class Engine {
  readonly renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(50, 1, 0.1, 1200);
  private controls: OrbitControls;
  /** post-processing, daylight through windows, grading, photo (see render/Realism.ts) */
  readonly realism: Realism;
  readonly atmosphere: Atmosphere;
  readonly lights = new LightManager();
  private time = 14.5;
  private storeTime = 14.5;
  private clockTimer = 0;
  private lampKey: unknown[] = [];
  readonly interactions: Interactions;
  /** lifts in walk mode: cabins, landing doors, rides (render3d/Lifts.ts) */
  readonly lifts = new Lifts();
  readonly games: MiniGames;
  private photoPending = false;
  private streetDamage = new StreetDamage();
  private particles = new Particles();
  private stars = new Stars(this.particles);
  private traffic = new Traffic();
  /** the vehicle picked in walk mode (B / "🚗 כלי רכב"): play state, one at a time */
  private summoner = new VehicleSummoner();
  /** a vehicle picked outside walk mode: summoned once the walk world is ready */
  private vehicleStart: VehicleRequest | null = null;
  /** the vehicle the player picked in the picker (a mini-game starting removes it; ones a game summons stay) */
  private pickedVehicle: WalkVehicle | null = null;
  private unsubVehicles: () => void = () => {};
  /** walk-mode rigid-body physics (Rapier, loaded when walk mode starts; see src/physics) */
  private physics: PhysicsWorld | null = null;
  private physicsLoad = 0;
  /** lamp posts knocked over: their lights are out until walk mode ends */
  private brokenLamps = new Set<string>();
  private unsubLook: () => void = () => {};
  private unsubFinishes: () => void = () => {};
  private ground: THREE.Mesh;
  private groundFinish = '';
  private buildings = new Map<string, BuildingView>();
  private buildingsGroup = new THREE.Group();
  private props = new ItemLayer();
  /** garden walls / hedges along the homes' sidewalks (generated: render3d/plotEdges.ts) */
  private plots = new PlotEdges();
  /** the streets of the network (curves, junctions, bridges) and their furniture (render3d/roads) */
  private roadView = new RoadView();
  private groundSize = 900;
  /** what is where on the roads (grid cells + network): ground height, lanes, bridges */
  private rq: RoadQuery = roadQuery({ roads: [] });
  /** draws the placed items' meshes in a few draw calls (see StaticBatches.ts) */
  readonly batches = new StaticBatches();
  private siteGroup: THREE.Group | null = null;
  private siteKey: unknown[] = [];
  private terrainField: TerrainField | null = null;
  private roads = new Set<string>();
  private selectionBox = new THREE.Box3Helper(new THREE.Box3(), new THREE.Color('#ff8a3d'));
  private ghost: { catalogId: string; holder: THREE.Group } | null = null;
  private ghostRotation = 0;
  private weather = new Weather();
  private cockpitView = new CockpitView();
  readonly walk: WalkController;
  /** vehicle damage, tyre marks, repairs */
  readonly drive: DriveSystem;
  /** flying the aircraft (render3d/flight/) */
  readonly flight: FlightSystem;
  /** farmland round the neighborhood, seen from the air */
  private horizon = new Horizon();
  /** hills, lakes, streams and woods of the open country (`Site.terrain`) */
  private terrainView = new TerrainView();
  /** sun shadows beyond the sharp square around the walker (render/FarShadow.ts) */
  private farShadows = new FarShadows();
  /** the pools of light under street lamps and before shop fronts at night (render/StreetGlow.ts) */
  private streetLights = new StreetLights();
  private mode: Mode = 'plan';
  private running = false;
  private raf = 0;
  private clock = new THREE.Timer();
  private dirty = true;
  private unsub: () => void;
  private raycaster = new THREE.Raycaster();
  private pointer = { downX: 0, downY: 0, moved: false, down: false };
  private drag: { kind: 'furniture' | 'prop' | 'building'; id: string; offset: Vec2; y: number; started: boolean } | null = null;
  private width = 1;
  private height = 1;
  private quality: Quality = 'high';
  private framedKey = '';
  private walkSite: unknown = null;
  private walkBuildings: unknown = null;
  private nearBuildings = new Set<string>();
  private nearTimer = 0;
  /** CPU ms per walk-mode game tick (smoothed) */
  private tickMs = 0;
  private pendingSpawn: { start: Vec2; y: number; yaw: number } | null = null;
  private windowGlow = -1;
  /** compiles shaders ahead of the frames that need them (see render/ShaderWarmup.ts) */
  readonly warm: ShaderWarmup;
  private warmTimer = 0;
  /** the catalog vehicles' shaders were queued (once walking, when the warm-up is idle) */
  private vehiclesWarm = false;
  /** the post-processing passes have drawn once (their own shaders are compiled) */
  private passesWarm = false;
  private preparing = false;
  /** the 3D view is preparing (compiling shaders) and shows the previous image: the UI shows a note */
  onPreparing: ((on: boolean) => void) | null = null;
  /** automatic quality (see render/AdaptiveQuality.ts); starts by the device's tier (render/deviceTier.ts) */
  readonly governor: FrameGovernor;
  private readonly gpu: string;
  readonly deviceTier: DeviceTier;
  private readonly deviceInfo: DeviceInfo;
  private readonly tierReasons: string[];
  /** frame times, draw calls and GPU time for the performance overlay (render/perfMonitor.ts) */
  readonly perf = new PerfMonitor();
  private gpuTimer: GpuTimer;
  /** placed vehicles, rides, pets and stars far away are not drawn (render/farCull.ts) */
  private farCull = new FarCuller();
  private offstage = new Offstage();
  private farGlass = new FarGlass();
  private farDirty = true;
  /** the buildings' window panes (null: the buildings changed) */
  private farPanes: CullEntry[] | null = null;
  /** the summoned vehicle the far culler knows (a new one refreshes its list) */
  private farSummoned: THREE.Object3D | null = null;
  /** the device is plugged in (no energy-saving 30 fps cap), null = unknown */
  private plugged: boolean | null = null;
  private lastRenderAt = 0;
  /** where the camera was a frame ago and how fast it moves (m/s, smoothed) */
  private camLast = new THREE.Vector3();
  private camSpeed = 0;
  private assetTimers: number[] = [];
  private unsubTier: () => void = () => undefined;
  private autoQuality = false;
  private qualityDirty = false;
  private lastDrawAt = 0;
  /** main-thread time of the last drawn frame and whether this frame is loading something (automatic quality) */
  private lastCpuMs: number | undefined = undefined;
  /** GPU time of a recent frame (timer queries; −1 = not measured) */
  private lastGpuMs = -1;
  private frameBusy = false;
  /** smoothed time between frames (ms): the per-frame asset budget is a share of it */
  private frameMs = 16;
  /** the editor has been still (no input, camera, store or scene change) since then (ms) */
  private calmSince = 0;
  private nextFrameAt = 0;
  private wake = (): void => {
    this.calmSince = performance.now();
  };

  constructor(private host: HTMLElement) {
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer = renderer;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    // tone mapping and exposure: see render/Realism.ts (colour pipeline) and Atmosphere (exposure by time of day)
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    host.appendChild(renderer.domElement);
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.touchAction = 'none';
    setMaxAnisotropy(renderer.capabilities.getMaxAnisotropy());
    // automatic quality starts where the device's tier says (or where the last session on this GPU ended)
    const gl = renderer.getContext();
    const device = collectDeviceInfo(gl, () => benchmarkGpu(gl));
    renderer.resetState();
    this.gpu = device.gpu;
    this.deviceInfo = device;
    const choice = deviceTier(device);
    this.deviceTier = choice.tier;
    this.tierReasons = choice.reasons;
    // every pass of a frame counts (shadow map, scene, post-processing): reset once per frame in `frame`
    renderer.info.autoReset = false;
    this.gpuTimer = new GpuTimer(gl);
    this.watchPower();
    this.farCull.material = farProxyMaterial;
    this.governor = new FrameGovernor(startLevelFor(this.deviceTier, loadAutoLevel(this.gpu)));
    useQualityInfo.setState({ device: this.deviceTier });
    this.warm = new ShaderWarmup(renderer);
    // (a far stand-in's shader is prepared before it is drawn, like any new object)
    this.farCull.onCreate = this.farGlass.onCreate = (m) => this.warm.hold(m);
    // (what appears near the camera – the walker, a summoned car – is prepared before the rest)
    this.warm.focus = this.camera.position;
    // a finish got its full-resolution or photographic textures (in an idle slot / when the pictures
    // arrived): upload them now rather than in the middle of the next frame
    pauseFinishUpgrades(false);
    this.unsubFinishes = onFinishTexturesUpdated((id) => {
      const m = finishes.material(id);
      for (const t of [m.map, m.normalMap, m.roughnessMap]) if (t) applySoon(() => needsUpload(renderer, t) && renderer.initTexture(t));
    });
    // downloaded textures reach the GPU within a frame's budget, before anyone shows them (assets/loader.ts)
    setAssetDevice(this.deviceTier);
    setTextureUploader((t) => {
      if (needsUpload(renderer, t)) renderer.initTexture(t);
    });
    this.unsubTier = onAssetTierRefresh(() => this.refreshAssetTier());
    // a model swapped in: batch its item again at once and prepare the shaders of what is new
    onAssetApplied((o) => {
      this.batches.refresh(o, true);
      this.warm.scan(o);
    });

    // sky, sun / moon, ambient light
    this.atmosphere = new Atmosphere(renderer, this.scene);
    this.time = this.storeTime = useStore.getState().view.timeOfDay;
    this.atmosphere.setTime(this.time);
    this.realism = new Realism(renderer, this.scene, this.camera, this.atmosphere, this.lights);
    this.scene.add(this.lights.group, this.particles.group, this.stars.group, this.traffic.group, this.summoner.group);
    this.stars.group.visible = false;
    this.traffic.group.visible = false;

    // ground (the finish library adds its own large-scale variation, so plain tiling UVs in meters are enough)
    // (tessellated: depth is interpolated more precisely over small triangles than over two 900 m ones)
    this.ground = new THREE.Mesh(groundGeometry(900));
    this.ground.receiveShadow = true;
    // areas, roads and floors lie millimetres above the ground: push it back in depth (no far-away z-fighting)
    setDepthLayer(this.ground, DEPTH_LAYER.ground);
    this.scene.add(this.ground);
    this.scene.add(this.horizon.mesh);

    this.scene.add(this.buildingsGroup, this.props.group, this.plots.group, this.roadView.group, this.terrainView.group);
    // placed items are drawn through a few batches (one per material) instead of a draw call per mesh;
    // the batches follow their items right before each render (after the world matrices are updated)
    itemBatches.current = this.batches;
    // (a new batch waits hidden until its shader is ready, like any other new object)
    this.batches.onCreate = (bm) => this.warm.hold(bm);
    this.batches.gl = gl as WebGL2RenderingContext;
    // the browser took the graphics card away (a driver reset, a phone short of memory) and gave it back:
    // three uploads models and pictures again, what exists on the card only has to be made again
    renderer.domElement.addEventListener('webglcontextrestored', () => {
      this.batches.restore();
      this.atmosphere.restore();
      this.farShadows.map.restore();
    });
    this.scene.add(this.batches.group, this.farGlass.group);
    this.scene.onBeforeRender = (_r, _s, camera) => {
      // (inside a house: what its walls hide – for the walker's camera alone)
      indoorView.now = indoorView.listing = indoorView.on && camera === this.camera;
      this.batches.sync(camera);
      this.batches.beginRender();
      this.terrainView.leaveOut(camera, this.offstage);
      if (!indoorView.now) return;
      for (const b of useStore.getState().project.buildings) {
        const house = this.buildings.get(b.id);
        if (house && !indoorView.seesHouse(b)) this.offstage.hide(house.group);
      }
    };
    const shadows = renderer.shadowMap.render.bind(renderer.shadowMap);
    renderer.shadowMap.render = (lights, scene, camera) => {
      if (scene === this.scene) {
        indoorView.listing = false;
        this.offstage.back();
        this.batches.forShadows();
      }
      try {
        bodyShadows.during(() => shadows(lights, scene, camera));
      } finally {
        this.batches.afterShadows();
      }
    };
    this.scene.onAfterRender = () => this.batches.endRender();
    this.selectionBox.visible = false;
    (this.selectionBox.material as THREE.LineBasicMaterial).depthTest = false;
    this.selectionBox.renderOrder = 10;
    this.scene.add(this.selectionBox);

    // orbit camera
    this.camera.position.set(14, 13, 18);
    this.controls = new OrbitControls(this.camera, renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.04;
    this.controls.minDistance = 2;
    this.controls.maxDistance = 420;
    this.controls.target.set(6, 0.5, 4.5);

    this.walk = new WalkController(this.camera, renderer.domElement);
    // during a mini-game the game's own hint replaces the walk controls' one
    this.walk.onHint = (hint) => useStore.getState().setHint(useMiniGame.getState().active ? '' : hint);
    this.walk.onToggleFirstPerson = () => {
      const st = useStore.getState();
      st.setView({ firstPerson: !st.view.firstPerson });
    };
    this.walk.onVehicleParked = (id, x, y, rotation) => updateProp(id, { x, y, rotation }, true);
    // boats: the water they float on, spray behind them, and a word when there is no shore to step out onto
    this.walk.waterAt = (x, z) => this.waterOf(x, z);
    this.walk.onToast = (text) => useWalk.getState().toast(text);
    this.walk.onWake = (at, count, spread) => this.interactions.particles.emit('water', at, { count, spread });
    // B / "🚗 כלי רכב": the vehicle picker; a choice comes back as a request
    this.walk.onVehicleMenu = () => useVehicles.getState().setOpen(!useVehicles.getState().open);
    const unsubRequests = useVehicles.subscribe((st, prev) => {
      if (st.request && st.request !== prev.request) this.onVehicleRequest(st.request);
    });
    const unsubGames = useMiniGame.subscribe((st, prev) => {
      if (st.active && !prev.active && this.pickedVehicle && this.summoner.vehicle === this.pickedVehicle) this.dismissVehicle();
    });
    this.unsubVehicles = () => {
      unsubRequests();
      unsubGames();
    };
    // a vehicle chosen on the 2D map before the 3D view ever opened (this engine is created for it)
    const waiting = useVehicles.getState().request;
    if (waiting) this.onVehicleRequest(waiting);
    this.traffic.onSay = (text) => useWalk.getState().toast(text);
    this.adoptLegacyLook();
    this.walk.character.setLook(useProgress.getState().look);
    this.unsubLook = useProgress.subscribe((st, prev) => {
      if (st.look !== prev.look) this.walk.character.setLook(st.look);
    });
    this.walk.character.root.visible = false;
    this.scene.add(this.walk.character.root);
    this.walk.onShortcut = (code) => this.shortcut(code);
    this.interactions = new Interactions(this.scene);
    this.lifts.pets = this.interactions;
    this.interactions.extraChoices = (busy) => this.lifts.choices(busy);
    // driving: damage, tyre marks, repairs (play state, see render3d/drive/)
    this.drive = new DriveSystem(this.walk, this.interactions.particles);
    this.scene.add(this.drive.group);
    this.walk.vehicleCondition = (id) => this.drive.condition(id);
    this.walk.onRepair = () => this.drive.repair();
    this.walk.groundKind = (x, z) => {
      // Keep the bridge deck distinct from the surface beneath it.
      const rq = this.rq;
      const onDeck = this.walk.y - rq.groundAt(x, z) > 0.5 && rq.levelsAt(x, z).length > 0;
      const surface = onDeck ? 'asphalt' : rq.kindAt(x, z);
      if (surface === 'sidewalk') return 'stone';
      if (surface === 'median' || surface === 'island') return 'grass';
      const site = useStore.getState().project.site;
      // the open country (where no ground area is drawn): its trails, mud, rock and streams
      if (!surface && this.rq.terrain && !site.areas.some((a) => x >= Math.min(a.x0, a.x1) && x <= Math.max(a.x0, a.x1) && z >= Math.min(a.y0, a.y1) && z <= Math.max(a.y0, a.y1))) {
        const wild = this.terrainKind(x, z);
        if (wild) return wild;
      }
      return groundKindAt(site, surface ? 1 : 0, x, z);
    };
    this.drive.repairSpots = () => this.repairSpots();
    this.flight = new FlightSystem({
      strikeProp: (id,vx,vz,mass,y) => this.physics?.strikeProp(id,vx,vz,mass,y) ?? null,
      world: () => this.walk.world,
      water: (x, z) => groundKindAt(useStore.getState().project.site, 0, x, z) === 'water' || !!this.rq.terrain?.waterAt(x, z),
      waterAt: (x, z) => this.waterOf(x, z),
      groundKind: (x, z) => this.walk.groundKind?.(x, z) ?? 'asphalt',
      shore: (v) => this.walk.boatExit(v),
      assist: () => useDriveSettings.getState().assist,
      shake: (a) => this.walk.shakeCamera(a),
      particles: (kind, at, count, spread) => this.interactions.particles.emit(kind, at, { count, spread }),
      toast: (text) => useWalk.getState().toast(text),
      bounds: () => Math.max(900, siteReach(useStore.getState().project.site) + 650),
      exit: () => this.walk.getOut(),
    });
    this.walk.flight = this.flight;
    // helidecks: standable decks, and the lift between a roof helipad and its sign in the street
    installHelipads(() => useStore.getState().project.site.props);
    // lamps are lit by the light manager: after dark by themselves, or when someone flips the switch
    this.interactions.lamps = {
      isOn: (id) => this.lights.isOn(id, this.atmosphere.night),
      toggle: (id) => this.lights.toggle(id, this.atmosphere.night),
    };
    this.interactions.goalScored = (at) => {
      this.particles.burst('confetti', at, 40);
      audio.play('goal');
      useProgress.getState().setFlash('⚽ גוווול!');
    };
    // sleeping skips to the other half of the day: to the morning at night, to the evening by day
    // neighborhood mini-games
    this.games = new MiniGames({
      scene: this.scene,
      camera: this.camera,
      walk: this.walk,
      props: this.props,
      groundAt: (x, y) => this.rq.groundAt(x, y),
      night: () => this.atmosphere.night,
      hour: () => this.time,
      emit: (kind, at, count, spread) => this.interactions.particles.emit(kind, at, { count, spread }),
      streets: {
        query: () => this.rq,
        life: (dt) => this.traffic.life(dt),
        restart: (seed, near) => this.traffic.restart(seed, near),
        summon: (id, at, heading) => this.summonVehicle(id, { at, heading }),
        dismiss: () => this.dismissVehicle(),
      },
    });
    this.walk.onGameKey = (code, down) => this.games.key(code, down);
    this.interactions.onMiniGame = (id) => this.games.offer(id as MiniGameId);
    // the lifts' buttons, then the way up to / down from a roof helipad (render3d/flight/helipads.ts)
    this.interactions.extraChoices = (busy) => {
      const lift = this.lifts.choices(busy);
      if (busy) return lift;
      const pad = [...(this.residents?.choices(busy) ?? []), ...liftChoices(this.walk.pos, this.walk.feetY, (to, yaw, y) => this.walk.teleport(to, yaw, y))];
      return pad.length ? [...(lift ?? []), ...pad] : lift;
    };
    this.interactions.onSleep = () => {
      const morning = this.atmosphere.night > 0.5;
      this.setTime(morning ? 7 : DAY_MOMENTS.night);
      useWalk.getState().toast(morning ? '☀️ בוקר טוב!' : '🌙 לילה טוב…');
    };
    // every placed item (in any building, level or out on the street) registers its behaviours
    itemEvents.current = {
      add: (entry) => {
        const def = getFurniture(entry.item.catalogId);
        if (def) this.interactions.register(entry.item, def, entry.holder, (entry.holder.userData.body as THREE.Object3D) ?? entry.holder, null);
        if (def?.lift) this.lifts.register(entry.item, def, entry.holder);
        this.framePhotos.add(entry.item, entry.holder);
      },
      move: (entry) => this.interactions.updateItem(entry.item),
      remove: (id) => {
        this.interactions.unregister(id);
        this.lifts.unregister(id);
        this.framePhotos.remove(id);
      },
    };
    // the player's own photos in the frames of the houses (render3d/photos/, store/photos.ts)
    this.framePhotos = new FramePhotos(renderer, device.mobile || this.deviceTier === 'low' ? 384 : 512, this.wake);
    this.interactions.onPhotoFrame = (id) => usePhotos.setState({ album: { frame: id } });

    const el = renderer.domElement;
    el.addEventListener('pointerdown', this.onPointerDown);
    el.addEventListener('pointermove', this.onPointerMove);
    el.addEventListener('pointerup', this.onPointerUp);
    el.addEventListener('pointerleave', this.onPointerLeave);
    el.addEventListener('dblclick', this.onDblClick);
    window.addEventListener('keydown', this.onKeyDown);
    el.addEventListener('pointermove', this.wake);
    el.addEventListener('wheel', this.wake, { passive: true });
    window.addEventListener('keydown', this.wake);
    this.controls.addEventListener('change', this.wake);

    // the scene follows the store; the hint text, the undo history and the clock (read every frame by
    // advanceClock) do not touch it – with the clock running the store changes every second
    this.unsub = useStore.subscribe((s, p) => {
      if (
        s.project !== p.project ||
        s.mode !== p.mode ||
        s.scope !== p.scope ||
        s.buildingIndex !== p.buildingIndex ||
        s.levelIndex !== p.levelIndex ||
        s.selection !== p.selection ||
        s.tool !== p.tool ||
        (s.view !== p.view && Object.keys(s.view).some((k) => k !== 'timeOfDay' && k !== 'autoTime' && s.view[k as keyof ViewOptions] !== p.view[k as keyof ViewOptions]))
      )
        this.dirty = true;
      // (the time slider: full frame rate while it moves)
      else if (s.view.timeOfDay !== p.view.timeOfDay) this.wake();
    });
    this.autoQuality = useStore.getState().view.autoQuality;
    this.applyQuality(useStore.getState().view.quality);
    // downloads by the connection: what the browser says now, then what the first downloads measured
    this.refreshAssetTier();
    for (const ms of [5000, 20000]) this.assetTimers.push(window.setTimeout(() => this.refreshAssetTier(), ms));
  }

  /** Light textures on slow connections, photographed skies on fast ones (assets/tiers.ts). */
  private refreshAssetTier(): void {
    const tier = refreshAssetTier();
    // (the tier only reaches `full` on capable devices)
    this.atmosphere.setHdri(tier === 'full');
    useQualityInfo.setState({ assets: tier });
  }

  dispose(): void {
    brushAt();
    this.weather.dispose();
    this.cockpitView.dispose();
    for (const t of this.assetTimers) clearTimeout(t);
    this.unsubTier();
    setTextureUploader(null);
    onAssetApplied(null);
    this.warm.clear();
    this.unsubFinishes();
    this.games.dispose();
    this.residentsLoading = false;
    this.residents?.dispose();
    this.decorationsLoading = false;
    this.decorations?.dispose();
    this.dropParty();
    this.drive.dispose();
    this.stop();
    this.unsub();
    this.unsubLook();
    this.unsubVehicles();
    this.walk.disable();
    this.stopPhysics();
    if (itemEvents.current) itemEvents.current = null;
    this.framePhotos.dispose();
    const el = this.renderer.domElement;
    el.removeEventListener('pointerdown', this.onPointerDown);
    el.removeEventListener('pointermove', this.onPointerMove);
    el.removeEventListener('pointerup', this.onPointerUp);
    el.removeEventListener('pointerleave', this.onPointerLeave);
    el.removeEventListener('dblclick', this.onDblClick);
    window.removeEventListener('keydown', this.onKeyDown);
    el.removeEventListener('pointermove', this.wake);
    el.removeEventListener('wheel', this.wake);
    window.removeEventListener('keydown', this.wake);
    this.controls.removeEventListener('change', this.wake);
    this.controls.dispose();
    for (const v of this.buildings.values()) v.dispose();
    this.plots.dispose();
    this.roadView.dispose();
    this.terrainView.dispose();
    this.farShadows.dispose();
    this.streetLights.dispose();
    if (itemBatches.current === this.batches) itemBatches.current = null;
    this.batches.dispose();
    this.realism.dispose();
    this.farCull.clear();
    this.farGlass.clear();
    this.gpuTimer.dispose();
    this.renderer.dispose();
    el.remove();
  }

  resize(width: number, height: number): void {
    if (width < 2 || height < 2) return;
    this.width = width;
    this.height = height;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    this.realism.setSize(width, height);
    this.interactions.particles.setViewport(height * this.renderer.getPixelRatio(), this.camera.fov);
  }

  private applyQuality(q: Quality): void {
    this.quality = q;
    this.realism.setQuality(q, this.width, this.height, this.autoQuality ? this.governor.effectiveStep : NEUTRAL_STEP);
    this.terrainView.setQuality(q === 'low' ? 'low' : 'normal');
    useQualityInfo.setState({ preset: q });
    this.applyBudget();
  }

  /** The automatic quality stepped down: a lower resolution / fewer effects, or another preset. */
  private applyStep(): void {
    const step = this.governor.effectiveStep;
    saveAutoLevel(this.gpu, this.governor.level);
    if ((step.preset ?? useStore.getState().view.quality) !== this.quality) this.dirty = true;
    else this.realism.setStep(step);
    this.applyBudget();
  }

  /**
   * The frame budget (render/budget.ts): automatic quality's, or the full budget for a preset the player
   * chose. The view part moves the draw distances: far levels of detail sooner and small far items skipped
   * (weaker presets and lower budgets).
   */
  private applyBudget(): void {
    const b = this.autoQuality ? this.governor.budget : { view: 1, sim: 1 };
    setBudget(b);
    const v = b.view;
    this.batches.lodScale = (this.realism.preset.lodScale ?? 1) * (0.5 + 0.5 * v);
    this.batches.minSize = (this.realism.preset.minItemSize ?? 0.0018) / Math.pow(v, 1.5);
    // the wild grass of the open country: a small patch where the budget is short, none at the very lowest steps
    const g = this.realism.preset.grass;
    this.terrainView.setMeadow(v < 0.6 ? 0 : g === 2 ? 3 : g === 1 && this.realism.step.grass !== false ? 2 : 1);
  }

  /** Plugged in (or no battery): the browser does not cap the page at 30 fps to save energy. */
  private watchPower(): void {
    type Battery = { charging: boolean; addEventListener(type: string, f: () => void): void };
    const nav = (typeof navigator !== 'undefined' ? navigator : {}) as Navigator & { getBattery?: () => Promise<Battery> };
    if (typeof nav.getBattery !== 'function') return;
    nav
      .getBattery()
      .then((b) => {
        const f = (): void => {
          this.plugged = !!b.charging;
          this.governor.setFrameCap(!b.charging);
        };
        f();
        b.addEventListener('chargingchange', f);
      })
      .catch(() => undefined);
  }

  /** What the performance overlay shows and its report copies (render/perfMonitor.ts). */
  perfSnapshot(): PerfSnapshot {
    const info = this.renderer.info;
    const g = this.governor;
    const st = useStore.getState();
    const walking = this.mode === 'walk';
    const flying = walking && this.flight.active;
    const vehicle = walking ? this.walk.currentVehicle : null;
    const ground = flying ? (this.flight.state?.groundY ?? 0) : walking ? this.walk.y : 0;
    const mem = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
    const step = this.autoQuality ? g.effectiveStep : NEUTRAL_STEP;
    const scr = typeof screen !== 'undefined' ? `${screen.width}×${screen.height}` : '?';
    return {
      frame: this.perf.stats(),
      gpu: this.gpu,
      tier: this.deviceTier,
      tierReasons: this.tierReasons,
      auto: this.autoQuality,
      level: g.level,
      levels: QUALITY_STEPS.length,
      preset: this.quality,
      pixelRatio: this.renderer.getPixelRatio(),
      width: Math.round(this.width * this.renderer.getPixelRatio()),
      height: Math.round(this.height * this.renderer.getPixelRatio()),
      devicePixelRatio: typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1,
      resScale: this.autoQuality ? step.scale : 1,
      bottleneck: this.autoQuality ? g.bottleneck : '-',
      slowMs: g.slowMs,
      plugged: this.plugged,
      budget: this.autoQuality ? g.budget : { view: 1, sim: 1 },
      calls: this.perf.calls,
      triangles: this.perf.triangles,
      programs: info.programs?.length ?? 0,
      geometries: info.memory.geometries,
      textures: info.memory.textures,
      heapMB: mem ? Math.round(mem.usedJSHeapSize / 1e6) : 0,
      systems: systemTimes(),
      mode: st.mode,
      activity: flying ? 'flying' : vehicle ? `driving ${vehicle.def.id}` : walking ? (this.walk.indoors ? 'indoors' : 'walking') : 'editor',
      cameraHeight: this.camera.position.y - ground,
      speedKmh: this.camSpeed * 3.6,
      cores: this.deviceInfo.cores,
      memoryGB: this.deviceInfo.memoryGB,
      screen: scr,
      userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
      farCulled: this.farCull.hidden,
      farStandIns: this.farCull.standIns,
    };
  }

  /** Hide / show far-away vehicles, rides, pets and stars (a slice per frame; render/farCull.ts). */
  private updateFarCull(dt: number, walking: boolean): void {
    if (this.farDirty || (this.summoner.vehicle?.holder ?? null) !== this.farSummoned) this.refreshFarCull();
    const cam = this.camera.position;
    if (dt > 0 && dt < 0.5) {
      const v = Math.min(120, cam.distanceTo(this.camLast) / dt);
      this.camSpeed += (v - this.camSpeed) * Math.min(1, dt * 3);
    }
    this.camLast.copy(cam);
    // (walking: the height above the feet / the ground under the aircraft; in the editor the overview keeps its cars)
    const ground = walking && this.flight.active ? (this.flight.state?.groundY ?? 0) : this.walk.y;
    const theta = cullTheta({ quality: this.quality, view: budget.view, height: walking ? cam.y - ground : 0, speed: walking ? this.camSpeed : 0 });
    const was = indoorView.on;
    const free = walking && !this.walk.currentVehicle && !this.flight.active;
    indoorView.look(free ? cam : null, free ? useStore.getState().project.buildings : [], wayUp);
    // (through the door: everything at once)
    const share = was !== indoorView.on ? 1 : 0;
    this.farCull.update(cam, theta, Math.max(0.34, share), 150, budget.view);
    this.farGlass.update(cam, theta, Math.max(0.25, share));
  }

  /** The far-away vehicles, rides, pets (placed props the batches do not draw) and the walk-mode stars. */
  private refreshFarCull(): void {
    this.farDirty = false;
    const list: CullEntry[] = [];
    for (const e of this.props.entries.values()) {
      const def = getFurniture(e.item.catalogId);
      if (!def || !(def.vehicle || def.ride || def.pet)) continue;
      const s = itemSize(def, e.item);
      // (vehicles and rides: one merged draw call from a distance instead of 10–40; pets just hide)
      const holder = e.holder;
      const key = e.key;
      list.push({ obj: holder, r: 0.5 * Math.hypot(s.w, s.d, s.h), minDist: 45, proxy: def.pet ? undefined : () => farProxyFor(key, holder) });
    }
    // window glass of the buildings: transparent, drawn pane by pane (hundreds of draw calls seen from the
    // streets around); from afar a pane is a few pixels of faint reflection
    // (looked for again only when the buildings changed, not for every vehicle summoned)
    if (!this.farPanes) {
      const panes: CullEntry[] = (this.farPanes = []);
      this.buildingsGroup.updateMatrixWorld(true);
      this.buildingsGroup.traverse((o) => {
        const m = o as THREE.Mesh;
        const mat = m.material as THREE.MeshPhysicalMaterial | undefined;
        if (!m.isMesh || !mat || Array.isArray(mat) || !mat.transparent || !mat.isMeshPhysicalMaterial) return;
        const g = m.geometry;
        if (!g.boundingSphere) g.computeBoundingSphere();
        const sphere = g.boundingSphere!.clone().applyMatrix4(m.matrixWorld);
        panes.push({ obj: m, r: Math.max(0.4, sphere.radius), minDist: 50, center: sphere.center });
      });
    }
    // (walking: drawn together from a distance, render/FarGlass.ts)
    if (this.mode !== 'walk') for (const p of this.farPanes) list.push(p);
    if (this.mode === 'walk') {
      // (stars are small but should be seen from a distance: never hidden nearer than 110 m)
      for (const o of this.stars.group.children) list.push({ obj: o, r: 0.35, minDist: 110 });
      // the street traffic and the summoned vehicle (play state): one merged draw call from afar as well
      // (a traffic car's look is fixed by its number; the summoned one carries its own key)
      const moving = (v: WalkVehicle, key: string): CullEntry => {
        const s = v.def.size;
        const holder = v.holder;
        return { obj: holder, r: 0.5 * Math.hypot(s.w, s.d, s.h), minDist: 45, proxy: () => farProxyFor(key, holder) };
      };
      for (const v of this.traffic.vehicles) list.push(moving(v, `traffic:${v.id}:${v.def.id}`));
      const own = this.summoner.vehicle;
      if (own) list.push(moving(own, String(own.holder.userData.farKey ?? own.id)));
    }
    this.farSummoned = this.summoner.vehicle?.holder ?? null;
    this.farCull.set(list);
    this.farGlass.set(this.mode === 'walk' ? this.farPanes : null);
  }

  // ---- run loop ------------------------------------------------------------------------------

  start(): void {
    if (this.running) return;
    this.running = true;
    this.clock.update();
    const loop = () => {
      if (!this.running) return;
      this.raf = requestAnimationFrame(loop);
      // the editor standing still (only the foliage sways and the clouds drift) is drawn less often:
      // about 30 frames a second, 15 after a while, 10 while another window has the focus – and never
      // more than half the time (a quarter, a seventh) of a slow device's main thread
      const now = performance.now();
      const still = this.stillFor(now);
      if (still > 2000 && now < this.nextFrameAt) return;
      try {
        this.frame();
      } catch (e) {
        this.recoverPhysics(e);
      }
      // (per-system main-thread times: render/frameStats.ts)
      endFrame();
      if (still > 2000) {
        const away = typeof document !== 'undefined' && !document.hasFocus();
        const [gap, rest] = away ? [95, 6] : still > 15000 ? [62, 3] : [29, 1];
        this.nextFrameAt = now + Math.max(gap, (performance.now() - now) * (1 + rest));
      }
    };
    loop();
  }

  /** For how long (ms) nothing in the editor has moved or changed (0 in walk mode). */
  private stillFor(now: number): number {
    if (this.mode === 'walk' || this.dirty || this.photoPending || this.warm.busy || this.drag || useStore.getState().view.autoTime) this.calmSince = now;
    return now - this.calmSince;
  }

  stop(): void {
    const ran = this.running;
    this.running = false;
    cancelAnimationFrame(this.raf);
    // a 2D editor opens over a walk: the walk ends here, no frame will do it (its game and score panel, its
    // keys, the hum of its engine and its physics went on behind the map)
    const { mode } = useStore.getState();
    if (ran && this.mode === 'walk' && mode !== 'walk') {
      this.keepPlace();
      this.mode = mode;
      this.applyMode();
      this.dirty = true;
    }
  }

  /** where the walk was when a 2D editor opened: it goes on there (see applyMode) */
  private resume: { project: string; at: Vec2; y: number; yaw: number } | null = null;

  private keepPlace(): void {
    const v = this.walk.currentVehicle;
    const spec = v?.def.vehicle;
    this.resume =
      spec?.boat || spec?.aircraft
        ? null
        : {
            project: useStore.getState().project.id,
            at: v ? { x: v.holder.position.x, y: v.holder.position.z } : { ...this.walk.pos },
            y: this.walk.y,
            yaw: Math.atan2(-this.walk.forward().x, -this.walk.forward().y),
          };
  }

  private frame(): void {
    const frameStart = performance.now();
    this.frameBusy = false;
    this.renderer.info.reset();
    this.clock.update();
    const dt = this.clock.getDelta();
    this.frameMs += (Math.min(dt * 1000, 1000) - this.frameMs) * 0.1;
    const ticks = this.mode === 'walk' ? gameTicks(dt, this.tickMs) : { n: 1, h: dt };
    let tickCpu = 0;
    if (this.mode === 'walk') {
      this.nearTimer -= dt;
      if (this.nearTimer <= 0) {
        this.nearTimer = 0.5;
        this.updateNearBuildings();
        this.updateDecorations();
      }
    }
    let big = false;
    let changed = false;
    if (this.dirty && this.prebuildFirst()) return;
    if (this.dirty) {
      this.dirty = false;
      const res = this.sync();
      big = res.big;
      changed = res.changed;
      if (changed || big) {
        this.farDirty = true;
        this.farPanes = null;
        if (big) this.batches.wake();
      }
      this.realism.invalidate();
      this.sunShadowKey = '';
    }
    // (per-system main-thread time for the performance overlay and the automatic quality: render/frameStats.ts)
    let ts = stamp();
    if (big || changed) ts = lap('sync', frameStart);
    const sky = useStore.getState().view.weather ?? 'clear';
    this.atmosphere.setWeather(sky === 'clear' ? 'clear' : 'overcast');
    this.advanceClock(dt);
    const sheltered = (sky === 'rain' || roadWetness.value > 0) && this.mode === 'walk' && this.walk.indoors;
    this.weather.update(this.scene, sky, dt, sheltered, this.mode === 'walk' ? this.walk.y : 0, this.quality === 'low', this.atmosphere.night);
    ts = lap('weather', ts);
    this.walk.raining = sky === 'rain';
    this.walk.wetness = sheltered ? 0 : roadWetness.value;
    if (this.mode === 'walk') {
      const walk = this.walk;
      walk.night = this.atmosphere.night;
      walk.driveAssist = useDriveSettings.getState().assist;
      // a long frame (a slow machine) runs as several game ticks: game time keeps pace with real time
      const t0 = performance.now();
      for (let i = 0; i < ticks.n; i++) {
        // (the lifts first: a rider's tick reads where the cabin is now)
        this.lifts.update(ticks.h);
        ts = lap('lifts', ts);
        walk.update(ticks.h);
        ts = lap('walk', ts);
        this.games.update(ticks.h);
        this.stars.update(ticks.h, walk);
        ts = lap('games', ts);
        this.summoner.update();
        this.traffic.update(ticks.h, walk, this.streetSound, this.summoner.vehicle?.holder.position);
        ts = lap('traffic', ts);
        this.drive.update(ticks.h, { night: this.atmosphere.night, listener: this.camera.position });
        ts = lap('drive', ts);
      }
      tickCpu = performance.now() - t0;
      if (this.drive.added) {
        // (dents' scuff overlays, a fallen bumper: their shaders are prepared before they are drawn – a look at
        // the dented car and the fallen parts, not a walk over the whole city in the middle of a crash)
        for (const r of this.drive.takeAdded()) this.warm.scan(r);
      }
      this.updateHeadlight();
      ts = stamp();
      this.updateResidents(ticks.n * ticks.h);
      this.updateParty(ticks.n * ticks.h);
      ts = lap('residents', ts);
    } else this.controls.update();
    ts = lap('controls', ts);
    const vehicle = this.mode === 'walk' ? this.walk.currentVehicle : null;
    if (vehicle && !vehicle.def.vehicle?.aircraft) brushAt(vehicle.holder, vehicle.def.size.w, vehicle.def.size.d, this.walk.vehicleSpeed);
    else if (this.mode === 'walk' && !vehicle) brushAt(this.walk.character.root, 0.56, 0.52, this.walk.speed);
    else brushAt();
    ts = lap('foliage', ts);
    this.streetDamage.update(dt, this.interactions.particles);
    this.particles.update(dt);
    updateEffects(dt);
    ts = lap('particles', ts);
    this.atmosphere.update(dt, this.camera);
    ts = lap('atmosphere', ts);
    const focus = this.mode === 'walk' ? this.walk.character.root.position : this.controls.target;
    this.roadView.tick(dt, this.atmosphere.night, this.camera.position, this.quality === 'low');
    ts = lap('roads', ts);
    this.lights.update(dt, focus, this.atmosphere.night);
    this.streetLights.update(dt, this.lights, useStore.getState().project.site, this.atmosphere.night);
    ts = lap('lights', ts);
    // a far-away overview needs a farther near plane to keep roads and floors from z-fighting
    let near = this.mode === 'walk' ? 0.1 : Math.max(0.1, Math.min(3, this.camera.position.distanceTo(this.controls.target) / 150));
    // flying: the haze and the world's edge move out with height (render/AtmosphericFog.ts), and so does the near plane
    const range = this.mode === 'walk' && this.flight.active ? flightRange(this.camera.position.y, useStore.getState().view.firstPerson) : null;
    if (range) near = range.near;
    // with open country around the town the view reaches its hills and mountains
    // (a lower view budget pulls the haze and the far plane in: render/viewRange.ts)
    const wide = viewWide(this.terrainView.active ? (this.quality === 'low' ? 900 : 1250) : 620, frameBudget.view);
    const fog = this.scene.fog as THREE.Fog | null;
    // (looking down on it from the editor's orbit, the haze starts where the view does)
    const orbit = this.mode === 'walk' || !this.terrainView.active ? 0 : this.camera.position.distanceTo(this.controls.target);
    const fogFar = range ? Math.max(range.fog, wide) : wide + orbit;
    if (fog && 'far' in fog) fog.far = fogFar;
    this.horizon.update(this.camera, range || this.mode === 'walk' ? fogFar : 0, this.groundSize);
    const far = Math.max(range ? range.far : 1200, fogFar + 250);
    if (Math.abs(near - this.camera.near) > this.camera.near * 0.2 || far !== this.camera.far) {
      this.camera.near = near;
      this.camera.far = far;
      this.camera.updateProjectionMatrix();
    }
    ts = lap('camera', ts);
    const t1 = performance.now();
    for (let i = 0; i < ticks.n; i++) this.interactions.update(ticks.h, this.mode === 'walk' ? this.walk.character.root.position : null);
    ts = lap('interactions', ts);
    if (this.mode === 'walk') {
      // what a tick costs lately (gameTicks keeps the ticks within a share of the frame)
      const per = (tickCpu + performance.now() - t1) / ticks.n;
      this.tickMs = this.tickMs > 0 ? this.tickMs * 0.8 + per * 0.2 : per;
    }
    this.updateSun();
    this.cullShadowCasters();
    ts = lap('sun', ts);
    this.updateFarShadows(dt);
    ts = lap('farShadow', ts);
    const walking = this.mode === 'walk';
    const lampLight = walking ? this.lights.brightnessAt(this.walk.character.root.position, this.atmosphere.night) : 0;
    this.realism.update(dt, { walking, indoors: walking && this.walk.indoors, project: useStore.getState().project, focus, lampLight });
    ts = lap('sun', ts);
    // downloaded textures and models: a few per frame, nearest first (assets/apply.ts); about a tenth of a
    // frame, so that a slow device (whose frames are long anyway) does not wait minutes for its trees
    const budget = this.warm.holding ? 12 : Math.min(40, Math.max(3, this.frameMs * 0.1));
    if (pumpAssets(budget, this.camera.position) > 0) this.frameBusy = true;
    ts = lap('assets', ts);
    // the terrain's chunks and woods near the camera (a few milliseconds a frame, more while preparing)
    this.terrainView.update(this.camera.position, this.groundFinish, this.warm.holding ? 14 : Math.min(10, Math.max(2, this.frameMs * 0.08)));
    if (this.terrainView.changed) this.frameBusy = true;
    ts = lap('terrain', ts);
    this.updateFarCull(dt, walking);
    ts = lap('farCull', ts);
    // shaders: after a big change everything visible is prepared while the last image stays on screen;
    // anything that appears later waits (hidden) until its shaders are ready
    this.warmTimer -= dt;
    if (big) this.warm.scan(this.scene, { all: true, hold: 5000 });
    else if (changed || this.warmTimer <= 0) {
      this.warmTimer = Infinity;
      this.warm.scan(this.scene);
    }
    // (the background check for anything new: a slice of the scene per frame, not all of it at once – a
    // thinner one on a short simulation budget)
    else this.warm.scanSlice(this.scene, 4000, this.sweepMs());
    // (a character that swapped its mesh: its new body waits for its shaders – a look at its own objects)
    for (const r of Character.takeRemade()) this.warm.scan(r);
    this.warm.pump(this.scene, this.camera, this.realism.sceneTarget(), this.warmMs());
    if (walking && !this.vehiclesWarm && !this.warm.busy) {
      this.vehiclesWarm = true;
      warmVehicles(this.warm);
    }
    // (entering walk mode before the editor's idle time built the vehicles: their first builds are part of
    // the preparing – not hitches once driving: prebuild.ts#buildVehicles)
    const holding = this.warm.holding || (walking && prebuilder.buildVehicles(40));
    ts = lap('warmup', ts);
    if (holding !== this.preparing) {
      this.preparing = holding;
      this.onPreparing?.(holding);
    }
    const now = performance.now();
    if (holding || big) this.governor.pause(now);
    else if (this.autoQuality && this.lastDrawAt > 0 && now - this.calmSince < 2000) {
      // (not while the editor stands still: those frames are drawn less often on purpose)
      if (this.governor.frame(now - this.lastDrawAt, now, { cpuMs: this.lastCpuMs, busy: this.frameBusy, gpuMs: this.lastGpuMs >= 0 ? this.lastGpuMs : undefined })) this.applyStep();
    }
    this.lastDrawAt = holding ? 0 : now;
    if (holding) {
      // the post-processing passes compile their own shaders the first time they draw: let them do that
      // now (with nothing in view) instead of on the first real frame
      if (!this.passesWarm) {
        this.passesWarm = true;
        const mask = this.camera.layers.mask;
        this.camera.layers.set(30);
        this.realism.render();
        this.camera.layers.mask = mask;
      }
      return;
    }
    if (this.warm.busy) this.frameBusy = true;
    const r0 = performance.now();
    this.gpuTimer.begin();
    this.cockpitView.render(this.renderer, this.scene, this.walk.currentVehicle?.holder, this.walk.motorDriver, this.walk.vehicleSpeed, this.walk.firstPerson, now);
    this.realism.render();
    this.gpuTimer.end();
    const r1 = performance.now();
    addTime('render', r1 - r0);
    this.lastCpuMs = r1 - frameStart;
    const info = this.renderer.info.render;
    this.perf.record(this.lastRenderAt > 0 ? now - this.lastRenderAt : 0, this.lastCpuMs, info.calls, info.triangles);
    this.lastRenderAt = now;
    this.gpuTimer.poll((ms) => {
      this.perf.recordGpu(ms);
      this.lastGpuMs = ms;
    });
    if (this.photoPending) {
      this.photoPending = false;
      this.savePhoto();
    }
  }
  /** A look saved by the first character editor becomes the avatar once, then the old key goes away. */
  private adoptLegacyLook(): void {
    const KEY = 'dream-house-builder:character';
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return;
      localStorage.removeItem(KEY);
      useProgress.getState().setLook(normalizeLook(JSON.parse(raw)));
    } catch {
      /* no storage, or an unreadable value: keep the current avatar */
    }
  }

  // ---- walk-mode extras ----------------------------------------------------------------------

  /** run a walk-mode action button */
  runChoice(id: string): void {
    this.interactions.run(id);
  }

  instrumentKey(kind: 'piano' | 'guitar' | 'drums', code: string): void {
    this.interactions.instrumentKey(kind, code);
  }

  emote(code: string): void {
    const e = EMOTES[code];
    if (!e || this.mode !== 'walk') return;
    if (this.walk.occupation) return;
    if (this.walk.character.getActivity() === e.activity) {
      this.walk.endTimed();
      return;
    }
    this.walk.playFor(e.activity, e.seconds);
    if (e.activity === 'dance') {
      const ps = this.interactions.particles;
      let n = 0;
      const timer = setInterval(() => {
        if (this.walk.character.getActivity() !== 'dance' || ++n > 200) return clearInterval(timer);
        if (Math.random() < 0.5) ps.emit('note', this.walk.character.headWorld().add(new THREE.Vector3(0, 0.3, 0)));
      }, 300);
    }
    if (e.activity === 'clap') {
      for (let i = 0; i < 5; i++) setTimeout(() => sound.sfx('clack', 0.5), 150 + i * 260);
    }
    if (e.activity === 'cheer') sound.sfx('cheer', 0.5);
  }

  jump(): void {
    if (this.mode !== 'walk') return;
    // (the Space key: a game may want it, a trampoline makes a somersault of it)
    this.walk.press('Space');
    this.walk.letGo('Space');
  }

  callPets(): void {
    this.interactions.callPets();
  }

  /** the streets of the site: lanes, limits, junctions (the driving HUD reads them) */
  get streets(): RoadQuery {
    return this.rq;
  }

  /**
   * Play a neighborhood mini-game: build its venue if this project has none yet, walk there, and
   * start the round once the world around it is ready.
   */
  playMiniGame(id: MiniGameId): void {
    const st = useStore.getState();
    if (needsVenue(id)) installMiniGameVenue(id);
    if (st.mode !== 'walk') {
      if (st.scope !== 'site') st.setMode('site');
      st.setMode('walk');
    }
    // stand in front of the game's start sign (games without a venue place the player themselves)
    const sign = useStore.getState().project.site.props.find((f) => f.catalogId === `game-sign-${id}`);
    const go = () => {
      if (sign) {
        const fx = -Math.sin(sign.rotation);
        const fy = Math.cos(sign.rotation);
        const p = { x: sign.x + fx * 2.2, y: sign.y + fy * 2.2 };
        this.walk.teleport(p, Math.atan2(fx, fy), this.rq.groundAt(p.x, p.y));
      }
    };
    // let the walk world (and a freshly built venue) appear first: built, spawned and its shaders ready
    this.games.startWhenReady(id, () => this.mode === 'walk' && !this.dirty && !this.pendingSpawn && !this.preparing, go);
  }

  /**
   * Summon a catalog vehicle in walk mode (for the picker and for mini-games): it appears on a free
   * spot next to the walker (or at `at`, a site point), facing the walker's way (or `heading`, a plan
   * heading like `holder.rotation.y`), and – unless `mount` is false – the player is in the driver's
   * seat at once. Indoors it appears at the nearest free place outdoors. Only one summoned vehicle
   * exists: the previous one goes. Play state: never saved, gone when walk mode ends.
   * Returns the vehicle, or null (not in walk mode, not a vehicle, no free place).
   */
  summonVehicle(catalogId: string, opts: { at?: Vec2; heading?: number; colors?: Record<string, string>; mount?: boolean; test?: boolean } = {}): WalkVehicle | null {
    if (this.mode !== 'walk') return null;
    const def = getFurniture(catalogId);
    if (!def?.vehicle) return null;
    const walk = this.walk;
    const air = def.vehicle.aircraft;
    // (the player's own designs: what flies on wheels starts from a runway, what only swims from the water)
    const own = air?.kind === 'craft' ? air.model : null;
    if (!opts.at && (air?.kind === 'plane' || (own && own.style === 'fly' && own.wheels.length > 0))) {
      // an aeroplane needs a runway: it waits at the start of the nearest one (if the site has any)
      const p = walk.pos;
      const best = runwayStarts(useStore.getState().project.site.props).sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y))[0];
      if (best) opts = { ...opts, at: { x: best.x, y: best.y }, heading: opts.heading ?? best.heading };
    }
    // a design without wheels or skids that swims, or a seaplane: a hull's depth is found by the water itself
    const swims = own && !own.wheels.length && own.style !== 'hover' && buoyancyOk(own) && !own.design.extras.some((e) => e.kind === 'skids');
    // cars, buses and motorbikes belong on the street (bicycles, scooters and aircraft wherever the walker is)
    const kind = def.vehicle.kind;
    const street = (!air || (own?.style === 'drive' && own.wheels.length > 0)) && kind !== 'bicycle' && kind !== 'scooter';
    if (opts.test && !opts.at && walk.currentVehicle?.def.id !== catalogId) {
      const spot = this.testSpot(!def.vehicle.boat && (street || !air), !!swims);
      if (spot) opts = { ...opts, at: spot.at, heading: spot.heading };
    }
    let from = opts.at ?? walk.pos;
    let y = opts.at ? this.rq.groundAt(opts.at.x, opts.at.y) : walk.y;
    let heading = opts.heading ?? walk.facing;
    let exact = !!opts.at;
    const cur = walk.currentVehicle;
    if (cur && !opts.at) {
      // swapping vehicles: the new one takes the place of the one being driven
      from = { x: cur.holder.position.x, y: cur.holder.position.z };
      // (out of an aircraft in the air: the new one waits on the ground below)
      y = this.flight.active && this.flight.state && !this.flight.state.onGround ? this.rq.groundAt(from.x, from.y) : cur.holder.position.y;
      heading = opts.heading ?? cur.holder.rotation.y;
      exact = true;
    }
    const boat = def.vehicle.boat ?? (swims ? { draft: 0.3, waterline: 0.1 } : null);
    if (boat) {
      // a boat: on the nearest open water (a lake, a stream, a pond), bow out from the shore
      const spot = findWaterSpot(walk.world, (x, z) => this.waterOf(x, z), { x: from.x, z: from.y, w: def.size.w, d: def.size.d, draft: boat.draft, heading, exact }, 160);
      if (!spot) {
        useWalk.getState().toast(swims ? '🌊 אין כאן מים קרובים – הכלי הזה צריך אגם, נחל או בריכה' : '🛶 אין כאן מים קרובים – סירות שטות באגם, בנחל או בבריכה');
        return null;
      }
      if (cur) walk.getOut();
      this.summoner.clear(walk.world);
      const v = this.summoner.spawn(def, { ...spot, y: spot.y - boat.waterline }, opts.colors);
      if (!v) return null;
      this.summoner.extend(walk.world);
      this.warm.scan(this.scene);
      if (opts.mount !== false) walk.drive(v);
      return v;
    }
    if (cur) walk.getOut();
    this.summoner.clear(walk.world);
    const road = street ? { on: (x: number, z: number) => this.rq.onRoad(x, z), heading: (x: number, z: number) => this.rq.headingAt(x, z) } : undefined;
    const spot = findSpawnSpot(walk.world, { x: from.x, z: from.y, y, heading, w: def.size.w, d: def.size.d, h: def.size.h, exact, road });
    if (!spot) {
      useWalk.getState().toast('אין כאן מקום פנוי לכלי רכב 🙁');
      return null;
    }
    const v = this.summoner.spawn(def, spot, opts.colors);
    if (!v) return null;
    this.summoner.extend(walk.world);
    this.warm.scan(this.scene);
    if (opts.mount !== false) walk.drive(v);
    return v;
  }

  /** Where a design from the workshop is tried first (null = beside the walker). */
  private testSpot(drives: boolean, swims: boolean): TestSpot | null {
    const from = this.walk.pos;
    if (drives) {
      const lane = (x: number, y: number) => {
        const n = this.rq.nearestLane(x, y, 0, 6, (l) => l.kind !== 'link');
        if (!n) return null;
        const p = laneAt(n.lane, n.s);
        return { x: p.x, y: p.y, heading: Math.atan2(p.hx, p.hy) };
      };
      return openRoad(lane, (x, y) => this.rq.onAsphalt(x, y), from);
    }
    if (swims) return openWater((x, y) => this.waterOf(x, y)?.depth ?? 0, this.rq.terrain?.lakes ?? [], from, 1);
    return null;
  }

  /** Remove the summoned vehicle (the player gets out first). */
  dismissVehicle(): void {
    const v = this.summoner.vehicle;
    if (!v) return;
    if (this.walk.currentVehicle === v) this.walk.getOut();
    this.summoner.clear(this.walk.world);
  }

  /** the vehicle summoned with `summonVehicle` (null = none) */
  get summonedVehicle(): WalkVehicle | null {
    return this.summoner.vehicle;
  }

  /** A choice in the vehicle picker (or a click on the map after one). */
  private onVehicleRequest(req: VehicleRequest): void {
    const vehicles = useVehicles.getState();
    vehicles.done(req.seq);
    const st = useStore.getState();
    if (this.mode === 'walk') {
      if (useMiniGame.getState().active) {
        useWalk.getState().toast('קודם מסיימים את המשחק 🙂');
        return;
      }
      const heading = req.heading ?? (req.at ? this.roadHeading(req.at) : null);
      this.pickedVehicle = this.summonVehicle(req.catalogId, { colors: req.colors, at: req.at ?? undefined, heading: heading ?? undefined, test: req.test });
      return;
    }
    // outside walk mode: walk mode starts at the clicked place (or the usual place), already driving
    // (the heading along the road is worked out when walk mode starts: the roads are known by then)
    this.vehicleStart = { ...req };
    if (req.at && st.scope !== 'site') st.setMode('site');
    if (useStore.getState().mode !== 'walk') st.setMode('walk');
  }

  /** On a road: the heading along it (the longer run of road cells); elsewhere the camera's direction. */
  private roadHeading(p: Vec2): number {
    const along = this.rq.headingAt(p.x, p.y);
    if (along !== null) return along;
    const i = Math.floor(p.x / ROAD_CELL);
    const j = Math.floor(p.y / ROAD_CELL);
    const has = (a: number, b: number) => this.roads.has(`${a},${b}`);
    if (has(i, j)) {
      const ew = (has(i - 1, j) ? 1 : 0) + (has(i + 1, j) ? 1 : 0);
      const ns = (has(i, j - 1) ? 1 : 0) + (has(i, j + 1) ? 1 : 0);
      if (ew > ns) return Math.PI / 2;
      if (ns > ew) return 0;
    }
    const dx = p.x - this.camera.position.x;
    const dz = p.y - this.camera.position.z;
    return Math.abs(dx) + Math.abs(dz) > 1e-3 ? Math.atan2(dx, dz) : 0;
  }

  takePhoto(): void {
    this.photoPending = true;
    sound.sfx('shutter');
    useProgress.getState().report('photo-taken');
    useWalk.getState().set({ flash: Date.now() });
  }

  private savePhoto(): void {
    try {
      // supersampled at a higher resolution when the quality preset allows it, else the canvas as shown
      void snap(this.realism.photo() ?? this.renderer.domElement);
    } catch (err) {
      console.warn('photo failed', err);
    }
  }

  /** Where the player stands and looks (site coordinates). */
  standing(): Standing {
    return { at: { x: this.walk.pos.x, y: this.walk.pos.y }, floor: this.walk.y, look: this.walk.forward() };
  }

  private shortcut(code: string): boolean {
    // standing in a lift: the numbers choose floors
    if (this.lifts.key(code)) return true;
    if (EMOTES[code]) {
      this.emote(code);
      return true;
    }
    const st = useStore.getState();
    switch (code) {
      case 'KeyC':
        this.callPets();
        return true;
      case 'KeyP':
        this.takePhoto();
        return true;
      case 'KeyN': {
        const order: TimeOfDay[] = ['day', 'sunset', 'night'];
        this.setTime(DAY_MOMENTS[order[(order.indexOf(momentOf(st.view.timeOfDay)) + 1) % order.length]]);
        return true;
      }
      case 'KeyM': {
        const m = !sound.isMuted();
        sound.setMuted(m);
        audio.muted = m;
        useWalk.getState().set({ muted: m });
        return true;
      }
    }
    return false;
  }

  /** Time of day: follows the store (slider) and runs on its own when the clock is switched on. */
  private advanceClock(dt: number): void {
    const view = useStore.getState().view;
    if (view.timeOfDay !== this.storeTime) {
      // changed from outside (slider, sleeping…)
      this.storeTime = view.timeOfDay;
      this.time = view.timeOfDay;
    }
    if (view.autoTime) {
      // a full day in 12 minutes; the night passes twice as fast
      const rate = this.atmosphere.night > 0.9 ? 4 : 2;
      this.time = (this.time + dt * (rate / 60)) % 24;
      this.clockTimer -= dt;
      if (this.clockTimer <= 0) {
        this.clockTimer = 1;
        this.storeTime = Math.round(this.time * 60) / 60;
        useStore.getState().setView({ timeOfDay: this.storeTime });
      }
    }
    const before = this.atmosphere.night;
    this.atmosphere.setTime(this.time);
    const night = this.atmosphere.night;
    // the city's windows, signs and lamps (seen from anywhere, also from inside a house)
    setCityGlow(night);
    if (before > 0.45 !== night > 0.45) this.interactions.refreshLights();
    // lit windows glow for whoever looks at a house from outside; from inside the panes stay dark
    const indoors = this.mode === 'walk' && this.walk.indoors;
    const glow = this.windowGlow < 0 ? night : this.windowGlow + ((indoors ? 0 : night) - this.windowGlow) * Math.min(1, dt * 3);
    if (Math.abs(glow - this.windowGlow) > 0.004 || (glow < 0.004 && this.windowGlow !== 0)) {
      this.windowGlow = glow < 0.004 ? 0 : glow;
      setWindowGlow(this.windowGlow);
    }
    const bloom = this.realism.pipeline.bloom;
    if (bloom) {
      // by day the sky itself is far brighter than any lamp: keep the glow for the evening,
      // and keep it gentle in a lit room
      bloom.threshold = 4 - 2.9 * night;
      bloom.strength = 0.03 + 0.32 * night * (indoors ? 0.2 : 1);
    }
  }

  /** Jump to an hour (used when the character sleeps until morning). */
  setTime(hours: number): void {
    this.time = hours;
    this.storeTime = hours;
    useStore.getState().setView({ timeOfDay: hours });
  }

  /** Stars found / placed in this neighborhood. */
  starCount(): { found: number; total: number } {
    return this.stars.count;
  }

  /** Headlights of the vehicle being driven switch on after dark. */
  private updateHeadlight(): void {
    const lamp = this.lights.headlight;
    const v = this.walk.currentVehicle;
    const on = !!v && this.atmosphere.night > 0.35 && v.def.vehicle!.kind !== 'scooter';
    // (smashed headlamps: the beam goes dark)
    lamp.intensity += ((on ? 260 * (1 - 0.9 * this.drive.headlampsOut(v.id)) : 0) - lamp.intensity) * 0.15;
    if (!v) return;
    const front = v.def.size.d / 2;
    if (roadRig(v.holder)) {
      lamp.position.set(0, 0.66, front).applyQuaternion(v.holder.quaternion).add(v.holder.position);
      lamp.target.position.set(0, -0.65, 16).applyQuaternion(v.holder.quaternion).add(lamp.position);
      return;
    }
    const phi = v.holder.rotation.y;
    const fx = Math.sin(phi);
    const fz = Math.cos(phi);
    lamp.position.set(v.holder.position.x + fx * front, v.holder.position.y + Math.min(0.9, v.def.size.h * 0.45), v.holder.position.z + fz * front);
    lamp.target.position.set(lamp.position.x + fx * 16, 0, lamp.position.z + fz * 16);
  }

  /** garages and petrol stations of the neighborhood: a slow drive-by repairs the vehicle */
  private repairSpots(): Array<{ x: number; y: number }> {
    const out: Array<{ x: number; y: number }> = [];
    for (const e of this.props.entries.values()) {
      const def = getFurniture(e.item.catalogId);
      if (def && isRepairSpot(def)) out.push({ x: e.item.x, y: e.item.y });
    }
    return out;
  }

  /** What the floor is made of at a place (for footsteps). */
  private surfaceAt(x: number, y: number, feetY: number): Surface {
    const { project } = useStore.getState();
    const fromFinish = (id: string): Surface => {
      if (/carpet/.test(id)) return 'carpet';
      if (/plank|wood|herringbone|deck|oak|walnut|maple/.test(id)) return 'wood';
      if (/grass|soil/.test(id)) return 'grass';
      if (/sand|gravel/.test(id)) return 'sand';
      if (/water/.test(id)) return 'water';
      if (/asphalt/.test(id)) return 'asphalt';
      if (/paver|cobble|stone|concrete/.test(id)) return 'stone';
      return 'tile';
    };
    for (const b of project.buildings) {
      const local = toLocal(b, { x, y });
      for (let i = b.levels.length - 1; i >= 0; i--) {
        if (Math.abs(levelElevation(b, i) - feetY) > 1) continue;
        const lvl = b.levels[i];
        const graph = getGraph(lvl.walls);
        const room = roomAt(graph, local);
        if (room) return fromFinish(styleOfRoom(graph, room, lvl.roomStyles)?.floor ?? b.defaultFloor);
        const balcony = lvl.balconies?.length ? balconyAt(lvl, local) : null;
        if (balcony) return fromFinish(balconyLook(balcony).floor);
      }
    }
    // (the height above the ground there: up on a hill is still out of doors)
    const above = feetY - this.rq.groundAt(x, y);
    if (above > 1) return 'wood'; // stairs
    const kind = above < 0.5 ? this.rq.kindAt(x, y) : this.rq.hits(x, y).some((h) => Math.abs(h.top - feetY) < 0.4) ? 'asphalt' : null;
    if (kind === 'sidewalk' || kind === 'island') return 'stone';
    if (kind) return 'asphalt';
    for (let i = project.site.areas.length - 1; i >= 0; i--) {
      const a = project.site.areas[i];
      if (x >= a.x0 && x <= a.x1 && y >= a.y0 && y <= a.y1) return fromFinish(a.finish);
    }
    const lake = this.rq.terrain?.waterAt(x, y);
    if (lake && feetY > lake.level + 0.15) return 'wood'; // up on a pier
    const wild = this.rq.terrain && above < 0.6 ? this.terrainKind(x, y) : null;
    if (wild) return wild === 'dirt' ? 'sand' : wild === 'grass' ? 'grass' : wild;
    return fromFinish(project.site.ground);
  }

  /**
   * What the open country is like underfoot / under a tyre at a point (null: plain lawn, or no terrain):
   * trails of dirt and sand, mud, rock, snow, the shallow edge of a stream.
   */
  private terrainKind(x: number, y: number): 'grass' | 'dirt' | 'sand' | 'stone' | 'water' | null {
    const t = this.rq.terrain;
    if (!t) return null;
    if (t.waterAt(x, y)) return 'water';
    switch (t.surfaceAt(x, y)) {
      case 'meadow':
        return null;
      case 'dry':
      case 'forest':
        return 'grass';
      case 'dirt':
      case 'mud':
        return 'dirt';
      case 'sand':
      case 'snow':
        return 'sand';
      case 'rock':
        return 'stone';
    }
  }

  /** Keep the shadow frustum centred on what the camera looks at. */
  private updateSun(): void {
    const sun = this.atmosphere.sun;
    const focus = this.mode === 'walk' ? this.walk.character.root.position : this.controls.target;
    const center = this.sunCenter;
    // walking, the map covers a small square: a smaller map is as sharp there and much cheaper
    const size = (this.mode === 'walk' ? this.realism.preset.walkShadowMapSize : this.realism.preset.shadowMapSize) * this.realism.shadowScale;
    if (sun.shadow.mapSize.x !== size) {
      sun.shadow.mapSize.setScalar(size);
      sun.shadow.map?.dispose();
      sun.shadow.map = null;
    }
    const walking = this.mode === 'walk';
    const range = this.realism.sunShadowFit(walking, focus, this.camera.position.distanceTo(this.controls.target), center, { speed: walking ? this.camSpeed : 0, view: budget.view });
    snapToShadowTexels(center, this.atmosphere.lightDir, (2 * range) / sun.shadow.mapSize.x);
    const cam = sun.shadow.camera;
    if (cam.right !== range) {
      cam.left = -range;
      cam.right = range;
      cam.top = range;
      cam.bottom = -range;
      cam.near = 1;
      cam.far = 420;
      cam.updateProjectionMatrix();
    }
    // (in proportion to the texels: walking, the old fixed 13 cm let the sun leak in under ceilings and along
    // the corners of rooms, and shadows let go of the feet of what threw them)
    const bias = sunShadowBias(range, sun.shadow.mapSize.x);
    sun.shadow.bias = -bias.depth / (cam.far - cam.near);
    sun.shadow.normalBias = bias.normal;
    sun.target.position.copy(center);
    sun.position.copy(sun.target.position).addScaledVector(this.atmosphere.lightDir, 200);
    // Walking, the character, people, pets and cars cast moving shadows: the map is drawn every frame.
    // In the editor nothing but the foliage moves, and the map covers up to 340 m (every prop of the
    // neighborhood casts into it): it is redrawn only when the light, its square or the scene changed,
    // and a few times a second for the swaying trees. (Orbiting around the target costs no shadows.)
    const shadow = sun.shadow;
    if (this.mode === 'walk') {
      // (automatic quality may redraw it every other frame: the map and its matrix stay together, so
      // shadows lag by a frame at most instead of jumping)
      const ground = this.flight.active ? (this.flight.state?.groundY ?? 0) : this.walk.y;
      const every = shadowEvery({ auto: this.autoQuality, stepEvery: this.governor.step.shadowEvery, view: budget.view, height: this.camera.position.y - ground });
      shadow.autoUpdate = false;
      shadow.needsUpdate = ++this.sunShadowAge % every === 0 || !shadow.map;
      this.sunShadowKey = '';
    } else {
      const d = this.atmosphere.lightDir;
      const key = `${center.x},${center.z},${range},${d.x},${d.y},${d.z},${shadow.mapSize.x}`;
      shadow.autoUpdate = false;
      if (key !== this.sunShadowKey || this.sunShadowAge >= 6 || !shadow.map) {
        this.sunShadowKey = key;
        this.sunShadowAge = 0;
        shadow.needsUpdate = true;
      } else this.sunShadowAge++;
    }
  }

  /** The far shadow map follows the focus (redrawn only when it has moved on: see FarShadows.ts). */
  private updateFarShadows(dt: number): void {
    const project = useStore.getState().project;
    const walking = this.mode === 'walk';
    const size = this.realism.preset.farShadow ?? 0;
    this.farShadows.map.setQuality(size, this.realism.step.farSoft !== false && this.quality !== 'low');
    if (!size) return;
    const focus = walking ? this.walk.character.root.position : this.controls.target;
    const ground = walking && this.flight.active ? (this.flight.state?.groundY ?? 0) : walking ? this.walk.y : 0;
    const w = this.farShadows.world;
    w.project = project;
    w.props = this.props;
    w.furniture = this.roadView.furniture;
    w.trees = this.terrainView.forest.list;
    this.farShadows.update(dt, this.renderer, focus, this.atmosphere.lightDir, this.camera.position.y - ground);
  }

  /**
   * Only the static batches with instances where a shadow map drawn this frame looks cast shadows
   * (StaticBatches.cullShadows): the sun's square around the walker sees a small part of the site.
   */
  private cullShadowCasters(): void {
    if (!this.renderer.shadowMap.enabled) return;
    const vols: ShadowVolume[] = [];
    const sun = this.atmosphere.sun;
    const shadow = sun.shadow;
    if (sun.castShadow && sun.visible && (shadow.needsUpdate || shadow.autoUpdate)) {
      // (where the renderer will put the shadow camera; the map's own camera and matrix stay with the map
      // until it is drawn again)
      const cam = this.sunCullCam;
      const sc = shadow.camera;
      if (cam.left !== sc.left || cam.right !== sc.right || cam.top !== sc.top || cam.bottom !== sc.bottom || cam.near !== sc.near || cam.far !== sc.far) {
        cam.left = sc.left;
        cam.right = sc.right;
        cam.top = sc.top;
        cam.bottom = sc.bottom;
        cam.near = sc.near;
        cam.far = sc.far;
        cam.updateProjectionMatrix();
      }
      cam.position.copy(sun.position);
      cam.lookAt(sun.target.position);
      cam.updateMatrixWorld();
      vols.push({ camera: cam });
    }
    this.lights.shadowReach(vols);
    this.batches.cullShadows(vols);
  }
  private sunCullCam = new THREE.OrthographicCamera();
  private sunCenter = new THREE.Vector3();
  /** what the sun's shadow map was last drawn for (editor views) and frames since */
  private sunShadowKey = '';
  private sunShadowAge = 0;

  private framePhotos!: FramePhotos;

  /** The families at home (render3d/residents/): loaded when a project first has one. */
  private residents: import('./residents/Residents').Residents | null = null;
  private residentsLoading = false;

  private updateResidents(dt: number): void {
    if (this.residents) {
      this.residents.update(dt);
      return;
    }
    if (this.residentsLoading || !useStore.getState().project.buildings.some((b) => b.family)) return;
    this.residentsLoading = true;
    void loadPart(() => import('./residents/Residents')).then(({ Residents }) => {
      if (!this.residentsLoading) return;
      this.residents = new Residents({
        scene: this.scene,
        walk: this.walk,
        hour: () => this.time,
        holder: (id) => this.interactions.holderOf(id),
        screen: (id, kind, on) => this.interactions.screenByResident(id, kind, on),
        closed: (x, y) => this.rq.onRoad(x, y) || !!this.waterOf(x, y),
        unseen: () => this.preparing,
        emit: (kind, at, count, spread) => this.interactions.particles.emit(kind, at, { count, spread }),
      });
    }, () => setTimeout(() => (this.residentsLoading = false), 30_000)); // (no connection: ask again later)
  }

  /** Holiday and season decorations at the front doors (render3d/holidays/): loaded by the first tour that wants them. */
  private decorations: import('./holidays/Decorations').Decorations | null = null;
  private decorationsLoading = false;

  private updateDecorations(): void {
    const what = refreshFestive();
    if (this.decorations) {
      this.decorations.update(useStore.getState().project, this.rq, what, this.camera.position, this.atmosphere.night > 0.2);
      return;
    }
    if (this.decorationsLoading || !what || this.preparing) return;
    this.decorationsLoading = true;
    void loadPart(() => import('./holidays/Decorations')).then(({ Decorations }) => {
      if (!this.decorationsLoading) return;
      this.decorations = new Decorations(this.scene, (o) => this.warm.hold(o), applySoon, this.relight);
      const holiday = wishToday();
      if (holiday) useProgress.getState().setFlash(`${holiday.icon} ${holiday.greeting}`);
    }, () => setTimeout(() => (this.decorationsLoading = false), 60_000));
  }

  /** The neighbours' party (render3d/holidays/Party.ts), when the player asks for one. */
  private party: import('./holidays/Party').Party | null = null;

  startParty(): void {
    if (this.mode !== 'walk' || useParty.getState().phase !== 'off') return;
    const say = (text: string) => useProgress.getState().setFlash(text);
    useParty.setState({ phase: 'starting' });
    void loadPart(() => import('./holidays/Party')).then(({ startParty }) => {
      useParty.setState({ phase: 'off' });
      if (this.mode !== 'walk') return;
      const now = this.standing();
      this.party = startParty(
        {
          scene: this.scene,
          walk: this.walk,
          groundAt: (x, y) => this.rq.groundAt(x, y),
          hold: (o) => this.warm.hold(o),
          emit: (kind, at, count, spread) => this.interactions.particles.emit(kind, at, { count, spread }),
        },
        useStore.getState().project,
        this.rq,
        now.at,
        now.look,
        (x, y) => !this.waterOf(x, y),
      );
      if (this.party) this.relight();
      say(this.party ? '🎈 השכנים בדרך! המסיבה בחוץ, ליד הדגלים והבלונים' : 'אין כאן מספיק מקום פתוח. נסו ליד גינה או מדשאה');
    }, () => {
      useParty.setState({ phase: 'off' });
      say('המסיבה לא נטענה – אולי אין חיבור לאינטרנט. נסו שוב');
    });
  }

  cutCake(): void {
    this.party?.cutCake();
  }

  endParty(): void {
    this.party?.end();
  }

  private relight = (): void => this.lights.setSources(this.collectLamps());

  private updateParty(dt: number): void {
    if (!this.party) return;
    // (a game has its own music and its own people)
    if (useMiniGame.getState().active) this.party.end();
    this.party.update(dt);
    if (this.party.over) this.dropParty();
  }

  private dropParty(): void {
    if (!this.party) return;
    this.party.dispose();
    this.party = null;
    this.relight();
  }

  /** Interiors are only furnished for buildings close to the walker. */
  private updateNearBuildings(): void {
    const p = this.walk.pos;
    const near = new Set<string>();
    for (const b of useStore.getState().project.buildings) {
      const box = this.localBounds(b);
      const c = toSite(b, { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 });
      const r = Math.hypot(box.maxX - box.minX, box.maxY - box.minY) / 2;
      if (Math.hypot(c.x - p.x, c.y - p.y) < r + 22) near.add(b.id);
    }
    if (near.size !== this.nearBuildings.size || [...near].some((id) => !this.nearBuildings.has(id))) {
      this.nearBuildings = near;
      this.dirty = true;
    }
  }

  private localBounds(b: Building): { minX: number; minY: number; maxX: number; maxY: number } {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const lvl of b.levels) {
      for (const w of lvl.walls) {
        for (const p of [w.a, w.b]) {
          minX = Math.min(minX, p.x);
          minY = Math.min(minY, p.y);
          maxX = Math.max(maxX, p.x);
          maxY = Math.max(maxY, p.y);
        }
      }
    }
    if (minX === Infinity) return { minX: -3, minY: -3, maxX: 3, maxY: 3 };
    return { minX, minY, maxX, maxY };
  }

  // ---- scene sync ----------------------------------------------------------------------------

  private level(): Level {
    const st = useStore.getState();
    return currentLevel(st.project, st.levelIndex);
  }

  private activeElevation(): number {
    const st = useStore.getState();
    const b = currentBuilding(st.project);
    return levelElevation(b, Math.min(st.levelIndex, b.levels.length - 1));
  }

  /** Bring the scene up to date with the store. `changed`: objects were added or rebuilt; `big`: the
   * view changed as a whole (first build, mode, scope, quality) */
  private sync(): { changed: boolean; big: boolean } {
    const st = useStore.getState();
    const { project, view } = st;
    let big = this.syncCount++ === 0;
    if (view.autoQuality !== this.autoQuality) {
      this.autoQuality = view.autoQuality;
      this.governor.reset(performance.now());
      this.qualityDirty = true;
    }
    // a better preset earned by automatic quality is taken when the view is prepared anyway
    if (this.autoQuality && this.governor.promotion && (st.mode !== this.mode || !this.viewKey.startsWith(`${st.scope}|`))) {
      if (this.governor.takePromotion(performance.now())) saveAutoLevel(this.gpu, this.governor.level);
    }
    const quality = this.autoQuality ? (this.governor.step.preset ?? view.quality) : view.quality;
    if (quality !== this.quality || this.qualityDirty) {
      this.qualityDirty = false;
      this.applyQuality(quality);
      big = true;
    }
    const modeChanged = st.mode !== this.mode;
    if (modeChanged) big = true;
    const viewKey = `${st.scope}|${st.buildingIndex}|${st.levelIndex}|${view.showRoof}|${view.wallsLow}`;
    if (viewKey !== this.viewKey) {
      this.viewKey = viewKey;
      big = true;
    }
    if (modeChanged) this.mode = st.mode;
    const walking = this.mode === 'walk';
    const active = st.scope === 'building' && !walking ? currentBuilding(project) : null;

    // (a bigger neighborhood gets a bigger ground)
    const groundSize = Math.max(900, Math.ceil((siteReach(project.site) * 2 + 260) / 100) * 100);
    if (groundSize !== this.groundSize) {
      this.groundSize = groundSize;
      this.ground.geometry.dispose();
      this.ground.geometry = groundGeometry(groundSize);
    }
    if (project.site.ground !== this.groundFinish) {
      this.groundFinish = project.site.ground;
      // shared material: never clone it, the library upgrades its textures in place
      this.ground.material = finishes.material(this.groundFinish);
    }

    // buildings
    let changed = false;
    const seen = new Set<string>();
    for (const b of project.buildings) {
      seen.add(b.id);
      let bv = this.buildings.get(b.id);
      if (!bv) {
        bv = new BuildingView(b.id);
        this.buildings.set(b.id, bv);
        this.buildingsGroup.add(bv.group);
        changed = true;
      }
      const isActive = b === active;
      const level = Math.min(st.levelIndex, b.levels.length - 1);
      const res = bv.update(b, {
        activeLevel: isActive && !view.showRoof ? level : null,
        wallsLow: isActive && view.wallsLow,
        ceilings: walking,
        furniture: isActive || (walking && this.nearBuildings.has(b.id)),
      });
      changed = changed || res;
    }
    for (const [id, bv] of this.buildings) {
      if (!seen.has(id)) {
        this.buildingsGroup.remove(bv.group);
        bv.dispose();
        this.buildings.delete(id);
        changed = true;
      }
    }

    // roads, areas, props
    const siteKey = [project.site.roads, project.site.areas, project.site.streets];
    if (siteKey.some((v, i) => v !== this.siteKey[i])) {
      this.siteKey = siteKey;
      if (this.siteGroup) {
        this.scene.remove(this.siteGroup);
        this.siteGroup.traverse((m) => (m as THREE.Mesh).geometry?.dispose());
      }
      this.siteGroup = buildSite(project.site);
      this.scene.add(this.siteGroup);
      this.roads = roadSet(project.site);
      this.rq = roadQuery(project.site);
      changed = true;
    }
    if (this.roadView.update(project.site)) changed = true;
    this.roadView.batch(walking);
    // the open country: its field follows the terrain and the flat ground the town keeps clear of it
    this.rq.setTerrain(project.site);
    const terrainMoved = this.rq.terrain !== this.terrainField;
    if (terrainMoved) {
      this.terrainField = this.rq.terrain;
      this.terrainView.setField(this.rq.terrain);
      // (the editor's camera may back off far enough to take in the hills around the town)
      this.controls.maxDistance = this.rq.terrain ? 760 : 420;
      this.batches.wake();
      changed = true;
    }
    if (this.props.sync(project.site.props, { levelHeight: 2.7, rise: 3, lights: false }) || terrainMoved) {
      changed = true;
      this.farDirty = true;
      // props stand on the ground (a little higher on sidewalks, up on the hills), boats float on the lakes
      for (const e of this.props.entries.values()) {
        e.holder.position.y = e.item.elevation + this.propFloor(e.item);
        // (the item's behaviours put it back at this height when they stop)
        this.interactions.updateItem(e.item);
      }
    }
    if (this.plots.update(project.site, project.buildings)) changed = true;

    // lamps of the site and of every furnished building
    const lampKey: unknown[] = [project.site.props, project.site.streets, ...project.buildings.flatMap((b) => [b, this.buildings.get(b.id)?.levels[0]?.items.entries.size ?? 0])];
    if (lampKey.length !== this.lampKey.length || lampKey.some((v, i) => v !== this.lampKey[i])) {
      this.lampKey = lampKey;
      this.lights.setSources(this.collectLamps());
    }

    if (modeChanged) this.applyMode();
    // (what the walk world is made of: a new name or date alone does not rebuild it, nor its physics)
    if (walking && (changed || modeChanged || project.site !== this.walkSite || project.buildings !== this.walkBuildings)) {
      this.walkSite = project.site;
      this.walkBuildings = project.buildings;
      this.walk.world = this.buildWalkWorld();
      this.physics?.setWorld(this.walk.world);
      this.interactions.setWorld(this.walk.world);
      if (this.pendingSpawn) {
        const { start, y, yaw } = this.pendingSpawn;
        this.pendingSpawn = null;
        this.walk.teleport(start, yaw, y);
      }
      // walk mode started from the vehicle picker: in the driver's seat right away
      const vs = this.vehicleStart;
      if (vs) {
        this.vehicleStart = null;
        this.pickedVehicle = this.summonVehicle(vs.catalogId, { colors: vs.colors, at: vs.at ?? undefined, heading: vs.heading ?? undefined, test: vs.test });
      }
    }
    this.syncSelection();
    this.syncGhost();
    this.walk.firstPerson = view.firstPerson;

    const frameKey = `${project.id}|${st.scope}|${st.scope === 'building' ? st.buildingIndex : ''}`;
    if (!walking && frameKey !== this.framedKey) {
      this.framedKey = frameKey;
      this.frameAll();
    }
    // the window lights join the scene by themselves while walking: their shader variant is prepared too
    const windows = this.realism.windows;
    this.warm.variants = walking && windows.size > 0 ? [windows.flipVisibility] : [];
    return { changed, big };
  }
  private syncCount = 0;
  private viewKey = '';
  private prebuildSince = 0;

  /**
   * The warm-up's time a frame (ms): 14 while the last image is kept, else 5 – 8 when hundreds of objects
   * wait hidden (a teleport), and 6 % of the frame on long frames (a slow device: at a few frames a second
   * a fixed few ms would upload a texture or two a frame, and what came into view would stay hidden for
   * half a minute).
   */
  private warmMs(): number {
    if (this.warm.holding) return 14;
    return Math.min(40, Math.max(this.warm.hidden > 100 ? 8 : 5, this.frameMs * 0.06));
  }

  /** the warm-up's background sweep: about this long a frame (0.8 ms at full simulation budget, 0.4 at the least) */
  private sweepMs(): number {
    return 0.27 + 0.53 * budget.sim;
  }

  /**
   * The 3D view or walk mode opens before the editor's idle time built the project's items: they are built
   * first, a slice per frame behind the "preparing" screen (prebuild.ts#buildItems), until all are (at
   * most a minute: a slow device takes 15-20 s for the sample city); the first sync then mostly clones
   * them. True while this frame did that (and nothing else).
   */
  private prebuildFirst(): boolean {
    const { mode, project } = useStore.getState();
    if (mode === this.mode || (mode !== 'walk' && mode !== 'view3d')) return false;
    const now = performance.now();
    // (straight after the page opened the prebuilder may not have listed the project's items yet)
    if (!this.prebuildSince) prebuilder.plan(project);
    this.prebuildSince ||= now;
    if (now - this.prebuildSince > 60_000 || prebuilder.buildItems(40) === 0) {
      this.prebuildSince = 0;
      return false;
    }
    if (!this.preparing) {
      this.preparing = true;
      this.onPreparing?.(true);
    }
    return true;
  }

  /**
   * The floor a site prop stands on: the ground – or, out on a lake or stream of the open country, the
   * water: boats and floating things on it, piers just above it, reeds rooted a little below.
   */
  private propFloor(f: FurnitureItem): number {
    const t = this.rq.terrain;
    const def = getFurniture(f.catalogId);
    const boat = def?.vehicle?.boat;
    if (boat) {
      // a boat floats as deep as it sits when it is driven (WalkController.driveBoat)
      const w = this.waterOf(f.x, f.y);
      return w ? w.level - boat.waterline : this.rq.groundAt(f.x, f.y);
    }
    if (!t) return this.rq.groundAt(f.x, f.y);
    if (def?.walkable) {
      // a pier: level with the shore, and above the water all the way out
      const d = def ? itemSize(def, f).d / 2 : 0;
      const s = Math.sin(f.rotation);
      const c = Math.cos(f.rotation);
      let level = -Infinity;
      for (const k of [-1, 0, 1]) level = Math.max(level, t.waterAt(f.x - s * d * k, f.y + c * d * k)?.level ?? -Infinity);
      const g = this.rq.groundAt(f.x, f.y);
      return level > -Infinity ? Math.max(g, level + 0.22) : g;
    }
    const w = t.waterAt(f.x, f.y);
    if (!w || w.depth < 0.25) return this.rq.groundAt(f.x, f.y);
    if (def?.vehicle || def?.id === 'rowboat') return w.level - 0.06;
    if (def?.id === 'lake-reeds') return w.level - 0.25;
    return w.level;
  }

  /**
   * The water at a site point: a lake or stream of the open country, or a painted water area (a pond,
   * a pool – its surface is the ground there). Null on dry land and on the streets.
   */
  private waterOf(x: number, y: number): { level: number; depth: number } | null {
    const w = this.rq.terrain?.waterAt(x, y);
    if (w) return w;
    if (this.rq.onRoad(x, y)) return null;
    return groundKindAt(useStore.getState().project.site, 0, x, y) === 'water' ? { level: this.rq.groundAt(x, y), depth: 1.5 } : null;
  }

  /** Every lamp that currently exists in the scene, with its position in the world. */
  private collectLamps(): LampSource[] {
    const { project } = useStore.getState();
    const out: LampSource[] = [];
    const add = (f: FurnitureItem, origin: Pick<Building, 'x' | 'y' | 'rotation'>, floorY: number, lift: number, holder?: THREE.Object3D, ground?: number) => {
      const def = getFurniture(f.catalogId);
      if (!def?.light || this.brokenLamps.has(f.id)) return;
      const rot = f.rotation + origin.rotation;
      const p = toSite(origin, { x: f.x, y: f.y });
      const c = Math.cos(rot);
      const s = Math.sin(rot);
      const l = def.light;
      // the light sits where the (resized / mirrored) fitting really has its bulb; a bigger fitting gives more light
      const at = placedLight(def, f, holder?.userData.body?.userData.anchors) ?? l;
      const sz = itemSize(def, f);
      const grow = Math.min(2.2, Math.max(0.6, Math.sqrt((sz.w * sz.d) / (def.size.w * def.size.d))));
      out.push({
        id: f.id,
        pos: new THREE.Vector3(p.x + at.x * c - at.z * s, floorY + f.elevation + at.y + (def.mount === 'ceiling' ? lift : 0), p.y + at.x * s + at.z * c),
        color: l.color,
        intensity: l.intensity * grow,
        distance: l.distance * Math.sqrt(grow),
        ground,
      });
    };
    for (const f of project.site.props) if (getFurniture(f.catalogId)?.light) add(f, { x: 0, y: 0, rotation: 0 }, this.propFloor(f), 0, this.props.entries.get(f.id)?.holder, this.propFloor(f));
    for (const b of project.buildings) {
      const bv = this.buildings.get(b.id);
      b.levels.forEach((lvl, i) => {
        const layer = bv?.levels[i]?.items;
        if (!layer) return;
        for (const entry of layer.entries.values()) add(entry.item, b, levelElevation(b, i), lvl.height - 2.7, entry.holder);
      });
    }
    if (this.mode === 'walk') {
      if (this.party) out.push(this.party.lamp);
      if (this.decorations) out.push(...this.decorations.lamps);
    }
    for (const l of this.roadView.lamps) if (!this.brokenLamps.has(l.id.slice(0,l.id.lastIndexOf(':')))) out.push(l);
    return out;
  }

  /** Everything the walk controller needs, in site coordinates. */
  private buildWalkWorld(): WalkWorld {
    const { project } = useStore.getState();
    const world = emptyWorld();
    this.lifts.beginWorld();
    const roads = this.roads;
    const rq = this.rq;
    world.groundAt = (x, y) => rq.groundAt(x, y);
    world.terrain = rq.terrain;
    world.half = siteReach(project.site);
    world.items = [];
    // sidewalks are raised: props standing on them rest on these (physics)
    world.raised = [];
    for (const [i, j] of project.site.roads) {
      for (const [x0, y0, x1, y1] of cellPieces(roads, rq.geom.portalArms, i, j).sidewalk) world.raised.push([x0, y0, x1, y1, SIDEWALK_HEIGHT]);
    }
    // the street network: bridge decks and ramps to stand / drive on, their barriers, the piers under
    // them and the street furniture
    const net = rq.walk();
    world.raised.push(...net.raised);
    addSurfaces(world, net.decks);
    for (const b of net.barriers) world.walls.push({ a: b.a, b: b.b, half: b.half, y0: b.y0, y1: b.y1 });
    for (const p of net.piers) world.boxes.push({ x: p.x, y: p.y, hw: p.hw, hd: p.hd, rotation: p.rotation, y0: p.y0, y1: p.y1 });
    world.boxes.push(...this.roadView.boxes);
    world.items.push(...this.roadView.fixtures);
    world.surfaceAt = (x, y, feetY) => this.surfaceAt(x, y, feetY);
    world.occluders = [this.buildingsGroup];

    let liftDecks: Array<{ level: number; poly: Vec2[] }> = [];
    const addItem = (
      f: FurnitureItem,
      origin: Pick<Building, 'x' | 'y' | 'rotation'>,
      floorY: number,
      rise: number | null,
      holder: THREE.Group | undefined,
      home: Building | null,
    ) => {
      const def = getFurniture(f.catalogId);
      if (!def) return;
      const p = toSite(origin, { x: f.x, y: f.y });
      const rot = f.rotation + origin.rotation;
      const c = Math.cos(rot);
      const s = Math.sin(rot);
      const tx = (q: Vec2): Vec2 => ({ x: p.x + q.x * c - q.y * s, y: p.y + q.x * s + q.y * c });
      void home;
      const anchors = holder?.userData.body?.userData.anchors as ItemAnchors | undefined;
      // swings / rocking things are ridden through their action, not as a plain seat
      const ridden = def.ride || def.actions?.some((a) => a.kind === 'swing' || a.kind === 'rock');
      if (!ridden) world.seats.push(...seatsOf(def, p.x, p.y, rot, floorY, f.elevation, f.id, placedSeats(def, f, anchors)));
      // pets walk around and balls roll: they are not fixed obstacles
      if (def.actions?.some((a) => a.kind === 'pet' || a.kind === 'ball')) return;
      if (def.lift) {
        // the shaft, its landing doors, and the cabin floor on the upper floors it serves
        const at = home ? home.levels.findIndex((l) => l.furniture.includes(f)) : -1;
        liftDecks.push(...this.lifts.addToWorld(world, f, def, p, rot, floorY, at >= 0 ? home!.levels : null, Math.max(0, at)));
        return;
      }
      if (def.stair && rise !== null) {
        world.stairs.push({ x: p.x, y: p.y, rotation: rot, w: def.size.w, d: def.size.d, type: def.stair.type, y0: floorY, y1: floorY + rise });
        const bars = stairBarriers(def.stair.type, def.size.w, def.size.d);
        const y0 = floorY;
        const y1 = floorY + rise + 1;
        for (const [a, b] of bars.solid) world.walls.push({ a: tx(a), b: tx(b), half: 0.05, y0, y1 });
        world.walls.push({ a: tx(bars.entry[0]), b: tx(bars.entry[1]), half: 0.05, y0, y1, openY: floorY });
        world.walls.push({ a: tx(bars.exit[0]), b: tx(bars.exit[1]), half: 0.05, y0, y1, openY: floorY + rise });
        return;
      }
      // the physics may turn it into a rigid body (small things, street furniture, vehicles)
      const footprint = collisionFootprint(def);
      world.items!.push({ id: f.id, def, size: itemSize(def, f), holder, multiBox: (def.parametric && (anchors?.boxes?.length ?? 0) > 1) || undefined, noFootprint: !footprint || undefined });
      // one solid box, or several for L / U shaped pieces (local boxes → world)
      for (const b of placedBoxes(def, f, footprint, anchors)) {
        const at = tx({ x: b.x, y: b.z });
        world.boxes.push({
          id: f.id,
          climbable: /^(fence-wood|fence-metal|farm-fence|stone-wall|crowd-barrier)$/.test(def.id),
          foliage: plantDensity(def.id),
          border: def.id==='flower-bed' ? .2*b.h/def.size.h : undefined,
          x: at.x,
          y: at.y,
          hw: b.w / 2,
          hd: b.d / 2,
          rotation: rot,
          y0: floorY + f.elevation,
          y1: floorY + f.elevation + b.h,
        });
      }
    };

    for (const b of project.buildings) {
      const bv = this.buildings.get(b.id);
      const floors: WalkWorld['floors'][number] = { levels: [] };
      liftDecks = [];
      b.levels.forEach((lvl, i) => {
        const y = levelElevation(b, i);
        const top = i === b.levels.length - 1;
        const view = bv?.levels[i];
        for (const w of view?.arch?.colliders ?? []) {
          world.walls.push({ a: toSite(b, w.a), b: toSite(b, w.b), half: w.half, y0: y, y1: y + lvl.height + SLAB });
        }
        for (const d of view?.arch?.doors ?? []) {
          world.doors.push({ center: toSite(b, d.center), y, anims: d.anims, open: 0, sliding: d.anims.some((a) => a.kind === 'slide') });
        }
        for (const f of lvl.furniture) addItem(f, b, y, top ? null : lvl.height + SLAB, view?.items.entries.get(f.id)?.holder, b);
        // balconies: standable decks, railings and planters
        const deck = balconyWalk(lvl);
        for (const r of deck.rails) world.walls.push({ a: toSite(b, r.a), b: toSite(b, r.b), half: r.half, y0: y, y1: y + r.height });
        for (const p of deck.boxes) world.boxes.push({ ...p, ...toSite(b, p), rotation: p.rotation + b.rotation, y0: y, y1: y + PLANTER_HEIGHT });
        const decks = deck.floors.map((poly) => poly.map((p) => toSite(b, p)));
        floors.levels.push({ y, rooms: getGraph(lvl.walls).rooms.map((r) => r.polygon.map((p) => toSite(b, p))), ...(decks.length ? { decks } : {}) });
      });
      for (const d of liftDecks) if (floors.levels[d.level]) (floors.levels[d.level].decks ??= []).push(d.poly);
      world.floors.push(floors);
    }
    const origin = { x: 0, y: 0, rotation: 0 };
    for (const f of project.site.props) {
      const entry = this.props.entries.get(f.id);
      const floorY = this.propFloor(f);
      addItem(f, origin, floorY, null, entry?.holder, null);
      const def = getFurniture(f.catalogId);
      if (def?.walkable && floorY > rq.groundAt(f.x, f.y) + 0.05) {
        // a pier out over the water: its deck carries the walker
        const sz = itemSize(def, f);
        addSurfaces(world, [{ id: f.id, x: f.x, y: f.y, rotation: f.rotation, hw: sz.w / 2, hd: sz.d / 2, y0: floorY + f.elevation, top: 0.1 }]); // (the planks' top, PIER.deckY)
      }
      // (an aircraft flown away is play state: it is back on its apron / pad next time)
      if (def?.vehicle && entry) world.vehicles.push({ id: f.id, def, holder: entry.holder, ...(def.vehicle.aircraft ? { park: () => {} } : {}) });
    }
    world.boxes.push(...this.plots.boxes);
    separatePlants(world);
    this.stars.build(project, world.groundAt, (x, y, h) => {
      const at = { x, y };
      collideCircle(world, at, 0.35, h);
      return Math.hypot(at.x - x, at.y - y) < 0.3;
    });
    this.farDirty = true;
    this.traffic.setRoads(project.site.roads, world.groundAt, randomLook, rq);
    world.boxes.push(...this.traffic.boxes);
    // every car on the street can be borrowed (its driver gets out), and the summoned vehicle joins in
    world.vehicles.push(...this.traffic.vehicles);
    this.summoner.extend(world);
    return world;
  }

  // ---- walk-mode physics -------------------------------------------------------------------------

  /** Load Rapier (lazily, once) and build the rigid-body world for the walk world. */
  private startPhysics(): void {
    const ticket = ++this.physicsLoad;
    const load = loadPhysics();
    // (on a slow line the physics code comes before more models and textures)
    holdDownloadsFor(preloadPhysics());
    load
      .then((p) => {
        if (ticket !== this.physicsLoad || this.mode !== 'walk') {
          p.dispose();
          return;
        }
        p.impacts.add(this.onImpact);
        p.setWorld(this.walk.world);
        this.physics = p;
        this.walk.physics = p;
        this.traffic.setPhysics(p);
      })
      .catch((err) => console.warn('physics unavailable, walking without it', err));
  }

  private physicsFailedAt = -Infinity;
  /**
   * A failure inside the physics engine (WebAssembly) leaves it unusable: every later call fails too, and with it
   * every frame – the picture and the car would stand still for good. It is started anew instead (a second failure
   * soon after: walking and driving go on without it). Any other error goes on to the console as it is.
   */
  private recoverPhysics(e: unknown): void {
    if (!this.physics || !physicsFailure(e)) throw e;
    console.error('the physics failed and is started again', e);
    this.stopPhysics(true);
    const now = performance.now();
    if (now - this.physicsFailedAt > 10000 && this.mode === 'walk') this.startPhysics();
    this.physicsFailedAt = now;
  }

  /** Leave walk mode: everything that was knocked about goes back to its place. */
  private stopPhysics(failed = false): void {
    this.streetDamage.clear();
    this.physicsLoad++;
    const p = this.physics;
    if (!p) return;
    this.physics = null;
    this.walk.physics = null;
    if (failed) p.dispose(true); // (nothing may call it any more)
    this.traffic.setPhysics(null);
    if (!failed) p.dispose();
    if (this.brokenLamps.size) {
      this.brokenLamps.clear();
      this.lights.setSources(this.collectLamps());
    }
  }

  private streetSound = (at: THREE.Vector3, speed?: number, heading = 0): void => {
    const position = listenerPosition(this.camera, at);
    if (position.lengthSq() > 45 * 45) return;
    if (speed === undefined) audio.play('horn', { position, volume: 0.65 });
    else {
      const end = at.clone();
      end.x += Math.sin(heading) * speed * 0.8;
      end.z += Math.cos(heading) * speed * 0.8;
      audio.play('pass-by', {
        position, destination: listenerPosition(this.camera, end),
        volume: Math.min(0.8, 0.22 + speed * 0.032), pitch: Math.min(1.2, 0.78 + speed * 0.025),
      });
    }
  };

  private onImpact = (e: ImpactEvent): void => {
    const plan = playCrash(e, this.interactions.particles, this.camera.position);
    this.drive.onImpact(e, this.camera.position);
    if (plan.shake > 0) this.walk.shakeCamera(plan.shake);
    if (e.kind === 'prop' && e.broke) {
      const id = this.props.entries.get(e.id)?.item.catalogId;
      const at = new THREE.Vector3(e.x, e.y, e.z);
      if ((id || e.material === 'glass') && at.distanceToSquared(this.camera.position) < 60 * 60) {
        const water = id === 'fire-hydrant';
        if (water) at.y = this.rq.groundAt(e.x, e.z) + 0.12;
        if (id) this.streetDamage.breakAt(id, at, this.interactions.particles);
        if (e.material === 'glass') this.interactions.particles.emit('crumb',at,{count:16,jitter:3,vy:1.5,r:.64,g:.85,b:1,gravity:9.81,life:.85});
        audio.play(water ? 'splash' : e.material==='glass' || getFurniture(id ?? '')?.light ? 'glass' : 'crunch', {
          position: listenerPosition(this.camera, at), volume: 0.58, pitch: e.material === 'wood' ? 1.32 : 0.95,
        });
      }
    }
    // a lamp post knocked over goes dark
    if (e.broke && e.kind !== 'player' && (e.id.startsWith('road-lamp:') || getFurniture(this.props.entries.get(e.id)?.item.catalogId ?? '')?.light) && !this.brokenLamps.has(e.id)) {
      this.brokenLamps.add(e.id);
      this.lights.setSources(this.collectLamps());
    }
  };

  private syncSelection(): void {
    const st = useStore.getState();
    const sel = st.selection;
    let target: THREE.Object3D | undefined;
    if (this.mode !== 'walk') {
      if (sel?.kind === 'furniture') target = this.activeItems()?.entries.get(sel.id)?.holder;
      else if (sel?.kind === 'prop') target = this.props.entries.get(sel.id)?.holder;
      else if (sel?.kind === 'building' && st.scope === 'site') target = this.buildings.get(sel.id)?.group;
    }
    if (target) {
      target.updateWorldMatrix(true, true);
      this.selectionBox.box.setFromObject(target);
      this.selectionBox.box.expandByScalar(0.02);
      this.selectionBox.visible = true;
    } else {
      this.selectionBox.visible = false;
    }
  }

  /** Furniture layer of the level being edited (building scope). */
  private activeItems(): ItemLayer | null {
    const st = useStore.getState();
    if (st.scope !== 'building') return null;
    const b = currentBuilding(st.project);
    return this.buildings.get(b.id)?.levels[Math.min(st.levelIndex, b.levels.length - 1)]?.items ?? null;
  }

  private syncGhost(): void {
    const tool = useStore.getState().tool;
    const want = tool.type === 'furniture' && this.mode === 'view3d' ? tool.catalogId : null;
    if (this.ghost && this.ghost.catalogId !== want) {
      this.scene.remove(this.ghost.holder);
      this.ghost = null;
    }
    if (want && !this.ghost) {
      const lvl = this.level();
      const holder = makeItemHolder({ catalogId: want }, { levelHeight: lvl.height, rise: lvl.height + SLAB, lights: false });
      if (holder) {
        holder.visible = false;
        holder.traverse((o) => {
          o.castShadow = false;
        });
        this.scene.add(holder);
        this.ghost = { catalogId: want, holder };
        this.ghostRotation = 0;
      }
    }
  }

  frameAll(): void {
    const st = useStore.getState();
    const box = new THREE.Box3();
    const addBuilding = (b: Building) => {
      const lb = this.localBounds(b);
      const h = levelElevation(b, b.levels.length - 1) + b.levels[b.levels.length - 1].height;
      for (const [x, y] of [
        [lb.minX, lb.minY],
        [lb.maxX, lb.minY],
        [lb.maxX, lb.maxY],
        [lb.minX, lb.maxY],
      ]) {
        const p = toSite(b, { x, y });
        box.expandByPoint(new THREE.Vector3(p.x, 0, p.y));
        box.expandByPoint(new THREE.Vector3(p.x, h, p.y));
      }
    };
    if (st.scope === 'building') addBuilding(currentBuilding(st.project));
    else {
      st.project.buildings.forEach(addBuilding);
      for (const [i, j] of st.project.site.roads) {
        box.expandByPoint(new THREE.Vector3(i * ROAD_CELL, 0, j * ROAD_CELL));
        box.expandByPoint(new THREE.Vector3((i + 1) * ROAD_CELL, 0, (j + 1) * ROAD_CELL));
      }
    }
    if (box.isEmpty()) box.set(new THREE.Vector3(-5, 0, -5), new THREE.Vector3(5, 3, 5));
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const radius = Math.hypot(size.x, size.z, size.y) * 0.5 + 1.5;
    const fit = Math.min(1, this.camera.aspect);
    const dist = (radius / Math.sin(THREE.MathUtils.degToRad(this.camera.fov / 2)) / fit) * (st.scope === 'building' ? 0.86 : 0.8);
    this.controls.target.set(center.x, 0.6, center.z);
    this.camera.position.set(center.x + dist * 0.4, dist * 0.62, center.z + dist * 0.68);
    this.controls.update();
  }

  /** a place in a building or right beside it */
  private insideOf(b: Building, at: Vec2): boolean {
    const p = toLocal(b, at);
    const r = this.localBounds(b);
    return p.x > r.minX - 2 && p.x < r.maxX + 2 && p.y > r.minY - 2 && p.y < r.maxY + 2;
  }

  private applyMode(): void {
    this.stars.group.visible = this.mode === 'walk';
    this.traffic.group.visible = this.mode === 'walk';
    if (this.decorations) {
      this.decorations.group.visible = this.mode === 'walk';
      if (this.decorations.lamps.length) this.relight();
    }
    this.farDirty = true;
    // a new scene: automatic quality measures in short windows for a while
    this.governor.quickStart(performance.now());
    if (this.mode === 'walk') {
      this.controls.enabled = false;
      this.walk.character.root.visible = true;
      this.walk.enable();
      const st = useStore.getState();
      const b = currentBuilding(st.project);
      let start: Vec2;
      let y = 0;
      let yaw = Math.PI * 0.25;
      if (st.scope === 'building') {
        // inside the building being edited: the selected room, or the largest room of the current level
        const graph = getGraph(this.level().walls);
        const room = graph.rooms.slice().sort((p, q) => q.area - p.area)[0];
        const local = st.selection?.kind === 'room' ? st.selection.point : (room?.labelPoint ?? { x: 0, y: 0 });
        start = toSite(b, local);
        y = room ? this.activeElevation() : 0;
      } else {
        // out in the neighborhood: in front of the current building, looking at it
        const lb = this.localBounds(b);
        const cx = (lb.minX + lb.maxX) / 2;
        start = toSite(b, { x: cx, y: lb.maxY + 4 });
        const centre = toSite(b, { x: cx, y: (lb.minY + lb.maxY) / 2 });
        yaw = Math.atan2(start.x - centre.x, start.y - centre.y);
      }
      // back from a look at a 2D editor: where the walk was – unless a room is chosen, or the house being
      // edited is another place
      const back = this.resume;
      this.resume = null;
      if (back?.project === st.project.id && (st.scope === 'site' || (st.selection?.kind !== 'room' && this.insideOf(b, back.at)))) {
        start = back.at;
        y = back.y;
        yaw = back.yaw;
      }
      // started from the vehicle picker with a place clicked on the map
      const vs = this.vehicleStart;
      if (vs?.at) {
        start = { ...vs.at };
        y = this.rq.groundAt(start.x, start.y);
        vs.heading ??= this.roadHeading(start);
        yaw = vs.heading + Math.PI;
      }
      this.walk.pos = { ...start };
      this.pendingSpawn = { start, y, yaw };
      this.updateNearBuildings();
      this.camera.fov = 62;
      this.camera.updateProjectionMatrix();
      this.interactions.enterWalk(this.walk, this.walk.world);
      this.lifts.enterWalk(this.walk);
      this.startPhysics();
      this.interactions.particles.setViewport(this.height * this.renderer.getPixelRatio(), this.camera.fov);
    } else {
      if (this.mode === 'view3d') this.resume = null;
      this.games.stop();
      this.residents?.stop();
      this.dropParty();
      this.drive.reset();
      this.interactions.exitWalk();
      this.lifts.exitWalk();
      this.walk.disable();
      // play state: the summoned vehicle goes, borrowed cars go back to the traffic
      this.summoner.clear(this.walk.world);
      this.traffic.returnAll();
      useVehicles.getState().setOpen(false);
      this.stopPhysics();
      this.walk.character.root.visible = false;
      useStore.getState().setHint('');
      if (this.camera.fov !== 50) {
        this.camera.fov = 50;
        this.camera.updateProjectionMatrix();
        this.framedKey = '';
      }
      this.controls.enabled = true;
    }
  }

  // ---- interaction (orbit mode) --------------------------------------------------------------

  private setRay(e: PointerEvent | MouseEvent): void {
    const r = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
  }

  /** Intersection of the pointer ray with a horizontal plane, in site coordinates. */
  private floorPoint(y = 0): Vec2 | null {
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -y);
    const hit = this.raycaster.ray.intersectPlane(plane, new THREE.Vector3());
    return hit ? { x: hit.x, y: hit.z } : null;
  }

  private pickIn(layer: ItemLayer): ItemEntry | null {
    const hits = this.raycaster.intersectObjects(layer.group.children, true);
    for (const h of hits) {
      let o: THREE.Object3D | null = h.object;
      while (o && o.userData.itemId === undefined) o = o.parent;
      if (o) return layer.entries.get(o.userData.itemId as string) ?? null;
    }
    return null;
  }

  private pick(): Picked | null {
    const st = useStore.getState();
    if (st.scope === 'building') {
      const layer = this.activeItems();
      const entry = layer && this.pickIn(layer);
      return entry ? { kind: 'furniture', entry } : null;
    }
    const prop = this.pickIn(this.props);
    if (prop) return { kind: 'prop', entry: prop };
    const hit = this.raycaster.intersectObjects(this.buildingsGroup.children, true)[0];
    if (hit) {
      let o: THREE.Object3D | null = hit.object;
      while (o && o.userData.buildingId === undefined) o = o.parent;
      const id = o?.userData.buildingId as string | undefined;
      const building = st.project.buildings.find((b) => b.id === id);
      if (building) return { kind: 'building', building };
    }
    return null;
  }

  /** Where an item lands: against a wall when one is near (building scope), else on the grid. */
  private placement(p: Vec2, catalogId: string, rotation: number, item?: Pick<FurnitureItem, 'size'>): { pos: Vec2; rotation: number } {
    const st = useStore.getState();
    const def = getFurniture(catalogId);
    const snapOn = st.view.snap;
    if (st.scope === 'building' && def && snapOn && !def.walkable && !def.stair && def.mount !== 'ceiling') {
      const s = snapFurnitureToWall(p, itemSize(def, item), this.level().walls, def.mount === 'wall' ? 1.0 : 0.22);
      if (s) return s;
    }
    const step = snapOn ? 0.05 : 0.01;
    return { pos: { x: snapTo(p.x, step), y: snapTo(p.y, step) }, rotation };
  }

  /** Pointer position in the coordinates items are stored in (building-local or site). */
  private editPoint(y: number): Vec2 | null {
    const st = useStore.getState();
    const p = this.floorPoint(y);
    if (!p) return null;
    return st.scope === 'building' ? toLocal(currentBuilding(st.project), p) : p;
  }

  private onPointerDown = (e: PointerEvent): void => {
    if (this.mode !== 'view3d' || e.button !== 0) return;
    this.pointer = { downX: e.clientX, downY: e.clientY, moved: false, down: true };
    const st = useStore.getState();
    // choosing where to start driving: a click (not a drag of the view) places the vehicle
    if (useVehicles.getState().placing) return;
    if (st.tool.type !== 'select') return;
    this.setRay(e);
    const picked = this.pick();
    if (!picked) return;
    if (picked.kind === 'building') {
      st.select({ kind: 'building', id: picked.building.id });
      const p = this.floorPoint(0);
      if (p) {
        this.drag = { kind: 'building', id: picked.building.id, offset: { x: p.x - picked.building.x, y: p.y - picked.building.y }, y: 0, started: false };
      }
    } else {
      const item = picked.entry.item;
      st.select({ kind: picked.kind, id: item.id });
      const y = (picked.kind === 'furniture' ? this.activeElevation() : 0) + item.elevation;
      const p = this.editPoint(y);
      if (p) this.drag = { kind: picked.kind, id: item.id, offset: { x: p.x - item.x, y: p.y - item.y }, y, started: false };
    }
    if (this.drag) {
      this.controls.enabled = false;
      this.renderer.domElement.setPointerCapture(e.pointerId);
    }
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (this.mode !== 'view3d') return;
    if (this.pointer.down && Math.hypot(e.clientX - this.pointer.downX, e.clientY - this.pointer.downY) > 4) this.pointer.moved = true;
    this.setRay(e);
    const st = useStore.getState();
    const drag = this.drag;
    if (drag && this.pointer.moved) {
      if (!drag.started) {
        drag.started = true;
        st.checkpoint();
      }
      if (drag.kind === 'building') {
        const p = this.floorPoint(0);
        if (p) updateBuilding(drag.id, { x: snapTo(p.x - drag.offset.x, 0.5), y: snapTo(p.y - drag.offset.y, 0.5) }, true);
        return;
      }
      const p = this.editPoint(drag.y);
      const entry = (drag.kind === 'furniture' ? this.activeItems() : this.props)?.entries.get(drag.id);
      if (!p || !entry) return;
      const placed = this.placement({ x: p.x - drag.offset.x, y: p.y - drag.offset.y }, entry.item.catalogId, entry.item.rotation, entry.item);
      const patch = { x: placed.pos.x, y: placed.pos.y, rotation: placed.rotation };
      if (drag.kind === 'furniture') updateFurniture(drag.id, patch, true);
      else updateProp(drag.id, patch, true);
      return;
    }
    if (this.ghost) {
      const def = getFurniture(this.ghost.catalogId);
      const baseY = st.scope === 'building' ? this.activeElevation() : 0;
      const p = this.editPoint(baseY);
      if (p) {
        const placed = this.placement(p, this.ghost.catalogId, this.ghostRotation);
        const b = st.scope === 'building' ? currentBuilding(st.project) : { x: 0, y: 0, rotation: 0 };
        const w = toSite(b, placed.pos);
        this.ghost.holder.visible = true;
        this.ghost.holder.position.set(w.x, baseY + (def?.mount === 'wall' ? (def.elevation ?? 1.2) : 0), w.y);
        this.ghost.holder.rotation.y = -(placed.rotation + b.rotation);
        this.ghost.holder.userData.placed = placed;
      }
    }
    const tool = st.tool;
    this.renderer.domElement.style.cursor =
      tool.type === 'select' ? (this.pick() ? 'move' : 'grab') : tool.type === 'erase' ? 'not-allowed' : 'crosshair';
  };

  private onPointerLeave = (): void => {
    if (this.ghost) this.ghost.holder.visible = false;
  };

  private onDblClick = (e: MouseEvent): void => {
    if (this.mode !== 'view3d' || useStore.getState().scope !== 'site') return;
    this.setRay(e);
    const picked = this.pick();
    if (picked?.kind === 'building') {
      useStore.getState().editBuilding(picked.building.id);
      useStore.getState().setMode('view3d');
    }
  };

  private onPointerUp = (e: PointerEvent): void => {
    if (this.mode !== 'view3d') return;
    const wasDrag = this.drag;
    this.drag = null;
    this.controls.enabled = true;
    const clicked = this.pointer.down && !this.pointer.moved;
    this.pointer.down = false;
    if (!clicked || e.button !== 0) return;
    const st = useStore.getState();
    const tool = st.tool;
    this.setRay(e);
    const placing = useVehicles.getState().placing;
    if (placing) {
      const p = st.scope === 'site' ? this.floorPoint(0) : null;
      if (p) useVehicles.getState().summon(placing, p);
      return;
    }
    if (tool.type === 'select') {
      if (wasDrag) return;
      if (st.scope === 'building') {
        const p = this.editPoint(this.activeElevation());
        const room = p && roomAt(getGraph(this.level().walls), p);
        st.select(room ? { kind: 'room', point: { ...room.labelPoint } } : null);
      } else st.select(null);
    } else if (tool.type === 'furniture' && this.ghost?.holder.visible) {
      const placed = this.ghost.holder.userData.placed as { pos: Vec2; rotation: number };
      const inBuilding = st.scope === 'building';
      const id = inBuilding ? addFurniture(tool.catalogId, placed.pos, placed.rotation) : addProp(tool.catalogId, placed.pos, placed.rotation);
      st.setTool({ type: 'select' });
      if (id) st.select({ kind: inBuilding ? 'furniture' : 'prop', id });
    } else if (tool.type === 'paint' && st.scope === 'building') {
      const b = currentBuilding(st.project);
      const bv = this.buildings.get(b.id);
      const hit = bv ? this.raycaster.intersectObject(bv.group, true)[0] : undefined;
      if (!hit) return;
      const n = hit.face ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld) : new THREE.Vector3(0, 1, 0);
      const p = toLocal(b, { x: hit.point.x + n.x * 0.08, y: hit.point.z + n.z * 0.08 });
      const room = roomAt(getGraph(this.level().walls), p);
      if (tool.target === 'exterior') setExterior(tool.finish);
      else if (room) setRoomStyle(p, tool.target === 'floor' ? { floor: tool.finish } : { wall: tool.finish });
      else if (tool.target === 'wall' && Math.abs(n.y) < 0.5) setExterior(tool.finish);
    } else if (tool.type === 'erase') {
      const picked = this.pick();
      if (picked && picked.kind !== 'building') deleteSelection({ kind: picked.kind, id: picked.entry.item.id });
    }
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    if (this.mode !== 'view3d') return;
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (e.code === 'KeyR') {
      const step = e.shiftKey ? Math.PI / 12 : Math.PI / 2;
      const st = useStore.getState();
      const sel = st.selection;
      if (this.ghost) {
        this.ghostRotation += step;
        if (this.ghost.holder.userData.placed) this.ghost.holder.rotation.y -= step;
      } else if (sel?.kind === 'furniture') {
        const entry = this.activeItems()?.entries.get(sel.id);
        if (entry) updateFurniture(sel.id, { rotation: entry.item.rotation + step });
      } else if (sel?.kind === 'prop') {
        const entry = this.props.entries.get(sel.id);
        if (entry) updateProp(sel.id, { rotation: entry.item.rotation + step });
      } else if (sel?.kind === 'building') {
        const b = st.project.buildings.find((x) => x.id === sel.id);
        if (b) updateBuilding(b.id, { rotation: b.rotation + step });
      }
    } else if (e.key === 'Escape') {
      useStore.getState().setTool({ type: 'select' });
    }
  };
}

/** a dome of stars, visible at night */
function makeStars(): THREE.Points {
  const n = 1400;
  const pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const u = Math.random();
    const v = Math.random() * 0.9 + 0.08;
    const th = u * Math.PI * 2;
    const ph = Math.acos(1 - v);
    const r = 400;
    pos[i * 3] = r * Math.sin(ph) * Math.cos(th);
    pos[i * 3 + 1] = r * Math.cos(ph);
    pos[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const m = new THREE.PointsMaterial({ color: '#ffffff', size: 1.6, sizeAttenuation: false, fog: false, transparent: true, opacity: 0.9, depthWrite: false });
  const p = new THREE.Points(g, m);
  p.visible = false;
  p.renderOrder = -1;
  return p;
}

/** the ground plane, `size` meters square (UVs in meters; tessellated so far-away depth stays precise) */
function groundGeometry(size: number): THREE.BufferGeometry {
  const n = Math.round((60 * size) / 900);
  const g = new THREE.PlaneGeometry(size, size, n, n).rotateX(-Math.PI / 2);
  const uv = g.attributes.uv;
  const gp = g.attributes.position;
  for (let i = 0; i < gp.count; i++) uv.setXY(i, gp.getX(i), gp.getZ(i));
  return g;
}
