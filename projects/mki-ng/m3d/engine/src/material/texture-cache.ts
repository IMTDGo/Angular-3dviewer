import { LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, Texture, TextureLoader } from 'three';
import { classifyTextureRef, type TextureKeyRef, type TextureRef } from '@mki-ng/m3d/data';
import { consoleDiagnostics, type DiagnosticSink } from './material-config';

/**
 * `userData` field of a texture that came out of the cache: the cache key of its image. It is a
 * string, because three.js copies `userData` through JSON when it clones a texture (MA-105).
 */
export const TEXTURE_SOURCE_FIELD = 'm3dTextureSource';

/** An image three.js can draw from. */
export type TextureImage = HTMLImageElement | HTMLCanvasElement | ImageBitmap | OffscreenCanvas;

/** What a reference can resolve to: an image, a file, or a URL to download. */
export type ResolvedTexture = TextureImage | Blob | string;

/** A texture given as a function that produces it when it is first needed (MA-07). */
export type TextureResolver = () => Promise<ResolvedTexture> | ResolvedTexture;

/** Everything the engine accepts where a record names a texture. */
export type EngineTextureRef = TextureRef | TextureResolver;

/** Turns the references the engine cannot load on its own, the ones with a `key`, into images. */
export interface TextureSource {
  resolve(ref: TextureKeyRef): Promise<ResolvedTexture> | ResolvedTexture;
  /** True when what `resolve` returns stops working after a while, as a signed URL does. */
  readonly expires?: boolean;
}

export interface TextureCacheOptions {
  source?: TextureSource | null;
  /** Cross-origin mode of downloads. Pixels of an image loaded without one cannot be read (MA-09). */
  crossOrigin?: string;
  /** Anisotropic filtering of shared textures; `null` uses what the renderer reports. */
  maxAnisotropy?: number | null;
  /** Gives a reference a cache key of the host's choosing. */
  textureKey?: (ref: EngineTextureRef) => string | null | undefined;
  /** Downloads a URL. Replaces the built-in loader, for example in tests. */
  loadUrl?: (url: string, crossOrigin: string) => Promise<Texture>;
  log?: DiagnosticSink;
}

interface Entry {
  texture: Texture;
  count: number;
}

const memoryKeys = new WeakMap<object, string>();
let memoryKeyCount = 0;

/** A string that stands for the identity of an object. */
function memoryKey(value: object): string {
  let key = memoryKeys.get(value);
  if (key === undefined) {
    key = `mem:${++memoryKeyCount}`;
    memoryKeys.set(value, key);
  }
  return key;
}

function isResolver(ref: unknown): ref is TextureResolver {
  return typeof ref === 'function';
}

/** Whether a value can name a texture: one of the reference forms, or a resolver function. */
export function isEngineTextureRef(value: unknown): value is EngineTextureRef {
  return isResolver(value) || classifyTextureRef(value) !== null;
}

/** Short text that says which texture a reference is, for messages. */
export function describeTextureRef(ref: unknown): string {
  if (isResolver(ref)) return '[function]';
  switch (classifyTextureRef(ref)) {
    case 'url':
      return ref as string;
    case 'dataUrl': {
      const text = ref as string;
      const comma = text.indexOf(',');
      return `${text.slice(0, comma === -1 ? 24 : Math.min(comma, 48))},… (${text.length} characters)`;
    }
    case 'key':
      return `key:${(ref as TextureKeyRef).key}`;
    case 'memory':
      return `[${Object.prototype.toString.call(ref).slice(8, -1)}]`;
    default:
      return '[not a texture reference]';
  }
}

async function defaultLoadUrl(url: string, crossOrigin: string): Promise<Texture> {
  const loader = new TextureLoader();
  loader.setCrossOrigin(crossOrigin);
  try {
    // The URL goes to the loader exactly as it was given: a signed URL breaks when one character
    // changes (MA-10).
    return await loader.loadAsync(url);
  } catch (cause) {
    // An image that fails reports a bare event, which says nothing when it is printed.
    if (cause instanceof Error) throw cause;
    throw new Error('The image could not be downloaded or decoded.', { cause });
  }
}

function isBlob(value: unknown): value is Blob {
  return typeof Blob !== 'undefined' && value instanceof Blob;
}

function isImageBitmap(value: unknown): value is ImageBitmap {
  return typeof ImageBitmap !== 'undefined' && value instanceof ImageBitmap;
}

function isImageElement(value: unknown): value is HTMLImageElement {
  return typeof HTMLImageElement !== 'undefined' && value instanceof HTMLImageElement;
}

/**
 * One shared texture per image, with a count of who uses it (MA-178). Materials never get the
 * shared texture itself, only clones, so every `acquire` and `retain` must be paired with exactly
 * one `release` (MA-399).
 */
export class TextureCache {
  private readonly entries = new Map<string, Entry>();
  private readonly pending = new Map<string, Promise<Texture>>();
  private readonly source: TextureSource | null;
  private readonly crossOrigin: string;
  private readonly configuredAnisotropy: number | null;
  private readonly textureKey: TextureCacheOptions['textureKey'];
  private readonly loadUrl: (url: string, crossOrigin: string) => Promise<Texture>;
  private readonly log: DiagnosticSink;
  /** What the renderer reports; `null` until it has (MA-98). */
  private rendererAnisotropy: number | null = null;

  constructor(options: TextureCacheOptions = {}) {
    this.source = options.source ?? null;
    this.crossOrigin = options.crossOrigin ?? 'anonymous';
    this.configuredAnisotropy = options.maxAnisotropy ?? null;
    this.textureKey = options.textureKey;
    this.loadUrl = options.loadUrl ?? defaultLoadUrl;
    this.log = options.log ?? consoleDiagnostics;
  }

