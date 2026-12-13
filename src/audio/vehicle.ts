/**
 * Continuous vehicle sounds. `set()` is called every frame with speed (m/s) and throttle (0…1); every parameter
 * follows through `setTargetAtTime`, so there is no zipper noise, and a model fades in / out when it starts or stops.
 */
import type { VehicleSound } from './types';
import { Patch, Smooth, chain, clamp, type Graph } from './util';
import { aircraftVoice } from './aircraft';

interface Model {
  /** the voice this model plays (a change of voice rebuilds it) */
  kind: string;
  patch: Patch;
  master: GainNode;
  level: number;
  /** `rpm` (0…1 of the redline) and `gear` come from the driving simulation when it runs the vehicle */
  update(speed: number, throttle: number, now: number, rpm?: number, gear?: number): void;
}

/** Sawtooth → high-pass → resonances: every cycle of the saw becomes one little "tick" / "chug". */
function pulseTrain(p: Patch, out: AudioNode, rate: number, hp: number, res: readonly (readonly [number, number, number])[]): OscillatorNode {
  const o = p.osc('sawtooth', rate);
  const h = p.bq('highpass', hp, 0.7);
  o.connect(h);
  for (const [f, q, g] of res) chain(h, p.bq('bandpass', f, q), p.gain(g), out);
  return o;
}

/** slow random wobble (±depth around 1) for a gain – keeps steady sounds from droning */
function wobble(p: Patch, target: GainNode, cutoff: number, depth: number): void {
  chain(p.noise('brown'), p.bq('lowpass', cutoff, 0.7), p.gain(depth * 6), target.gain);
}

/** Combustion engine voices (`VehicleSound.engine`, or the default of a kind). */
type Voice = 'v8' | 'tsi' | 'car' | 'bus' | 'truck' | 'moped' | 'sport' | 'vtwin' | 'dirt' | 'kart' | 'quad' | ModelVoice;

interface EngineCfg {
  /** firing frequency at idle / at the redline, Hz */
  idle: number;
  top: number;
  lp0: number;
  lpT: number;
  lpR: number;
  sub: number;
  hp: number;
  /** up-shift speeds, m/s (none: a CVT / centrifugal clutch – the revs follow the throttle) */
  gears: number[];
  tyre: number;
  body: number;
  level: number;
  clatter: number;
  /** detune of the second saw, cents */
  detune: number;
  /** final low-pass of the tone */
  tame: number;
  /** combustion clatter band, Hz */
  clatterF: number;
  /** gain of the smooth saw tone (multi-cylinder hum) */
  saw?: number;
  /** single / twin cylinder: a train of distinct pulses at the firing rate through these resonances */
  pulse?: { gain: number; hp: number; res: readonly (readonly [number, number, number])[] };
  /** V-twin: the second cylinder fires this long (s) after the first – "potato-potato" */
  twin?: number;
  /** top speed the gearbox is laid out for (CVT engines), m/s */
  vmax?: number;
}

// ---- Fiat 500 1.2 8V (FIRE 1242 cc, two valves per cylinder): a small, buzzy, slightly raspy four with little bass.
// Combustion frequency 4 × rpm / 120: ~26 Hz at its 780 rpm idle, 208 Hz at the 6250 rpm cut.
const FIRE: EngineCfg = {
  idle: 26, top: 208, lp0: 470, lpT: 860, lpR: 640, sub: 0.09, hp: 96, gears: [8, 15, 23, 32, 42], tyre: 600, body: 610, level: 0.16, clatter: 0.17, detune: 7, tame: 2700, clatterF: 2050,
  pulse: { gain: 0.3, hp: 170, res: [[360, 3, 0.5], [880, 3, 0.42], [1700, 3, 0.18]] },
};

