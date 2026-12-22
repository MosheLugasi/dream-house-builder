import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { FURNITURE } from '../src/catalog';
import { WalkController } from '../src/render3d/WalkController';
import { setRoad } from '../src/store/actions';
import { newProject } from '../src/store/store';
import { stickKeys } from '../src/ui/TouchStick';
import { touchHint } from '../src/ui/touchKeys';
import { buildRoadWorld, roadDriver } from './helpers/roadDrive';

describe('thumb stick', () => {
  it('does nothing near the middle', () => {
    expect(stickKeys(0, 0, true)).toEqual([]);
    expect(stickKeys(0.1, -0.2, true)).toEqual([]);
  });
  it('stands for the walking keys, eight ways', () => {
    expect(stickKeys(0, -0.6, true)).toEqual(['KeyW']);
    expect(stickKeys(0.1, 0.6, true)).toEqual(['KeyS']);
    expect(stickKeys(-0.6, 0, true)).toEqual(['KeyA']);
    expect(stickKeys(0.5, -0.5, true)).toEqual(['KeyW', 'KeyD']);
  });
  it('runs at the rim on foot only', () => {
    expect(stickKeys(0, -1, true)).toEqual(['KeyW', 'ShiftLeft']);
    expect(stickKeys(0, -1, false)).toEqual(['KeyW']);
  });
  it('is the arrows in the air: up lowers the nose, as on the keyboard', () => {
    expect(stickKeys(0, -1, false, true)).toEqual(['ArrowUp']);
    expect(stickKeys(-0.7, 0.7, false, true)).toEqual(['ArrowDown', 'ArrowLeft']);
  });
});

describe('the keys beside the stick', () => {
  it('hints name the stick and the buttons, not the keys of a keyboard nobody has', () => {
    expect(touchHint('A/D/W/S – לכוון את הכוונת · רווח – לנעול כיוון', 'football')).toBe('🕹️ – לכוון את הכוונת · ⚽ – לנעול כיוון');
    expect(touchHint('לשחרר את הרווח כשהמד גבוה', 'fishing')).toBe('לשחרר את 🎣 כשהמד גבוה');
    expect(touchHint('פתרו את החידה · H – רמז (−100) · E – לחפור', 'treasure')).toBe('פתרו את החידה · 💡 – רמז (−100) · ⛏️ – לחפור');
    // a letter inside a word is no key
    expect(touchHint('WASHED', 'race')).toBe('WASHED');
    // what has a button on the screen needs no key, what has none is not promised
    expect(touchHint('W/S – גז ובלם · R – חזרה למסלול · H – צופר', 'race')).toBe('🕹️ – גז ובלם · ↩️ – חזרה למסלול');
    expect(touchHint('לבחור כלי – או לעלות (E) על כלי שחונה בפיטס', 'race')).toBe('לבחור כלי – או לעלות על כלי שחונה בפיטס');
    expect(touchHint('מחלקים מכתב לכל בית (E ליד הדלת)', null)).toBe('מחלקים מכתב לכל בית (ליד הדלת)');
    expect(touchHint('1–3 לבחירת רכב · E – הרכב הראשון', 'parking')).toBe('');
  });

  it('every ground vehicle of the catalog drives, brakes or hops with them', { timeout: 120000 }, async () => {
    newProject('empty');
    for (let i = -8; i <= 8; i++) setRoad(i, 0, true);
    const w = buildRoadWorld();
    const still: string[] = [];
    const mute: string[] = [];
    let n = 0;
    for (const def of FURNITURE) {
      const v = def.vehicle;
      if (!v || v.aircraft || v.boat) continue;
      n++;
      const d = await roadDriver(w, def.id);
      const walk = d.walk;
      const run = (s: number) => {
        for (let t = 0; t < s; t += 1 / 60) walk.update(1 / 60);
      };
      d.holder.position.set(-60, 0, 5 + 1.5);
      d.holder.rotation.set(0, Math.PI / 2, 0);
      walk.unstick();
      for (const k of stickKeys(0, -1, false)) walk.press(k);
      run(2.5);
      const fast = walk.vehicleSpeed;
      if (fast < 1) still.push(`${def.id} ${fast.toFixed(1)}`);
      for (const k of stickKeys(0, -1, false)) walk.letGo(k);
      const does = walk.spaceDoes;
      walk.press('Space');
      if (does === 'brake') {
        run(0.8);
        if (walk.vehicleSpeed > fast - 1 && fast > 2) mute.push(`${def.id} brake ${fast.toFixed(1)} → ${walk.vehicleSpeed.toFixed(1)}`);
      } else if (does === 'hop') {
        run(0.12);
        if (d.holder.position.y < 0.12) mute.push(`${def.id} hop`);
      }
      walk.letGo('Space');
      d.dispose();
    }
    expect(n).toBeGreaterThan(30);
    expect(still).toEqual([]);
    expect(mute).toEqual([]);
  });

  it('a swing is pushed for as long as the key is down, whatever the keyboard repeats', () => {
    const walk = new WalkController(new THREE.PerspectiveCamera(), {} as HTMLElement);
    const heard: string[] = [];
    walk.occupy({
      label: '',
      activity: 'swing',
      lockMovement: true,
      key: (code, down) => {
        if (code !== 'KeyW') return false;
        heard.push(down ? 'down' : 'up');
        return true;
      },
      frame: () => null,
    });
    walk.press('KeyW');
    walk.press('KeyW', true);
    walk.press('KeyW', true);
    expect(heard).toEqual(['down']);
    walk.letGo('KeyW');
    expect(heard).toEqual(['down', 'up']);
  });

  it('a running game hears the stick and the buttons', () => {
    const walk = new WalkController(new THREE.PerspectiveCamera(), {} as HTMLElement);
    const heard: string[] = [];
    walk.onGameKey = (code, down) => {
      heard.push(`${code} ${down}`);
      return code === 'Space';
    };
    walk.press('Space');
    walk.press('KeyA');
    walk.press('KeyA', true);
    walk.letGo('Space');
    walk.letGo('KeyA');
    expect(heard).toEqual(['Space true', 'KeyA true', 'Space false', 'KeyA false']);
  });
});
