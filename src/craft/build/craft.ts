/**
 * A design as a 3D object: what was drawn in the workshop, with everything that holds it together (struts, forks,
 * wheel arches, seats, a dashboard). Built from the same numbers as the physics (`shape.ts`), so what is seen is
 * what is weighed.
 *
 * The object follows the vehicle conventions of the catalog: `userData.wheels` (the driving code turns them),
 * `userData.vehiclePart` on every mesh (damage), `userData.aircraft` (`CraftRig`: propellers, control surfaces…).
 */
import * as THREE from 'three';
import { Kit, M, bake, mesh, type V3 } from '../../catalog/kit';
import { VM, carSeat, lens, mountWheel, steeringWheel } from '../../catalog/items/_vehicleParts';
import type { AircraftMeta } from '../../catalog/items/aircraft/rig';
import type { WheelPart } from '../../catalog/types';
import { inLine, pairOf, styleOf, type CraftDesign, type WingDesign } from '../design';
import { type BodyMaterialId } from '../tables';
import { balloonAxes, boundsOf, floatRadius, sailSize, seatPlace, sectionAt, wingAt } from '../shape';
import { blades, engineBlock, engineSize, jetPod, outboard, wheelOf, wingPieces } from './parts';
import { Surface, fenderGeometry, houseOf, hullGeometry, openingOf, sheet, wellGeometry, wellsOf, type House, type Well } from './hull';
import { bodyTexture, wingTexture } from './livery';
import { CraftRig } from './rig';

/** what the materials look like unpainted: colour, roughness, metalness, clear coat */
const RAW: Record<BodyMaterialId, [color: string, rough: number, metal: number, coat: number]> = {
  steel: ['#8f959b', 0.42, 0.85, 0],
  alu: ['#c6cace', 0.34, 0.92, 0],
  carbon: ['#26282c', 0.36, 0.25, 1],
  fibre: ['#eceeea', 0.35, 0, 0.7],
  wood: ['#b5854f', 0.6, 0, 0.15],
  plastic: ['#d3d8dc', 0.5, 0, 0],
  fabric: ['#e6dabd', 0.95, 0, 0],
};

export const rawColor = (m: BodyMaterialId): string => RAW[m][0];

/** a material that belongs to this one vehicle (its colours change with every stroke of the brush) */
function skin(d: CraftDesign, color: string, mat: BodyMaterialId, map: THREE.Texture | null): THREE.MeshPhysicalMaterial {
  const f = d.paint.finish;
  const [raw, rough, metal, coat] = RAW[mat];
  const cloth = mat === 'fabric';
  const m = new THREE.MeshPhysicalMaterial({
    color: map ? '#ffffff' : f === 'raw' ? raw : color,
    map,
    roughness: f === 'raw' ? rough : f === 'matte' || cloth ? 0.82 : f === 'metal' ? 0.32 : 0.38,
    metalness: f === 'raw' ? metal : f === 'metal' ? 0.72 : f === 'matte' || cloth ? 0 : 0.12,
    // (always with a clear coat, even an invisible one: one shader program for all of them)
    clearcoat: f === 'raw' ? Math.max(0.01, coat) : f === 'matte' || cloth ? 0.01 : 1,
    clearcoatRoughness: 0.05,
    envMapIntensity: 1.2,
  });
  m.name = 'craft|paint';
  m.userData.instanceOwned = true;
  if (map) m.addEventListener('dispose', () => map.dispose());
  return m;
}

interface Site {
  d: CraftDesign;
  k: Kit;
  sf: Surface;
  paint: THREE.Material;
  house: House;
  iron: THREE.Material;
}

const tag = <T extends THREE.Object3D>(o: T, part: string): T => {
  o.traverse((c) => {
    if ((c as THREE.Mesh).isMesh) c.userData.vehiclePart ??= part;
  });
  return o;
};

/** the nearest point of the body's skin to a part beside, above or below it */
function anchor(sf: Surface, x: number, y: number, z: number): V3 {
  const L = sf.b.len / 2;
  const cz = Math.max(-L * 0.97, Math.min(L * 0.97, z));
  const s = sf.at(cz);
  const top = sf.b.y + s.hi;
  const low = sf.b.y + s.lo;
  if (y > top) return [Math.sign(x) * Math.min(Math.abs(x), s.w * 0.6), sf.deck(cz, Math.min(Math.abs(x), s.w * 0.6)) - 0.02, cz];
  if (y < low) return [Math.sign(x) * Math.min(Math.abs(x), s.w * 0.6), sf.belly(cz, Math.min(Math.abs(x), s.w * 0.6)) + 0.02, cz];
  return [Math.sign(x) * Math.min(Math.abs(x), Math.max(0.02, sf.half(cz, y) - 0.02)), y, cz];
}

const inside = (sf: Surface, x: number, y: number, z: number) => Math.abs(x) < sf.half(z, y);

