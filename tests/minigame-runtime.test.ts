import '../src/store/store'; // load the store first: it builds the starter project at import time (avoids an import cycle through the games)
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MiniGames, type MiniGameHost } from '../src/render3d/MiniGames';
import { useMiniGame } from '../src/game/minigames/store';
import { installMiniGameVenue } from '../src/game/minigames/install';
import { plotById } from '../src/game/minigames/plots';
import { miniGame } from '../src/game/minigames/registry';
import { useProgress } from '../src/game/progress';
import { TEMPLATES } from '../src/model/templates';
import { addBuilding, addProp } from '../src/store/actions';
import { newProject, useStore } from '../src/store/store';
import { roadObstacles } from '../src/store/streetActions';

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

describe('building a venue into a player\'s own neighbourhood', () => {
  it('its streets go round the houses, trees on them make way, a house on the plot is kept and mentioned', () => {
    newProject('empty');
    const S = () => useStore.getState();
    // a house on a cell of the district's streets (col 6: x 60–70), one on the farm's plot, a tree on a street
    addBuilding(TEMPLATES[0].id, { x: 58, y: 20 });
    const farm = plotById(miniGame('farm').venue!.plot);
    addBuilding(TEMPLATES[0].id, { x: farm.x0 + 10, y: farm.y0 + 10 });
    addProp('tree-fruit', { x: 65, y: -34 }, 0);
    const houses = S().project.buildings.map((b) => b.id);
    const steps = S().past.length;
    expect(installMiniGameVenue('farm')).toBe(true);
    const { site, buildings } = S().project;
    expect(site.roads.length).toBeGreaterThan(100);
    expect(houses.every((id) => buildings.some((b) => b.id === id))).toBe(true);
    const c = roadObstacles();
    expect([c.plants, c.aside, c.buildings]).toEqual([[], [], []]);
    expect(site.props.some((f) => f.catalogId === 'tree-fruit' && f.x === 65)).toBe(false);
    expect(useProgress.getState().flash).toContain(buildings.find((b) => b.id === houses[2])!.name);
    // one step back takes all of it away again
    expect(S().past.length).toBe(steps + 1);
    S().undo();
    expect([S().project.site.roads.length, S().project.site.props.length]).toEqual([0, 1]);
  });
});
