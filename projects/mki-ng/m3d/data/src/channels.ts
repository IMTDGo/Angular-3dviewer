import { DEFAULT_COLOR, NEUTRAL_FACTORS, SCALAR_CHANNEL_SPECS } from './constants';
import { normalizeHexColor } from './color';
import { classifyTextureRef, isMemoryImage, type MemoryImagePredicate } from './texture-ref';
import {
  CHANNEL_NAMES,
  NEUTRAL_FACTOR_CHANNEL_NAMES,
  TEXTURE_CHANNEL_NAMES,
  type ChannelName,
  type MaterialLayer,
  type MaterialRecord,
  type NeutralFactorChannelName,
  type ScalarChannelName,
  type TextureChannelName,
  type TextureRef,
} from './types';
import { cloneValue, isFiniteNumber, isPlainObject } from './util';

const CHANNEL_NAME_SET: ReadonlySet<string> = new Set(CHANNEL_NAMES);
const TEXTURE_CHANNEL_SET: ReadonlySet<string> = new Set(TEXTURE_CHANNEL_NAMES);
const NEUTRAL_CHANNEL_SET: ReadonlySet<string> = new Set(NEUTRAL_FACTOR_CHANNEL_NAMES);

export function isChannelName(name: string): name is ChannelName {
  return CHANNEL_NAME_SET.has(name);
}

export function isTextureChannel(name: string): name is TextureChannelName {
  return TEXTURE_CHANNEL_SET.has(name);
}

export function isNeutralFactorChannel(name: string): name is NeutralFactorChannelName {
  return NEUTRAL_CHANNEL_SET.has(name);
}

/** Value of a channel that is not part of the layer (MD-24, MD-37, MD-107). */
export function defaultChannelValue(name: ScalarChannelName): number {
  return SCALAR_CHANNEL_SPECS[name].defaultValue;
}

/**
 * Value for a channel that exists but has no finite scalar (MD-106): the neutral factor when the
 * channel has a texture and is rendered as texture times scalar, otherwise the default.
 */
export function missingChannelValue(name: ScalarChannelName, hasTexture: boolean): number {
  return hasTexture && isNeutralFactorChannel(name) ? NEUTRAL_FACTORS[name] : defaultChannelValue(name);
}

type LayerChannels = Pick<MaterialLayer, 'channels'>;

function rawChannel(layer: LayerChannels, name: ChannelName): Record<string, unknown> | null {
  const channels: unknown = layer.channels;
  if (!isPlainObject(channels)) return null;
  const channel = channels[name];
  return isPlainObject(channel) ? channel : null;
}

/** Texture reference of a channel, or `null` when it has none or cannot carry one (MD-33). */
export function getChannelTexture(
  layer: LayerChannels,
  name: ChannelName,
  isMemory: MemoryImagePredicate = isMemoryImage,
): TextureRef | null {
  if (!isTextureChannel(name)) return null;
  const texture = rawChannel(layer, name)?.['texture'];
  return classifyTextureRef(texture, isMemory) === null ? null : (texture as TextureRef);
}

export function hasChannelTexture(
  layer: LayerChannels,
  name: ChannelName,
  isMemory: MemoryImagePredicate = isMemoryImage,
): boolean {
  return getChannelTexture(layer, name, isMemory) !== null;
}

/**
 * Scalar of a channel. This is the single place that decides what a missing value means
 * (MD-107, MD-109): editors and the engine read values through it.
 */
export function getChannelValue(
  layer: LayerChannels,
  name: ScalarChannelName,
  isMemory: MemoryImagePredicate = isMemoryImage,
): number {
  const channel = rawChannel(layer, name);
  if (channel === null) return defaultChannelValue(name);
  const value = channel['value'];
  return isFiniteNumber(value) ? value : missingChannelValue(name, hasChannelTexture(layer, name, isMemory));
}

/** Color of the base color or sheen channel (MD-30, MD-32). */
export function getChannelColor(layer: LayerChannels, name: 'baseColor' | 'sheen'): string {
  return normalizeHexColor(rawChannel(layer, name)?.['color'], DEFAULT_COLOR);
}

export interface NeutralFactorChange {
  layerId: string;
  channel: NeutralFactorChannelName;
  from: number;
  to: number;
}

export interface NeutralFactorResult {
  record: MaterialRecord;
  changes: NeutralFactorChange[];
}

/**
 * Neutral factor rule for a new apply (MD-34, MD-35): a channel that has a texture and a scalar
 * of 0 gets its neutral factor. Never call this when restoring a saved record (MD-36).
 */
export function applyNeutralFactors(
  record: MaterialRecord,
  isMemory: MemoryImagePredicate = isMemoryImage,
): NeutralFactorResult {
  const copy = cloneValue(record);
  const changes: NeutralFactorChange[] = [];
  for (const layer of copy.layers) {
    for (const name of NEUTRAL_FACTOR_CHANNEL_NAMES) {
      const channel = layer.channels[name];
      if (channel === undefined || channel.value !== 0 || !hasChannelTexture(layer, name, isMemory)) continue;
      channel.value = NEUTRAL_FACTORS[name];
      changes.push({ layerId: layer.id, channel: name, from: 0, to: NEUTRAL_FACTORS[name] });
    }
  }
  return { record: copy, changes };
}

export interface BaseColorShading {
  /** Color to set on the material. */
  color: string;
  /** Whether the base color texture is converted to grayscale; `null` when the layer has none. */
  grayscaleTexture: boolean | null;
}

/**
 * How a layer's base color is shaded (MD-38, MD-110). The engine and the editor preview both
 * use this rule.
 */
export function resolveBaseColorShading(
  layer: Pick<MaterialLayer, 'channels' | 'grayscaleTint'>,
  isMemory: MemoryImagePredicate = isMemoryImage,
): BaseColorShading {
  const color = getChannelColor(layer, 'baseColor');
  if (!hasChannelTexture(layer, 'baseColor', isMemory)) return { color, grayscaleTexture: null };
  return layer.grayscaleTint === true
    ? { color, grayscaleTexture: true }
    : { color: DEFAULT_COLOR, grayscaleTexture: false };
}
