/*
 * Removes uneven lighting from a photographed surface. The image is reduced to a coarse grid of
 * luminance, outliers are dropped and the grid is blurred into an illumination field; every pixel
 * is then scaled so its local illumination matches the median of the field.
 */

/** Short side of the illumination grid, in cells (SM-68). */
export const FIELD_GRID_SHORT_SIDE = 64;
/** Fewest cells along either side of the grid (SM-68). */
export const FIELD_GRID_MIN_SIDE = 4;
/** Blur strength as a share of the grid's short side. The only thing that sets the strength (SM-80). */
export const FIELD_SIGMA_RATIO = 0.04;
/** Upper bound of the gain; the lower bound is its reciprocal (SM-76). */
export const GAIN_LIMIT = 2.5;
/** Linear value above which highlights are compressed (SM-78). */
export const HIGHLIGHT_KNEE = 0.85;
/** Entries in the table that encodes linear light back to bytes (SM-79). */
export const LINEAR_LUT_SIZE = 4096;

const MIN_ILLUMINATION = 1e-6;

/** sRGB byte to linear light, kept in single precision (SM-66, SM-81). */
const DECODE = /* @__PURE__ */ (() => {
  const table = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    const c = i / 255;
    table[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }
  return table;
})();

/** Linear light, in steps of 1/4095, to an sRGB byte (SM-79). */
const ENCODE = /* @__PURE__ */ (() => {
  const table = new Uint8Array(LINEAR_LUT_SIZE);
  for (let i = 0; i < LINEAR_LUT_SIZE; i++) {
    const t = i / (LINEAR_LUT_SIZE - 1);
    const encoded = t <= 0.0031308 ? 12.92 * t : 1.055 * Math.pow(t, 1 / 2.4) - 0.055;
    table[i] = Math.round(255 * encoded);
  }
  return table;
})();

export interface IlluminationGrid {
  width: number;
  height: number;
  /** Radius of each box blur pass, in cells. */
  blurRadius: number;
  /** Radius of the median filter, in cells. */
  medianRadius: number;
}

/** Size of the illumination grid for an image, and the filter radii that go with it (SM-68, SM-70). */
export function illuminationGrid(width: number, height: number): IlluminationGrid {
  const ratio = Math.min(1, FIELD_GRID_SHORT_SIDE / Math.min(width, height));
  const gridWidth = Math.max(FIELD_GRID_MIN_SIDE, Math.round(width * ratio));
  const gridHeight = Math.max(FIELD_GRID_MIN_SIDE, Math.round(height * ratio));
  const sigma = FIELD_SIGMA_RATIO * Math.min(gridWidth, gridHeight);
  // Three box blurs of radius r have a variance of 3 * ((2r + 1)^2 - 1) / 12; solve for r.
  const blurRadius = Math.max(1, Math.round((Math.sqrt(4 * sigma * sigma + 1) - 1) / 2));
  const medianRadius = Math.max(1, Math.round(blurRadius / 3));
  return { width: gridWidth, height: gridHeight, blurRadius, medianRadius };
}

/**
 * Mirrors an index into `0 .. length - 1`. The mirror sits on the outer edge of the border cell,
 * so that cell is repeated once (SM-73).
 */
export function mirrorIndex(index: number, length: number): number {
  if (length <= 1) return 0;
  let i = index;
  while (i < 0 || i >= length) i = i < 0 ? -i - 1 : 2 * length - i - 1;
  return i;
}

function medianFilter(source: Float32Array, width: number, height: number, radius: number): Float32Array {
  const result = new Float32Array(source.length);
  const side = 2 * radius + 1;
  const window = new Float64Array(side * side);
  const middle = Math.floor(window.length / 2);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let n = 0;
      for (let dy = -radius; dy <= radius; dy++) {
        const row = mirrorIndex(y + dy, height) * width;
        for (let dx = -radius; dx <= radius; dx++) window[n++] = source[row + mirrorIndex(x + dx, width)] as number;
      }
      window.sort();
      result[y * width + x] = window[middle] as number;
    }
  }
  return result;
}