/* ---- voices of single detailed road car models (followed by the simulation's revs, like 'v8' / 'tsi') ---- */
type ModelVoice = 'skyactiv' | 'fire' | 'd6';
const MODEL_ENGINES: Record<ModelVoice, EngineCfg> = {
  fire: FIRE,
  // Mazda MX-5 ND2: naturally aspirated 2.0 in-line four, 750 – 7500 rpm (25 – 250 Hz firing): a clean, rising
  // intake howl with a light raspy edge near the redline
  skyactiv: { idle: 25, top: 250, lp0: 520, lpT: 1150, lpR: 1050, sub: 0.14, hp: 70, gears: [8, 16, 25, 37, 49], tyre: 600, body: 640, level: 0.18, clatter: 0.07, detune: 6, tame: 3600, clatterF: 2300, saw: 0.62,
    pulse: { gain: 0.28, hp: 140, res: [[300, 3, 0.55], [720, 3, 0.42], [1550, 3, 0.18]] } },
  // Land Rover Defender D300: 3.0 inline-six diesel, firing rate rpm × 6 / 120 (idle 750 rpm = 37.5 Hz, 4600 rpm
  // limiter = 230 Hz): a smooth six-cylinder hum, the diesel knock in the clatter band, eight close gears
  d6: { idle: 37.5, top: 230, lp0: 330, lpT: 640, lpR: 420, sub: 0.38, hp: 45, gears: [7, 13, 19, 26, 34, 43, 53], tyre: 520, body: 300, level: 0.19, clatter: 0.34, detune: 7, tame: 1900, clatterF: 1250, saw: 0.6,
    pulse: { gain: 0.3, hp: 70, res: [[180, 3, 0.6], [420, 3, 0.45], [1100, 3, 0.2]] } },
};
const SIM_VOICES: ReadonlySet<string> = new Set(['v8', 'tsi', ...Object.keys(MODEL_ENGINES)]);