export function buildCraft(d: CraftDesign): THREE.Group {
  const root = new THREE.Group();
  root.name = d.id;
  const still = new Kit();
  const sf = new Surface(d.body);
  const raw = d.paint.finish === 'raw';
  const ground = raw ? RAW[d.body.mat][0] : d.paint.base;
  const paint = skin(d, d.paint.base, d.body.mat, bodyTexture(d, ground));
  const s: Site = { d, k: still, sf, paint, house: houseOf(d), iron: M.metal('#5d6268', 0.45, 0.85) };

  // ---- the body
  const open = openingOf(d, sf);
  const wells = wellsOf(d, sf);
  const body = mesh(hullGeometry(sf, open, [...wells.values()]), paint);
  body.name = 'hull';
  body.userData.vehiclePart = 'body';
  // (whose skin this is: the workshop asks when a sticker is dropped on it)
  body.userData.skin = 'body';
  root.add(body);

  const painted = new Kit();
  const glass = new Kit();
  const inner = new Kit();
  cabin(s, open, painted, glass, inner);
  const own: THREE.Material[] = [];
  const keep = (m: THREE.Material) => {
    m.userData.instanceOwned = true;
    own.push(m);
  };

  // ---- wheels
  const wheels: WheelPart[] = [];
  const legs: Array<{ obj: THREE.Group; axis: V3 }> = [];
  const lean = inLine(d);
  const steers = d.wheels.filter((w) => w.steer);
  const front = lean ? (steers.length ? steers.reduce((a, w) => (w.z > a.z ? w : a)) : null) : null;
  for (const w of d.wheels) {
    const sides: Array<1 | -1> = pairOf(w) === 2 ? [1, -1] : [1];
    const well = wells.get(w.id);
    for (const side of sides) {
      const x = pairOf(w) === 2 ? side * w.x : 0;
      const spin = wheelOf(w, side, d.paint.rims);
      if (lean && w === front) {
        wheels.push(fork(s, root, spin, w.r, w.w, w.z));
        continue;
      }
      let host: THREE.Object3D = root;
      const folds = w.retract && !well;
      if (folds) {
        const a = anchor(sf, x, w.r * 2 + 0.2, w.z);
        const leg = new THREE.Group();
        leg.position.set(a[0], a[1], a[2]);
        root.add(leg);
        // (the leg's own frame starts where it is hinged)
        const shift = new THREE.Group();
        shift.position.set(-a[0], -a[1], -a[2]);
        leg.add(shift);
        legs.push({ obj: leg, axis: [1, 0, 0] });
        host = shift;
      }
      const part = mountWheel(host, spin, w.r, x, w.z, w.steer);
      wheels.push(part);
      if (well) arch(s, well, side, w.tyre === 'offroad' || w.tyre === 'fat', w.x + w.w / 2 + 0.015);
      else {
        const k = folds ? new Kit() : still;
        suspension(s, k, w, x, lean);
        if (folds) host.add(tag(bake(k.g), 'trim'));
      }
    }
  }
  // ---- engines
  const spins: Array<() => void> = [];
  let rig: CraftRig;
  for (const e of d.engines)
    for (const side of pairOf(e) === 2 ? ([1, -1] as const) : ([1] as const)) {
      const x = pairOf(e) === 2 ? side * e.x : 0;
      const size = engineSize(e, lean);
      const hidden = inside(sf, Math.abs(x) + size.w * 0.42, e.y - size.h * 0.4, e.z) && inside(sf, Math.abs(x) + size.w * 0.42, e.y + size.h * 0.45, e.z);
      if (e.kind === 'jet') {
        if (hidden) nozzle(s, e.y, size.w / 2);
        else jetPod(still, e, x, M.metal('#cfd3d8', 0.28, 0.9));
        if (!inside(sf, x, e.y, e.z)) strut(s, [x, e.y, e.z], 0.1);
      } else if (e.out === 'wheels') {
        if (!hidden) engineBlock(still, e, x, lean);
        if (!hidden && !inside(sf, x, e.y + size.h * 0.3, e.z)) strut(s, [x, e.y, e.z], 0.03);
      } else if (e.out === 'water') {
        outboard(still, e, x, (p) => {
          const g = blades({ d: Math.min(0.42, 0.22 + e.kw * 0.0012), blades: 3, out: 'water', push: true }, true);
          g.position.set(...p);
          root.add(tag(g, 'trim'));
          spins.push(() => rig.spin(g, 'water', [0, 0, 1], 0.2, 1));
        });
      } else if (e.out === 'prop') {
        const dir = e.push ? -1 : 1;
        const at: V3 = [x, e.y, e.z + dir * (size.l / 2 + 0.06)];
        if (!hidden || Math.abs(x) > 0.02) {
          // a cowling round the engine
          const r = Math.max(size.w, size.h) * 0.56;
          const g = new THREE.LatheGeometry([[0, -0.62], [r * 0.45, -0.58], [r * 0.85, -0.3], [r, 0.1], [r * 0.95, 0.38], [r * 0.7, 0.5], [0, 0.52]].map(([a, b]) => new THREE.Vector2(a, b * (size.l + 0.2))), 24).rotateX(Math.PI / 2);
          if (dir < 0) g.rotateY(Math.PI);
          still.add(mesh(g, M.paint(raw ? RAW[d.body.mat][0] : d.paint.second, 0.35)), x, e.y, e.z);
          if (!inside(sf, x, e.y, e.z)) strut(s, [x, e.y, e.z], 0.055);
        }
        // the shaft reaches out of the nose
        const L = sf.face(dir > 0 ? 1 : 0, Math.abs(x), e.y);
        if (Math.abs(x) < 0.1 && inside(sf, x, e.y, at[2]) ) at[2] = L + dir * 0.07;
        const g = blades(e);
        g.position.set(...at);
        root.add(tag(g, 'trim'));
        spins.push(() => rig.spin(g, 'prop', [0, 0, 1], e.d / 2, side));
      } else {
        const top = e.y + e.shaft;
        if (!hidden) {
          still.cyl(size.w * 0.5, size.h, M.metal('#565b62', 0.45, 0.8), x, e.y - size.h / 2, e.z, size.w * 0.42, 18);
          if (!inside(sf, x, e.y, e.z)) strut(s, [x, e.y - size.h * 0.2, e.z], Math.min(0.07, 0.03 + e.d * 0.012));
        }
        still.rod([x, e.y, e.z], [x, top, e.z], Math.min(0.07, 0.015 + e.d * 0.006), s.iron);
        if (e.d > 3.5) for (const a of [0.2, -0.2]) still.rod([x, e.y, e.z + a * 1.4], [x, top - 0.14, e.z + a * 0.3], 0.018, s.iron);
        const g = blades(e);
        g.position.set(x, top, e.z);
        root.add(tag(g, 'trim'));
        spins.push(() => rig.spin(g, 'rotor', [0, 1, 0], e.d / 2, side));
      }
    }
  exhaust(s, wells);

  // ---- wings
  const flaps: Array<{ obj: THREE.Object3D; axis: THREE.Vector3; w: WingDesign; side: 1 | -1; z: number }> = [];
  for (const w of d.wings) {
    const wmat = raw ? RAW[w.mat][0] : d.paint.wings;
    const mat = skin(d, d.paint.wings, w.mat, wingTexture(d, w, wmat));
    for (const side of w.up && w.x <= 0.02 ? ([1] as const) : ([1, -1] as const)) {
      for (const p of wingPieces(w, side)) {
        const m = mesh(p.geo, mat);
        m.userData.vehiclePart = 'body';
        m.userData.skin = w.id;
        if (p.hinge) {
          const g = new THREE.Group();
          g.position.set(...p.hinge.at);
          g.add(m);
          root.add(g);
          flaps.push({ obj: g, axis: p.hinge.axis, w, side, z: p.hinge.at[2] });
        } else root.add(m);
      }
    }
    holdWing(s, w);
  }
  // ---- everything else
  for (const x of d.extras) {
    if (x.kind === 'tailrotor') {
      const g = blades({ d: x.size, blades: 3, out: 'rotor', push: false }, true);
      const wrap = new THREE.Group();
      g.rotation.y = Math.PI / 2;
      wrap.add(g);
      const h = Math.max(0.12, sf.half(Math.max(-d.body.len / 2, x.z), x.y) + 0.1);
      wrap.position.set(h, x.y, x.z);
      root.add(tag(wrap, 'trim'));
      still.rod([0, x.y, x.z], [h, x.y, x.z], 0.03, s.iron);
      if (!inside(sf, 0, x.y, x.z)) strut(s, [0, x.y, x.z], 0.05);
      spins.push(() => rig.spin(wrap, 'tail', [1, 0, 0], x.size / 2, 1));
    } else if (x.kind === 'balloon') {
      const { r, l } = balloonAxes(x.size);
      const g = new THREE.SphereGeometry(1, 36, 22).rotateX(Math.PI / 2);
      const bag = mesh(g, skin(d, d.paint.wings, 'fabric', null));
      bag.scale.set(r, r, l);
      bag.position.set(0, x.y, x.z);
      bag.userData.vehiclePart = 'body';
      root.add(bag);
      const line = M.paint(d.paint.second, 0.6);
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI;
        const t = mesh(new THREE.TorusGeometry(1, 0.007, 5, 56), line);
        t.scale.set(l * 1.002, r * 1.002, (r + l) / 2);
        t.rotation.set(0, Math.PI / 2, 0);
        const turn = new THREE.Group();
        turn.rotation.z = a;
        turn.add(t);
        still.add(turn, 0, x.y, x.z);
      }
      for (const sx of [1, -1]) for (const f of [-0.42, 0, 0.42]) {
        const z = x.z + f * Math.min(l * 1.5, d.body.len);
        const drop = Math.sqrt(Math.max(0, 1 - ((z - x.z) / l) ** 2 - 0.3 ** 2));
        still.rod([sx * r * 0.3, x.y - r * drop, z], anchor(sf, sx * 0.4, 99, z), 0.012, M.metal('#3b3e44', 0.6, 0.4), 0.012, 5);
      }
    } else if (x.kind === 'floats' || x.kind === 'skids') runners(s, x.kind, Math.max(0.3, x.x), x.z, x.size);
    else if (x.kind === 'sail') sail(s, x.y, x.z, x.size, root);
    else {
      const side = x.x > 0.02 ? [x.x, -x.x] : [0];
      const r = x.kind === 'fuel' ? Math.cbrt((x.size / side.length / 780) / (Math.PI * 3)) + 0.02 : 0;
      const b = Math.cbrt(x.size / side.length / 9000);
      for (const px of side) {
        if (inside(sf, Math.abs(px) + (r || b * 0.5), x.y, x.z)) continue;
        if (x.kind === 'fuel') still.add(mesh(new THREE.CapsuleGeometry(r, r * 3, 6, 18).rotateX(Math.PI / 2), M.paint('#c43b2f', 0.4)), px, x.y, x.z);
        else still.rbox(b, b, b, 0.02, M.metal('#55585e', 0.7, 0.7), px, x.y - b / 2, x.z, 1);
        if (!inside(sf, px, x.y, x.z)) strut(s, [px, x.y, x.z], 0.025);
      }
    }
  }
  lights(s, open !== null);

  root.add(tag(bake(still.g), 'trim'));
  if (painted.g.children.length) root.add(tag(bake(painted.g), 'body'));
  if (glass.g.children.length) {
    const g = tag(bake(glass.g), 'glass');
    g.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) o.castShadow = false;
    });
    root.add(g);
  }
  root.add(tag(bake(inner.g), 'interior'));

  // ---- what moves
  const bounds = boundsOf(d);
  const style = styleOf(d);
  const mid = d.body.y + (sf.at(0).hi + sf.at(0).lo) / 2;
  const tip: V3 = [d.body.len ? sf.at(0).w : 0.4, mid, 0];
  for (const w of d.wings) {
    if (w.up) continue;
    const p = wingAt(w, 1, 1);
    if (p.x > tip[0]) tip.splice(0, 3, p.x, p.y, p.z);
  }
  const lamp: V3 = d.wings.some((w) => !w.up && w.role === 'wing') ? [tip[0], tip[1], tip[2]] : [sf.half(0, mid) + 0.02, mid, 0];
  // (what bumps into walls first: wing tips, or the rotors)
  for (const e of d.engines) if (e.out === 'rotor' && e.x + e.d / 2 > tip[0]) tip.splice(0, 3, e.x + e.d / 2, e.y + e.shaft, e.z);
  const meta: AircraftMeta = {
    size: [bounds.w, bounds.h, bounds.z1 - bounds.z0],
    extent: [bounds.w, bounds.h, bounds.z1 - bounds.z0],
    seat: null,
    lights: { left: tip, right: [-tip[0], tip[1], tip[2]], tail: [0, d.body.y + (sectionAt(d.body.st, 0).hi + sectionAt(d.body.st, 0).lo) / 2, sf.face(0, 0, d.body.y) - 0.02], beacon: [0, bounds.h, 0], nose: [0, d.body.y, bounds.z1] },
    parts: {},
  };
  rig = new CraftRig(root, meta, style === 'hover' ? 'helicopter' : 'plane', wheels, keep);
  for (const f of spins) f();
  const elevator = d.wings.some((w) => !w.up && w.ctrl && (w.role === 'tail' || w.role === 'canard'));
  const cz = seatPlace(d).z;
  for (const f of flaps) {
    const behind = f.z < cz ? -1 : 1;
    const vee = !f.w.up && Math.abs(f.w.dihedral) > 24;
    const mix: [number, number, number] = f.w.up ? [0, 0, -behind] : f.w.role === 'wing' ? [elevator ? 0 : f.z < cz ? -1 : 1, f.side, 0] : [behind, 0, vee ? f.side * 0.7 * behind : 0];
    rig.flap(f.obj, f.axis, mix);
  }
  for (const l of legs) rig.leg(l.obj, l.axis);
  const flying = style !== 'drive';
  rig.lamps(flying ? { left: lamp, right: [-lamp[0], lamp[1], lamp[2]], tail: meta.lights.tail } : null);
  root.userData.wheels = wheels;
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    m.userData.vehiclePart ??= 'trim';
    if (m.userData.vehiclePart !== 'glass' && !(m.material as THREE.Material).transparent) {
      m.castShadow = true;
      m.receiveShadow = true;
    }
  });
  for (const w of wheels)
    w.spin.traverse((o) => {
      if (!(o as THREE.Mesh).isMesh) return;
      o.userData.vehiclePart = 'wheel';
      // (the same few wheel shapes serve every vehicle)
      o.userData.sharedGeo = true;
    });
  return root;
}

