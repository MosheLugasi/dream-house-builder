/**
 * Exterior details of the Defender laid on the loft (`defenderBody.ts`) with the surface tools of
 * `defenderSurface.ts`: square-cut wheel-arch flares, the front (a full-width dark band holding the round
 * LED lamps in rounded-square surrounds and the grille, bumper with the black lower and silver skid plate,
 * blank lettering area on the bonnet lip), the rear (narrow upright lamps, side-hinged tailgate carrying
 * the spare wheel under its cover), panel gaps, handles, wing vents, mirrors, wipers, roof fin and plates.
 * Positions follow the published 110 dimensions; shapes are approximations. No marks or lettering.
 */
import * as THREE from 'three';
import { Kit } from '../../kit';
import { VM, latheX, memo, plate } from '../_vehicleParts';
import { ARCH, PLATE, ZF, ZR } from './defenderSpec';
import { ALPINE, archPoint, beltAt } from './defenderBody';
import { above, band, ellipse, fill, front, grow, lift, rear, roundRect, seam, side, type Surface } from './defenderSurface';
import { lugs, tyreGeo, wheelPaint } from './defenderParts';

type UV = [number, number];

/* ---------------------------------------------------------------- materials */

function mat<T extends THREE.Material>(key: string, make: () => T): T {
  return memo('defender:' + key, () => {
    const m = make();
    m.name = 'defender|' + key;
    return m;
  });
}
/** gloss black of the contrast roof, pillars, C-pillar panels and the front band (tagged as body for damage) */
export const lacquer = () =>
  mat('lacquer', () => new THREE.MeshPhysicalMaterial({ color: 0x070809, roughness: 0.12, metalness: 0.05, clearcoat: 1, clearcoatRoughness: 0.05, envMapIntensity: 0.5 }));
/** dark privacy glass behind the B-pillar (rear doors, alpine lights, tailgate) */
export const privacyGlass = () =>
  mat('privacy', () => {
    const m = VM.carGlass().clone();
    m.color.set('#0e1012');
    m.side = THREE.FrontSide;
    m.opacity = 0.88;
    // a neutral dark grey: less of the sky in it than the clear glass
    m.envMapIntensity = 1.1;
    return m;
  });
/** grained black plastic of the cladding, flares and bumper lowers */
export const cladding = () => mat('cladding', () => new THREE.MeshStandardMaterial({ color: 0x1b1c1e, roughness: 0.82, metalness: 0 }));
/** satin silver (skid plates, grille bar, vent slats) */
export const satin = () => mat('satin', () => new THREE.MeshPhysicalMaterial({ color: 0x9a9fa5, roughness: 0.36, metalness: 0.85, clearcoat: 0.4 }));
/** the honeycomb behind the grille and intakes */
export const mesh = () => mat('mesh', () => new THREE.MeshStandardMaterial({ color: 0x0c0d0f, roughness: 0.7, metalness: 0.1 }));
/** daytime running light: always lit */
export const drl = () => mat('drl', () => new THREE.MeshStandardMaterial({ color: 0xf2f6ff, emissive: 0xeef4ff, emissiveIntensity: 1.5, roughness: 0.3 }));
/** dark grey inside of the lamps */
export const housing = () => mat('housing', () => new THREE.MeshPhysicalMaterial({ color: 0x2c2f33, roughness: 0.35, metalness: 0.6 }));
/** clear outer lens */
export const lensMat = () =>
  mat(
    'lens',
    () =>
      new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.03, metalness: 0, transparent: true, opacity: 0.22, clearcoat: 1, clearcoatRoughness: 0.02, depthWrite: false }),
  );
/** smoked lens over the tail lamps */
export const smoke = () =>
  mat('smoke', () => new THREE.MeshPhysicalMaterial({ color: 0x2a0c0e, roughness: 0.05, transparent: true, opacity: 0.35, clearcoat: 1, depthWrite: false }));
/** dark inside face of the panels (seen through the glass where there is no lining) */
export const inner = () => memo('road:inner', () => new THREE.MeshBasicMaterial({ color: 0x20252a, side: THREE.BackSide }));

