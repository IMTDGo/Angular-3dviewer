import { isChannelName, isTextureChannel, missingChannelValue } from './channels';
import { normalizeHexColor } from './color';
import {
  BASE_LAYER_ID,
  BLEND_WIDTH_MAX,
  DEFAULT_COLOR,
  DEFAULT_GRAYSCALE_TINT,
  DEFAULT_LAYER_MIX,
  DEFAULT_MAX_LAYERS,
  DEFAULT_REPEAT_MAX,
  DEFAULT_SEAMLESS_METHOD,
  LAYER_ID_PREFIX,
  RECORD_VERSION,
  REPEAT_MAX_LIMIT,
  REPEAT_MIN,
  SCALAR_CHANNEL_SPECS,
} from './constants';
import { classifyTextureRef, isMemoryImage, type MemoryImagePredicate } from './texture-ref';
import type {
  ChannelName,
  ChannelSet,
  MaterialLayer,
  MaterialRecord,
  SeamlessSettings,
  TileSize,
  UvSettings,
} from './types';
import { computeRepeatMax, wrapOffset, wrapRotation } from './uv';
import {
  clamp,
  cloneValue,
  copyUnknownFields,
  describeType,
  isFiniteNumber,
  isPlainObject,
  roundHalfUp,
  type Dict,
} from './util';

export interface NormalizeOptions {
  maxLayers?: number;
  defaultLayerMix?: number;
  defaultGrayscaleTint?: boolean;
  repeatMin?: number;
  defaultRepeatMax?: number;
  repeatMaxLimit?: number;
  /** Recognizes in-memory image objects used as texture references. */
  isMemoryImage?: MemoryImagePredicate;
}

export type NormalizationFixKind = 'defaulted' | 'clamped' | 'wrapped' | 'replaced' | 'dropped' | 'moved';

/** One correction made by normalization (MD-95). */
export interface NormalizationFix {
  /** Location in the output record, for example `layers[1].uv.repeatX`. */
  path: string;
  kind: NormalizationFixKind;
  from?: unknown;
  to?: unknown;
  note?: string;
}

export interface NormalizeResult {
  record: MaterialRecord;
  fixes: NormalizationFix[];
}

/** Thrown for a record written by a newer structure version (MD-122). */
export class RecordVersionError extends Error {
  constructor(
    readonly recordVersion: number,
    readonly supportedVersion: number,
  ) {
    super(
      `Material record has structure version ${recordVersion}, but this package supports up to version ${supportedVersion}.`,
    );
    this.name = 'RecordVersionError';
  }
}

/** Upgrades a record from one structure version to the next. */
export type RecordMigration = (input: Dict) => Dict;

/** Migration steps keyed by the version they upgrade from. Version 1 is the first version. */
const MIGRATIONS: Readonly<Record<number, RecordMigration>> = {};

/** Runs the migration steps one version at a time (MD-121). */
export function migrateRecord(
  input: Dict,
  fromVersion: number,
  toVersion: number,
  steps: Readonly<Record<number, RecordMigration>>,
): Dict {
  let current = input;
  for (let version = fromVersion; version < toVersion; version++) {
    const step = steps[version];
    if (step === undefined) throw new Error(`No migration from material record version ${version}.`);
    current = step(current);
  }
  return current;
}

interface Context {
  fixes: NormalizationFix[];
  maxLayers: number;
  defaultLayerMix: number;
  defaultGrayscaleTint: boolean;
  repeatMin: number;
  defaultRepeatMax: number;
  repeatMaxLimit: number;
  isMemoryImage: MemoryImagePredicate;
  fix(path: string, kind: NormalizationFixKind, from: unknown, to: unknown, note?: string): void;
}

function createContext(options: NormalizeOptions): Context {
  const fixes: NormalizationFix[] = [];
  return {
    fixes,
    maxLayers: Math.max(1, Math.floor(options.maxLayers ?? DEFAULT_MAX_LAYERS)),
    defaultLayerMix: options.defaultLayerMix ?? DEFAULT_LAYER_MIX,
    defaultGrayscaleTint: options.defaultGrayscaleTint ?? DEFAULT_GRAYSCALE_TINT,
    repeatMin: options.repeatMin ?? REPEAT_MIN,
    defaultRepeatMax: options.defaultRepeatMax ?? DEFAULT_REPEAT_MAX,
    repeatMaxLimit: options.repeatMaxLimit ?? REPEAT_MAX_LIMIT,
    isMemoryImage: options.isMemoryImage ?? isMemoryImage,
    fix(path, kind, from, to, note) {
      const entry: NormalizationFix = { path, kind, from, to };
      if (note !== undefined) entry.note = note;
      fixes.push(entry);
    },
  };
}

