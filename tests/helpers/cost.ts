/**
 * How long something really computes, ms: the processor time of this thread alone (other programs and tests that
 * keep the machine busy do not count), the best of a few goes (the first warms the code up).
 */
export function costOf(fn: () => void, goes = 3): number {
  const p = (globalThis as unknown as { process: Record<'threadCpuUsage' | 'cpuUsage', (() => { user: number; system: number }) | undefined> }).process;
  const now = () => {
    const u = p.threadCpuUsage ? p.threadCpuUsage() : p.cpuUsage!();
    return (u.user + u.system) / 1000;
  };
  let best = Infinity;
  for (let i = 0; i < goes; i++) {
    const t = now();
    fn();
    best = Math.min(best, now() - t);
  }
  return best;
}
