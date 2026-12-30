import { applyNeutralFactors, isTextureChannel } from './channels';
import { BASE_LAYER_ID, DEFAULT_TEXTURE_SUFFIX_MAP } from './constants';
import { normalizeRecord, type NormalizeOptions, type NormalizeResult } from './normalize';
import type { AbortSignalLike, TextureChannelName } from './types';
import { describeType, isFiniteNumber, isPlainObject, type Dict } from './util';

/** One entry of a material source listing. Extra fields are up to the host. */
export interface MaterialSourceEntry {
  key: string;
  [extra: string]: unknown;
}

/**
 * Host-provided access to material data from anywhere (MD-96). `get` may return a material
 * record or any format a registered adapter understands.
 */
export interface MaterialSource {
  get(key: string, signal?: AbortSignalLike): Promise<unknown>;
  list?(signal?: AbortSignalLike): Promise<readonly MaterialSourceEntry[]>;
}

/** Converts one foreign format into record-shaped data (MD-97). */
export interface MaterialAdapter {
  readonly name: string;
  canHandle(input: unknown): boolean;
  /** Returns record-shaped data; the registry normalizes it afterwards. */
  convert(input: unknown): unknown;
}

/** Thrown when no registered adapter accepts an input (MD-101). */
export class AdapterNotFoundError extends Error {
  constructor(
    readonly inputType: string,
    readonly adapterNames: readonly string[],
  ) {
    super(
      `No material adapter can handle input of type ${inputType}. Registered adapters: ` +
        (adapterNames.length > 0 ? adapterNames.join(', ') : '(none)') +
        '.',
    );
    this.name = 'AdapterNotFoundError';
  }
}

export class MaterialAdapterRegistry {
  private readonly adapters: MaterialAdapter[] = [];

  constructor(private readonly options: NormalizeOptions = {}) {}

  /** Registers an adapter and returns a function that removes it again. */
  register(adapter: MaterialAdapter): () => void {
    this.adapters.push(adapter);
    return () => {
      const index = this.adapters.indexOf(adapter);
      if (index !== -1) this.adapters.splice(index, 1);
    };
  }

  get adapterNames(): string[] {
    return this.adapters.map((adapter) => adapter.name);
  }

  /**
   * Converts a foreign input to a normalized record. Adapters are tried from the most recently
   * registered to the first (MD-97). Converted data counts as a new apply: it is normalized and
   * then given neutral factors (MD-100).
   *
   * @throws AdapterNotFoundError when no adapter accepts the input (MD-101).
   */
  convert(input: unknown): NormalizeResult {
    for (let index = this.adapters.length - 1; index >= 0; index--) {
      const adapter = this.adapters[index] as MaterialAdapter;
      if (!adapter.canHandle(input)) continue;
      const normalized = normalizeRecord(adapter.convert(input), this.options);
      const { record } = applyNeutralFactors(normalized.record, this.options.isMemoryImage);
      return { record, fixes: normalized.fixes };
    }
    throw new AdapterNotFoundError(describeType(input), this.adapterNames);
  }
}

function isObject(value: unknown): value is Dict {
  return typeof value === 'object' && value !== null;
}

function colorHex(color: unknown): string | undefined {
  if (!isObject(color)) return undefined;
  const getHexString = color['getHexString'];
  return typeof getHexString === 'function' ? `#${String(getHexString.call(color))}` : undefined;
}

function textureImage(texture: unknown): unknown {
  return isObject(texture) && isObject(texture['image']) ? texture['image'] : undefined;
}

export interface ThreeMaterialAdapterOptions {
  /** Centimeters per model unit; converts the displacement scale to centimeters. Defaults to 1. */
  unitCm?: number;
}

/**
 * Adapter for three.js standard and physical materials (MD-98), so that materials shipped inside
 * a model file enter the same editing flow. Materials are recognized structurally; this module
 * does not import three.js. Each texture slot's image becomes an in-memory texture reference.
 */
