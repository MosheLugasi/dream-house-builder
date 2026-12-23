/**
 * Holiday and season decorations at the front doors of the neighborhood, on tours only (never in the project and
 * not while planning). All of them are a handful of still meshes with two shared materials: one mesh per piece of
 * the neighborhood, and one for its little lamps. They are made again only when the calendar or a house changes.
 */
import * as THREE from 'three';
import { porchOf, porchPoint, rightOf, type Porch } from '../../model/calendar/porch';
import type { RoadQuery } from '../../model/roads/query';
import type { Building, Project, Site } from '../../model/types';
import type { Festive } from '../../store/festive';
import { hash01 } from '../facadeDetails';
import type { LampSource } from '../LightManager';
import { decorate } from './decor';
import { Paint } from './Paint';

/** side of a piece of the neighborhood drawn as one mesh (m), and how far away it is still drawn */
const PIECE = 90;
const FAR = 170;

let solidMat: THREE.MeshStandardMaterial | null = null;
let glowMat: THREE.MeshBasicMaterial | null = null;

/** What was painted as one mesh with one of the two shared materials. */
export function stillMesh(paint: Paint, k: 'solid' | 'glow'): THREE.Mesh {
  solidMat ??= new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0 });
  // (a little brighter than white paint: they are the light)
  glowMat ??= new THREE.MeshBasicMaterial({ vertexColors: true, color: new THREE.Color().setScalar(1.6) });
  const m = new THREE.Mesh(paint.build(), k === 'solid' ? solidMat : glowMat);
  m.name = `decor-${k}`;
  m.castShadow = m.receiveShadow = k === 'solid';
  m.matrixAutoUpdate = false;
  return m;
}

interface Piece {
  at: THREE.Vector3;
  r: number;
  doors: Porch[];
  /** made when somebody first comes near */
  solid: THREE.Mesh | null;
  glow: THREE.Mesh | null;
  /** 0: not yet, else which making of it is under way or done */
  made: number;
}

export class Decorations {
  readonly group = new THREE.Group();
  private pieces: Piece[] = [];
  private what: Festive | null = null;
  private buildings: readonly Building[] | null = null;
  private site: Site | null = null;
  private porches = new Map<string, { b: Building; site: Site; porch: Porch | null }>();
  /** the doors as they were when the pieces were laid out: most edits leave them alone */
  private doors = '';
  /** the look at the houses that is going on (a newer one makes an older one pointless) */
  private look = 0;
  /** the light of the fires and candles: sources for the pool of lights there is (LightManager), no lights of their own */
  lamps: LampSource[] = [];

  constructor(
    scene: THREE.Object3D,
    /** a new object waits until its shader is ready */
    private hold: (o: THREE.Object3D) => void,
    /** runs a small piece of work (about a millisecond) within the frame's budget */
    private soon: (fn: () => void) => void = (fn) => fn(),
    /** `lamps` is another list now */
    private relit: () => void = () => {},
  ) {
    this.group.name = 'decorations';
    scene.add(this.group);
  }

  /**
   * Called now and then (not every frame): what to show, for which houses, seen from where. At most one piece is
   * begun per call, the nearest first.
   */
  update(p: Pick<Project, 'site' | 'buildings'>, roads: Pick<RoadQuery, 'kindAt'>, what: Festive | null, eye: THREE.Vector3, dark: boolean): void {
    if (what && (p.buildings !== this.buildings || p.site !== this.site)) {
      this.buildings = p.buildings;
      this.site = p.site;
      this.findDoors(p, roads);
    }
    if (what !== this.what) {
      this.clear();
      this.what = what;
      this.light();
    }
    if (!what) return;
    let next: Piece | null = null;
    let nearest = FAR;
    for (const c of this.pieces) {
      const d = Math.hypot(c.at.x - eye.x, c.at.z - eye.z) - c.r;
      if (!c.made && d < nearest) {
        nearest = d;
        next = c;
      }
      const near = d < FAR;
      if (c.solid && c.solid.visible !== near) c.solid.visible = near;
      if (c.glow && c.glow.visible !== (near && dark)) c.glow.visible = near && dark;
    }
    if (next) this.make(next, what, dark);
  }

