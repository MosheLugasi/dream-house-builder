import { getFurniture } from '../../catalog';
import type { WalkItem } from '../../physics/types';
import { StreetDetails } from './StreetDetails';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { canvasMat, crr, galv, type C2D } from '../../catalog/items/_street_shared';
import { darken, lighten, M } from '../../catalog/kit';
import type { Site } from '../../model/types';
import { roadFurniture, type RoadFurniture, type SignKind, type SignPlace } from '../../model/roads/furniture';
import { roadQuery, type RoadQuery } from '../../model/roads/query';
import { roadClock, signalState } from '../../model/roads/signals';
import { MARK_Y } from '../../model/roads/types';
import { DEPTH_LAYER, setDepthLayer } from '../buildSite';
import { makeItemHolder } from '../ItemLayer';
import type { LampSource } from '../LightManager';
import { itemBatches } from '../StaticBatches';
import type { WalkBox } from '../WalkController';
import { buildRoads, FLAT_ROAD, MARK, roadMaterial } from './buildRoads';

/**
 * The streets of the network in 3D: the road meshes (buildRoads) and the street furniture derived from
 * the roads (model/roads/furniture): street lamps, traffic lights that run the signal cycle, road signs,
 * direction gantries over the highway and the trees of the medians and islands. Everything of one kind
 * is one instanced mesh; the lamps feed the light manager (without its per-lamp glow sprites: one point
 * cloud draws all the glows).
 */

const SINGLE_H = 7.4;
const DOUBLE_H = 9;
const ARM = 1.45;
const SIGNAL_H = 3.35;
const MAST_H = 6.1;
const LAMP_COLOR = '#ffe3b5';

const metal = new THREE.MeshStandardMaterial({ color: '#5b636b', roughness: 0.5, metalness: 0.75 });
const housing = new THREE.MeshStandardMaterial({ color: '#1f2124', roughness: 0.55 });
const lampLens = new THREE.MeshStandardMaterial({ color: '#fff6e2', emissive: LAMP_COLOR, emissiveIntensity: 0, roughness: 0.4 });
const LENS_COLORS = ['#ff3b2f', '#ffb21c', '#38f07a'];
/** lens materials: group * 3 + (0 red, 1 yellow, 2 green) */
const lensMats = [0, 1].flatMap(() => LENS_COLORS.map((c) => new THREE.MeshStandardMaterial({ color: new THREE.Color(c).multiplyScalar(0.25), emissive: c, emissiveIntensity: 0, roughness: 0.3 })));

const box = (w: number, h: number, d: number, x: number, y: number, z: number) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
const cyl = (r0: number, r1: number, h: number, y: number, seg = 10) => new THREE.CylinderGeometry(r1, r0, h, seg).translate(0, y + h / 2, 0);

/** merged geometry of the parts (index / attributes made compatible) */
function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const list = parts.map((g) => {
    const n = g.index ? g.toNonIndexed() : g;
    for (const k of Object.keys(n.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') n.deleteAttribute(k);
    return n;
  });
  const out = mergeGeometries(list, false)!;
  for (const g of parts) g.dispose();
  return out;
}

/**
 * A light date palm for the long rows along the avenues (~300 triangles instead of the catalog palm's
 * ~3800): a tapered trunk and a crown of folded fronds in three tones, with the catalog's frond and bark
 * materials (the wind sways it the same way). Returns [trunk, frond tone 0, 1, 2] geometries.
 */
export function roadPalmGeoms(): THREE.BufferGeometry[] {
  const H = 5.6;
  const prof: Array<[number, number]> = [
    [0.34, 0],
    [0.24, 0.35],
    [0.2, 1.6],
    [0.18, H - 0.4],
    [0.25, H],
    [0.08, H + 0.35],
  ];
  const trunk = new THREE.LatheGeometry(
    prof.map(([r, y]) => new THREE.Vector2(r, y)),
    7,
  );
  const tones: { pos: number[]; uv: number[] }[] = [0, 1, 2].map(() => ({ pos: [], uv: [] }));
  const N = 12;
  const SEG = 5;
  for (let i = 0; i < N; i++) {
    const t = i / (N - 1);
    const az = i * 2.39996;
    const elev = 1.0 - t * 1.35;
    const len = 2.2 + t * 0.7;
    const bend = 0.8 + t * 0.6;
    const hw = 0.55 + t * 0.1;
    const lat = { x: -Math.sin(az), z: Math.cos(az) };
    const ring: number[][][] = [];
    let rad = 0.12;
    let y = H + 0.05;
    for (let j = 0; j <= SEG; j++) {
      const s = j / SEG;
      if (j > 0) {
        const phi = elev - bend * (s - 0.5 / SEG) * (s - 0.5 / SEG) * 1.6;
        rad += (Math.cos(phi) * len) / SEG;
        y += (Math.sin(phi) * len) / SEG;
      }
      const cx = Math.cos(az) * rad;
      const cz = Math.sin(az) * rad;
      const w = hw * (j === 0 ? 0.5 : 1 - 0.35 * s);
      const rise = w * 0.4;
      ring.push([
        [cx - lat.x * w, y + rise, cz - lat.z * w],
        [cx, y, cz],
        [cx + lat.x * w, y + rise, cz + lat.z * w],
      ]);
    }
    const out = tones[i % 3];
    for (let j = 0; j < SEG; j++) {
      const v0 = j / SEG;
      const v1 = (j + 1) / SEG;
      for (let h = 0; h < 2; h++) {
        const a = ring[j][h];
        const b = ring[j][h + 1];
        const c = ring[j + 1][h + 1];
        const d = ring[j + 1][h];
        const u0 = h * 0.5;
        const u1 = u0 + 0.5;
        out.pos.push(...a, ...b, ...c, ...a, ...c, ...d);
        out.uv.push(u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1);
      }
    }
  }
  const leaves = tones.map((arr) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(arr.pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(arr.uv, 2));
    g.computeVertexNormals();
    return g;
  });
  return [trunk, ...leaves];
}

