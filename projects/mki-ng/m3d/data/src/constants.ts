import type { NeutralFactorChannelName, ScalarChannelName, SeamlessMethod } from './types';

/** Structure version written by this package (MD-02). */
export const RECORD_VERSION = 1;

export const DEFAULT_MAX_LAYERS = 3;
export const DEFAULT_LAYER_MIX = 1;
export const DEFAULT_GRAYSCALE_TINT = false;
export const LAYER_ID_PREFIX = 'layer-';
export const BASE_LAYER_ID = 'base';

export const REPEAT_MIN = 0.1;
export const DEFAULT_REPEAT_MAX = 10;
export const REPEAT_MAX_LIMIT = 10000;

export const DEFAULT_SEAMLESS_METHOD: SeamlessMethod = 'minErrorSeam';
export const BLEND_WIDTH_MAX = 256;

export const DEFAULT_COLOR = '#ffffff';

export const MASK_FILE_TYPES: readonly string[] = ['image/png', 'image/jpeg', 'image/webp'];

export interface ScalarChannelSpec {
  min: number;
  max: number;
  step: number;
  /** Value used when the channel, or its scalar, is missing. */
  defaultValue: number;
}

/** Range, step and default of every scalar channel (channel table). */
export const SCALAR_CHANNEL_SPECS: Readonly<Record<ScalarChannelName, ScalarChannelSpec>> = {
  normal: { min: 0, max: 10, step: 0.01, defaultValue: 0 },
  roughness: { min: 0, max: 1, step: 0.01, defaultValue: 0 },
  metalness: { min: 0, max: 1, step: 0.01, defaultValue: 0 },
  occlusion: { min: 0, max: 1, step: 0.01, defaultValue: 0 },
  height: { min: 0, max: 1, step: 0.001, defaultValue: 0 },
  opacity: { min: 0, max: 1, step: 0.01, defaultValue: 1 },
  transmission: { min: 0, max: 1, step: 0.01, defaultValue: 0 },
  ior: { min: 1, max: 2.333, step: 0.001, defaultValue: 1 },
  sheen: { min: 0, max: 1, step: 0.01, defaultValue: 0 },
  sheenRoughness: { min: 0, max: 1, step: 0.01, defaultValue: 0.5 },
  clearcoat: { min: 0, max: 1, step: 0.01, defaultValue: 0 },
  clearcoatRoughness: { min: 0, max: 1, step: 0.01, defaultValue: 0 },
  anisotropy: { min: 0, max: 1, step: 0.01, defaultValue: 0 },
  anisotropyRotation: { min: 0, max: 1, step: 0.01, defaultValue: 0 },
};

/** Scalar that shows a texture unchanged, for the channels rendered as texture times scalar (MD-34). */
export const NEUTRAL_FACTORS: Readonly<Record<NeutralFactorChannelName, number>> = {
  normal: 1,
  roughness: 1,
  metalness: 1,
  occlusion: 1,
  transmission: 1,
  // Height is a displacement distance in centimeters, not a 0..1 factor.
  height: 0.001,
};

/** File-name suffixes recognized per texture channel (MD-99). */
export const DEFAULT_TEXTURE_SUFFIX_MAP: Readonly<Record<string, readonly string[]>> = {
  baseColor: ['basecolor', 'base_color', 'albedo', 'diffuse', 'color', 'col'],
  normal: ['normal', 'nor', 'nrm'],
  roughness: ['roughness', 'rough'],
  metalness: ['metallic', 'metalness', 'metal'],
  occlusion: ['ao', 'occlusion', 'ambientocclusion'],
  height: ['height', 'displacement', 'disp'],
  opacity: ['opacity', 'alpha'],
  transmission: ['transmission', 'translucent'],
};
