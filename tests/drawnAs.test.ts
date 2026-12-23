import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { CulledBatch } from '../src/render3d/render/CulledBatch';
import { forBatches } from '../src/render3d/render/drawnAs';
import { onePass } from '../src/render3d/render/ShaderWarmup';

describe('stand-ins of a material', () => {
  it('read everything through to the material, but are another one to the renderer', () => {
    const m = new THREE.MeshStandardMaterial({ color: '#336699', name: 'x' } as THREE.MeshStandardMaterialParameters);
    const s = forBatches(m, false) as THREE.MeshStandardMaterial;
    expect(forBatches(m, false)).toBe(s);
    expect(s).not.toBe(m);
    expect(forBatches(m, true)).not.toBe(s);
    expect(s.isMeshStandardMaterial).toBe(true);
    expect(s.id).toBeGreaterThan(m.id);
    expect(s.id).toBeLessThan(m.id + 1);
    m.emissiveIntensity = 3;
    m.color.set('red');
    const map = (m.map = new THREE.Texture());
    m.needsUpdate = true;
    expect(s.emissiveIntensity).toBe(3);
    expect(s.color).toBe(m.color);
    expect(s.map).toBe(map);
    expect(s.version).toBe(m.version);
    s.needsUpdate = true;
    expect(s.version).toBe(m.version);
    m.onBeforeCompile = vi.fn();
    expect(s.onBeforeCompile).toBe(m.onBeforeCompile);
  });

  it('are let go with the material', () => {
    const m = new THREE.MeshStandardMaterial();
    const s = forBatches(m, false);
    const freed: THREE.Material[] = [];
    const heard = (e: { target: THREE.Material }) => freed.push(e.target);
    m.addEventListener('dispose', heard as never);
    s.addEventListener('dispose', heard as never);
    m.dispose();
    expect(freed.sort((a, b) => a.id - b.id)).toEqual([m, s]);
  });

  it('a batch changes to the one with colours with its first instance colour', () => {
    const m = new THREE.MeshStandardMaterial();
    const b = new CulledBatch(4, 64, 64, m);
    expect(b.material).toBe(forBatches(m, false));
    const id = b.addInstance(b.addGeometry(new THREE.BoxGeometry()));
    b.setColorAt(id, new THREE.Color('red'));
    expect(b.material).toBe(forBatches(m, true));
    expect(b.source).toBe(m);
    // … and leaves them out while shadow maps are drawn
    const inner = b as unknown as { _colorsTexture: unknown };
    const colours = inner._colorsTexture;
    expect(colours).toBeTruthy();
    b.uncoloured(true);
    b.uncoloured(true);
    expect(inner._colorsTexture).toBeNull();
    b.uncoloured(false);
    b.uncoloured(false);
    expect(inner._colorsTexture).toBe(colours);
  });
});

describe('two-sided glass', () => {
  it('is drawn in one pass, unless it writes depth', () => {
    const glass = new THREE.MeshStandardMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
    const solid = new THREE.MeshStandardMaterial({ transparent: true, side: THREE.DoubleSide });
    const pane = new THREE.MeshStandardMaterial({ transparent: true, depthWrite: false });
    const before = glass.version;
    onePass(new THREE.Mesh(new THREE.BoxGeometry(), [glass, solid, pane]));
    expect([glass, solid, pane].map((m) => m.forceSinglePass)).toEqual([true, false, false]);
    expect(glass.version).toBe(before + 1);
    onePass(new THREE.Mesh(new THREE.BoxGeometry(), glass));
    expect(glass.version).toBe(before + 1);
  });
});