/* ---------------------------------------------------------------- places shared with the rig */

/** headlamp centre (x for side +1) and the surround */
export const HEAD = { x: 0.655, y: 0.968, w: 0.25, h: 0.19 };
/** tail lamp column on the tail (x for side +1) */
export const TAIL = { x0: 0.797, x1: 0.884, y0: 0.78, y1: 1.25 };
/** door mirror head: centre, half width out to the published 2105 mm */
export const MIRROR = { x: 0.975, y: 1.3, z: 0.93, w: 0.155, h: 0.18, d: 0.12 };

/* ---------------------------------------------------------------- pieces */

/** square-cut flare round one wheel opening, on side s */
function flare(k: Kit, s: 1 | -1, axle: number) {
  const n = 28;
  const loop = (grow: number, p: number): UV[] => {
    const pts: UV[] = [];
    for (let i = 0; i <= n; i++) {
      const q = archPoint(axle, i, n, grow, p);
      pts.push([q.z, Math.max(q.y, 0.405)]);
    }
    return pts;
  };
  const surf = side(s);
  const edge = loop(0.004, ARCH.p);
  k.geo(
    band(surf, [
      { pts: edge, off: -0.03 },
      { pts: edge, off: 0.019 },
      { pts: loop(0.014, ARCH.p + 0.2), off: 0.022 },
      { pts: loop(0.045, ARCH.p + 0.7), off: 0.021 },
      { pts: loop(0.078, ARCH.p + 1.2), off: 0.013 },
      { pts: loop(0.086, ARCH.p + 1.3), off: 0.001 },
    ], false),
    cladding(),
  );
}

function headlamp(k: Kit, s: number) {
  const { x, y, w, h } = HEAD;
  const cx = s * x;
  // the band round the lamp (squared where it meets the grille frame), the lamp's rounded-square bezel
  // standing proud of it, the dark housing inside
  const outer = roundRect(cx - w / 2, cx + w / 2, 0.872, 1.062, 0.02, 6);
  const surround = roundRect(cx - w / 2 + 0.006, cx + w / 2 - 0.006, y - h / 2 + 0.006, y + h / 2 - 0.006, 0.058, 6);
  const lip = roundRect(cx - w / 2 + 0.013, cx + w / 2 - 0.013, y - h / 2 + 0.013, y + h / 2 - 0.013, 0.052, 6);
  const well = roundRect(cx - w / 2 + 0.02, cx + w / 2 - 0.02, y - h / 2 + 0.02, y + h / 2 - 0.02, 0.046, 6);
  k.geo(
    band(front, [
      { pts: outer, off: 0.004 },
      { pts: surround, off: 0.004 },
      { pts: surround, off: 0.026 },
    ]),
    lacquer(),
  );
  k.geo(
    band(front, [
      { pts: surround, off: 0.026 },
      { pts: lip, off: 0.034 },
      { pts: well, off: 0.03 },
    ]),
    satin(),
  );
  k.geo(
    band(front, [
      { pts: well, off: 0.03 },
      { pts: well, off: 0.008 },
    ]),
    housing(),
  );
  k.geo(fill(front, well, 0.008, 3), housing());
  // round lamp: chrome reflector in a dark ring, the LED ring, the projector
  const lx = cx - s * 0.014,
    ly = y + 0.002;
  const z = front.at(lx, ly).z;
  k.geo(new THREE.CircleGeometry(0.08, 48), VM.trim(), lx, ly, z + 0.011);
  k.geo(new THREE.CircleGeometry(0.064, 48), VM.headUnit(), lx, ly, z + 0.013);
  k.geo(new THREE.TorusGeometry(0.071, 0.0055, 8, 56), drl(), lx, ly, z + 0.016);
  k.rod([lx, ly, z + 0.013], [lx, ly, z + 0.03], 0.03, housing(), 0.027, 28);
  k.geo(new THREE.CircleGeometry(0.024, 28), VM.headUnit(), lx, ly, z + 0.0305);
  // the small LED modules in the outer corner of the lamp
  for (const dy of [-0.05, 0.05]) k.geo(new THREE.CircleGeometry(0.011, 16), VM.headUnit(), cx + s * 0.092, y + dy, front.at(cx + s * 0.092, y + dy).z + 0.012);
  k.geo(fill(front, well, 0.033, 3), lensMat());
}