export function createThreeMaterialAdapter(options: ThreeMaterialAdapterOptions = {}): MaterialAdapter {
  const unitCm = isFiniteNumber(options.unitCm) && options.unitCm > 0 ? options.unitCm : 1;
  return {
    name: 'three-material',
    canHandle: (input) =>
      isObject(input) && (input['isMeshStandardMaterial'] === true || input['isMeshPhysicalMaterial'] === true),
    convert(input) {
      const material = input as Dict;
      const channels: Dict = {};
      const scalar = (name: string, value: unknown, texture?: unknown): void => {
        if (!isFiniteNumber(value) && texture === undefined) return;
        const channel: Dict = {};
        if (isFiniteNumber(value)) channel['value'] = value;
        if (texture !== undefined) channel['texture'] = texture;
        channels[name] = channel;
      };

      const baseColor: Dict = { color: colorHex(material['color']) };
      const map = textureImage(material['map']);
      if (map !== undefined) baseColor['texture'] = map;
      channels['baseColor'] = baseColor;

      scalar('roughness', material['roughness'], textureImage(material['roughnessMap']));
      scalar('metalness', material['metalness'], textureImage(material['metalnessMap']));
      scalar('opacity', material['opacity'], textureImage(material['alphaMap']));

      // These scalars only act through their texture, so they are read only when it exists.
      const normalMap = textureImage(material['normalMap']);
      if (normalMap !== undefined) {
        const scale = material['normalScale'];
        scalar('normal', isObject(scale) ? scale['x'] : undefined, normalMap);
      }
      const aoMap = textureImage(material['aoMap']);
      if (aoMap !== undefined) scalar('occlusion', material['aoMapIntensity'], aoMap);
      const displacementMap = textureImage(material['displacementMap']);
      if (displacementMap !== undefined) {
        const scale = material['displacementScale'];
        scalar('height', isFiniteNumber(scale) ? scale * unitCm : undefined, displacementMap);
      }

      if (material['isMeshPhysicalMaterial'] === true) {
        scalar('transmission', material['transmission'], textureImage(material['transmissionMap']));
        scalar('ior', material['ior']);
        if (isFiniteNumber(material['sheen'])) {
          channels['sheen'] = { value: material['sheen'], color: colorHex(material['sheenColor']) };
        }
        scalar('sheenRoughness', material['sheenRoughness']);
        scalar('clearcoat', material['clearcoat']);
        scalar('clearcoatRoughness', material['clearcoatRoughness']);
        scalar('anisotropy', material['anisotropy']);
        const rotation = material['anisotropyRotation'];
        if (isFiniteNumber(rotation)) {
          // Radians to turns, inside 0..1.
          const turns = rotation / (2 * Math.PI);
          scalar('anisotropyRotation', turns - Math.floor(turns));
        }
      }

      const layer: Dict = { id: BASE_LAYER_ID, channels };
      const name = material['name'];
      if (typeof name === 'string' && name.length > 0) layer['label'] = name;
      return { layers: [layer] };
    },
  };
}

const SUFFIX_SEPARATORS = new Set(['_', '-', '.', ' ']);

/**
 * Finds the texture channel a file name stands for (MD-99). The extension is ignored and letter
 * case does not matter. A suffix must end the name and follow a separator (`_`, `-`, `.` or a
 * space), or be the whole name. The longest matching suffix wins.
 */
export function matchTextureSuffix(
  fileName: string,
  suffixMap: Readonly<Record<string, readonly string[]>> = DEFAULT_TEXTURE_SUFFIX_MAP,
): TextureChannelName | null {
  const base = fileName.replace(/^.*[\\/]/, '');
  const dot = base.lastIndexOf('.');
  const stem = (dot > 0 ? base.slice(0, dot) : base).toLowerCase();
  let best: TextureChannelName | null = null;
  let bestLength = 0;
  for (const channel of Object.keys(suffixMap)) {
    if (!isTextureChannel(channel)) continue;
    for (const raw of suffixMap[channel] as readonly string[]) {
      const suffix = raw.toLowerCase();
      if (suffix.length <= bestLength || !stem.endsWith(suffix)) continue;
      const before = stem.length - suffix.length;
      if (before === 0 || SUFFIX_SEPARATORS.has(stem[before - 1] as string)) {
        best = channel;
        bestLength = suffix.length;
      }
    }
  }
  return best;
}

export interface ImageSetAdapterOptions {
  /** Replaces the built-in suffix table. */
  suffixMap?: Readonly<Record<string, readonly string[]>>;
}

function imageName(item: unknown): string | null {
  return isObject(item) && typeof item['name'] === 'string' ? item['name'] : null;
}

/**
 * Adapter for a set of image files (MD-99). Each item is either a named in-memory image such as a
 * File, or a `{ name, texture }` pair. Files whose name matches no suffix are left out, and the
 * first file wins when two match the same channel.
 */
export function createImageSetAdapter(options: ImageSetAdapterOptions = {}): MaterialAdapter {
  const suffixMap = options.suffixMap ?? DEFAULT_TEXTURE_SUFFIX_MAP;
  return {
    name: 'image-set',
    canHandle: (input) =>
      Array.isArray(input) && input.length > 0 && input.every((item) => imageName(item) !== null),
    convert(input) {
      const channels: Dict = {};
      for (const item of input as readonly unknown[]) {
        const channel = matchTextureSuffix(imageName(item) as string, suffixMap);
        if (channel === null || channels[channel] !== undefined) continue;
        channels[channel] = { texture: isPlainObject(item) && 'texture' in item ? item['texture'] : item };
      }
      return { layers: [{ id: BASE_LAYER_ID, channels }] };
    },
  };
}

export interface DefaultAdapterRegistryOptions extends NormalizeOptions {
  three?: ThreeMaterialAdapterOptions;
  imageSet?: ImageSetAdapterOptions;
}

/** A registry with the two built-in adapters registered. */
export function createDefaultAdapterRegistry(options: DefaultAdapterRegistryOptions = {}): MaterialAdapterRegistry {
  const { three, imageSet, ...normalizeOptions } = options;
  const registry = new MaterialAdapterRegistry(normalizeOptions);
  registry.register(createThreeMaterialAdapter(three));
  registry.register(createImageSetAdapter(imageSet));
  return registry;
}
