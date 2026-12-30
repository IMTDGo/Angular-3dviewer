import { clamp, isFiniteNumber } from './util';

export interface Rgb {
  /** 0..255 */
  r: number;
  g: number;
  b: number;
}

export interface Hsl {
  /** 0..360 */
  h: number;
  /** 0..100 */
  s: number;
  /** 0..100 */
  l: number;
}

const HEX3 = /^[0-9a-f]{3}$/;
const HEX6 = /^[0-9a-f]{6}$/;

/**
 * Normalizes a color to `#rrggbb` (MD-77, MD-78). Accepts `#rgb`, `rgb`, `#rrggbb` and `rrggbb`
 * in any letter case, with surrounding whitespace. Anything else gives `fallback`, or `null`
 * when no fallback is given (MD-79).
 */
export function normalizeHexColor(input: unknown): string | null;
export function normalizeHexColor(input: unknown, fallback: string): string;
export function normalizeHexColor(input: unknown, fallback?: string): string | null {
  const miss = fallback ?? null;
  if (typeof input !== 'string') return miss;
  let text = input.trim().toLowerCase();
  if (text.startsWith('#')) text = text.slice(1);
  if (HEX3.test(text)) {
    const [r, g, b] = text;
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return HEX6.test(text) ? `#${text}` : miss;
}

function toByte(value: number): number {
  return isFiniteNumber(value) ? clamp(Math.round(value), 0, 255) : 0;
}

/** Rounds each component, then clamps it to 0..255 (MD-81). The result always starts with `#` (MD-80). */
export function rgbToHex(rgb: Rgb): string {
  const hex = (value: number): string => toByte(value).toString(16).padStart(2, '0');
  return `#${hex(rgb.r)}${hex(rgb.g)}${hex(rgb.b)}`;
}

export function hexToRgb(input: unknown): Rgb | null {
  const hex = normalizeHexColor(input);
  if (hex === null) return null;
  return {
    r: parseInt(hex.slice(1, 3), 16),
    g: parseInt(hex.slice(3, 5), 16),
    b: parseInt(hex.slice(5, 7), 16),
  };
}

/** Standard HSL conversion. Hue, saturation and lightness are rounded to integers (MD-81). */
export function rgbToHsl(rgb: Rgb): Hsl {
  const r = toByte(rgb.r) / 255;
  const g = toByte(rgb.g) / 255;
  const b = toByte(rgb.b) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const lightness = (max + min) / 2;
  let hue = 0;
  let saturation = 0;
  if (max !== min) {
    const delta = max - min;
    saturation = lightness > 0.5 ? delta / (2 - max - min) : delta / (max + min);
    if (max === r) hue = (g - b) / delta + (g < b ? 6 : 0);
    else if (max === g) hue = (b - r) / delta + 2;
    else hue = (r - g) / delta + 4;
    hue *= 60;
  }
  return { h: Math.round(hue), s: Math.round(saturation * 100), l: Math.round(lightness * 100) };
}

/** Hue is taken modulo 360; saturation and lightness are clamped to 0..100 first (MD-81). */
export function hslToRgb(hsl: Hsl): Rgb {
  const hue = isFiniteNumber(hsl.h) ? ((hsl.h % 360) + 360) % 360 : 0;
  const saturation = (isFiniteNumber(hsl.s) ? clamp(hsl.s, 0, 100) : 0) / 100;
  const lightness = (isFiniteNumber(hsl.l) ? clamp(hsl.l, 0, 100) : 0) / 100;
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const sector = hue / 60;
  const second = chroma * (1 - Math.abs((sector % 2) - 1));
  const base = lightness - chroma / 2;
  let rgb: [number, number, number];
  if (sector < 1) rgb = [chroma, second, 0];
  else if (sector < 2) rgb = [second, chroma, 0];
  else if (sector < 3) rgb = [0, chroma, second];
  else if (sector < 4) rgb = [0, second, chroma];
  else if (sector < 5) rgb = [second, 0, chroma];
  else rgb = [chroma, 0, second];
  return {
    r: toByte((rgb[0] + base) * 255),
    g: toByte((rgb[1] + base) * 255),
    b: toByte((rgb[2] + base) * 255),
  };
}

export function hexToHsl(input: unknown): Hsl | null {
  const rgb = hexToRgb(input);
  return rgb === null ? null : rgbToHsl(rgb);
}

export function hslToHex(hsl: Hsl): string {
  return rgbToHex(hslToRgb(hsl));
}
