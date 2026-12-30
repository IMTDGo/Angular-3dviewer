import { createLoopState, decideFrame, type FrameInputs, type LoopState } from './frame-decision';

const inputs = (overrides: Partial<FrameInputs> = {}): FrameInputs => ({
  now: 10_000,
  accumulationEnabled: true,
  idleDelayMs: 180,
  converged: false,
  ...overrides,
});

const state = (overrides: Partial<LoopState> = {}): LoopState => ({
  ...createLoopState(),
  needsRender: false,
  shadowsDirty: false,
  lastInteractionTime: 0,
  ...overrides,
});

describe('frame decision', () => {
  it('VW-57 starts with the seven loop flags at their initial values', () => {
    expect(createLoopState()).toEqual({
      needsRender: true,
      overlayDirty: false,
      shadowsDirty: true,
      lastInteractionTime: 0,
      pointerActive: false,
      accumulating: false,
      tabVisible: true,
    });
  });

  it('VW-58 case A: a hidden tab stops the loop, whatever else is pending', () => {
    expect(decideFrame(state({ tabVisible: false, needsRender: true, overlayDirty: true }), inputs())).toBe('stop');
  });

  it('VW-58 case B: a scene change draws an interactive frame, also while accumulating', () => {
    expect(decideFrame(state({ needsRender: true }), inputs())).toBe('interactive');
    expect(decideFrame(state({ needsRender: true, accumulating: true }), inputs({ converged: true }))).toBe('interactive');
  });

  it('VW-58 case C: before accumulation, waiting draws only for the overlay', () => {
    const waiting: [Partial<LoopState>, Partial<FrameInputs>][] = [
      [{}, { accumulationEnabled: false }],
      [{ pointerActive: true }, {}],
      [{ lastInteractionTime: 9_900 }, {}],
    ];
    for (const [stateOverrides, inputOverrides] of waiting) {
      expect(decideFrame(state(stateOverrides), inputs(inputOverrides))).toBe('idle');
      expect(decideFrame(state({ ...stateOverrides, overlayDirty: true }), inputs(inputOverrides))).toBe('overlay');
    }
  });

  it('VW-58 case D: stillness past the delay with no pointer held starts accumulation', () => {
    expect(decideFrame(state({ lastInteractionTime: 9_820 }), inputs())).toBe('beginAccumulation');
    expect(decideFrame(state({ lastInteractionTime: 9_821 }), inputs())).toBe('idle');
  });

  it('VW-58 cases E, F, G: accumulate until converged, then replay only for the overlay', () => {
    expect(decideFrame(state({ accumulating: true }), inputs())).toBe('accumulate');
    expect(decideFrame(state({ accumulating: true, overlayDirty: true }), inputs())).toBe('accumulate');
    expect(decideFrame(state({ accumulating: true, overlayDirty: true }), inputs({ converged: true }))).toBe('replay');
    expect(decideFrame(state({ accumulating: true }), inputs({ converged: true }))).toBe('idle');
  });

  it('VW-56 nothing is drawn when nothing changed and accumulation has converged or is off', () => {
    expect(decideFrame(state({ accumulating: true }), inputs({ converged: true }))).toBe('idle');
    expect(decideFrame(state(), inputs({ accumulationEnabled: false }))).toBe('idle');
  });

  it('VW-59 the delay before accumulation comes from the inputs', () => {
    const still = state({ lastInteractionTime: 9_700 });
    expect(decideFrame(still, inputs({ idleDelayMs: 180 }))).toBe('beginAccumulation');
    expect(decideFrame(still, inputs({ idleDelayMs: 500 }))).toBe('idle');
  });
});
