import { FEATURE_MATERIAL, FEATURE_PART_INFO } from './panel-state';
import type { SelectionState } from './selection-store';
import {
  deriveViewSelection,
  isHideEffective,
  OUTLINE_ACTIVE,
  OUTLINE_HOVER,
  OUTLINE_SELECTED,
  outlineKinds,
  partVisibility,
  sameViewSelection,
} from './view-selection';

const selection: SelectionState = {
  activeKey: 'A',
  selectedKeys: new Set(['A', 'B']),
  partInfoKey: 'C',
  treeNodeId: null,
};

describe('view selection', () => {
  it('VW-150 follows the running feature', () => {
    const material = deriveViewSelection(FEATURE_MATERIAL, selection);
    expect(material.activeKey).toBe('A');
    expect([...material.keys]).toEqual(['A', 'B']);

    const partInfo = deriveViewSelection(FEATURE_PART_INFO, selection);
    expect(partInfo.activeKey).toBe('C');
    expect([...partInfo.keys]).toEqual(['C']);

    const partInfoEmpty = deriveViewSelection(FEATURE_PART_INFO, { ...selection, partInfoKey: null });
    expect(partInfoEmpty.activeKey).toBeNull();
    expect(partInfoEmpty.keys.size).toBe(0);

    for (const feature of ['somethingElse', null]) {
      const other = deriveViewSelection(feature, selection);
      expect(other.activeKey).toBeNull();
      expect(other.keys.size).toBe(0);
    }
  });

  it('VW-150 two view selections with the same content compare equal', () => {
    const a = deriveViewSelection(FEATURE_MATERIAL, selection);
    const b = deriveViewSelection(FEATURE_MATERIAL, { ...selection, selectedKeys: new Set(['B', 'A']) });
    expect(sameViewSelection(a, b)).toBeTrue();
    expect(sameViewSelection(a, deriveViewSelection(FEATURE_PART_INFO, selection))).toBeFalse();
  });

  it('VW-160 orders the outline kinds: active over selected over hover', () => {
    expect([OUTLINE_HOVER, OUTLINE_SELECTED, OUTLINE_ACTIVE]).toEqual([1, 2, 3]);
  });

  it('VW-151 VW-167 gives each part the highest outline kind it qualifies for', () => {
    const view = deriveViewSelection(FEATURE_MATERIAL, selection);
    expect(Object.fromEntries(outlineKinds(view, null))).toEqual({ A: OUTLINE_ACTIVE, B: OUTLINE_SELECTED });
    // A hovered part that is not selected gets the hover outline.
    expect(Object.fromEntries(outlineKinds(view, 'C'))).toEqual({
      A: OUTLINE_ACTIVE,
      B: OUTLINE_SELECTED,
      C: OUTLINE_HOVER,
    });
    // Hovering a selected or active part changes nothing.
    expect(outlineKinds(view, 'B').get('B')).toBe(OUTLINE_SELECTED);
    expect(outlineKinds(view, 'A').get('A')).toBe(OUTLINE_ACTIVE);
    // The active part is outlined even if the set does not list it.
    expect(outlineKinds({ activeKey: 'Z', keys: new Set() }, null).get('Z')).toBe(OUTLINE_ACTIVE);
  });

  it('VW-191 hiding needs the switch on, a selection, and no capture in progress', () => {
    const view = deriveViewSelection(FEATURE_MATERIAL, selection);
    const empty = deriveViewSelection(null, selection);
    expect(isHideEffective(true, view)).toBeTrue();
    expect(isHideEffective(false, view)).toBeFalse();
    expect(isHideEffective(true, empty)).toBeFalse();
    expect(isHideEffective(true, view, true)).toBeFalse();
  });

  it('VW-192 VW-193 shows a part by its visibility at load and, while hiding, by the selection', () => {
    const view = deriveViewSelection(FEATURE_MATERIAL, selection);
    expect(partVisibility(true, 'A', view, true)).toBeTrue();
    expect(partVisibility(true, 'B', view, true)).toBeTrue();
    expect(partVisibility(true, 'C', view, true)).toBeFalse();
    // A part that was hidden when the model loaded never shows.
    expect(partVisibility(false, 'A', view, true)).toBeFalse();
    expect(partVisibility(false, 'A', view, false)).toBeFalse();
    expect(partVisibility(true, 'C', view, false)).toBeTrue();
  });
});
