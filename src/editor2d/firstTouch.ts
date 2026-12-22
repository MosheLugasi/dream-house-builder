import { useStore } from '../store/store';

/**
 * Zooming with two fingers: one of them always touches the screen a moment earlier, and with a tool in hand
 * it has already placed something. That is taken back when the second finger comes down.
 */
export class FirstTouch {
  private before: Pick<ReturnType<typeof useStore.getState>, 'project' | 'past' | 'future' | 'tool' | 'selection'> | null = null;
  private at = 0;
  private undo: () => void = () => {};

  /** The first finger lands (`undo`: puts back what the view itself remembers). */
  down(e: PointerEvent, undo: () => void): void {
    this.before = null;
    if (e.pointerType !== 'touch') return;
    const { project, past, future, tool, selection } = useStore.getState();
    this.before = { project, past, future, tool, selection };
    this.at = e.timeStamp;
    this.undo = undo;
  }

  /** The second finger lands: it was the start of a pinch. */
  second(e: PointerEvent): void {
    if (this.before && e.timeStamp - this.at < 400) {
      useStore.setState(this.before);
      this.undo();
    }
    this.before = null;
  }
}
