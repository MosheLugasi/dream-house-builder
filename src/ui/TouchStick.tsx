import { useEffect, useRef, useState, type PointerEvent } from 'react';
import type { Engine } from '../render3d/Engine';
import { useMiniGame } from '../game/minigames/store';
import { GAME_KEYS, type TouchKey } from './touchKeys';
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

/** what Space does now (polled: the walk controller is not a store) */
function useSpace(engine: Engine | null): 'brake' | 'hop' | null {
  const [does, setDoes] = useState<'brake' | 'hop' | null>(null);
  useEffect(() => {
    const t = setInterval(() => setDoes(engine?.walk.spaceDoes ?? null), 200);
    return () => clearInterval(t);
  }, [engine]);
  return does;
}

const BRAKE: TouchKey = { code: 'Space', icon: '🛑', label: 'בלם' };
const HOP: TouchKey = { code: 'Space', icon: '🦘', label: 'קפיצה' };
const HORN: TouchKey = { code: 'KeyH', icon: '📢', label: 'צופר' };

/**
 * Walking, driving and flying without a keyboard: a thumb stick in the left corner (the rest of the
 * picture is dragged to look round, as with the mouse) and beside it the few keys that are needed right now:
 * the brake of a vehicle, what a mini-game asks for. All of them do exactly what the keyboard's keys do.
 */
export function TouchStick({ engine, driving, flying }: { engine: Engine | null; driving: boolean; flying: boolean }) {
  const pad = useRef<HTMLDivElement>(null);
  const finger = useRef<number | null>(null);
  const held = useRef<string[]>([]);
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const game = useMiniGame((s) => s.active);
  const space = useSpace(engine);

  const hold = (keys: string[]) => {
    const walk = engine?.walk;
    if (!walk) return;
    for (const k of held.current) if (!keys.includes(k)) walk.letGo(k);
    // (the ones that stay down repeat, as on a keyboard: leaving a seat or the window may have let go of them)
    for (const k of keys) walk.press(k, held.current.includes(k));
    held.current = keys;
  };
  const release = () => {
    finger.current = null;
    setKnob({ x: 0, y: 0 });
    hold([]);
  };
  // nothing stays held when the stick goes away or changes its meaning
  useEffect(() => release, [engine, driving, flying]);
  useEffect(() => {
    const t = setInterval(() => held.current.length && hold(held.current), 250);
    return () => clearInterval(t);
  }, [engine]);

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

  const more = (game && GAME_KEYS[game]) || [];
  const keys = [...more];
  if (driving || flying) {
    if (space && !more.some((k) => k.code === 'Space')) keys.push(space === 'brake' ? BRAKE : HOP);
    if (!flying && !game && space === 'brake') keys.push(HORN);
  }
  // (on foot the emote bar has the jump; a game puts that bar away)
  else if (game && game !== 'dance' && !more.some((k) => k.code === 'Space')) keys.push(HOP);

  return (
    <div className="touch-stick">
      {/* (the dance is danced on its four arrows) */}
      {game !== 'dance' && (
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
      )}
      <div className="ts-keys">
        {keys.map((k) => (
          <HeldKey key={k.code} k={k} engine={engine} />
        ))}
      </div>
    </div>
  );
}

function HeldKey({ k, engine }: { k: TouchKey; engine: Engine | null }) {
  const down = useRef(false);
  const up = () => {
    if (down.current) engine?.walk.letGo(k.code);
    down.current = false;
  };
  // (the button may go while the finger is on it: the game is over, the driver gets out)
  useEffect(() => up, [engine]);
  return (
    <button
      aria-label={k.label}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        down.current = true;
        engine?.walk.press(k.code);
      }}
      onPointerUp={up}
      onPointerCancel={up}
      onContextMenu={(e) => e.preventDefault()}
    >
      <span>{k.icon}</span>
      <small>{k.label}</small>
    </button>
  );
}
