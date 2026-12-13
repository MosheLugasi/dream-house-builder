import { describe, expect, it } from 'vitest';
import { Group, PerspectiveCamera, Vector3 } from 'three';
import { MODEL_VOICE, voiceOf } from '../src/audio/vehicle';
import { getFurniture, resolveColors } from '../src/catalog';
import { roadRig } from '../src/catalog/items/_roadDetails';
import { cars, driveCourse } from '../src/dev/driveCourse';
import { WalkController } from '../src/render3d/WalkController';
import { driverCamera } from '../src/render3d/drive/CockpitView';

describe.each(cars)('%s • cockpit', (id) => {
  const def = getFurniture(id)!;
  const build = () => def.build({ colors: resolveColors(def) });
  it('keeps controls per instance and closes the driver door at takeoff', () => {
    const holder = new Group();
    holder.userData.body = build();
    const a = roadRig(holder)!,
      b = roadRig(build())!;
    a.key('KeyO', 0);
    a.key('Comma', 0);
    a.update(0.3, 0, 0.1);
    expect(a.hinge.rotation.y).toBeLessThan(-0.9);
    expect(a.wheel.rotation.z).toBeGreaterThan(1);
    expect(a.signals.map((m) => m.emissiveIntensity)).toEqual([5, 0]);
    expect(b.signals[0].emissiveIntensity).toBe(0);
    expect(b.hinge.rotation.y).toBe(0);
    a.update(0.2, 4, 0);
    expect(a.signals[0].emissiveIntensity).toBe(0);
    expect(a.open).toBe(false);
    a.key('Slash', 4);
    a.update(1, 4, 0);
    expect(a.hinge.rotation.y).toBe(0);
    expect(a.signals.map((m) => m.emissiveIntensity)).toEqual([5, 5]);
    expect(voiceOf({ kind: 'car', model: id })).toBe(MODEL_VOICE[id]);
    if (id === cars[0] || id === cars[1]) expect(MODEL_VOICE[id]).toBe(id === cars[0] ? 'v8' : 'tsi');
  });
  it('tracks suspension without spinning the caliper and looks forward on banked roads', () => {
    const root = build(),
      rig = roadRig(root)!;
    const spin = root.userData.wheels[2].spin;
    spin.rotation.x = 1.7;
    spin.position.y -= 0.03;
    rig.update(1 / 60, 14, 0);
    const caliper = root.children.find((o) => o.name === 'caliper')!;
    expect(caliper.position.y).toBe(spin.position.y);
    expect(caliper.rotation.x).toBe(0);
    root.rotation.set(0.13, 2, 0.15, 'YXZ');
    const cam = new PerspectiveCamera();
    driverCamera(cam, root, rig);
    expect(cam.getWorldDirection(new Vector3()).dot(new Vector3(0, 0, 1).applyQuaternion(root.quaternion))).toBeGreaterThan(0.97);
    expect(rig.mirrors).toHaveLength(3);
  });
  it('animates mounting and leaving a stationary car and releases control', async () => {
    const r = await driveCourse(id);
    try {
      const camera = new PerspectiveCamera(50);
      const walk = new WalkController(camera, {} as HTMLElement);
      walk.physics = r.physics;
      walk.world = r.road;
      r.reset();
      walk.ride({ id, holder: r.holder, def, transient: true });
      const rig = roadRig(r.holder)!;
      function frames(n: number) {
        for (let i = 0; i < n; i++) walk.update(1 / 60);
      }
      frames(22);
      expect(rig.hinge.rotation.y).toBeLessThan(-0.9);
      walk.firstPerson = true;
      frames(60);
      expect(camera.fov).toBeCloseTo(68);
      expect(rig.hinge.rotation.y).toBeCloseTo(0);
      walk.vehicleAction()!.run();
      frames(22);
      expect(rig.hinge.rotation.y).toBeLessThan(-0.9);
      frames(60);
      expect(walk.currentVehicle).toBeNull();
      expect(rig.hinge.rotation.y).toBe(0);
      expect(camera.fov).toBeCloseTo(50);
    } finally {
      r.physics.dispose();
    }
  });
});
