import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { classifyGpu, deviceTier, looksMobile, type DeviceInfo } from '../src/render3d/render/deviceTier';
import { estimateThroughput, FULL_MBPS, pickAssetTier, STANDARD_MBPS, tierFiles } from '../src/assets/tiers';
import { tieredPath } from '../src/assets/loader';
import { ENV_MAX_LOD, gradientAt, gradientTable, lodToRoughness, widenLobe } from '../src/render3d/render/SkyEnvironment';
import { hazeAmount } from '../src/render3d/render/AtmosphericFog';

const desktop = (gpu: string, extra: Partial<DeviceInfo> = {}): DeviceInfo => ({
  gpu,
  maxTextureSize: 16384,
  cores: 12,
  memoryGB: 8,
  mobile: false,
  screenPixels: 1920 * 1080,
  ...extra,
});

describe('device tier', () => {
  it('recognises GPUs from their renderer strings', () => {
    expect(classifyGpu('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)').kind).toBe('software');
    expect(classifyGpu('llvmpipe (LLVM 15.0.7, 256 bits)').kind).toBe('software');
    const rtx = classifyGpu('ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)');
    expect(rtx.kind).toBe('discrete');
    expect(rtx.score).toBeGreaterThanOrEqual(75);
    expect(classifyGpu('ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11 vs_5_0 ps_5_0, D3D11)').score).toBeLessThan(30);
    expect(classifyGpu('ANGLE (Intel, Mesa Intel(R) Xe Graphics (TGL GT2), OpenGL 4.6)').score).toBeGreaterThan(40);
    expect(classifyGpu('ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)').score).toBeGreaterThanOrEqual(70);
    expect(classifyGpu('Adreno (TM) 740').kind).toBe('mobile');
    expect(classifyGpu('Mali-G52').score).toBeLessThan(25);
    expect(classifyGpu('').kind).toBe('unknown');
  });

  it('picks a tier from the GPU and caps it by the rest of the device', () => {
    expect(deviceTier(desktop('SwiftShader')).tier).toBe('low');
    expect(deviceTier(desktop('NVIDIA GeForce RTX 4070')).tier).toBe('top');
    expect(deviceTier(desktop('Intel(R) UHD Graphics 620')).tier).toBe('low');
    expect(deviceTier(desktop('Intel(R) Iris(R) Xe Graphics')).tier).toBe('mid');
    expect(deviceTier(desktop('Apple M1')).tier).toBe('high');
    // a phone or a Chromebook never starts above mid; little memory or few cores cap it further
    expect(deviceTier(desktop('Adreno (TM) 750', { mobile: true, memoryGB: 8 })).tier).toBe('mid');
    expect(deviceTier(desktop('Intel(R) Iris(R) Xe Graphics', { chromebook: true })).tier).toBe('mid');
    expect(deviceTier(desktop('NVIDIA GeForce RTX 4070', { memoryGB: 4 })).tier).toBe('mid');
    expect(deviceTier(desktop('NVIDIA GeForce RTX 4070', { memoryGB: 2 })).tier).toBe('low');
    expect(deviceTier(desktop('NVIDIA GeForce RTX 4070', { cores: 4 })).tier).toBe('mid');
    expect(deviceTier(desktop('NVIDIA GeForce RTX 4070', { cores: 2 })).tier).toBe('low');
    // a Ryzen APU's Radeon graphics (Chrome / ANGLE on Windows) at 1080p: integrated, mid
    const apu = deviceTier(desktop('ANGLE (AMD, AMD Radeon(TM) Graphics (0x00001681) Direct3D11 vs_5_0 ps_5_0, D3D11)', { cores: 12, memoryGB: 8, screenPixels: 1920 * 1080 }));
    expect(apu.gpu.kind).toBe('integrated');
    expect(apu.tier).toBe('mid');
    expect(deviceTier(desktop('NVIDIA GeForce RTX 4070', { maxTextureSize: 2048 })).tier).toBe('low');
    // a 4K screen on a modest GPU: one step less
    expect(deviceTier(desktop('Intel(R) Iris(R) Xe Graphics', { screenPixels: 3840 * 2160 })).tier).toBe('low');
    expect(deviceTier(desktop('Apple M1', { screenPixels: 3840 * 2160 })).tier).toBe('high');
  });

  it('lets a benchmark decide for GPUs it does not know by name', () => {
    expect(deviceTier(desktop('Some GPU', { benchMs: 2 })).tier).toBe('top');
    expect(deviceTier(desktop('Some GPU', { benchMs: 9 })).tier).toBe('mid');
    expect(deviceTier(desktop('Some GPU', { benchMs: 40 })).tier).toBe('low');
    // a known GPU ignores it
    expect(deviceTier(desktop('NVIDIA GeForce RTX 4070', { benchMs: 40 })).tier).toBe('top');
  });

  it('tells phones and tablets', () => {
    expect(looksMobile('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)', false)).toBe(true);
    expect(looksMobile('Mozilla/5.0 (X11; Linux x86_64) Chrome/120', false)).toBe(false);
    expect(looksMobile('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', true)).toBe(true);
  });
});

