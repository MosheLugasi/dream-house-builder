/**
 * The neighbours' party: a table with a cake under lamps, flags and balloons on free ground near the player, and up
 * to five neighbours who walk over, dance, eat and go home again. Only when the player asks for it; play state only.
 */
import * as THREE from 'three';
import { audio } from '../../audio';
import { sound, type Voice } from '../../audio/sound';
import type { Member } from '../../game/residents/families';
import { partyGuests } from '../../game/residents/guests';
import { partySpot, type PartySpot } from '../../model/calendar/ground';
import type { RoadQuery } from '../../model/roads/query';
import type { Project, Vec2 } from '../../model/types';
import { useParty } from '../../store/party';
import { Character } from '../Character';
import type { Activity, CharacterLook, Prop } from '../characterTypes';
import type { LampSource } from '../LightManager';
import { budget } from '../render/budget';
import type { WalkBox, WalkController } from '../WalkController';
import { partyGround } from './decor';
import { stillMesh } from './Decorations';
import { Paint } from './Paint';

export interface PartyHost {
  scene: THREE.Object3D;
  walk: WalkController;
  groundAt(x: number, y: number): number;
  /** a new object waits until its shader is ready */
  hold(o: THREE.Object3D): void;
  emit(kind: 'confetti' | 'note', at: THREE.Vector3, count: number, spread: number): void;
}

interface Guest {
  look: CharacterLook;
  /** made when they set off (one body at a time) */
  ch: Character | null;
  home: Vec2;
  place: Vec2;
  x: number;
  y: number;
  facing: number;
  speed: number;
  state: 'come' | 'here' | 'go' | 'gone';
  /** until they set off, or do something else */
  left: number;
  greeted: boolean;
  lag: number;
}

/** what they do, the more often the more it is listed */
const FUN: Array<[Activity, Prop, number]> = [
  ['dance', 'none', 11],
  ['dance', 'none', 9],
  ['clap', 'none', 6],
  ['drink', 'cup', 7],
  ['dance', 'none', 12],
  ['cheer', 'none', 4],
];
/** farther away than this it is over */
const LEFT_BEHIND = 48;
const RING = 1.75;
const v = new THREE.Vector3();

let parties = 0;

/** A party on the nearest free and level ground out of doors; null when there is none around. */
export function startParty(host: PartyHost, p: Pick<Project, 'site' | 'buildings'>, roads: Pick<RoadQuery, 'kindAt'>, me: Vec2, look: Vec2, dry: (x: number, y: number) => boolean): Party | null {
  const level = (at: Vec2) => {
    const h = host.groundAt(at.x, at.y);
    for (let i = 0; i < 8; i++) {
      const [x, y] = [at.x + 2.8 * Math.cos((i * Math.PI) / 4), at.y + 2.8 * Math.sin((i * Math.PI) / 4)];
      if (Math.abs(host.groundAt(x, y) - h) > 0.12 || !dry(x, y)) return false;
    }
    return true;
  };
  const spot = partySpot(p.site, p.buildings, roads, me, look, level);
  return spot && new Party(host, spot, partyGuests(p.buildings, spot.at, budget.sim < 0.5 ? 3 : 5, parties++));
}

export class Party {
  over = false;
  /** the light under the strings of lamps, from the pool of lights there is (LightManager) */
  readonly lamp: LampSource;
  private group = new THREE.Group();
  private guests: Guest[] = [];
  private meshes: THREE.Mesh[] = [];
  private box: WalkBox;
  private music: Voice | null = null;
  private y: number;
  private slow = 0;
  private cake = 0;
  private ending = false;

  constructor(
    private host: PartyHost,
    private spot: PartySpot,
    members: Member[],
  ) {
    const { x, y } = spot.at;
    this.y = host.groundAt(x, y);
    this.group.name = 'party';
    host.scene.add(this.group);
    const solid = new Paint();
    const glow = new Paint();
    solid.frame.makeTranslation(x, this.y, y);
    glow.frame.copy(solid.frame);
    partyGround({ solid, glow, rnd: Math.random });
    for (const [paint, k] of [[solid, 'solid'], [glow, 'glow']] as const) {
      const m = stillMesh(paint, k);
      this.meshes.push(m);
      host.hold(m);
      this.group.add(m);
    }
    this.lamp = { id: 'party', pos: new THREE.Vector3(x, this.y + 2.5, y), color: '#ffd9a0', intensity: 260, distance: 14, glow: false };
    this.box = { id: 'party-table', x, y, hw: 0.68, hd: 0.4, rotation: 0, y0: this.y, y1: this.y + 0.8 };
    members.forEach((m, i) => {
      // (in a ring around the table, not on its narrow sides and not where the poles stand)
      const a = ((i + 0.5) / members.length) * Math.PI * 2;
      const home = spot.from[i % spot.from.length];
      this.guests.push({
        look: m.look,
        ch: null,
        home,
        place: { x: x + Math.cos(a) * RING, y: y + Math.sin(a) * RING },
        x: home.x,
        y: home.y,
        facing: Math.atan2(x - home.x, y - home.y),
        speed: 1.25 + (i % 3) * 0.12,
        state: 'come',
        left: 0.6 + i * 1.1,
        greeted: false,
        lag: 0,
      });
    });
    this.music = sound.music('pop');
    this.volume();
    useParty.setState({ phase: 'on', cake: false });
  }

  /** Cut the cake: everybody cheers, then everybody eats. */
  cutCake(): void {
    if (this.cake || this.ending) return;
    this.cake = 1e-3;
    useParty.setState({ cake: true });
    audio.play('fanfare', { volume: 0.7 });
    this.host.emit('confetti', v.set(this.spot.at.x, this.y + 1.7, this.spot.at.y), 60, 1.6);
    for (const g of this.guests) if (g.state === 'here') this.act(g, 'cheer', 'none', 2.6 + Math.random());
  }

