/**
 * Procedural stand-ins of the aircraft models (shown until the GLB is parsed, always in Node): a simple
 * but recognisable aeroplane / helicopter built from the model's own measurements (`AircraftMeta`), with
 * the moving parts in the same pivots as the model's, so the rig animates them the same way.
 */
import * as THREE from 'three';
import { Kit } from '../../kit';
import { latheX, memo } from '../_vehicleParts';
import type { AircraftModelDef } from './models';
import type { AircraftRole } from './rig';

export interface FallbackSpec {
  /** wing above the cabin (else below) */
  highWing?: boolean;
  /** twin floats instead of wheels */
  floats?: boolean;
  /** two jet engines on the rear fuselage (no propeller) */
  jet?: boolean;
  /** number of main rotor blades (helicopters) */
  blades?: number;
  /** fuselage radius, m */
  radius?: number;
}

type MatOf = (cls: string) => THREE.Material;

/** fuselage of revolution along +Z: [radius, z] pairs, centre height y */
function fuselage(k: Kit, mat: THREE.Material, profile: Array<[number, number]>, y: number): void {
  const g = memo(`air-fus|${profile.join(';')}`, () => {
    const geo = latheX(profile, 20);
    geo.rotateY(-Math.PI / 2);
    return geo;
  });
  const m = k.geo(g, mat, 0, y, 0);
  m.castShadow = true;
}

function plane(model: AircraftModelDef, mat: MatOf): { body: THREE.Object3D; parts: Map<AircraftRole, THREE.Group> } {
  const M = model.meta;
  const f = model.fallback;
  const k = new Kit();
  const paint = mat('Paint');
  const [w, h] = M.size;
  const nose = M.lights.nose[2];
  const tail = M.lights.tail[2];
  const r = f.radius ?? 0.62;
  const yc = M.parts.prop?.pivot[1] ?? r + 0.6;
  const ail = M.parts.aileronL;
  const wingY = ail ? ail.pivot[1] - 0.05 : f.highWing ? yc + r : yc - r * 0.6;
  const wingZ = ail ? ail.pivot[2] + 0.75 : 0.5;
  // fuselage: nose, cabin, tapering tail cone (rising to the fin)
  const len = nose - tail;
  fuselage(
    k,
    paint,
    [
      [0, nose],
      [r * 0.55, nose - 0.08],
      [r * 0.85, nose - 0.5],
      [r, nose - len * 0.22],
      [r, nose - len * 0.45],
      [r * 0.45, nose - len * 0.82],
      [r * 0.18, tail + 0.05],
      [0, tail],
    ].map(([a, b]) => [a, b] as [number, number]),
    yc,
  );
  // canopy
  k.sphere(r * 0.82, mat('Glass'), 0, yc + r * 0.45, nose - len * 0.3, 0.9, 0.75, 1.6);
  // wing with a little taper
  const wing = k.box(w, 0.14, 1.5, paint, 0, wingY - 0.07, wingZ);
  wing.castShadow = true;
  if (f.highWing) for (const s of [-1, 1]) k.rod([s * r * 0.9, yc - r * 0.5, wingZ], [s * w * 0.3, wingY, wingZ], 0.03, mat('Metal'));
  // tailplane and fin
  const el = M.parts.elevator;
  const ru = M.parts.rudder;
  const tw = Math.min(w * 0.36, 5.4);
  if (el) k.box(tw, 0.08, 0.75, paint, 0, el.pivot[1] - 0.04, el.pivot[2] + 0.38);
  if (ru) {
    const fin = k.box(0.1, Math.max(0.8, h - (ru.pivot[1] - 0.8)), 1.0, paint, 0, Math.max(yc, ru.pivot[1] - 0.8), ru.pivot[2] + 0.45);
    fin.rotation.x = 0.25;
  }
  // landing gear or floats
  const metal = mat('Metal');
  const tyre = mat('Rubber');
  if (f.floats) {
    for (const s of [-1, 1]) {
      const fl = k.sphere(0.32, mat('Float'), s * 1.3, 0.32, 0, 1, 1, 10);
      fl.scale.z = len * 0.36;
      k.rod([s * 1.3, 0.5, 1], [s * r * 0.6, yc - r * 0.8, 1], 0.04, metal);
      k.rod([s * 1.3, 0.5, -1], [s * r * 0.6, yc - r * 0.8, -0.6], 0.04, metal);
    }
  }
  // fixed landing gear
  const fixedGear = new Kit();
  if (!f.floats && !M.parts.gear) {
    for (const [x, z, rr] of [
      [w * 0.11, wingZ - 0.6, 0.28],
      [-w * 0.11, wingZ - 0.6, 0.28],
      [0, nose - 0.9, 0.22],
    ]) {
      const t = fixedGear.cyl(rr, 0.16, tyre, x, rr - 0.08, z);
      t.rotation.z = Math.PI / 2;
      t.position.y = rr;
      fixedGear.rod([x, rr, z], [x * 0.5, yc - r * 0.7, z], 0.035, metal);
    }
  }
  if (f.jet) {
    for (const s of [-1, 1]) {
      const n = k.sphere(0.42, mat('Paint'), s * (r + 0.55), yc + r * 0.3, tail + len * 0.3, 1, 1, 3.2);
      n.castShadow = true;
    }
  }
  const parts = new Map<AircraftRole, THREE.Group>();
  if (fixedGear.g.children.length) parts.set('gear', fixedGear.g);
  const part = (role: AircraftRole, build: (p: Kit) => void) => {
    if (!M.parts[role]) return;
    const p = new Kit();
    build(p);
    parts.set(role, p.g);
  };
  part('prop', (p) => {
    const rr = M.parts.prop!.radius;
    p.sphere(0.16, mat('Paint2'), 0, 0, 0.05, 1, 1, 1.4);
    p.box(0.1, rr * 2, 0.03, mat('Blade'), 0, -rr, 0);
  });
  const surface = (role: AircraftRole, span: number, chord: number) =>
    part(role, (p) => {
      p.box(span, 0.06, chord, paint, 0, -0.03, -chord / 2);
    });
  surface('aileronL', 1.8, 0.32);
  surface('aileronR', 1.8, 0.32);
  surface('flapL', 1.7, 0.32);
  surface('flapR', 1.7, 0.32);
  surface('elevator', tw, 0.32);
  part('rudder', (p) => {
    p.box(0.08, Math.max(0.8, h - (M.parts.rudder!.pivot[1] - 0.6)) * 0.9, 0.4, paint, 0, -0.6, -0.2);
  });
  part('gear', (p) => {
    const g = M.parts.gear!;
    for (const [x, z, rr] of [
      [w * 0.11, wingZ - 0.6 - g.pivot[2], 0.32],
      [-w * 0.11, wingZ - 0.6 - g.pivot[2], 0.32],
      [0, nose - 1.4 - g.pivot[2], 0.26],
    ]) {
      const t = p.cyl(rr, 0.2, tyre, x, 0, z);
      t.rotation.z = Math.PI / 2;
      t.position.y = rr - g.pivot[1];
      p.rod([x, rr - g.pivot[1], z], [x, -0.1, z], 0.05, metal);
    }
  });
  return { body: k.g, parts };
}

