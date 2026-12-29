import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import '../src/render3d/render/IndoorAmbient';
import '../src/render3d/render/StreetGlow';
import type { CharacterLook } from '../src/render3d/characterTypes';
import { acquireHumanMaterials, releaseHumanMaterials } from '../src/render3d/character/human/materials';

const look = (o: Partial<CharacterLook>): CharacterLook =>
  ({ body: 'woman', skin: '#c68a5e', hair: '#3a2418', hairStyle: 'long', top: '#c0392b', topStyle: 'tshirt', bottom: '#2f4a7a', bottomStyle: 'jeans', shoes: '#ffffff', ...o }) as CharacterLook;

/** what the renderer hands a material to change */
const compile = (m: THREE.Material): THREE.WebGLProgramParametersWithUniforms => {
  const sh = { uniforms: {}, vertexShader: THREE.ShaderLib.physical.vertexShader, fragmentShader: THREE.ShaderLib.physical.fragmentShader } as unknown as THREE.WebGLProgramParametersWithUniforms;
  m.onBeforeCompile(sh, null as unknown as THREE.WebGLRenderer);
  return sh;
};

describe('what people are made of', () => {
  it('skin, eyes and clothes see the light of the room and the street lamps like everything round them', () => {
    const names = ['skin', 'eye', 'top', 'bottom', 'shoes'];
    const l = look({});
    for (const [i, m] of acquireHumanMaterials(l, names).entries()) {
      const sh = compile(m);
      expect([names[i], sh.fragmentShader.includes('dhbIndoorMap'), sh.fragmentShader.includes('dhbStreetMap')]).toEqual([names[i], true, true]);
    }
    releaseHumanMaterials(l, names);
  });

  it('clothes fold: every garment in one shader program, a dress hangs where trousers crease', () => {
    const a = look({ topStyle: 'dress' });
    const b = look({ body: 'man' });
    const mats = [...acquireHumanMaterials(a, ['top']), ...acquireHumanMaterials(b, ['top', 'bottom'])];
    expect(new Set(mats.map((m) => m.customProgramCacheKey())).size).toBe(1);
    const [dress, shirt, jeans] = mats.map((m) => compile(m).uniforms);
    expect(dress.clothFall.value.x).toBe(1);
    expect(shirt.clothFall.value.x).toBe(0);
    // denim creases deeper than a shirt
    expect(jeans.clothFall.value.y).toBeGreaterThan(shirt.clothFall.value.y);
    // a man's knees are higher than a woman's
    expect(jeans.clothJoints.value.x).toBeGreaterThan(dress.clothJoints.value.x);
    releaseHumanMaterials(a, ['top']);
    releaseHumanMaterials(b, ['top', 'bottom']);
  });
});
