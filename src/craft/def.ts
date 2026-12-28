/**
 * A design as a catalog vehicle, so that everything in the game that knows vehicles (getting in, driving, crashes,
 * the camera, the map) knows it too. Not in the catalog's list: it is found by its id (`provideFurniture`).
 */
import type { FurnitureDef, VehicleEngine, VehicleSpec } from '../catalog/types';
import { analyse, type Analysis, type CraftKind } from './analyse';
import { barsOf, buildCraft, seatX } from './build/craft';
import { inLine, pairOf, type CraftDesign } from './design';
import { presetById } from './presets';
import { designById } from './garage';
import { boundsOf, outline, seatPlace, sectionAt, wingAt } from './shape';
import type { EngineKind } from './tables';

export const KIND_ICON: Record<CraftKind, string> = { road: '🚗', bike: '🏍️', plane: '✈️', airship: '🎈', hover: '🚁', boat: '🚤', amphibian: '🚙', still: '🛠️' };

const SOUND: Record<EngineKind, VehicleEngine> = { pedals: 'electric', electric: 'electric', moped: 'moped', petrol: 'petrol', sport: 'sport', diesel: 'diesel', turbine: 'petrol', jet: 'petrol' };

const defs = new WeakMap<CraftDesign, FurnitureDef>();
const analyses = new WeakMap<CraftDesign, Analysis>();

/** what the workshop knows about a design (worked out once per version) */
export function analysisOf(d: CraftDesign): Analysis {
  let a = analyses.get(d);
  if (!a) analyses.set(d, (a = analyse(d)));
  return a;
}

function riderOf(d: CraftDesign): VehicleSpec['rider'] {
  const s = seatPlace(d);
  const x = seatX(d);
  if (s.pose === 'moto') {
    const front = [...d.wheels].filter((w) => w.steer).sort((a, b) => b.z - a.z)[0];
    const bars = front && inLine(d) ? barsOf(d, front.r, front.z) : { y: s.y + 0.3, z: s.z + 0.5 };
    return { x, y: s.y, z: s.z, pose: 'moto', hands: { x: 0.33, y: bars.y, z: bars.z }, feet: { x: 0.24, y: Math.max(0.16, Math.min(s.y - 0.42, d.body.y)), z: s.z + 0.12 } };
  }
  return { x, y: s.y, z: s.z, pose: 'sit', hands: { x: 0.15, y: s.y + 0.4, z: s.z + 0.44 } };
}

function make(d: CraftDesign): FurnitureDef {
  const a = analysisOf(d);
  const b = boundsOf(d);
  const p = a.road;
  const len = b.z1 - b.z0;
  const leads = [...d.engines].sort((x, y) => y.kw - x.kw);
  const wheel = leads.find((e) => e.out === 'wheels') ?? leads[0];
  const jet = leads[0]?.kind === 'jet';
  const pedals = !!leads.length && leads.every((e) => e.kind === 'pedals');
  const lean = !!p?.twoWheels;
  // the box that bumps into things: the body and its wheels
  let half = d.body.len / 2;
  for (const w of d.wheels) half = Math.max(half, Math.abs(w.z) + w.r);
  const size = p ? { w: b.bodyW, d: half * 2, h: Math.max(0.5, b.bodyH) } : { w: b.w, d: 2 * Math.max(-b.z0, b.z1), h: b.h };
  const kind: VehicleSpec['kind'] = !p ? 'other' : lean ? (pedals ? 'bicycle' : 'motorcycle') : p.cls === 'truck' ? 'truck' : 'car';
  const wing = Math.min(b.w, 14);
  return {
    id: d.id,
    rev: String(d.at),
    name: d.name,
    category: 'vehicle',
    size,
    resize: false,
    noBake: true,
    physics: { mass: a.mass },
    vehicle: {
      kind,
      maxSpeed: Math.max(1, a.top / 3.6),
      acceleration: a.quick ? a.quick[0] / 3.6 / Math.max(0.3, a.quick[1]) : 2,
      wheelbase: p ? p.a + p.b : len * 0.6,
      maxSteer: p?.maxSteer ?? 0.6,
      radius: Math.max(0.4, Math.min(1.4, b.bodyW * 0.55)),
      rider: riderOf(d),
      cameraDistance: Math.max(3.8, Math.min(22, 2.6 + Math.max(len, wing * 0.75, Math.min(b.h, 9) * 0.9) * 1.05)),
      prompt: `לעלות על ״${d.name}״`,
      icon: KIND_ICON[a.kind],
      engine: SOUND[wheel?.kind ?? 'electric'],
      ...(p && jet ? { voice: 'jet' as const } : p && !d.engines.some((e) => e.out === 'wheels') && leads.length ? { voice: 'prop' as const } : {}),
      ...(lean ? { lean: p.maxLean } : {}),
      ...(p ? { params: p } : { aircraft: { kind: 'craft' as const, mass: a.mass, vMax: Math.max(3, a.top / 3.6), model: a.model } }),
    },
    build: () => {
      const o = buildCraft(d);
      o.userData.craft = d.id;
      return o;
    },
    draw2d: (ctx) => {
      ctx.fillStyle = d.paint.wings;
      ctx.strokeStyle = 'rgba(0,0,0,.6)';
      ctx.lineWidth = 0.03;
      for (const w of d.wings) {
        if (w.up) continue;
        ctx.beginPath();
        for (const [s, side, e] of [[1, 1, 1], [0, 1, 1], [1, -1, 1], [1, -1, -1], [0, 1, -1], [1, 1, -1]] as const) {
          const q = wingAt(w, s, side);
          ctx.lineTo(q.x, q.z + (e * q.chord) / 2);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
      ctx.fillStyle = '#24262b';
      for (const w of d.wheels) for (const side of pairOf(w) === 2 ? [1, -1] : [0]) ctx.fillRect(side * w.x - w.w / 2, w.z - w.r, w.w, w.r * 2);
      ctx.fillStyle = d.paint.base;
      ctx.beginPath();
      const at = (t: number) => outline(sectionAt(d.body.st, t), d.body.round, 0)[0];
      for (let i = 0; i <= 12; i++) ctx.lineTo(Math.abs(at(i / 12)), (i / 12 - 0.5) * d.body.len);
      for (let i = 12; i >= 0; i--) ctx.lineTo(-Math.abs(at(i / 12)), (i / 12 - 0.5) * d.body.len);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    },
  };
}

export function craftDef(d: CraftDesign): FurnitureDef {
  let def = defs.get(d);
  if (!def) defs.set(d, (def = make(d)));
  return def;
}

const samples = new Map<string, CraftDesign>();

/** the catalog's question: is this id a design from the garage (or `preset-…`, a starting point: its picture)? */
export function findCraft(id: string): FurnitureDef | undefined {
  if (id.startsWith('preset-')) {
    let s = samples.get(id);
    if (!s) {
      s = presetById(id.slice(7))?.make();
      if (s) samples.set(id, s);
    }
    return s && craftDef(s);
  }
  const d = designById(id);
  return d && craftDef(d);
}