const ENGINES: Record<Voice, EngineCfg> = {
  ...MODEL_ENGINES,
  // Four-stroke combustion frequency = rpm × cylinders / 120.
  v8: { idle: 63, top: 500, lp0: 380, lpT: 1350, lpR: 880, sub: 0.63, hp: 38, gears: [8, 16, 25, 37, 49], tyre: 680, body: 320, level: 0.21, clatter: 0.14, detune: 11, tame: 3450, clatterF: 1330, saw: 0.72,
    pulse: { gain: 0.42, hp: 90, res: [[135, 3, 0.68], [350, 4, 0.44], [870, 3, 0.24]] } },
  tsi: { idle: 27, top: 217, lp0: 410, lpT: 690, lpR: 490, sub: 0.17, hp: 68, gears: [8, 16, 25, 37, 49], tyre: 580, body: 520, level: 0.17, clatter: 0.1, detune: 5, tame: 2130, clatterF: 1800,
    pulse: { gain: 0.24, hp: 155, res: [[320, 3, 0.52], [770, 3, 0.34]] } },
  car: { idle: 27, top: 98, lp0: 520, lpT: 720, lpR: 420, sub: 0.25, hp: 80, gears: [6.5, 13.5, 21, 29], tyre: 640, body: 430, level: 0.24, clatter: 0.22, detune: 9, tame: 2200, clatterF: 1600 },
  bus: { idle: 19, top: 66, lp0: 420, lpT: 620, lpR: 260, sub: 0.4, hp: 60, gears: [5, 10.5, 16], tyre: 420, body: 300, level: 0.22, clatter: 0.6, detune: 14, tame: 1500, clatterF: 1100 },
  truck: { idle: 15, top: 52, lp0: 360, lpT: 560, lpR: 240, sub: 0.55, hp: 45, gears: [3.5, 7, 11, 16], tyre: 380, body: 260, level: 0.24, clatter: 0.75, detune: 18, tame: 1300, clatterF: 950 },
  // 50 cc two-stroke scooter: buzzy "ring-ding", revs follow the twist grip (variomatic)
  moped: {
    idle: 42, top: 150, lp0: 900, lpT: 1400, lpR: 700, sub: 0.05, hp: 140, gears: [], tyre: 900, body: 1300, level: 0.2, clatter: 0.35, detune: 6, tame: 4200, clatterF: 2600, saw: 0.55, vmax: 13,
    pulse: { gain: 0.5, hp: 300, res: [[1150, 4, 0.8], [2300, 4, 0.4], [620, 3, 0.4]] },
  },
  // in-line four sport bike: smooth, rising to a scream
  sport: { idle: 36, top: 330, lp0: 700, lpT: 1600, lpR: 1500, sub: 0.15, hp: 90, gears: [6, 11, 16, 21, 26], tyre: 800, body: 900, level: 0.17, clatter: 0.12, detune: 7, tame: 5200, clatterF: 2800, saw: 1 },
  // big V-twin cruiser: deep, uneven "potato-potato"
  vtwin: {
    idle: 8.5, top: 42, lp0: 380, lpT: 600, lpR: 360, sub: 0.6, hp: 38, gears: [5, 10, 15, 20], tyre: 520, body: 210, level: 0.25, clatter: 0.4, detune: 20, tame: 1400, clatterF: 1300, saw: 0.35, twin: 0.021,
    pulse: { gain: 1.1, hp: 30, res: [[95, 3, 0.9], [190, 3, 1.0], [420, 2.5, 0.5]] },
  },
  // single-cylinder four-stroke thumper (dirt bike): raspy, revvy
  dirt: {
    idle: 13, top: 95, lp0: 650, lpT: 1300, lpR: 900, sub: 0.3, hp: 60, gears: [5, 9, 13, 17], tyre: 600, body: 520, level: 0.26, clatter: 0.5, detune: 12, tame: 3200, clatterF: 2100, saw: 0.35,
    pulse: { gain: 0.9, hp: 60, res: [[240, 3, 0.9], [520, 3, 0.8], [1250, 3, 0.4]] },
  },
  // go-kart: a lawn-mower-like single with a centrifugal clutch
  kart: {
    idle: 28, top: 105, lp0: 800, lpT: 1300, lpR: 900, sub: 0.1, hp: 110, gears: [], tyre: 900, body: 760, level: 0.22, clatter: 0.45, detune: 8, tame: 3600, clatterF: 2300, saw: 0.4, vmax: 12,
    pulse: { gain: 0.7, hp: 120, res: [[400, 3, 0.8], [900, 3, 0.6], [1900, 3, 0.25]] },
  },
  // ATV: a lazier single with an automatic box
  quad: {
    idle: 11, top: 70, lp0: 520, lpT: 900, lpR: 600, sub: 0.35, hp: 50, gears: [4, 8, 12], tyre: 450, body: 380, level: 0.26, clatter: 0.45, detune: 12, tame: 2400, clatterF: 1500, saw: 0.35,
    pulse: { gain: 0.9, hp: 45, res: [[160, 3, 0.9], [360, 3, 0.8], [800, 2.5, 0.35]] },
  },
};

