import { create } from 'zustand';

/**
 * The player's driving setting (a device preference like the quality preset: localStorage, never the
 * project). 'realistic': the full simulation (wheelspin, slides, spin-outs); 'easy': more grip,
 * traction and stability control, a gentler handbrake and damage that barely slows the car.
 */
export type DriveAssist = 'easy' | 'realistic';

const KEY = 'dhb.drive';

export function loadDriveAssist(): DriveAssist {
  try {
    const v = typeof localStorage !== 'undefined' ? localStorage.getItem(KEY) : null;
    if (v) return (JSON.parse(v) as { assist?: string }).assist === 'easy' ? 'easy' : 'realistic';
  } catch {
    /* storage unavailable or an old value */
  }
  return 'realistic';
}

interface DriveSettings {
  assist: DriveAssist;
  setAssist(a: DriveAssist): void;
}

export const useDriveSettings = create<DriveSettings>((set) => ({
  assist: loadDriveAssist(),
  setAssist(assist) {
    set({ assist });
    try {
      localStorage.setItem(KEY, JSON.stringify({ assist }));
    } catch {
      /* this session only */
    }
  },
}));

// another tab changed it
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === KEY) useDriveSettings.setState({ assist: loadDriveAssist() });
  });
}
