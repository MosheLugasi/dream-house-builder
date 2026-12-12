// Exterior reference sections in metres. +Z is forward, +X the driver's side.
// The skin, lamps, grille vanes and bumper inserts all follow the same end profile.
import * as T from 'three';
import { Kit, M } from '../kit';
import { VM, memo } from './_vehicleParts';
import type { BodyGeo } from './_vehicleBody';

type XY = [number, number];
type XYZ = [number, number, number];
type Mat = T.Material;
const smooth = T.MathUtils.smoothstep;
const mix = T.MathUtils.lerp;
export function endSweep(x: number, y: number, z: number, f: number, gt: boolean) {
  const front = z > 0,
    u = Math.abs(x) / 0.88;
  if (Math.abs(z) < 1.85) {
    const post = gt ? -0.627 : -0.11,
      hinge = gt ? 0.764 : 1.04;
    const influence = (pos: number) => 1 - smooth(Math.abs(z - pos), 0.01, 0.32);
    const taper = 1 - smooth(y, 0.19, 0.85);
    return (
      z +
      smooth(u, 0.68, 0.86) *
        (influence(post) * (0.044 * taper ** 3 - 0.014 * Math.sin(taper * Math.PI)) - influence(hinge) * 0.041 * taper ** 3)
    );
  }
  const corner = (front ? 0.077 : 0.048) * u * u + (front ? 0.178 : 0.134) * u ** 7;
  const depth = front
    ? (gt ? 0.088 : 0.068) * smooth(y, 0.49, 0.84) + 0.046 * (1 - smooth(y, 0.15, 0.34))
    : (gt ? 0.087 : 0.054) * smooth(y, 0.435, 0.76) + 0.046 * (1 - smooth(y, 0.18, 0.36)) - 0.023 * smooth(y, 0.86, 1.02);
  const t = Math.max(0, (Math.abs(z) - f + 0.49) / 0.49);
  return z - Math.sign(z) * (corner + depth) * t ** 1.44;
}
export function hoodRelief(x: number, z: number, gt: boolean) {
  const q = Math.abs(x),
    t = smooth(z, gt ? 0.845 : 1.14, 2.4);
  const ridge = mix(gt ? 0.4 : 0.44, gt ? 0.282 : 0.096, t);
  const raised = 1 - smooth(q, ridge - 0.068, ridge + 0.026);
  const valley = Math.exp(-(((q - ridge - 0.05) / 0.065) ** 2));
  const haunch = Math.exp(-(((q - 0.68) / 0.11) ** 2));
  return (
    smooth(z, gt ? 0.8 : 1.1, gt ? 1.07 : 1.35) *
    (1 - smooth(z, 2.23, 2.37)) *
    ((gt ? 0.037 : 0.021) * raised - 0.015 * valley + 0.03 * haunch)
  );
}
function tube(k: Kit, points: XYZ[], r: number, m: Mat) {
  for (let i = 1; i < points.length; i++) k.rod(points[i - 1], points[i], r, m, r, 6);
}
function finish() {
  const silver = memo(
    'coach:polished',
    () => new T.MeshStandardMaterial({ color: 0xcdd1d6, metalness: 0.78, roughness: 0.2, envMapIntensity: 1.6 }),
  );
  const black = memo(
    'coach:lacquer',
    () => new T.MeshPhysicalMaterial({ color: 0x080c11, roughness: 0.21, metalness: 0.25, clearcoat: 1 }),
  );
  const smoke = memo('coach:smoke', () => new T.MeshPhysicalMaterial({ color: 0x273442, roughness: 0.14, metalness: 0.6, clearcoat: 1 }));
  return { silver, black, smoke };
}
// Slice the polygon at profile breaks so neither wide grilles nor swept lights
// cut through the body at oblique viewing angles.
function fascia(k: Kit, gt: boolean, end: number, side: number) {
  const dir = Math.sign(end);
  const at = (x: number, y: number, h: number): XYZ => [side * x, y, endSweep(x, y, end, Math.abs(end), gt) + dir * h];
  function face(poly: XY[], mat: Mat, h: number) {
    const xs = [...new Set(poly.map((p) => p[0]))].sort((a, b) => a - b);
    const pos: number[] = [],
      indices: number[] = [];
    for (let i = 1; i < xs.length; i++) {
      const a = xs[i - 1],
        b = xs[i],
        mid = (a + b) / 2;
      if (b - a < 0.00001) continue;
      const edges = poly
        .flatMap(([x, y], j) => {
          const [u, v] = poly[(j + 1) % poly.length];
          return x < mid !== u < mid ? [(q: number) => mix(y, v, (q - x) / (u - x))] : [];
        })
        .sort((l, r) => l(mid) - r(mid));
      for (let n = 0; n + 1 < edges.length; n += 2) {
        const count = Math.ceil((b - a) / 0.024);
        const steps = Math.ceil(Math.max(edges[n + 1](a) - edges[n](a), edges[n + 1](b) - edges[n](b)) / 0.032);
        for (let step = 0; step < steps; step++) {
          const start = pos.length / 3;
          for (let j = 0; j <= count; j++) {
            const x = mix(a, b, j / count);
            const lo = edges[n](x),
              hi = edges[n + 1](x);
            pos.push(...at(x, mix(lo, hi, step / steps), h), ...at(x, mix(lo, hi, (step + 1) / steps), h));
            if (j) {
              const v = start + j * 2;
              if (dir * side > 0) indices.push(v - 2, v, v - 1, v - 1, v, v + 1);
              else indices.push(v - 2, v - 1, v, v - 1, v + 1, v);
            }
          }
        }
      }
    }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
    g.setIndex(indices);
    g.computeVertexNormals();
    k.geo(g, mat);
  }
  function line(points: XY[], mat: Mat, r: number, h: number) {
    const path: XYZ[] = [at(...points[0], h)];
    for (let j = 1; j < points.length; j++) {
      const [x, y] = points[j - 1],
        [u, v] = points[j],
        steps = Math.ceil(Math.max(Math.abs(x - u), Math.abs(y - v)) / 0.04);
      for (let n = 1; n <= steps; n++) path.push(at(mix(x, u, n / steps), mix(y, v, n / steps), h));
    }
    tube(k, path, r, mat);
  }
  function ring(x: number, y: number, r: number, m: Mat, h: number, ry = r) {
    const points: XY[] = Array.from({ length: 28 }, (_, i) => [
      x + r * Math.cos((i * Math.PI) / 14),
      y + ry * Math.sin((i * Math.PI) / 14),
    ]);
    face(points, m, h);
  }
  return { face, line, ring, at };
}
function nose(k: Kit, gt: boolean, f: number, s: number) {
  const { face, line, ring } = fascia(k, gt, f, s);
  const { black, silver, smoke } = finish(),
    rubber = VM.cabin('#090b0e'),
    chrome = M.chrome();
  const mouth: XY[] = gt
    ? [
        [0, 0.748],
        [0.345, 0.757],
        [0.49, 0.746],
        [0.536, 0.697],
        [0.457, 0.539],
        [0.378, 0.498],
        [0, 0.488],
      ]
    : [
        [0, 0.721],
        [0.05, 0.724],
        [0.095, 0.752],
        [0.138, 0.759],
        [0.393, 0.758],
        [0.469, 0.743],
        [0.462, 0.697],
        [0.406, 0.551],
        [0.372, 0.533],
        [0, 0.526],
      ];
  face(mouth, rubber, 0.009);
  line(mouth, black, 0.018, 0.011);
  line(mouth, gt ? smoke : silver, gt ? 0.008 : 0.012, 0.02);
  if (gt) {
    for (let row = 0; row < 6; row++) {
      const y = 0.51 + row * 0.041;
      for (let i = 0; i < 10; i++) {
        const x = i * 0.05 + (row % 2) * 0.025;
        if (x + 0.025 > (row === 5 ? 0.425 : Math.min(0.49, 0.38 + row * 0.031))) continue;
        line(
          [
            [x - 0.024, y],
            [x - 0.012, y + 0.019],
            [x + 0.012, y + 0.019],
            [x + 0.024, y],
          ],
          VM.cabin('#303237'),
          0.003,
          0.017,
        );
        line(
          [
            [x - 0.024, y],
            [x - 0.012, y - 0.019],
            [x + 0.012, y - 0.019],
            [x + 0.024, y],
          ],
          black,
          0.003,
          0.017,
        );
      }
    }
  } else {
    for (let i = 0; i < 11; i++) {
      const x = 0.019 + i * 0.041,
        t = x / 0.45,
        y = 0.706 + 0.034 * smooth(x, 0.04, 0.125) - 0.009 * t ** 5;
      const a = x * 0.857,
        b = 0.546 + 0.012 * t ** 7;
      face(
        [
          [a - 0.012, b],
          [a + 0.011, b],
          [x + 0.012, y],
          [x - 0.011, y],
        ],
        smoke,
        0.016,
      );
      line(
        [
          [a - 0.006, b + 0.004],
          [x - 0.006, y],
        ],
        silver,
        0.0038,
        0.021,
      );
    }
  }
  // Headlamp bezel, recessed reflector bowls, projector optics and light guide.
  const housing: XY[] = gt
    ? [
        [0.496, 0.731],
        [0.681, 0.746],
        [0.845, 0.758],
        [0.817, 0.641],
        [0.759, 0.633],
        [0.702, 0.61],
        [0.548, 0.63],
      ]
    : [
        [0.474, 0.741],
        [0.684, 0.758],
        [0.825, 0.777],
        [0.811, 0.621],
        [0.746, 0.633],
        [0.625, 0.611],
        [0.437, 0.602],
      ];
  face(housing, black, 0.011);
  line([...housing, housing[0]], rubber, 0.008, 0.017);
  const optic = housing.map(([x, y]): XY => [0.65 + (x - 0.65) * 0.93, 0.689 + (y - 0.689) * 0.78]);
  face(optic, smoke, 0.02);
  line(optic, silver, 0.004, 0.024);
  const lens = gt ? 0.716 : 0.681;
  for (const x of [lens, lens + 0.069]) {
    ring(x, 0.695, 0.042, chrome, 0.025, 0.039);
    ring(x, 0.695, 0.035, black, 0.028, 0.034);
    ring(x, 0.696, 0.028, smoke, 0.031);
    ring(x - 0.005, 0.701, 0.017, VM.lamp(), 0.033, 0.013);
    ring(x + 0.01, 0.713, 0.007, silver, 0.035, 0.005);
  }
  if (gt) {
    for (let i = 0; i < 3; i++) {
      const x = 0.539 + i * 0.046;
      line(
        [
          [x, 0.715],
          [x + 0.022, 0.655],
        ],
        VM.lamp(),
        0.009,
        0.03,
      );
    }
  } else {
    for (let i = 0; i < 5; i++) {
      const x = 0.489 + i * 0.031;
      face(
        [
          [x, 0.657],
          [x + 0.029, 0.672],
          [x + 0.036, 0.728],
          [x + 0.009, 0.728],
        ],
        i % 2 ? VM.brushed() : silver,
        0.024,
      );
    }
    line(
      [
        [0.454, 0.624],
        [0.64, 0.637],
        [0.754, 0.651],
        [0.808, 0.673],
      ],
      VM.lamp(),
      0.007,
      0.032,
    );
  }
  line(
    [
      [0.794, 0.762],
      [0.807, 0.7],
    ],
    silver,
    0.005,
    0.031,
  );
  // Lower valance and outboard air curtains.
  const intake: XY[] = gt
    ? [
        [0, 0.366],
        [0.352, 0.359],
        [0.443, 0.246],
        [0.392, 0.217],
        [0, 0.21],
      ]
    : [
        [0, 0.371],
        [0.451, 0.378],
        [0.54, 0.407],
        [0.777, 0.45],
        [0.807, 0.43],
        [0.852, 0.262],
        [0.785, 0.285],
        [0.518, 0.232],
        [0.415, 0.218],
        [0, 0.219],
      ];
  face(intake, rubber, 0.009);
  line(intake, black, 0.009, 0.015);
  for (let i = 0; i < 4; i++) {
    const y = 0.239 + 0.032 * i;
    line(
      [
        [0, y],
        [gt ? 0.403 - i * 0.018 : 0.448, y + 0.005],
      ],
      VM.cabin('#41454b'),
      0.005,
      0.016,
    );
  }
  for (let j = 1; j < 9; j++)
    line(
      [
        [j * 0.042, 0.233],
        [j * 0.042, 0.351],
      ],
      black,
      0.005,
      0.018,
    );
  if (gt) {
    face(
      [
        [0.488, 0.379],
        [0.762, 0.467],
        [0.83, 0.244],
        [0.534, 0.243],
      ],
      black,
      0.012,
    );
    line(
      [
        [0.548, 0.382],
        [0.749, 0.427],
        [0.783, 0.351],
      ],
      smoke,
      0.014,
      0.024,
    );
    line(
      [
        [0.545, 0.371],
        [0.728, 0.412],
      ],
      VM.lamp(),
      0.01,
      0.026,
    );
    line(
      [
        [0.532, 0.34],
        [0.731, 0.377],
      ],
      VM.amber(),
      0.007,
      0.027,
    );
  } else {
    face(
      [
        [0.47, 0.259],
        [0.579, 0.349],
        [0.764, 0.397],
        [0.78, 0.346],
        [0.551, 0.298],
      ],
      smoke,
      0.018,
    );
    line(
      [
        [0.516, 0.296],
        [0.59, 0.338],
        [0.757, 0.377],
      ],
      silver,
      0.015,
      0.021,
    );
    for (let i = 0; i < 9; i++) {
      const x = 0.571 + i * 0.021;
      line(
        [
          [x, 0.332 + (x - 0.571) * 0.227],
          [x + 0.016, 0.336 + (x - 0.571) * 0.227],
        ],
        VM.lamp(),
        0.009,
        0.028,
      );
    }
    line(
      [
        [0, 0.209],
        [0.433, 0.212],
        [0.78, 0.274],
      ],
      silver,
      0.006,
      0.018,
    );
  }
  face(
    [
      [0, 0.158],
      [0.757, 0.158],
      [0.838, 0.214],
      [0.564, 0.189],
      [0, 0.193],
    ],
    black,
    0.012,
  );
  line(
    [
      [0, 0.162],
      [0.706, 0.164],
      [0.843, 0.207],
    ],
    gt ? smoke : black,
    0.011,
    0.019,
  );
  for (const x of [0.344, 0.78]) ring(x, 0.478, 0.008, smoke, 0.007);
  // Solid returns at the outer edges of the lower bumper.
  for (let j = 0; j < 4; j++)
    line(
      [
        [0, 0.166],
        [0.702, 0.17],
        [0.818, 0.2],
      ],
      black,
      0.008,
      0.014 - j * 0.012,
    );
  if (gt)
    line(
      [
        [0.76, 0.461],
        [0.828, 0.25],
      ],
      black,
      0.009,
      0.01,
    );
  else
    line(
      [
        [0.779, 0.44],
        [0.841, 0.268],
      ],
      black,
      0.01,
      0.009,
    );
  if (s === 1) {
    const badge = fascia(k, gt, f, 1);
    if (!gt) {
      badge.ring(0, 0.785, 0.046, chrome, 0.018, 0.041);
      badge.ring(0, 0.785, 0.039, black, 0.02, 0.035);
      badge.face(
        [
          [-0.032, 0.796],
          [-0.025, 0.808],
          [-0.007, 0.812],
          [0.007, 0.801],
          [0.013, 0.786],
          [0.033, 0.779],
          [0.017, 0.768],
          [0.016, 0.774],
          [-0.019, 0.774],
          [-0.027, 0.781],
          [-0.014, 0.785],
        ],
        silver,
        0.024,
      );
      badge.ring(0.001, 0.79, 0.005, black, 0.026);
    } else {
      // Silhouette in relief on the honeycomb grille.
      badge.face(
        [
          [0.125, 0.63],
          [0.101, 0.65],
          [0.074, 0.65],
          [0.044, 0.662],
          [0.006, 0.655],
          [-0.031, 0.667],
          [-0.06, 0.689],
          [-0.079, 0.684],
          [-0.091, 0.692],
          [-0.09, 0.677],
          [-0.115, 0.662],
          [-0.106, 0.651],
          [-0.082, 0.658],
          [-0.061, 0.633],
          [-0.036, 0.617],
          [-0.001, 0.609],
          [0.048, 0.619],
          [0.067, 0.609],
          [0.064, 0.638],
          [0.099, 0.642],
        ],
        silver,
        0.029,
      );
      for (const p of [
        [
          [-0.029, 0.622],
          [-0.073, 0.618],
          [-0.099, 0.59],
        ],
        [
          [-0.019, 0.619],
          [-0.043, 0.59],
          [-0.082, 0.579],
        ],
        [
          [0.04, 0.625],
          [0.074, 0.594],
          [0.105, 0.584],
        ],
        [
          [0.06, 0.623],
          [0.095, 0.619],
          [0.131, 0.597],
        ],
      ] as XY[][])
        badge.line(p, silver, 0.005, 0.03);
    }
  }
}
function tail(k: Kit, gt: boolean, f: number, s: number, body: BodyGeo) {
  const { face, line, ring } = fascia(k, gt, -f, s);
  const { black, silver, smoke } = finish(),
    red = VM.cabin('#650919'),
    led = VM.tail();
  const outline: XY[] = gt
    ? [
        [0, 0.961],
        [0.73, 0.963],
        [0.815, 0.923],
        [0.81, 0.711],
        [0.39, 0.678],
        [0, 0.68],
      ]
    : [
        [0.306, 0.844],
        [0.527, 0.873],
        [0.83, 0.904],
        [0.853, 0.784],
        [0.755, 0.738],
        [0.487, 0.754],
        [0.357, 0.785],
      ];
  face(outline, gt ? black : red, 0.012);
  line(outline, black, 0.008, 0.015);
  if (gt) {
    for (let j = 0; j < 3; j++) {
      const x = 0.428 + 0.121 * j;
      const path: XY[] = [
        [x, 0.73],
        [x + 0.029, 0.816],
        [x + 0.021, 0.913],
        [x + 0.107, 0.926],
        [x + 0.111, 0.813],
        [x + 0.081, 0.741],
      ];
      face(path, red, 0.022);
      line([...path, path[0]], red, 0.012, 0.028);
      line(
        [
          [x + 0.026, 0.75],
          [x + 0.053, 0.814],
          [x + 0.044, 0.901],
          [x + 0.085, 0.905],
          [x + 0.087, 0.818],
          [x + 0.065, 0.755],
          [x + 0.026, 0.75],
        ],
        led,
        0.012,
        0.041,
      );
    }
    line(
      [
        [0, 0.959],
        [0.675, 0.962],
        [0.79, 0.943],
      ],
      smoke,
      0.007,
      0.019,
    );
    face(
      [
        [0, 0.648],
        [0.294, 0.648],
        [0.337, 0.5],
        [0.25, 0.48],
        [0, 0.48],
      ],
      smoke,
      0.006,
    );
    line(
      [
        [0, 0.648],
        [0.298, 0.648],
        [0.334, 0.498],
      ],
      black,
      0.007,
      0.011,
    );
    if (s === 1) {
      ring(0, 0.817, 0.099, smoke, 0.021);
      ring(0, 0.817, 0.088, black, 0.024);
      const { line } = fascia(k, gt, -f, -1);
      line(
        [
          [-0.015, 0.846],
          [-0.057, 0.846],
          [-0.067, 0.833],
          [-0.067, 0.798],
          [-0.052, 0.788],
          [-0.014, 0.788],
          [-0.014, 0.813],
          [-0.035, 0.813],
        ],
        silver,
        0.006,
        0.031,
      );
      line(
        [
          [0.003, 0.846],
          [0.065, 0.846],
        ],
        silver,
        0.006,
        0.031,
      );
      line(
        [
          [0.034, 0.845],
          [0.034, 0.788],
        ],
        silver,
        0.006,
        0.031,
      );
    }
  } else {
    line(
      [
        [0, 0.864],
        [0.305, 0.864],
        [0.566, 0.881],
        [0.827, 0.911],
      ],
      silver,
      0.011,
      0.018,
    );
    face(
      [
        [0.364, 0.828],
        [0.758, 0.855],
        [0.775, 0.788],
        [0.493, 0.781],
        [0.41, 0.8],
      ],
      smoke,
      0.022,
    );
    line(
      [
        [0.336, 0.835],
        [0.581, 0.858],
        [0.823, 0.88],
        [0.824, 0.804],
        [0.751, 0.758],
        [0.5, 0.771],
        [0.413, 0.789],
      ],
      led,
      0.012,
      0.027,
    );
    line(
      [
        [0.488, 0.805],
        [0.688, 0.811],
        [0.773, 0.844],
      ],
      VM.reverseUnit(),
      0.008,
      0.026,
    );
    line(
      [
        [0.677, 0.874],
        [0.738, 0.794],
        [0.824, 0.805],
      ],
      led,
      0.007,
      0.029,
    );
    line(
      [
        [0.516, 0.87],
        [0.501, 0.75],
        [0.469, 0.545],
        [0.39, 0.51],
        [0, 0.509],
      ],
      VM.cabin('#37383d'),
      0.003,
      0.019,
    );
    face(
      [
        [0, 0.715],
        [0.317, 0.713],
        [0.284, 0.56],
        [0, 0.56],
      ],
      smoke,
      0.009,
    );
    line(
      [
        [0, 0.715],
        [0.31, 0.715],
        [0.29, 0.683],
      ],
      black,
      0.012,
      0.016,
    );
    if (s === 1) {
      // Spaced chrome lettering follows the boot curvature, including the caron.
      const letters: XY[][] = [
        [
          [0.9, 1],
          [0.1, 1],
          [0, 0.8],
          [0.12, 0.57],
          [0.88, 0.43],
          [1, 0.18],
          [0.9, 0],
          [0, 0],
        ],
        [
          [0, 0],
          [0, 1],
          [0, 0.44],
          [1, 1],
          [0.14, 0.5],
          [1, 0],
        ],
        [
          [0.19, 0],
          [0, 0.18],
          [0, 0.82],
          [0.19, 1],
          [0.81, 1],
          [1, 0.82],
          [1, 0.18],
          [0.81, 0],
          [0.19, 0],
        ],
        [
          [0, 0],
          [0, 1],
          [0.7, 1],
          [1, 0.78],
          [1, 0.22],
          [0.7, 0],
          [0, 0],
        ],
        [
          [0, 0],
          [0.5, 1],
          [1, 0],
          [0.8, 0.36],
          [0.2, 0.36],
        ],
      ];
      letters.forEach((path, i) =>
        line(
          path.map(([x, y]): XY => [(2 - i) * 0.11 + (0.5 - x) * 0.049, 0.916 + y * 0.043]),
          silver,
          0.004,
          0.016,
        ),
      );
      line(
        [
          [0.238, 0.972],
          [0.22, 0.965],
          [0.202, 0.972],
        ],
        silver,
        0.0035,
        0.016,
      );
    }
  }
  // Continuous tail lens wraps from the rear face around the corner.
  if (!gt) {
    const point = (i: number, t: number): XYZ => {
      const v = i / 18,
        z = -f + (0.49 * Math.max(0, v - 0.17)) / 0.83;
      const y = mix(0.758, 0.914, v ** 1.38) + t * mix(0.146, 0.009, v);
      const x = body.sideX(z, y);
      const w = mix(0.797, x, Math.min(1, v / 0.17));
      return [s * (w + 0.009 * Math.min(1, v / 0.17)), y, endSweep(w, y, z, f, gt) - 0.014 * (1 - v)];
    };
    const points: number[] = [],
      indices: number[] = [];
    for (let i = 0; i <= 18; i++) {
      for (let j = 0; j <= 4; j++) {
        points.push(...point(i, j / 4));
        if (i && j) {
          const n = i * 5 + j;
          if (s > 0) indices.push(n - 6, n - 5, n, n - 6, n, n - 1);
          else indices.push(n - 6, n, n - 5, n - 6, n - 1, n);
        }
      }
    }
    const surface = new T.BufferGeometry();
    surface.setAttribute('position', new T.Float32BufferAttribute(points, 3));
    surface.setIndex(indices);
    surface.computeVertexNormals();
    k.geo(surface, red);
    for (const t of [0.13, 0.77, 0.98]) {
      const path = Array.from({ length: 19 }, (_, i) => point(i, t));
      tube(k, path, t === 0.98 ? 0.005 : 0.009, t === 0.98 ? black : led);
    }
  }
  face(
    [
      [0, 0.197],
      [0.823, 0.198],
      [0.822, 0.3],
      [0.734, 0.383],
      [0.507, 0.366],
      [0.421, 0.325],
      [0, 0.32],
    ],
    black,
    0.015,
  );
  line(
    [
      [0.521, 0.411],
      [0.761, 0.43],
    ],
    red,
    0.017,
    0.012,
  );
  line(
    [
      [0.538, 0.415],
      [0.752, 0.433],
    ],
    led,
    0.006,
    0.02,
  );
  if (gt) {
    for (const x of [0.522, 0.639]) {
      const p = fascia(k, gt, -f, s).at(x, 0.286, 0.026);
      k.rod([p[0], p[1], p[2] + 0.064], p, 0.053, silver, 0.052, 32);
      k.rod(p, [p[0], p[1], p[2] - 0.004], 0.044, black, 0.044, 32);
    }
    for (const x of [0.15, 0.3, 0.436]) k.rbox(0.017, 0.107, 0.165, 0.006, smoke, s * x, 0.178, -f + 0.094);
    line(
      [
        [0, 0.274],
        [0.138, 0.274],
      ],
      VM.reverseUnit(),
      0.018,
      0.023,
    );
  } else {
    line(
      [
        [0, 0.32],
        [0.418, 0.325],
        [0.517, 0.366],
        [0.746, 0.38],
      ],
      silver,
      0.007,
      0.022,
    );
    line(
      [
        [0.466, 0.276],
        [0.507, 0.321],
        [0.748, 0.339],
        [0.715, 0.264],
        [0.489, 0.258],
        [0.466, 0.276],
      ],
      silver,
      0.008,
      0.023,
    );
  }
}
export function fascias(k: Kit, gt: boolean, f: number, paint: Mat, body: BodyGeo) {
  for (const s of [-1, 1]) {
    nose(k, gt, f, s);
    tail(k, gt, f, s, body);
    const bonnet = (x: number, z: number): XYZ => [
      s * x,
      body.topAt(z) - 0.034 * (x / 0.787) ** 2 + hoodRelief(x, z, gt) * (1 - (x / 0.787) ** 8) + 0.003,
      endSweep(x, body.topAt(z), z, f, gt),
    ];
    const seam: XYZ[] = [];
    for (let j = 0; j <= 26; j++) {
      const t = j / 26;
      seam.push(bonnet(mix(gt ? 0.663 : 0.717, gt ? 0.51 : 0.474, t ** 1.65), mix(gt ? 0.865 : 1.162, f - 0.016, t)));
    }
    tube(k, seam, 0.0035, VM.cabin('#262c32'));
    if (gt) {
      for (let j = 0; j < 6; j++) {
        const z = 1.436 + 0.041 * j;
        const p = bonnet(0.437, z);
        k.rbox(0.165 - 0.009 * j, 0.013, 0.046, 0.006, VM.trim(), p[0], p[1] + 0.004, p[2]).rotation.x = 0.09;
        k.rbox(0.148 - 0.009 * j, 0.008, 0.012, 0.003, finish().smoke, p[0], p[1] + 0.017, p[2]).rotation.x = 0.26;
      }
      k.rbox(0.102, 0.055, 0.21, 0.016, VM.trim(), s * 0.546, 1.005, -2.215);
    }
  }
  if (gt) k.rbox(1.583, 0.035, 0.151, 0.017, paint, 0, 1.056, -2.228).rotation.x = 0.13;
}
export function quarterGlass(z: number, gt: boolean) {
  const end = gt ? -1.225 : -1.57,
    span = gt ? 0.37 : 0.26;
  return 0.105 + 0.895 * (1 - (1 - T.MathUtils.clamp((z - end) / span, 0, 1)) ** 1.45);
}
function windowEdge(body: BodyGeo, gt: boolean, z: number, top: boolean, s: number): XYZ {
  const base = body.beltAt(z),
    height = body.topAt(z) - base;
  const rail = height - Math.min(0.034, height * 0.3) - Math.min(0.047, height * 0.45);
  const y = base + (top ? rail * quarterGlass(z, gt) : 0);
  return [s * (body.sideX(z, y) + 0.003), y, z];
}
export function sideWindow(k: Kit, body: BodyGeo, gt: boolean, s: number, start: number, end: number) {
  const { silver, black } = finish();
  for (const top of [false, true]) {
    const path = Array.from({ length: 29 }, (_, i) => windowEdge(body, gt, mix(start, end, i / 28), top, s));
    tube(k, path, 0.013, black);
    if (!gt)
      tube(
        k,
        path.map(([x, y, z]): XYZ => [x + s * 0.01, y + (top ? 0.004 : -0.004), z]),
        0.006,
        silver,
      );
  }
  for (const z of [start, end]) {
    const top = windowEdge(body, gt, z, true, s),
      low = windowEdge(body, gt, z, false, s);
    tube(k, [top, low], 0.012, black);
  }
}
export function sideTrim(k: Kit, gt: boolean, body: BodyGeo, door: [number, number], zf: number, zr: number, r: number, paint: Mat) {
  const { silver, black } = finish();
  for (const s of [-1, 1] as const) {
    if (s < 0) sideWindow(k, body, gt, s, gt ? -0.59 : -0.066, gt ? 0.705 : 1.03);
    sideWindow(k, body, gt, s, gt ? -1.225 : -1.57, gt ? -0.655 : -0.16);
    for (const z of gt ? [-0.625] : [-0.113, -1.156]) {
      const a = windowEdge(body, gt, z, false, s),
        b = windowEdge(body, gt, z, true, s);
      const cover = k.box(
        0.026,
        Math.hypot(a[0] - b[0], a[1] - b[1]),
        gt ? 0.067 : z < -0.5 ? 0.076 : 0.105,
        black,
        (a[0] + b[0]) / 2,
        0,
        z,
      );
      cover.position.y = (a[1] + b[1]) / 2;
      cover.rotation.z = s * Math.atan2(Math.abs(a[0] - b[0]), b[1] - a[1]);
    }
    for (const z of door) k.geo(body.seam(z, [s], 0.202), VM.cabin('#323338'));
    if (!gt) {
      const path = Array.from({ length: 25 }, (_, i): XYZ => {
        const t = i / 24;
        const y = mix(body.beltAt(-1.15), 0.438, t);
        const z = -1.15 + 0.194 * t ** 1.8;
        return [s * (body.sideX(z, y) + 0.004), y, z];
      });
      tube(k, path, 0.0034, VM.cabin('#3b3e44'));
    }
    if (s === (gt ? 1 : -1)) {
      const points = Array.from({ length: 33 }, (_, i): XYZ => {
        const a = (i * Math.PI) / 16;
        const round = (x: number) => Math.sign(x) * Math.abs(x) ** (gt ? 1 : 0.42);
        const y = 0.806 + 0.071 * round(Math.sin(a)),
          z = -1.554 + 0.095 * round(Math.cos(a));
        return [s * (body.sideX(z, y) + 0.004), y, z];
      });
      tube(k, points, 0.0026, VM.cabin('#383c42'));
    }
    const shut: XYZ[] = [];
    for (let j = 0; j < 12; j++) {
      const z = mix(gt ? 0.86 : 1.165, gt ? 2.2 : 2.195, j / 11);
      const y = body.beltAt(z) - 0.018;
      const x = body.sideX(z, y);
      shut.push([s * (x + 0.002), y, endSweep(x, y, z, gt ? 2.369 : 2.4095, gt)]);
    }
    tube(k, shut, 0.0028, VM.cabin('#33353a'));
    for (const z of gt ? [-0.47] : [0.045, -0.981])
      if (s < 0 || z < door[0]) {
        const y = body.beltAt(z) - 0.093;
        k.rbox(0.034, 0.033, 0.16, 0.014, paint, s * body.sideX(z, y), y - 0.014, z);
      }
    const sill: XYZ[] = [];
    for (let i = 0; i <= 22; i++) {
      const z = mix(zr + 0.405, zf - 0.405, i / 22);
      sill.push([s * (body.sideX(z, 0.21) + 0.009), 0.211, z]);
    }
    tube(k, sill, 0.018, gt ? black : silver);
    for (const z of [zf, zr]) {
      const lip: XYZ[] = [];
      for (let i = 0; i <= 34; i++) {
        const a = (Math.PI * i) / 34,
          y = Math.sin(a) * (r + (gt ? 0.042 : 0.039)) + r,
          dz = Math.cos(a) * (r + (gt ? 0.042 : 0.039));
        lip.push([s * (body.sideX(z + dz, y) + 0.001), y, z + dz]);
      }
      tube(k, lip, 0.012, paint);
    }
    if (gt) {
      const x = s * (body.sideX(0.917, 0.742) + 0.012);
      const glyphs: XY[][] = [
        [
          [0.939, 0.777],
          [0.977, 0.777],
          [0.977, 0.751],
          [0.939, 0.751],
          [0.939, 0.716],
          [0.977, 0.716],
        ],
        [
          [0.909, 0.716],
          [0.87, 0.716],
          [0.87, 0.777],
          [0.909, 0.777],
          [0.909, 0.716],
        ],
      ];
      for (const glyph of glyphs)
        tube(
          k,
          glyph.map(([z, y]): XYZ => [x, y, 0.923 + s * (z - 0.923)]),
          0.005,
          silver,
        );
      k.box(0.009, 0.01, 0.012, VM.cabin('#ad1315'), x, 0.718, 0.923);
    }
    // Thin rubber seal across the bottom of the windscreen.
    const windZ = gt ? 0.785 : 1.114;
    tube(
      k,
      Array.from({ length: 12 }, (_, i): XYZ => [s * i * 0.061, body.topAt(windZ) - 0.034 * (i / 11) ** 2 + 0.002, windZ]),
      0.009,
      black,
    );
  }
}
