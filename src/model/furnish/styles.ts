/**
 * Furnishing styles: which catalog pieces, colours and finishes make a "modern" or a "rustic" room.
 * A role lists its candidates; a style lists what it prefers and everything else comes from `BASE`.
 */
import type { RoomKind } from '../home/roomKind';

/** a catalog id, or an id with colours for some of its slots */
export type Pick = string | [id: string, colors: Record<string, string>];

export type Role =
  | 'sofa'
  | 'sofaSmall'
  | 'sofaCorner'
  | 'tv'
  | 'coffee'
  | 'armchair'
  | 'side'
  | 'lampFloor'
  | 'shelf'
  | 'rug'
  | 'rugRound'
  | 'plantBig'
  | 'plantMid'
  | 'art'
  | 'artWide'
  | 'curtain'
  | 'ceiling'
  | 'pendant'
  | 'table6'
  | 'table4'
  | 'table2'
  | 'chair'
  | 'sideboard'
  | 'bedBig'
  | 'bed'
  | 'bedSingle'
  | 'nightstand'
  | 'wardrobeBig'
  | 'wardrobe'
  | 'dresser'
  | 'vanity'
  | 'mirror'
  | 'kidBed'
  | 'kidDesk'
  | 'kidChair'
  | 'kidToys'
  | 'kidRug'
  | 'kidArt'
  | 'kidCeiling'
  | 'kitchen'
  | 'stool'
  | 'desk'
  | 'deskChair'
  | 'officeShelf'
  | 'bath'
  | 'shower'
  | 'basin'
  | 'hallCabinet'
  | 'hallBench'
  | 'runner'
  | 'extra'
  | 'playthings'
  | 'gymMachine'
  | 'gymSmall';

export interface FurnishStyle {
  id: string;
  name: string;
  /** what the card shows: floor, wall and two fabric colours */
  swatch: [string, string, string, string];
  items: Partial<Record<Role, Pick[]>>;
  floor: { main: string; soft?: string; wet: string };
  wall: { main: string; soft: string; wet: string; kids: string };
  /** kitchen units (fronts, worktop) when the run is built of single cabinets */
  units: { fronts: string; top: string };
}

/** What every style falls back on. */
export const BASE: Record<Role, Pick[]> = {
  sofa: ['sofa-3', 'sofa-modern-3'],
  sofaSmall: ['sofa-2', 'sofa-retro-hairpin', 'sofa-loveseat-rolled'],
  sofaCorner: ['sofa-chaise-sectional', 'sofa-sectional-l-right'],
  tv: ['tv-console', 'media-oak-tv'],
  coffee: ['coffee-table', 'coffee-two-tier'],
  armchair: ['armchair'],
  side: ['side-table'],
  lampFloor: ['floor-lamp'],
  shelf: ['bookshelf'],
  rug: ['rug'],
  rugRound: ['rug-shag-round'],
  plantBig: ['plant-large', 'plant-fiddle-leaf', 'plant-rubber'],
  plantMid: ['plant-snake', 'plant-zz', 'plant-orchid'],
  art: ['wall-painting', 'art-circles', 'art-mountains'],
  artWide: ['art-abstract-large', 'art-landscape-panorama', 'art-triptych'],
  curtain: ['curtain'],
  ceiling: ['ceiling-light', 'mceil-floating-disc'],
  pendant: ['pendant-lamp'],
  table6: ['dining-table'],
  table4: ['dining-table-round', 'table-oak-4'],
  table2: ['table-bistro'],
  chair: ['dining-chair'],
  sideboard: ['sideboard'],
  bedBig: ['bed2-upholstered-queen', 'bed2-storage-queen'],
  bed: ['bed-double'],
  bedSingle: ['bed-single'],
  nightstand: ['nightstand'],
  wardrobeBig: ['wardrobe'],
  wardrobe: ['wardrobe-mirror', 'wardrobe-2door-oak'],
  dresser: ['dresser'],
  vanity: ['vanity'],
  mirror: ['mirror-floor-leaning'],
  kidBed: ['bed2-house-single', 'bed-single', 'bed2-racecar'],
  kidDesk: ['kids-desk', 'desk-kids-organizer'],
  kidChair: ['kids-chair'],
  kidToys: ['play-tent', 'dollhouse', 'kids-easel', 'bean-bag', 'play-rocking-horse', 'toy-blocks'],
  kidRug: ['rug-kids-play'],
  kidArt: ['art-world-map', 'art-circles', 'lamp-fairy-string'],
  kidCeiling: ['mceil-cloud', 'ceiling-light'],
  kitchen: ['kset-line-scandi-oak'],
  stool: ['bar-stool'],
  desk: ['desk-computer'],
  deskChair: ['office-chair'],
  officeShelf: ['bookshelf', 'office-shelf'],
  bath: ['bathtub'],
  shower: ['shower', 'bath-walkin-shower'],
  basin: ['basin-vanity'],
  hallCabinet: ['hall-shoe-cabinet'],
  hallBench: ['hall-bench-storage', 'hall-coat-stand'],
  runner: ['rug-persian-runner'],
  extra: ['aquarium-cabinet', 'music-record-player-cabinet', 'speaker-bookshelf-stands'],
  playthings: ['game-foosball', 'game-arcade-cabinet', 'game-air-hockey', 'game-pinball', 'game-ping-pong', 'music-karaoke-mic'],
  gymMachine: ['fit-treadmill', 'fit-exercise-bike', 'fit-rower', 'fit-elliptical', 'fit-weight-bench'],
  gymSmall: ['fit-dumbbell-rack', 'fit-stability-ball', 'fit-wall-bars', 'fit-kettlebell-set'],
};

