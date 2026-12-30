/** Names of the fifteen material channels. */
export const CHANNEL_NAMES = [
  'baseColor',
  'normal',
  'roughness',
  'metalness',
  'occlusion',
  'height',
  'opacity',
  'transmission',
  'ior',
  'sheen',
  'sheenRoughness',
  'clearcoat',
  'clearcoatRoughness',
  'anisotropy',
  'anisotropyRotation',
] as const;

export type ChannelName = (typeof CHANNEL_NAMES)[number];

/** Channels that carry a numeric value. `baseColor` carries a color instead. */
export type ScalarChannelName = Exclude<ChannelName, 'baseColor'>;

/** Channels that may reference a texture (MD-33). */
export const TEXTURE_CHANNEL_NAMES = [
  'baseColor',
  'normal',
  'roughness',
  'metalness',
  'occlusion',
  'height',
  'opacity',
  'transmission',
] as const;

export type TextureChannelName = (typeof TEXTURE_CHANNEL_NAMES)[number];

/** Channels whose texture is multiplied by the scalar, so a scalar of 0 hides the texture (MD-34). */
export const NEUTRAL_FACTOR_CHANNEL_NAMES = [
  'normal',
  'roughness',
  'metalness',
  'occlusion',
  'transmission',
  'height',
] as const;

export type NeutralFactorChannelName = (typeof NEUTRAL_FACTOR_CHANNEL_NAMES)[number];

/** Texture reference resolved by the host's texture source (MD-40, form 3). */
export interface TextureKeyRef {
  key: string;
  [extra: string]: unknown;
}

/**
 * Texture reference (MD-40): a URL or data URL string, a key object, or an in-memory image object
 * (Blob, File, ImageBitmap, HTMLImageElement, HTMLCanvasElement). This entry point has no DOM types,
 * so in-memory images are typed as `object`.
 */
export type TextureRef = string | TextureKeyRef | object;

export type TextureRefKind = 'url' | 'dataUrl' | 'key' | 'memory';

export interface ScalarChannel {
  value: number;
  texture?: TextureRef;
  [extra: string]: unknown;
}

export interface BaseColorChannel {
  color: string;
  texture?: TextureRef;
  swatchId?: string;
  [extra: string]: unknown;
}

export interface SheenChannel {
  value: number;
  color: string;
  [extra: string]: unknown;
}

export interface ChannelSet {
  baseColor?: BaseColorChannel;
  normal?: ScalarChannel;
  roughness?: ScalarChannel;
  metalness?: ScalarChannel;
  occlusion?: ScalarChannel;
  height?: ScalarChannel;
  opacity?: ScalarChannel;
  transmission?: ScalarChannel;
  ior?: ScalarChannel;
  sheen?: SheenChannel;
  sheenRoughness?: ScalarChannel;
  clearcoat?: ScalarChannel;
  clearcoatRoughness?: ScalarChannel;
  anisotropy?: ScalarChannel;
  anisotropyRotation?: ScalarChannel;
  [extra: string]: unknown;
}

export interface UvSettings {
  offsetX: number;
  offsetY: number;
  repeatX: number;
  repeatY: number;
  repeatMax: number;
  /** Degrees, around the UV center. */
  rotation: number;
  [extra: string]: unknown;
}

/** Real-world size of one texture tile, in centimeters. */
export interface TileSize {
  x: number;
  y: number;
  [extra: string]: unknown;
}

export type SeamlessMethod = 'minErrorSeam' | 'edgeAverage';

export interface SeamlessSettings {
  method: SeamlessMethod;
  /** Requested blend width in pixels; 0 means automatic. */
  blendWidth: number;
  /** The layer's textures were made seamless and must be reprocessed on restore. */
  applied: boolean;
  /** The repeat counts already hold an auto-fill result. */
  autoFilled: boolean;
  [extra: string]: unknown;
}

export interface MaterialLayer {
  id: string;
  sourceId: string;
  label?: string;
  channels: ChannelSet;
  grayscaleTint: boolean;
  seamless: SeamlessSettings;
  uv: UvSettings;
  tileSize: TileSize | null;
  /** Upper layers only. */
  mix?: number;
  /** Upper layers only. */
  mask?: TextureRef | null;
  [extra: string]: unknown;
}

export interface MaterialRecord {
  version: number;
  layers: MaterialLayer[];
  [extra: string]: unknown;
}

/** Which part uses which material record (MD-06). */
export interface PartAssignment {
  partKey: string;
  recordId: string;
  record: MaterialRecord;
  createdAt?: string;
  updatedAt?: string;
  [extra: string]: unknown;
}

/** Real-world size of one full UV tile on a part's surface, in centimeters. */
export interface SurfaceSize {
  u: number;
  v: number;
}

/** Optional per-part data supplied by the host. */
export interface PartMetadata {
  surfaceSize?: SurfaceSize;
  groupKey?: string;
  [extra: string]: unknown;
}

/** How the current texture of a channel got there. Editing state only; never stored in a record (MD-117). */
export const TEXTURE_ORIGINS = ['loaded', 'uploaded', 'generated'] as const;

export type TextureOrigin = (typeof TEXTURE_ORIGINS)[number];

/** Minimal structural stand-in for `AbortSignal`, which is a DOM type. */
export interface AbortSignalLike {
  readonly aborted: boolean;
}
