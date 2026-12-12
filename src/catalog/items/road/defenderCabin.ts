/**
 * The Defender's cabin: rubber floor, upright seats, the dashboard around its exposed cross-car beam
 * (grab handle on the passenger side, the touch screen floating above it, the short gear selector
 * below), and the shared cockpit rig (`installCabin`) re-fitted to this cabin: steering wheel, cluster,
 * screen, mirrors, indicators and the driver's eye.
 */
import * as THREE from 'three';
import { Kit } from '../../kit';
import { VM, carSeat } from '../_vehicleParts';
import { installCabin } from '../_roadDetails';
import { seatFabric } from '../_vehicleModels';
import { LENGTH, SEAT, WIDTH } from './defenderSpec';

export function cabin(k: Kit, c: Record<string, string>) {
  const fabric = seatFabric(c);
  k.box(1.7, 0.03, 3.1, VM.cabin('#1f2022'), 0, 0.53, -0.55);
  for (const side of [-1, 1]) carSeat(k, side * SEAT.x, SEAT.z, SEAT.y, fabric, 0.52, 0.56);
  k.rbox(1.62, 0.36, 0.5, 0.06, VM.cabin('#2a2b2e'), 0, 0.9, 0.95);
}

export function doorCard(k: Kit) {
  k.rbox(0.06, 0.5, 1.1, 0.03, VM.cabin('#2a2b2e'), 0.86, 0.6, 0.42);
}

export function fitCockpit(root: THREE.Group, hinge: THREE.Group) {
  const rig = installCabin(root, hinge, false, SEAT.z, SEAT.y, WIDTH, LENGTH);
  rig.eye.set(SEAT.x, SEAT.y + 0.68, SEAT.z - 0.05);
  return rig;
}