function engine(g: Graph, voice: Voice, out: AudioNode): Model {
  const C = ENGINES[voice];
  const heavy = voice === 'bus' || voice === 'truck';
  const p = new Patch(g);
  const master = p.gain(0);
  master.connect(out);

  // --- engine tone: two detuned saws at the firing frequency + a square one octave below
  const o1 = p.osc('sawtooth', C.idle);
  const o2 = p.osc('sawtooth', C.idle);
  o2.detune.value = C.detune;
  const o3 = p.osc('square', C.idle / 2);
  const mix = p.gain(1);
  const saw = C.saw ?? 1;
  chain(o1, p.gain(0.5 * saw), mix);
  chain(o2, p.gain(0.4 * saw), mix);
  chain(o3, p.gain(C.sub), mix);
  const lp = p.bq('lowpass', C.lp0, 1.1);
  const tame = p.bq('lowpass', C.tame, 0.5);
  const eng = p.gain(0);
  const rough = p.gain(1);
  wobble(p, rough, 11, 0.16);
  // two all-passes smear the phases of the harmonics: same tone, far lower peaks than a raw sawtooth
  chain(mix, lp, tame, p.bq('highpass', C.hp, 0.7), p.bq('allpass', 170, 0.6), p.bq('allpass', 560, 0.6), eng, rough, master);
  // cycle-to-cycle irregularity: a few cents of random pitch jitter keep it from sounding like a test tone
  const jitter = chain(p.noise('brown'), p.bq('lowpass', 25, 0.7), p.gain(110));
  for (const o of [o1, o2, o3]) jitter.connect(o.detune);
  // body / exhaust resonance gives the tone some mid presence on small speakers
  const body = p.bq('bandpass', C.body, 1.4);
  chain(mix, body, p.gain(0.5), tame);

  // --- single / twin cylinders: every firing is a distinct pulse (a second, delayed one for a V-twin)
  let pOsc: OscillatorNode | null = null;
  if (C.pulse) {
    const pulses = p.gain(C.pulse.gain);
    pOsc = pulseTrain(p, pulses, C.idle, C.pulse.hp, C.pulse.res);
    jitter.connect(pOsc.detune);
    if (C.twin) {
      const d = p.add(g.ac.createDelay(0.2));
      d.delayTime.value = C.twin;
      const late = p.gain(0.85);
      chain(pulses, d, late, eng);
    }
    chain(pulses, eng);
  }

  // --- combustion clatter (strong on the diesels): noise gated by the firing pulses
  const cl = p.gain(0);
  const gate = p.gain(0.5);
  chain(o1, p.gain(0.5), gate.gain);
  chain(p.noise('white'), p.bq('bandpass', C.clatterF, 0.8), gate, cl, master);

  // --- tyres on the road
  const tyre = p.gain(0);
  const tyreF = p.bq('bandpass', C.tyre, 0.6);
  chain(p.noise('pink'), tyreF, p.bq('lowpass', 1800, 0.5), tyre, master);
  const air = p.gain(0);
  chain(p.noise('white'), p.bq('bandpass', 1500, 0.4), p.bq('lowpass', 3500, 0.5), air, master);

  const sF = [new Smooth(o1.frequency, 0.1), new Smooth(o2.frequency, 0.1), new Smooth(o3.frequency, 0.1)];
  const sP = pOsc ? new Smooth(pOsc.frequency, 0.1) : null;
  const sLp = new Smooth(lp.frequency, 0.09);
  const sEng = new Smooth(eng.gain, 0.09);
  const sCl = new Smooth(cl.gain, 0.09);
  const sTyre = new Smooth(tyre.gain, 0.15);
  const sTyreF = new Smooth(tyreF.frequency, 0.2);
  const sAir = new Smooth(air.gain, 0.2);
  let gear = 0;
  let revs = 0;
  let simGear: number | undefined;
  let shiftAt = -1;

  return {
    kind: voice,
    patch: p,
    master,
    level: C.level,
    update(speed, throttle, now, simRpm, gearIn) {
      const v = Math.abs(speed);
      let rpm: number;
      if (simRpm !== undefined) {
        // the simulation's engine: idle sits at ~12 % of the redline
        rpm = clamp((simRpm - 0.12) / 0.88, 0, 1.1);
        if (gearIn !== undefined && simGear !== undefined && gearIn !== simGear) shiftAt = now;
        simGear = gearIn;
      } else if (!C.gears.length) {
        // variomatic: the revs jump with the throttle and climb a little with the speed
        const want = 0.12 + throttle * 0.62 + clamp(v / (C.vmax ?? 12), 0, 1.1) * 0.3;
        revs += (want - revs) * 0.25;
        rpm = clamp(revs, 0, 1.1);
      } else {
        // a simple automatic gearbox with hysteresis: revs climb in each gear and drop on the shift
        while (gear < C.gears.length && v > C.gears[gear]) gear++;
        while (gear > 0 && v < C.gears[gear - 1] - 1.6) gear--;
        const lo = gear === 0 ? 0 : C.gears[gear - 1] - 1.6;
        const hi = gear < C.gears.length ? C.gears[gear] : C.gears[gear - 1] * 1.7;
        const inGear = clamp((v - lo) / (hi - lo), 0, 1.15);
        rpm = (gear === 0 ? 0.0 : 0.3) + inGear * (gear === 0 ? 0.8 : 0.52);
        // pulling away / revving on the spot: the throttle lifts the revs before the vehicle moves
        rpm = Math.max(rpm, throttle * 0.38) + throttle * 0.06;
        rpm = clamp(rpm, 0, 1.1);
      }
      const f = simRpm !== undefined && SIM_VOICES.has(voice) ? Math.max(16, C.top * simRpm) : C.idle + (C.top - C.idle) * rpm;
      sF[0].set(f, now);
      sF[1].set(f, now);
      sF[2].set(f / 2, now);
      sP?.set(f, now);
      sLp.set(C.lp0 + C.lpT * throttle * (0.45 + 0.55 * rpm) + C.lpR * rpm, now);
      // a gear change: the drive is off for a moment – the note dips and comes back
      const shift = shiftAt >= 0 && now - shiftAt < 0.18 ? 0.55 : 1;
      sEng.set((0.62 + 0.3 * throttle) * (0.85 + 0.15 * rpm) * shift, now, shift < 1 ? 0.03 : undefined);
      sCl.set(C.clatter * (0.35 + 0.65 * throttle), now);
      const road = Math.pow(clamp(v / 16, 0, 1.2), 1.4);
      sTyre.set((heavy ? 0.55 : 0.5) * road, now);
      sTyreF.set(C.tyre * (0.8 + 0.5 * clamp(v / 16, 0, 1)), now);
      sAir.set(0.12 * Math.pow(clamp(v / 22, 0, 1.2), 2), now);
    },
  };
}

