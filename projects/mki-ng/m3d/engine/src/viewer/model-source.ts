import type { Object3D } from 'three';
import type { PartMetadata } from '@mki-ng/m3d/data';

/** The raw forms a model can arrive in (VW-365). */
export type ModelInput = string | Blob | ArrayBuffer | Uint8Array | Object3D;

/** A model input together with what the host knows about it. */
export interface ModelDescriptor {
  src: ModelInput;
  /** Explicit format; when given the format is not inferred from anything else. */
  format?: string;
  /** Name used to infer the format when `src` carries none. */
  fileName?: string;
  /** Centimeters per model unit declared by the source. */
  unitCm?: number;
  /** Part metadata by part key. */
  parts?: Readonly<Record<string, PartMetadata>>;
}

export type ModelSource = ModelInput | ModelDescriptor;

export type ModelLoadErrorKind = 'unsupported-format' | 'download' | 'parse';

/** Why a model failed to load (VW-369). */
export class ModelLoadError extends Error {
  constructor(
    readonly kind: ModelLoadErrorKind,
    message: string,
    readonly originalError?: unknown,
  ) {
    super(message);
    this.name = 'ModelLoadError';
  }
}

export function isObject3D(value: unknown): value is Object3D {
  return typeof value === 'object' && value !== null && (value as { isObject3D?: unknown }).isObject3D === true;
}

function isModelInput(value: unknown): value is ModelInput {
  return (
    typeof value === 'string' ||
    value instanceof Blob ||
    value instanceof ArrayBuffer ||
    value instanceof Uint8Array ||
    isObject3D(value)
  );
}

export function toModelDescriptor(source: ModelSource): ModelDescriptor {
  return isModelInput(source) ? { src: source } : source;
}

export function isAbortError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'AbortError';
}

export interface DownloadProgress {
  loaded: number;
  /** `null` when the server does not announce a length. */
  total: number | null;
}

export interface ModelBytes {
  data: ArrayBuffer;
  /** File name or URL, for format detection. */
  name: string | null;
  basePath: string;
}

function urlBasePath(url: string): string {
  const path = url.split(/[?#]/, 1)[0] as string;
  const slash = path.lastIndexOf('/');
  return slash === -1 ? '' : path.slice(0, slash + 1);
}

async function download(
  url: string,
  signal: AbortSignal,
  onProgress: (progress: DownloadProgress) => void,
  fetchFn: typeof fetch,
): Promise<ArrayBuffer> {
  const response = await fetchFn(url, { signal });
  if (!response.ok) throw new Error(`Request failed with status ${response.status}`);
  const header = Number(response.headers.get('content-length'));
  const total = Number.isFinite(header) && header > 0 ? header : null;
  if (!response.body) return response.arrayBuffer();

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.byteLength;
    onProgress({ loaded, total });
  }
  const bytes = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes.buffer;
}

/**
 * Gets the file content of a model source. A URL is downloaded here rather than by a loader, so
 * the download can be aborted and reports progress (VW-368).
 *
 * @throws ModelLoadError of kind `download` when the content cannot be read.
 */
export async function acquireModelBytes(
  descriptor: ModelDescriptor,
  signal: AbortSignal,
  onProgress: (progress: DownloadProgress) => void,
  fetchFn: typeof fetch = fetch,
): Promise<ModelBytes> {
  const { src } = descriptor;
  try {
    if (typeof src === 'string') {
      const data = await download(src, signal, onProgress, fetchFn);
      return { data, name: descriptor.fileName ?? src, basePath: urlBasePath(src) };
    }
    if (src instanceof Blob) {
      const name = descriptor.fileName ?? (src instanceof File ? src.name : null);
      return { data: await src.arrayBuffer(), name, basePath: '' };
    }
    if (src instanceof Uint8Array) {
      const copy = src.buffer.slice(src.byteOffset, src.byteOffset + src.byteLength) as ArrayBuffer;
      return { data: copy, name: descriptor.fileName ?? null, basePath: '' };
    }
    if (src instanceof ArrayBuffer) return { data: src, name: descriptor.fileName ?? null, basePath: '' };
  } catch (error) {
    if (isAbortError(error)) throw error;
    throw new ModelLoadError('download', 'The model could not be downloaded.', error);
  }
  throw new ModelLoadError('unsupported-format', 'The model source is not a URL, file, buffer or 3D object.');
}

/** Load progress as a whole percentage, or `null` when the total is unknown (VW-77). */
export function progressPercent(progress: DownloadProgress): number | null {
  if (progress.total === null || progress.total <= 0) return null;
  return Math.min(100, Math.round((progress.loaded / progress.total) * 100));
}
