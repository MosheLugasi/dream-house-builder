/**
 * Aircraft engine voices for the vehicle synth (`VehicleSound.aircraft`): a piston engine turning a
 * propeller (a buzzing drone with the blades beating through it), a jet (turbine whine over a roar) and a
 * helicopter (the rotor's "wop-wop" over a turbine whine). Plus the wind rushing past at speed.
 * `rpm` (0…1) is the propeller / rotor speed from the flight model, `throttle` the power delivered.
 */
import { Patch, Smooth, chain, clamp, type Graph } from './util';

export type AircraftVoice = 'prop' | 'jet' | 'rotor';

export interface AircraftModel {
  kind: string;
  patch: Patch;
  master: GainNode;
  level: number;
  update(speed: number, throttle: number, now: number, rpm?: number): void;
}

/** wind past the airframe: a band of noise that opens up with the speed */
function wind(p: Patch, out: AudioNode): { set(speed: number, now: number): void } {
  const g = p.gain(0);
  const f = p.bq('bandpass', 400, 0.6);
  chain(p.noise('pink'), f, g, out);
  const sG = new Smooth(g.gain, 0.3);
  const sF = new Smooth(f.frequency, 0.4);
  return {
    set(speed, now) {
      const k = clamp(speed / 60, 0, 1.4);
      sG.set(0.5 * k * k, now);
      sF.set(300 + 900 * k, now);
    },
  };
}

function prop(g: Graph, out: AudioNode): AircraftModel {
  const p = new Patch(g);
  const master = p.gain(0);
  master.connect(out);
  const lp = p.bq('lowpass', 900, 0.8);
  lp.connect(master);
  // the engine: detuned saws at the firing rate, a square an octave below
  const o1 = p.osc('sawtooth', 28);
  const o2 = p.osc('sawtooth', 28);
  o2.detune.value = 14;
  const o3 = p.osc('square', 14);
  const eng = p.gain(0.5);
  chain(o1, p.gain(0.4), eng);
  chain(o2, p.gain(0.35), eng);
  chain(o3, p.gain(0.25), eng);
  // the blades beat through it (amplitude modulation at the blade passing rate)
  const beat = p.gain(0.65);
  const lfo = p.osc('sine', 40);
  chain(lfo, p.gain(0.35), beat.gain);
  chain(eng, beat, lp);
  // prop wash: noise beating with the blades
  const wash = p.gain(0);
  chain(p.noise('pink'), p.bq('bandpass', 700, 0.7), wash, master);
  const w = wind(p, master);
  const sF1 = new Smooth(o1.frequency, 0.25);
  const sF2 = new Smooth(o2.frequency, 0.25);
  const sF3 = new Smooth(o3.frequency, 0.25);
  const sL = new Smooth(lfo.frequency, 0.25);
  const sLp = new Smooth(lp.frequency, 0.25);
  const sWash = new Smooth(wash.gain, 0.3);
  const sE = new Smooth(eng.gain, 0.3);
  return {
    kind: 'prop',
    patch: p,
    master,
    level: 0.34,
    update(speed, throttle, now, rpm = throttle) {
      const r = clamp(rpm, 0, 1);
      const f = 22 + 58 * r;
      sF1.set(f, now);
      sF2.set(f, now);
      sF3.set(f / 2, now);
      sL.set(f * 1.3, now);
      sLp.set(500 + 1400 * clamp(throttle, 0, 1) + 300 * r, now);
      sE.set(r < 0.05 ? 0 : 0.3 + 0.5 * r, now);
      sWash.set(0.25 * r * r, now);
      w.set(speed, now);
    },
  };
}

function jet(g: Graph, out: AudioNode): AircraftModel {
  const p = new Patch(g);
  const master = p.gain(0);
  master.connect(out);
  // the roar: brown + pink noise through a low-pass that opens with the thrust
  const roar = p.gain(0);
  const lp = p.bq('lowpass', 600, 0.6);
  chain(p.noise('brown'), p.gain(1.2), lp);
  chain(p.noise('pink'), p.gain(0.5), lp);
  chain(lp, roar, master);
  // the turbine whine: two thin tones rising with the spool
  const w1 = p.osc('triangle', 1800);
  const w2 = p.osc('sine', 3700);
  const whine = p.gain(0);
  chain(w1, p.gain(0.5), whine);
  chain(w2, p.gain(0.3), whine);
  chain(whine, p.bq('bandpass', 2600, 0.8), master);
  const w = wind(p, master);
  const sRoar = new Smooth(roar.gain, 0.4);
  const sLp = new Smooth(lp.frequency, 0.5);
  const sW = new Smooth(whine.gain, 0.4);
  const sF1 = new Smooth(w1.frequency, 0.6);
  const sF2 = new Smooth(w2.frequency, 0.6);
  return {
    kind: 'jet',
    patch: p,
    master,
    level: 0.36,
    update(speed, throttle, now, rpm = throttle) {
      const r = clamp(rpm, 0, 1);
      const t = clamp(throttle, 0, 1);
      sRoar.set(0.15 + 0.85 * t * r, now);
      sLp.set(400 + 2600 * t, now);
      sW.set(r < 0.05 ? 0 : 0.06 + 0.1 * r, now);
      sF1.set(900 + 2400 * r, now);
      sF2.set(1900 + 4200 * r, now);
      w.set(speed, now);
    },
  };
}

function rotor(g: Graph, out: AudioNode): AircraftModel {
  const p = new Patch(g);
  const master = p.gain(0);
  master.connect(out);
  // the blades slapping the air: low noise chopped at the blade passing rate
  const chop = p.gain(0);
  const body = p.bq('bandpass', 140, 0.9);
  chain(p.noise('brown'), p.gain(1.5), body);
  chain(p.noise('pink'), p.bq('bandpass', 380, 1.2), p.gain(0.4), body);
  const am = p.gain(0.2);
  const lfo = p.osc('sawtooth', 14);
  chain(lfo, p.gain(0.8), am.gain);
  chain(body, am, chop, master);
  // turbine whine
  const w1 = p.osc('triangle', 2200);
  const whine = p.gain(0);
  chain(w1, whine, p.bq('bandpass', 2400, 1), master);
  const w = wind(p, master);
  const sChop = new Smooth(chop.gain, 0.3);
  const sRate = new Smooth(lfo.frequency, 0.5);
  const sW = new Smooth(whine.gain, 0.4);
  const sF = new Smooth(w1.frequency, 0.6);
  return {
    kind: 'rotor',
    patch: p,
    master,
    level: 0.4,
    update(speed, throttle, now, rpm = throttle) {
      const r = clamp(rpm, 0, 1);
      sRate.set(2 + 15 * r, now);
      sChop.set(r * (0.5 + 0.7 * clamp(throttle, 0, 1)), now);
      sW.set(r < 0.05 ? 0 : 0.05 * r, now);
      sF.set(1200 + 1800 * r, now);
      w.set(speed, now);
    },
  };
}

export function aircraftVoice(g: Graph, out: AudioNode, voice: AircraftVoice): AircraftModel {
  return voice === 'jet' ? jet(g, out) : voice === 'rotor' ? rotor(g, out) : prop(g, out);
}