/** Electric drive: a soft inverter whine rising with the speed, a little hum, the tyres. */
function electric(g: Graph, out: AudioNode): Model {
  const p = new Patch(g);
  const master = p.gain(0);
  master.connect(out);
  const whine = p.osc('sine', 180);
  const whine2 = p.osc('triangle', 360);
  const wg = p.gain(0);
  chain(whine, p.gain(0.6), wg);
  chain(whine2, p.gain(0.18), wg);
  chain(wg, p.bq('lowpass', 2600, 0.5), master);
  const hum = p.gain(0.05);
  chain(p.osc('sine', 100), hum, master);
  const tyre = p.gain(0);
  chain(p.noise('pink'), p.bq('bandpass', 700, 0.6), p.bq('lowpass', 1800, 0.5), tyre, master);
  const sW = new Smooth(whine.frequency, 0.12);
  const sW2 = new Smooth(whine2.frequency, 0.12);
  const sWg = new Smooth(wg.gain, 0.1);
  const sTyre = new Smooth(tyre.gain, 0.15);
  return {
    kind: 'electric',
    patch: p,
    master,
    level: 0.16,
    update(speed, throttle, now) {
      const v = Math.abs(speed);
      const f = 160 + v * 55;
      sW.set(f, now);
      sW2.set(f * 2.03, now);
      sWg.set(0.04 + 0.22 * throttle * clamp(v / 3 + 0.3, 0, 1) + 0.05 * clamp(v / 10, 0, 1), now);
      sTyre.set(0.5 * Math.pow(clamp(v / 16, 0, 1.2), 1.4), now);
    },
  };
}

