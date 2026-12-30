import { hexToHsl, hexToRgb, hslToHex, hslToRgb, normalizeHexColor, rgbToHex, rgbToHsl } from './color';

describe('color', () => {
  it('MD-77 MD-78 normalizes the four accepted spellings to lowercase #rrggbb', () => {
    expect(normalizeHexColor('#F80')).toBe('#ff8800');
    expect(normalizeHexColor('f80')).toBe('#ff8800');
    expect(normalizeHexColor('#FF8800')).toBe('#ff8800');
    expect(normalizeHexColor('ff8800')).toBe('#ff8800');
    expect(normalizeHexColor('  F80 ')).toBe('#ff8800');
    expect(normalizeHexColor('\t#AbCdEf\n')).toBe('#abcdef');
  });

  it('MD-79 an invalid or missing color gives the fallback, or null without one', () => {
    for (const bad of ['red', '#12', '#12345', '#1234567', '##fff', 'ggg', '', 255, null, undefined]) {
      expect(normalizeHexColor(bad)).toBeNull();
      expect(normalizeHexColor(bad, '#ffffff')).toBe('#ffffff');
    }
  });

  it('MD-80 output colors always start with a number sign', () => {
    expect(rgbToHex({ r: 1, g: 2, b: 3 })).toBe('#010203');
    expect(hslToHex({ h: 0, s: 100, l: 50 })).toBe('#ff0000');
    expect(normalizeHexColor('abc')!.startsWith('#')).toBeTrue();
  });

  it('MD-81 converts between hex and RGB, rounding then clamping to 0..255', () => {
    expect(hexToRgb('#ff8800')).toEqual({ r: 255, g: 136, b: 0 });
    expect(hexToRgb('nope')).toBeNull();
    expect(rgbToHex({ r: 254.5, g: -20, b: 300 })).toBe('#ff00ff');
    expect(rgbToHex({ r: 127.4, g: 127.5, b: NaN })).toBe('#7f8000');
  });

  it('MD-81 converts RGB to HSL with integer hue 0..360 and saturation, lightness 0..100', () => {
    expect(rgbToHsl({ r: 255, g: 0, b: 0 })).toEqual({ h: 0, s: 100, l: 50 });
    expect(rgbToHsl({ r: 0, g: 255, b: 0 })).toEqual({ h: 120, s: 100, l: 50 });
    expect(rgbToHsl({ r: 0, g: 0, b: 255 })).toEqual({ h: 240, s: 100, l: 50 });
    expect(rgbToHsl({ r: 128, g: 128, b: 128 })).toEqual({ h: 0, s: 0, l: 50 });
    expect(rgbToHsl({ r: 255, g: 136, b: 0 })).toEqual({ h: 32, s: 100, l: 50 });
    expect(hexToHsl('#336699')).toEqual({ h: 210, s: 50, l: 40 });
  });

  it('MD-81 converts HSL to RGB, wrapping the hue and clamping saturation and lightness', () => {
    expect(hslToRgb({ h: 0, s: 100, l: 50 })).toEqual({ r: 255, g: 0, b: 0 });
    expect(hslToRgb({ h: 210, s: 50, l: 40 })).toEqual({ r: 51, g: 102, b: 153 });
    expect(hslToRgb({ h: -120, s: 100, l: 50 })).toEqual({ r: 0, g: 0, b: 255 });
    expect(hslToRgb({ h: 480, s: 100, l: 50 })).toEqual({ r: 0, g: 255, b: 0 });
    expect(hslToRgb({ h: 0, s: 250, l: 50 })).toEqual({ r: 255, g: 0, b: 0 });
    expect(hslToRgb({ h: 0, s: 0, l: 150 })).toEqual({ r: 255, g: 255, b: 255 });
    expect(hslToRgb({ h: 0, s: 0, l: -5 })).toEqual({ r: 0, g: 0, b: 0 });
  });
});
