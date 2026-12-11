/**
 * Traffic lights: every signalised junction runs the same cycle on the shared clock (the world's
 * seconds), so the lamps of all junctions can share their materials and the traffic needs no state.
 * Group 0 carries the junction's main road, group 1 the crossing one.
 */
export const SIGNAL = { green: 14, yellow: 3, allRed: 1.5 } as const;
export const SIGNAL_CYCLE = 2 * (SIGNAL.green + SIGNAL.yellow + SIGNAL.allRed);

export type SignalColor = 'green' | 'yellow' | 'red';

export function signalState(group: number, t: number): SignalColor {
  const half = SIGNAL_CYCLE / 2;
  let ph = (((t + (group ? half : 0)) % SIGNAL_CYCLE) + SIGNAL_CYCLE) % SIGNAL_CYCLE;
  if (ph < SIGNAL.green) return 'green';
  ph -= SIGNAL.green;
  if (ph < SIGNAL.yellow) return 'yellow';
  return 'red';
}

/** seconds until the group turns green (0 while green) */
export function untilGreen(group: number, t: number): number {
  const half = SIGNAL_CYCLE / 2;
  const ph = (((t + (group ? half : 0)) % SIGNAL_CYCLE) + SIGNAL_CYCLE) % SIGNAL_CYCLE;
  return ph < SIGNAL.green ? 0 : SIGNAL_CYCLE - ph;
}

/** The clock of every traffic light (seconds): advanced by the road view, read by the traffic. */
export const roadClock = { t: 0 };
