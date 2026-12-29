import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { isLeafCard, leafLight, patchLeafShader, singleCards } from '../src/materials/leafLight';
import { tuftGeometry } from '../src/render3d/render/Grass';
import { toFloat } from '../src/render3d/terrain/TerrainForest';
import { chunkGeometry } from '../src/render3d/terrain/TerrainView';

describe('leaves', () => {
  it('let the sun through once, after the light loops', () => {
    const s = { fragmentShader: '#include <alphatest_fragment>\n#include <lights_fragment_begin>\n#include <lights_fragment_end>' };
    patchLeafShader(s);
    const once = s.fragmentShader;
    patchLeafShader(s);
    expect(s.fragmentShader).toBe(once);
    expect(once.indexOf('lights_fragment_begin')).toBeLessThan(once.indexOf('leafBack'));
    expect(once.indexOf('leafMip')).toBeLessThan(once.indexOf('#include <alphatest_fragment>'));
  });

  it('only cut-out cards seen from both sides count as leaves', () => {
    expect(isLeafCard(new THREE.MeshStandardMaterial({ alphaTest: 0.5, side: THREE.DoubleSide }))).toBe(true);
    expect(isLeafCard(new THREE.MeshStandardMaterial({ alphaTest: 0.5 }))).toBe(false);
    expect(isLeafCard(new THREE.MeshStandardMaterial({ side: THREE.DoubleSide }))).toBe(false);
    expect(leafLight(new THREE.MeshStandardMaterial()).customProgramCacheKey()).toBe('leaf-light');
  });
});

describe('leaf cards that come once per side', () => {
  const card = (pairs: boolean): THREE.BufferGeometry => {
    const g = new THREE.BufferGeometry();
    // a quad and the same quad turned round (own corners, the same normals pointing out of the crown)
    const quad = [0, 0, 0, 1000, 0, 0, 1000, 1000, 0, 0, 1000, 0];
    g.setAttribute('position', new THREE.BufferAttribute(new Int16Array([...quad, ...quad.map((v, i) => (pairs ? v : v + (i % 3 === 2 ? 50 : 0)))]), 3, true));
    g.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(24).map((_, i) => (i % 3 === 1 ? 127 : 0)), 3, true));
    g.setIndex([0, 1, 2, 0, 2, 3, 6, 5, 4, 7, 6, 4]);
    return g;
  };

  it('are kept once, bytes and all', () => {
    const one = singleCards(card(true))!;
    expect(one.index!.count).toBe(6);
    const p = one.getAttribute('position');
    expect(p.count).toBe(4);
    expect(p.array).toBeInstanceOf(Int16Array);
    expect(p.normalized).toBe(true);
    expect(p.array[3]).toBe(1000);
    expect(one.getAttribute('normal').getY(0)).toBeCloseTo(1);
  });

  it('other geometry is left alone', () => {
    expect(singleCards(card(false))).toBeNull();
    expect(singleCards(new THREE.BoxGeometry())).toBeNull();
    expect(singleCards(new THREE.BufferGeometry())).toBeNull();
  });

  it('their normals are not turned round with the side one looks at', () => {
    const frag = '#include <normal_fragment_begin>\n#include <alphatest_fragment>\n#include <lights_fragment_end>';
    const crown = { fragmentShader: frag };
    patchLeafShader(crown, true);
    expect(crown.fragmentShader).toContain('normalize( vNormal )');
    expect(crown.fragmentShader).not.toContain('normal *= faceDirection;');
    const plain = { fragmentShader: frag };
    patchLeafShader(plain);
    expect(plain.fragmentShader).toContain('#include <normal_fragment_begin>');
    const m = new THREE.MeshStandardMaterial();
    m.userData.crownNormals = true;
    expect(leafLight(m).customProgramCacheKey()).toBe('leaf-light-crown');
  });

  it('are found in every generated tree the game ships', async () => {
    const nodeModule = (name: string): Promise<any> => import(/* @vite-ignore */ name);
    const fs = await nodeModule('node:fs');
    const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
    const { MeshoptDecoder } = await import('three/examples/jsm/libs/meshopt_decoder.module.js');
    // (no DOM: the pictures fail to load, the geometry is all that is looked at)
    vi.stubGlobal('self', globalThis);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    for (const f of ['pine-lo', 'ficus-lo', 'cypress-lo', 'olive-lo', 'lemon-lo', 'hedge-lo']) {
      const b = fs.readFileSync(new URL(`../public/assets/plants/${f}.glb`, import.meta.url));
      const g = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), '');
      let cards = 0;
      g.scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh || !((m.material as THREE.Material).alphaTest > 0)) return;
        cards++;
        expect(singleCards(m.geometry)!.index!.count, f).toBe(m.geometry.index!.count / 2);
      });
      expect(cards, f).toBeGreaterThan(1);
    }
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
});

describe('forest models', () => {
  it('keep their baked shade: without vertex colours their materials draw black', () => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Int16Array([0, 0, 0, 32767, 0, 0, 0, 32767, 0]), 3, true));
    g.setAttribute('color', new THREE.BufferAttribute(new Uint8Array([255, 128, 0, 255, 0, 255, 0, 255, 51, 51, 51, 255]), 4, true));
    const f = toFloat(g);
    expect(f.getAttribute('color').itemSize).toBe(4);
    expect(f.getAttribute('color').getX(2)).toBeCloseTo(0.2);
    expect(f.getAttribute('position').getX(1)).toBeCloseTo(1);
  });
});

describe('grass', () => {
  it('a tuft is a handful of thin leaning blades, one triangle each', () => {
    const g = tuftGeometry(18);
    expect(g.getAttribute('position').count).toBe(54);
    g.computeBoundingBox();
    expect(g.boundingBox!.max.y).toBeLessThan(0.1);
    expect(g.boundingBox!.min.y).toBe(0);
  });
});

describe('terrain chunks', () => {
  it('only the skirts are marked, and they hang from the edge', () => {
    const n = 4;
    const V = n + 1;
    const h = new Float32Array(V * V).map((_, i) => i * 0.1);
    const nrm = new Float32Array(V * V * 3).map((_, i) => (i % 3 === 1 ? 1 : 0));
    const g = chunkGeometry(0, 0, n, h, nrm, new Uint8Array(V * V * 8), new Uint8Array(V * V * 2), 2);
    const skirt = g.getAttribute('skirt');
    const p = g.getAttribute('position');
    expect(p.count).toBe(V * V + 2 * 4 * n);
    for (let i = 0; i < V * V; i++) expect(skirt.getX(i)).toBe(0);
    for (let i = V * V; i < p.count; i += 2) {
      expect(skirt.getX(i)).toBe(1);
      expect(p.getX(i)).toBe(p.getX(i + 1));
      expect(p.getY(i) - p.getY(i + 1)).toBeCloseTo(2);
    }
    // surface triangles never use a skirt vertex and the other way round
    const idx = g.index!;
    for (let t = 0; t < idx.count; t += 3) {
      const s = [0, 1, 2].map((k) => skirt.getX(idx.getX(t + k)));
      expect(new Set(s).size).toBe(1);
    }
  });
});