const RECORD_KEYS: ReadonlySet<string> = new Set(['version', 'layers', 'partKey']);
/** Layer fields that may sit on the record itself when the input has no layer array (MD-88). */
const SINGLE_LAYER_KEYS = ['channels', 'uv', 'tileSize', 'seamless', 'sourceId', 'grayscaleTint', 'label'] as const;
const LAYER_KEYS: ReadonlySet<string> = new Set([
  'id',
  'sourceId',
  'label',
  'channels',
  'grayscaleTint',
  'seamless',
  'uv',
  'tileSize',
  'mix',
  'mask',
]);
const UV_KEYS: ReadonlySet<string> = new Set(['offsetX', 'offsetY', 'repeatX', 'repeatY', 'repeatMax', 'rotation']);
const SEAMLESS_KEYS: ReadonlySet<string> = new Set(['method', 'blendWidth', 'applied', 'autoFilled']);
const TILE_SIZE_KEYS: ReadonlySet<string> = new Set(['x', 'y']);
const LAYER_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/** A layer id may hold letters, digits, underscores and hyphens, 1 to 64 characters (MD-10). */
export function isValidLayerId(id: unknown): id is string {
  return typeof id === 'string' && LAYER_ID_PATTERN.test(id);
}

/**
 * Converts material data from any source into a complete record (MD-86, MD-87). The input is not
 * modified (MD-94) and normalizing a normalized record changes nothing (MD-93). Fields this
 * package does not know are kept as they are at every level (MD-05).
 *
 * Restoring a saved record is this function alone: stored values, including 0, are never
 * replaced (MD-36, MD-108).
 *
 * @throws RecordVersionError when the record comes from a newer structure version (MD-122).
 */
export function normalizeRecord(input: unknown, options: NormalizeOptions = {}): NormalizeResult {
  const ctx = createContext(options);
  let source: Dict;
  if (isPlainObject(input)) {
    source = input;
  } else {
    source = {};
    ctx.fix('', 'replaced', describeType(input), 'object', 'input is not an object');
  }

  const rawVersion = source['version'];
  let version: number;
  if (typeof rawVersion === 'number' && Number.isInteger(rawVersion) && rawVersion >= 1) {
    version = rawVersion;
  } else {
    version = 1;
    ctx.fix('version', rawVersion === undefined ? 'defaulted' : 'replaced', rawVersion, 1);
  }
  if (version > RECORD_VERSION) throw new RecordVersionError(version, RECORD_VERSION);
  if (version < RECORD_VERSION) source = migrateRecord(source, version, RECORD_VERSION, MIGRATIONS);

  const record: Dict = { version: RECORD_VERSION };
  const consumed = new Set(RECORD_KEYS);
  let rawLayers: readonly unknown[];
  const sourceLayers = source['layers'];
  if (Array.isArray(sourceLayers)) {
    rawLayers = sourceLayers;
  } else {
    // No layer array: the whole input is one layer (MD-88). Moved fields leave the record (MD-92).
    if (sourceLayers !== undefined) {
      ctx.fix('layers', 'dropped', describeType(sourceLayers), undefined, 'layers is not an array');
    }
    const layer: Dict = {};
    for (const key of SINGLE_LAYER_KEYS) {
      consumed.add(key);
      if (source[key] !== undefined) {
        layer[key] = source[key];
        ctx.fix(key, 'moved', undefined, `layers[0].${key}`);
      }
    }
    rawLayers = [layer];
  }

  if (source['partKey'] !== undefined) {
    ctx.fix('partKey', 'dropped', source['partKey'], undefined, 'a record does not store its part assignment');
  }
  copyUnknownFields(source, consumed, record);

  let layers: Dict[] = [];
  rawLayers.forEach((item, index) => {
    if (isPlainObject(item)) layers.push(item);
    else ctx.fix(`layers[${index}]`, 'dropped', describeType(item), undefined, 'layer is not an object');
  });
  if (layers.length > ctx.maxLayers) {
    for (const dropped of layers.slice(ctx.maxLayers)) {
      ctx.fix('layers', 'dropped', dropped['id'], undefined, 'exceeds the layer limit');
    }
    layers = layers.slice(0, ctx.maxLayers);
  }
  if (layers.length === 0) {
    layers = [{}];
    ctx.fix('layers', 'defaulted', undefined, 'one default base layer');
  }

  const ids = assignLayerIds(layers, ctx);
  record['layers'] = layers.map((layer, index) => normalizeLayer(layer, index, ids[index] as string, ctx));
  return { record: record as MaterialRecord, fixes: ctx.fixes };
}

