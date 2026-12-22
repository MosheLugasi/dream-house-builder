/**
 * The picture under the plan (tracing a real floor plan): the plan view only knows these hooks; the feature
 * itself (store/trace.ts) is loaded when somebody first uses it.
 */
export const underlay: {
  /** draw the picture of a level, in plan coordinates: under the plan, or (while it is being measured) over it (set by store/trace.ts) */
  draw: ((ctx: CanvasRenderingContext2D, levelId: string, over: boolean) => void) | null;
  /** the plan was drawn: whatever lies over it (the measuring line) follows */
  drawn: (() => void) | null;
  /** (set by the plan view) draw again soon */
  redraw: () => void;
  /** (set by the plan view) screen pixels per meter, and where the plan's origin is on the canvas */
  view: () => { scale: number; x: number; y: number; width: number; height: number } | null;
} = { draw: null, drawn: null, redraw: () => {}, view: () => null };
