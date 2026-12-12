/**
 * Exterior details of the Defender that sit on the loft (`defenderBody.ts`): wheel-arch flares and sill
 * cladding, the front (round LED lamps in rounded-square surrounds, grille, bumper, skid plate), the
 * rear (narrow upright lamps, side-hinged tailgate with the spare wheel), seams, handles, mirrors, roof
 * details and the number plates.
 */
import * as THREE from 'three';
import { Kit } from '../../kit';
import { VM, memo, plate } from '../_vehicleParts';
import { F, PLATE, T } from './defenderSpec';

/** gloss black of the contrast roof, pillars and the C-pillar panels (tagged as body for damage) */
export function lacquer() {
  return memo('defender:lacquer', () => {
    const m = new THREE.MeshPhysicalMaterial({ color: 0x08090b, roughness: 0.2, metalness: 0.25, clearcoat: 1, clearcoatRoughness: 0.04 });
    m.name = 'defender|lacquer';
    return m;
  });
}
/** grained black plastic of the cladding, flares and bumper lowers */
export function cladding() {
  return memo('defender:cladding', () => {
    const m = new THREE.MeshStandardMaterial({ color: 0x1c1d1f, roughness: 0.8, metalness: 0 });
    m.name = 'defender|cladding';
    return m;
  });
}
/** dark inside face of the panels (seen through the glass where there is no lining) */
export function inner() {
  return memo('road:inner', () => new THREE.MeshBasicMaterial({ color: 0x20252a, side: THREE.BackSide }));
}

export function exterior(k: Kit, _paint: THREE.Material) {
  plate(k, PLATE.text, PLATE.front, F - 0.04, 'front', 0.52, 0.114);
  plate(k, PLATE.text, PLATE.rear, T + 0.07, 'rear', 0.52, 0.114);
}

export function doorTrim(_k: Kit, _paint: THREE.Material) {}