function grille(k: Kit) {
  const frame = roundRect(-0.53, 0.53, 0.872, 1.062, 0.006, 4);
  const opening = roundRect(-0.47, 0.47, 0.895, 1.046, 0.022, 4);
  k.geo(
    band(front, [
      { pts: frame, off: 0.004 },
      { pts: roundRect(-0.5, 0.5, 0.882, 1.056, 0.016, 4), off: 0.026 },
      { pts: opening, off: 0.026 },
      { pts: opening, off: 0.006 },
    ]),
    lacquer(),
  );
  k.geo(fill(front, opening, 0.006, 2), mesh());
  // rectangular apertures: two rows of horizontal bars and upright bars between them
  const z0 = front.at(0, 0.97).z;
  for (const y of [0.93, 1.011]) k.box(0.93, 0.009, 0.016, lacquer(), 0, y, z0 + 0.014);
  for (let i = -7; i <= 7; i++) k.box(0.008, 0.148, 0.016, lacquer(), i * 0.06, 0.897, z0 + 0.014);
  // the bar across the middle
  k.rbox(0.96, 0.024, 0.02, 0.008, satin(), 0, 0.958, z0 + 0.024);
}

function frontEnd(k: Kit) {
  for (const s of [-1, 1]) headlamp(k, s);
  grille(k);
  // bumper: black lower with the intake, fog lamps, silver skid plate (all within 1 cm of the
  // bumper face, which is the published 4758 mm body length)
  const lower = roundRect(-0.955, 0.955, 0.452, 0.655, 0.04, 5);
  const top = roundRect(-0.94, 0.94, 0.462, 0.645, 0.034, 5);
  k.geo(
    band(front, [
      { pts: lower, off: 0.0022 },
      { pts: top, off: 0.0067 },
    ]),
    cladding(),
  );
  k.geo(fill(front, top, 0.0067, 5), cladding());
  const intake = roundRect(-0.44, 0.44, 0.49, 0.615, 0.03, 4);
  k.geo(
    band(front, [
      { pts: grow(intake, 0.012), off: 0.0067 },
      { pts: intake, off: 0.01 },
      { pts: intake, off: 0.0045 },
    ]),
    cladding(),
  );
  k.geo(fill(front, intake, 0.0045, 2), mesh());
  for (const y of [0.53, 0.573]) {
    const a = lift(front, -0.43, y, 0.0067),
      c = lift(front, 0, y, 0.0067),
      b = lift(front, 0.43, y, 0.0067);
    k.rod([a.x, a.y, a.z], [c.x, c.y, c.z], 0.0034, cladding(), 0.0034, 6);
    k.rod([c.x, c.y, c.z], [b.x, b.y, b.z], 0.0034, cladding(), 0.0034, 6);
  }
  for (const s of [-1, 1]) {
    const c: UV = [s * 0.67, 0.56];
    k.geo(
      band(front, [
        { pts: ellipse(c[0], c[1], 0.052, 0.042, 20), off: 0.0067 },
        { pts: ellipse(c[0], c[1], 0.045, 0.035, 20), off: 0.01 },
        { pts: ellipse(c[0], c[1], 0.036, 0.027, 20), off: 0.0073 },
      ]),
      lacquer(),
    );
    // fog lamp (off in daylight): chrome reflector, bulb shield, clear lens
    k.geo(fill(front, ellipse(c[0], c[1], 0.036, 0.027, 20), 0.0073, 2), housing());
    k.geo(fill(front, ellipse(c[0], c[1], 0.012, 0.011, 10), 0.0082, 1), satin());
    k.geo(fill(front, ellipse(c[0], c[1], 0.036, 0.027, 20), 0.0093, 2), lensMat());
    // brake-cooling slot at the bumper corner
    k.geo(fill(front, roundRect(s * 0.87 - 0.028, s * 0.87 + 0.028, 0.5, 0.62, 0.012, 3), 0.0079, 3), mesh());
  }
  k.geo(fill(front, roundRect(-0.38, 0.38, 0.455, 0.508, 0.018, 4), 0.009, 3), satin());
  // tow-eye cover
  k.geo(fill(front, roundRect(0.48, 0.56, 0.66, 0.7, 0.012, 3), 0.0015, 2), VM.trim());
  // bonnet shut line across the lip and the clamshell edges along the shoulders
  k.geo(seam(front, [[-0.82, 1.066], [0.82, 1.066]], 0.004), VM.trim());
  plate(k, PLATE.text, PLATE.front, front.at(0, PLATE.front).z + 0.005, 'front', 0.52, 0.114);
}