// ---- pieces ----------------------------------------------------------------------------------------------

function strut(s: Site, p: V3, r: number): void {
  const a = anchor(s.sf, p[0], p[1], p[2]);
  const len = Math.hypot(a[0] - p[0], a[1] - p[1], a[2] - p[2]);
  if (len < 0.03) return;
  s.k.rod(a, p, r, s.iron);
}

/** the wheel arch: dark inside, a lip round it */
function arch(s: Site, w: Well, side: 1 | -1, wide: boolean, reach: number): void {
  if (w.half) return;
  const f = fenderGeometry(s.sf, w, reach, side);
  const { liner, lip } = wellGeometry(s.sf, w, side);
  if (lip.length < 3) return;
  const m = mesh(liner, VM.trim());
  m.castShadow = false;
  s.k.add(m);
  if (!f) {
    s.k.tube(lip, wide ? 0.032 : 0.013, VM.trim(), { seg: 28, radial: 6 });
    return;
  }
  const over = mesh(f.shell, s.paint);
  over.userData.vehiclePart = 'body';
  s.k.add(over);
  const under = mesh(f.under, VM.trim());
  under.castShadow = false;
  s.k.add(under);
  s.k.tube(f.edge, wide ? 0.024 : 0.01, VM.trim(), { seg: 28, radial: 6 });
}

