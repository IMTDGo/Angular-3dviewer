import { CanvasTexture, type Texture } from 'three';
import { copyTextureTransform } from '@mki-ng/m3d/data';
import { toGrayscale } from '@mki-ng/m3d/seamless';
import { consoleDiagnostics, type DiagnosticSink } from './material-config';
import { TEXTURE_SOURCE_FIELD } from './texture-cache';

/**
 * How a texture is turned into grayscale before it is used (MA-80):
 * - `grayscale`: plain gray, for opacity data;
 * - `invertedGrayscale`: 255 minus gray, for opacity used as transmission;
 * - `delitGrayscale`: lighting evened out and white point scaled, for a base color that is tinted.
 */
export type TexturePostProcess = 'grayscale' | 'invertedGrayscale' | 'delitGrayscale';

/** `userData` flag of a texture whose image already had its lighting evened out (MA-94). */
export const DELIT_FIELD = 'm3dDelit';

export interface GrayscaleTextureOptions {
  lumaWeights?: readonly [number, number, number];
  whitePointPercentile?: number;
  log?: DiagnosticSink;
  /** Makes the canvas the conversion draws on. Replaces `document.createElement`, for example in tests. */
  createCanvas?: (width: number, height: number) => HTMLCanvasElement;
}

interface SizedImage {
  naturalWidth?: number;
  naturalHeight?: number;
  videoWidth?: number;
  videoHeight?: number;
  width?: number;
  height?: number;
}

function imageSize(image: SizedImage | null | undefined): [number, number] {
  if (!image) return [0, 0];
  return [
    image.naturalWidth ?? image.videoWidth ?? image.width ?? 0,
    image.naturalHeight ?? image.videoHeight ?? image.height ?? 0,
  ];
}

function defaultCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

/**
 * Makes a grayscale version of a texture as a new canvas texture; the source and its image stay
 * as they are (MA-81). The result has the size of the source image (MA-82) and the source's color
 * space, wrapping, UV transform and cache key (MA-88, MA-95).
 *
 * Returns the source itself when there is nothing to convert or the pixels cannot be read, for
 * example for an image loaded without a cross-origin mode (MA-89, MA-90). A caller must check
 * for that before it treats the result as a texture of its own (MA-409).
 */
export function createGrayscaleTexture(
  source: Texture,
  mode: TexturePostProcess,
  options: GrayscaleTextureOptions = {},
): Texture {
  const log = options.log ?? consoleDiagnostics;
  const key = source.userData[TEXTURE_SOURCE_FIELD] as string | undefined;
  const image = source.image as (CanvasImageSource & SizedImage) | null | undefined;
  const [width, height] = imageSize(image);
  if (!image || !(width > 0) || !(height > 0)) {
    log({ level: 'warn', code: 'grayscale-no-image', message: 'A texture without an image was not converted to grayscale', source: key });
    return source;
  }

  let canvas: HTMLCanvasElement;
  let context: CanvasRenderingContext2D | null;
  let data: ImageData;
  try {
    canvas = (options.createCanvas ?? defaultCanvas)(width, height);
    context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('No 2D drawing context.');
    context.drawImage(image, 0, 0, width, height);
    data = context.getImageData(0, 0, width, height);
  } catch (error) {
    log({
      level: 'error',
      code: 'grayscale-unreadable',
      message: 'The pixels of a texture could not be read, so it is used without grayscale conversion',
      source: key,
      error,
    });
    return source;
  }

  // Opacity is data: evening out its lighting or rescaling it would change what it means (MA-93).
  const tinted = mode === 'delitGrayscale';
  toGrayscale(data.data, width, height, {
    delight: tinted && source.userData[DELIT_FIELD] !== true,
    whitePoint: tinted,
    invert: mode === 'invertedGrayscale',
    lumaWeights: options.lumaWeights,
    whitePointPercentile: options.whitePointPercentile,
  });
  context.putImageData(data, 0, 0);

  const texture = new CanvasTexture(canvas);
  texture.colorSpace = source.colorSpace;
  texture.wrapS = source.wrapS;
  texture.wrapT = source.wrapT;
  texture.minFilter = source.minFilter;
  texture.magFilter = source.magFilter;
  texture.generateMipmaps = source.generateMipmaps;
  texture.anisotropy = source.anisotropy;
  copyTextureTransform(source, texture);
  if (key !== undefined) texture.userData[TEXTURE_SOURCE_FIELD] = key;
  texture.needsUpdate = true;
  return texture;
}