/** the tail: lamps, tailgate with its seams, bumper, spare wheel, wiper, spoiler */
function rearEnd(k: Kit) {
  for (const s of [-1, 1]) {
    const lamp = roundRect(s > 0 ? TAIL.x0 : -TAIL.x1, s > 0 ? TAIL.x1 : -TAIL.x0, TAIL.y0, TAIL.y1, 0.02, 4);
    k.geo(fill(rear, lamp, 0.006, 3), lacquer());
    const xm = (s * (TAIL.x0 + TAIL.x1)) / 2,
      hw = (TAIL.x1 - TAIL.x0) / 2 - 0.014;
    // tail / brake on top, reversing lamp at the bottom (the indicator between them is per car, see the rig)
    k.geo(fill(rear, roundRect(xm - hw, xm + hw, 1.105, 1.232, 0.012, 3), 0.008, 2), VM.tailUnit());
    k.geo(fill(rear, roundRect(xm - hw, xm + hw, 0.798, 0.9, 0.012, 3), 0.008, 2), VM.reverseUnit());
    k.geo(fill(rear, roundRect(xm - hw, xm + hw, 0.798, 0.9, 0.012, 3), 0.0105, 2), smoke());
    k.geo(fill(rear, lamp, 0.012, 3), smoke());
    // tailgate edge
    k.geo(seam(rear, [[s * 0.7, 0.665], [s * 0.7, 1.86]], 0.004), VM.trim());
    // reflector in the bumper
    k.geo(fill(rear, roundRect(s * 0.8 - 0.06, s * 0.8 + 0.06, 0.6, 0.625, 0.008, 2), 0.011, 2), VM.tailUnit());
  }
  k.geo(seam(rear, [[-0.7, 0.665], [0.7, 0.665]], 0.004), VM.trim());
  // the tailgate is hung on the right-hand edge (seen from behind): two exposed hinges
  for (const y of [0.83, 1.5]) {
    const h = rear.at(-0.7, y);
    k.rbox(0.07, 0.07, 0.024, 0.008, cladding(), h.x, y - 0.035, h.z - 0.008);
    k.rod([h.x - 0.03, y + 0.04, h.z - 0.024], [h.x - 0.03, y - 0.04, h.z - 0.024], 0.008, satin(), 0.008, 8);
  }
  // bumper lower with the step
  k.geo(fill(rear, roundRect(-0.95, 0.95, 0.455, 0.655, 0.04, 5), 0.008, 5), cladding());
  k.geo(fill(rear, roundRect(-0.5, 0.5, 0.632, 0.66, 0.01, 3), 0.014, 2), satin());
  plate(k, PLATE.text, PLATE.rear, rear.at(0, PLATE.rear).z - 0.012, 'rear', 0.52, 0.114);
  // high-level brake lamp and the spoiler lip over the rear window
  const top = rear.at(0, 1.86);
  k.rbox(1.06, 0.03, 0.07, 0.012, lacquer(), 0, 1.855, top.z - 0.015);
  k.rbox(0.36, 0.011, 0.01, 0.004, VM.tailUnit(), 0, 1.856, top.z - 0.048);
  // rear wiper parked along the top of the glass
  const w = rear.at(0, 1.765);
  k.rod([-0.06, 1.768, w.z - 0.012], [0.46, 1.762, w.z - 0.01], 0.006, VM.trim(), 0.005, 6);
  spare(k);
}

