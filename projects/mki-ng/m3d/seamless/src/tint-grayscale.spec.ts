import { TINT_GRAYSCALE, toGrayscale, whitePointAnchor } from './tint-grayscale';

function image(pixels: number[][]): Uint8ClampedArray {
  return new Uint8ClampedArray(pixels.flat());
}

function repeat(count: number, pixel: number[]): number[][] {
  return Array.from({ length: count }, () => pixel);
}

const reds = (pixels: Uint8ClampedArray): number[] => Array.from(pixels).filter((_, i) => i % 4 === 0);

describe('toGrayscale', () => {
  it('SM-89 computes gray from the encoded bytes', () => {
    const pixels = image([
      [255, 0, 0, 255],
      [0, 255, 0, 255],
      [0, 0, 255, 255],
      [255, 255, 255, 255],
    ]);
    toGrayscale(pixels, 4, 1);
    expect(Array.from(pixels)).toEqual([76, 76, 76, 255, 150, 150, 150, 255, 29, 29, 29, 255, 255, 255, 255, 255]);
  });

  it('SM-87 SM-90 scales the white point to the 95th percentile', () => {
    const first = image([...repeat(90, [100, 100, 100, 255]), ...repeat(10, [250, 250, 250, 255])]);
    toGrayscale(first, 10, 10, { whitePoint: true });
    expect(new Set(reds(first))).toEqual(new Set([102, 255]));
    expect(first[0]).toBe(102);
    expect(first[99 * 4]).toBe(255);

    const second = image([...repeat(95, [200, 200, 200, 255]), ...repeat(5, [250, 250, 250, 255])]);
    toGrayscale(second, 10, 10, { whitePoint: true });
    expect(new Set(reds(second))).toEqual(new Set([255]));

    const edge = image([...repeat(94, [200, 200, 200, 255]), ...repeat(6, [250, 250, 250, 255])]);
    toGrayscale(edge, 10, 10, { whitePoint: true });
    expect(new Set(reds(edge))).toEqual(new Set([204, 255]));

    const black = image(repeat(100, [0, 0, 0, 255]));
    toGrayscale(black, 10, 10, { whitePoint: true });
    expect(new Set(reds(black))).toEqual(new Set([0]));
  });

  it('SM-90 finds the anchor on a histogram of rounded gray values', () => {
    expect(whitePointAnchor(Float32Array.from([...Array(90).fill(100), ...Array(10).fill(250)]))).toBe(250);
    expect(whitePointAnchor(Float32Array.from([...Array(95).fill(200), ...Array(5).fill(250)]))).toBe(200);
    expect(whitePointAnchor(Float32Array.from([10.4, 10.6, 11.2, 30]), 0.5)).toBe(11);
    expect(whitePointAnchor(new Float32Array(0))).toBe(0);
  });

  it('SM-91 writes one value to the three color components, rounds halves to even and keeps alpha', () => {
    const pixels = image([
      [1, 0, 9, 10],
      [2, 1, 9, 20],
      [3, 2, 9, 30],
      [40, 20, 9, 0],
    ]);
    toGrayscale(pixels, 2, 2, { lumaWeights: [0.5, 0.5, 0] });
    expect(Array.from(pixels)).toEqual([0, 0, 0, 10, 2, 2, 2, 20, 2, 2, 2, 30, 30, 30, 30, 0]);
  });

  it('SM-92 inverts after scaling', () => {
    const pixels = image([
      [100, 100, 100, 255],
      [200, 200, 200, 255],
    ]);
    toGrayscale(pixels, 2, 1, { invert: true });
    expect(reds(pixels)).toEqual([155, 55]);

    const scaled = image([...repeat(96, [200, 200, 200, 128]), ...repeat(4, [100, 100, 100, 128])]);
    toGrayscale(scaled, 10, 10, { whitePoint: true, invert: true });
    expect(scaled[0]).toBe(0);
    // 255 - 127.5 is a half, which rounds to the even neighbor.
    expect(scaled[99 * 4]).toBe(128);
    expect(scaled[3]).toBe(128);
  });

  it('SM-94 changes no value of a data texture unless asked to', () => {
    const values = [0, 12, 64, 128, 190, 255];
    const pixels = image(values.map((v) => [v, v, v, 255]));
    toGrayscale(pixels, 6, 1);
    expect(reds(pixels)).toEqual(values);
    expect(TINT_GRAYSCALE).toEqual({ delight: true, whitePoint: true, invert: false });
  });

  it('SM-87 evens out the lighting before it takes the gray value', () => {
    const width = 64;
    const height = 64;
    const pixels = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const v = Math.round(80 + (96 * x) / 63);
        pixels.set([v, v, v, 255], (y * width + x) * 4);
      }
    }
    toGrayscale(pixels, width, height, TINT_GRAYSCALE);
    const row = reds(pixels).slice(32 * width, 33 * width);
    // Without delighting the left edge would be 80 / 176 of the right edge.
    expect(Math.min(...row) / Math.max(...row)).toBeGreaterThan(0.9);
    expect(Math.max(...row)).toBe(255);
  });

  it('SM-87 leaves an image alone when its size and buffer do not match', () => {
    const pixels = image([[10, 200, 30, 255]]);
    toGrayscale(pixels, 2, 1);
    toGrayscale(pixels, 0, 1);
    expect(Array.from(pixels)).toEqual([10, 200, 30, 255]);
  });
});
