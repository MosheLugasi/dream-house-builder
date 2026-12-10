import type { AudioEngine } from './types';

/** Silent stand-in used until the real engine is loaded (and in tests). */
const silent: AudioEngine = {
  unlock() {},
  unlocked: false,
  muted: false,
  volume: 1,
  play() {},
  footstep() {},
  note() {},
  setAmbience() {},
  setVehicle() {},
  setLoop() {},
  silence() {},
};

/** The game's sound engine. A live binding: it starts silent and is swapped for the real one. */
export let audio: AudioEngine = silent;

let ready: (engine: AudioEngine) => void = () => {};
/** Resolves with the real engine once it is loaded (never in Node, or when sound is unavailable). */
export const audioReady = new Promise<AudioEngine>((resolve) => {
  ready = resolve;
});

// The synthesizer is loaded lazily and only in a browser.
if (typeof window !== 'undefined') {
  const mods = import.meta.glob<{ audio: AudioEngine }>('./AudioEngine.ts');
  const load = mods['./AudioEngine.ts'];
  if (load) {
    load()
      .then((m) => {
        if (!m.audio) return;
        // a mute pressed before the engine was there still counts
        if (silent.muted) m.audio.muted = true;
        audio = m.audio;
        ready(audio);
      })
      .catch((err) => console.warn('sound is unavailable', err));
  }
}