/** what holds a wheel that stands beside or under the body */
function suspension(s: Site, k: Kit, w: CraftDesign['wheels'][number], x: number, lean: boolean): void {
  const { sf } = s;
  const side = Math.sign(x) || 1;
  const steel = M.metal('#8d9298', 0.4, 0.85);
  if (lean) {
    // a swing arm on both sides of the wheel, up to the body, and the shock absorbers
    const L = sf.b.len / 2;
    const dir = w.z < 0 ? 1 : -1;
    const z = Math.max(-L * 0.9, Math.min(L * 0.9, w.z + dir * w.r * 1.5));
    const g = w.w / 2 + 0.045;
    for (const q of [1, -1]) {
      k.rod([q * g, w.r, w.z], [q * g * 0.9, Math.max(sf.belly(z, 0) + 0.05, w.r), z], 0.022, steel, 0.026);
      const zt = Math.max(-L * 0.85, Math.min(L * 0.85, w.z + dir * w.r * 0.55));
      k.rod([q * g, w.r + 0.02, w.z + dir * 0.04], [q * g * 0.9, Math.max(w.r + 0.12, sf.belly(zt, 0) + 0.04), zt], 0.016, VM.chrome());
    }
    // a mudguard
    const a0 = dir > 0 ? 0.35 : -0.6;
    const pts: V3[] = [];
    for (let i = 0; i <= 8; i++) {
      const a = Math.PI / 2 + (dir > 0 ? 1 : -1) * (a0 + i * 0.16) * 0.9;
      pts.push([0, w.r + Math.sin(a) * (w.r + 0.05), w.z + Math.cos(a) * (w.r + 0.05)]);
    }
    const guard = k.tube(pts, w.w / 2 + 0.02, M.paint(s.d.paint.base, 0.35), { seg: 16, radial: 6 });
    guard.scale.x = 1;
    return;
  }
  if (Math.abs(x) < 0.02) {
    // a wheel in the middle: a fork from above
    const a = anchor(sf, 0, 99, w.z);
    const low = Math.abs(w.z) < sf.b.len / 2 ? sf.belly(w.z, 0) : a[1];
    const g = w.w / 2 + 0.03;
    const top = Math.max(w.r * 2 + 0.06, Math.min(low + 0.05, w.r * 2 + 1.4));
    for (const q of [1, -1]) {
      k.rod([q * g, w.r, w.z], [q * g, w.r * 2 + 0.03, w.z], 0.016, steel);
      k.rod([q * g, w.r * 2 + 0.03, w.z], [0, w.r * 2 + 0.05, w.z], 0.018, steel);
    }
    k.rod([0, w.r * 2 + 0.04, w.z], [0, top, a[2]], 0.032, steel);
    return;
  }
  const hub: V3 = [x - side * (w.w / 2 + 0.01), w.r, w.z];
  const z = Math.max(-sf.b.len / 2 + 0.1, Math.min(sf.b.len / 2 - 0.1, w.z));
  const s0 = sf.at(z);
  const low = sf.b.y + s0.lo;
  if (low > w.r * 1.3) {
    // under it: a leg
    const a: V3 = [side * Math.min(Math.abs(hub[0]), s0.w * 0.72), 0, z];
    a[1] = sf.belly(z, Math.abs(a[0])) + 0.03;
    k.rod(a, [hub[0], w.r + 0.02, w.z], 0.034, steel, 0.024);
    k.rod([hub[0], w.r, w.z], [x, w.r, w.z], 0.024, steel);
    const b: V3 = [side * Math.min(Math.abs(hub[0]), s0.w * 0.72), 0, Math.max(-sf.b.len / 2 + 0.05, z - 0.45)];
    b[1] = sf.belly(b[2], Math.abs(b[0])) + 0.03;
    k.rod(b, [hub[0], w.r + 0.03, w.z], 0.016, steel);
    return;
  }
  // beside it: two wishbones and a spring
  for (const [dy, r] of [[-0.35, 0.016], [0.35, 0.014]] as const)
    for (const dz of [0.2, -0.2]) {
      const y = Math.max(low + 0.05, Math.min(sf.b.y + s0.hi - 0.05, w.r + dy * w.r * 0.8));
      const zz = Math.max(-sf.b.len / 2 + 0.05, Math.min(sf.b.len / 2 - 0.05, z + dz));
      k.rod([side * Math.max(0.03, sf.half(zz, y) - 0.03), y, zz], [hub[0], w.r + dy * w.r * 0.6, w.z], r, steel, r, 8);
    }
  k.rod([side * Math.max(0.03, sf.half(z, Math.min(sf.b.y + s0.hi - 0.04, w.r * 1.7)) - 0.02), Math.min(sf.b.y + s0.hi - 0.04, w.r * 1.7), z], [hub[0], w.r * 0.7, w.z], 0.026, M.paint('#d8b21c', 0.4));
  k.rod([hub[0] - side * 0.02, w.r, w.z], [x, w.r, w.z], 0.045, steel, 0.045, 12);
  const wheelHalf = Math.max(0.03, sf.half(z, w.r) - 0.03);
  if (w.drive) k.rod([side * wheelHalf, w.r, z], [hub[0], w.r, w.z], 0.02, s.iron);
}

/** the front of a two-wheeler: fork, handlebars and lamp turn with the wheel about a raked axis */
function fork(s: Site, root: THREE.Object3D, spin: THREE.Object3D, r: number, w: number, z: number): WheelPart {
  const { rake, bar } = barsOf(s.d, r, z);
  const tilt = new THREE.Group();
  tilt.position.set(0, r, z);
  tilt.rotation.x = -rake;
  const pivot = new THREE.Group();
  pivot.name = 'steer';
  tilt.add(pivot);
  const k = new Kit();
  const g = w / 2 + 0.045;
  const chrome = VM.chrome();
  const dark = VM.trim();
  for (const q of [1, -1]) {
    k.rod([q * g, 0, 0], [q * g, bar * 0.62, 0], 0.026, s.iron, 0.024);
    k.rod([q * g, bar * 0.55, 0], [q * g, bar - 0.05, 0], 0.019, chrome);
    // the handlebar reaches back to the rider
    k.tube([[q * 0.02, bar - 0.03, 0], [q * 0.13, bar + 0.03, 0.0], [q * 0.27, bar + 0.05, -0.07], [q * 0.37, bar + 0.03, -0.13]], 0.013, chrome, { seg: 12, radial: 7 });
    k.rod([q * 0.27, bar + 0.05, -0.07], [q * 0.385, bar + 0.028, -0.135], 0.02, dark);
  }
  k.box(g * 2 + 0.06, 0.03, 0.07, s.iron, 0, bar * 0.72, 0);
  k.box(g * 2 + 0.06, 0.03, 0.07, s.iron, 0, bar - 0.06, 0);
  pivot.add(tag(bake(k.g), 'trim'));
  const lamp = new Kit();
  lens(lamp, VM.lamp(), 0, bar * 0.84, 0.1, 0.15, 0.15, 0.04, 'front');
  lamp.add(mesh(new THREE.CylinderGeometry(0.08, 0.06, 0.09, 18).rotateX(Math.PI / 2), dark), 0, bar * 0.84, 0.055);
  pivot.add(tag(lamp.g, 'light-front'));
  // mudguard over the wheel
  const guard = new Kit();
  const pts: V3[] = [];
  for (let i = 0; i <= 8; i++) {
    const a = Math.PI / 2 - 0.55 + i * 0.19;
    pts.push([0, Math.sin(a) * (r + 0.05), Math.cos(a) * (r + 0.05)]);
  }
  guard.tube(pts, w / 2 + 0.018, M.paint(s.d.paint.base, 0.35), { seg: 16, radial: 6 });
  pivot.add(tag(guard.g, 'body'));
  pivot.add(spin);
  root.add(tilt);
  // the head: between the body and the fork
  const top: V3 = [0, r + Math.cos(rake) * bar * 0.72, z - Math.sin(rake) * bar * 0.72];
  s.k.rod(anchor(s.sf, 0, Math.min(top[1], s.sf.b.y + s.sf.at(z).hi), top[2] - 0.1), top, 0.035, s.iron);
  s.k.rod(anchor(s.sf, 0, s.sf.b.y, top[2] - 0.25), [0, r + Math.cos(rake) * bar * 0.62, z - Math.sin(rake) * bar * 0.62], 0.028, s.iron);
  return { spin, radius: r, steer: pivot };
}

/** how far the fork leans back and how long it is, up to the handlebar */
export function barsOf(d: CraftDesign, r: number, z: number): { rake: number; bar: number; y: number; z: number } {
  const seat = seatPlace(d);
  const y = Math.max(seat.y + 0.24, r * 2 + 0.12);
  // the grips come within the rider's reach
  const want = Math.max(0.16, Math.min(0.62, (z - (seat.z + 0.62)) / Math.max(0.3, y - r)));
  const rake = Math.atan(want);
  const bar = (y - r) / Math.cos(rake);
  return { rake, bar, y: y + 0.03, z: z - Math.sin(rake) * bar - 0.12 };
}

