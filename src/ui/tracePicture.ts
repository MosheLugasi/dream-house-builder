import { loadPart } from '../assets/loadPart';
import { useProgress } from '../game/progress';
import { useStore } from '../store/store';

/** Put a picture under the plan of the level being edited (loads the tracing on first use). */
export async function tracePicture(file: Blob): Promise<void> {
  if (useStore.getState().scope !== 'building') return;
  if (file.type === 'application/pdf') {
    useProgress.getState().setFlash('קובץ PDF? פתחו אותו, צלמו את המסך והדביקו כאן (Ctrl+V)');
    return;
  }
  const part = await loadPart(() => import('../store/trace')).catch(() => null);
  if (!part) {
    useProgress.getState().setFlash('📶 אין כרגע חיבור טוב לרשת. נסו שוב בעוד רגע');
    return;
  }
  window.dispatchEvent(new Event('dhb-trace'));
  await part.useTrace.getState().load(file);
}

/** Ask for a picture file. */
export function pickPicture(): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/*,application/pdf';
  input.onchange = () => {
    const f = input.files?.[0];
    if (f) void tracePicture(f);
  };
  input.click();
}
