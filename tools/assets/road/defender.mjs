// Studio build of the Land Rover Defender 110 (L663) for `npm run cars`: original close-range geometry in metres,
// added to the procedural car (src/catalog/items/road/defender*.ts). Runs at build time only. No marks or lettering.
import * as T from 'three';

function surface(name, color, roughness, metalness = 0, extra = {}) {
  const m = new T.MeshPhysicalMaterial({ color, roughness, metalness, ...extra });
  m.userData.roadFinish = name;
  return m;
}
const upholstery = surface('upholstery', 0x2f2e2c, 0.55);
const thread = surface('thread', 0x8f8c86, 0.62);
const satin = surface('satin', 0xb6bcc4, 0.27, 0.78);
const webbing = surface('webbing', 0x1c1c1e, 0.85);
const mat = surface('mat', 0x1e1f21, 0.97);
const led = surface('ice', 0xdff4ff, 0.3);
const V = (...a) => new T.Vector3(...a);

function curve(k, pts, r, m, steps = 24) {
  k.geo(new T.TubeGeometry(new T.CatmullRomCurve3(pts.map((p) => V(...p))), steps, r, 5, false), m);
}

/**
 * The recipes for tools/assets/build-road.mjs (async: the car's modules load through Vite first).
 * One recipe: the Defender with the studio upholstery and details.
 */
export async function recipes(load) {
  const { defenderCar } = await load('/src/catalog/items/road/defender.ts');
  const { handwheel } = await load('/src/catalog/items/road/defenderCabin.ts');
  const { HEAD } = await load('/src/catalog/items/road/defenderTrim.ts');
  const { front } = await load('/src/catalog/items/road/defenderSurface.ts');
  const { STUDIO_COLORS, PLATE, SEAT, DOOR } = await load('/src/catalog/items/road/defenderSpec.ts');

  /** piping along the bolsters and the flutes of a front seat (hips at x, z; cushion top at y) */
  function seatThread(k, x, z, y) {
    const w = 0.53;
    for (const s of [-1, 1]) {
      const bx = x + s * (w / 2 - 0.085);
      curve(k, [[bx, y + 0.02, z + 0.3], [bx, y + 0.022, z + 0.06], [bx, y + 0.02, z - 0.17]], 0.0018, thread, 16);
    }
    // up the backrest (reclined 0.21 rad about its foot at y - 0.05, z - 0.25)
    const c = Math.cos(0.21),
      sn = Math.sin(0.21);
    const at = (dx, h, dz) => [x + dx, y - 0.05 + h * c + dz * sn, z - 0.25 + dz * c - h * sn];
    for (const s of [-1, 1]) curve(k, [at(s * 0.18, 0.05, 0.068), at(s * 0.18, 0.35, 0.068), at(s * 0.18, 0.6, 0.068)], 0.0018, thread, 16);
  }

  /** seat belts on the B-pillars, buckles by the cushions */
  function belts(k) {
    for (const s of [-1, 1]) {
      const x = s * 0.83;
      curve(k, [[x, 1.72, -0.22], [s * (SEAT.x + 0.2), 1.45, -0.2], [s * (SEAT.x + 0.06), 1.1, -0.12], [s * (SEAT.x - 0.2), 0.88, -0.02]], 0.004, webbing, 20);
      k.rbox(0.04, 0.03, 0.06, 0.01, satin, x - s * 0.02, 1.7, -0.22);
      k.rbox(0.03, 0.06, 0.03, 0.008, satin, s * (SEAT.x - 0.3), 0.84, 0.02);
    }
  }

  function floorMats(k) {
    for (const s of [-1, 1]) {
      k.rbox(0.5, 0.012, 0.55, 0.02, mat, s * 0.43, 0.551, 0.48);
      k.rbox(0.5, 0.012, 0.42, 0.02, mat, s * 0.43, 0.551, -0.52);
    }
  }

  /** the matrix LEDs round the main lamp and a finer pattern behind the grille bars */
  function frontDetail(k) {
    for (const s of [-1, 1]) {
      const lx = s * HEAD.x - s * 0.014,
        ly = HEAD.y + 0.002;
      const z = front.at(lx, ly).z + 0.0185;
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        k.geo(new T.CircleGeometry(0.0055, 10), led, lx + 0.047 * Math.cos(a), ly + 0.047 * Math.sin(a), z);
      }
    }
    const z0 = front.at(0, 0.97).z + 0.0075;
    for (let i = -15; i <= 15; i++) k.box(0.003, 0.14, 0.006, mat, i * 0.03, 0.9, z0);
  }

  /** stitched rear edge of the upper dash, the grab handles over the doors */
  function cabinDetail(k) {
    curve(k, [[-0.86, 1.19, 0.86], [0, 1.193, 0.858], [0.86, 1.19, 0.86]], 0.0016, thread, 40);
    for (const s of [-1, 1])
      for (const z of [0.25, -0.75]) {
        k.rod([s * 0.83, 1.82, z - 0.12], [s * 0.8, 1.79, z - 0.1], 0.008, webbing, 0.008, 6);
        k.rod([s * 0.8, 1.79, z - 0.1], [s * 0.8, 1.79, z + 0.1], 0.01, webbing, 0.01, 8);
        k.rod([s * 0.8, 1.79, z + 0.1], [s * 0.83, 1.82, z + 0.12], 0.008, webbing, 0.008, 6);
      }
  }

  const studio = {
    seat: upholstery,
    body(k) {
      for (const s of [-1, 1]) seatThread(k, s * SEAT.x, SEAT.z, SEAT.y);
      belts(k);
      floorMats(k);
      frontDetail(k);
      cabinDetail(k);
    },
    door(k) {
      // window and mirror switches on the armrest, the speaker's mesh ring
      const mid = (DOOR[0] + DOOR[1]) / 2;
      for (let i = 0; i < 2; i++) k.rbox(0.03, 0.012, 0.04, 0.006, satin, 0.82, 0.985, mid - 0.06 + i * 0.05);
      k.geo(new T.TorusGeometry(0.075, 0.004, 6, 32).rotateY(-Math.PI / 2), satin, 0.838, 0.72, mid + (DOOR[1] - DOOR[0] - 0.04) * 0.28);
    },
  };
  return [
    {
      car: (s) => (s ? defenderCar(studio) : defenderCar()),
      colors: STUDIO_COLORS,
      handwheel: (k) => handwheel(k, true),
      plate: [PLATE.front, PLATE.rear],
    },
  ];
}