/** a jet inside the body blows out of the tail, and breathes through scoops on the sides */
function nozzle(s: Site, y: number, r: number): void {
  const { d, sf, k } = s;
  const t = sectionAt(d.body.st, 0);
  const R = Math.min(r * 0.9, Math.max(0.09, Math.min(t.w, (t.hi - t.lo) / 2) * 0.96));
  const cy = Math.max(d.body.y + t.lo + R * 0.6, Math.min(d.body.y + t.hi - R * 0.6, y));
  const z = -d.body.len / 2;
  const lathe = (pts: Array<[number, number]>) => new THREE.LatheGeometry(pts.map(([a, b]) => new THREE.Vector2(a, b)), 28).rotateX(Math.PI / 2);
  const depth = sf.dome(0).depth;
  const out = z - depth - 0.14;
  k.add(mesh(lathe([[R * 0.86, out], [R * 1.02, z - depth * 0.2], [R * 1.04, z + 0.12]]), M.metal('#8a8783', 0.35)), 0, cy, 0);
  k.add(mesh(lathe([[R * 1.0, z + 0.05], [R * 0.8, out + 0.004], [R * 0.86, out]]), M.metal('#5a524c', 0.55)), 0, cy, 0);
  k.add(mesh(new THREE.CircleGeometry(R * 0.86, 28).rotateY(Math.PI), VM.trim()), 0, cy, out + 0.05);
  k.add(mesh(new THREE.ConeGeometry(R * 0.36, R * 0.9, 20).rotateX(-Math.PI / 2), M.metal('#6b635c', 0.5)), 0, cy, out + 0.02);
  const sz = Math.max(z + 0.6, -d.body.len * 0.06);
  const st = sf.at(sz);
  const h = (st.hi - st.lo) * 0.42;
  const sy = d.body.y + (st.hi + st.lo) / 2;
  if (h > 0.12) for (const q of [1, -1]) {
    const x = sf.half(sz, sy);
    k.rbox(0.13, h, 0.5, 0.05, M.paint(d.paint.finish === 'raw' ? RAW[d.body.mat][0] : d.paint.second, 0.35), q * (x + 0.02), sy - h / 2, sz - 0.2, 2);
    k.rbox(0.09, h * 0.82, 0.02, 0.03, VM.trim(), q * (x + 0.025), sy - h * 0.41, sz + 0.045, 1);
  }
}

function exhaust(s: Site, wells: Map<string, Well>): void {
  const { d, sf } = s;
  const e = d.engines.find((o) => o.out === 'wheels' && (o.kind === 'petrol' || o.kind === 'sport' || o.kind === 'diesel' || o.kind === 'moped'));
  if (!e) return;
  const tail = sectionAt(d.body.st, 0);
  if (inLine(d)) {
    const z = Math.min(...d.wheels.map((w) => w.z));
    const r = d.wheels.find((w) => w.z === z)!.r;
    const x = -Math.max(0.13, sf.half(0, r) * 0.9 + 0.05);
    s.k.tube([[x * 0.5, e.y - 0.1, e.z + 0.1], [x, r * 0.75, e.z - 0.1], [x, r * 0.8, z + r * 0.9]], 0.02, VM.chrome(), { seg: 14, radial: 8 });
    s.k.rod([x, r * 0.8, z + r * 0.95], [x, r * 1.15, z - r * 0.25], 0.045, VM.chrome(), 0.05, 14);
    return;
  }
  if (!wells.size && tail.w < 0.3) return;
  const y = d.body.y + tail.lo + 0.02;
  const z = -d.body.len / 2;
  for (const q of e.kw > 110 ? [1, -1] : [-1]) {
    const x = q * tail.w * 0.55;
    s.k.add(mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.3, 14, 1, true).rotateX(Math.PI / 2), VM.chrome()), x, y, z + 0.06);
    s.k.add(mesh(new THREE.CircleGeometry(0.032, 14).rotateY(Math.PI), VM.trim()), x, y, z - 0.05);
  }
}

/** struts of wings that do not touch the body */
function holdWing(s: Site, w: WingDesign): void {
  const { d, sf, house } = s;
  const steel = M.metal('#9aa0a6', 0.35, 0.8);
  if (w.up) {
    if (w.x > 0.02) {
      // fins on the wing tips stand on the wing; others get a strut
      const near = d.wings.some((o) => !o.up && Math.abs(wingAt(o, 1, 1).x) > w.x - 0.1 && Math.abs(o.z - w.z) < 1.2);
      if (!near && !inside(sf, w.x, w.y, w.z)) for (const q of [1, -1]) strut(s, [q * w.x, w.y + 0.05, w.z], 0.03);
    } else if (!inside(sf, 0, w.y, w.z) && w.y > sf.deck(Math.max(-sf.b.len / 2, Math.min(sf.b.len / 2, w.z)), 0) + 0.02) strut(s, [0, w.y + 0.04, w.z], 0.035);
    return;
  }
  const L = sf.b.len / 2;
  const cz = Math.max(-L * 0.96, Math.min(L * 0.96, w.z));
  const deck = sf.deck(cz, 0);
  const low = sf.belly(cz, 0);
  const roofed = (d.cabin.kind === 'closed' || d.cabin.kind === 'bubble') && cz > house.r0 - 0.1 && cz < house.r1 + 0.1;
  const top = roofed ? house.top : deck;
  const di = (w.dihedral * Math.PI) / 180;
  const at = (q: number, x: number, dz: number): V3 => [q * x, w.y + Math.tan(di) * x, w.z + dz * w.chord];
  if (w.y > top + 0.03 || w.y < low - 0.03) {
    const above = w.y > top;
    const x = Math.min(w.span * 0.28, Math.max(0.12, sf.at(cz).w * (w.role === 'spoiler' ? 0.72 : 0.6)));
    const small = w.role === 'spoiler' || w.span < 2.5;
    for (const q of [1, -1])
      for (const dz of small ? [0.05] : [0.22, -0.2]) {
        const p = at(q, x, dz);
        const zz = Math.max(-L * 0.96, Math.min(L * 0.96, p[2]));
        const foot: V3 = [q * Math.min(x, sf.at(zz).w * 0.8), 0, zz];
        foot[1] = above ? (roofed ? house.top - 0.03 : sf.deck(zz, Math.abs(foot[0])) - 0.02) : sf.belly(zz, Math.abs(foot[0])) + 0.02;
        s.k.beam(foot, p, small ? 0.02 : 0.03, small ? 0.09 : 0.05, small ? VM.trim() : steel);
      }
  }
  // long wings above the body are braced; two wings above each other are held apart
  if (w.role === 'wing') {
    const other = d.wings.find((o) => o !== w && o.role === 'wing' && !o.up && o.y < w.y - 0.5 && Math.abs(o.z - w.z) < 1.5 && Math.abs(o.span - w.span) < w.span * 0.6);
    if (other) {
      const x = Math.min(w.span, other.span) * 0.37;
      const oy = other.y + Math.tan((other.dihedral * Math.PI) / 180) * x;
      for (const q of [1, -1]) {
        for (const dz of [0.24, -0.24]) s.k.beam([q * x, oy, other.z + dz * other.chord], at(q, x, dz), 0.022, 0.05, steel);
        const inx = Math.max(0.3, sf.at(cz).w * 0.8);
        for (const [a, b] of [[at(q, inx, 0.1), [q * x, oy, other.z] as V3], [at(q, x, 0.1), [q * inx, other.y, other.z] as V3]] as const) s.k.rod(a, b, 0.004, steel, 0.004, 4);
      }
    } else if (w.y > deck + 0.25 && w.span > 5 && w.mat !== 'carbon') {
      const x = w.span * 0.26;
      for (const q of [1, -1]) s.k.beam([q * Math.max(0.05, sf.at(cz).w - 0.03), sf.b.y + sf.at(cz).lo * 0.4, cz], at(q, x, 0.05), 0.03, 0.08, steel);
    }
  }
  if (w.role === 'spoiler') {
    // end plates
    for (const q of [1, -1] as const) {
      const p = wingAt(w, 1, q);
      s.k.box(0.012, 0.16 + p.chord * 0.25, p.chord * 1.15, M.paint(d.paint.second, 0.4), p.x, p.y - 0.07 - p.chord * 0.1, p.z);
    }
  }
}

