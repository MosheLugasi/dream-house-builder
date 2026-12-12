import { expect, it } from 'vitest';
import { Box3 } from 'three';
import { getFurniture, resolveColors } from '../src/catalog';
import { vehicleParams } from '../src/physics/vehicleParams';
import { useVehicles } from '../src/store/vehicles';
import type { WheelPart } from '../src/catalog/types';

it.each([
  ['car-mustang-gt-2022', 'rwd', 10, 2.72],
  ['car-superb-2021', 'fwd', 7, 2.841],
] as const)('%s: wheel contact, drivetrain and dimensions', (id, drive, count, base) => {
  const def = getFurniture(id)!;
  const params = vehicleParams(def)!;
  expect(params.drive).toBe(drive);
  expect(params.gears).toHaveLength(count);
  const root = def.build({ colors: resolveColors(def) });
  const box = new Box3().setFromObject(root, true);
  expect(box.min.y).toBeCloseTo(0, 2);
  expect(box.max.y).toBeCloseTo(def.size.h, 2);
  expect(box.max.x - box.min.x).toBeCloseTo(def.size.w, 2);
  expect(box.max.z - box.min.z).toBeCloseTo(def.size.d, 1);
  const wheels = root.userData.wheels as WheelPart[];
  expect(wheels).toHaveLength(4);
  expect(wheels[0].steer!.position.z - wheels[2].spin.position.z).toBeCloseTo(base);
  expect(Math.abs(wheels[0].steer!.position.x - wheels[1].steer!.position.x)).toBeCloseTo(params.track);
  for (const w of wheels) expect(w.radius).toBe(params.wheelRadius);
});

it('picker stores paint per car and snapshots it for both summon paths', () => {
  const state = useVehicles.getState;
  const id = 'car-mustang-gt-2022';
  state().setPaint(id, '#155848');
  state().summon(id);
  state().setPaint(id, '#212227');
  expect(state().request?.colors?.body).toBe('#155848');
  state().setPlacing(id);
  state().summon(id, { x: 1, y: 4 });
  expect(state().request?.colors?.body).toBe('#212227');
  state().summon('car-superb-2021');
  expect(state().request?.colors).toBeUndefined();
  useVehicles.setState(useVehicles.getInitialState());
});
