import { MASK_FILE_TYPES } from './constants';
import type { TextureKeyRef, TextureRef, TextureRefKind } from './types';
import { isPlainObject } from './util';

/** Decides whether an object is an in-memory image. */
export type MemoryImagePredicate = (value: object) => boolean;

const MEMORY_IMAGE_TAGS: ReadonlySet<string> = new Set([
  'Blob',
  'File',
  'ImageBitmap',
  'HTMLImageElement',
  'HTMLCanvasElement',
]);

/** Recognizes the in-memory image objects of MD-40 by their type tag, without needing DOM types. */
export function isMemoryImage(value: object): boolean {
  return MEMORY_IMAGE_TAGS.has(Object.prototype.toString.call(value).slice(8, -1));
}

export function isTextureKeyRef(value: unknown): value is TextureKeyRef {
  return isPlainObject(value) && typeof value['key'] === 'string' && value['key'].length > 0;
}

/**
 * Classifies a texture reference (MD-40). Strings are always a URL or a data URL. Returns `null`
 * for anything that is not one of the four accepted forms.
 */
export function classifyTextureRef(
  value: unknown,
  isMemory: MemoryImagePredicate = isMemoryImage,
): TextureRefKind | null {
  if (typeof value === 'string') {
    const text = value.trim();
    if (text.length === 0) return null;
    return /^data:/i.test(text) ? 'dataUrl' : 'url';
  }
  if (isTextureKeyRef(value)) return 'key';
  if (typeof value === 'object' && value !== null && !Array.isArray(value) && !isPlainObject(value)) {
    return isMemory(value) ? 'memory' : null;
  }
  return null;
}

/** Only the first three forms can be serialized (MD-41). */
export function isSerializableTextureRef(value: unknown): value is string | TextureKeyRef {
  const kind = classifyTextureRef(value, () => false);
  return kind === 'url' || kind === 'dataUrl' || kind === 'key';
}

/** Removes the query string and the fragment from a URL. */
export function stripUrlQuery(url: string): string {
  const cut = url.search(/[?#]/);
  return cut === -1 ? url : url.slice(0, cut);
}

/**
 * Tells whether two references point at the same texture (MD-42). URLs are compared without
 * their query string and fragment, because signed URLs differ on every request.
 */
export function isSameTextureRef(
  a: TextureRef | null | undefined,
  b: TextureRef | null | undefined,
  isMemory: MemoryImagePredicate = isMemoryImage,
): boolean {
  const kindA = classifyTextureRef(a, isMemory);
  const kindB = classifyTextureRef(b, isMemory);
  if (kindA === null || kindA !== kindB) return false;
  switch (kindA) {
    case 'url':
      return stripUrlQuery((a as string).trim()) === stripUrlQuery((b as string).trim());
    case 'dataUrl':
      return (a as string).trim() === (b as string).trim();
    case 'key':
      return (a as TextureKeyRef).key === (b as TextureKeyRef).key;
    case 'memory':
      return a === b;
  }
}

/** Accepted file types for mask images (MD-43). */
export function isAcceptedMaskFileType(mimeType: unknown, accepted: readonly string[] = MASK_FILE_TYPES): boolean {
  return typeof mimeType === 'string' && accepted.includes(mimeType.trim().toLowerCase());
}
