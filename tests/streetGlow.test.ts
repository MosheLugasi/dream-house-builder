import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { sampleProject } from '../src/model/neighborhood';
import { nightPower } from '../src/render3d/LightManager';
import { shopStrips } from '../src/render3d/StreetLights';
import { StreetGlow, lampIrradiance, paintGlow, patchStreetShader, streetUniforms, type GlowLamp } from '../src/render3d/render/StreetGlow';

const WARM = new THREE.Color('#ffe3b5');
const lamp = (x: number, z: number, ground = 0): GlowLamp => ({ x, z, h: 7, ground, color: WARM, power: nightPower({ intensity: 450, distance: 22 }), reach: 22 });

describe('street light painted for the night', () => {
  const N = 128;
  const HALF = 64;
  const at = (d: Uint8Array, x: number, z: number) => {
    const i = Math.floor(((x + HALF) / (2 * HALF)) * N);
    const j = Math.floor(((z + HALF) / (2 * HALF)) * N);
    return [...d.subarray((j * N + i) * 4, (j * N + i) * 4 + 4)];
  };

  it('a lamp lights the ground like the real light it stands in for', () => {
    const l = lamp(0, 0);
    // under the lamp: three's point light, I / d² (straight down)
    expect(lampIrradiance(l, 0)).toBeCloseTo((l.power / 49) * (1 - (7 / 22) ** 4) ** 2, 1);
    expect(lampIrradiance(l, 10)).toBeLessThan(lampIrradiance(l, 3));
    expect(lampIrradiance(l, 21.9)).toBeLessThan(0.002);
  });

  it('paints warm pools that fade out, on their ground, in the right place', () => {
    const d = paintGlow(N, HALF, [lamp(20, -10, 12)], []);
    const mid = at(d, 20.2, -9.8);
    expect(mid[0]).toBeGreaterThan(80);
    expect(mid[0]).toBeGreaterThan(mid[2]);
    expect(at(d, 32, -10)[0]).toBeLessThan(mid[0] / 2);
    expect(at(d, -20, 10)).toEqual([0, 0, 0, 0]);
    // the height of the ground it lies on
    expect((mid[3] / 255) * 64).toBeCloseTo(12, 0);
  });

  it('a strip lies along its shop front', () => {
    const d = paintGlow(N, HALF, [], [{ x: 0, z: 0, hw: 10, hd: 1, rot: Math.PI / 2, ground: 0, color: WARM, light: 0.5 }]);
    expect(at(d, 0.5, 8)[0]).toBeGreaterThan(50);
    expect(at(d, 8, 0.5)[0]).toBe(0);
  });

  it('never lights the edge of the map (it is clamped there)', () => {
    const d = paintGlow(N, HALF, [lamp(HALF - 1, 0), lamp(-HALF, -HALF)], []);
    for (let i = 0; i < N; i++) for (const k of [i, (N - 1) * N + i, i * N, i * N + N - 1]) expect(d[k * 4]).toBe(0);
  });

  it('is painted once, when night falls', () => {
    const g = new StreetGlow();
    g.setSources(80, [lamp(0, 0)], []);
    g.update(0);
    expect(streetUniforms.dhbStreetAmount.value).toBe(0);
    g.update(1);
    const t = streetUniforms.dhbStreetMap.value as THREE.DataTexture;
    expect(t.image.width).toBe(200);
    const v = t.version;
    g.update(1);
    expect(t.version).toBe(v);
    g.dispose();
  });

  it('goes only into lit shaders that know their place in the world', () => {
    const make = (fragmentShader: string) => ({ fragmentShader, vertexShader: '', uniforms: {} }) as unknown as THREE.WebGLProgramParametersWithUniforms;
    const plain = make('#include <map_fragment>');
    patchStreetShader(plain);
    expect(plain.fragmentShader).toBe('#include <map_fragment>');
    const lit = make('varying vec3 vDhbWorld;\n#include <lights_fragment_end>');
    patchStreetShader(lit);
    patchStreetShader(lit);
    expect(lit.fragmentShader.match(/uniform sampler2D dhbStreetMap/g)).toHaveLength(1);
    expect(lit.uniforms.dhbStreetMap).toBe(streetUniforms.dhbStreetMap);
  });

  it('finds the shops of the neighbourhood', () => {
    const strips = shopStrips(sampleProject().site);
    expect(strips.length).toBeGreaterThan(5);
    for (const s of strips) expect(Number.isFinite(s.x + s.z + s.hw + s.light)).toBe(true);
  });
});
