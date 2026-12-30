import { FEATURE_MATERIAL, FEATURE_PART_INFO } from './panel-state';
import type { SelectionState } from './selection-store';

/** What the 3D view shows as selected, derived from the running feature (VW-150). */
export interface ViewSelection {
  readonly activeKey: string | null;
  readonly keys: ReadonlySet<string>;
}

const NOTHING: ViewSelection = Object.freeze({ activeKey: null, keys: new Set<string>() });

export function deriveViewSelection(runningFeature: string | null, selection: SelectionState): ViewSelection {
  if (runningFeature === FEATURE_MATERIAL) {
    return { activeKey: selection.activeKey, keys: selection.selectedKeys };
  }
  if (runningFeature === FEATURE_PART_INFO) {
    const key = selection.partInfoKey;
    return key === null ? NOTHING : { activeKey: key, keys: new Set([key]) };
  }
  return NOTHING;
}

export function sameViewSelection(a: ViewSelection, b: ViewSelection): boolean {
  return a.activeKey === b.activeKey && a.keys.size === b.keys.size && [...a.keys].every((key) => b.keys.has(key));
}

export function isViewSelectionEmpty(view: ViewSelection): boolean {
  return view.activeKey === null && view.keys.size === 0;
}

/** Outline kinds, lowest priority first. 0 is the background. */
export const OUTLINE_HOVER = 1;
export const OUTLINE_SELECTED = 2;
export const OUTLINE_ACTIVE = 3;
export type OutlineKind = typeof OUTLINE_HOVER | typeof OUTLINE_SELECTED | typeof OUTLINE_ACTIVE;

/**
 * The outline of every part that needs one: the active part, the other selected parts, and the
 * hovered part. A part that qualifies more than once gets the highest kind (VW-151, VW-167).
 */
export function outlineKinds(view: ViewSelection, hoverKey: string | null): Map<string, OutlineKind> {
  const kinds = new Map<string, OutlineKind>();
  for (const key of view.keys) kinds.set(key, OUTLINE_SELECTED);
  if (view.activeKey !== null) kinds.set(view.activeKey, OUTLINE_ACTIVE);
  if (hoverKey !== null && !kinds.has(hoverKey)) kinds.set(hoverKey, OUTLINE_HOVER);
  return kinds;
}

/** Hiding unselected parts only takes effect with the switch on and something selected (VW-191). */
export function isHideEffective(enabled: boolean, view: ViewSelection, suspended = false): boolean {
  return enabled && !suspended && !isViewSelectionEmpty(view);
}

/** Whether a part shows, given its visibility at load (VW-192, VW-193). */
export function partVisibility(baseVisible: boolean, partKey: string, view: ViewSelection, hideEffective: boolean): boolean {
  if (!hideEffective) return baseVisible;
  return baseVisible && (view.keys.has(partKey) || view.activeKey === partKey);
}