let palmGeoms: THREE.BufferGeometry[] | null = null;

let geoms: ReturnType<typeof makeGeoms> | null = null;
function makeGeoms() {
  const lampPole = (h: number) => merge([cyl(0.17, 0.17, 0.55, 0, 14), cyl(0.11, 0.065, h - 0.55, 0.55, 12)]);
  const head = (h: number, dir: number) => [
    box(0.08, 0.08, ARM + 0.1, 0, h - 0.02, (dir * (ARM + 0.1)) / 2),
    box(0.34, 0.1, 0.72, 0, h - 0.02, dir * ARM),
  ];
  const lens = (h: number, dir: number) => box(0.26, 0.02, 0.56, 0, h - 0.08, dir * ARM);
  const signalHead = () => {
    const parts = [box(0.32, 1.0, 0.2, 0, 0, 0), box(0.5, 1.16, 0.02, 0, 0, -0.11)];
    for (let i = 0; i < 3; i++) parts.push(box(0.26, 0.03, 0.16, 0, 0.45 - i * 0.32, 0.18));
    return merge(parts);
  };
  const lensDisc = (dy: number) => new THREE.CircleGeometry(0.1, 14).translate(0, dy, 0.102);
  return {
    single: merge([lampPole(SINGLE_H), ...head(SINGLE_H, 1)]),
    double: merge([lampPole(DOUBLE_H), ...head(DOUBLE_H, 1), ...head(DOUBLE_H, -1)]),
    singleLens: lens(SINGLE_H, 1),
    doubleLens: merge([lens(DOUBLE_H, 1), lens(DOUBLE_H, -1)]),
    signalPole: merge([cyl(0.13, 0.13, 0.08, 0, 14), cyl(0.075, 0.055, SIGNAL_H, 0.08, 12)]),
    mast: merge([cyl(0.16, 0.16, 0.1, 0, 14), cyl(0.12, 0.08, MAST_H, 0.1, 12)]),
    // unit arm along local −X at the mast's top
    arm: box(1, 0.13, 0.13, -0.5, MAST_H - 0.3, 0),
    head: signalHead(),
    lenses: [lensDisc(0.32), lensDisc(0), lensDisc(-0.32)],
    post: cyl(0.035, 0.035, 2.75, 0, 8),
    stopLine: new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
  };
}

// ---- signs -----------------------------------------------------------------------------------------

const ATLAS_KINDS: Exclude<SignKind, 'gantry'>[] = ['stop', 'yield', 'roundabout', 'no-entry', 'one-way', 'speed-50', 'speed-90', 'crossing', 'speed-20', 'speed-30'];
const CELL = 256;
const ATLAS_ROWS = 3;
const SIGN_Y = 2.3;