function helicopter(model: AircraftModelDef, mat: MatOf): { body: THREE.Object3D; parts: Map<AircraftRole, THREE.Group> } {
  const M = model.meta;
  const f = model.fallback;
  const k = new Kit();
  const paint = mat('Paint');
  const rotor = M.parts.rotor!;
  const tr = M.parts.tailRotor;
  const nose = M.lights.nose[2];
  const tail = M.lights.tail[2];
  const cw = M.size[0];
  const cabinZ = rotor.pivot[2] + 0.2;
  const cabinL = Math.max(2.2, (nose - cabinZ) * 2);
  const cy = rotor.pivot[1] * 0.5;
  const cab = k.sphere(Math.min(cw, 2.2) * 0.5, paint, 0, cy, cabinZ, 1, 0.95 * (rotor.pivot[1] / 2.2), cabinL / Math.min(cw, 2.2));
  cab.castShadow = true;
  k.sphere(Math.min(cw, 2.2) * 0.42, mat('Glass'), 0, cy + 0.15, nose - 0.75, 1, 0.9, 1.1);
  // tail boom to the tail rotor and the fin
  const by = tr ? tr.pivot[1] : cy + 0.3;
  k.rod([0, cy + 0.2, cabinZ - cabinL * 0.35], [0, by, tail + 0.4], 0.2, paint, 0.1);
  k.box(0.08, 0.9, 0.6, paint, 0, by - 0.2, tail + 0.4);
  // mast and skids
  k.cyl(0.08, rotor.pivot[1] - (cy + 0.8), mat('Metal'), 0, cy + 0.8, rotor.pivot[2]);
  const metal = mat('Metal');
  const sx = Math.min(1.2, cw * 0.48);
  for (const s of [-1, 1]) {
    k.rod([s * sx, 0.06, cabinZ - 1.6], [s * sx, 0.06, cabinZ + 1.6], 0.05, metal);
    k.rod([s * sx, 0.06, cabinZ + 1.0], [s * 0.5, cy - 0.2, cabinZ + 0.8], 0.04, metal);
    k.rod([s * sx, 0.06, cabinZ - 1.0], [s * 0.5, cy - 0.2, cabinZ - 0.8], 0.04, metal);
  }
  const parts = new Map<AircraftRole, THREE.Group>();
  {
    const p = new Kit();
    const n = f.blades ?? 2;
    p.cyl(0.18, 0.14, metal, 0, -0.07, 0);
    for (let i = 0; i < n; i++) {
      const b = p.box(rotor.radius, 0.04, 0.26, mat('Blade'), 0, 0, 0);
      b.geometry = b.geometry.clone().translate(rotor.radius / 2, 0, 0);
      b.position.y = 0;
      b.rotation.y = (i / n) * Math.PI * 2;
    }
    parts.set('rotor', p.g);
  }
  if (tr) {
    const p = new Kit();
    for (let i = 0; i < 2; i++) {
      const b = p.box(0.04, tr.radius * 2, 0.12, mat('Blade'), 0, -tr.radius, 0);
      b.rotation.x = i * (Math.PI / 2);
    }
    parts.set('tailRotor', p.g);
  }
  return { body: k.g, parts };
}

const partTemplates = new Map<string, Map<AircraftRole, THREE.Group>>();

/** The stand-in's static body (bake it: `staticPart`) and its moving parts (fresh clones). */
export function proceduralAircraft(model: AircraftModelDef, key: string, mat: MatOf): { body: () => THREE.Object3D; parts: () => Map<AircraftRole, THREE.Group> } {
  let built: ReturnType<typeof plane> | null = null;
  const build = () => (built ??= model.kind === 'plane' ? plane(model, mat) : helicopter(model, mat));
  return {
    body: () => build().body,
    parts: () => {
      let tpl = partTemplates.get(key);
      if (!tpl) {
        tpl = build().parts;
        partTemplates.set(key, tpl);
      }
      return new Map([...tpl].map(([r, g]) => [r, g.clone(true)]));
    },
  };
}
