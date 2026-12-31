import { CanvasTexture, ClampToEdgeWrapping, MirroredRepeatWrapping, NoColorSpace, RepeatWrapping, SRGBColorSpace, Texture } from 'three';
import { TINT_GRAYSCALE, toGrayscale } from '@mki-ng/m3d/seamless';
import { DELIT_FIELD, createGrayscaleTexture } from './grayscale-texture';
import { diagnostics, pixelCanvas, solidCanvas, texturePixels, type Rgba } from './material-kit.spec';
import { TEXTURE_SOURCE_FIELD } from './texture-cache';

const reds = (pixels: Uint8ClampedArray): number[] => Array.from(pixels).filter((_, i) => i % 4 === 0);

/** Left half bright, right half dark, with a smooth ramp between them. */
function unevenlyLit(): HTMLCanvasElement {
  return pixelCanvas(64, 64, (x): Rgba => {
    const value = Math.round(200 - (120 * x) / 63);
    return [value, value, value, 255];
  });
}

describe('createGrayscaleTexture', () => {
  it('MA-80 MA-81 MA-82 MA-104 makes a new canvas texture of the same size and leaves the source alone', () => {
    const canvas = pixelCanvas(48, 20, (x, y) => [x * 5, y * 10, 90, 255]);
    const before = Array.from(texturePixels(new Texture(canvas)));
    const source = new Texture(canvas);

    for (const mode of ['grayscale', 'invertedGrayscale', 'delitGrayscale'] as const) {
      const result = createGrayscaleTexture(source, mode);
      expect(result).not.toBe(source);
      expect(result).toBeInstanceOf(CanvasTexture);
      const image = result.image as HTMLCanvasElement;
      expect(image).not.toBe(canvas);
      expect([image.width, image.height]).toEqual([48, 20]);
      const pixels = texturePixels(result);
      expect(pixels.every((value, i) => i % 4 === 3 || value === pixels[i - (i % 4)])).toBe(true);
    }
    expect(source.image).toBe(canvas);
    expect(Array.from(texturePixels(source))).toEqual(before);
  });

  it('MA-83 MA-84 MA-87 MA-93 plain grayscale is the weighted sum of the encoded bytes and keeps alpha', () => {
    const canvas = pixelCanvas(4, 1, (x) => ([[255, 0, 0, 255], [0, 255, 0, 255], [0, 0, 255, 255], [255, 255, 255, 255]] as Rgba[])[x] as Rgba);
    const result = createGrayscaleTexture(new Texture(canvas), 'grayscale');
    expect(Array.from(texturePixels(result))).toEqual([76, 76, 76, 255, 150, 150, 150, 255, 29, 29, 29, 255, 255, 255, 255, 255]);

    // Opacity is data: an uneven image stays exactly as uneven as it was.
    const uneven = unevenlyLit();
    const gray = reds(texturePixels(createGrayscaleTexture(new Texture(uneven), 'grayscale')));
    expect(gray).toEqual(reds(texturePixels(new Texture(uneven))));

    const faded = createGrayscaleTexture(new Texture(solidCanvas(255, 255, 255, 128)), 'grayscale');
    expect(texturePixels(faded)[3]).toBe(128);
  });

  it('MA-85 MA-94 SM-88 an image that is already delit only gets its white point scaled (scenarios 15, 16)', () => {
    const image = (bright: number): Texture => {
      const texture = new Texture(pixelCanvas(10, 10, (x, y) => (y * 10 + x < 100 - bright ? [200, 200, 200, 255] : [250, 250, 250, 255])));
      texture.userData[DELIT_FIELD] = true;
      return texture;
    };
    // 96 pixels at 200: the anchor is 200, so both values end at white.
    expect(new Set(reds(texturePixels(createGrayscaleTexture(image(4), 'delitGrayscale'))))).toEqual(new Set([255]));
    // 94 pixels at 200: the anchor is 250.
    expect(new Set(reds(texturePixels(createGrayscaleTexture(image(6), 'delitGrayscale'))))).toEqual(new Set([204, 255]));

    // The same uneven image, marked and unmarked, gives different results: the mark skips delighting.
    const marked = new Texture(unevenlyLit());
    marked.userData[DELIT_FIELD] = true;
    const expected = texturePixels(new Texture(unevenlyLit()));
    toGrayscale(expected, 64, 64, { whitePoint: true });
    expect(Array.from(texturePixels(createGrayscaleTexture(marked, 'delitGrayscale')))).toEqual(Array.from(expected));
    expect(Array.from(texturePixels(createGrayscaleTexture(new Texture(unevenlyLit()), 'delitGrayscale')))).not.toEqual(Array.from(expected));
  });

  it('MA-86 inverts after everything else (scenario 17)', () => {
    const result = createGrayscaleTexture(new Texture(solidCanvas(51, 51, 51)), 'invertedGrayscale');
    expect(new Set(reds(texturePixels(result)))).toEqual(new Set([204]));
  });

  it('MA-88 MA-95 MA-112 SM-93 copies color space, wrapping, UV transform and cache key (scenario 18)', () => {
    const source = new Texture(solidCanvas(90, 90, 90));
    source.colorSpace = SRGBColorSpace;
    source.wrapS = MirroredRepeatWrapping;
    source.wrapT = ClampToEdgeWrapping;
    source.repeat.set(2, 3);
    source.offset.set(0.25, -0.5);
    source.center.set(0.5, 0.5);
    source.rotation = 0.5;
    source.anisotropy = 8;
    source.userData[TEXTURE_SOURCE_FIELD] = 'url:a.png';

    const result = createGrayscaleTexture(source, 'delitGrayscale');
    expect(result.colorSpace).toBe(SRGBColorSpace);
    expect([result.wrapS, result.wrapT]).toEqual([MirroredRepeatWrapping, ClampToEdgeWrapping]);
    expect(result.repeat.toArray()).toEqual([2, 3]);
    expect(result.offset.toArray()).toEqual([0.25, -0.5]);
    expect(result.center.toArray()).toEqual([0.5, 0.5]);
    expect(result.rotation).toBe(0.5);
    expect(result.anisotropy).toBe(8);
    expect(result.userData[TEXTURE_SOURCE_FIELD]).toBe('url:a.png');
    expect(result.version).toBeGreaterThan(0);

    const plain = new Texture(solidCanvas(90, 90, 90));
    plain.colorSpace = NoColorSpace;
    plain.wrapS = plain.wrapT = RepeatWrapping;
    expect(createGrayscaleTexture(plain, 'grayscale').colorSpace).toBe(NoColorSpace);
    expect(createGrayscaleTexture(plain, 'grayscale').userData[TEXTURE_SOURCE_FIELD]).toBeUndefined();
  });

  it('MA-89 SM-96 hands the source back when there is no image to convert', () => {
    const log = diagnostics();
    const empty = new Texture();
    const flat = new Texture(pixelCanvas(1, 1, () => [0, 0, 0, 0]));
    (flat.image as HTMLCanvasElement).width = 0;
    expect(createGrayscaleTexture(empty, 'grayscale', { log: log.log })).toBe(empty);
    expect(createGrayscaleTexture(flat, 'grayscale', { log: log.log })).toBe(flat);
    expect(log.codes()).toEqual(['grayscale-no-image', 'grayscale-no-image']);
    expect(log.entries.every((entry) => entry.level === 'warn')).toBe(true);
  });

  it('MA-90 MA-409 SM-95 hands the source back when the pixels cannot be read (scenario 19)', () => {
    const log = diagnostics();
    const source = new Texture(solidCanvas(10, 20, 30));
    source.userData[TEXTURE_SOURCE_FIELD] = 'url:other-origin.png';
    const tainted = (width: number, height: number): HTMLCanvasElement => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d') as CanvasRenderingContext2D;
      spyOn(context, 'getImageData').and.throwError(new DOMException('The canvas has been tainted by cross-origin data.', 'SecurityError'));
      (spyOn(canvas, 'getContext') as jasmine.Spy).and.returnValue(context);
      return canvas;
    };
    let result: Texture | null = null;
    expect(() => (result = createGrayscaleTexture(source, 'delitGrayscale', { log: log.log, createCanvas: tainted }))).not.toThrow();
    expect(result as Texture | null).toBe(source);
    expect(log.entries.length).toBe(1);
    expect(log.entries[0]).toEqual(jasmine.objectContaining({ level: 'error', code: 'grayscale-unreadable', source: 'url:other-origin.png' }));
  });

  it('MA-91 MA-92 MA-96 SM-86 a tinted base color is delit, then scaled to white (scenario 20)', () => {
    const canvas = unevenlyLit();
    const before = reds(texturePixels(new Texture(canvas)));
    const result = createGrayscaleTexture(new Texture(canvas), 'delitGrayscale');
    const pixels = texturePixels(result);
    const after = reds(pixels);

    const half = (values: number[], left: boolean): number => {
      let sum = 0;
      for (let y = 0; y < 64; y++) for (let x = left ? 0 : 32; x < (left ? 32 : 64); x++) sum += values[y * 64 + x] as number;
      return sum / (32 * 64);
    };
    expect(Math.abs(half(after, true) - half(after, false))).toBeLessThan(Math.abs(half(before, true) - half(before, false)) / 4);
    expect((result.image as HTMLCanvasElement).width).toBe(64);
    expect(Array.from(pixels).every((value, i) => i % 4 !== 3 || value === 255)).toBe(true);
    // Flat bright areas end at pure white, so they show exactly the tint color.
    expect(Math.max(...after)).toBe(255);

    // The same pipeline as the pixel-level one: delight, gray, white point.
    const expected = texturePixels(new Texture(canvas));
    toGrayscale(expected, 64, 64, TINT_GRAYSCALE);
    expect(Array.from(pixels)).toEqual(Array.from(expected));
  });

  it('MA-84 MA-85 uses the weights and the percentile it is given', () => {
    const canvas = pixelCanvas(10, 10, (x, y) => (y * 10 + x < 50 ? [100, 0, 0, 255] : [200, 0, 0, 255]));
    const source = new Texture(canvas);
    source.userData[DELIT_FIELD] = true;
    const result = createGrayscaleTexture(source, 'delitGrayscale', { lumaWeights: [1, 0, 0], whitePointPercentile: 0.5 });
    // Half the pixels are at or below 100, so 100 becomes white.
    expect(new Set(reds(texturePixels(result)))).toEqual(new Set([255]));
    const defaults = createGrayscaleTexture(source, 'delitGrayscale', { lumaWeights: [1, 0, 0] });
    // 95 of 100 pixels are at or below 200, so 200 becomes white and 100 lands just under 127.5.
    expect(new Set(reds(texturePixels(defaults)))).toEqual(new Set([127, 255]));
  });
});