function tractor(g: Graph, out: AudioNode): Model {
  const p = new Patch(g);
  const master = p.gain(0);
  master.connect(out);
  // slow single-cylinder-ish diesel: every power stroke is an audible "chug"
  const sum = p.gain(0);
  const o = pulseTrain(p, sum, 8, 30, [
    [86, 3.5, 0.45],
    [172, 3.5, 1.1],
    [345, 3, 0.9],
    [720, 2, 0.45],
  ]);
  const rough = p.gain(1);
  wobble(p, rough, 9, 0.12);
  chain(sum, p.bq('lowpass', 1400, 0.5), p.bq('highpass', 48, 0.7), rough, master);
  // tappet clatter riding on each stroke
  const cl = p.gain(0);
  const gate = p.gain(0.45);
  chain(o, p.gain(0.55), gate.gain);
  chain(p.noise('white'), p.bq('bandpass', 1500, 0.9), gate, cl, master);
  const tyre = p.gain(0);
  chain(p.noise('brown'), p.bq('bandpass', 170, 0.8), tyre, master);

  const sRate = new Smooth(o.frequency, 0.14);
  const sSum = new Smooth(sum.gain, 0.1);
  const sCl = new Smooth(cl.gain, 0.1);
  const sTyre = new Smooth(tyre.gain, 0.2);
  return {
    kind: 'tractor',
    patch: p,
    master,
    level: 0.32,
    update(speed, throttle, now) {
      const v = Math.abs(speed);
      sRate.set(clamp(7.5 + 8 * throttle + v * 0.9, 6, 26), now);
      sSum.set(0.55 + 0.45 * throttle, now);
      sCl.set(0.1 * (0.4 + 0.6 * throttle), now);
      sTyre.set(1.6 * clamp(v / 8, 0, 1), now);
    },
  };
}

function bicycle(g: Graph, out: AudioNode): Model {
  const p = new Patch(g);
  const master = p.gain(0);
  master.connect(out);
  const bright = p.bq('lowpass', 6500, 0.5);
  bright.connect(master);

  // freewheel pawls: only while coasting
  const fw = p.gain(0);
  const fwOsc = pulseTrain(p, fw, 10, 1400, [
    [3300, 5, 1],
    [5000, 6, 0.4],
    [1900, 4, 0.35],
  ]);
  fw.connect(bright);
  // chain over the sprockets: only while pedalling – a softer, lower, slightly noisy purr
  const ch = p.gain(0);
  const chOsc = pulseTrain(p, ch, 9, 500, [
    [1150, 3, 1],
    [2300, 3.5, 0.5],
  ]);
  const chNoise = p.gain(0.5);
  chain(chOsc, p.gain(0.5), chNoise.gain);
  chain(p.noise('white'), p.bq('bandpass', 1700, 1.2), chNoise, p.gain(0.3), ch);
  ch.connect(bright);
  // tyres
  const tyre = p.gain(0);
  const wob = p.gain(1);
  wobble(p, wob, 4, 0.12);
  chain(p.noise('white'), p.bq('bandpass', 1700, 0.5), p.bq('highpass', 600, 0.5), wob, tyre, bright);

  const sFw = new Smooth(fw.gain, 0.06);
  const sFwRate = new Smooth(fwOsc.frequency, 0.12);
  const sCh = new Smooth(ch.gain, 0.08);
  const sChRate = new Smooth(chOsc.frequency, 0.12);
  const sTyre = new Smooth(tyre.gain, 0.15);
  return {
    kind: 'bicycle',
    patch: p,
    master,
    level: 0.5,
    update(speed, throttle, now) {
      const v = Math.abs(speed);
      const moving = clamp((v - 0.25) / 0.6, 0, 1);
      sFwRate.set(clamp(4 + v * 4.6, 4, 42), now);
      sFw.set(0.9 * moving * (1 - clamp(throttle * 2.5, 0, 1)), now);
      sChRate.set(clamp(7 + v * 2.2, 7, 26), now);
      sCh.set(0.55 * clamp(throttle * 2, 0, 1) * clamp(v / 0.8 + 0.3, 0, 1), now);
      sTyre.set(0.3 * Math.pow(clamp(v / 9, 0, 1.2), 1.3), now);
    },
  };
}

