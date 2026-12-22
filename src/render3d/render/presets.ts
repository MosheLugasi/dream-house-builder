import type { Quality } from '../../store/quality';

/**
 * What each quality preset of the 3D view turns on. `low` is the plain forward renderer (no post
 * processing), `high` (the default) adds ambient occlusion, bloom, grading and the cheap lighting tricks,
 * `ultra` adds the expensive effects for a strong GPU.
 */
export interface RenderPreset {
  quality: Quality;
  /**
   * upper limit of the device pixel ratio. `high` renders at CSS resolution, as it effectively did before
   * (N8AO was sized in CSS pixels, so the scene was never drawn at 2× anyway); `ultra` renders sharper on
   * HiDPI screens.
   */
  pixelRatioCap: number;
  /** post-processing chain (AO, bloom, graded output, SMAA); off = render straight to the canvas */
  post: boolean;
  /**
   * multisample antialiasing of the scene render with post-processing on (0 = off). Off on every preset:
   * N8AO reads one depth sample per pixel while the colour is the resolved average, which left dotted
   * bright seams along edges and made edges flip back and forth while walking; SMAA alone was steadier.
   */
  msaa: number;
  /** N8AO quality mode */
  ao: 'Performance' | 'Low' | 'Medium' | 'High' | 'Ultra';
  /** AO at half resolution with depth-aware upsampling (looks the same here, ~10% cheaper overall) */
  aoHalfRes: boolean;
  /** frames averaged with sub-pixel jitter while the camera stands still (0 = off) */
  accumulate: number;
  /** sun shadow map size in the editor (the map covers up to 340 m there) */
  shadowMapSize: number;
  /** … and walking (the map covers ±26 m around the walker: 2048 texels are 2.5 cm) */
  walkShadowMapSize: number;
  /** walking: a tighter sun shadow map pushed ahead of the camera, with a smaller blur */
  sharpShadows: boolean;
  /**
   * texels of the far shadow map (render/FarShadow.ts): houses, trees and lamps beyond the sharp square
   * throw shadows too, up to a few hundred metres away. Drawn only when the walker has moved on. 0 = off
   */
  farShadow?: number;
  /** pool of area lights that bring daylight in through the nearest windows */
  windowLights: number;
  /** interior surfaces see less of the sky (ambient + reflections) than outdoor ones, the camera adapts
   * its exposure indoors (needs the window lights to look right) */
  indoorAmbient: boolean;
  /** soft dark patches on the floor under furniture and props (render/ContactShadows.ts) */
  contactShadows: boolean;
  /** nearest lit lamps that cast (soft) shadows at night */
  lampShadows: number;
  /**
   * point lights handed to the nearest lit lamps (1…8, default 8). Every lit pixel loops over all of
   * them; the number is part of every shader, so it only changes with the preset.
   */
  pointLights?: number;
  /** blades of grass around the camera: 0 none, 1 a lighter patch, 2 the full patch */
  grass: 0 | 1 | 2;
  /** photo: resolution multiplier and jittered samples per pixel */
  photoScale: number;
  photoSamples: number;
  /** scales the distances at which items switch to their far level of detail (city buildings; default 1) */
  lodScale?: number;
  /** placed-item meshes smaller on screen than this (bounding radius / distance) are skipped (default 0.0018) */
  minItemSize?: number;
}

export const PRESETS: Record<Quality, RenderPreset> = {
  low: {
    quality: 'low',
    farShadow: 1024,
    pixelRatioCap: 1,
    post: false,
    msaa: 0,
    ao: 'Low',
    aoHalfRes: true,
    accumulate: 0,
    shadowMapSize: 2048,
    walkShadowMapSize: 1024,
    sharpShadows: false,
    windowLights: 0,
    indoorAmbient: false,
    contactShadows: false,
    lampShadows: 0,
    pointLights: 4,
    grass: 0,
    photoScale: 1,
    photoSamples: 1,
    lodScale: 0.6,
    minItemSize: 0.003,
  },
  high: {
    quality: 'high',
    farShadow: 2048,
    pixelRatioCap: 1,
    post: true,
    msaa: 0,
    ao: 'Medium',
    aoHalfRes: true,
    accumulate: 0,
    shadowMapSize: 4096,
    walkShadowMapSize: 2048,
    sharpShadows: false,
    windowLights: 3,
    indoorAmbient: true,
    contactShadows: true,
    lampShadows: 0,
    grass: 1,
    photoScale: 2,
    photoSamples: 4,
  },
  ultra: {
    quality: 'ultra',
    farShadow: 4096,
    pixelRatioCap: 1.5,
    post: true,
    msaa: 0,
    ao: 'High',
    aoHalfRes: false,
    accumulate: 16,
    shadowMapSize: 4096,
    walkShadowMapSize: 4096,
    sharpShadows: true,
    windowLights: 6,
    indoorAmbient: true,
    contactShadows: true,
    lampShadows: 1,
    grass: 2,
    photoScale: 2,
    photoSamples: 6,
    lodScale: 1.3,
  },
};