  /** The guests wave and go home. */
  end(): void {
    if (this.ending) return;
    this.ending = true;
    useParty.setState({ phase: 'over' });
    this.music?.stop();
    this.music = null;
    this.guests.forEach((g, i) => {
      if (g.state === 'here') {
        this.act(g, 'none', 'none', 1.6 + i * 0.7);
        g.ch?.gesture('wave');
      } else if (g.state === 'come') g.state = g.ch ? 'go' : 'gone';
    });
  }

  update(dt: number): void {
    if (this.over) return;
    const w = this.host.walk;
    const { x, y } = this.spot.at;
    this.slow -= dt;
    if (this.slow <= 0) {
      this.slow = 0.5;
      const far = Math.hypot(w.pos.x - x, w.pos.y - y);
      if (far > LEFT_BEHIND) return this.dispose();
      this.volume();
      // (the world is made anew after an edit)
      if (!w.world.boxes.includes(this.box)) w.world.boxes.push(this.box);
      if (!this.ending && far < 20 && Math.random() < 0.3) this.host.emit('note', v.set(x - 1.6, this.y + 0.9, y - 1.6), 1, 0.2);
    }
    if (this.cake) this.cake += dt;
    const dancing = w.character.getActivity() === 'dance' && Math.hypot(w.pos.x - x, w.pos.y - y) < 5;
    let gone = 0;
    for (const g of this.guests) {
      if (g.state === 'gone') {
        gone++;
        continue;
      }
      const speed = this.move(g, dt, dancing);
      if (!g.ch) continue;
      const root = g.ch.root;
      root.position.set(g.x, this.host.groundAt(g.x, g.y), g.y);
      root.rotation.y = g.facing;
      // far away (or on a weak machine) the body moves at half the rate
      g.lag += dt;
      if (root.visible && (Math.hypot(g.x - w.pos.x, g.y - w.pos.y) < 12 * budget.sim || g.lag > 0.045)) {
        g.ch.update(g.lag, speed);
        g.lag = 0;
      }
    }
    if (this.ending && gone === this.guests.length) this.dispose();
  }

  private move(g: Guest, dt: number, dancing: boolean): number {
    const w = this.host.walk;
    if (g.state === 'here') {
      g.left -= dt;
      const near = Math.hypot(w.pos.x - g.x, w.pos.y - g.y) < 2.6;
      const look = near ? w.pos : this.spot.at;
      g.facing = turn(g.facing, Math.atan2(look.x - g.x, look.y - g.y), dt * 5);
      if (near && !g.greeted && !this.ending) {
        g.greeted = true;
        g.ch?.gesture('wave');
      }
      if (dancing && !this.ending && g.ch?.getActivity() !== 'dance') this.act(g, 'dance', 'none', 6);
      if (g.left > 0) return 0;
      if (this.ending) {
        g.state = 'go';
        this.act(g, 'none', 'none', 0);
      } else if (this.cake > 2 && this.cake < 14) this.act(g, 'eat', 'spoon', 8 + Math.random() * 4);
      else this.act(g, ...FUN[Math.floor(Math.random() * FUN.length)]);
      return 0;
    }
    if (g.state === 'come' && (g.left -= dt) > 0) return 0;
    if (!g.ch) this.group.add((g.ch = new Character(g.look)).root);
    const to = g.state === 'come' ? g.place : g.home;
    const dx = to.x - g.x;
    const dy = to.y - g.y;
    const d = Math.hypot(dx, dy);
    const step = g.speed * dt;
    if (d <= Math.max(step, 0.05)) {
      if (g.state === 'come') {
        g.state = 'here';
        this.act(g, 'cheer', 'none', 1.5 + Math.random() * 2);
      } else {
        g.state = 'gone';
        if (g.ch) g.ch.root.visible = false;
      }
      return 0;
    }
    // around the table, not through it: whoever comes to its far side keeps to the ring
    let hx = dx / d;
    let hy = dy / d;
    const cx = g.x - this.spot.at.x;
    const cy = g.y - this.spot.at.y;
    const r = Math.hypot(cx, cy);
    if (r < RING + 0.25 && hx * cx + hy * cy < 0 && d > 0.4) {
      const s = Math.sign(cx * hy - cy * hx) || 1;
      hx = (-cy / r) * s;
      hy = (cx / r) * s;
    }
    g.x += hx * step;
    g.y += hy * step;
    g.facing = turn(g.facing, Math.atan2(hx, hy), dt * 8);
    return g.speed;
  }

  private act(g: Guest, a: Activity, p: Prop, left: number): void {
    g.ch?.setActivity(a);
    g.ch?.setProp(p);
    g.left = left * (0.8 + Math.random() * 0.4);
  }

  private volume(): void {
    const w = this.host.walk;
    const d = Math.hypot(w.pos.x - this.spot.at.x, w.pos.y - this.spot.at.y);
    this.music?.setVolume(0.5 / (1 + (d / 7) ** 2));
  }

  dispose(): void {
    if (this.over) return;
    this.over = true;
    this.music?.stop();
    const { boxes } = this.host.walk.world;
    const i = boxes.indexOf(this.box);
    if (i >= 0) boxes.splice(i, 1);
    for (const g of this.guests) g.ch?.dispose();
    for (const m of this.meshes) m.geometry.dispose();
    this.group.removeFromParent();
    useParty.setState({ phase: 'off', cake: false });
  }
}

function turn(from: number, to: number, k: number): number {
  const d = Math.atan2(Math.sin(to - from), Math.cos(to - from));
  return from + d * Math.min(1, k);
}
