import { delight } from './delight';

/** Weights of red, green and blue in a gray value (SM-89). */
export const LUMA_WEIGHTS: readonly [number, number, number] = [0.299, 0.587, 0.114];
/** Share of the pixels that end up at or below white after white point scaling (SM-90). */
export const WHITE_POINT_PERCENTILE = 0.95;

export interface GrayscaleOptions {
  /** Even out the lighting first. */
  delight?: boolean;
  /** Scale so that flat bright areas become pure white. */
  whitePoint?: boolean;
  /** Output 255 minus the gray value. */
  invert?: boolean;
  lumaWeights?: readonly [number, number, number];
  whitePointPercentile?: number;
}

/**
 * The options for a base color texture that is tinted by a color: lighting evened out and the
 * white point scaled, so flat bright areas times the color give exactly the color (SM-92).
 * Textures that hold numbers, such as opacity, must use neither (SM-94).
 */
export const TINT_GRAYSCALE: Readonly<GrayscaleOptions> = { delight: true, whitePoint: true, invert: false };

/**
 * Gray value below which the given share of the pixels lies, on a 256-bin histogram of rounded
 * gray values (SM-90). Returns 0 for an empty list.
 */
export function whitePointAnchor(gray: Float32Array, percentile: number = WHITE_POINT_PERCENTILE): number {
  const histogram = new Uint32Array(256);
  for (let i = 0; i < gray.length; i++) {
    const bin = Math.min(255, Math.max(0, Math.round(gray[i] as number)));
    histogram[bin] = (histogram[bin] as number) + 1;
  }
  const target = gray.length * percentile;
  let seen = 0;
  for (let value = 0; value < 256; value++) {
    seen += histogram[value] as number;
    if (seen >= target) return value;
  }
  return 255;
}

/**
 * Turns an RGBA image into grayscale in place: optional delighting, gray value, optional white
 * point scaling, optional inversion (SM-87). Gray is computed on the encoded bytes, not on linear
 * light (SM-89). The three color components get the same value; alpha is left alone (SM-91).
 * An image whose size and buffer do not match is left untouched.
 */
export function toGrayscale(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  options: Readonly<GrayscaleOptions> = {},
): void {
  if (!(width > 0) || !(height > 0) || pixels.length !== width * height * 4) return;
  if (options.delight === true) delight(pixels, width, height);

  const [wr, wg, wb] = options.lumaWeights ?? LUMA_WEIGHTS;
  const count = width * height;
  const gray = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const p = i * 4;
    gray[i] = wr * (pixels[p] as number) + wg * (pixels[p + 1] as number) + wb * (pixels[p + 2] as number);
  }

  let scale = 1;
  if (options.whitePoint === true) {
    const anchor = whitePointAnchor(gray, options.whitePointPercentile ?? WHITE_POINT_PERCENTILE);
    if (anchor > 0) scale = 255 / anchor;
  }

  const invert = options.invert === true;
  for (let i = 0; i < count; i++) {
    const value = Math.min(255, (gray[i] as number) * scale);
    const p = i * 4;
    // A clamped byte array rounds halves to the even neighbor.
    pixels[p] = pixels[p + 1] = pixels[p + 2] = invert ? 255 - value : value;
  }
}
