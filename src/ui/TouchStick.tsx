import { useEffect, useRef, useState, type PointerEvent } from 'react';
import type { Engine } from '../render3d/Engine';
import './touch-stick.css';

/** share of the stick's reach before it does anything, and from where the walker runs */
const DEAD = 0.28;
const RUN = 0.86;
/** a direction counts when it has this share of the push: eight ways, straight ahead a little wider */
const SIDE = 0.4;

const KEYS = ['KeyW', 'KeyS', 'KeyA', 'KeyD', 'ShiftLeft'] as const;
const FLIGHT_KEYS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'] as const;

/**
 * The keys a stick pushed to (x right, y down; −1…1) stands for. `run`: the rim is a run (on foot);
 * `flying`: the arrows, exactly as on the keyboard.
 */
export function stickKeys(x: number, y: number, run: boolean, flying = false): string[] {
  const r = Math.hypot(x, y);
  if (r < DEAD) return [];
  const [up, down, left, right] = flying ? FLIGHT_KEYS : KEYS;
  const out: string[] = [];
  if (y / r < -SIDE) out.push(up);
  else if (y / r > SIDE) out.push(down);
  if (x / r < -SIDE) out.push(left);
  else if (x / r > SIDE) out.push(right);
  if (run && r > RUN) out.push('ShiftLeft');
  return out;
}

const coarse = (): MediaQueryList | null => (typeof matchMedia === 'function' ? matchMedia('(pointer: coarse)') : null);

/** Is a finger the main pointer (phones, tablets)? */
export function useTouch(): boolean {
  const [on, setOn] = useState(() => !!coarse()?.matches);
  useEffect(() => {
    const m = coarse();
    if (!m) return;
    const change = () => setOn(m.matches);
    m.addEventListener('change', change);
    return () => m.removeEventListener('change', change);
  }, []);
  return on;
}

/**
 * Walking, driving and flying without a keyboard: a thumb stick in the left corner (the rest of the
 * picture is dragged to look round, as with the mouse) and, in a vehicle, the brake beside it.
 */
export function TouchStick({ engine, driving, flying }: { engine: Engine | null; driving: boolean; flying: boolean }) {
  const pad = useRef<HTMLDivElement>(null);
  const finger = useRef<number | null>(null);
  const held = useRef<string[]>([]);
  const [knob, setKnob] = useState({ x: 0, y: 0 });

  const hold = (keys: string[]) => {
    const walk = engine?.walk;
    if (!walk) return;
    for (const k of held.current) if (!keys.includes(k)) walk.setVirtualKey(k, false);
    // (all of them again: leaving a seat or the window may have let go of the keys)
    for (const k of keys) walk.setVirtualKey(k, true);
    held.current = keys;
  };
  const release = () => {
    finger.current = null;
    setKnob({ x: 0, y: 0 });
    hold([]);
  };
  // nothing stays held when the stick goes away or changes its meaning
  useEffect(() => release, [engine, driving, flying]);

  const move = (e: PointerEvent) => {
    if (finger.current !== e.pointerId || !pad.current) return;
    const b = pad.current.getBoundingClientRect();
    const reach = b.width * 0.36;
    let x = (e.clientX - b.left - b.width / 2) / reach;
    let y = (e.clientY - b.top - b.height / 2) / reach;
    const r = Math.hypot(x, y);
    if (r > 1) {
      x /= r;
      y /= r;
    }
    setKnob({ x: x * reach, y: y * reach });
    hold(stickKeys(x, y, !driving && !flying, flying));
  };
  const brake = (on: boolean) => engine?.walk.setVirtualKey('Space', on);

  return (
    <div className="touch-stick">
      <div
        ref={pad}
        className="ts-pad"
        role="application"
        aria-label="ג׳ויסטיק תנועה"
        onPointerDown={(e) => {
          if (finger.current !== null) return;
          finger.current = e.pointerId;
          e.currentTarget.setPointerCapture(e.pointerId);
          move(e);
        }}
        onPointerMove={move}
        onPointerUp={(e) => finger.current === e.pointerId && release()}
        onPointerCancel={(e) => finger.current === e.pointerId && release()}
      >
        <i style={{ transform: `translate(${knob.x}px, ${knob.y}px)` }} />
      </div>
      {(driving || flying) && (
        <button
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            brake(true);
          }}
          onPointerUp={() => brake(false)}
          onPointerCancel={() => brake(false)}
          onContextMenu={(e) => e.preventDefault()}
        >
          {flying || engine?.walk.motorDriver ? 'בלם' : 'קפיצה'}
        </button>
      )}
    </div>
  );
}
