import { Camera, Vector3 } from 'three';

// Web Audio's default listener and the Three camera both face local -Z.
export function listenerPosition(camera: Camera, source: Vector3) {
  return source.clone().sub(camera.position).applyQuaternion(camera.quaternion.clone().invert());
}
