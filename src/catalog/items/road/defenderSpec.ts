/**
 * Land Rover Defender 110 (L663, 2020–) D300: the measurements every part of the model is built from.
 *
 * Sources: Land Rover Defender 110 technical specification (MY2021, D300 MHEV): length 4,758 mm without /
 * 5,018 mm with the tailgate-mounted spare wheel, width 1,996 mm (mirrors folded 2,008, open 2,105),
 * height 1,967 mm, wheelbase 3,022 mm, ground clearance 218 mm (291 mm off-road height), 255/60 R20 tyres.
 * Track (1,704 mm), overhangs (840 / 896 mm, from the 30° approach and 38° departure angles at the standard
 * height), cabin and trim positions are measured off side / front / rear elevations and are approximate.
 *
 * Frame: metres, +Z forward, +X to the driver's side (left: Israel drives on the right), +Y up, origin on the
 * ground under the middle of the overall length (spare wheel included).
 */
import type { WheelSpec } from '../_vehicleParts';

export const ID = 'car-defender110-2020';
/** body length without the spare wheel */
export const BODY_LENGTH = 4.758;
/** overall length with the spare wheel on the side-hinged tailgate */
export const LENGTH = 5.018;
/** over the wheel-arch flares, without mirrors */
export const WIDTH = 1.996;
/** half span over the open door mirrors (2,105 mm) */
export const MIRROR_X = 1.0525;
export const HEIGHT = 1.967;
export const WHEELBASE = 3.022;
export const TRACK = 1.704;
/** front bumper and tail (the tailgate's bumper; the spare wheel sticks out behind it to -LENGTH / 2) */
export const F = LENGTH / 2;
export const T = F - BODY_LENGTH;
/** front and rear axle */
export const ZF = F - 0.84;
export const ZR = ZF - WHEELBASE;
/** half width of the painted body side; the black wheel-arch flares reach WIDTH / 2 */
export const SIDE = 0.975;
/** 255/60 R20: 20" rim (radius 0.254) + 60 % of 255 mm sidewall = 0.407 m rolling radius */
export const WHEEL: WheelSpec = { r: 0.407, w: 0.255, rimR: 0.254, style: 'alloy5' };
/** wheel opening: half length along the body, top height, squareness (superellipse exponent) */
export const ARCH = { a: 0.495, top: 0.985, p: 2.4 };
/** driver's door (front edge = hinge) and the windscreen base / top stations */
export const DOOR: [number, number] = [-0.2, 1.05];
export const SCREEN: [number, number] = [0.86, 1.3];
/** driver's hip point (H-point: x, height, z): the high, upright seat of the Defender */
export const SEAT = { x: 0.42, y: 0.86, z: 0.02 };
/** number plates (heights) and the paint the studio GLB is authored with */
export const PLATE = { front: 0.715, rear: 0.6, text: '20-110-20' };
export const STUDIO_COLORS = { body: '#4b5740', seats: '#2f2e2c' };
