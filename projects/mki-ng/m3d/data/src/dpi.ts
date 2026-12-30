import type { TileSize } from './types';
import { isFiniteNumber } from './util';

/** Embedded resolution of an image. Each axis is `null` when it cannot be read (MD-68, MD-75). */
export interface ImageDpi {
  x: number | null;
  y: number | null;
}

const none = (): ImageDpi => ({ x: null, y: null });

function u16(bytes: Uint8Array, pos: number, littleEndian = false): number {
  const a = bytes[pos] as number;
  const b = bytes[pos + 1] as number;
  return littleEndian ? a + b * 0x100 : a * 0x100 + b;
}

function u32(bytes: Uint8Array, pos: number, littleEndian = false): number {
  const hi = u16(bytes, littleEndian ? pos + 2 : pos, littleEndian);
  const lo = u16(bytes, littleEndian ? pos : pos + 2, littleEndian);
  return hi * 0x10000 + lo;
}

function hasAscii(bytes: Uint8Array, pos: number, text: string): boolean {
  for (let i = 0; i < text.length; i++) if (bytes[pos + i] !== text.charCodeAt(i)) return false;
  return true;
}

/**
 * Reads the embedded DPI from the raw bytes of a PNG or JPEG file (MD-68 to MD-73). The format is
 * detected from the file header. Pure byte arithmetic: usable in a worker or on a server (MD-69).
 */
export function parseImageDpi(input: Uint8Array | ArrayBuffer): ImageDpi {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length < 8) return none();
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return parsePng(bytes);
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return parseJpeg(bytes);
  return none();
}

function parsePng(bytes: Uint8Array): ImageDpi {
  let pos = 8;
  while (pos + 8 <= bytes.length) {
    const length = u32(bytes, pos);
    const data = pos + 8;
    if (hasAscii(bytes, pos + 4, 'pHYs')) {
      if (length < 9 || data + 9 > bytes.length) return none();
      if (bytes[data + 8] !== 1) return none();
      const x = u32(bytes, data);
      const y = u32(bytes, data + 4);
      // Unit 1 is pixels per meter.
      return { x: x === 0 ? null : x * 0.0254, y: y === 0 ? null : y * 0.0254 };
    }
    if (hasAscii(bytes, pos + 4, 'IEND')) break;
    pos = data + length + 4;
  }
  return none();
}

function parseJpeg(bytes: Uint8Array): ImageDpi {
  let pos = 2;
  while (pos + 1 < bytes.length) {
    if (bytes[pos] !== 0xff) {
      pos++;
      continue;
    }
    const marker = bytes[pos + 1] as number;
    if (marker === 0xff) {
      pos++;
      continue;
    }
    if (marker === 0xda || marker === 0xd9) break;
    // Markers without a length field.
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      pos += 2;
      continue;
    }
    if (pos + 4 > bytes.length) break;
    const length = u16(bytes, pos + 2);
    if (length < 2) break;
    const data = pos + 4;
    const end = Math.min(bytes.length, pos + 2 + length);
    let found: ImageDpi | null = null;
    if (marker === 0xe0) found = readJfif(bytes, data, end);
    else if (marker === 0xe1) found = readExif(bytes, data, end);
    if (found !== null) return found;
    pos += 2 + length;
  }
  return none();
}

/** Returns `null` when the segment is not usable and scanning must continue. */
function readJfif(bytes: Uint8Array, data: number, end: number): ImageDpi | null {
  if (end - data < 12 || !hasAscii(bytes, data, 'JFIF')) return null;
  const unit = bytes[data + 7];
  // Unit 0 only states the pixel aspect ratio.
  const factor = unit === 1 ? 1 : unit === 2 ? 2.54 : null;
  if (factor === null) return null;
  const x = u16(bytes, data + 8);
  const y = u16(bytes, data + 10);
  if (x === 0 && y === 0) return null;
  return { x: x === 0 ? null : x * factor, y: y === 0 ? null : y * factor };
}

function readExif(bytes: Uint8Array, data: number, end: number): ImageDpi | null {
  if (end - data < 14 || !hasAscii(bytes, data, 'Exif')) return null;
  const tiff = data + 6;
  let little: boolean;
  if (bytes[tiff] === 0x49 && bytes[tiff + 1] === 0x49) little = true;
  else if (bytes[tiff] === 0x4d && bytes[tiff + 1] === 0x4d) little = false;
  else return null;
  const directory = tiff + u32(bytes, tiff + 4, little);
  if (directory + 2 > end) return null;
  const count = u16(bytes, directory, little);

  const rational = (offset: number): number | null => {
    const at = tiff + offset;
    if (at + 8 > end) return null;
    const denominator = u32(bytes, at + 4, little);
    if (denominator === 0) return null;
    const value = u32(bytes, at, little) / denominator;
    return value > 0 ? value : null;
  };

  let x: number | null = null;
  let y: number | null = null;
  let unit = 2;
  for (let i = 0; i < count; i++) {
    const entry = directory + 2 + i * 12;
    if (entry + 12 > end) break;
    const tag = u16(bytes, entry, little);
    if (tag === 0x011a) x = rational(u32(bytes, entry + 8, little));
    else if (tag === 0x011b) y = rational(u32(bytes, entry + 8, little));
    else if (tag === 0x0128) unit = u16(bytes, entry + 8, little);
  }
  if (x === null && y === null) return null;
  // Unit 3 is centimeters; anything else is treated as inches.
  const factor = unit === 3 ? 2.54 : 1;
  return { x: x === null ? null : x * factor, y: y === null ? null : y * factor };
}

/** Converts a pixel count to centimeters: `pixels / dpi * 2.54` (MD-74). */
export function pixelsToCm(pixels: unknown, dpi: unknown): number | null {
  if (!isFiniteNumber(pixels) || !isFiniteNumber(dpi) || pixels <= 0 || dpi <= 0) return null;
  return (pixels / dpi) * 2.54;
}

/**
 * Default tile size for an uploaded or cropped image, from its pixel size and embedded DPI
 * (MD-76). Each axis uses its own DPI (MD-75). `null` when either axis cannot be computed, in
 * which case the user enters the size.
 */
export function tileSizeFromImage(widthPx: unknown, heightPx: unknown, dpi: ImageDpi): TileSize | null {
  const x = pixelsToCm(widthPx, dpi.x);
  const y = pixelsToCm(heightPx, dpi.y);
  return x === null || y === null ? null : { x, y };
}