/**
 * Keeps every valid id on its first use and generates the rest (MD-91, MD-123). Two passes, so a
 * generated id never collides with an id kept further down the list.
 */
function assignLayerIds(layers: readonly Dict[], ctx: Context): string[] {
  const used = new Set<string>();
  const kept = layers.map((layer) => {
    const id = layer['id'];
    if (!isValidLayerId(id) || used.has(id)) return false;
    used.add(id);
    return true;
  });
  return layers.map((layer, index) => {
    const raw = layer['id'];
    if (kept[index]) return raw as string;
    let id: string;
    if (index === 0 && !used.has(BASE_LAYER_ID)) {
      id = BASE_LAYER_ID;
    } else {
      let n = 1;
      while (used.has(`${LAYER_ID_PREFIX}${n}`)) n++;
      id = `${LAYER_ID_PREFIX}${n}`;
    }
    used.add(id);
    ctx.fix(`layers[${index}].id`, raw === undefined ? 'defaulted' : 'replaced', raw, id);
    return id;
  });
}

function normalizeLayer(raw: Dict, index: number, id: string, ctx: Context): MaterialLayer {
  const path = `layers[${index}]`;
  const layer: Dict = {};
  copyUnknownFields(raw, LAYER_KEYS, layer);
  layer['id'] = id;

  const sourceId = raw['sourceId'];
  if (typeof sourceId === 'string') {
    layer['sourceId'] = sourceId;
  } else {
    layer['sourceId'] = '';
    ctx.fix(`${path}.sourceId`, sourceId === undefined ? 'defaulted' : 'replaced', sourceId, '');
  }

  const label = raw['label'];
  if (typeof label === 'string') layer['label'] = label;
  else if (label !== undefined) ctx.fix(`${path}.label`, 'dropped', label, undefined, 'label is not a string');

  layer['channels'] = normalizeChannels(raw['channels'], `${path}.channels`, ctx);

  const tint = raw['grayscaleTint'];
  if (typeof tint === 'boolean') {
    layer['grayscaleTint'] = tint;
  } else {
    layer['grayscaleTint'] = ctx.defaultGrayscaleTint;
    ctx.fix(`${path}.grayscaleTint`, tint === undefined ? 'defaulted' : 'replaced', tint, ctx.defaultGrayscaleTint);
  }

  layer['seamless'] = normalizeSeamless(raw['seamless'], `${path}.seamless`, ctx);
  layer['uv'] = normalizeUv(raw['uv'], `${path}.uv`, ctx);
  layer['tileSize'] = normalizeTileSize(raw['tileSize'], `${path}.tileSize`, ctx);

  const mix = raw['mix'];
  const mask = raw['mask'];
  if (index === 0) {
    // The base layer has nothing below it: no mix (MD-18) and no mask (MD-20).
    if (mix !== undefined) ctx.fix(`${path}.mix`, 'dropped', mix, undefined, 'the base layer has no mix');
    if (mask !== undefined && mask !== null) {
      ctx.fix(`${path}.mask`, 'dropped', describeType(mask), undefined, 'the base layer has no mask');
    }
  } else {
    if (isFiniteNumber(mix)) {
      const clamped = clamp(mix, 0, 1);
      if (clamped !== mix) ctx.fix(`${path}.mix`, 'clamped', mix, clamped);
      layer['mix'] = clamped;
    } else {
      layer['mix'] = ctx.defaultLayerMix;
      ctx.fix(`${path}.mix`, mix === undefined ? 'defaulted' : 'replaced', mix, ctx.defaultLayerMix);
    }
    if (mask === undefined || mask === null) {
      layer['mask'] = null;
      if (mask === undefined) ctx.fix(`${path}.mask`, 'defaulted', undefined, null);
    } else if (classifyTextureRef(mask, ctx.isMemoryImage) === null) {
      layer['mask'] = null;
      ctx.fix(`${path}.mask`, 'dropped', describeType(mask), null, 'not a texture reference');
    } else {
      layer['mask'] = cloneValue(mask);
    }
  }
  return layer as MaterialLayer;
}

