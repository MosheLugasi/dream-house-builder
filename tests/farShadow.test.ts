import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { FAR_RANGES, farShadowFresh, farShadowLights, farShadowRange, farShadowUniforms, patchFarShadow, proxyGeometry, type FarShadowNeed } from '../src/render3d/render/FarShadow';
import { patchIndoorShader } from '../src/render3d/render/IndoorAmbient';
import { PROXY_SHAPES, buildingProxies, placedProxies, treeProxies, type Proxy } from '../src/render3d/render/farProxies';
import { sampleProject } from '../src/model/neighborhood';

const need = (x: number, z: number, hour = 0.6, range: number = FAR_RANGES[0]): FarShadowNeed => ({
  focus: { x, y: 0, z },
  dir: { x: Math.cos(hour), y: Math.sin(hour), z: 0 },
  range,
});

describe('far shadow map', () => {
  it('hands the sun shadow over to the far map in every lit shader (three still has the line it replaces)', () => {
    const chunk = farShadowLights(THREE.ShaderChunk.lights_fragment_begin);
    expect(chunk).toBeTruthy();
    expect(chunk).toContain('dhbFarShadow()');
    expect(chunk!.match(/getShadow\( directionalShadowMap/g)!.length).toBe(2);
    for (const lib of [THREE.ShaderLib.physical, THREE.ShaderLib.lambert]) {
      const s = { uniforms: {}, vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader } as unknown as THREE.WebGLProgramParametersWithUniforms;
      patchIndoorShader(s);
      patchFarShadow(s);
      const once = s.fragmentShader;
      expect(once).toContain('uniform sampler2DShadow dhbFarMap');
      expect(once).not.toContain('#include <lights_fragment_begin>');
      expect(s.uniforms.dhbFarMap).toBe(farShadowUniforms.dhbFarMap);
      patchFarShadow(s);
      expect(s.fragmentShader).toBe(once);
    }
    // nothing to patch in unlit shaders
    const basic = { uniforms: {}, vertexShader: THREE.ShaderLib.basic.vertexShader, fragmentShader: THREE.ShaderLib.basic.fragmentShader } as unknown as THREE.WebGLProgramParametersWithUniforms;
    patchFarShadow(basic);
    expect(basic.fragmentShader).not.toContain('dhbFarMap');
  });

  it('is drawn again only when the focus, the sun or the range moved on', () => {
    const was = need(0, 0);
    expect(farShadowFresh(null, was)).toBe(false);
    expect(farShadowFresh(was, need(20, 20))).toBe(true);
    expect(farShadowFresh(was, need(70, 0))).toBe(false);
    expect(farShadowFresh(was, need(0, 0, 0.603))).toBe(true);
    expect(farShadowFresh(was, need(0, 0, 0.62))).toBe(false);
    expect(farShadowFresh(was, need(0, 0, 0.6, FAR_RANGES[1]))).toBe(false);
    expect([farShadowRange(2), farShadowRange(60), farShadowRange(300)]).toEqual([...FAR_RANGES]);
  });

  it('draws closed stand-ins with outward faces', () => {
    for (const shape of PROXY_SHAPES) {
      const g = proxyGeometry(shape);
      const p = g.attributes.position;
      const at = (i: number) => new THREE.Vector3().fromBufferAttribute(p, g.index ? g.index.getX(i) : i);
      const n = g.index ? g.index.count : p.count;
      // signed volume > 0 and every edge used once in each direction
      let vol = 0;
      const edges = new Map<string, number>();
      const id = (v: THREE.Vector3) => `${v.x.toFixed(4)},${v.y.toFixed(4)},${v.z.toFixed(4)}`;
      for (let i = 0; i < n; i += 3) {
        const [a, b, c] = [at(i), at(i + 1), at(i + 2)];
        vol += a.dot(b.clone().cross(c)) / 6;
        for (const [u, w] of [[a, b], [b, c], [c, a]] as const) {
          const [k, r] = [`${id(u)}>${id(w)}`, `${id(w)}>${id(u)}`];
          if (edges.get(r)) edges.set(r, edges.get(r)! - 1);
          else edges.set(k, (edges.get(k) ?? 0) + 1);
        }
      }
      expect(vol, shape).toBeGreaterThan(0.01);
      expect([...edges.values()].filter((v) => v !== 0).length, shape).toBe(0);
    }
  });
});

describe('far shadow stand-ins', () => {
  it('covers the buildings and trees of the sample town and skips flat, sparse and small things', () => {
    const p = sampleProject();
    const out: Proxy[] = [];
    for (const b of p.buildings) {
      const own: Proxy[] = [];
      buildingProxies(own, b);
      if (b.levels.some((l) => l.walls.length > 3)) expect(own.length, b.name).toBeGreaterThan(0);
      out.push(...own);
    }
    const before = out.length;
    for (const f of p.site.props) placedProxies(out, f, 0);
    expect(out.length - before).toBeGreaterThan(1500);
    expect(out.length).toBeLessThan(6000);
    for (const q of out) for (const v of [q.x, q.y, q.z, q.w, q.h, q.d, q.rot]) expect(Number.isFinite(v)).toBe(true);
    expect(Math.min(...out.map((q) => Math.min(q.w, q.h, q.d)))).toBeGreaterThan(0.05);
    const none: Proxy[] = [];
    for (const f of p.site.props) if (/^(city-paving|city-asphalt|flower-bed|bush|street-bench|amuse-|airfield-runway)/.test(f.catalogId)) placedProxies(none, f, 0);
    expect(none).toHaveLength(0);
  });

  it('gives a tree a trunk that reaches into its crown', () => {
    for (const kind of ['oak', 'pine', 'olive', 'palm']) {
      const out: Proxy[] = [];
      treeProxies(out, kind, 5, 1, 7, 8, 3, 0);
      expect(out).toHaveLength(2);
      const crown = out.find((q) => q.shape !== 'box')!;
      const trunk = out.find((q) => q.shape === 'box')!;
      expect(trunk.y).toBeLessThan(1);
      expect(trunk.y + trunk.h).toBeGreaterThan(crown.shape === 'palm' ? crown.y - 0.01 : crown.y - crown.h / 2);
    }
  });
});
