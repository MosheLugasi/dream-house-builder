// Original close-range geometry authored in metres. This module runs at build time only.
import * as T from 'three';
function surface(name, color, roughness, metalness = 0, extra = {}) {
  const m = new T.MeshPhysicalMaterial({ color, roughness, metalness, ...extra });
  m.userData.roadFinish = name;
  return m;
}
const satin = surface('satin', 0xb6bcc4, 0.27, 0.78);
const chrome = surface('bright', 0xd4dae2, 0.135, 0.94);
const piano = surface('piano', 0x090e16, 0.17, 0.27, { clearcoat: 1 });
const rubber = surface('softTouch', 0x13171a, 0.79);
const hide = surface('hide', 0x25262b, 0.48);
const seat = surface('upholstery', 0x32333a, 0.55);
const grille = surface('vent', 0x070a0e, 0.72);
const thread = surface('thread', 0x9a9b9f, 0.62);
const red = surface('red', 0xbd2520, 0.36);
const glow = surface('ice', 0x88d9fa, 0.32);
const jade = surface('jade', 0x87e8bc, 0.32);
const smoked = surface('optic', 0x9aaec2, 0.075, 0.06, { transparent: true, opacity: 0.21, clearcoat: 1, depthWrite: false });
const V = (...a) => new T.Vector3(...a);
const TAU = 2 * Math.PI;
function curve(k, pts, r, mat, steps = 24) {
  const path = new T.CatmullRomCurve3(pts.map((p) => V(...p)));
  k.geo(new T.TubeGeometry(path, steps, r, 6, false), mat);
}
function ring(k, x, y, z, r, t, m, arc = TAU, start = 0) {
  const g = new T.TorusGeometry(r, t, 8, Math.max(8, Math.round((52 * arc) / TAU)), arc).rotateZ(start);
  k.geo(g, m, x, y, z);
}
function oval(k, x, y, z, rx, ry, rz, m) {
  return k.geo(new T.SphereGeometry(1, 26, 16).scale(rx, ry, rz), m, x, y, z);
}
function disk(k, x, y, z, r, depth, m) {
  k.rod([x, y, z], [x, y, z - depth], r, m, r, 40);
}
// Closed padded sections with varying width, bolster depth and rake.
function cushion(k, sections, m, stitch) {
  const vertices = [],
    indices = [],
    uv = [];
  const N = 40;
  const tracks = sections[0].map((_, i) => new T.SplineCurve(sections.map((s, j) => new T.Vector2(j, s[i]))));
  const n = sections.length * 3;
  for (let j = 0; j <= n; j++) {
    const [x, y, z, a, b, bolster] = tracks.map((c) => c.getPoint(j / n).y);
    for (let i = 0; i <= N; i++) {
      const angle = (TAU * i) / N,
        round = (t) => Math.sign(t) * Math.abs(t) ** 0.58,
        u = round(Math.cos(angle)),
        v = round(Math.sin(angle));
      vertices.push(x + a * u, y, z + b * v + bolster * Math.max(0, v) * Math.exp(-(((Math.abs(u) - 0.78) / 0.175) ** 2)));
      uv.push(i / N, j / n);
      if (i && j) {
        const p = j * (N + 1) + i;
        indices.push(p - N - 2, p - 1, p, p - N - 2, p, p - N - 1);
      }
    }
  }
  // Trace the piping directly on the two outer bolster ridges.
  for (const column of [5, 15]) {
    const points = [];
    for (let row = 4; row < n - 2; row++) {
      const i = 3 * (row * (N + 1) + column);
      points.push([vertices[i], vertices[i + 1], vertices[i + 2] + 0.001]);
    }
    curve(k, points, 0.0016, stitch, 36);
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
  g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  g.setIndex(indices);
  g.computeVertexNormals();
  k.geo(g, m);
}
function seatRow(k, gt, x, y, z, front) {
  const w = front ? 0.237 : gt ? 0.226 : 0.25,
    h = front ? 0.555 : 0.466;
  const acc = gt ? red : thread;
  k.rbox(2 * w, 0.154, 0.477, 0.062, seat, x, y - 0.148, z + 0.057, 3);
  k.rbox(2 * w - 0.03, 0.116, 0.442, 0.04, rubber, x, y - 0.241, z + 0.042);
  cushion(
    k,
    [
      [x, y - 0.085, z - 0.175, 0.02, 0.016, 0],
      [x, y - 0.062, z - 0.169, w * 0.92, 0.076, 0.03],
      [x, y + 0.07, z - 0.178, w, 0.077, 0.068],
      [x, y + 0.23, z - 0.221, w * 0.925, 0.067, gt ? 0.087 : 0.047],
      [x, y + h - 0.135, z - 0.25, w * 0.99, 0.069, 0.052],
      [x, y + h - 0.045, z - 0.268, w * 0.77, 0.058, 0.018],
      [x, y + h, z - 0.269, w * 0.55, 0.037, 0],
      [x, y + h + 0.006, z - 0.27, 0.004, 0.002, 0],
    ],
    seat,
    acc,
  );
  for (const s of [-1, 1]) {
    const xx = x + s * w * 0.855;
    oval(k, xx, y - 0.026, z + 0.055, 0.046, 0.061, 0.219, hide).rotation.x = 0.08;
    curve(
      k,
      [
        [xx, y + 0.011, z + 0.216],
        [xx, y + 0.035, z + 0.066],
        [xx, y + 0.028, z - 0.043],
      ],
      0.0016,
      acc,
    );
    k.rod([x + s * 0.065, y + h - 0.022, z - 0.27], [x + s * 0.065, y + h + 0.1, z - 0.286], 0.008, chrome, 0.008, 12);
    if (front) {
      k.rbox(0.038, 0.063, 0.071, 0.013, rubber, x - s * 0.251, y - 0.017, z - 0.028);
      k.rbox(0.026, 0.009, 0.05, 0.003, red, x - s * 0.251, y + 0.046, z - 0.028);
    }
  }
  for (let j = 0; j < 5; j++) {
    const Y = y + 0.065 + j * 0.061;
    curve(
      k,
      [
        [x - 0.123, Y, z - 0.093 - j * 0.015],
        [x, Y - 0.006, z - 0.093 - j * 0.014],
        [x + 0.123, Y, z - 0.093 - j * 0.015],
      ],
      0.002,
      rubber,
      12,
    );
    k.rbox(0.285, 0.008, 0.005, 0.002, hide, x, y + 0.004, z + 0.033 + j * 0.045);
  }
  k.rbox(front ? 0.273 : 0.249, front ? 0.174 : 0.148, 0.139, 0.063, seat, x, y + h + 0.033, z - 0.269, 4).rotation.x = -0.119;
}
export function doorPad(k, s, z, length, gt) {
  const light = gt ? glow : jade;
  k.rbox(0.07, 0.59, length, 0.032, hide, s * 0.814, 0.289, z);
  k.rbox(0.054, 0.184, length * 0.89, 0.021, rubber, s * 0.783, 0.613, z);
  curve(
    k,
    [
      [s * 0.752, 0.761, z - length * 0.41],
      [s * 0.746, 0.759, z],
      [s * 0.748, 0.771, z + length * 0.33],
      [s * 0.765, 0.809, z + length * 0.43],
    ],
    0.009,
    satin,
  );
  curve(
    k,
    [
      [s * 0.75, 0.742, z - length * 0.395],
      [s * 0.747, 0.742, z],
      [s * 0.746, 0.756, z + length * 0.35],
    ],
    0.0019,
    light,
  );
  k.rbox(0.094, 0.059, length * 0.63, 0.026, seat, s * 0.743, 0.57, z);
  k.rbox(0.018, 0.033, 0.138, 0.008, chrome, s * 0.739, 0.691, z + 0.135);
  for (let i = 0; i < 4; i++) k.rbox(0.037, 0.007, 0.025, 0.003, piano, s * 0.731, 0.63, z + 0.038 * i);
  k.geo(new T.CylinderGeometry(0.079, 0.079, 0.023, 40).rotateZ(Math.PI / 2), grille, s * 0.767, 0.419, z + length * 0.307);
  k.geo(new T.TorusGeometry(0.079, 0.003, 7, 38).rotateY(Math.PI / 2), satin, s * 0.754, 0.419, z + length * 0.307);
}
function dial(k, x, y, z, r) {
  disk(k, x, y, z, r, 0.029, piano);
  ring(k, x, y, z - 0.023, r, 0.003, satin);
  disk(k, x, y, z - 0.029, r * 0.81, 0.003, rubber);
  k.box(0.002, 0.006, 0.001, glow, x, y + r * 0.42, z - 0.033);
  for (let j = 0; j < 20; j++) {
    const a = (TAU * j) / 20;
    k.box(0.0018, 0.002, 0.009, satin, x + r * Math.cos(a), y + r * Math.sin(a) - 0.001, z - 0.012).rotation.z = a;
  }
}
function vent(k, gt, x, y, z) {
  if (gt) {
    disk(k, x, y, z, 0.042, 0.009, grille);
    ring(k, x, y, z - 0.01, 0.042, 0.004, chrome);
    ring(k, x, y, z - 0.013, 0.036, 0.003, hide);
    for (let i = -3; i <= 3; i++) {
      const w = Math.sqrt(0.035 ** 2 - (i * 0.009) ** 2);
      k.box(2 * w, 0.004, 0.009, hide, x, y + i * 0.009, z - 0.015).rotation.x = 0.31;
    }
    k.rbox(0.036, 0.008, 0.012, 0.003, satin, x, y - 0.004, z - 0.021);
  } else {
    k.rbox(0.128, 0.063, 0.021, 0.009, satin, x, y - 0.032, z);
    k.rbox(0.122, 0.057, 0.019, 0.008, grille, x, y - 0.029, z - 0.007);
    for (let j = -2; j <= 2; j++) k.box(0.119, 0.003, 0.011, hide, x, y + 0.01 * j, z - 0.019);
    k.rbox(0.016, 0.012, 0.014, 0.003, satin, x, y - 0.006, z - 0.025);
  }
}
function dash(k, gt, z, y) {
  const light = gt ? glow : jade;
  k.box(1.48, 0.031, 2.35, rubber, 0, 0.179, -0.17);
  k.box(1.52, 0.652, 0.051, rubber, 0, 0.201, z + 0.905);
  k.rbox(1.562, 0.095, 0.392, 0.031, rubber, 0, gt ? 0.833 : 0.842, z + 1.025);
  for (const s of [-1, 1]) {
    k.rbox(0.412, 0.008, 0.049, 0.004, grille, s * 0.437, gt ? 0.927 : 0.937, z + 0.993);
    for (let j = 0; j < 3; j++) k.box(0.391, 0.004, 0.004, hide, s * 0.437, gt ? 0.935 : 0.945, z + 0.979 + j * 0.012);
  }
  k.rbox(1.594, 0.279, 0.366, 0.069, hide, 0, y + 0.112, z + 0.835, 4);
  k.rbox(1.551, 0.098, 0.371, 0.042, rubber, 0, y + 0.326, z + 0.807, 4);
  const line = [
    [-0.748, y + 0.31, z + 0.637],
    [-0.514, y + 0.304, z + 0.625],
    [-0.226, y + 0.315, z + 0.611],
    [0, y + 0.32, z + 0.604],
    [0.166, y + 0.314, z + 0.611],
    [0.684, y + 0.314, z + 0.64],
  ];
  curve(k, line, 0.006, satin);
  curve(
    k,
    line.map(([a, b, c]) => [a, b - 0.013, c]),
    0.0023,
    light,
  );
  k.rbox(0.641, 0.109, 0.049, 0.018, gt ? satin : piano, -0.446, y + 0.312, z + 0.639, 3);
  if (!gt) {
    for (let j = 0; j < 5; j++) k.box(0.436, 0.002, 0.004, hide, -0.391, y + 0.353 + j * 0.009, z + 0.613);
  }
  for (const x of gt ? [-0.704, -0.1, 0, 0.1, 0.699] : [-0.698, -0.075, 0.075, 0.699]) vent(k, gt, x, y + 0.369, z + 0.608);
  // Stitched instrument hood with a distinct twin cowl on the fastback.
  k.rbox(0.436, 0.19, 0.172, 0.049, grille, 0.39, y + 0.249, z + 0.662, 3);
  const cowl = gt
    ? [
        [0.173, 0.401],
        [0.215, 0.444],
        [0.298, 0.461],
        [0.391, 0.442],
        [0.48, 0.461],
        [0.565, 0.441],
        [0.608, 0.396],
      ]
    : [
        [0.174, 0.378],
        [0.201, 0.438],
        [0.274, 0.454],
        [0.505, 0.454],
        [0.579, 0.438],
        [0.606, 0.378],
      ];
  curve(
    k,
    cowl.map(([x, h]) => [x, y + h, z + 0.582]),
    0.015,
    hide,
  );
  curve(
    k,
    cowl.map(([x, h]) => [x, y + h + 0.003, z + 0.567]),
    0.0017,
    thread,
  );
  k.rbox(0.354, 0.144, 0.045, 0.016, gt ? satin : piano, 0.39, y + 0.274, z + 0.595);
  k.rbox(0.344, 0.135, 0.038, 0.014, grille, 0.39, y + 0.279, z + 0.59);
  k.rod([0.39, y + 0.249, z + 0.43], [0.39, y + 0.184, z + 0.719], 0.036, rubber, 0.053, 32);
  for (const s of [-1, 1]) {
    k.rod([0.39 + s * 0.041, y + 0.266, z + 0.532], [0.39 + s * 0.185, y + 0.302, z + 0.526], 0.008, rubber, 0.012, 16);
    k.rod([0.39 + s * 0.145, y + 0.292, z + 0.527], [0.39 + s * 0.189, y + 0.303, z + 0.524], 0.014, hide, 0.014, 20);
    k.rbox(0.022, 0.009, 0.005, 0.002, thread, 0.39 + s * 0.167, y + 0.294, z + 0.509);
  }
  // Centre stack, display bezel, individual switches and tactile climate controls.
  k.rbox(0.292, 0.259, 0.149, 0.025, gt ? hide : piano, 0, y + 0.089, z + 0.606, 3);
  k.rbox(0.247, 0.146, 0.024, 0.012, satin, 0, y + 0.185, z + 0.542);
  k.rbox(0.241, 0.14, 0.02, 0.01, grille, 0, y + 0.188, z + 0.537);
  for (const x of [-0.091, 0, 0.091]) dial(k, x, y + 0.147, z + 0.536, 0.021);
  for (const x of [-0.047, 0.047])
    for (const j of [0, 1, 2]) {
      k.rbox(0.042, 0.012, 0.012, 0.003, piano, x, y + 0.119 + j * 0.021, z + 0.532);
      k.box(0.014, 0.002, 0.001, j === 2 ? light : thread, x, y + 0.124 + j * 0.021, z + 0.525);
    }
  for (let i = -2; i <= 2; i++) {
    const x = i * 0.038;
    if (gt) k.rod([x, y + 0.083, z + 0.537], [x, y + 0.099, z + 0.508], 0.004, satin, 0.008, 12);
    else k.rbox(0.033, 0.019, 0.018, 0.004, rubber, x, y + 0.084, z + 0.526);
  }
  disk(k, 0.154, y + 0.207, z + 0.599, 0.018, 0.018, chrome);
  disk(k, 0.154, y + 0.207, z + 0.581, 0.014, 0.004, gt ? red : piano);
  k.rbox(0.256, 0.245, 1.018, 0.04, rubber, 0, y - 0.219, z + 0.163);
  k.rbox(0.214, 0.023, 0.282, 0.009, satin, 0, y + 0.025, z + 0.293);
  k.rbox(0.204, 0.021, 0.271, 0.009, piano, 0, y + 0.038, z + 0.293);
  k.rbox(0.128, 0.028, 0.181, 0.013, hide, 0.016, y + 0.053, z + 0.296);
  k.rod([0.016, y + 0.07, z + 0.298], [0.016, y + 0.16, z + 0.267], 0.051, hide, 0.021, 32);
  k.rbox(0.069, 0.073, 0.094, 0.03, satin, 0.016, y + 0.139, z + 0.267, 3);
  k.rbox(0.061, 0.068, 0.091, 0.029, hide, 0.016, y + 0.151, z + 0.267, 3);
  for (let i = 0; i < 4; i++) k.box(0.012, 0.003, 0.008, i === 3 ? light : thread, -0.075, y + 0.062, z + 0.238 + i * 0.035);
  for (const s of [-1, 1]) {
    k.geo(new T.TorusGeometry(0.043, 0.004, 6, 30).rotateX(Math.PI / 2), satin, 0.054 * s, y + 0.037, z + 0.101);
    k.geo(new T.CylinderGeometry(0.043, 0.043, 0.013, 26), grille, 0.054 * s, y + 0.031, z + 0.101);
  }
  k.rbox(0.224, 0.104, 0.28, 0.044, seat, 0, y + 0.024, z - 0.103, 3);
  for (const x of [0.273, 0.43]) {
    k.rbox(0.084, 0.107, 0.027, 0.009, satin, x, 0.23, z + 0.746).rotation.x = 0.29;
    for (let j = 0; j < 5; j++) k.box(0.062, 0.007, 0.009, grille, x, 0.247 + j * 0.017, z + 0.719 + 0.005 * j);
  }
}
export function interior(k, gt, body) {
  const y = gt ? 0.5 : 0.56,
    z = gt ? -0.19 : 0.09;
  dash(k, gt, z, y);
  // Overhead console, twin reading lamps and folded sun visors.
  const start = k.g.children.length;
  const ceiling = gt ? 1.303 : 1.373,
    header = gt ? -0.093 : 0.26;
  k.rbox(0.234, 0.039, 0.198, 0.019, rubber, 0, ceiling - 0.031, header);
  for (const s of [-1, 1]) {
    k.rbox(0.067, 0.009, 0.063, 0.004, thread, s * 0.055, ceiling - 0.034, header);
    k.rbox(0.39, 0.023, 0.156, 0.011, hide, s * 0.376, ceiling - 0.024, header - 0.016).rotation.x = 0.14;
    k.rbox(0.151, 0.009, 0.094, 0.004, rubber, s * 0.376, ceiling - 0.032, header - 0.016).rotation.x = 0.14;
  }
  // Check the high corners against the actual curved roof, including the rail drop.
  const roof = new T.Mesh(body.paint, new T.MeshBasicMaterial({ side: T.DoubleSide }));
  for (const part of k.g.children.slice(start)) {
    const box = new T.Box3().setFromObject(part, true);
    for (const x of [box.min.x, box.max.x])
      for (const z of [box.min.z, box.max.z]) {
        const hit = new T.Raycaster(V(x, 2, z), V(0, -1, 0)).intersectObject(roof, false)[0];
        if (!hit || hit.point.y < box.max.y + 0.004) throw new Error('Overhead trim outside roof ' + [gt, x, z, hit?.point.y, box.max.y]);
      }
  }
  roof.material.dispose();
  k.rbox(1.624, 0.038, 0.947, 0.018, rubber, 0, 0.182, z + 0.432);

  for (const s of [-1, 1]) {
    seatRow(k, gt, s * 0.39, y, z, true);
    seatRow(k, gt, s * 0.393, y - 0.05, gt ? -0.882 : -0.815, false);
    if (s < 0) doorPad(k, s, gt ? 0.064 : 0.465, gt ? 1.289 : 1.032, gt);
    doorPad(k, s, gt ? -0.918 : -0.611, gt ? 0.479 : 0.923, gt);
    const x = 0.686 * s;
    const pillar = gt ? -0.625 : -0.113;
    const edge = (body.sideX(pillar, 1.151) - 0.014) * s;
    k.rod([x, 1.151, pillar], [edge, 1.151, pillar], 0.023, hide, 0.027, 14);
    k.rbox(0.03, 0.056, 0.064, 0.014, rubber, x, 1.119, pillar);
    k.rbox(0.034, 0.009, 0.042, 0.004, satin, x, 1.129, pillar);
    curve(
      k,
      [
        [x, 1.151, pillar],
        [x, 0.859, gt ? -0.573 : -0.121],
        [x, 0.347, z - 0.192],
      ],
      0.014,
      rubber,
    );
  }
  k.rbox(1.291, 0.225, 0.436, 0.049, seat, 0, y - 0.283, gt ? -0.819 : -0.75, 3);
  k.rbox(0.391, 0.455, 0.126, 0.036, seat, 0, y - 0.054, gt ? -1.14 : -1.041).rotation.x = -0.14;
  if (!gt) k.rbox(0.211, 0.142, 0.129, 0.042, seat, 0, y + 0.424, -1.071);
}
export function handwheel(k, gt) {
  const wheel = gt ? 0.169 : 0.174;
  ring(k, 0, 0, 0, wheel, 0.018, hide);
  ring(k, 0, 0, -0.011, wheel - 0.013, 0.00125, gt ? red : thread);
  for (const s of [-1, 1]) {
    ring(k, 0, 0, 0, wheel, 0.0197, rubber, 0.89, (s < 0 ? Math.PI : 0) - 0.5);
    oval(k, s * 0.153, 0.053, -0.003, 0.021, 0.041, 0.021, hide).rotation.z = s * 0.28;
    k.rbox(0.11, 0.054, 0.029, 0.014, piano, s * 0.112, -0.029, 0);
    curve(
      k,
      [
        [s * 0.154, 0.022, -0.012],
        [s * 0.11, 0.025, -0.016],
        [s * 0.065, 0.023, -0.027],
      ],
      0.0035,
      satin,
    );
    curve(
      k,
      [
        [s * 0.162, -0.025, -0.009],
        [s * 0.096, -0.036, -0.017],
        [s * 0.056, -0.057, -0.026],
        [s * 0.029, -0.144, -0.015],
        [s * 0.022, -0.161, -0.008],
      ],
      0.006,
      satin,
    );
    if (gt) k.rod([s * 0.041, -0.049, 0.002], [s * 0.02, -0.165, 0.001], 0.016, piano, 0.012, 16);
    k.rbox(0.028, 0.115, 0.013, 0.005, satin, s * 0.119, -0.048, 0.053);
    for (let i = -1; i <= 1; i++) {
      const x = s * (0.116 + i * 0.022);
      k.rbox(0.018, 0.012, 0.005, 0.002, hide, x, 0.004, -0.018);
      k.box(0.007, 0.0015, 0.001, thread, x, 0.009, -0.021);
      k.rbox(0.017, 0.013, 0.006, 0.002, rubber, x, -0.016, -0.017);
      k.box(0.004, 0.002, 0.001, thread, x, -0.011, -0.021);
    }
    disk(k, s * 0.117, 0, -0.019, 0.012, 0.005, satin);
    disk(k, s * 0.117, 0, -0.024, 0.009, 0.001, piano);
  }
  oval(k, 0, -0.012, -0.012, 0.08, 0.064, 0.039, hide);
  disk(k, 0, -0.008, -0.042, 0.042, 0.009, piano);
  ring(k, 0, -0.008, -0.051, 0.042, 0.0027, satin);
  if (gt) {
    oval(k, 0, -0.007, -0.053, 0.018, 0.006, 0.002, chrome);
    curve(
      k,
      [
        [0.009, -0.006, -0.054],
        [0.017, 0.004, -0.054],
        [0.022, 0.007, -0.054],
        [0.028, 0.002, -0.054],
      ],
      0.003,
      satin,
      9,
    );
    for (const s of [-1, 1])
      for (const j of [0, 1])
        curve(
          k,
          [
            [s * 0.01, -0.009, -0.054],
            [s * (0.015 + j * 0.004), -0.016, -0.054],
            [s * (0.025 + j * 0.005), -0.017 - j * 0.005, -0.054],
          ],
          0.0014,
          chrome,
          6,
        );
    curve(
      k,
      [
        [-0.012, -0.006, -0.054],
        [-0.022, -0.004, -0.054],
        [-0.031, -0.01, -0.054],
      ],
      0.0017,
      satin,
      6,
    );
  } else {
    ring(k, 0, -0.008, -0.052, 0.032, 0.0018, chrome);
    for (let j = 0; j < 3; j++)
      curve(
        k,
        [
          [0.001, -0.018, -0.054],
          [-0.005, 0.004, -0.054],
          [0.009 + j * 0.007, 0.016 - j * 0.008, -0.054],
        ],
        0.004,
        satin,
        10,
      );
    k.rbox(0.042, 0.007, 0.003, 0.001, chrome, 0, -0.022, -0.053);
    oval(k, -0.018, -0.018, -0.054, 0.007, 0.006, 0.002, satin);
  }
}
function lens(k, gt, end, s, a, b, low, high, offset, sweep) {
  const vertices = [],
    idx = [];
  for (let i = 0; i <= 24; i++)
    for (let j = 0; j <= 7; j++) {
      const t = i / 24,
        h = j / 7,
        x = T.MathUtils.lerp(a, b, t);
      const y = T.MathUtils.lerp(low(t), high(t), h);
      vertices.push(
        s * x,
        y,
        sweep(x, y, end, Math.abs(end), gt) + Math.sign(end) * (offset + 0.009 * Math.sin(Math.PI * h) * Math.sin(Math.PI * t)),
      );
      if (i && j) {
        const n = i * 8 + j;
        if (s * end > 0) idx.push(n - 9, n - 1, n, n - 9, n, n - 8);
        else idx.push(n - 9, n, n - 1, n - 9, n - 8, n);
      }
    }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  k.geo(g, smoked);
}
export function exterior(k, gt, body, paint, sweep) {
  const f = gt ? 2.369 : 2.4095;
  for (const s of [-1, 1]) {
    lens(
      k,
      gt,
      f,
      s,
      gt ? 0.528 : 0.473,
      gt ? 0.813 : 0.805,
      (t) => (gt ? 0.649 - 0.025 * Math.sin(t * Math.PI) : 0.614 + 0.016 * t),
      (t) => (gt ? 0.726 : 0.734) + 0.027 * t,
      0.039,
      sweep,
    );
    lens(
      k,
      gt,
      -f,
      s,
      gt ? 0.413 : 0.364,
      gt ? 0.794 : 0.829,
      (t) => (gt ? 0.727 : 0.795 - 0.033 * t),
      (t) => (gt ? 0.928 : 0.839 + 0.054 * t),
      gt ? 0.052 : 0.042,
      sweep,
    );
    // Weather strips and two parked wipers.
    for (const [from, to] of [
      [gt ? 0.032 : 0.497, gt ? 0.782 : 1.112],
      [gt ? -0.926 : -1.368, gt ? -1.865 : -2.052],
    ]) {
      const edge = [];
      for (let i = 0; i <= 22; i++) {
        const z = T.MathUtils.lerp(from, to, i / 22),
          height = body.topAt(z) - body.beltAt(z);
        const x = body.sideX(z, body.beltAt(z) + height - 0.081) - 0.046;
        edge.push([s * x, body.topAt(z) - 0.034, sweep(x, body.topAt(z), z, f, gt)]);
      }
      curve(k, edge, 0.009, piano);
    }
    const z = gt ? 0.743 : 1.075;
    const blade = Array.from({ length: 10 }, (_, i) => {
      const x = s * 0.354 + (i - 4.5) * 0.064,
        d = z - 0.055 * (i / 9);
      return [x, body.topAt(d) - 0.034 * (x / 0.774) ** 2 + 0.007, d];
    });
    curve(k, blade, 0.006, rubber);
    k.rod(blade[4], [s * 0.523, body.topAt(z) - 0.016, z + 0.045], 0.006, grille, 0.009);
    const yy = gt ? 0.383 : 0.342;
    // Subtle pressed lower character line and sill return.
    const points = [];
    for (let i = 0; i <= 24; i++) {
      const u = i / 24,
        z = T.MathUtils.lerp(gt ? -0.84 : -0.916, gt ? 1.055 : 1.113, u);
      const y = yy - 0.073 * u + 0.019 * Math.sin(Math.PI * u);
      points.push([s * (body.sideX(z, y) - 0.005), y, z]);
    }
    if (s < 0) curve(k, points, 0.009, paint, 32);
    // Dark inner splash guards behind the arches.
    for (const well of gt ? [1.47, -1.25] : [1.53, -1.311]) {
      const r = gt ? 0.35 : 0.331;
      const path = Array.from({ length: 30 }, (_, i) => [
        s * 0.855,
        r + (r + 0.027) * Math.sin((Math.PI * i) / 29),
        well + (r + 0.027) * Math.cos((Math.PI * i) / 29),
      ]);
      curve(k, path, 0.009, grille, 32);
    }
    // Concave rocker trim and return around the rear bumper.
    const rear = [0.2, 0.351, 0.49, 0.62, 0.75, 0.805].map((x) => [s * x, 0.387 + 0.052 * x ** 2, sweep(x, 0.396, -f, f, gt) - 0.008]);
    curve(k, rear, 0.004, gt ? rubber : satin);
  }
  // Roof aerial and base, aligned with the roof rather than the horizontal.
  const z = gt ? -0.758 : -1.095;
  const h = body.topAt(z);
  oval(k, 0, h - 0.002, z, 0.042, 0.015, 0.094, piano);
  const fin = new T.ConeGeometry(0.038, 0.047, 16).scale(0.6, 1, 1.82);
  // Shear the tip rearward while keeping the base on the roof slope.
  const slope = (body.topAt(z + 0.06) - body.topAt(z - 0.06)) / 0.12;
  const pos = fin.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const height = pos.getY(i) + 0.0235;
    const dz = pos.getZ(i) - height * 0.92;
    pos.setXYZ(i, pos.getX(i), height * 0.72 + slope * dz, dz);
  }
  fin.computeVertexNormals();
  k.geo(fin, paint, 0, h + 0.003, z);
}
