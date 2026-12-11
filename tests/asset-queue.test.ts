import { describe, expect, it } from 'vitest';
import { DownloadQueue, defaultPriority, PRIORITY } from '../src/assets/downloads';
import { ApplyQueue } from '../src/assets/apply';

/** a download that finishes when the test says so */
function gate() {
  let open!: () => void;
  const p = new Promise<void>((r) => (open = r));
  return { p, open };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

describe('asset download queue', () => {
  it('runs a few downloads at a time, the most important first', async () => {
    const q = new DownloadQueue(2);
    const order: string[] = [];
    const gates = new Map<string, ReturnType<typeof gate>>();
    const add = (key: string, prio: number) => {
      const g = gate();
      gates.set(key, g);
      return q.add(key, prio, () => {
        order.push(key);
        return g.p.then(() => key);
      });
    };
    add('plant', PRIORITY.plants);
    add('sky', PRIORITY.sky);
    add('car', PRIORITY.vehicles);
    add('body', PRIORITY.people);
    // the first two started right away (nothing else was waiting yet)
    expect(order).toEqual(['plant', 'sky']);
    expect(q.running).toBe(2);
    gates.get('plant')!.open();
    await tick();
    // the player's body overtakes the car that was queued before it
    expect(order).toEqual(['plant', 'sky', 'body']);
    gates.get('sky')!.open();
    await tick();
    expect(order).toEqual(['plant', 'sky', 'body', 'car']);
    gates.get('body')!.open();
    gates.get('car')!.open();
    await tick();
    expect(q.pending).toBe(0);
  });

  it('starts nothing new while code the player waits for is loading', async () => {
    const q = new DownloadQueue(4);
    const code = gate();
    q.holdFor(code.p);
    const started: string[] = [];
    const done = q.add('textures/a/color.webp', 1, async () => {
      started.push('a');
      return 1;
    });
    await tick();
    expect(started).toEqual([]);
    expect(q.held).toBe(true);
    code.open();
    await tick();
    expect(started).toEqual(['a']);
    await expect(done).resolves.toBe(1);
  });

  it('moves waiting downloads forward, never back, and survives failures', async () => {
    const q = new DownloadQueue(1);
    const g = gate();
    const order: string[] = [];
    q.add('first', 0, () => g.p.then(() => order.push('first')));
    q.add('far', 3, async () => order.push('far'));
    q.add('near', 3, async () => order.push('near'));
    const bad = q.add('bad', 3, () => Promise.reject(new Error('404')));
    q.prioritize((k) => k === 'near', 1);
    q.prioritize((k) => k === 'near', 5);
    g.open();
    await expect(bad).rejects.toThrow('404');
    await tick();
    expect(order).toEqual(['first', 'near', 'far']);
    expect(q.pending).toBe(0);
  });

  it('parks downloads fetched ahead of need on a slow connection until someone needs them', async () => {
    const q = new DownloadQueue(2);
    q.parkFrom = PRIORITY.ahead;
    const started: string[] = [];
    const run = (key: string) => () => {
      started.push(key);
      return Promise.resolve(key);
    };
    const truck = q.add('vehicles/truck.glb', PRIORITY.ahead, run('truck'));
    void q.add('vehicles/bus.glb', PRIORITY.ahead, run('bus'));
    await q.add('textures/grass.webp', PRIORITY.textures, run('grass'));
    await tick();
    expect(started).toEqual(['grass']);
    expect(q.pending).toBe(2);
    // a truck is placed in the street: its model is needed now
    q.prioritize((k) => k === 'vehicles/truck.glb', PRIORITY.vehicles);
    await expect(truck).resolves.toBe('truck');
    expect(started).toEqual(['grass', 'truck']);
    // a fast connection again: the rest follows
    q.parkFrom = Infinity;
    q.next();
    await tick();
    expect(started).toEqual(['grass', 'truck', 'bus']);
  });

  it('knows what each folder is worth', () => {
    expect(defaultPriority('people/skin.webp')).toBeLessThan(defaultPriority('vehicles/sedan.glb'));
    expect(defaultPriority('textures/grass/color.webp')).toBeLessThan(defaultPriority('plants/oak.glb'));
    expect(defaultPriority('hdri/x.hdr')).toBeGreaterThan(defaultPriority('sky/day.webp'));
    expect(defaultPriority('weird')).toBe(PRIORITY.other);
  });
});

describe('applying assets', () => {
  it('runs at least one job per frame and stops at the budget', () => {
    const q = new ApplyQueue();
    let t = 0;
    const now = () => t;
    const ran: number[] = [];
    for (let i = 0; i < 10; i++) q.add(() => {
      ran.push(i);
      t += 2;
    });
    expect(q.pump(0, null, now)).toBe(1);
    expect(q.pump(5, null, now)).toBe(3);
    expect(ran).toEqual([0, 1, 2, 3]);
    expect(q.size).toBe(6);
  });

  it('does the nearest first, placeless jobs before all, and keeps going after a failing job', () => {
    const q = new ApplyQueue();
    const ran: string[] = [];
    q.add(() => ran.push('far'), () => ({ x: 100, y: 0, z: 0 }));
    q.add(() => ran.push('near'), () => ({ x: 3, y: 0, z: 0 }));
    q.add(() => {
      throw new Error('broken model');
    }, () => ({ x: 1, y: 0, z: 0 }));
    q.add(() => ran.push('texture'));
    q.add(() => ran.push('not in a scene'), () => null);
    const warn = console.warn;
    console.warn = () => undefined;
    q.pump(1000, { x: 0, y: 0, z: 0 }, () => 0);
    console.warn = warn;
    expect(ran).toEqual(['texture', 'not in a scene', 'near', 'far']);
    expect(q.size).toBe(0);
  });
});
