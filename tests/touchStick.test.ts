import { describe, expect, it } from 'vitest';
import { stickKeys } from '../src/ui/TouchStick';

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
