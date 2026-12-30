import { REPEAT_MAX_LIMIT, REPEAT_MIN } from './constants';
import type { MaterialLayer, MaterialRecord } from './types';
import { computeRepeatMax, type RepeatMaxOptions } from './uv';
import { cloneValue, isFiniteNumber } from './util';

/** Fraction of the original tile that a processed texture still covers, per axis. */
export interface Coverage {
  x?: number | null;
  y?: number | null;
}

export interface AutoFillInput {
  /** Real size of one full UV tile on the part, in centimeters. */
  surfaceSize: { u?: unknown; v?: unknown } | null | undefined;
  /** Real size of one texture tile, in centimeters. */
  tileSize: { x?: unknown; y?: unknown } | null | undefined;
  coverage?: Coverage | null;
  /** Degrees. */
  rotation?: unknown;
}

export interface AutoFillDiagnostics {
  surfaceU: unknown;
  surfaceV: unknown;
  tileX: unknown;
  tileY: unknown;
  repeatX: number | null;
  repeatY: number | null;
}

export type AutoFillResult =
  | { ok: true; repeatX: number; repeatY: number; swapped: boolean }
  | { ok: false; reason: 'missingInput' | 'outOfRange'; diagnostics: AutoFillDiagnostics };

function positive(value: unknown): value is number {
  return isFiniteNumber(value) && value > 0;
}

/**
 * True when the rotation is nearest to an odd multiple of 90 degrees, which swaps the texture's
 * axes against the part's U and V directions (MD-61).
 */
export function isAxisSwapped(rotation: unknown): boolean {
  return isFiniteNumber(rotation) && Math.abs(Math.round(rotation / 90)) % 2 === 1;
}

/**
 * Repeat counts that show the texture at its real size on the part (MD-58 to MD-62). Each axis is
 * computed on its own. Nothing is produced when an input is missing or not positive, or when a
 * result falls outside 0.1..10000.
 */
export function computeAutoFill(input: AutoFillInput): AutoFillResult {
  const surfaceU = input.surfaceSize?.u;
  const surfaceV = input.surfaceSize?.v;
  const tileX = input.tileSize?.x;
  const tileY = input.tileSize?.y;
  const diagnostics: AutoFillDiagnostics = { surfaceU, surfaceV, tileX, tileY, repeatX: null, repeatY: null };
  if (!positive(surfaceU) || !positive(surfaceV) || !positive(tileX) || !positive(tileY)) {
    return { ok: false, reason: 'missingInput', diagnostics };
  }
  const rawCoverageX = input.coverage?.x;
  const rawCoverageY = input.coverage?.y;
  const coverageX = positive(rawCoverageX) ? rawCoverageX : 1;
  const coverageY = positive(rawCoverageY) ? rawCoverageY : 1;
  const swapped = isAxisSwapped(input.rotation);
  const repeatX = (swapped ? surfaceV : surfaceU) / (tileX * coverageX);
  const repeatY = (swapped ? surfaceU : surfaceV) / (tileY * coverageY);
  const inRange = (value: number): boolean =>
    Number.isFinite(value) && value >= REPEAT_MIN && value <= REPEAT_MAX_LIMIT;
  if (!inRange(repeatX) || !inRange(repeatY)) {
    return { ok: false, reason: 'outOfRange', diagnostics: { ...diagnostics, repeatX, repeatY } };
  }
  return { ok: true, repeatX, repeatY, swapped };
}

/**
 * Writes an auto-fill result to a copy of the layer (MD-63, MD-64): the repeat limit is raised
 * first, both axes are written independently, and the layer is flagged as auto-filled.
 */
export function applyAutoFill(
  layer: MaterialLayer,
  result: { repeatX: number; repeatY: number },
  options: RepeatMaxOptions = {},
): MaterialLayer {
  const copy = cloneValue(layer);
  copy.uv.repeatMax = computeRepeatMax(copy.uv.repeatMax, result.repeatX, result.repeatY, options);
  copy.uv.repeatX = result.repeatX;
  copy.uv.repeatY = result.repeatY;
  copy.seamless.autoFilled = true;
  return copy;
}

export interface LayerAutoFill {
  /** The updated copy, or the original layer when nothing could be computed. */
  layer: MaterialLayer;
  result: AutoFillResult;
}

/** Computes and applies auto-fill for one layer from its own tile size and rotation. */
export function autoFillLayer(
  layer: MaterialLayer,
  surfaceSize: AutoFillInput['surfaceSize'],
  coverage?: Coverage | null,
  options: RepeatMaxOptions = {},
): LayerAutoFill {
  const result = computeAutoFill({ surfaceSize, tileSize: layer.tileSize, coverage, rotation: layer.uv.rotation });
  return { layer: result.ok ? applyAutoFill(layer, result, options) : layer, result };
}

/** A flagged layer already holds computed repeat counts and must not be filled again on load (MD-64). */
export function needsAutoFill(layer: MaterialLayer): boolean {
  return layer.seamless.autoFilled !== true;
}

/**
 * A layer that received a new source material counts as newly applied (MD-65): the flag is
 * cleared, then auto-fill runs once if the data is complete.
 */
export function autoFillForNewSource(
  layer: MaterialLayer,
  surfaceSize: AutoFillInput['surfaceSize'],
  coverage?: Coverage | null,
  options: RepeatMaxOptions = {},
): LayerAutoFill {
  const reset = cloneValue(layer);
  reset.seamless.autoFilled = false;
  return autoFillLayer(reset, surfaceSize, coverage, options);
}

/**
 * Recomputes the repeat counts of every auto-filled layer for one part's own surface size
 * (MD-66). Layers that cannot be computed keep their values.
 */
export function refillRecordForPart(
  record: MaterialRecord,
  surfaceSize: AutoFillInput['surfaceSize'],
  coverageByLayerId: Readonly<Record<string, Coverage | null | undefined>> = {},
  options: RepeatMaxOptions = {},
): MaterialRecord {
  const copy = cloneValue(record);
  copy.layers = copy.layers.map((layer) =>
    layer.seamless.autoFilled === true
      ? autoFillLayer(layer, surfaceSize, coverageByLayerId[layer.id], options).layer
      : layer,
  );
  return copy;
}