/** the spare wheel on its carrier, under a grained cover with a blank centre */
function spare(k: Kit) {
  const y = 1.1;
  const back = rear.at(0, y).z;
  const zc = -2.509 + 0.148;
  const g = new THREE.Group();
  const kk = new Kit();
  kk.geo(tyreGeo(), VM.tire());
  lugs(kk, 36);
  // cover over the tread face and the rim
  kk.geo(
    latheX(
      [
        [0.4, 0.116],
        [0.392, 0.126],
        [0.3, 0.131],
        [0.29, 0.124],
        [0.27, 0.132],
        [0.12, 0.139],
        [0.11, 0.146],
        [0, 0.147],
      ],
      56,
    ),
    cladding(),
  );
  kk.geo(new THREE.TorusGeometry(0.285, 0.004, 6, 56).rotateY(Math.PI / 2), satin(), 0.13, 0, 0);
  kk.geo(new THREE.CircleGeometry(0.075, 32).rotateY(Math.PI / 2), wheelPaint(), 0.148, 0, 0);
  g.add(kk.g);
  // axle of the spare along -Z (outer face towards the back)
  g.rotation.y = Math.PI / 2;
  g.position.set(0, y, zc);
  k.g.add(g);
  // carrier: a bracket from the tailgate into the hub
  k.rod([0, y, back + 0.005], [0, y, zc + 0.08], 0.07, VM.trim(), 0.06, 20);
}

/** panel gaps, handles and vents of one side (the driver's front door gets its own on the door) */
function sideDetails(k: Kit, s: 1 | -1, paint: THREE.Material) {
  const surf = side(s);
  const line = (z: number, y0: number, y1: number): UV[] => [
    [z, y0],
    [z, (y0 + y1) / 2],
    [z, y1],
  ];
  if (s < 0) {
    k.geo(seam(surf, line(1.05, 0.505, beltAt(1.05) - 0.004), 0.004), VM.trim());
    k.geo(seam(surf, line(-0.21, 0.505, beltAt(-0.21) - 0.004), 0.004), VM.trim());
    handle(k, surf, -0.025, paint);
  }
  k.geo(seam(surf, line(-1.1, 1.04, beltAt(-1.1) - 0.004), 0.004), VM.trim());
  handle(k, surf, -0.915, paint);
  // alpine light: the slim window at the top of the C-pillar panel, running on into the roof rail
  const alpine = roundRect(ALPINE[0] + 0.03, ALPINE[1] - 0.03, 1.745, 1.872, 0.022, 4);
  k.geo(fill(surf, grow(alpine, 0.014), 0.0015, 3), lacquer());
  k.geo(fill(surf, alpine, 0.003, 3), privacyGlass());
  // wing vent behind the front wheel
  const vent = roundRect(1.15, 1.33, 1.03, 1.11, 0.014, 3);
  k.geo(
    band(surf, [
      { pts: grow(vent, 0.008), off: 0.001 },
      { pts: vent, off: 0.008 },
      { pts: vent, off: 0.003 },
    ]),
    lacquer(),
  );
  k.geo(fill(surf, vent, 0.003, 2), mesh());
  for (const y of [1.047, 1.07, 1.093]) {
    const a = lift(surf, 1.165, y, 0.005),
      b = lift(surf, 1.315, y, 0.005);
    k.rod([a.x, a.y, a.z], [b.x, b.y, b.z], 0.005, satin(), 0.005, 6);
  }
  if (s < 0) {
    // fuel filler flap on the passenger side of the rear quarter
    const flap = roundRect(-1.63, -1.49, 1.0, 1.1, 0.02, 3);
    k.geo(seam(surf, [...flap, flap[0]], 0.003), VM.trim());
  }
}

/** door pull: dark pocket and a body-coloured bar, its front end at z0 (the bar runs 0.16 m back) */
export function handle(k: Kit, surf: Surface, z0: number, paint?: THREE.Material) {
  const y = 1.04;
  k.geo(fill(surf, roundRect(z0 - 0.17, z0 + 0.01, y - 0.026, y + 0.026, 0.02, 4), 0.001, 2), VM.trim());
  const a = lift(surf, z0 - 0.15, y, 0.016),
    b = lift(surf, z0 - 0.01, y, 0.016);
  k.rod([a.x, a.y, a.z], [b.x, b.y, b.z], 0.0125, paint ?? lacquer(), 0.0125, 10);
}

