import type { Object3D } from 'three';

export interface ModelLoadContext {
  /** Folder of the model URL, used to resolve external resources. Empty when there is none. */
  basePath: string;
  signal?: AbortSignal;
}

export type ModelLoadFn = (data: ArrayBuffer, context: ModelLoadContext) => Promise<Object3D>;

export interface ModelLoaderOptions {
  /** Centimeters per model unit assumed for this format when nothing else says so (VW-354). */
  unitCm?: number;
}

export interface ModelLoaderEntry extends ModelLoaderOptions {
  load: ModelLoadFn;
}

function normalizeFormat(format: string): string {
  return format.toLowerCase().replace(/^\./, '');
}

/** Maps a format name (a lowercase file extension) to the function that parses it (VW-374). */
export class ModelLoaderRegistry {
  private readonly entries = new Map<string, ModelLoaderEntry>();

  /** Registers or replaces a loader. Returns a function that removes this registration. */
  register(format: string, load: ModelLoadFn, options: ModelLoaderOptions = {}): () => void {
    const key = normalizeFormat(format);
    const entry: ModelLoaderEntry = { load, ...options };
    this.entries.set(key, entry);
    return () => {
      if (this.entries.get(key) === entry) this.entries.delete(key);
    };
  }

  has(format: string): boolean {
    return this.entries.has(normalizeFormat(format));
  }

  get(format: string): ModelLoaderEntry | undefined {
    return this.entries.get(normalizeFormat(format));
  }

  get formats(): string[] {
    return [...this.entries.keys()];
  }
}

// The built-in loaders import their three.js module on first use, so an unused format adds
// nothing to the initial download (VW-374). No decoder extension is configured (VW-97).

const loadGltf: ModelLoadFn = async (data, { basePath }) => {
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const gltf = await new GLTFLoader().parseAsync(data, basePath);
  return gltf.scene;
};

const loadFbx: ModelLoadFn = async (data, { basePath }) => {
  const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js');
  return new FBXLoader().parse(data, basePath);
};

const loadObj: ModelLoadFn = async (data) => {
  const { OBJLoader } = await import('three/addons/loaders/OBJLoader.js');
  return new OBJLoader().parse(new TextDecoder().decode(data));
};

/** A registry holding the four built-in formats (VW-74). glTF is in meters, the others in centimeters. */
export function createDefaultModelLoaders(): ModelLoaderRegistry {
  const registry = new ModelLoaderRegistry();
  registry.register('gltf', loadGltf, { unitCm: 100 });
  registry.register('glb', loadGltf, { unitCm: 100 });
  registry.register('fbx', loadFbx, { unitCm: 1 });
  registry.register('obj', loadObj, { unitCm: 1 });
  return registry;
}

function positive(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

/**
 * Centimeters per model unit for one load (VW-353): the value given for this load, then the value
 * declared by the model source, then the format default. Invalid values are skipped.
 */
export function resolveUnitCm(
  perLoad: unknown,
  declared: unknown,
  format: string | null,
  formatUnitCm: Readonly<Record<string, number>> = {},
  registry?: ModelLoaderRegistry,
): number {
  const key = format === null ? null : normalizeFormat(format);
  return (
    positive(perLoad) ??
    positive(declared) ??
    (key === null ? null : positive(formatUnitCm[key]) ?? positive(registry?.get(key)?.unitCm)) ??
    1
  );
}
