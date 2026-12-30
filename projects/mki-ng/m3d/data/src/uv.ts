import { DEFAULT_REPEAT_MAX, REPEAT_MAX_LIMIT } from './constants';
import type { UvSettings } from './types';
import { clamp, isFiniteNumber } from './util';

export interface RepeatMaxOptions {
  defaultRepeatMax?: number;
  repeatMaxLimit?: number;
}

/**
 * Repeat limit of a layer (MD-49): the stored limit (or the default), raised to hold the larger
 * repeat count, clamped to 1..limit.
 */
export function computeRepeatMax(
  storedMax: unknown,
  repeatX: unknown,
  repeatY: unknown,
  options: RepeatMaxOptions = {},
): number {
  const limit = options.repeatMaxLimit ?? REPEAT_MAX_LIMIT;
  const fallback = options.defaultRepeatMax ?? DEFAULT_REPEAT_MAX;
  const base = isFiniteNumber(storedMax) && storedMax >= 1 ? clamp(storedMax, 1, limit) : fallback;
  const x = isFiniteNumber(repeatX) ? repeatX : 0;
  const y = isFiniteNumber(repeatY) ? repeatY : 0;
  const needed = Math.ceil(Math.max(x, y));
  return clamp(Math.max(base, needed), 1, limit);
}

/** Limit typed in by the user (MD-48). */
export function clampRepeatMaxInput(value: unknown, options: RepeatMaxOptions = {}): number {
  const limit = options.repeatMaxLimit ?? REPEAT_MAX_LIMIT;
  return isFiniteNumber(value) ? clamp(value, 1, limit) : (options.defaultRepeatMax ?? DEFAULT_REPEAT_MAX);
}

/** Equivalent offset inside -0.5..0.5 (MD-125). Values already in range are returned unchanged. */
export function wrapOffset(value: number): number {
  if (value >= -0.5 && value <= 0.5) return value;
  return value - Math.floor(value + 0.5);
}

/** Equivalent rotation inside 0..360 degrees (MD-125). Values already in range are returned unchanged. */
export function wrapRotation(value: number): number {
  if (value >= 0 && value <= 360) return value;
  return value - 360 * Math.floor(value / 360);
}

export function degreesToRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

type UvInput = Pick<UvSettings, 'offsetX' | 'offsetY' | 'repeatX' | 'repeatY' | 'rotation'>;

/**
 * 3x3 UV matrix in row-major order `[a, b, c, d, e, f, 0, 0, 1]`, where
 * `u' = a*u + b*v + c` and `v' = d*u + e*v + f` (MD-51, MD-55). Rotation is around (0.5, 0.5).
 */
export function uvToMatrix3(uv: UvInput): number[] {
  const theta = degreesToRadians(uv.rotation);
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  const sx = uv.repeatX;
  const sy = uv.repeatY;
  return [
    sx * cos,
    sx * sin,
    sx * (-0.5 * cos - 0.5 * sin) + uv.offsetX + 0.5 * sx,
    -sy * sin,
    sy * cos,
    sy * (0.5 * sin - 0.5 * cos) + uv.offsetY + 0.5 * sy,
    0,
    0,
    1,
  ];
}

/** Applies the UV transform of MD-51 to one coordinate. */
export function transformUv(uv: UvInput, u: number, v: number): [number, number] {
  const m = uvToMatrix3(uv) as [number, number, number, number, number, number, number, number, number];
  return [m[0] * u + m[1] * v + m[2], m[3] * u + m[4] * v + m[5]];
}

/** The four transform properties of a three.js texture. */
export interface TextureTransform {
  centerX: number;
  centerY: number;
  /** Radians. */
  rotation: number;
  repeatX: number;
  repeatY: number;
  offsetX: number;
  offsetY: number;
}

/**
 * Converts UV settings to three.js texture transform values (MD-52). With the center at
 * (0.5, 0.5) three.js also scales around the center, so the offset carries a correction of
 * `(repeat - 1) * 0.5`.
 */
export function uvToTextureTransform(uv: UvInput): TextureTransform {
  return {
    centerX: 0.5,
    centerY: 0.5,
    rotation: degreesToRadians(uv.rotation),
    repeatX: uv.repeatX,
    repeatY: uv.repeatY,
    offsetX: uv.offsetX + (uv.repeatX - 1) * 0.5,
    offsetY: uv.offsetY + (uv.repeatY - 1) * 0.5,
  };
}

interface Vector2Like {
  x: number;
  y: number;
}

/** Structural shape of the transform part of a three.js texture. */
export interface TransformableTexture {
  repeat: Vector2Like;
  offset: Vector2Like;
  center: Vector2Like;
  rotation: number;
}

/** The single place that turns UV settings into a texture transform (MD-53). */
export function applyUvToTexture(uv: UvInput, texture: TransformableTexture): void {
  const transform = uvToTextureTransform(uv);
  texture.center.x = transform.centerX;
  texture.center.y = transform.centerY;
  texture.rotation = transform.rotation;
  texture.repeat.x = transform.repeatX;
  texture.repeat.y = transform.repeatY;
  texture.offset.x = transform.offsetX;
  texture.offset.y = transform.offsetY;
}

/** Copies repeat, offset, center and rotation to a derived texture (MD-54). */
export function copyTextureTransform(source: TransformableTexture, target: TransformableTexture): void {
  target.repeat.x = source.repeat.x;
  target.repeat.y = source.repeat.y;
  target.offset.x = source.offset.x;
  target.offset.y = source.offset.y;
  target.center.x = source.center.x;
  target.center.y = source.center.y;
  target.rotation = source.rotation;
}