function scooter(g: Graph, out: AudioNode): Model {
  const p = new Patch(g);
  const master = p.gain(0);
  master.connect(out);
  const lp = p.bq('lowpass', 5000, 0.5);
  lp.connect(master);
  // small hard wheels on pavement: a gritty band whose loudness jitters with the surface
  const roll = p.gain(0);
  const jit = p.gain(0.8);
  wobble(p, jit, 28, 0.55);
  const rollF = p.bq('bandpass', 1050, 0.9);
  chain(p.noise('pink'), rollF, jit, roll, lp);
  // deck / stem rattle and the low rumble through the board
  const low = p.gain(0);
  chain(p.noise('brown'), p.bq('bandpass', 190, 1), low, lp);
  // paving joints: tick-tock at a rate that follows speed
  const joints = p.gain(0);
  const jOsc = pulseTrain(p, joints, 5, 120, [
    [520, 4, 1],
    [1650, 4, 0.5],
    [2900, 3, 0.2],
  ]);
  joints.connect(lp);

  const sRoll = new Smooth(roll.gain, 0.12);
  const sRollF = new Smooth(rollF.frequency, 0.2);
  const sLow = new Smooth(low.gain, 0.15);
  const sJ = new Smooth(joints.gain, 0.12);
  const sJRate = new Smooth(jOsc.frequency, 0.15);
  return {
    kind: 'scooter',
    patch: p,
    master,
    level: 0.17,
    update(speed, throttle, now) {
      const v = Math.abs(speed);
      const k = Math.pow(clamp(v / 6, 0, 1.3), 1.2) * (1 + 0.15 * throttle);
      sRoll.set(2.2 * k, now);
      sRollF.set(850 + 500 * clamp(v / 6, 0, 1.3), now);
      sLow.set(0.7 * k, now);
      sJ.set(0.8 * clamp((v - 0.2) / 1.5, 0, 1), now);
      sJRate.set(clamp(v / 0.45, 0.5, 16), now);
    },
  };
}

/** The engine voice of a particular car model (one row per detailed road car). */
export const MODEL_VOICE: Readonly<Record<string, string>> = {
  'car-mustang-gt-2022': 'v8',
  'car-superb-2021': 'tsi',
  'car-fiat500-2016': 'fire',
  'car-mx5-2019': 'skyactiv',
  'car-defender110-2020': 'd6',
};

/** Which synthesized voice plays a vehicle sound. */
export function voiceOf(v: Pick<VehicleSound, 'kind' | 'engine' | 'aircraft' | 'model'>): string {
  if (v.aircraft) return v.aircraft;
  if (v.model && MODEL_VOICE[v.model]) return MODEL_VOICE[v.model];
  switch (v.engine) {
    case 'petrol':
      return v.kind === 'bus' ? 'bus' : 'car';
    case 'diesel':
      return v.kind === 'car' ? 'bus' : v.kind === 'truck' ? 'truck' : 'bus';
    case 'electric':
    case 'moped':
    case 'sport':
    case 'vtwin':
    case 'dirt':
    case 'kart':
    case 'quad':
    case 'truck':
      return v.engine;
  }
  switch (v.kind) {
    case 'car':
    case 'bus':
    case 'truck':
    case 'bicycle':
    case 'scooter':
      return v.kind;
    case 'motorcycle':
      return 'sport';
    case 'quad':
      return 'quad';
    default:
      return 'tractor';
  }
}

/** Tyre screech: a squealing, slightly wavering band of noise with a tonal core. */
interface Screech {
  patch: Patch;
  sG: Smooth;
  sF: Smooth;
  sT: Smooth;
}

function screech(g: Graph, out: AudioNode): Screech {
  const p = new Patch(g);
  const master = p.gain(0);
  master.connect(out);
  const band = p.bq('bandpass', 1250, 5);
  chain(p.noise('pink'), band, p.gain(1.6), master);
  chain(p.noise('white'), p.bq('bandpass', 2600, 9), p.gain(0.5), master);
  // the squeal itself: a wavering tone
  const tone = p.osc('triangle', 1180);
  chain(chain(p.noise('brown'), p.bq('lowpass', 9, 0.7), p.gain(900)), tone.detune);
  chain(tone, p.bq('bandpass', 1200, 3), p.gain(0.22), master);
  return { patch: p, sG: new Smooth(master.gain, 0.05), sF: new Smooth(band.frequency, 0.1), sT: new Smooth(tone.frequency, 0.1) };
}