function drawSign(c: C2D, kind: SignKind, s: number): void {
  const blue = '#1c5aa6';
  const red = '#c4261d';
  c.lineJoin = 'round';
  c.lineCap = 'round';
  const circle = (fill: string, r = s * 0.48) => {
    c.beginPath();
    c.arc(s / 2, s / 2, r, 0, Math.PI * 2);
    c.fillStyle = fill;
    c.fill();
  };
  const arrowUp = (x: number, y0: number, y1: number, w: number) => {
    c.fillStyle = '#ffffff';
    c.fillRect(x - w / 2, y0 + w * 1.4, w, y1 - y0 - w * 1.4);
    c.beginPath();
    c.moveTo(x - w * 1.6, y0 + w * 1.6);
    c.lineTo(x, y0);
    c.lineTo(x + w * 1.6, y0 + w * 1.6);
    c.closePath();
    c.fill();
  };
  switch (kind) {
    case 'stop': {
      c.fillStyle = red;
      c.fillRect(0, 0, s, s);
      c.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = Math.PI / 8 + (i * Math.PI) / 4;
        c.lineTo(s / 2 + Math.cos(a) * s * 0.455, s / 2 + Math.sin(a) * s * 0.455);
      }
      c.closePath();
      c.strokeStyle = '#ffffff';
      c.lineWidth = s * 0.035;
      c.stroke();
      // a raised open hand
      c.fillStyle = '#ffffff';
      crr(c, s * 0.375, s * 0.51, s * 0.25, s * 0.25, s * 0.07);
      c.fill();
      const fh = [0.2, 0.25, 0.235, 0.18];
      for (let i = 0; i < 4; i++) {
        crr(c, s * 0.375 + i * s * 0.065, s * 0.55 - s * fh[i], s * 0.054, s * fh[i] + s * 0.05, s * 0.027);
        c.fill();
      }
      break;
    }
    case 'yield': {
      c.fillStyle = '#ffffff';
      c.fillRect(0, 0, s, s);
      c.beginPath();
      c.moveTo(s * 0.04, s * 0.06);
      c.lineTo(s * 0.96, s * 0.06);
      c.lineTo(s * 0.5, s * 0.9);
      c.closePath();
      c.strokeStyle = red;
      c.lineWidth = s * 0.1;
      c.stroke();
      break;
    }
    case 'roundabout': {
      c.fillStyle = blue;
      c.fillRect(0, 0, s, s);
      c.strokeStyle = '#ffffff';
      c.lineWidth = s * 0.08;
      for (let i = 0; i < 3; i++) {
        const a0 = (i / 3) * Math.PI * 2 - Math.PI / 2;
        c.beginPath();
        c.arc(s / 2, s / 2, s * 0.25, a0 + 0.35, a0 + 1.75);
        c.stroke();
        // arrow heads (counter-clockwise on the sign: right-hand traffic)
        const a = a0 + 0.35;
        const x = s / 2 + Math.cos(a) * s * 0.25;
        const y = s / 2 + Math.sin(a) * s * 0.25;
        c.save();
        c.translate(x, y);
        c.rotate(a);
        c.fillStyle = '#ffffff';
        c.beginPath();
        c.moveTo(-s * 0.07, 0);
        c.lineTo(s * 0.07, 0);
        c.lineTo(0, -s * 0.09);
        c.closePath();
        c.fill();
        c.restore();
      }
      break;
    }
    case 'no-entry': {
      c.fillStyle = red;
      c.fillRect(0, 0, s, s);
      c.fillStyle = '#ffffff';
      c.fillRect(s * 0.18, s * 0.42, s * 0.64, s * 0.16);
      break;
    }
    case 'one-way':
    case 'crossing': {
      c.fillStyle = blue;
      c.fillRect(0, 0, s, s);
      crr(c, s * 0.035, s * 0.035, s * 0.93, s * 0.93, s * 0.07);
      c.strokeStyle = '#ffffff';
      c.lineWidth = s * 0.022;
      c.stroke();
      if (kind === 'one-way') arrowUp(s / 2, s * 0.14, s * 0.86, s * 0.12);
      else {
        c.fillStyle = '#ffffff';
        c.beginPath();
        c.moveTo(s * 0.5, s * 0.13);
        c.lineTo(s * 0.9, s * 0.84);
        c.lineTo(s * 0.1, s * 0.84);
        c.closePath();
        c.fill();
        c.fillStyle = '#16181b';
        for (let i = 0; i < 5; i++) c.fillRect(s * (0.25 + i * 0.105), s * 0.76, s * 0.06, s * 0.05);
        c.beginPath();
        c.arc(s * 0.53, s * 0.36, s * 0.04, 0, Math.PI * 2);
        c.fill();
        c.strokeStyle = '#16181b';
        c.lineWidth = s * 0.045;
        c.beginPath();
        c.moveTo(s * 0.52, s * 0.42);
        c.lineTo(s * 0.5, s * 0.57);
        c.lineTo(s * 0.58, s * 0.72);
        c.moveTo(s * 0.5, s * 0.57);
        c.lineTo(s * 0.42, s * 0.72);
        c.stroke();
      }
      break;
    }
    case 'speed-20':
    case 'speed-30':
    case 'speed-50':
    case 'speed-90': {
      c.fillStyle = '#ffffff';
      c.fillRect(0, 0, s, s);
      c.beginPath();
      c.arc(s / 2, s / 2, s * 0.42, 0, Math.PI * 2);
      c.strokeStyle = red;
      c.lineWidth = s * 0.1;
      c.stroke();
      c.fillStyle = '#16181b';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.font = `bold ${Math.round(s * 0.4)}px Arial, sans-serif`;
      c.fillText(kind.slice(6), s / 2, s * 0.53);
      break;
    }
    default:
      circle('#888888');
  }
}