  /** Number of shared textures (MA-189). */
  get size(): number {
    return this.entries.size;
  }

  /** The renderer's maximum anisotropy. Textures loaded from now on use it (MA-99). */
  setMaxAnisotropy(value: number): void {
    this.rendererAnisotropy = Number.isFinite(value) && value >= 1 ? value : 1;
  }

  /** Anisotropic filtering of the next shared texture. */
  get anisotropy(): number {
    if (this.rendererAnisotropy === null) return 1;
    return Math.max(1, Math.min(this.configuredAnisotropy ?? this.rendererAnisotropy, this.rendererAnisotropy));
  }

  /**
   * Cache key of a reference, or `null` when it is not one. A key never depends on what the
   * reference resolves to, so a signed URL that changes over time keeps its entry (MA-192).
   */
  keyOf(ref: unknown): string | null {
    if (!isEngineTextureRef(ref)) return null;
    const explicit = this.textureKey?.(ref);
    if (typeof explicit === 'string' && explicit.length > 0) return `id:${explicit}`;
    if (isResolver(ref)) return memoryKey(ref);
    switch (classifyTextureRef(ref)) {
      case 'url':
      case 'dataUrl':
        return `url:${ref as string}`;
      case 'key':
        return `key:${(ref as TextureKeyRef).key}`;
      default:
        return memoryKey(ref as object);
    }
  }

  has(key: string): boolean {
    return this.entries.has(key);
  }

  /** The shared texture of a key, without counting a new user. */
  peek(key: string): Texture | null {
    return this.entries.get(key)?.texture ?? null;
  }

  /** How many users a key has; 0 when it is not cached (MA-189). */
  refCount(key: string): number {
    return this.entries.get(key)?.count ?? 0;
  }

  /**
   * The shared texture of a reference, counted as one more user. The image is loaded once however
   * many requests arrive while it loads (MA-181). A failed load is not remembered (MA-183).
   */
  async acquire(ref: EngineTextureRef): Promise<Texture> {
    const key = this.keyOf(ref);
    if (key === null) throw new Error('Not a texture reference.');
    const cached = this.entries.get(key);
    if (cached) {
      cached.count += 1;
      return cached.texture;
    }
    let load = this.pending.get(key);
    if (!load) {
      load = this.load(ref, key).then(
        (texture) => {
          // Listed before anyone continues, so a request that arrives in between finds it.
          this.entries.set(key, { texture, count: 0 });
          this.pending.delete(key);
          return texture;
        },
        (error: unknown) => {
          this.pending.delete(key);
          throw error;
        },
      );
      this.pending.set(key, load);
    }
    const texture = await load;
    const entry = this.entries.get(key);
    // The entry is gone when earlier users already gave the texture back (MA-182).
    if (entry) entry.count += 1;
    else this.entries.set(key, { texture, count: 1 });
    return texture;
  }

  /** Counts one more user of a texture that is already cached (MA-185). */
  retain(key: string): boolean {
    const entry = this.entries.get(key);
    if (!entry) {
      this.log({ level: 'warn', code: 'texture-retain-missing', message: 'Cannot retain a texture that is not cached', source: key });
      return false;
    }
    entry.count += 1;
    return true;
  }

  /** Gives one use back. The last one frees the shared texture (MA-186). Unknown keys are ignored (MA-187). */
  release(key: string): void {
    const entry = this.entries.get(key);
    if (!entry) return;
    entry.count -= 1;
    if (entry.count <= 0) {
      entry.texture.dispose();
      this.entries.delete(key);
    }
  }

  /** Frees every shared texture (MA-188). */
  clear(): void {
    for (const entry of this.entries.values()) entry.texture.dispose();
    this.entries.clear();
  }

  private async load(ref: EngineTextureRef, key: string): Promise<Texture> {
    let texture: Texture;
    try {
      texture = await this.toTexture(await this.resolve(ref));
    } catch (error) {
      // A reference that expires gets one fresh resolution before the load counts as failed (MA-191).
      if (this.source?.expires !== true || classifyTextureRef(ref) !== 'key') throw error;
      texture = await this.toTexture(await this.resolve(ref));
    }
    texture.wrapS = texture.wrapT = RepeatWrapping;
    texture.minFilter = LinearMipmapLinearFilter;
    texture.magFilter = LinearFilter;
    texture.generateMipmaps = true;
    texture.anisotropy = this.anisotropy;
    texture.userData[TEXTURE_SOURCE_FIELD] = key;
    texture.needsUpdate = true;
    return texture;
  }

  private async resolve(ref: EngineTextureRef): Promise<ResolvedTexture> {
    if (isResolver(ref)) return ref();
    if (classifyTextureRef(ref) === 'key') {
      if (!this.source) throw new Error('A texture reference with a key needs a texture source.');
      return this.source.resolve(ref as TextureKeyRef);
    }
    return ref as ResolvedTexture;
  }

  private async toTexture(value: ResolvedTexture): Promise<Texture> {
    if (typeof value === 'string') return this.loadUrl(value, this.crossOrigin);
    if (isBlob(value)) {
      const url = URL.createObjectURL(value);
      try {
        return await this.loadUrl(url, this.crossOrigin);
      } finally {
        URL.revokeObjectURL(url);
      }
    }
    if (isImageBitmap(value)) {
      // A bitmap ignores the vertical flip other images get, so it is drawn to a canvas first.
      const canvas = document.createElement('canvas');
      canvas.width = value.width;
      canvas.height = value.height;
      canvas.getContext('2d')?.drawImage(value, 0, 0);
      return new Texture(canvas);
    }
    if (isImageElement(value) && !value.complete) await value.decode();
    if (value === null || typeof value !== 'object') throw new Error('The texture reference did not resolve to an image.');
    return new Texture(value);
  }
}