function runners(s: Site, kind: 'floats' | 'skids', x: number, z: number, len: number): void {
  const { sf, d } = s;
  const steel = M.metal('#a3a8ae', 0.35, 0.8);
  if (kind === 'skids') {
    for (const q of [1, -1]) {
      s.k.tube([[q * x, 0.035, z - len / 2], [q * x, 0.03, z], [q * x, 0.03, z + len * 0.36], [q * x, 0.1, z + len * 0.47], [q * x, 0.24, z + len * 0.52]], 0.028, steel, { seg: 22, radial: 8 });
      for (const f of [-0.24, 0.24]) s.k.rod([q * x, 0.04, z + f * len], anchor(sf, q * Math.min(x, 0.6), 0, z + f * len), 0.024, steel);
    }
    return;
  }
  const r = floatRadius(len);
  const shell = M.paint(d.paint.finish === 'raw' ? '#c6cace' : d.paint.wings, 0.35);
  const keel = M.paint(d.paint.second, 0.4);
  for (const q of [1, -1]) {
    // a boat-shaped pontoon: a rising bow, a step under the middle
    const shape = (u: number): [half: number, top: number, low: number, z: number] => {
      const nose = Math.max(0, (u - 0.72) / 0.28);
      const tail = Math.max(0, (0.3 - u) / 0.3);
      return [r * Math.sqrt(Math.max(0.0004, 1 - nose ** 2.2)) * (1 - 0.45 * tail), 2 * r * (1 - 0.1 * tail) - 0.15 * r * nose, 2 * r * (0.75 * nose ** 2 + 0.55 * tail ** 1.5 + (u < 0.48 ? 0.06 : 0)), z + (u - 0.5) * len];
    };
    const at = (u: number, v: number): V3 => {
      const [h, t, l, zz] = shape(u);
      const a = v * Math.PI * 2;
      const c = Math.cos(a);
      return [q * x + Math.sin(a) * h, c > 0 ? (t + l) / 2 + (c ** 0.5 * (t - l)) / 2 : (t + l) / 2 + (c * (t - l)) / 2, zz];
    };
    s.k.add(mesh(sheet(22, 18, at, undefined, false), shell));
    s.k.tube([0.5, 0.65, 0.8, 0.9, 0.98].map((u) => { const [, , l, zz] = shape(u); return [q * x, l - 0.004, zz] as V3; }), 0.018, keel, { seg: 14, radial: 5 });
    for (const f of [-0.17, 0.2]) {
      s.k.rod([q * x, 2 * r - 0.03, z + f * len], anchor(sf, q * Math.min(x, 0.5), 0, z + f * len * 0.8), 0.028, steel);
      s.k.rod([q * x, 2 * r - 0.03, z + f * len], anchor(sf, q * Math.min(x, 0.5), 0, z + f * len * 0.2), 0.016, steel);
    }
  }
  for (const f of [-0.2, 0.22]) s.k.rod([-x, 2 * r - 0.02, z + f * len], [x, 2 * r - 0.02, z + f * len], 0.022, steel);
}

function sail(s: Site, y: number, z: number, area: number, root: THREE.Object3D): void {
  const { h, foot } = sailSize(area);
  const { d } = s;
  const alu = M.metal('#c2c6ca', 0.35, 0.8);
  s.k.rod([0, y - 0.1, z], [0, y + h, z], 0.045, alu, 0.03, 12);
  s.k.rod([0, y + 0.55, z - 0.04], [0, y + 0.5, z - foot], 0.03, alu, 0.025, 10);
  const cloth = skin(d, d.paint.wings, 'fabric', null);
  cloth.side = THREE.DoubleSide;
  const g = sheet(8, 12, (u, v) => {
    const w = foot * 0.97 * (1 - v) ** 0.85;
    return [Math.sin(u * Math.PI) * 0.1 * w, y + 0.6 + v * (h - 0.68), z - 0.05 - u * w];
  });
  const m = mesh(g, cloth);
  m.userData.vehiclePart = 'body';
  root.add(m);
  // battens in the second colour
  for (const v of [0.25, 0.5, 0.75]) {
    const w = foot * 0.97 * (1 - v) ** 0.85;
    s.k.tube([0, 0.33, 0.66, 1].map((u) => [Math.sin(u * Math.PI) * 0.1 * w, y + 0.6 + v * (h - 0.68), z - 0.05 - u * w] as V3), 0.012, M.paint(d.paint.second, 0.5), { seg: 8, radial: 4 });
  }
  const L = s.sf.b.len / 2;
  for (const p of [[0, s.sf.deck(L * 0.95, 0), L * 0.95], [s.sf.at(z).w * 0.9, s.sf.b.y + s.sf.at(z).hi * 0.9, z - 0.2], [-s.sf.at(z).w * 0.9, s.sf.b.y + s.sf.at(z).hi * 0.9, z - 0.2]] as V3[]) s.k.rod(p, [0, y + h * 0.96, z], 0.006, alu, 0.006, 4);
}

function lights(s: Site, seated: boolean): void {
  const { d, sf, k } = s;
  if (styleOf(d) !== 'drive' || inLine(d) || !d.wheels.length) return;
  for (const end of [1, 0] as const) {
    const st = sectionAt(d.body.st, end);
    const h = st.hi - st.lo;
    const x = st.w * (st.w > 0.4 ? 0.7 : 0.5);
    const y = d.body.y + (st.hi + st.lo) / 2 + h * (end ? 0.12 : 0.18);
    const w = Math.min(0.24, st.w * 0.46);
    const t = Math.min(0.13, h * 0.36);
    if (w < 0.05 || t < 0.04) continue;
    for (const q of [1, -1]) {
      const m = lens(k, end ? VM.lamp() : VM.tail(), q * x, y, sf.face(end, x, y) + (end ? -0.01 : 0.01), w, t, 0.022, end ? 'front' : 'rear');
      m.userData.vehiclePart = end ? 'light-front' : 'light-rear';
    }
    if (end && st.w > 0.45 && h > 0.22 && seated) {
      // the grille
      const gy = y - h * 0.32;
      const gw = st.w * 0.85;
      const z = sf.face(1, gw / 2, gy) - 0.004;
      k.rbox(gw, Math.min(0.16, h * 0.32), 0.03, 0.02, VM.trim(), 0, gy - Math.min(0.08, h * 0.16), z, 1);
      for (let i = 0; i < 3; i++) k.box(gw * 0.94, 0.008, 0.008, VM.chrome(), 0, gy - Math.min(0.05, h * 0.1) + i * Math.min(0.045, h * 0.09), z + 0.016);
    }
  }
}

