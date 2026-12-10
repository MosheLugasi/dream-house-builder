import { create } from 'zustand';
/**
 * Rendering quality preset of the 3D view. `high` is the default; `ultra` adds the expensive effects
 * (see `render3d/render/presets.ts`). The choice is a device preference, so it lives in localStorage and
 * not in the project file.
 *
 * "Automatic" (the default until the player picks a preset) starts where the device's tier says
 * (`render3d/render/deviceTier.ts`), steps the quality down while the frame rate stays low and carefully
 * back up when there is headroom (`render3d/render/AdaptiveQuality.ts`).
 */
export type Quality = 'low' | 'high' | 'ultra';
export type QualityChoice = Quality | 'auto';

export const QUALITIES: readonly Quality[] = ['low', 'high', 'ultra'];

const KEY = 'dhb.quality';

function stored(): string | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(KEY) : null;
  } catch {
    return null; /* storage unavailable */
  }
}

/** The player's choice: a preset, or automatic (also when nothing was chosen yet). */
export function loadQualityChoice(): QualityChoice {
  const v = stored();
  if (v && (QUALITIES as readonly string[]).includes(v)) return v as Quality;
  return 'auto';
}

/** The preset to start from (automatic: `high` until the engine knows the device). */
export function loadQuality(): Quality {
  const c = loadQualityChoice();
  return c === 'auto' ? 'high' : c;
}

export function saveQuality(q: QualityChoice): void {
  try {
    localStorage.setItem(KEY, q);
  } catch {
    /* storage unavailable: the choice lasts for this session only */
  }
}

/**
 * What automatic quality and the asset tiering decided (published by the 3D engine for the quality
 * chip's tooltip; never saved).
 */
export interface QualityInfo {
  /** the preset automatic quality is on now */
  preset: Quality | null;
  device: 'low' | 'mid' | 'high' | 'top' | null;
  assets: 'lite' | 'standard' | 'full' | null;
}

export const useQualityInfo = create<QualityInfo>(() => ({ preset: null, device: null, assets: null }));

const LEVEL_KEY = 'dhb.autoLevel';

/** The automatic quality level the last session on this GPU ended at (null: none / another GPU). */
export function loadAutoLevel(gpu: string): number | null {
  try {
    const v = typeof localStorage !== 'undefined' ? localStorage.getItem(LEVEL_KEY) : null;
    const o = v ? (JSON.parse(v) as { gpu?: unknown; level?: unknown }) : null;
    return o && o.gpu === gpu && typeof o.level === 'number' ? o.level : null;
  } catch {
    return null;
  }
}

export function saveAutoLevel(gpu: string, level: number): void {
  try {
    localStorage.setItem(LEVEL_KEY, JSON.stringify({ gpu, level }));
  } catch {
    /* storage unavailable */
  }
}
