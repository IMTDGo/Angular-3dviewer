/** The seven loop flags of the viewer (VW-57). */
export interface LoopState {
  /** Scene content changed. */
  needsRender: boolean;
  /** Only the overlay changed. */
  overlayDirty: boolean;
  /** The shadow map must be rebuilt. */
  shadowsDirty: boolean;
  /** Time of the last handled scene change. */
  lastInteractionTime: number;
  /** The user is holding a pointer on the camera controls. */
  pointerActive: boolean;
  accumulating: boolean;
  tabVisible: boolean;
}

export function createLoopState(): LoopState {
  return {
    needsRender: true,
    overlayDirty: false,
    shadowsDirty: true,
    lastInteractionTime: 0,
    pointerActive: false,
    accumulating: false,
    tabVisible: true,
  };
}

export type FrameAction =
  /** Tab hidden: do not schedule another frame. */
  | 'stop'
  /** Scene changed: leave accumulation and draw one interactive frame. */
  | 'interactive'
  /** Waiting to accumulate, overlay changed: draw one interactive frame. */
  | 'overlay'
  /** Nothing to draw. */
  | 'idle'
  /** Enter accumulation and draw the first sample. */
  | 'beginAccumulation'
  /** Draw one more accumulation sample. */
  | 'accumulate'
  /** Converged, overlay changed: replay the frozen frame. */
  | 'replay';

export interface FrameInputs {
  now: number;
  accumulationEnabled: boolean;
  /** Milliseconds of stillness before accumulation starts. */
  idleDelayMs: number;
  converged: boolean;
}

/** Decides what one animation frame does; the first matching case wins (VW-58). */
export function decideFrame(state: Readonly<LoopState>, inputs: FrameInputs): FrameAction {
  if (!state.tabVisible) return 'stop';
  if (state.needsRender) return 'interactive';
  if (!state.accumulating) {
    const waiting =
      !inputs.accumulationEnabled ||
      state.pointerActive ||
      inputs.now - state.lastInteractionTime < inputs.idleDelayMs;
    if (waiting) return state.overlayDirty ? 'overlay' : 'idle';
    return 'beginAccumulation';
  }
  if (!inputs.converged) return 'accumulate';
  return state.overlayDirty ? 'replay' : 'idle';
}
