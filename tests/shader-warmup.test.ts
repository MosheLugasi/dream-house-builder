import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { ShaderWarmup } from '../src/render3d/render/ShaderWarmup';

function fakeRenderer(): THREE.WebGLRenderer {
  return {
    extensions: { get: () => null },
    info: { programs: [] },
    compile: () => undefined,
    getRenderTarget: () => null,
    setRenderTarget: () => undefined,
  } as unknown as THREE.WebGLRenderer;
}

describe('shader warm-up', () => {
  it('drops programs that three released before their first use (no WebGL calls on deleted programs)', () => {
    const warm = new ShaderWarmup(fakeRenderer());
    const live = { id: 1, program: {} as WebGLProgram, isReady: () => true, getUniforms: vi.fn() };
    const released = { id: 2, program: undefined, isReady: vi.fn(() => true), getUniforms: vi.fn() };
    (warm as unknown as { pending: unknown[] }).pending.push(released, live);
    warm.pump(new THREE.Scene(), new THREE.PerspectiveCamera(), null, 50);
    expect(released.getUniforms).not.toHaveBeenCalled();
    expect(released.isReady).not.toHaveBeenCalled();
    expect(live.getUniforms).toHaveBeenCalledTimes(1);
    expect(warm.busy).toBe(false);
  });

  it('shows each group of new objects as soon as its own shaders are ready', () => {
    // a renderer with parallel compilation: one program per material, ready when the test says so
    const programs: { id: number; program: object; isReady: () => boolean; getUniforms: () => void }[] = [];
    const ready = new Set<number>();
    const made = new Map<THREE.Material, number>();
    const props = new Map<THREE.Material, { currentProgram?: unknown }>();
    const r = {
      extensions: { get: () => ({}) },
      info: { programs },
      properties: { get: (m: THREE.Material) => props.get(m) ?? {} },
      compile: (proxy: THREE.Object3D) => {
        proxy.traverse((o) => {
          const m = (o as THREE.Mesh).material as THREE.Material;
          if (made.has(m)) return;
          const id = programs.length + 1;
          made.set(m, id);
          programs.push({ id, program: {}, isReady: () => ready.has(id), getUniforms: () => undefined });
          props.set(m, { currentProgram: programs[programs.length - 1] });
        });
      },
      getRenderTarget: () => null,
      setRenderTarget: () => undefined,
    } as unknown as THREE.WebGLRenderer;
    const warm = new ShaderWarmup(r);
    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera();
    const a = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
    const b = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshLambertMaterial());
    scene.add(a);
    warm.scanSlice(scene);
    warm.pump(scene, cam, null, 50);
    expect(a.layers.isEnabled(0)).toBe(false);
    scene.add(b);
    warm.scanSlice(scene);
    warm.pump(scene, cam, null, 50);
    // a's program is ready, b's is not: a is shown, b keeps waiting (also when b's program is older)
    ready.add(made.get(a.material)!);
    warm.pump(scene, cam, null, 50);
    expect(a.layers.isEnabled(0)).toBe(true);
    expect(b.layers.isEnabled(0)).toBe(false);
    expect(warm.busy).toBe(true);
    ready.add(made.get(b.material)!);
    warm.pump(scene, cam, null, 50);
    expect(b.layers.isEnabled(0)).toBe(true);
    expect(warm.busy).toBe(false);
  });

  it('gathers the objects found between two frames into one compile pass', () => {
    const warm = new ShaderWarmup(fakeRenderer());
    const scene = new THREE.Scene();
    for (let i = 0; i < 30; i++) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
      scene.add(m);
      warm.hold(m);
    }
    expect((warm as unknown as { jobs: unknown[] }).jobs.length).toBe(1);
    warm.pump(scene, new THREE.PerspectiveCamera(), null, 50);
    expect(warm.busy).toBe(false);
    expect(scene.children.every((o) => o.layers.isEnabled(0))).toBe(true);
  });

  it('shows the objects of one group one by one as their own programs finish', () => {
    const programs: { id: number; program: object; isReady: () => boolean; getUniforms: () => void }[] = [];
    const ready = new Set<number>();
    const props = new Map<THREE.Material, { currentProgram?: unknown }>();
    const r = {
      extensions: { get: () => ({}) },
      info: { programs },
      properties: { get: (m: THREE.Material) => props.get(m) ?? {} },
      compile: (proxy: THREE.Object3D) => {
        proxy.traverse((o) => {
          const m = (o as THREE.Mesh).material as THREE.Material;
          if (props.has(m)) return;
          const id = programs.length + 1;
          programs.push({ id, program: {}, isReady: () => ready.has(id), getUniforms: () => undefined });
          props.set(m, { currentProgram: programs[programs.length - 1] });
        });
      },
      getRenderTarget: () => null,
      setRenderTarget: () => undefined,
    } as unknown as THREE.WebGLRenderer;
    const warm = new ShaderWarmup(r);
    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera();
    const a = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
    const b = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshLambertMaterial());
    scene.add(a, b);
    warm.scanSlice(scene);
    warm.pump(scene, cam, null, 50);
    expect(a.layers.isEnabled(0) || b.layers.isEnabled(0)).toBe(false);
    ready.add(2);
    warm.pump(scene, cam, null, 50);
    expect(b.layers.isEnabled(0)).toBe(true);
    expect(a.layers.isEnabled(0)).toBe(false);
    ready.add(1);
    warm.pump(scene, cam, null, 50);
    expect(a.layers.isEnabled(0)).toBe(true);
    expect(warm.busy).toBe(false);
  });

  it('shows a big group chunk by chunk, each chunk compiled in every light state first', () => {
    // a renderer with parallel compilation whose programs are ready at once; each compile takes ~2 ms
    const passes: string[] = [];
    let state = 'as is';
    const r = {
      extensions: { get: () => ({}) },
      info: { programs: [] },
      properties: { get: () => ({}) },
      compile: (proxy: THREE.Object3D) => {
        let n = 0;
        proxy.traverse(() => void n++);
        passes.push(`${state}:${n}`);
        const t = performance.now();
        while (performance.now() - t < 2) {
          /* busy */
        }
      },
      getRenderTarget: () => null,
      setRenderTarget: () => undefined,
    } as unknown as THREE.WebGLRenderer;
    const warm = new ShaderWarmup(r);
    warm.variants = [
      () => {
        state = 'windows';
        return () => void (state = 'as is');
      },
    ];
    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera();
    const all: THREE.Mesh[] = [];
    for (let i = 0; i < 60; i++) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
      scene.add(m);
      warm.hold(m);
      all.push(m);
    }
    // one chunk per frame (a 1 ms budget): its 24 objects in both light states, then shown
    warm.pump(scene, cam, null, 1);
    expect(passes).toEqual(['as is:24', 'windows:24']);
    expect(all.filter((m) => m.layers.isEnabled(0)).length).toBe(24);
    warm.pump(scene, cam, null, 1);
    expect(all.filter((m) => m.layers.isEnabled(0)).length).toBe(48);
    warm.pump(scene, cam, null, 1);
    expect(passes).toEqual(['as is:24', 'windows:24', 'as is:24', 'windows:24', 'as is:12', 'windows:12']);
    expect(all.every((m) => m.layers.isEnabled(0))).toBe(true);
    expect(warm.busy).toBe(false);
  });

  it('low-priority work (prepare) never keeps a new object hidden', () => {
    const programs: unknown[] = [];
    let id = 0;
    const r = {
      extensions: { get: () => null },
      info: { programs },
      compile: () => void programs.push({ id: ++id, program: {}, isReady: () => true, getUniforms: () => undefined }),
      getRenderTarget: () => null,
      setRenderTarget: () => undefined,
    } as unknown as THREE.WebGLRenderer;
    const warm = new ShaderWarmup(r);
    const mat = () => new THREE.MeshBasicMaterial();
    // a long list of objects to compile ahead of time (e.g. every catalog vehicle)
    warm.prepare(Array.from({ length: 400 }, () => new THREE.Mesh(new THREE.BoxGeometry(), mat())));
    // then something appears in the scene (a summoned vehicle): it waits on the hidden layer
    const scene = new THREE.Scene();
    const car = new THREE.Mesh(new THREE.BoxGeometry(), mat());
    scene.add(car);
    expect(warm.scan(scene)).toBe(1);
    expect(car.layers.mask >>> 0).toBe((1 << 31) >>> 0);
    expect(warm.busy).toBe(true);
    // its own shader is ready after one pump: shown at once, not after the 400 prepared objects
    warm.pump(scene, new THREE.PerspectiveCamera(), null, 5);
    expect(warm.busy).toBe(false);
    expect(car.layers.mask).toBe(1);
    // the prepared work goes on later, a little per frame
    for (let i = 0; i < 2000 && (warm as unknown as { idle: unknown[] }).idle.length; i++) warm.pump(scene, new THREE.PerspectiveCamera(), null, 5);
    expect((warm as unknown as { idle: unknown[] }).idle.length).toBe(0);
  });

  it('prepares what appears near the camera first, and drops a hold pass once the hold is over', () => {
    // a renderer that records which objects each compile pass saw
    const seen: THREE.Object3D[][] = [];
    const r = {
      extensions: { get: () => null },
      info: { programs: [] },
      compile: (proxy: THREE.Object3D) => {
        const list: THREE.Object3D[] = [];
        proxy.traverse((o) => list.push(o));
        seen.push(list);
      },
      getRenderTarget: () => null,
      setRenderTarget: () => undefined,
    } as unknown as THREE.WebGLRenderer;
    const warm = new ShaderWarmup(r);
    const cam = new THREE.PerspectiveCamera();
    warm.focus = cam.position;
    const scene = new THREE.Scene();
    const mesh = (x: number) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
      m.position.set(x, 0, 0);
      scene.add(m);
      m.updateMatrixWorld();
      return m;
    };
    // a big change: 100 objects prepared behind the last image
    for (let i = 0; i < 100; i++) mesh(200 + i);
    warm.scan(scene, { all: true, hold: 5000 });
    // then a far and a near object appear
    const far = mesh(500);
    const near = mesh(3);
    warm.scanSlice(scene);
    // the near one is first in line, before the hold pass and the far one
    const jobs = (warm as unknown as { jobs: { group: { objects: THREE.Object3D[] } }[] }).jobs;
    expect(jobs[0].group.objects).toEqual([near]);
    expect(jobs.at(-1)!.group.objects).toEqual([far]);
    // the hold is over (the last image is no longer kept): the rest of its pass is dropped
    (warm as unknown as { holdUntil: number }).holdUntil = performance.now() - 1;
    warm.pump(scene, cam, null, 50);
    expect(seen).toEqual([[near], [far]]);
    expect(near.layers.isEnabled(0)).toBe(true);
    expect(far.layers.isEnabled(0)).toBe(true);
    expect(warm.busy).toBe(false);
  });

  it('hands compile the lights it would find in the scene, without walking the whole scene each time', () => {
    // a renderer that records the lights each compile pass gathers from the target scene
    const gathered: string[][] = [];
    const r = {
      extensions: { get: () => null },
      info: { programs: [] },
      compile: (_proxy: THREE.Object3D, _cam: THREE.Camera, target: THREE.Object3D) => {
        const names: string[] = [];
        target.traverseVisible((o) => {
          if ((o as THREE.Light).isLight) names.push(o.name);
        });
        gathered.push(names.sort());
      },
      getRenderTarget: () => null,
      setRenderTarget: () => undefined,
    } as unknown as THREE.WebGLRenderer;
    const warm = new ShaderWarmup(r);
    const cam = new THREE.PerspectiveCamera();
    const scene = new THREE.Scene();
    const light = (name: string, parent: THREE.Object3D) => {
      const l = new THREE.PointLight();
      l.name = name;
      parent.add(l);
      return l;
    };
    light('sun', scene);
    const pool = new THREE.Group();
    pool.visible = false;
    light('window', pool);
    scene.add(pool);
    // a big house of meshes the light gathering should not visit (scene.traverseVisible is never called)
    for (let i = 0; i < 50; i++) scene.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()));
    warm.variants = [
      () => {
        pool.visible = !pool.visible;
        return () => void (pool.visible = !pool.visible);
      },
    ];
    const spy = vi.spyOn(scene, 'traverseVisible');
    const own = scene.traverseVisible;
    const add = () => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
      scene.add(m);
      warm.hold(m);
      warm.pump(scene, cam, null, 50);
    };
    add();
    // as it is, and with the window lights in (the variant)
    expect(gathered).toEqual([['sun'], ['sun', 'window']]);
    expect(spy).not.toHaveBeenCalled();
    expect(scene.traverseVisible).toBe(own);
    // a lamp switched on (it appears visible: the scans pass it), the sun taken away
    gathered.length = 0;
    const lamp = light('lamp', new THREE.Group());
    scene.add(lamp.parent!);
    scene.remove(scene.getObjectByName('sun')!);
    warm.scanSlice(scene, 1e6);
    warm.pump(scene, cam, null, 50);
    expect(new Set(gathered.map((g) => g.join()))).toEqual(new Set(['lamp', 'lamp,window']));
    gathered.length = 0;
    add();
    expect(gathered).toEqual([['lamp'], ['lamp', 'window']]);
    // a light added hidden is found by the next sweep of the whole scene
    gathered.length = 0;
    const late = new THREE.Group();
    late.visible = false;
    light('late', late);
    scene.add(late);
    (warm as unknown as { lightsAt: number }).lightsAt = -Infinity;
    add(); // (starts the sweep)
    late.visible = true;
    add();
    expect(gathered.at(-2)).toEqual(['lamp', 'late']);
  });

  it('prepares the shadow maps\u2019 shaders too: one per way of drawing, and what casts a shadow waits for them', () => {
    const made: { mat: THREE.Material; of: THREE.Object3D; target: unknown }[] = [];
    const programs: { id: number; program: object; isReady: () => boolean; getUniforms: () => void }[] = [];
    let ready = false;
    let target: unknown = null;
    const r = {
      extensions: { get: () => ({}) },
      info: { programs },
      shadowMap: { enabled: true },
      properties: { get: () => ({}) },
      compile: (proxy: THREE.Object3D) =>
        proxy.traverse((o) => {
          const mat = (o as THREE.Mesh).material as THREE.Material;
          const depth = mat.type === 'MeshDepthMaterial' || mat.type === 'MeshDistanceMaterial';
          made.push({ mat, of: o, target });
          programs.push({ id: programs.length + 1, program: {}, isReady: () => !depth || ready, getUniforms: () => undefined });
        }),
      getRenderTarget: () => target,
      setRenderTarget: (t: unknown) => (target = t),
    } as unknown as THREE.WebGLRenderer;
    const warm = new ShaderWarmup(r);
    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera();
    const geo = new THREE.BoxGeometry();
    const leaf = new THREE.MeshStandardMaterial({ map: new THREE.Texture(), alphaTest: 0.5, side: THREE.DoubleSide });
    const add = (m: THREE.Mesh, cast = true): THREE.Mesh => {
      m.castShadow = cast;
      scene.add(m);
      return m;
    };
    const a = add(new THREE.Mesh(geo, new THREE.MeshStandardMaterial()));
    add(new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 'red' })));
    add(new THREE.Mesh(geo, leaf));
    add(new THREE.InstancedMesh(geo, leaf, 3));
    const floor = add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial()), false);
    warm.scanSlice(scene);
    warm.pump(scene, cam, null, 50);
    const depth = made.filter((x) => x.mat.type === 'MeshDepthMaterial');
    expect(depth.length).toBe(3);
    expect(depth[0].mat.side).toBe(THREE.BackSide);
    expect(depth[1].mat.alphaTest).toBe(0.5);
    expect((depth[2].of as THREE.InstancedMesh).isInstancedMesh).toBe(true);
    expect(depth.every((x) => !!x.target)).toBe(true);
    expect(target).toBeNull();
    // the floor casts none: it is there at once; the box waits for its shadow's shader
    warm.pump(scene, cam, null, 50);
    expect(floor.layers.isEnabled(0)).toBe(true);
    expect(a.layers.isEnabled(0)).toBe(false);
    ready = true;
    warm.pump(scene, cam, null, 50);
    expect(a.layers.isEnabled(0)).toBe(true);
    // a lamp that casts shadows: the same ways of drawing once more, for its kind of map
    const lamp = new THREE.PointLight();
    lamp.castShadow = true;
    scene.add(lamp);
    warm.scan(scene, { all: true, hold: 1000 });
    warm.pump(scene, cam, null, 50);
    expect(made.filter((x) => x.mat.type === 'MeshDistanceMaterial').length).toBe(3);
  });

  it('compiles another light state for a stand-in of the scene, and lets those materials pick their shader again', () => {
    const scenes: THREE.Object3D[] = [];
    const lights: number[] = [];
    const props = new Map<unknown, { lightsStateVersion: number }>();
    const r = {
      ...fakeRenderer(),
      properties: { get: (m: unknown) => props.get(m) ?? {} },
      compile: (proxy: THREE.Object3D, _cam: THREE.Camera, target: THREE.Object3D) => {
        scenes.push(target);
        let n = 0;
        target.traverseVisible((o) => (n += (o as THREE.Light).isLight ? 1 : 0));
        lights.push(n);
        proxy.traverse((o) => props.set((o as THREE.Mesh).material, { lightsStateVersion: 7 }));
      },
    } as unknown as THREE.WebGLRenderer;
    const warm = new ShaderWarmup(r);
    const scene = new THREE.Scene();
    const lamp = new THREE.PointLight();
    lamp.visible = false;
    const box = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
    scene.add(lamp, box);
    warm.variants = [
      () => {
        lamp.visible = true;
        return () => void (lamp.visible = false);
      },
    ];
    warm.scanSlice(scene);
    for (let i = 0; i < 4; i++) warm.pump(scene, new THREE.PerspectiveCamera(), null, 50);
    expect(scenes.length).toBe(2);
    expect(scenes[0]).toBe(scene);
    expect(scenes[1]).not.toBe(scene);
    expect(lights).toEqual([0, 1]);
    expect(props.get(box.material)!.lightsStateVersion).toBe(-1);
    expect(lamp.visible).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(scene, 'traverseVisible')).toBe(false);
  });
});