/** One box blur pass: along x, then along y (SM-72). */
function boxBlur(source: Float32Array, width: number, height: number, radius: number): Float32Array {
  const span = 2 * radius + 1;
  const horizontal = new Float32Array(source.length);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let d = -radius; d <= radius; d++) sum += source[row + mirrorIndex(x + d, width)] as number;
      horizontal[row + x] = sum / span;
    }
  }
  const result = new Float32Array(source.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let d = -radius; d <= radius; d++) sum += horizontal[mirrorIndex(y + d, height) * width + x] as number;
      result[y * width + x] = sum / span;
    }
  }
  return result;
}

/**
 * Evens out the lighting of an RGBA image in place. Only brightness changes: the three color
 * components of a pixel get the same gain, and alpha is left alone (SM-64). An image whose size
 * and buffer do not match is left untouched (SM-65). There is nothing to tune (SM-80).
 */
export function delight(pixels: Uint8ClampedArray | Uint8Array, width: number, height: number): void {
  if (!(width > 0) || !(height > 0) || pixels.length !== width * height * 4) return;
  const grid = illuminationGrid(width, height);
  const cells = grid.width * grid.height;

  // Linear luminance of every pixel, averaged into the grid cell it falls in (SM-67, SM-69).
  const sums = new Float32Array(cells);
  const counts = new Uint32Array(cells);
  for (let y = 0; y < height; y++) {
    const cellRow = Math.min(grid.height - 1, Math.floor((y * grid.height) / height)) * grid.width;
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4;
      const luminance = Math.fround(
        0.2126 * (DECODE[pixels[p] as number] as number) +
          0.7152 * (DECODE[pixels[p + 1] as number] as number) +
          0.0722 * (DECODE[pixels[p + 2] as number] as number),
      );
      const cell = cellRow + Math.min(grid.width - 1, Math.floor((x * grid.width) / width));
      sums[cell] = (sums[cell] as number) + luminance;
      counts[cell] = (counts[cell] as number) + 1;
    }
  }
  let field = new Float32Array(cells);
  for (let i = 0; i < cells; i++) field[i] = (counts[i] as number) > 0 ? (sums[i] as number) / (counts[i] as number) : 0;

  // Small dark or light patches of the surface itself must not pull the field (SM-71); three box
  // blurs then stand in for a Gaussian (SM-72).
  field = medianFilter(field, grid.width, grid.height, grid.medianRadius);
  for (let pass = 0; pass < 3; pass++) field = boxBlur(field, grid.width, grid.height, grid.blurRadius);

  const sorted = Float32Array.from(field).sort();
  const reference = sorted[Math.floor(cells / 2)] as number;
  if (!(reference > 0)) return;

  for (let y = 0; y < height; y++) {
    const fy = Math.min(grid.height - 1, Math.max(0, ((y + 0.5) * grid.height) / height - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(y0 + 1, grid.height - 1);
    const ty = fy - y0;
    for (let x = 0; x < width; x++) {
      const fx = Math.min(grid.width - 1, Math.max(0, ((x + 0.5) * grid.width) / width - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(x0 + 1, grid.width - 1);
      const tx = fx - x0;
      const top = (field[y0 * grid.width + x0] as number) * (1 - tx) + (field[y0 * grid.width + x1] as number) * tx;
      const bottom = (field[y1 * grid.width + x0] as number) * (1 - tx) + (field[y1 * grid.width + x1] as number) * tx;
      const local = top * (1 - ty) + bottom * ty;
      // The cap keeps very dark corners from being lifted into noise (SM-76).
      const gain = local > MIN_ILLUMINATION ? Math.min(GAIN_LIMIT, Math.max(1 / GAIN_LIMIT, reference / local)) : 1;
      const p = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) {
        let value = (DECODE[pixels[p + c] as number] as number) * gain;
        // Soft shoulder: lifting the shadows must not push highlights into flat white (SM-78).
        if (value > HIGHLIGHT_KNEE) {
          const range = 1 - HIGHLIGHT_KNEE;
          value = HIGHLIGHT_KNEE + range * (1 - Math.exp(-(value - HIGHLIGHT_KNEE) / range));
        }
        pixels[p + c] = value <= 0 ? 0 : value >= 1 ? 255 : (ENCODE[Math.round(value * (LINEAR_LUT_SIZE - 1))] as number);
      }
    }
  }
}