export const STYLES: FurnishStyle[] = [
  {
    id: 'modern',
    name: 'מודרני',
    swatch: ['#a7a29a', '#eceae6', '#4f5660', '#c98b4b'],
    floor: { main: 'greywash-planks', soft: 'greywash-planks', wet: 'porcelain-grey' },
    wall: { main: 'paint:#eceae6', soft: 'paint:#dfe2e3', wet: 'concrete-smooth', kids: 'paint:#dfe9ef' },
    units: { fronts: '#3f4449', top: '#e6e4df' },
    items: {
      sofa: ['sofa-modern-3', 'sofa-leather-modern', 'sofa-tuxedo'],
      sofaSmall: ['sofa-2', 'sofa-retro-hairpin'],
      sofaCorner: ['sofa-sectional-l-right', 'sofa-chaise-sectional'],
      tv: ['tv-console', 'tv-65-swivel-stand'],
      coffee: ['coffee-concrete', 'coffee-nesting', 'coffee-lift-top'],
      armchair: ['armchair-swivel', 'lounge-shell', 'armchair-barrel'],
      side: ['side-c-table', 'side-tray-table'],
      lampFloor: ['mfloor-arc-led', 'mfloor-cone-shade', 'lamp-torchiere'],
      shelf: ['shelf-open-metal', 'shelf-cube-4x4'],
      rug: ['rug-abstract-organic', 'rug'],
      art: ['art-geometric', 'art-circles', 'art-city-night'],
      artWide: ['art-abstract-large', 'art-city-night'],
      curtain: ['curtain-linen-blackout'],
      ceiling: ['mceil-floating-disc', 'mceil-led-panel'],
      pendant: ['pendant-linear-dining', 'mpend-halo-ring'],
      table6: ['table-glass-steel', 'table-concrete', 'dining-table'],
      table4: ['table-square-x', 'table-tulip-marble'],
      chair: ['chair-shell-wire', 'chair-cantilever-leather', 'chair-shell-pad'],
      sideboard: ['credenza-lacquer', 'credenza-fluted'],
      bedBig: ['bed2-upholstered-queen', 'bed2-storage-queen'],
      nightstand: ['nightstand-lacquer', 'nightstand'],
      wardrobeBig: ['wardrobe-3door-white', 'wardrobe'],
      wardrobe: ['wardrobe-mirror'],
      kitchen: ['kset-line-gola-graphite', 'kset-line-gloss-white', 'kset-line-industrial'],
      stool: ['stool-counter-swivel'],
      desk: ['desk-sit-stand', 'desk-computer'],
      deskChair: ['office-chair-mesh'],
      officeShelf: ['shelf-open-metal', 'office-shelf'],
      shower: ['bath-walkin-shower', 'shower'],
      bath: ['bath-freestanding-oval', 'bathtub'],
      extra: ['tv-projector-stand', 'speaker-tower-pair', 'aquarium-column'],
    },
  },
  {
    id: 'scandi',
    name: 'סקנדינבי',
    swatch: ['#d3b78c', '#f5f3ee', '#8fa39a', '#e3c9a4'],
    floor: { main: 'oak-planks', soft: 'maple-planks', wet: 'hex-tiles' },
    wall: { main: 'paint:#f5f3ee', soft: 'paint:#e3e8e2', wet: 'subway-tiles', kids: 'paint:#f3e6d9' },
    units: { fronts: '#f1efe9', top: '#c9a674' },
    items: {
      sofa: ['sofa-scandi-wood', 'sofa-midcentury', 'sofa-3'],
      sofaSmall: ['sofa-2', 'sofa-retro-hairpin'],
      tv: ['media-oak-tv', 'tv-console'],
      coffee: ['coffee-oval-scandi', 'coffee-drum-oak'],
      armchair: ['lounge-scandi', 'armchair-boucle'],
      side: ['side-tripod-tray', 'side-table'],
      lampFloor: ['lamp-tripod', 'lamp-globe-floor'],
      shelf: ['shelf-ladder', 'bookshelf'],
      rug: ['rug', 'rug-striped-flatweave'],
      plantBig: ['plant-fiddle-leaf', 'plant-rubber'],
      art: ['art-lines-small', 'art-botanical', 'art-mountains'],
      artWide: ['art-gallery-wall', 'art-landscape-panorama'],
      curtain: ['curtain-sheer-voile'],
      ceiling: ['mceil-fabric-drum', 'mceil-opal-torus'],
      pendant: ['pendant-opal-globe', 'mpend-cone-slim', 'mpend-pleated'],
      table6: ['table-scandi', 'table-extendable'],
      table4: ['table-round-4leg', 'table-oak-4'],
      chair: ['chair-y-back', 'chair-scandi-round', 'chair-shell-dowel'],
      sideboard: ['sideboard'],
      bedBig: ['bed2-japandi-platform', 'bed2-storage-queen'],
      nightstand: ['nightstand', 'nightstand-mcm'],
      wardrobeBig: ['wardrobe', 'wardrobe-3door-white'],
      wardrobe: ['wardrobe-2door-oak'],
      dresser: ['chest-mcm-6', 'dresser'],
      kitchen: ['kset-line-scandi-oak', 'kset-line-japandi'],
      stool: ['stool-bar-wood', 'stool-bar-saddle'],
      desk: ['desk-computer', 'desk-trestle'],
      officeShelf: ['bookshelf', 'shelf-ladder'],
      runner: ['rug-striped-flatweave'],
    },
  },
  {
    id: 'rustic',
    name: 'כפרי חם',
    swatch: ['#b5673f', '#f3e8d4', '#8b5e3c', '#7d8f5c'],
    floor: { main: 'terracotta-tiles', soft: 'oak-herringbone', wet: 'terracotta-tiles' },
    wall: { main: 'paint:#f3e8d4', soft: 'paint:#ead9c0', wet: 'zellige-tiles', kids: 'paint:#f2dfc4' },
    units: { fronts: '#8fa08a', top: '#b98a58' },
    items: {
      sofa: ['sofa-lawson', 'sofa-club-leather', 'sofa-english-3'],
      sofaSmall: ['sofa-loveseat-rolled'],
      tv: ['tv-console', 'sideboard'],
      coffee: ['coffee-trunk', 'coffee-table'],
      armchair: ['armchair-wingback', 'lounge-rocking', 'armchair-club-leather'],
      side: ['side-pedestal-tripod'],
      lampFloor: ['lamp-tripod', 'floor-lamp'],
      shelf: ['bookshelf', 'shelf-vitrine'],
      rug: ['rug-kilim', 'rug-persian-large'],
      rugRound: ['rug-jute-round'],
      plantBig: ['plant-olive-tree', 'plant-large'],
      plantMid: ['plant-lavender', 'plant-geranium'],
      art: ['wall-plates', 'art-botanical', 'wall-painting'],
      artWide: ['art-landscape-panorama', 'art-gallery-wall'],
      curtain: ['curtain-linen-blackout', 'curtain'],
      ceiling: ['mceil-fabric-drum', 'fan-ceiling-light'],
      pendant: ['chandelier-wagon-wheel', 'pendant-industrial-dome'],
      table6: ['table-trestle', 'table-farm-8', 'dining-table'],
      table4: ['table-oak-4', 'table-round-4leg'],
      chair: ['chair-farmhouse-rush', 'chair-cross-back', 'chair-ladder-back'],
      sideboard: ['console-rustic', 'sideboard'],
      bedBig: ['bed2-cane-double', 'bed2-sleigh-double'],
      bed: ['bed2-cane-double', 'bed-double'],
      nightstand: ['nightstand', 'nightstand-cane'],
      wardrobeBig: ['wardrobe'],
      wardrobe: ['wardrobe-rattan', 'wardrobe-2door-oak'],
      dresser: ['chest-cane-3', 'dresser'],
      kitchen: ['kset-line-fluted-sage', 'kset-line-scandi-oak'],
      stool: ['stool-milking', 'stool-bar-wood'],
      desk: ['desk-writing', 'desk-computer'],
      deskChair: ['chair-carver', 'office-chair-task'],
      hallBench: ['hall-tree', 'hall-bench-storage'],
      bath: ['bath-clawfoot-tub', 'bathtub'],
      extra: ['fireplace-wood-stove', 'fireplace-mantel', 'music-radio-console-vintage'],
    },
  },
  {
    id: 'classic',
    name: 'קלאסי',
    swatch: ['#6b4a32', '#e9e2d2', '#2f4f4a', '#c9a24e'],
    floor: { main: 'oak-herringbone', soft: 'walnut-planks', wet: 'marble-white' },
    wall: { main: 'paint:#ece6d8', soft: 'wallpaper-stripes', wet: 'subway-tiles', kids: 'paint:#efe3ea' },
    units: { fronts: '#ece7db', top: '#f2f0ec' },
    items: {
      sofa: ['sofa-chesterfield-velvet', 'sofa-camelback', 'sofa-english-3'],
      sofaSmall: ['sofa-loveseat-rolled'],
      tv: ['media-walnut-drawers', 'sideboard'],
      coffee: ['coffee-marble-round', 'coffee-glass-brass'],
      armchair: ['armchair-wingback', 'armchair-chesterfield', 'armchair-english'],
      side: ['side-pedestal-tripod', 'side-stacked-marble'],
      lampFloor: ['floor-lamp', 'lamp-torchiere', 'lamp-arc-marble'],
      shelf: ['shelf-vitrine', 'shelf-arched', 'bookshelf'],
      rug: ['rug-persian-large'],
      plantBig: ['plant-kentia-palm', 'plant-large'],
      plantMid: ['plant-orchid', 'plant-peace-lily'],
      art: ['art-portrait-classic', 'mirror-sunburst', 'wall-painting'],
      artWide: ['art-landscape-panorama', 'art-gallery-wall'],
      curtain: ['curtain-velvet-tieback'],
      ceiling: ['chandelier-crystal', 'mceil-tiered'],
      pendant: ['chandelier-crystal', 'mchand-glass-cascade'],
      table6: ['table-oval-pedestal', 'table-walnut-6'],
      table4: ['table-tulip-marble', 'dining-table-round'],
      chair: ['chair-parsons', 'chair-ghost', 'chair-channel-velvet'],
      sideboard: ['console-marble-brass', 'sideboard'],
      bedBig: ['bed2-wingback-king', 'bed2-brass-queen', 'bed2-sleigh-double'],
      bed: ['bed2-sleigh-double', 'bed-double'],
      nightstand: ['nightstand', 'nightstand-pedestal'],
      wardrobe: ['wardrobe-mirror'],
      kitchen: ['kset-line-fluted-sage', 'kset-line-gloss-white'],
      stool: ['stool-counter-tufted', 'stool-counter-velvet'],
      desk: ['desk-executive', 'desk-writing'],
      deskChair: ['office-chair-executive'],
      officeShelf: ['shelf-vitrine', 'bookshelf'],
      bath: ['bath-clawfoot-tub', 'bathtub'],
      hallCabinet: ['console-demilune', 'hall-shoe-cabinet'],
      extra: ['piano-upright', 'fireplace-mantel'],
    },
  },
  {
    id: 'fun',
    name: 'צבעוני ושמח',
    swatch: ['#e8c37e', '#fdf3e4', '#e5604d', '#2f9fb3'],
    floor: { main: 'maple-planks', soft: 'carpet-blue', wet: 'terrazzo' },
    wall: { main: 'paint:#fdf3e4', soft: 'paint:#d7ecec', wet: 'zellige-tiles', kids: 'wallpaper-stars' },
    units: { fronts: '#4fa7b5', top: '#fbf7ef' },
    items: {
      sofa: [['sofa-retro-hairpin', { fabric: '#e5604d', accent: '#f4c542' }], ['sofa-3', { fabric: '#2f9fb3', accent: '#f4c542' }], ['sofa-velvet-channel', { fabric: '#e08aa0' }]],
      sofaSmall: [['sofa-2', { fabric: '#e5604d', accent: '#f4c542' }]],
      sofaCorner: [['sofa-chaise-sectional', { fabric: '#2f9fb3', accent: '#f4c542' }]],
      tv: [['tv-console', { fronts: '#f4c542' }]],
      coffee: ['coffee-nesting', 'coffee-drum-oak'],
      armchair: [['armchair-barrel', { fabric: '#f4c542' }], ['lounge-beanbag-chair', { fabric: '#e08aa0' }], 'lounge-egg'],
      side: ['side-mushroom'],
      lampFloor: ['mfloor-sphere', 'lamp-globe-floor'],
      shelf: ['shelf-cube-4x4'],
      rug: ['rug-abstract-organic', 'rug-checkerboard', 'rug-striped-flatweave'],
      rugRound: [['rug-shag-round', { main: '#f2a7b5' }]],
      plantBig: ['plant-monstera', 'plant-banana'],
      art: ['art-stripes', 'art-circles', 'lamp-neon-sign'],
      artWide: ['art-triptych', 'art-gallery-wall'],
      curtain: [['curtain', { fabric: '#f7d774' }]],
      ceiling: ['mceil-cloud', 'mceil-opal-torus'],
      pendant: ['pendant-cluster-globes', 'chandelier-sputnik'],
      table6: ['table-extendable', 'dining-table'],
      table4: ['table-terrazzo-round', 'dining-table-round'],
      chair: [['chair-shell-dowel', { shell: '#e5604d' }], ['chair-plastic-stack', { shell: '#2f9fb3' }], ['chair-shell-dowel', { shell: '#f4c542' }]],
      sideboard: ['credenza-lacquer', 'sideboard'],
      bedBig: [['bed2-upholstered-queen', { fabric: '#2f9fb3', throw: '#f4c542' }], ['bed2-round', { fabric: '#e08aa0' }]],
      bed: [['bed-double', {}]],
      nightstand: ['nightstand', 'nightstand-lacquer'],
      kidBed: ['bed2-racecar', 'bed2-house-single', 'bed2-loft-desk'],
      kitchen: ['kset-line-compact-blue', 'kset-line-fluted-sage'],
      stool: ['stool-counter-velvet'],
      deskChair: ['office-chair-gaming', 'office-chair'],
      extra: ['music-jukebox', 'game-arcade-cabinet', 'aquarium-cabinet'],
    },
  },
  {
    id: 'boho',
    name: 'טבעי',
    swatch: ['#c9ab7c', '#efe6d6', '#6f8a5b', '#b9764b'],
    floor: { main: 'oak-planks', soft: 'oak-planks', wet: 'terrazzo' },
    wall: { main: 'paint:#efe6d6', soft: 'paint:#dfe3cf', wet: 'zellige-tiles', kids: 'wallpaper-botanical' },
    units: { fronts: '#c9a87a', top: '#efe8da' },
    items: {
      sofa: ['sofa-daybed', 'sofa-futon', 'sofa-cloud'],
      sofaSmall: ['sofa-2'],
      tv: ['media-walnut-drawers', 'media-oak-tv'],
      coffee: ['coffee-rattan', 'coffee-tray-x'],
      armchair: ['lounge-papasan', 'lounge-hanging-egg', 'lounge-butterfly'],
      side: ['side-rattan-drum'],
      lampFloor: ['lamp-paper-lantern'],
      shelf: ['shelf-ladder', 'shelf-arched'],
      rug: ['rug-moroccan-lattice', 'rug-kilim'],
      rugRound: ['rug-jute-round'],
      plantBig: ['plant-monstera', 'plant-bird-of-paradise', 'plant-fiddle-leaf', 'plant-olive-tree'],
      plantMid: ['plant-stand-trio', 'plant-pampas-tall', 'plant-snake', 'plant-zz'],
      art: ['wall-macrame', 'mirror-rattan-flower', 'art-botanical'],
      artWide: ['wall-tapestry', 'art-gallery-wall'],
      curtain: ['curtain-sheer-voile', 'curtain-linen-blackout'],
      ceiling: ['pendant-rattan', 'fan-ceiling-light'],
      pendant: ['pendant-rattan'],
      table6: ['table-live-edge', 'table-trestle'],
      table4: ['table-rattan-base', 'table-round-4leg'],
      chair: ['chair-cane-back', 'chair-farmhouse-rush', 'chair-y-back'],
      sideboard: ['credenza-cane', 'console-rustic'],
      bedBig: ['bed2-cane-double', 'bed2-japandi-platform'],
      bed: ['bed2-cane-double', 'bed-double'],
      nightstand: ['nightstand', 'nightstand-cane'],
      wardrobeBig: ['wardrobe'],
      wardrobe: ['wardrobe-rattan'],
      dresser: ['chest-cane-3'],
      kidBed: ['bed2-house-single', 'bed-single'],
      kitchen: ['kset-line-japandi', 'kset-line-scandi-oak'],
      stool: ['stool-counter-rattan'],
      desk: ['desk-trestle', 'desk-computer'],
      officeShelf: ['shelf-ladder', 'bookshelf'],
      hallBench: ['hall-bench-storage', 'hall-coat-stand'],
      bath: ['bath-freestanding-oval', 'bathtub'],
      extra: ['textile-throw-basket', 'aquarium-cabinet', 'guitar-acoustic-stand'],
    },
  },
];

export const getStyle = (id: string): FurnishStyle => STYLES.find((s) => s.id === id) ?? STYLES[0];

export function pool(style: FurnishStyle, role: Role): Pick[] {
  return style.items[role] ?? BASE[role];
}

/** Floor and wall finishes of a room of this kind in this style. */
export function finishesFor(style: FurnishStyle, kind: RoomKind): { floor: string; wall: string } {
  const wet = kind === 'bathroom' || kind === 'laundry';
  if (wet) return { floor: style.floor.wet, wall: style.wall.wet };
  if (kind === 'kids' || kind === 'play') return { floor: style.floor.soft ?? style.floor.main, wall: style.wall.kids };
  if (kind === 'bedroom') return { floor: style.floor.soft ?? style.floor.main, wall: style.wall.soft };
  return { floor: style.floor.main, wall: style.wall.main };
}