function normalizeChannels(raw: unknown, path: string, ctx: Context): ChannelSet {
  const channels: Dict = {};
  if (!isPlainObject(raw)) {
    ctx.fix(path, raw === undefined ? 'defaulted' : 'replaced', raw === undefined ? undefined : describeType(raw), {});
    return channels as ChannelSet;
  }
  for (const name of Object.keys(raw)) {
    const value = raw[name];
    if (!isChannelName(name)) {
      channels[name] = cloneValue(value);
    } else if (isPlainObject(value)) {
      channels[name] = normalizeChannel(name, value, `${path}.${name}`, ctx);
    } else if (value !== undefined) {
      ctx.fix(`${path}.${name}`, 'dropped', describeType(value), undefined, 'channel is not an object');
    }
  }
  return channels as ChannelSet;
}

function normalizeChannel(name: ChannelName, raw: Dict, path: string, ctx: Context): Dict {
  const channel: Dict = {};
  const known = new Set<string>(['texture']);
  if (name === 'baseColor') {
    known.add('color').add('swatchId');
  } else {
    known.add('value');
    if (name === 'sheen') known.add('color');
  }
  copyUnknownFields(raw, known, channel);

  let hasTexture = false;
  const texture = raw['texture'];
  if (texture !== undefined && texture !== null) {
    if (!isTextureChannel(name)) {
      ctx.fix(`${path}.texture`, 'dropped', describeType(texture), undefined, 'this channel cannot carry a texture');
    } else if (classifyTextureRef(texture, ctx.isMemoryImage) === null) {
      ctx.fix(`${path}.texture`, 'dropped', describeType(texture), undefined, 'not a texture reference');
    } else {
      channel['texture'] = cloneValue(texture);
      hasTexture = true;
    }
  }

  if (name === 'baseColor') {
    channel['color'] = normalizeColor(raw['color'], `${path}.color`, ctx);
    const swatchId = raw['swatchId'];
    if (typeof swatchId === 'string') channel['swatchId'] = swatchId;
    else if (swatchId !== undefined) {
      ctx.fix(`${path}.swatchId`, 'dropped', swatchId, undefined, 'swatchId is not a string');
    }
    return channel;
  }

  const spec = SCALAR_CHANNEL_SPECS[name];
  const value = raw['value'];
  if (isFiniteNumber(value)) {
    const clamped = clamp(value, spec.min, spec.max);
    if (clamped !== value) ctx.fix(`${path}.value`, 'clamped', value, clamped);
    channel['value'] = clamped;
  } else {
    const filled = missingChannelValue(name, hasTexture);
    ctx.fix(`${path}.value`, value === undefined ? 'defaulted' : 'replaced', value, filled);
    channel['value'] = filled;
  }
  if (name === 'sheen') channel['color'] = normalizeColor(raw['color'], `${path}.color`, ctx);
  return channel;
}

function normalizeColor(raw: unknown, path: string, ctx: Context): string {
  const color = normalizeHexColor(raw, DEFAULT_COLOR);
  if (color !== raw) ctx.fix(path, raw === undefined ? 'defaulted' : 'replaced', raw, color);
  return color;
}

function finiteOr(source: Dict, key: string, fallback: number, path: string, ctx: Context): number {
  const value = source[key];
  if (isFiniteNumber(value)) return value;
  ctx.fix(`${path}.${key}`, value === undefined ? 'defaulted' : 'replaced', value, fallback);
  return fallback;
}