  dispose(): void {
    this.look++;
    this.clear();
    this.pieces = [];
    this.group.removeFromParent();
  }

  /** nothing is shown until it is made again */
  private clear(): void {
    for (const c of this.pieces) {
      for (const m of [c.solid, c.glow]) m?.geometry.dispose();
      c.solid = c.glow = null;
      c.made = 0;
    }
    this.group.clear();
  }

  /** Where the front doors are, a house at a time; only houses that changed are looked at again. */
  private findDoors(p: Pick<Project, 'site' | 'buildings'>, roads: Pick<RoadQuery, 'kindAt'>): void {
    const look = ++this.look;
    const done = () => {
      if (look !== this.look) return;
      const porches = p.buildings.flatMap((b) => this.porches.get(b.id)?.porch ?? []);
      const doors = JSON.stringify(porches);
      if (doors === this.doors) return;
      this.doors = doors;
      this.layOut(porches);
      this.light();
    };
    for (const b of p.buildings) {
      const had = this.porches.get(b.id);
      if (had && had.b === b && had.site === p.site) continue;
      this.soon(() => {
        if (look === this.look) this.porches.set(b.id, { b, site: p.site, porch: porchOf(b, p.site, roads, p.buildings) });
      });
    }
    this.soon(done);
  }

  private layOut(porches: readonly Porch[]): void {
    this.clear();
    const pieces = new Map<string, Piece>();
    for (const porch of porches) {
      const key = `${Math.floor(porch.at.x / PIECE)}|${Math.floor(porch.at.y / PIECE)}`;
      const c = pieces.get(key);
      if (c) c.doors.push(porch);
      else pieces.set(key, { at: new THREE.Vector3(), r: 0, doors: [porch], solid: null, glow: null, made: 0 });
    }
    for (const c of pieces.values()) {
      for (const d of c.doors) c.at.add(new THREE.Vector3(d.at.x / c.doors.length, 0, d.at.y / c.doors.length));
      c.r = Math.max(...c.doors.map((d) => Math.hypot(d.at.x - c.at.x, d.at.y - c.at.z)));
    }
    this.pieces = [...pieces.values()];
  }

  private light(): void {
    const had = this.lamps.length;
    const w = this.what;
    const fire = w?.holiday === 'lag-baomer';
    this.lamps = [];
    if (w && (fire || w.holiday === 'hanukkah'))
      for (const { doors } of this.pieces)
        for (const d of doors) {
          const spot = fire ? d.yard : (d.beside[0] ?? d.yard);
          if (!spot) continue;
          const p = porchPoint(d, spot.x, spot.y);
          // (the place is part of the id: a light of the pool stays where it is as long as its source keeps its id)
          this.lamps.push({ id: `decor:${p.x.toFixed(1)}:${p.y.toFixed(1)}`, pos: new THREE.Vector3(p.x, fire ? 0.75 : 1.15, p.y), color: fire ? '#ff9a4a' : '#ffc27a', intensity: fire ? 60 : 18, distance: fire ? 11 : 5, glow: false });
        }
    if (had || this.lamps.length) this.relit();
  }

  private makings = 0;

  private make(c: Piece, what: Festive, dark: boolean): void {
    const making = (c.made = ++this.makings);
    const paints = { solid: new Paint(), glow: new Paint() };
    const up = new THREE.Vector3(0, 1, 0);
    for (const d of c.doors)
      this.soon(() => {
        if (c.made !== making) return;
        const r = rightOf(d.out);
        paints.solid.frame.makeBasis(new THREE.Vector3(r.x, 0, r.y), up, new THREE.Vector3(d.out.x, 0, d.out.y)).setPosition(d.at.x, 0, d.at.y);
        paints.glow.frame.copy(paints.solid.frame);
        let n = 0;
        decorate({ ...paints, rnd: () => hash01(d.building, ++n) }, d, what);
      });
    this.soon(() => {
      if (c.made !== making) return;
      for (const k of ['solid', 'glow'] as const) {
        if (paints[k].empty) continue;
        const m = (c[k] = stillMesh(paints[k], k));
        m.visible = k === 'solid' || dark;
        this.hold(m);
        this.group.add(m);
      }
    });
  }
}
