import '../src/store/store'; // load the store first: it builds the starter project at import time (avoids an import cycle through the games)
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MiniGames, type MiniGameHost } from '../src/render3d/MiniGames';
import { useMiniGame } from '../src/game/minigames/store';

function runtime(): MiniGames {
  return new MiniGames({ scene: new THREE.Scene() } as unknown as MiniGameHost);
}

describe('mini-game runtime', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('waits for the world before starting a round, then starts it once', () => {
    const games = runtime();
    const start = vi.spyOn(games, 'start').mockImplementation(() => undefined);
    const before = vi.fn();
    let ready = false;
    useMiniGame.getState().set({ menuOpen: true, intro: 'farm' });
    games.startWhenReady('farm', () => ready, before);
    // the menu and the "how to play" card close at once
    expect(useMiniGame.getState().menuOpen).toBe(false);
    expect(useMiniGame.getState().intro).toBeNull();
    vi.advanceTimersByTime(1000);
    expect(start).not.toHaveBeenCalled();
    ready = true;
    vi.advanceTimersByTime(150);
    expect(before).toHaveBeenCalledTimes(1);
    expect(start).toHaveBeenCalledTimes(1);
    expect(start).toHaveBeenCalledWith('farm');
    vi.advanceTimersByTime(10000);
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('never starts a round that was stopped while it waited (✕, Esc, leaving walk mode)', () => {
    const games = runtime();
    const start = vi.spyOn(games, 'start').mockImplementation(() => undefined);
    games.startWhenReady('farm', () => true);
    games.stop();
    vi.advanceTimersByTime(20000);
    expect(start).not.toHaveBeenCalled();
    expect(useMiniGame.getState().active).toBeNull();
    expect(useMiniGame.getState().banner).toBeNull();
  });

  it('starts anyway when the world takes too long', () => {
    const games = runtime();
    const start = vi.spyOn(games, 'start').mockImplementation(() => undefined);
    games.startWhenReady('race', () => false);
    vi.advanceTimersByTime(9000);
    expect(start).toHaveBeenCalledTimes(1);
  });
});
