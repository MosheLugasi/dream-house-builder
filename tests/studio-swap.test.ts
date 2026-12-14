import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';

// the studio model of a road car, as the light tier leaves it to be fetched (catalog/items/_roadModel.ts)
const fetched: string[] = [];
const model = new THREE.Group();
vi.mock('../src/catalog/items/_roadModel', () => ({
  studioPending: (root: THREE.Object3D) => root.userData.roadModel === 'local' && !!root.userData.studio,
  fetchStudio: (root: THREE.Object3D, prio: number) => {
    fetched.push(`${root.name}@${prio}`);
    return root.userData.missing ? Promise.reject(new Error('404')) : Promise.resolve(model);
  },
  applyStudio: (root: THREE.Object3D, m: THREE.Object3D) => {
    if (root.userData.roadModel !== 'local' || !root.userData.studio) return false;
    root.userData.studio = undefined;
    root.userData.roadModel = 'glb';
    root.userData.took = m;
    return true;
  },
}));

const { StudioSwap, STUDIO_AFTER } = await import('../src/render3d/drive/StudioSwap');
const { PRIORITY } = await import('../src/assets/downloads');

function car(name = 'car-a'): THREE.Group {
  const g = new THREE.Group();
  g.name = name;
  g.userData.roadModel = 'local';
  g.userData.studio = { path: `vehicles/road/${name}.glb`, seatColor: '#333' };
  return g;
}

/** `secs` of 50 ms ticks, then the promises settle */
async function drive(s: InstanceType<typeof StudioSwap>, body: THREE.Group | null, secs: number, speed: number, held = () => false) {
  for (let t = 0; t < secs; t += 0.05) s.update(0.05, body, speed, held);
  await Promise.resolve();
  await Promise.resolve();
}

describe('the studio model of the driven car (light tier)', () => {
  beforeEach(() => {
    fetched.length = 0;
  });

  it('is asked for a few seconds after mounting, at the upgrade priority, and swapped in once the car is slow', async () => {
    const s = new StudioSwap();
    const body = car();
    await drive(s, body, STUDIO_AFTER - 0.5, 20);
    expect(fetched).toEqual([]);
    await drive(s, body, 1, 20);
    expect(fetched).toEqual([`car-a@${PRIORITY.upgrade}`]);
    // fast: not now
    await drive(s, body, 3, 20);
    expect(body.userData.roadModel).toBe('local');
    // slow for a moment: swapped
    await drive(s, body, 0.6, 1);
    expect(body.userData.roadModel).toBe('glb');
    expect(body.userData.took).toBe(model);
    await drive(s, body, 2, 1);
    expect(fetched.length).toBe(1);
  });

  it('a driver who never slows down still gets it, later', async () => {
    const s = new StudioSwap();
    const body = car();
    await drive(s, body, STUDIO_AFTER + 1, 30);
    await drive(s, body, 9, 30);
    expect(body.userData.roadModel).toBe('local');
    await drive(s, body, 2, 30);
    expect(body.userData.roadModel).toBe('glb');
  });

  it('waits while the car is dented, and costs nothing for a quick hop in and out', async () => {
    const s = new StudioSwap();
    const body = car();
    let dented = true;
    await drive(s, body, STUDIO_AFTER + 1, 0, () => dented);
    await drive(s, body, 15, 0, () => dented);
    expect(body.userData.roadModel).toBe('local');
    dented = false;
    await drive(s, body, 1, 0, () => dented);
    expect(body.userData.roadModel).toBe('glb');

    const other = car('car-b');
    await drive(s, other, 2, 0);
    await drive(s, null, 5, 0);
    await drive(s, other, 2, 0);
    expect(fetched).toEqual([`car-a@${PRIORITY.upgrade}`]);
    expect(other.userData.roadModel).toBe('local');
  });

  it('a car without a studio model keeps its own geometry and is not asked again', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const s = new StudioSwap();
    const body = car();
    body.userData.missing = true;
    await drive(s, body, STUDIO_AFTER + 1, 0);
    await drive(s, body, 20, 0);
    expect(fetched.length).toBe(1);
    expect(body.userData.roadModel).toBe('local');
    expect(body.userData.studio).toBeUndefined();
    warn.mockRestore();
  });
});