export class VehicleSynth {
  private cur: Model | null = null;
  private dying: { m: Model; at: number }[] = [];
  private lastCall = -1;
  private squeal: Screech | null = null;
  private squealOn = false;

  constructor(
    private readonly g: Graph,
    private readonly out: AudioNode,
  ) {}

  get active(): boolean {
    return this.cur !== null;
  }

  set(v: VehicleSound | null, now: number): void {
    const voice = v ? voiceOf(v) : '';
    if (v && this.cur && this.cur.kind !== voice) this.stop(now);
    if (!v) {
      this.stop(now);
      this.setSkid(0, 0, now);
      return;
    }
    if (!this.cur && (voice === 'prop' || voice === 'jet' || voice === 'rotor')) {
      // aeroplanes and helicopters (audio/aircraft.ts)
      const m = aircraftVoice(this.g, this.out, voice);
      m.master.gain.setValueAtTime(0, now);
      m.master.gain.setTargetAtTime(m.level, now, 0.12);
      this.cur = m;
    }
    if (!this.cur) {
      const m =
        voice === 'bicycle'
          ? bicycle(this.g, this.out)
          : voice === 'scooter'
            ? scooter(this.g, this.out)
            : voice === 'tractor'
              ? tractor(this.g, this.out)
              : voice === 'electric'
                ? electric(this.g, this.out)
                : engine(this.g, voice as Voice, this.out);
      m.master.gain.setValueAtTime(0, now);
      m.master.gain.setTargetAtTime(m.level, now, 0.12);
      this.cur = m;
    }
    const rpm = v.rpm !== undefined && Number.isFinite(v.rpm) ? v.rpm : undefined;
    this.cur.update(Number.isFinite(v.speed) ? v.speed : 0, clamp(Number.isFinite(v.throttle) ? v.throttle : 0, 0, 1), now, rpm, v.gear);
    this.setSkid(Number.isFinite(v.skid) ? (v.skid ?? 0) : 0, Number.isFinite(v.speed) ? Math.abs(v.speed) : 0, now);
    this.lastCall = now;
  }

  /** tyres sliding: 0…1 (made on first use, kept while driving) */
  private setSkid(level: number, speed: number, now: number): void {
    const on = level > 0.03 && speed > 1;
    if (!on && !this.squealOn) return;
    this.squealOn = on;
    const s = (this.squeal ??= screech(this.g, this.out));
    const k = on ? Math.pow(clamp(level, 0, 1), 1.2) * clamp(speed / 6, 0.35, 1) : 0;
    s.sG.set(0.26 * k, now);
    s.sF.set(1050 + 500 * k + speed * 12, now);
    s.sT.set(1100 + speed * 18, now);
  }

  private stop(now: number): void {
    const m = this.cur;
    if (!m) return;
    this.cur = null;
    m.master.gain.setTargetAtTime(0, now, 0.1);
    this.dying.push({ m, at: now + 0.9 });
  }

  /** housekeeping: frees faded-out models and stops a vehicle the game forgot about */
  pump(now: number): void {
    if (this.cur && now - this.lastCall > 0.6) this.stop(now);
    if (this.squealOn && now - this.lastCall > 0.3) this.setSkid(0, 0, now);
    if (this.dying.length) {
      this.dying = this.dying.filter((d) => {
        if (d.at > now) return true;
        d.m.patch.dispose();
        return false;
      });
    }
  }

  dispose(): void {
    this.cur?.patch.dispose();
    this.cur = null;
    this.squeal?.patch.dispose();
    this.squeal = null;
    this.squealOn = false;
    for (const d of this.dying) d.m.patch.dispose();
    this.dying = [];
  }
}