const atlas = (): THREE.MeshStandardMaterial =>
  canvasMat(
    'road-sign-atlas',
    CELL * 4,
    CELL * ATLAS_ROWS,
    (c) => {
      ATLAS_KINDS.forEach((k, i) => {
        c.save();
        c.translate((i % 4) * CELL, Math.floor(i / 4) * CELL);
        c.beginPath();
        c.rect(0, 0, CELL, CELL);
        c.clip();
        drawSign(c, k, CELL);
        c.restore();
      });
    },
    { fallback: '#d8d8d8', rough: 0.45 },
  );

/** the plate's outline (centred, meters) */
function signShape(kind: SignKind): { shape: THREE.Shape; R: number } {
  const sh = new THREE.Shape();
  const poly = (pts: Array<[number, number]>) => {
    sh.moveTo(pts[0][0], pts[0][1]);
    for (const p of pts.slice(1)) sh.lineTo(p[0], p[1]);
    sh.closePath();
  };
  if (kind === 'stop') {
    const R = 0.37;
    const r = R / Math.cos(Math.PI / 8);
    poly(Array.from({ length: 8 }, (_, i) => [Math.cos(Math.PI / 8 + (i * Math.PI) / 4) * r, Math.sin(Math.PI / 8 + (i * Math.PI) / 4) * r] as [number, number]));
    return { shape: sh, R };
  }
  if (kind === 'yield') {
    const R = 0.42;
    // (the canvas triangle spans 0.04…0.96 across, 0.06…0.9 down: point at the bottom)
    poly([
      [-R * 0.92, R * 0.88],
      [0, -R * 0.8],
      [R * 0.92, R * 0.88],
    ]);
    return { shape: sh, R };
  }
  if (kind === 'one-way' || kind === 'crossing') {
    const R = 0.32;
    poly([
      [-R, -R],
      [R, -R],
      [R, R],
      [-R, R],
    ]);
    return { shape: sh, R };
  }
  const R = 0.34;
  sh.absarc(0, 0, R, 0, Math.PI * 2, false);
  return { shape: sh, R };
}

let signGeoms: Map<SignKind, THREE.BufferGeometry> | null = null;
function signGeometry(kind: SignKind): THREE.BufferGeometry {
  signGeoms ??= new Map();
  let g = signGeoms.get(kind);
  if (g) return g;
  const { shape, R } = signShape(kind);
  const i = ATLAS_KINDS.indexOf(kind as Exclude<SignKind, 'gantry'>);
  const ci = i % 4;
  const cj = Math.floor(i / 4);
  const face = new THREE.ShapeGeometry(shape, 12);
  const pos = face.attributes.position;
  const uv = face.attributes.uv;
  for (let k = 0; k < pos.count; k++) {
    const u = (pos.getX(k) + R) / (2 * R);
    const v = (pos.getY(k) + R) / (2 * R);
    uv.setXY(k, (ci + u) / 4, 1 - (cj + 1 - v) / ATLAS_ROWS);
  }
  face.translate(0, SIGN_Y, 0.05);
  const back = new THREE.ShapeGeometry(shape, 12).rotateY(Math.PI).translate(0, SIGN_Y, 0.044);
  g = mergeGeometries([face.toNonIndexed(), back.toNonIndexed()], true)!;
  signGeoms.set(kind, g);
  return g;
}

// ---- glow --------------------------------------------------------------------------------------------

let glowTex: THREE.Texture | null = null;
function glowTexture(): THREE.Texture | null {
  if (glowTex || typeof document === 'undefined') return glowTex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.07, 'rgba(255,255,255,0.85)');
  g.addColorStop(0.2, 'rgba(255,255,255,0.3)');
  g.addColorStop(0.45, 'rgba(255,255,255,0.07)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  glowTex = new THREE.CanvasTexture(c);
  return glowTex;
}

// ---- the view ----------------------------------------------------------------------------------------

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);

