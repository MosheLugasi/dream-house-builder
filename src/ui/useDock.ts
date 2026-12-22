import { useLayoutEffect, type RefObject } from 'react';

/** A panel at the bottom of the stage: the plan / the 3D view ends above it, so the whole house stays in sight. */
export function useDock(ref: RefObject<HTMLElement | null>, shown: boolean): void {
  useLayoutEffect(() => {
    const el = ref.current;
    const stage = el?.closest<HTMLElement>('.stage');
    if (!el || !stage) return;
    const fit = () => stage.style.setProperty('--dock', `${el.offsetHeight + 18}px`);
    let raf = 0;
    // (the view resizes in answer, which must not happen inside the observer's own round)
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(fit);
    });
    fit();
    ro.observe(el);
    return () => {
      ro.disconnect();
      cancelAnimationFrame(raf);
      stage.style.removeProperty('--dock');
    };
  }, [ref, shown]);
}
