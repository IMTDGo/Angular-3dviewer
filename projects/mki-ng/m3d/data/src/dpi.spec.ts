import { parseImageDpi, pixelsToCm, tileSizeFromImage } from './dpi';

const ascii = (text: string): number[] => [...text].map((char) => char.charCodeAt(0));
const be16 = (value: number): number[] => [(value >> 8) & 0xff, value & 0xff];
const be32 = (value: number): number[] => [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function pngChunk(type: string, data: number[]): number[] {
  return [...be32(data.length), ...ascii(type), ...data, 0, 0, 0, 0];
}

function png(...chunks: number[][]): Uint8Array {
  const header = pngChunk('IHDR', [...be32(4), ...be32(4), 8, 6, 0, 0, 0]);
  return new Uint8Array([...PNG_SIGNATURE, ...header, ...chunks.flat(), ...pngChunk('IEND', [])]);
}

const phys = (x: number, y: number, unit: number): number[] => pngChunk('pHYs', [...be32(x), ...be32(y), unit]);

function jpeg(...segments: number[][]): Uint8Array {
  return new Uint8Array([0xff, 0xd8, ...segments.flat(), 0xff, 0xd9]);
}

function segment(marker: number, data: number[]): number[] {
  return [0xff, marker, ...be16(data.length + 2), ...data];
}

const jfif = (unit: number, x: number, y: number): number[] =>
  segment(0xe0, [...ascii('JFIF'), 0, 1, 1, unit, ...be16(x), ...be16(y), 0, 0]);

interface ExifOptions {
  little?: boolean;
  x?: [number, number];
  y?: [number, number];
  unit?: number;
}

function exif({ little = false, x, y, unit }: ExifOptions): number[] {
  const n16 = (value: number): number[] => (little ? be16(value).reverse() : be16(value));
  const n32 = (value: number): number[] => (little ? be32(value).reverse() : be32(value));
  const entries: number[][] = [];
  const count = (x ? 1 : 0) + (y ? 1 : 0) + (unit !== undefined ? 1 : 0);
  let dataOffset = 8 + 2 + count * 12 + 4;
  const rationals: number[] = [];
  const rational = (tag: number, value: [number, number]): void => {
    entries.push([...n16(tag), ...n16(5), ...n32(1), ...n32(dataOffset)]);
    rationals.push(...n32(value[0]), ...n32(value[1]));
    dataOffset += 8;
  };
  if (x) rational(0x011a, x);
  if (y) rational(0x011b, y);
  if (unit !== undefined) entries.push([...n16(0x0128), ...n16(3), ...n32(1), ...n16(unit), 0, 0]);
  const tiff = [
    ...(little ? [0x49, 0x49] : [0x4d, 0x4d]),
    ...n16(42),
    ...n32(8),
    ...n16(count),
    ...entries.flat(),
    ...n32(0),
    ...rationals,
  ];
  return segment(0xe1, [...ascii('Exif'), 0, 0, ...tiff]);
}

describe('image DPI', () => {
  it('MD-68 MD-72 reads the PNG pHYs chunk (scenario 17)', () => {
    const dpi = parseImageDpi(png(phys(11811, 11811, 1)));
    expect(dpi.x).toBeCloseTo(299.9994, 4);
    expect(dpi.y).toBeCloseTo(299.9994, 4);
    expect(parseImageDpi(png(pngChunk('tEXt', ascii('note')), phys(3937, 7874, 1)))).toEqual({
      x: 3937 * 0.0254,
      y: 7874 * 0.0254,
    });
  });

  it('MD-72 handles a zero axis, a unit other than meters and a truncated chunk', () => {
    expect(parseImageDpi(png(phys(0, 11811, 1)))).toEqual({ x: null, y: 11811 * 0.0254 });
    expect(parseImageDpi(png(phys(11811, 11811, 0)))).toEqual({ x: null, y: null });
    expect(parseImageDpi(png())).toEqual({ x: null, y: null });
    const truncated = png(phys(11811, 11811, 1)).slice(0, 8 + 25 + 8 + 5);
    expect(parseImageDpi(truncated)).toEqual({ x: null, y: null });
    const afterEnd = new Uint8Array([...png(), ...phys(11811, 11811, 1)]);
    expect(parseImageDpi(afterEnd)).toEqual({ x: null, y: null });
  });

  it('MD-69 parses plain bytes, from a typed array or an array buffer', () => {
    const bytes = png(phys(11811, 11811, 1));
    const copy = new Uint8Array(bytes).buffer;
    expect(parseImageDpi(copy)).toEqual(parseImageDpi(bytes));
  });

  it('MD-70 fewer than eight bytes give no DPI', () => {
    expect(parseImageDpi(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a]))).toEqual({ x: null, y: null });
    expect(parseImageDpi(new Uint8Array(0))).toEqual({ x: null, y: null });
  });

  it('MD-71 detects the format from the file header, not from a name', () => {
    const webp = new Uint8Array([...ascii('RIFF'), 0, 0, 0, 0, ...ascii('WEBPVP8 ')]);
    expect(parseImageDpi(webp)).toEqual({ x: null, y: null });
    expect(parseImageDpi(new Uint8Array(16))).toEqual({ x: null, y: null });
    expect(parseImageDpi(jpeg(jfif(1, 72, 72)))).toEqual({ x: 72, y: 72 });
  });

  it('MD-73 reads JFIF densities in dots per inch and per centimeter (scenario 18)', () => {
    const perCm = parseImageDpi(jpeg(jfif(2, 118, 118)));
    expect(perCm.x).toBeCloseTo(299.72, 10);
    expect(perCm.y).toBeCloseTo(299.72, 10);
    expect(parseImageDpi(jpeg(jfif(1, 300, 150)))).toEqual({ x: 300, y: 150 });
    expect(parseImageDpi(jpeg(jfif(1, 0, 150)))).toEqual({ x: null, y: 150 });
  });

  it('MD-73 a JFIF segment with unit 0 only states the aspect ratio (scenario 19)', () => {
    expect(parseImageDpi(jpeg(jfif(0, 1, 1)))).toEqual({ x: null, y: null });
    expect(parseImageDpi(jpeg(jfif(0, 1, 1), exif({ x: [300, 1], y: [300, 1], unit: 2 })))).toEqual({ x: 300, y: 300 });
  });

  it('MD-73 a JFIF segment with both densities 0 is skipped in favor of EXIF (scenario 41)', () => {
    expect(parseImageDpi(jpeg(jfif(1, 0, 0), exif({ x: [300, 1], y: [300, 1], unit: 2 })))).toEqual({ x: 300, y: 300 });
    expect(parseImageDpi(jpeg(jfif(1, 0, 0)))).toEqual({ x: null, y: null });
  });

  it('MD-73 reads EXIF resolutions in both byte orders and units', () => {
    expect(parseImageDpi(jpeg(exif({ little: true, x: [600, 2], y: [144, 1], unit: 2 })))).toEqual({ x: 300, y: 144 });
    const perCm = parseImageDpi(jpeg(exif({ x: [118, 1], y: [118, 1], unit: 3 })));
    expect(perCm.x).toBeCloseTo(299.72, 10);
    expect(parseImageDpi(jpeg(exif({ x: [72, 1], y: [72, 1] })))).toEqual({ x: 72, y: 72 });
    expect(parseImageDpi(jpeg(exif({ x: [72, 1], unit: 2 })))).toEqual({ x: 72, y: null });
    expect(parseImageDpi(jpeg(exif({ x: [72, 0], y: [96, 1], unit: 2 })))).toEqual({ x: null, y: 96 });
    expect(parseImageDpi(jpeg(exif({ unit: 2 })))).toEqual({ x: null, y: null });
  });

  it('MD-73 the first usable segment wins and scanning stops at the image data', () => {
    expect(parseImageDpi(jpeg(jfif(1, 96, 96), exif({ x: [300, 1], y: [300, 1], unit: 2 })))).toEqual({ x: 96, y: 96 });
    expect(parseImageDpi(jpeg(exif({ x: [300, 1], y: [300, 1], unit: 2 }), jfif(1, 96, 96)))).toEqual({ x: 300, y: 300 });
    const afterScan = jpeg([0xff, 0xda, 0, 2], jfif(1, 96, 96));
    expect(parseImageDpi(afterScan)).toEqual({ x: null, y: null });
    const withJunk = jpeg([0x00, 0x12], segment(0xdb, [1, 2, 3]), jfif(1, 96, 96));
    expect(parseImageDpi(withJunk)).toEqual({ x: 96, y: 96 });
  });

  it('MD-74 converts pixels to centimeters (scenario 20)', () => {
    expect(pixelsToCm(1200, 300)).toBeCloseTo(10.16, 12);
    for (const [pixels, dpi] of [[0, 300], [1200, 0], [-5, 300], [1200, -1], [NaN, 300], [1200, Infinity], ['1200', 300], [1200, null]]) {
      expect(pixelsToCm(pixels, dpi)).toBeNull();
    }
  });

  it('MD-75 MD-76 derives a default tile size with each axis using its own DPI', () => {
    const size = tileSizeFromImage(1200, 600, { x: 300, y: 150 })!;
    expect(size.x).toBeCloseTo(10.16, 12);
    expect(size.y).toBeCloseTo(10.16, 12);
    expect(tileSizeFromImage(1200, 600, { x: 300, y: null })).toBeNull();
    expect(tileSizeFromImage(1200, 600, parseImageDpi(new Uint8Array(32)))).toBeNull();
    const fromFile = tileSizeFromImage(2362, 1181, parseImageDpi(png(phys(11811, 5906, 1))))!;
    expect(fromFile.x).toBeCloseTo(20, 2);
    expect(fromFile.y).toBeCloseTo(20, 1);
  });
});