describe('asset tier', () => {
  it('measures throughput over the time downloads were running', () => {
    // two parallel 1 MB downloads over the same second: 16 Mbit/s
    expect(estimateThroughput([
      { start: 0, end: 1000, bytes: 1_000_000 },
      { start: 0, end: 1000, bytes: 1_000_000 },
    ])).toBeCloseTo(16, 5);
    // one after the other with a pause between: the pause does not count
    expect(estimateThroughput([
      { start: 0, end: 500, bytes: 500_000 },
      { start: 2000, end: 2500, bytes: 500_000 },
    ])).toBeCloseTo(8, 5);
    // small files are mostly latency; too little data says nothing
    expect(estimateThroughput([{ start: 0, end: 1000, bytes: 30_000 }])).toBeNull();
    expect(estimateThroughput([{ start: 0, end: 1000, bytes: 100_000 }])).toBeNull();
    expect(estimateThroughput([])).toBeNull();
  });

  it('picks light downloads for slow or metered connections, extras only for fast ones on capable devices', () => {
    expect(pickAssetTier({ saveData: true, effectiveType: '4g' }, 100, 'top')).toBe('lite');
    expect(pickAssetTier({ effectiveType: '3g' }, null, 'top')).toBe('lite');
    expect(pickAssetTier({ effectiveType: '4g', downlinkMbps: 10 }, null, 'top')).toBe('full');
    expect(pickAssetTier({ effectiveType: '4g', downlinkMbps: 7 }, null, 'top')).toBe('standard');
    // a phone hotspot (Chrome reads it as "4g" with a few Mbit/s)
    expect(pickAssetTier({ effectiveType: '4g', downlinkMbps: 4 }, null, 'top')).toBe('lite');
    expect(pickAssetTier({}, null, 'high')).toBe('standard');
    // a measurement outranks the browser's estimate
    expect(pickAssetTier({ effectiveType: '4g', downlinkMbps: 10 }, 1, 'top')).toBe('lite');
    expect(pickAssetTier({ effectiveType: '3g' }, 50, 'top')).toBe('standard');
    expect(pickAssetTier({}, 50, 'high')).toBe('full');
    // weak devices get no photographed skies, and light textures on a so-so connection
    expect(pickAssetTier({}, 50, 'mid')).toBe('standard');
    expect(pickAssetTier({}, 4, 'low')).toBe('lite');
    expect(pickAssetTier({}, 10, 'low')).toBe('lite');
  });

  it('takes light files on a hotspot-speed connection, measured', () => {
    for (const mbps of [1.5, 3, 5, 7.9]) expect(pickAssetTier({ effectiveType: '4g' }, mbps, 'high')).toBe('lite');
    expect(pickAssetTier({ effectiveType: '4g' }, STANDARD_MBPS, 'high')).toBe('standard');
    expect(pickAssetTier({ effectiveType: '4g' }, FULL_MBPS, 'high')).toBe('full');
  });

  it('phones take the light files whatever the line, unless another set is stored on them', () => {
    expect(pickAssetTier({ effectiveType: '4g' }, 200, 'high', { phone: true })).toBe('lite');
    expect(pickAssetTier({}, null, 'mid', { phone: true, current: 'lite' })).toBe('lite');
    expect(pickAssetTier({}, 200, 'mid', { phone: true, offline: 'standard' })).toBe('standard');
  });

  it('drops at once but climbs only with a margin (no flapping between two tiers)', () => {
    // in the standard tier, a measurement below the bar drops to light files
    expect(pickAssetTier({}, 6, 'high', { current: 'standard' })).toBe('lite');
    // in the light tier, just above the bar is not enough to go up …
    expect(pickAssetTier({}, 9, 'high', { current: 'lite' })).toBe('lite');
    // … half as much again is
    expect(pickAssetTier({}, STANDARD_MBPS * 1.5, 'high', { current: 'lite' })).toBe('standard');
    expect(pickAssetTier({}, 13, 'high', { current: 'standard' })).toBe('standard');
    expect(pickAssetTier({}, 13, 'high', { current: 'full' })).toBe('full');
  });

  it('uses a set stored for offline play whatever the connection', () => {
    expect(pickAssetTier({ saveData: true }, 1, 'high', { offline: 'standard' })).toBe('standard');
    expect(pickAssetTier({}, 2, 'high', { offline: 'lite' })).toBe('lite');
    // a faster connection may still bring more
    expect(pickAssetTier({}, 50, 'high', { offline: 'lite' })).toBe('full');
    // photographed skies only on capable devices, stored or not
    expect(pickAssetTier({}, 1, 'mid', { offline: 'full' })).toBe('standard');
  });

  it('lists the files each tier downloads', () => {
    const all = [
      'CREDITS.md',
      'textures/grass/color.webp',
      'textures/grass/color-lo.webp',
      'vehicles/sedan.glb',
      'vehicles/sedan-lo.glb',
      'plants/oak.glb',
      'plants/oak-lo.glb',
      'people/humans.bin',
      'people/hair.bin',
      'people/hair-bob.webp',
      'people/hair-bob-lo.webp',
      'people/skin.webp',
      'people/skin-lo.webp',
      'sky/day.webp',
      'sky/day-lo.webp',
      'hdri/a.hdr',
    ];
    expect(tierFiles(all, 'lite')).toEqual(['people/hair-bob-lo.webp', 'people/hair.bin', 'people/humans.bin', 'people/skin-lo.webp', 'plants/oak-lo.glb', 'sky/day-lo.webp', 'textures/grass/color-lo.webp', 'vehicles/sedan-lo.glb']);
    // the standard tier also takes the cars' light far models
    expect(tierFiles(all, 'standard')).toEqual(['people/hair-bob.webp', 'people/hair.bin', 'people/humans.bin', 'people/skin.webp', 'plants/oak.glb', 'sky/day.webp', 'textures/grass/color.webp', 'vehicles/sedan-lo.glb', 'vehicles/sedan.glb']);
    expect(tierFiles(all, 'full')).toContain('hdri/a.hdr');
    expect(tierFiles(all, 'standard')).not.toContain('hdri/a.hdr');
  });

  it('maps files to their light variants on the light tier only', () => {
    expect(tieredPath('textures/grass/color.webp', 'lite')).toBe('textures/grass/color-lo.webp');
    expect(tieredPath('textures/kit/wood/normal.webp', 'lite')).toBe('textures/kit/wood/normal-lo.webp');
    expect(tieredPath('vehicles/sedan.glb', 'lite')).toBe('vehicles/sedan-lo.glb');
    expect(tieredPath('vehicles/sedan-lo.glb', 'lite')).toBe('vehicles/sedan-lo.glb');
    expect(tieredPath('plants/oak.glb', 'lite')).toBe('plants/oak-lo.glb');
    expect(tieredPath('plants/olive/bark.webp', 'lite')).toBe('plants/olive/bark-lo.webp');
    expect(tieredPath('sky/day.webp', 'lite')).toBe('sky/day-lo.webp');
    expect(tieredPath('sky/day.webp', 'standard')).toBe('sky/day.webp');
    expect(tieredPath('furniture/sofa-lo.glb', 'lite')).toBe('furniture/sofa-lo.glb');
    expect(tieredPath('textures/grass/color.webp', 'standard')).toBe('textures/grass/color.webp');
    expect(tieredPath('hdri/a.hdr', 'full')).toBe('hdri/a.hdr');
    expect(tieredPath('people/skin.webp', 'lite')).toBe('people/skin-lo.webp');
    expect(tieredPath('people/humans.bin', 'lite')).toBe('people/humans.bin');
  });
});

