import { delight, illuminationGrid, mirrorIndex } from './delight';

function uniform(width: number, height: number, r: number, g: number, b: number, a = 255): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) pixels.set([r, g, b, a], i * 4);
  return pixels;
}

function gray(width: number, height: number, value: (x: number, y: number) => number): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const v = value(x, y);
      pixels.set([v, v, v, 255], (y * width + x) * 4);
    }
  }
  return pixels;
}

const at = (pixels: Uint8ClampedArray, width: number, x: number, y: number): number => pixels[(y * width + x) * 4] as number;

function decode(byte: number): number {
  const c = byte / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function encode(linear: number): number {
  const v = Math.min(1, Math.max(0, linear));
  return Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055));
}

describe('delight', () => {
  it('SM-66 SM-79 leaves uniform mid-tones as they are', () => {
    for (const value of [0, 1, 10, 128, 200, 241]) {
      const pixels = uniform(16, 16, value, value, value, 77);
      delight(pixels, 16, 16);
      expect(Array.from(pixels.subarray(0, 4))).withContext(`value ${value}`).toEqual([value, value, value, 77]);
      expect(pixels.every((v, i) => v === (i % 4 === 3 ? 77 : value))).toBe(true);
    }
    const color = uniform(16, 16, 200, 100, 50);
    delight(color, 16, 16);
    expect(Array.from(color.subarray(0, 4))).toEqual([200, 100, 50, 255]);
  });

  it('SM-78 SM-81 compresses highlights with a soft shoulder', () => {
    const expected: [number, number][] = [
      [242, 241],
      [250, 247],
      [255, 249],
    ];
    for (const [input, output] of expected) {
      const pixels = uniform(16, 16, input, input, input);
      delight(pixels, 16, 16);
      expect(pixels[0]).withContext(`value ${input}`).toBe(output);
    }
    const color = uniform(16, 16, 255, 128, 0);
    delight(color, 16, 16);
    expect(Array.from(color.subarray(0, 3))).toEqual([249, 128, 0]);
  });

  it('SM-67 SM-69 SM-72 SM-75 SM-76 flattens a linear gradient', () => {
    const pixels = gray(64, 64, (x) => Math.round(80 + (96 * x) / 63));
    delight(pixels, 64, 64);
    let min = 255;
    let max = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      min = Math.min(min, pixels[i] as number);
      max = Math.max(max, pixels[i] as number);
    }
    expect(min).toBeGreaterThanOrEqual(124);
    expect(max).toBeLessThanOrEqual(131);
    expect(at(pixels, 64, 0, 32)).toBe(124);
    expect(at(pixels, 64, 63, 32)).toBe(131);
    for (let x = 1; x < 63; x++) {
      expect(at(pixels, 64, x, 32)).toBeGreaterThanOrEqual(127);
      expect(at(pixels, 64, x, 32)).toBeLessThanOrEqual(130);
    }
  });

  it('SM-64 SM-77 scales the three color components of a pixel by the same gain and keeps alpha', () => {
    const width = 96;
    const height = 64;
    const pixels = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const light = 0.35 + (0.65 * x) / 95;
        pixels.set([encode(0.6 * light), encode(0.36 * light), encode(0.18 * light), 200], (y * width + x) * 4);
      }
    }
    expect([pixels[0], pixels[1], pixels[2]]).toEqual([126, 99, 71]);
    expect([pixels[95 * 4], pixels[95 * 4 + 1], pixels[95 * 4 + 2]]).toEqual([203, 162, 118]);
    delight(pixels, width, height);
    for (let i = 0; i < pixels.length; i += 4) {
      const [r, g, b, a] = [pixels[i] as number, pixels[i + 1] as number, pixels[i + 2] as number, pixels[i + 3] as number];
      if (r < 168 || r > 172 || g < 133 || g > 136 || b < 97 || b > 99 || a !== 200) {
        fail(`pixel ${i / 4} is (${r}, ${g}, ${b}, ${a})`);
        return;
      }
      expect(Math.abs(decode(g) / decode(r) - 0.6)).toBeLessThanOrEqual(0.02);
      expect(Math.abs(decode(b) / decode(r) - 0.3)).toBeLessThanOrEqual(0.01);
    }
  });

  it('SM-71 keeps a small dark patch and lifts a large one', () => {
    const small = gray(64, 64, (x, y) => (x >= 30 && x <= 32 && y >= 30 && y <= 32 ? 40 : 150));
    delight(small, 64, 64);
    for (let y = 0; y < 64; y++) {
      for (let x = 0; x < 64; x++) {
        const value = at(small, 64, x, y);
        const inside = x >= 30 && x <= 32 && y >= 30 && y <= 32;
        if (inside ? value < 42 || value > 43 : value < 150 || value > 156) {
          fail(`small patch: (${x}, ${y}) is ${value}`);
          return;
        }
      }
    }
    expect(at(small, 64, 29, 31)).toBe(156);
    expect(at(small, 64, 15, 31)).toBe(150);

    const large = gray(64, 64, (x, y) => (x >= 22 && x <= 40 && y >= 22 && y <= 40 ? 40 : 150));
    delight(large, 64, 64);
    expect(at(large, 64, 31, 31)).toBe(65);
    for (let y = 22; y <= 40; y++) {
      for (let x = 22; x <= 40; x++) {
        const value = at(large, 64, x, y);
        if (value < 48 || value > 65) {
          fail(`large patch: (${x}, ${y}) is ${value}`);
          return;
        }
      }
    }
    expect(at(large, 64, 21, 31)).toBe(188);
    expect(at(large, 64, 18, 31)).toBe(155);
    expect(at(large, 64, 10, 31)).toBe(150);
    expect(at(large, 64, 0, 0)).toBe(150);
  });

  it('SM-68 SM-70 sizes the illumination grid from the image and the filters from the grid', () => {
    const sizes: [number, number, number, number, number][] = [
      [1045, 699, 96, 64, 2],
      [2048, 1024, 128, 64, 2],
      [48, 48, 48, 48, 1],
      [49, 49, 49, 49, 2],
      [3, 7, 4, 7, 1],
    ];
    for (const [width, height, gridWidth, gridHeight, radius] of sizes) {
      const grid = illuminationGrid(width, height);
      expect([grid.width, grid.height, grid.blurRadius, grid.medianRadius])
        .withContext(`${width} x ${height}`)
        .toEqual([gridWidth, gridHeight, radius, 1]);
    }
  });

  it('SM-73 mirrors indices on the outer edge of the border cell', () => {
    expect([-1, -2, 0, 3, 4, 5, 6].map((i) => mirrorIndex(i, 4))).toEqual([0, 1, 0, 3, 3, 2, 1]);
    expect(mirrorIndex(9, 4)).toBe(1);
    expect(mirrorIndex(-7, 1)).toBe(0);
    expect(mirrorIndex(3, 0)).toBe(0);
  });

  it('SM-65 leaves an image alone when its size and buffer do not match', () => {
    const pixels = gray(8, 8, (x) => x * 30);
    const before = Array.from(pixels);
    delight(pixels, 8, 7);
    delight(pixels, 0, 8);
    delight(pixels, 8, -1);
    delight(pixels, Number.NaN, 8);
    expect(Array.from(pixels)).toEqual(before);
  });

  it('SM-74 leaves an image alone when its reference illumination is zero', () => {
    const pixels = gray(16, 16, (x, y) => (x === 3 && y === 3 ? 90 : 0));
    const before = Array.from(pixels);
    delight(pixels, 16, 16);
    expect(Array.from(pixels)).toEqual(before);
  });

  it('SM-80 has nothing to tune', () => {
    expect(delight.length).toBe(3);
  });
});
