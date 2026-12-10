import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';

// (the finish library paints its textures on canvases: Node has none)
vi.mock('../src/materials/finishes', () => ({ finishes: { material: () => new THREE.MeshStandardMaterial() } }));
import { buildTemplate } from '../src/model/templates';
import { sampleHouse } from '../src/model/sample';
import { buildArchitecture } from '../src/render3d/buildArchitecture';
import { buildRoof } from '../src/render3d/buildRoof';
import { contactShadowOf } from '../src/render3d/render/ContactShadows';
import { indoorUniforms, patchIndoorShader } from '../src/render3d/render/IndoorAmbient';
import { PRESETS } from '../src/render3d/render/presets';

const meshes = (g: THREE.Object3D) => {
  const out: THREE.Mesh[] = [];
  g.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) out.push(o as THREE.Mesh);
  });
  return out;
};

describe('contact shadows', () => {
  it('darken under furniture, not under rugs, lamps on the ceiling or trees', () => {
    expect(contactShadowOf('sofa-3', 0, 0.85).dark).toBeGreaterThan(0.3);
    expect(contactShadowOf('rug', 0, 0.02).dark).toBe(0);
    expect(contactShadowOf('ceiling-light', 0, 0.2).dark).toBe(0);
    expect(contactShadowOf('tree', 0, 5).dark).toBe(0);
    expect(contactShadowOf('sofa-3', 0.8, 0.85).dark).toBe(0);
    expect(contactShadowOf('plant-large', 0, 1.6).scale).toBeLessThan(1);
  });

  it('are applied by the shared shader patch, off by default', () => {
    const s = {
      vertexShader: '#include <common>\n#include <project_vertex>\n',
      fragmentShader: '#include <common>\n#include <lights_fragment_end>\n',
      uniforms: {} as Record<string, THREE.IUniform>,
    } as unknown as THREE.WebGLProgramParametersWithUniforms;
    patchIndoorShader(s);
    expect(s.fragmentShader).toContain('dhbContactMap');
    expect(s.fragmentShader).toContain('dhbIndoorFalloff');
    expect(indoorUniforms.dhbContactAmount.value.x).toBe(0);
  });

  it('are left out on the low preset', () => {
    expect(PRESETS.low.contactShadows).toBe(false);
    expect(PRESETS.high.contactShadows).toBe(true);
  });
});

describe('roofs and interiors', () => {
  it('builds tiled roofs course by course with ridge tiles', () => {
    const b = buildTemplate('house-small')!;
    const roof = buildRoof(b)!;
    const ms = meshes(roof);
    const tiles = ms.find((m) => m.name === b.roof.finish)!;
    // a 32° gable roof about 5 m deep per side: ~15 courses per side, each several triangles
    expect(tiles.geometry.index!.count / 3).toBeGreaterThan(120);
    expect(ms.some((m) => m.name.startsWith('__ridge'))).toBe(true);
  });

  it('adds cornices and architraves inside only when ceilings are drawn', () => {
    const b = sampleHouse();
    const opts = { wallsLow: false, topSlab: false, exteriorExtra: 0.3, floorHoles: [], ceilingHoles: [], ground: true, parapet: true };
    const tris = (ceilings: boolean) => {
      const m = meshes(buildArchitecture(b.levels[0], b, { ...opts, ceilings }).group).find((x) => x.name === '__baseboard')!;
      return m.geometry.index!.count / 3;
    };
    expect(tris(true)).toBeGreaterThan(tris(false));
    // weathering decals on the outside walls, which cast no shadow
    const dirt = meshes(buildArchitecture(b.levels[0], b, { ...opts, ceilings: false }).group).find((x) => x.name === '__dirt')!;
    expect(dirt.castShadow).toBe(false);
  });
});