/** placement matrix: base at (x, z, y) of the plan, local +Z towards plan (fx, fy) */
function place(x: number, y: number, z: number, fx: number, fy: number, sx = 1): THREE.Matrix4 {
  _q.setFromAxisAngle(_up, Math.atan2(fx, fy));
  return _m.compose(_p.set(x, z, y), _q, _s.set(sx, 1, 1));
}

// Link every visual part to the same slim rigid body without adding a
// scene node or draw call per street fixture. Only fallen fixtures write matrices.
type Part = { mesh: THREE.InstancedMesh; index: number; base: THREE.Matrix4 };
const linked = new WeakMap<THREE.Matrix4, Part[]>();
function instanced(geo: THREE.BufferGeometry, mat: THREE.Material | THREE.Material[], mats: THREE.Matrix4[], shadow = true): THREE.InstancedMesh | null {
  if (!mats.length) return null;
  const m = new THREE.InstancedMesh(geo, mat, mats.length);
  mats.forEach((x, i) => {
    m.setMatrixAt(i, x);
    linked.get(x)?.push({mesh:m,index:i,base:x});
  });
  m.instanceMatrix.needsUpdate = true;
  m.computeBoundingSphere();
  m.castShadow = shadow;
  m.receiveShadow = true;
  return m;
}

export class RoadView {
  readonly group = new THREE.Group();
  /** solid boxes for walk mode: lamp / signal / sign posts, gantry legs, tree trunks */
  boxes: WalkBox[] = [];
  /** the heads of the street lamps (glow drawn here: `glow: false`) */
  lamps: LampSource[] = [];
  furniture: RoadFurniture = { lamps: [], signals: [], signs: [], trees: [], stopLines: [] };
  query: RoadQuery | null = null;
  private key: unknown[] = [];
  readonly fixtures: WalkItem[] = [];
  private anchors = new THREE.Group();
  private fixture(catalogId: string, matrices: THREE.Matrix4[], glowStart = 0, glowCount = 0) {
    const box = this.boxes[this.boxes.length-1];
    const def = getFurniture(catalogId);
    if (!def) return;
    const parts: Part[] = [];
    for (const m of matrices) linked.set(m,parts);
    const holder = new THREE.Group();
    holder.position.set(box.x,box.y0,box.y);
    this.anchors.add(holder);
    const inverse = new THREE.Matrix4().makeTranslation(-box.x,-box.y0,-box.y);
    const transform = new THREE.Matrix4(), out = new THREE.Matrix4();
    const home = { ...box };
    holder.userData.streetPose = (reset: boolean) => {
      holder.updateMatrix();
      transform.multiplyMatrices(holder.matrix,inverse);
      for (const part of parts) {
        part.mesh.setMatrixAt(part.index,reset ? part.base : out.multiplyMatrices(transform,part.base));
        part.mesh.instanceMatrix.needsUpdate = true;
      }
      if (reset) Object.assign(box,home);
      if (glowCount && this.glow) {
        const positions = this.glow.geometry.attributes.position;
        for (let i=glowStart;i<glowStart+glowCount;i++) positions.setY(i,reset ? this.lamps[i].pos.y-.05 : -1000);
        positions.needsUpdate = true;
      }
    };
    this.fixtures.push({ id:box.id!,def,holder,size:{ w:box.hw*2,d:box.hd*2,h:box.y1-box.y0 } });
  }
  private treeIds: string[] = [];
  /** the tiles of road and sidewalk, and those the static batches draw */
  private tiles: THREE.Group | null = null;
  private tileIds: string[] = [];
  private glow: THREE.Points | null = null;
  private owned: THREE.Material[] = [];
  private ownGeoms: THREE.BufferGeometry[] = [];
  private instances: THREE.InstancedMesh[] = [];
  private night = -1;
  private details?: StreetDetails;

  constructor() {
    this.group.name = 'street-network';
  }

