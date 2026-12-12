import { Vector3 } from 'three';
import type { Particles } from './fx';

// Transient effects only. Reuse the street particle pools and bound the number
// of simultaneous leaks even if many hydrants are hit in one physics tick.
export class StreetDamage {
  private jets: { at: Vector3; remaining: number; delay: number }[] = [];
  breakAt(id: string, at: Vector3, fx: Pick<Particles, 'emit'>) {
    if (id === 'fire-hydrant') {
      if (this.jets.length >= 3) this.jets.shift();
      this.jets.push({ at: at.clone(), remaining: 7, delay: 0 });
    } else if (id === 'fence-wood' || id === 'farm-fence') {
      fx.emit('crumb', at, {
        count: 14,
        spread: 0.45,
        jitter: 5,
        vy: 2.4,
        gravity: 9.81,
        size: 0.085,
        life: 1.4,
        r: 0.48,
        g: 0.25,
        b: 0.09,
        floorY: at.y - 1,
      });
    }
  }
  update(dt: number, fx: Pick<Particles, 'emit'>) {
    for (let i = this.jets.length - 1; i >= 0; i--) {
      const j = this.jets[i];
      j.remaining -= dt;
      if (j.remaining <= 0) {
        this.jets.splice(i, 1);
        continue;
      }
      j.delay -= dt;
      if (j.delay > 0) continue;
      j.delay = Math.max(0, j.delay + 1 / 24);
      fx.emit('water', j.at, {
        count: 3,
        spread: 0.09,
        vy: 6.8 * Math.min(1, j.remaining / 3),
        jitter: 1.7,
        life: 1.55,
        gravity: 9.81,
        floorY: j.at.y - 0.1,
        size: 0.085,
      });
    }
  }
  clear() {
    this.jets.length = 0;
  }
}