describe('sky light', () => {
  const g = { zenith: new THREE.Color(0.2, 0.4, 0.9), horizon: new THREE.Color(0.8, 0.85, 0.9), ground: new THREE.Color(0.3, 0.25, 0.2) };

  it('maps mip levels to roughness like three.js', () => {
    expect(lodToRoughness(0)).toBe(0);
    expect(lodToRoughness(ENV_MAX_LOD)).toBe(1);
    // the inverse of the shader's mip = maxLod · r · (2 − r)
    for (const r of [0.2, 0.5, 0.8]) expect(lodToRoughness(ENV_MAX_LOD * r * (2 - r))).toBeCloseTo(r, 6);
  });

  it('blurs the gradient more on rougher levels and keeps its range', () => {
    const t = gradientTable(g);
    const W = t.length / 4 / (ENV_MAX_LOD + 1);
    const at = (lod: number, y: number) => t[(lod * W + Math.round(((y + 1) / 2) * (W - 1))) * 4 + 2];
    const c: [number, number, number] = [0, 0, 0];
    // the sharpest level follows the gradient
    expect(at(0, 1)).toBeCloseTo(gradientAt(g, 1, c)[2], 1);
    expect(at(0, -1)).toBeCloseTo(gradientAt(g, -1, c)[2], 1);
    // the roughest level is a smooth average: less contrast between up and down
    expect(Math.abs(at(ENV_MAX_LOD, 1) - at(ENV_MAX_LOD, -1))).toBeLessThan(Math.abs(at(0, 1) - at(0, -1)));
    for (const v of t) expect(Number.isFinite(v)).toBe(true);
  });

  it('widens highlight lobes and keeps their energy', () => {
    expect(widenLobe(90, 0)).toEqual([90, 1]);
    const [n, f] = widenLobe(90, 0.6);
    expect(n).toBeLessThan(90);
    expect(f).toBeLessThan(1);
    // (energy ∝ peak / (n + 1): the same before and after)
    expect(f / (n + 1)).toBeCloseTo(1 / 91, 8);
  });
});