function normalizeUv(raw: unknown, path: string, ctx: Context): UvSettings {
  const source: Dict = isPlainObject(raw) ? raw : {};
  const uv: Dict = {};
  copyUnknownFields(source, UV_KEYS, uv);

  for (const key of ['offsetX', 'offsetY'] as const) {
    const value = finiteOr(source, key, 0, path, ctx);
    const wrapped = wrapOffset(value);
    if (wrapped !== value) ctx.fix(`${path}.${key}`, 'wrapped', value, wrapped);
    uv[key] = wrapped;
  }

  const limits = { defaultRepeatMax: ctx.defaultRepeatMax, repeatMaxLimit: ctx.repeatMaxLimit };
  const repeats = (['repeatX', 'repeatY'] as const).map((key) => {
    const value = finiteOr(source, key, 1, path, ctx);
    const bounded = clamp(value, ctx.repeatMin, ctx.repeatMaxLimit);
    if (bounded !== value) ctx.fix(`${path}.${key}`, 'clamped', value, bounded);
    return bounded;
  }) as [number, number];
  uv['repeatX'] = repeats[0];
  uv['repeatY'] = repeats[1];

  const rawMax = source['repeatMax'];
  const repeatMax = computeRepeatMax(rawMax, repeats[0], repeats[1], limits);
  if (repeatMax !== rawMax) {
    ctx.fix(`${path}.repeatMax`, rawMax === undefined ? 'defaulted' : 'replaced', rawMax, repeatMax);
  }
  uv['repeatMax'] = repeatMax;

  const rotation = finiteOr(source, 'rotation', 0, path, ctx);
  const wrapped = wrapRotation(rotation);
  if (wrapped !== rotation) ctx.fix(`${path}.rotation`, 'wrapped', rotation, wrapped);
  uv['rotation'] = wrapped;
  return uv as UvSettings;
}

function normalizeSeamless(raw: unknown, path: string, ctx: Context): SeamlessSettings {
  const source: Dict = isPlainObject(raw) ? raw : {};
  const seamless: Dict = {};
  copyUnknownFields(source, SEAMLESS_KEYS, seamless);

  const method = source['method'];
  if (method === 'edgeAverage' || method === 'minErrorSeam') {
    seamless['method'] = method;
  } else {
    seamless['method'] = DEFAULT_SEAMLESS_METHOD;
    ctx.fix(`${path}.method`, method === undefined ? 'defaulted' : 'replaced', method, DEFAULT_SEAMLESS_METHOD);
  }

  const rawWidth = source['blendWidth'];
  let blendWidth = 0;
  let forceApplied = false;
  if (!isFiniteNumber(rawWidth)) {
    ctx.fix(`${path}.blendWidth`, rawWidth === undefined ? 'defaulted' : 'replaced', rawWidth, 0);
  } else {
    blendWidth = Math.max(0, roundHalfUp(rawWidth));
    if (blendWidth > BLEND_WIDTH_MAX) {
      // Only a written-back automatic width can exceed the range: back to automatic (MD-119).
      blendWidth = 0;
      forceApplied = true;
      ctx.fix(`${path}.blendWidth`, 'replaced', rawWidth, 0, 'above the range: treated as automatic and applied');
    } else if (blendWidth !== rawWidth) {
      ctx.fix(`${path}.blendWidth`, 'clamped', rawWidth, blendWidth);
    }
  }
  seamless['blendWidth'] = blendWidth;

  const applied = source['applied'];
  if (forceApplied) {
    seamless['applied'] = true;
    if (applied !== true) ctx.fix(`${path}.applied`, applied === undefined ? 'defaulted' : 'replaced', applied, true);
  } else if (typeof applied === 'boolean') {
    seamless['applied'] = applied;
  } else {
    seamless['applied'] = blendWidth > 0;
    ctx.fix(`${path}.applied`, applied === undefined ? 'defaulted' : 'replaced', applied, blendWidth > 0);
  }

  const autoFilled = source['autoFilled'];
  if (typeof autoFilled === 'boolean') {
    seamless['autoFilled'] = autoFilled;
  } else {
    seamless['autoFilled'] = false;
    ctx.fix(`${path}.autoFilled`, autoFilled === undefined ? 'defaulted' : 'replaced', autoFilled, false);
  }
  return seamless as SeamlessSettings;
}

/** A tile size is valid only when both width and height are numbers (MD-56). */
function normalizeTileSize(raw: unknown, path: string, ctx: Context): TileSize | null {
  if (isPlainObject(raw) && isFiniteNumber(raw['x']) && isFiniteNumber(raw['y'])) {
    const tileSize: Dict = {};
    copyUnknownFields(raw, TILE_SIZE_KEYS, tileSize);
    tileSize['x'] = raw['x'];
    tileSize['y'] = raw['y'];
    return tileSize as TileSize;
  }
  if (raw !== null) {
    ctx.fix(path, raw === undefined ? 'defaulted' : 'replaced', raw === undefined ? undefined : describeType(raw), null);
  }
  return null;
}

/** Independent copy of a record, for assigning one material to several parts (MD-08). */
export function cloneRecord(record: MaterialRecord): MaterialRecord {
  return cloneValue(record);
}