/** a door mirror on side s: arm, head and the indicator strip (glass is the rig's mirror plane) */
export function mirror(k: Kit, s: number, paint: THREE.Material) {
  const { x, y, z, w, h, d } = MIRROR;
  const head = k.rbox(w, h, d, 0.04, paint, s * x, y - h / 2, z, 3);
  head.castShadow = true;
  // dark bezel round the glass
  k.rbox(w - 0.012, h - 0.012, 0.012, 0.03, VM.trim(), s * x, y - h / 2 + 0.006, z - d / 2 - 0.001);
  // arm to the door's front corner
  k.rbox(0.09, 0.045, 0.11, 0.015, cladding(), s * (x - w / 2 - 0.02), y - h / 2 - 0.02, z + 0.01);
  k.rbox(0.08, 0.06, 0.16, 0.02, cladding(), s * 0.905, 1.165, z + 0.02);
}

function wipers(k: Kit) {
  // parked at the foot of the windscreen, pivots on the cowl
  for (const [x0, x1] of [
    [0.46, -0.3],
    [-0.12, -0.76],
  ]) {
    k.rod([x0, 1.222, 1.325], [x1, 1.24, 1.3], 0.006, VM.trim(), 0.005, 6);
    k.rbox(Math.abs(x1 - x0) * 0.95, 0.012, 0.014, 0.004, VM.trim(), (x0 + x1) / 2 - 0.02, 1.232, 1.29);
    k.rod([x0, 1.214, 1.325], [x0, 1.232, 1.325], 0.014, VM.trim(), 0.012, 10);
  }
}

function roof(k: Kit) {
  // shark-fin aerial at the back of the roof, its tip at the published 1967 mm
  const fin = new THREE.SphereGeometry(1, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2).scale(0.035, 0.026, 0.1);
  k.geo(fin, lacquer(), 0, 1.941, -1.82);
  k.rbox(0.05, 0.004, 0.18, 0.002, VM.trim(), 0, 1.954, -1.82);
}

/** dark mechanicals seen under the body: axles, differentials, the tank shield */
function underbody(k: Kit) {
  const dark = VM.cabin('#202123');
  for (const z of [ZF, ZR]) {
    k.rbox(0.36, 0.22, 0.3, 0.04, dark, 0, 0.225, z + (z === ZF ? 0.12 : -0.08));
    for (const s of [-1, 1]) k.rod([s * 0.16, 0.41, z], [s * 0.78, 0.407, z], 0.03, dark, 0.028, 10);
    for (const s of [-1, 1]) k.rbox(0.07, 0.07, 0.5, 0.02, dark, s * 0.52, 0.33, z);
  }
  k.rbox(0.5, 0.012, 0.45, 0.01, satin(), 0, 0.42, 2.25);
}

/* ---------------------------------------------------------------- assembly */

export function exterior(k: Kit, paint: THREE.Material) {
  for (const s of [-1, 1] as const) {
    flare(k, s, ZF);
    flare(k, s, ZR);
    sideDetails(k, s, paint);
  }
  mirror(k, -1, paint);
  frontEnd(k);
  rearEnd(k);
  wipers(k);
  roof(k);
  underbody(k);
  // bonnet: the clamshell edges along the shoulders
  const bonnet = above((_x, z) => beltAt(z) + 0.003);
  for (const s of [-1, 1]) k.geo(seam(bonnet, [[s * 0.905, 1.31], [s * 0.905, 2.0], [s * 0.89, 2.4]], 0.004, 0.0008), VM.trim());
}

/** the trim that moves with the driver's door: its gaps, handle and the mirror */
export function doorTrim(k: Kit, paint: THREE.Material) {
  const surf = side(1);
  for (const z of [1.046, -0.196]) k.geo(seam(surf, [[z, 0.505], [z, 0.8], [z, beltAt(z) - 0.004]], 0.004), VM.trim());
  handle(k, surf, -0.025, paint);
  mirror(k, 1, paint);
}
