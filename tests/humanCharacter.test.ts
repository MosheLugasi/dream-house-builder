import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Character, normalizeLook, setRealisticBuildGap } from '../src/render3d/Character';
import { installHumanData, setHumansEnabled } from '../src/render3d/character/human/asset';
import { HumanData } from '../src/render3d/character/human/data';
import { DEFAULT_LOOK, randomLook, type CharacterLook } from '../src/render3d/characterTypes';
import { FACE_COUNT } from '../src/render3d/character/options';

const nodeModule = (name: string): Promise<any> => import(/* @vite-ignore */ name);

describe('looks of the realistic bodies', () => {
  it('keeps a valid figure and face, drops or clamps invalid ones', () => {
    const ok = normalizeLook({ ...DEFAULT_LOOK, build: 'athletic', face: 2 });
    expect(ok.build).toBe('athletic');
    expect(ok.face).toBe(2);
    const bad = normalizeLook({ ...DEFAULT_LOOK, build: 'giant' as never, face: 'x' as never });
    expect(bad.build).toBeUndefined();
    expect(bad.face).toBeUndefined();
    expect(normalizeLook({ ...DEFAULT_LOOK, face: 9.4 }).face).toBe(FACE_COUNT - 1);
    expect(normalizeLook({ ...DEFAULT_LOOK, face: -1 }).face).toBe(0);
  });

  it('loads older saved looks unchanged (no figure / face: the defaults)', () => {
    const old: CharacterLook = { ...DEFAULT_LOOK, body: 'man', hairStyle: 'short' };
    const look = normalizeLook(JSON.parse(JSON.stringify(old)));
    expect(look).toEqual(old);
    // the oldest format still maps to a body type
    expect(normalizeLook({ height: 1.8, skin: '#a56c43', hair: '#111111', shirt: '#ffffff', pants: '#222222', shoes: '#333333', longHair: false }).body).toBe('man');
  });

  it('random people get a figure and a face, the same for the same seed', () => {
    const a = randomLook(42);
    expect(a.build).toMatch(/^(regular|slim|heavy|athletic)$/);
    expect(a.face).toBeGreaterThanOrEqual(0);
    expect(a.face).toBeLessThan(FACE_COUNT);
    expect(randomLook(42)).toEqual(a);
  });
});

describe('Character with the realistic bodies (no worker: built on this thread)', async () => {
  const fs = await nodeModule('node:fs');
  const zlib = await nodeModule('node:zlib');
  const data = new HumanData(zlib.gunzipSync(fs.readFileSync(new URL('../public/assets/people/humans.bin', import.meta.url))));

  it('starts procedural, switches to the realistic body and animates it', () => {
    setRealisticBuildGap(0);
    setHumansEnabled(false);
    const c = new Character({ ...DEFAULT_LOOK, body: 'woman', build: 'slim', face: 1 });
    expect(c.realistic).toBe(false);
    installHumanData(data);
    setHumansEnabled(true);
    c.update(1 / 60, 0);
    expect(c.realistic).toBe(true);
    const s = c.stats;
    expect(s.bones).toBe(30);
    expect(s.triangles).toBeGreaterThan(15000);
    expect(s.height).toBeCloseTo(1.66, 1);
    // walk for a second: every bone stays finite
    for (let i = 0; i < 60; i++) c.update(1 / 60, 1.4);
    c.root.updateMatrixWorld(true);
    let finite = true;
    c.root.traverse((o) => {
      if (!o.matrixWorld.elements.every(Number.isFinite)) finite = false;
    });
    expect(finite).toBe(true);
    const head = c.headWorld(new THREE.Vector3());
    expect(head.y).toBeGreaterThan(1.3);
    expect(head.y).toBeLessThan(1.8);
    // a new look: the old body stays until the new one is on screen, then it is released
    const man: CharacterLook = { ...DEFAULT_LOOK, body: 'man', topStyle: 'hoodie' };
    c.setLook(man);
    for (let i = 0; i < 4; i++) c.update(1 / 60, 0);
    expect(c.realistic).toBe(true);
    expect(c.stats.height).toBeCloseTo(1.78, 1);
    let bodies = 0;
    c.root.traverse((o) => {
      if ((o as THREE.SkinnedMesh).isSkinnedMesh) bodies++;
    });
    expect(bodies).toBe(1);
    // switched off: back to the procedural body
    setHumansEnabled(false);
    c.update(1 / 60, 0);
    expect(c.realistic).toBe(false);
    c.dispose();
    setHumansEnabled(true);
  });
});
