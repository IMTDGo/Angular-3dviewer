/**
 * Number handling of the camera panel: reading what the user typed, keeping it in range, and
 * converting the focus distance between meters (on screen) and world units (in the viewer).
 */

/** Millimeters per world unit used while the viewer has not reported its own value. */
export const FALLBACK_MILLIMETERS_PER_UNIT = 25;

/** The number a field holds; `null` for an empty text or one that is not a finite number. */
export function parseFieldNumber(text: string): number | null {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : null;
}

export function clampToRange(value: number, range: readonly [number, number]): number {
  return Math.min(range[1], Math.max(range[0], value));
}

/** Text for a number field: rounded to `decimals` places, without trailing zeros. */
export function formatFieldNumber(value: number, decimals = 3): string {
  const factor = 10 ** decimals;
  return String(Math.round(value * factor) / factor);
}

/** The conversion factor to use: the given one when it is a positive finite number. */
export function resolveMillimetersPerUnit(value: unknown, fallback = FALLBACK_MILLIMETERS_PER_UNIT): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
}

/** A distance in world units as meters, rounded for display. */
export function unitsToMeters(units: number, millimetersPerUnit: number, decimals = 3): number {
  const factor = 10 ** decimals;
  return Math.round(((units * millimetersPerUnit) / 1000) * factor) / factor;
}

export function metersToUnits(meters: number, millimetersPerUnit: number): number {
  return (meters * 1000) / millimetersPerUnit;
}

export interface FocusLimits {
  /** Smallest focus distance, in meters. */
  minMeters: number;
  /** Largest focus distance, in world units: the far plane of the camera. */
  maxUnits: number;
}

export interface FocusInput {
  /** What the field shows after limiting. */
  meters: number;
  /** What goes to the viewer. */
  units: number;
}

/**
 * Turns the text of the focus field into a distance: limited in meters first, then converted to
 * world units. `null` for an empty or non-numeric text.
 */
export function resolveFocusInput(text: string, millimetersPerUnit: number, limits: FocusLimits): FocusInput | null {
  const typed = parseFieldNumber(text);
  if (typed === null) return null;
  const maxMeters = Math.max(limits.minMeters, (limits.maxUnits * millimetersPerUnit) / 1000);
  const meters = clampToRange(typed, [limits.minMeters, maxMeters]);
  return { meters, units: metersToUnits(meters, millimetersPerUnit) };
}