  /** Returns true when the streets changed. */
  update(site: Site): boolean {
    const key = [site.roads, site.streets];
    if (key.every((v, i) => v === this.key[i])) return false;
    this.key = key;
    this.clear();
    const network = !!site.streets?.edges.length;
    if (!network && !site.roads.length) {
      this.query = null;
      return true;
    }
    const q = roadQuery(site);
    this.query = q;
    if (!network) {
      // grid streets alone: only their signs and stop lines (buildSite draws the cells)
      this.furniture = roadFurniture(q);
      this.buildFurniture(this.furniture);
      this.night = -1;
      return true;
    }
    const roads = buildRoads(q);
    roads.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      this.ownGeoms.push(m.geometry);
      if (FLAT_ROAD.has(m.name) || m.name === 'pavers') setDepthLayer(m, DEPTH_LAYER.road);
    });
    this.group.add(roads);
    this.tiles = roads;
    this.details = new StreetDetails(q);
    this.group.add(this.details.group);
    this.furniture = roadFurniture(q);
    this.buildFurniture(this.furniture);
    this.night = -1;
    return true;
  }

  /**
   * Walking: the streets' tiles (a few meshes each, ~200 draw calls in every view) are drawn through the
   * static batches. Not while editing, where every change of a street builds them all again.
   */
  batch(on: boolean): void {
    const b = itemBatches.current;
    if (!b || !this.tiles || on === !!this.tileIds.length) return;
    if (on) {
      for (const t of this.tiles.children) {
        const id = `street:${t.name}`;
        b.add(id, t);
        this.tileIds.push(id);
      }
    } else this.unbatch();
  }

  private unbatch(): void {
    for (const id of this.tileIds) itemBatches.current?.remove(id);
    this.tileIds = [];
  }

  private buildFurniture(f: RoadFurniture): void {
    geoms ??= makeGeoms();
    const G = geoms;
    const add = (m: THREE.InstancedMesh | null) => {
      if (!m) return;
      this.instances.push(m);
      this.group.add(m);
    };
    // ---- lamps
    const single: THREE.Matrix4[] = [];
    const double: THREE.Matrix4[] = [];
    const glow: number[] = [];
    f.lamps.forEach((l, i) => {
      const h = l.double ? DOUBLE_H : SINGLE_H;
      (l.double ? double : single).push(place(l.x, l.y, l.z, l.ax, l.ay).clone());
      this.boxes.push({ id: `road-lamp:${i}`, x: l.x, y: l.y, hw: 0.16, hd: 0.16, rotation: 0, y0: l.z, y1: l.z + h });
      this.fixture('street-lamp', [(l.double ? double : single).at(-1)!], glow.length/3, l.double ? 2 : 1);
      for (const dir of l.double ? [1, -1] : [1]) {
        const p = new THREE.Vector3(l.x + l.ax * ARM * dir, l.z + h - 0.12, l.y + l.ay * ARM * dir);
        this.lamps.push({ id: `road-lamp:${i}:${dir}`, pos: p, color: LAMP_COLOR, intensity: 450, distance: 22, glow: false, ground: l.z });
        glow.push(p.x, p.y - 0.05, p.z);
      }
    });
    add(instanced(G.single, metal, single));
    add(instanced(G.double, metal, double));
    add(instanced(G.singleLens, lampLens, single, false));
    add(instanced(G.doubleLens, lampLens, double, false));
    const tex = glowTexture();
    if (glow.length && tex) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(glow, 3));
      const mat = new THREE.PointsMaterial({
        size: 2.4,
        map: tex,
        color: new THREE.Color(LAMP_COLOR).multiplyScalar(2.4),
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        sizeAttenuation: true,
      });
      this.owned.push(mat);
      this.ownGeoms.push(geo);
      // (always in the scene, so its shader is compiled with the rest; by day it adds black)
      this.glow = new THREE.Points(geo, mat);
      this.glow.frustumCulled = false;
      this.group.add(this.glow);
    }

    // ---- traffic lights
    const poles: THREE.Matrix4[] = [];
    const masts: THREE.Matrix4[] = [];
    const arms: THREE.Matrix4[] = [];
    const heads: THREE.Matrix4[] = [];
    const lenses: THREE.Matrix4[][] = [[], [], [], [], [], []];
    const headAt = (m: THREE.Matrix4, group: number) => {
      heads.push(m);
      for (let c = 0; c < 3; c++) lenses[group * 3 + c].push(m);
    };
    for (const [index,s] of f.signals.entries()) {
      const rx = -s.fy;
      const ry = s.fx;
      if (s.arm > 0) {
        masts.push(place(s.x, s.y, s.z, s.fx, s.fy).clone());
        arms.push(place(s.x, s.y, s.z, s.fx, s.fy, s.arm).clone());
        // over the lanes at the arm's end (local −X is to the right of the facing direction)
        const t = s.arm - 0.4;
        headAt(place(s.x + rx * t, s.y + ry * t, s.z + MAST_H - 0.95, s.fx, s.fy).clone(), s.group);
        headAt(place(s.x + s.fx * 0.2, s.y + s.fy * 0.2, s.z + 2.45, s.fx, s.fy).clone(), s.group);
        this.boxes.push({ id: `road-signal:${index}`, x: s.x, y: s.y, hw: 0.17, hd: 0.17, rotation: 0, y0: s.z, y1: s.z + MAST_H });
      } else {
        poles.push(place(s.x, s.y, s.z, s.fx, s.fy).clone());
        headAt(place(s.x + s.fx * 0.17, s.y + s.fy * 0.17, s.z + SIGNAL_H - 0.55, s.fx, s.fy).clone(), s.group);
        this.boxes.push({ id: `road-signal:${index}`, x: s.x, y: s.y, hw: 0.12, hd: 0.12, rotation: 0, y0: s.z, y1: s.z + SIGNAL_H });
      }
      this.fixture('traffic-light',s.arm>0 ? [masts.at(-1)!,arms.at(-1)!,heads.at(-2)!,heads.at(-1)!] : [poles.at(-1)!,heads.at(-1)!]);
    }
    add(instanced(G.signalPole, metal, poles));
    add(instanced(G.mast, metal, masts));
    add(instanced(G.arm, metal, arms));
    add(instanced(G.head, housing, heads));
    lenses.forEach((list, i) => add(instanced(G.lenses[i % 3], lensMats[i], list, false)));

    // ---- signs
    const posts: THREE.Matrix4[] = [];
    const byKind = new Map<SignKind, THREE.Matrix4[]>();
    const gantries: SignPlace[] = [];
    for (const s of f.signs) {
      if (s.kind === 'gantry') {
        gantries.push(s);
        continue;
      }
      posts.push(place(s.x, s.y, s.z, s.fx, s.fy).clone());
      let list = byKind.get(s.kind);
      if (!list) byKind.set(s.kind, (list = []));
      list.push(place(s.x, s.y, s.z, s.fx, s.fy).clone());
      this.boxes.push({ id: `road-sign:${posts.length}`, x: s.x, y: s.y, hw: 0.06, hd: 0.06, rotation: 0, y0: s.z, y1: s.z + 2.7 });
      this.fixture('stop-sign',[posts.at(-1)!,list.at(-1)!]);
    }
    add(instanced(G.post, galv(), posts));
    const faceMat = atlas();
    for (const [kind, list] of byKind) add(instanced(signGeometry(kind), [faceMat, galv()], list));
    for (const g of gantries) this.gantry(g);
    // the stop lines of the grid streets (one flat quad each; the network's lines are in its road meshes)
    const lines = f.stopLines.map((l) => _m.compose(_p.set(l.x, l.z + MARK_Y, l.y), _q.setFromAxisAngle(_up, Math.atan2(-l.uy, l.ux)), _s.set(l.half * 2, 1, 0.45)).clone());
    const painted = instanced(G.stopLine, roadMaterial(MARK), lines, false);
    if (painted) painted.name = 'stop-lines';
    add(painted);

    // ---- trees (catalog items, drawn through the static batches)
    // palms (most of the trees: the avenue medians): light instanced palms in the catalog palm's colours
    const palms = f.trees.filter((t) => t.catalogId === 'palm-tree');
    if (palms.length) {
      palmGeoms ??= roadPalmGeoms();
      const leaves = '#55803a';
      const mats = [M.bark('#8a7257'), M.frond(leaves), M.frond(darken(leaves, 0.16)), M.frond(lighten(leaves, 0.1))];
      const list = palms.map((t) => _m.compose(_p.set(t.x, t.z, t.y), _q.setFromAxisAngle(_up, -t.rotation), _s.set(1, 1, 1)).clone());
      palmGeoms.forEach((g, i) => add(instanced(g, mats[i], list)));
      for (const t of palms) this.boxes.push({ x: t.x, y: t.y, hw: 0.24, hd: 0.24, rotation: 0, y0: t.z, y1: t.z + 3 });
    }
    // the others are catalog trees (one build per kind, the rest are clones sharing its geometry and materials)
    const protos = new Map<string, THREE.Object3D | null>();
    f.trees.forEach((t, i) => {
      if (t.catalogId === 'palm-tree') return;
      if (!protos.has(t.catalogId)) protos.set(t.catalogId, makeItemHolder({ catalogId: t.catalogId }, { levelHeight: 2.7, rise: 3, lights: false })?.userData.body ?? null);
      const proto = protos.get(t.catalogId);
      if (!proto) return;
      const holder = new THREE.Group();
      holder.add(proto.clone(true));
      holder.position.set(t.x, t.z, t.y);
      holder.rotation.y = -t.rotation;
      const id = `road-tree:${i}`;
      this.group.add(holder);
      this.treeIds.push(id);
      itemBatches.current?.add(id, holder);
      if (t.catalogId === 'bush') this.boxes.push({ foliage: .52, x:t.x,y:t.y,hw:.55,hd:.48,rotation:t.rotation,y0:t.z,y1:t.z+.8 });
      else this.boxes.push({ x: t.x, y: t.y, hw: 0.22, hd: 0.22, rotation: 0, y0: t.z, y1: t.z + 3 });
    });
  }

  /** a gantry over the carriageway with a green direction board */
  private gantry(s: SignPlace): void {
    const span = s.span ?? 8;
    const rx = -s.fy;
    const ry = s.fx;
    const H = 6.6;
    const g = new THREE.Group();
    const steel = galv();
    const parts: THREE.BufferGeometry[] = [];
    for (const side of [-1, 1]) {
      const o = (side * span) / 2;
      parts.push(new THREE.CylinderGeometry(0.16, 0.2, H + 0.6, 10).translate(o, (H + 0.6) / 2, 0));
      this.boxes.push({ x: s.x + rx * o, y: s.y + ry * o, hw: 0.25, hd: 0.25, rotation: 0, y0: s.z, y1: s.z + H });
    }
    parts.push(new THREE.BoxGeometry(span + 0.4, 0.22, 0.22).translate(0, H + 0.15, 0));
    parts.push(new THREE.BoxGeometry(span + 0.4, 0.14, 0.14).translate(0, H - 0.75, 0));
    const frame = new THREE.Mesh(merge(parts), steel);
    this.ownGeoms.push(frame.geometry);
    frame.castShadow = true;
    g.add(frame);
    const bw = Math.min(span - 0.6, 5.2);
    const text = s.text ?? '';
    const face = canvasMat(
      `gantry|${text}`,
      512,
      176,
      (c, w, h) => {
        c.fillStyle = '#0d6b3a';
        c.fillRect(0, 0, w, h);
        crr(c, 8, 8, w - 16, h - 16, 12);
        c.strokeStyle = '#ffffff';
        c.lineWidth = 6;
        c.stroke();
        c.fillStyle = '#ffffff';
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.font = 'bold 54px Arial, "Noto Sans Hebrew", sans-serif';
        c.fillText(text, w / 2 - 36, h / 2 + 4);
        // an arrow up and to the right
        c.save();
        c.translate(w - 60, h / 2);
        c.rotate(Math.PI / 4);
        c.fillRect(-7, -14, 14, 42);
        c.beginPath();
        c.moveTo(-22, -12);
        c.lineTo(0, -38);
        c.lineTo(22, -12);
        c.closePath();
        c.fill();
        c.restore();
      },
      { fallback: '#0d6b3a', rough: 0.5 },
    );
    const board = new THREE.Mesh(new THREE.PlaneGeometry(bw, 1.75), face);
    board.position.set(0, H - 0.4, 0.14);
    const back = new THREE.Mesh(new THREE.PlaneGeometry(bw, 1.75).rotateY(Math.PI), steel);
    this.ownGeoms.push(board.geometry, back.geometry);
    back.position.set(0, H - 0.4, 0.13);
    g.add(board, back);
    g.position.set(s.x, s.z, s.y);
    g.rotation.y = Math.atan2(s.fx, s.fy);
    this.group.add(g);
  }

  /** Signals follow the shared clock; lamps light up at night. */
  tick(dt: number, night: number, eye?: THREE.Vector3, low = false): void {
    if (eye) this.details?.update(eye, low);
    roadClock.t += dt;
    if (!this.query) return;
    const t = roadClock.t;
    for (let g = 0; g < 2; g++) {
      const st = signalState(g, t);
      const on = st === 'red' ? 0 : st === 'yellow' ? 1 : 2;
      for (let c = 0; c < 3; c++) lensMats[g * 3 + c].emissiveIntensity = c === on ? 2.6 : 0.02;
    }
    const lit = night > 0.45;
    if (lit !== this.night > 0.45 || this.night < 0) {
      lampLens.emissiveIntensity = lit ? 2.4 : 0;
      if (this.glow) (this.glow.material as THREE.PointsMaterial).color.set(LAMP_COLOR).multiplyScalar(lit ? 2.4 : 0);
    }
    this.night = night;
  }

  clear(): void {
    this.details?.dispose();
    this.details = undefined;
    for (const id of this.treeIds) itemBatches.current?.remove(id);
    this.treeIds = [];
    this.unbatch();
    this.tiles = null;
    this.fixtures.length = 0;
    this.anchors.clear();
    this.boxes = [];
    this.lamps = [];
    this.furniture = { lamps: [], signals: [], signs: [], trees: [], stopLines: [] };
    // (the furniture geometries are shared, the trees belong to the catalog: only this view's own go)
    for (const m of this.instances) m.dispose();
    this.instances = [];
    for (const g of this.ownGeoms) g.dispose();
    this.ownGeoms = [];
    for (const m of this.owned) m.dispose();
    this.owned = [];
    this.glow = null;
    this.group.clear();
  }

  dispose(): void {
    this.clear();
    this.key = [];
  }
}
