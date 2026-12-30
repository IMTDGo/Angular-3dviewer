import {
  BASE_LAYER_ID,
  DEFAULT_GRAYSCALE_TINT,
  DEFAULT_LAYER_MIX,
  DEFAULT_REPEAT_MAX,
  DEFAULT_SEAMLESS_METHOD,
  LAYER_ID_PREFIX,
} from './constants';
import type { MaterialLayer } from './types';

export interface LayerIdOptions {
  prefix?: string;
  /** UUID generator. Defaults to the platform's; pass `null` to force the fallback format. */
  randomUuid?: (() => string) | null;
  now?: () => number;
  random?: () => number;
}

function platformRandomUuid(): (() => string) | null {
  const crypto = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  return crypto !== undefined && typeof crypto.randomUUID === 'function' ? () => crypto.randomUUID!() : null;
}

/**
 * Id for a newly created layer (MD-12): the prefix plus a random UUID, or, where UUIDs are not
 * available, a base-36 timestamp followed by eight random base-36 characters.
 */
export function createLayerId(options: LayerIdOptions = {}): string {
  const prefix = options.prefix ?? LAYER_ID_PREFIX;
  const uuid = options.randomUuid === undefined ? platformRandomUuid() : options.randomUuid;
  if (uuid !== null) return `${prefix}${uuid()}`;
  const now = (options.now ?? Date.now)();
  const random = options.random ?? Math.random;
  let tail = '';
  for (let i = 0; i < 8; i++) tail += Math.floor(random() * 36).toString(36);
  return `${prefix}${now.toString(36)}${tail}`;
}

export interface BlankLayerOptions extends LayerIdOptions {
  id?: string;
  defaultLayerMix?: number;
  defaultGrayscaleTint?: boolean;
  defaultRepeatMax?: number;
}

/** A new empty layer with the default settings (MD-22). */
export function createBlankLayer(position: 'base' | 'upper', options: BlankLayerOptions = {}): MaterialLayer {
  const layer: MaterialLayer = {
    id: options.id ?? (position === 'base' ? BASE_LAYER_ID : createLayerId(options)),
    sourceId: '',
    channels: {},
    grayscaleTint: options.defaultGrayscaleTint ?? DEFAULT_GRAYSCALE_TINT,
    seamless: { method: DEFAULT_SEAMLESS_METHOD, blendWidth: 0, applied: false, autoFilled: false },
    uv: {
      offsetX: 0,
      offsetY: 0,
      repeatX: 1,
      repeatY: 1,
      repeatMax: options.defaultRepeatMax ?? DEFAULT_REPEAT_MAX,
      rotation: 0,
    },
    tileSize: null,
  };
  if (position === 'upper') {
    layer.mix = options.defaultLayerMix ?? DEFAULT_LAYER_MIX;
    layer.mask = null;
  }
  return layer;
}

export interface LayerDiff {
  /** Ids present in both lists. */
  updated: string[];
  /** Ids only in the new list. */
  added: string[];
  /** Layers only in the old list; their masks go away with them. */
  removed: MaterialLayer[];
}

/**
 * Compares two layer lists by id, never by position (MD-09, MD-23): saving replaces the whole
 * list, and this tells what that replacement means.
 */
export function diffLayers(previous: readonly MaterialLayer[], next: readonly MaterialLayer[]): LayerDiff {
  const previousIds = new Set(previous.map((layer) => layer.id));
  const nextIds = new Set(next.map((layer) => layer.id));
  return {
    updated: next.filter((layer) => previousIds.has(layer.id)).map((layer) => layer.id),
    added: next.filter((layer) => !previousIds.has(layer.id)).map((layer) => layer.id),
    removed: previous.filter((layer) => !nextIds.has(layer.id)),
  };
}