/** seats, floor, dashboard, windows and roof */
function cabin(s: Site, open: ReturnType<typeof openingOf>, painted: Kit, glass: Kit, inner: Kit): void {
  const { d, sf, house: h, paint } = s;
  const c = d.cabin;
  const seat = seatPlace(d);
  const cushion = VM.seatLeather(d.paint.seats);
  const dark = VM.cabin('#2e3036');
  if (c.kind === 'saddle') {
    // a long saddle that follows the back of the body
    const L = Math.min(c.len, d.body.len * 0.8);
    const pts: V3[] = [];
    for (let i = 0; i <= 6; i++) {
      const z = c.z - L * 0.55 + (L * 0.85 * i) / 6;
      pts.push([0, sf.deck(Math.max(-d.body.len / 2, Math.min(d.body.len / 2, z)), 0) + 0.02 + (i === 0 ? 0.05 : 0), z]);
    }
    const m = inner.tube(pts, 0.075, cushion, { seg: 18, radial: 10 });
    m.scale.x = Math.min(2, Math.max(1.35, sf.at(c.z).w * 8));
    return;
  }
  if (c.kind === 'none') {
    carSeat(inner, 0, seat.z, seat.y, cushion, 0.42, seat.y - 0.08, false);
    return;
  }
  const driver = seatX(d);
  if (open) {
    // the tub: floor and walls
    const y0 = seat.floor;
    const { z0, z1, x } = open;
    const wall = VM.liner('#4a4d55');
    inner.add(mesh(sheet(1, 1, (u, v) => [(v - 0.5) * 2 * x, y0, z0 + (z1 - z0) * u]), dark));
    for (const q of [1, -1]) inner.add(mesh(sheet(10, 1, (u, v) => { const z = z0 + (z1 - z0) * u; return [q * x, y0 + (sf.deck(z, x) - y0 + 0.002) * v, z]; }, undefined, q < 0), wall));
    for (const [z, f] of [[z0, false], [z1, true]] as const) inner.add(mesh(sheet(6, 1, (u, v) => { const px = (u - 0.5) * 2 * x; return [px, y0 + (sf.deck(z, px) - y0 + 0.002) * v, z]; }, undefined, !f), wall));
    // a soft edge round it
    if (c.kind === 'open') {
      const rim: V3[] = [];
      const N = 7;
      for (let i = 0; i <= N; i++) rim.push([x, sf.deck(z0 + ((z1 - z0) * i) / N, x) + 0.004, z0 + ((z1 - z0) * i) / N]);
      for (let i = 1; i < 4; i++) rim.push([x - (2 * x * i) / 4, sf.deck(z1, x - (2 * x * i) / 4) + 0.004, z1]);
      for (let i = N; i >= 0; i--) rim.push([-x, sf.deck(z0 + ((z1 - z0) * i) / N, x) + 0.004, z0 + ((z1 - z0) * i) / N]);
      for (let i = 1; i < 4; i++) rim.push([-x + (2 * x * i) / 4, sf.deck(z0, -x + (2 * x * i) / 4) + 0.004, z0]);
      inner.tube(rim, 0.016, VM.trim(), { closed: true, seg: 64, radial: 6, tension: 0.95 });
    }
    // seats: rows of up to three
    const row = c.seats > 2 ? 0.62 : 0.5;
    const width = Math.min(0.5, x * 1.9);
    const across = Math.max(1, Math.min(3, Math.floor((2 * x + 0.06) / 0.5)));
    let left = c.seats;
    for (let r = 0; r < 4 && left > 0; r++) {
      const n = Math.min(left, r === 0 && c.seats > across ? Math.min(2, across) : across);
      const z = seat.z - r * 0.82;
      if (r > 0 && z < z0 + 0.32) break;
      for (let i = 0; i < n; i++) {
        const px = n === 1 ? (r === 0 ? driver : 0) : n === 2 ? (i ? -1 : 1) * (r === 0 && driver ? Math.abs(driver) : x * 0.5) : (i - 1) * x * 0.64;
        carSeat(inner, px, z, seat.y, cushion, Math.min(width, n > 1 ? (1.8 * x) / n : width), y0, c.kind !== 'bubble' && row > 0);
      }
      left -= n;
    }
    // the dashboard and what is held
    const dz = Math.min(z1 - 0.08, seat.z + 0.72);
    if (dz - seat.z > 0.45) {
      const top = Math.min(sf.deck(dz, 0) - 0.02, seat.y + 0.5);
      inner.rbox(2 * x - 0.02, 0.2, 0.16, 0.04, dark, 0, top - 0.2, dz, 1);
      for (const q of [0.09, -0.09]) inner.add(mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.012, 18).rotateX(Math.PI / 2 - 0.3), M.paint('#e8ebee', 0.4)), driver + q, top - 0.07, dz - 0.085);
    }
    if (styleOf(d) === 'drive') steeringWheel(inner, driver, seat.z, seat.y, 0.42, 0.165, Math.max(0.12, dz - seat.z - 0.45), 0.46, 0.4);
    else {
      inner.rod([driver, y0, seat.z + 0.42], [driver, seat.y + 0.26, seat.z + 0.34], 0.014, dark);
      inner.rod([driver, seat.y + 0.24, seat.z + 0.342], [driver, seat.y + 0.36, seat.z + 0.33], 0.022, VM.rubber());
    }
  }
  const tint = M.glass(d.paint.glass, 0.34);
  const seal = VM.trim();
  const uv = (p: V3): [number, number] => sf.uvTop(Math.max(-d.body.len / 2, Math.min(d.body.len / 2, p[2])), p[0]);
  if (c.kind === 'open') {
    // a little windscreen
    const hh = Math.min(c.h, 0.46);
    const w = Math.max(0.16, h.wb * 0.9);
    const screen = (u: number, v: number): V3 => {
      const q = (u - 0.5) * 2;
      const x = q * w * (1 - 0.12 * v);
      return [x, sf.deck(h.z1, x) - 0.01 + hh * v * (1 - 0.18 * q * q), h.z1 + 0.05 - 0.22 * q * q * w - hh * 0.62 * v];
    };
    glass.add(mesh(sheet(10, 4, screen), tint));
    inner.tube(Array.from({ length: 9 }, (_, i) => screen(i / 8, 1)), 0.009, seal, { seg: 18, radial: 5 });
    if (d.base === 'car' && d.wheels.length) {
      // a hoop behind the driver
      const z = seat.z - 0.36;
      const r = Math.min(0.26, h.wb * 0.6);
      const y = sf.deck(z, r) - 0.03;
      const topY = Math.max(seat.y + 0.98, y + 0.2);
      inner.tube([[r, y, z], [r * 0.95, (y + topY) / 2, z], [r * 0.5, topY - 0.02, z], [0, topY, z], [-r * 0.5, topY - 0.02, z], [-r * 0.95, (y + topY) / 2, z], [-r, y, z]], 0.02, s.iron, { seg: 26, radial: 8 });
    }
    return;
  }
  if (c.kind === 'bubble') {
    const L = h.z1 - h.z0;
    const f = Math.max(0.12, Math.min(0.62, c.front * 1.4)) * L;
    const r = Math.max(0.12, Math.min(0.62, c.rear * 1.4)) * L;
    const prof = (z: number) => {
      const q = z > h.z1 - f ? (z - (h.z1 - f)) / f : z < h.z0 + r ? (h.z0 + r - z) / r : 0;
      return Math.sqrt(Math.max(0, 1 - q * q));
    };
    const at = (u: number, v: number): V3 => {
      const z = h.z0 + L * (0.5 - 0.5 * Math.cos(u * Math.PI));
      const p = Math.max(0.02, prof(z));
      const a = (v - 0.5) * Math.PI;
      const x = Math.sin(a) * h.wb * p ** 0.8;
      const base = sf.deck(z, x) - 0.012;
      return [x, base + Math.max(0, h.top - base) * p * Math.cos(a) ** 0.9, z];
    };
    glass.add(mesh(sheet(22, 14, (u, v) => at(u, 1 - v)), tint));
    const bow = (z: number) => {
      const u = Math.acos(1 - (2 * (z - h.z0)) / L) / Math.PI;
      painted.add(mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(Array.from({ length: 13 }, (_, i) => new THREE.Vector3(...at(u, i / 12)))), 26, 0.017, 6), M.paint(d.paint.finish === 'raw' ? '#8f959b' : d.paint.base, 0.35)));
    };
    bow(h.z1 - f);
    if (L > 1.7) bow(h.z0 + r);
    for (const v of [0.004, 0.996]) inner.tube(Array.from({ length: 13 }, (_, i) => at(0.04 + (0.92 * i) / 12, v)), 0.012, seal, { seg: 26, radial: 5 });
    return;
  }
  // ---- a closed cabin: windscreen, sides, rear window, roof and pillars
  const crown = Math.min(0.06, 0.05 * h.wr * 2);
  const eaves = h.top - crown - 0.015;
  const base = (x: number, z: number) => sf.deck(z, x) - 0.012;
  const plan = (q: number, w: number) => -0.16 * q * q * w; // the glass is bent round the corners
  const frontAt = (u: number, v: number): V3 => {
    const q = (u - 0.5) * 2;
    const x = q * (h.wb + (h.wr - h.wb) * v);
    const y0 = base(q * h.wb, h.z1 + plan(q, h.wb));
    const y1 = eaves + crown * (1 - q * q);
    return [x, y0 + (y1 - y0) * v, h.z1 + (h.r1 - h.z1) * v + plan(q, h.wb) * (1 - 0.35 * v)];
  };
  const rearAt = (u: number, v: number): V3 => {
    const q = (u - 0.5) * 2;
    const x = q * (h.wb + (h.wr - h.wb) * v);
    const y0 = base(q * h.wb, h.z0 - plan(q, h.wb) * 0.6);
    const y1 = eaves + crown * (1 - q * q);
    return [x, y0 + (y1 - y0) * v, h.z0 + (h.r0 - h.z0) * v - plan(q, h.wb) * 0.6 * (1 - 0.35 * v)];
  };
  const fz = plan(1, h.wb);
  const sideAt = (q: 1 | -1) => (u: number, v: number): V3 => {
    const z0 = h.z0 - fz * 0.6;
    const z1 = h.z1 + fz;
    const zb = z0 + (z1 - z0) * u;
    const r0 = h.r0 - fz * 0.6 * 0.65;
    const r1 = h.r1 + fz * 0.65;
    const zt = r0 + (r1 - r0) * u;
    const y0 = base(h.wb, zb);
    return [q * (h.wb + (h.wr - h.wb) * v + 0.02 * Math.sin(v * Math.PI)), y0 + (eaves - y0) * v, zb + (zt - zb) * v];
  };
  glass.add(mesh(sheet(12, 5, frontAt), tint));
  glass.add(mesh(sheet(10, 5, rearAt, undefined, true), tint));
  for (const q of [1, -1] as const) glass.add(mesh(sheet(10, 5, sideAt(q), undefined, q > 0), tint));
  // the roof with its rounded edge
  const roof = (under: number) => (u: number, v: number): V3 => {
    const q = (v - 0.5) * 2;
    const lip = 0.02;
    const x = q * (h.wr + lip);
    const z0 = h.r0 + 0.6 * -plan(q, h.wb) * 0.65 - lip;
    const z1 = h.r1 + plan(q, h.wb) * 0.65 + lip;
    const edge = Math.max(Math.abs(q), Math.abs(u - 0.5) * 2) ** 14;
    return [x, eaves + crown * (1 - q * q) + 0.022 * (1 - edge) - under, z0 + (z1 - z0) * u];
  };
  painted.add(mesh(sheet(14, 16, roof(0), uv), paint));
  inner.add(mesh(sheet(4, 6, roof(0.024), undefined, true), VM.liner('#c9c8c3')));
  const bars = (pts: V3[], r: number) => painted.add(mesh(withUV(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p))), 10, r, 7), uv), paint));
  for (const q of [1, -1] as const) {
    const at = sideAt(q);
    bars([at(1, 0), at(1, 0.5), at(1, 1)], 0.026);
    bars([at(0, 0), at(0, 0.5), at(0, 1)], 0.034);
    bars([at(0, 1), at(0.5, 1), at(1, 1)], 0.02);
    if (h.r1 - h.r0 > 0.9) {
      const n = h.r1 - h.r0 > 2.2 ? 2 : 1;
      for (let i = 1; i <= n; i++) {
        const u = n === 1 ? 0.44 : i / 3;
        inner.tube([at(u, 0), at(u, 0.5), at(u, 1)], 0.024, seal, { seg: 8, radial: 6 });
      }
    }
    inner.tube(Array.from({ length: 9 }, (_, i) => at(i / 8, 0.012)), 0.012, seal, { seg: 20, radial: 5 });
    // door handle and mirror
    if (d.base === 'car' && h.wb > 0.45) {
      const z = seat.z - 0.12;
      const y = sf.deck(z, h.wb) - 0.12;
      inner.rbox(0.03, 0.028, 0.15, 0.01, VM.chrome(), q * (sf.half(z, y) + 0.006), y, z, 1);
      const mz = h.z1 + fz - 0.12;
      const my = sf.deck(mz, h.wb) + 0.08;
      painted.add(mesh(withUV(new THREE.SphereGeometry(1, 12, 8).scale(0.1, 0.065, 0.05).translate(q * (h.wb + 0.15), my, mz), uv), paint));
      inner.rod([q * (h.wb - 0.02), my - 0.05, mz], [q * (h.wb + 0.12), my - 0.01, mz], 0.014, seal);
    }
  }
}

function withUV(g: THREE.BufferGeometry, uv: (p: V3) => [number, number]): THREE.BufferGeometry {
  const p = g.getAttribute('position');
  const t = g.getAttribute('uv');
  for (let i = 0; i < p.count; i++) t.setXY(i, ...uv([p.getX(i), p.getY(i), p.getZ(i)]));
  return g;
}

/** where the driver sits across: on the left when there is room for two */
export function seatX(d: CraftDesign): number {
  if (d.cabin.kind === 'saddle' || d.cabin.kind === 'none' || d.cabin.seats < 2) return 0;
  const o = openingOf(d, new Surface(d.body));
  return o && o.x > 0.5 ? Math.min(0.4, o.x * 0.5) : 0;
}

/** frees what belongs to this one vehicle (its painted materials and their pictures; its shapes) */
export function disposeCraft(root: THREE.Object3D): void {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    for (const mat of Array.isArray(m.material) ? m.material : [m.material]) if (mat.userData.instanceOwned) mat.dispose();
    if (!m.userData.sharedGeo) m.geometry.dispose();
  });
}