describe('aerial perspective', () => {
  it('thickens with distance, thins with height and reaches the horizon colour at the edge', () => {
    const near = 700;
    const far = 620;
    expect(hazeAmount(0, 0, 2, near, far)).toBe(0);
    expect(hazeAmount(100, 0, 2, near, far)).toBeGreaterThan(hazeAmount(30, 0, 2, near, far));
    // looking up through thinner air, or from higher up: less haze
    expect(hazeAmount(300, 100, 2, near, far)).toBeLessThan(hazeAmount(300, 0, 2, near, far));
    expect(hazeAmount(300, 0, 150, near, far)).toBeLessThan(hazeAmount(300, 0, 2, near, far));
    expect(hazeAmount(far, 0, 2, near, far)).toBeCloseTo(1, 5);
  });
});

describe('downloads ahead of need', () => {
  it('wait on anything but a clearly fast line', async () => {
    const { parkAhead, AHEAD_MBPS } = await import('../src/assets/tiers');
    expect(parkAhead('lite', 100)).toBe(true);
    // a phone hotspot measured at 10 Mbit/s gets the sharp textures, but no idle-time preloads
    expect(parkAhead('standard', 10)).toBe(true);
    expect(parkAhead('full', AHEAD_MBPS - 1)).toBe(true);
    expect(parkAhead('standard', AHEAD_MBPS + 5)).toBe(false);
    expect(parkAhead('full', 50)).toBe(false);
    // nothing measured yet: only a tier picked for a fast line preloads
    expect(parkAhead('standard', null)).toBe(true);
    expect(parkAhead('full', null)).toBe(false);
  });
});
