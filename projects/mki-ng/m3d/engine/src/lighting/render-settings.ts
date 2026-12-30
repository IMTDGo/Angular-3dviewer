import { DEFAULT_CAMERA_SETTINGS, cloneCameraSettings, type CameraSettings } from '../viewer/camera-math';

/*
 * Render settings are plain data: no functions, no three.js objects and no run-time state
 * (LR-02). Everything here survives a JSON round trip (LR-03).
 */

export type ToneCurve = 'agx' | 'aces' | 'neutral' | 'cineon' | 'linear';
export type RigLightsMode = 'full' | 'shadow-only';
export type FloorMode = 'paper' | 'catcher';
export type QualityTierName = 'economy' | 'standard' | 'high';

export interface EnvSettings {
  /** Key of the environment preset in use. */
  source: string;
  strength: number;
  /** Rotation of environment and background around the vertical axis, in degrees. */
  yawDeg: number;
  /** Whether an image environment is shown as the background. Derived from the preset. */
  asBackground: boolean;
  backgroundSoftness: number;
  backgroundLevel: number;
  /** Background color when no image is shown, as `#rrggbb`. */
  solidColor: string;
}

export interface StudioSettings {
  key: { power: number; width: number; azimuthDeg: number; elevationDeg: number; kelvin: number };
  fill: { power: number; width: number };
  rim: { power: number; width: number };
  top: { power: number };
  side: { power: number };
  bounce: { power: number };
  wall: { level: number };
}

export interface RigSettings {
  /** `full`: three lights. `shadow-only`: the environment lights the model. Derived from the preset. */
  lights: RigLightsMode;
  caster: { power: number; azimuthDeg: number; elevationDeg: number };
  /** Turns both area lights around the vertical axis, in degrees. */
  yawOffsetDeg: number;
  areaFill: { power: number };
  areaRim: { power: number };
  shadow: { strength: number; penumbra: number; resolution: number };
  contact: { enabled: boolean; strength: number; blur: number; reach: number };
  floor: { enabled: boolean; mode: FloorMode; roughness: number; color: string };
}

export interface CameraGroup extends CameraSettings {
  /** Millimeters per world unit. */
  worldUnitMm: number;
}

export interface ToneSettings {
  curve: ToneCurve;
  exposure: number;
}

export interface PostSettings {
  ao: {
    enabled: boolean;
    whileInteracting: boolean;
    radius: number;
    strength: number;
    thickness: number;
    falloffExponent: number;
  };
  bloom: { enabled: boolean; strength: number; radius: number; threshold: number };
  vignette: { enabled: boolean; amount: number };
  grain: { amount: number };
  fringe: { amount: number };
}

export interface SurfaceSettings {
  anisotropicFiltering: boolean;
  envGain: number;
  normalGain: number;
  roughnessBias: number;
  sheenGain: number;
}

export interface AccumSettings {
  enabled: boolean;
  sampleCount: number;
  idleDelayMs: number;
}

export interface QualitySettings {
  tier: QualityTierName;
}

/** Every render-related setting, in nine groups (LR-01). */
export interface RenderSettings {
  env: EnvSettings;
  studio: StudioSettings;
  rig: RigSettings;
  camera: CameraGroup;
  tone: ToneSettings;
  post: PostSettings;
  surface: SurfaceSettings;
  accum: AccumSettings;
  quality: QualitySettings;
}

export const RENDER_SETTING_GROUPS = [
  'env',
  'studio',
  'rig',
  'camera',
  'tone',
  'post',
  'surface',
  'accum',
  'quality',
] as const satisfies readonly (keyof RenderSettings)[];

type DeepPartial<T> = T extends object ? { [K in keyof T]?: DeepPartial<T[K]> } : T;
type DeepReadonly<T> = T extends object ? { readonly [K in keyof T]: DeepReadonly<T[K]> } : T;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function deepClone<T>(value: T): T {
  if (!isPlainObject(value)) return value;
  const copy: Record<string, unknown> = {};
  for (const key of Object.keys(value)) copy[key] = deepClone(value[key]);
  return copy as T;
}

function deepFreeze<T>(value: T): DeepReadonly<T> {
  if (isPlainObject(value)) {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value as DeepReadonly<T>;
}

function deepMerge<T>(base: T, patch: DeepPartial<T>): T {
  const result = deepClone(base) as Record<string, unknown>;
  for (const key of Object.keys(patch as object)) {
    const next = (patch as Record<string, unknown>)[key];
    if (next === undefined) continue;
    result[key] = isPlainObject(next) && isPlainObject(result[key]) ? deepMerge(result[key], next) : next;
  }
  return result as T;
}

/** A copy that shares nothing with `settings`, group by group (LR-05). */
export function cloneRenderSettings(settings: DeepReadonly<RenderSettings> | RenderSettings): RenderSettings {
  return deepClone(settings) as RenderSettings;
}

export const DEFAULT_ENVIRONMENT_KEY = 'studio';
export const DEFAULT_LIGHT_GROUP_KEY = 'studio-standard';

/** The complete default settings; the same values as the standard studio light group (LR-04). */
export const DEFAULT_RENDER_SETTINGS: DeepReadonly<RenderSettings> = deepFreeze<RenderSettings>({
  env: {
    source: DEFAULT_ENVIRONMENT_KEY,
    strength: 1.0,
    yawDeg: -68,
    asBackground: false,
    backgroundSoftness: 0,
    backgroundLevel: 1.0,
    solidColor: '#1e1e1e',
  },
  studio: {
    key: { power: 6.0, width: 8.5, azimuthDeg: -100, elevationDeg: 45, kelvin: 5600 },
    fill: { power: 1.4, width: 13.0 },
    rim: { power: 2.2, width: 6.0 },
    top: { power: 2.6 },
    side: { power: 0.8 },
    bounce: { power: 1.0 },
    wall: { level: 0.22 },
  },
  rig: {
    lights: 'full',
    caster: { power: 4.2, azimuthDeg: -168, elevationDeg: 45 },
    yawOffsetDeg: -68,
    areaFill: { power: 0.35 },
    areaRim: { power: 0.4 },
    shadow: { strength: 0.7, penumbra: 0.3, resolution: 2048 },
    contact: { enabled: true, strength: 0.85, blur: 2.2, reach: 0.35 },
    floor: { enabled: true, mode: 'paper', roughness: 0.9, color: '#2a2a2c' },
  },
  camera: { ...cloneCameraSettings(DEFAULT_CAMERA_SETTINGS), worldUnitMm: 25 },
  tone: { curve: 'agx', exposure: 1.1 },
  post: {
    ao: { enabled: true, whileInteracting: false, radius: 0.1, strength: 1.0, thickness: 1.0, falloffExponent: 1.0 },
    bloom: { enabled: true, strength: 0.06, radius: 0.5, threshold: 1.0 },
    vignette: { enabled: false, amount: 0 },
    grain: { amount: 0.006 },
    fringe: { amount: 0 },
  },
  surface: { anisotropicFiltering: true, envGain: 1.0, normalGain: 1.0, roughnessBias: 0.0, sheenGain: 1.0 },
  accum: { enabled: true, sampleCount: 48, idleDelayMs: 180 },
  quality: { tier: 'standard' },
});

// --- Environment presets -------------------------------------------------------------------

export type EnvironmentCategory = 'procedural' | 'indoor' | 'outdoor';

/** An equirectangular HDR image: an address, or the bytes of a Radiance `.hdr` file. */
export type EnvironmentImage = string | Blob | ArrayBuffer;

/** A named environment: a generated one, or one image (LR-149). */
export interface EnvironmentPreset {
  key: string;
  label: string;
  category: EnvironmentCategory;
  /** Whether the image is also shown behind the model. */
  asBackground: boolean;
  /** Hidden presets stay out of menus but can still be selected by key (LR-151). */
  hidden: boolean;
  /** How a generated environment is built. Only read when `category` is `procedural`. */
  generator?: 'studio' | 'room';
  /** The image itself. When absent the environment source of the host is asked for it. */
  source?: EnvironmentImage | null;
  /** File name the host can use to find the image, for example below a base address. */
  fileName?: string;
}

/**
 * The built-in presets, in menu order (LR-148). The images are not part of this package: the
 * host supplies them through an environment source.
 */
export const DEFAULT_ENVIRONMENT_PRESETS: readonly Readonly<EnvironmentPreset>[] = Object.freeze(
  (
    [
      { key: 'studio', label: 'Studio', category: 'procedural', asBackground: false, hidden: false, generator: 'studio' },
      { key: 'photo-studio', label: 'Photo studio', category: 'indoor', asBackground: true, hidden: false, fileName: 'monochrome_studio_02_1k.hdr' },
      { key: 'sunset', label: 'Sunset', category: 'outdoor', asBackground: true, hidden: false, fileName: 'venice_sunset_1k.hdr' },
      { key: 'forest-sunrise', label: 'Forest sunrise', category: 'outdoor', asBackground: true, hidden: false, fileName: 'spruit_sunrise_1k.hdr' },
      { key: 'overcast', label: 'Overcast', category: 'outdoor', asBackground: true, hidden: false, fileName: 'pedestrian_overpass_1k.hdr' },
      { key: 'sunny', label: 'Sunny day', category: 'outdoor', asBackground: true, hidden: false, fileName: 'quarry_01_1k.hdr' },
      { key: 'beach-sunrise', label: 'Beach sunrise', category: 'outdoor', asBackground: true, hidden: false, fileName: 'blouberg_sunrise_2_1k.hdr' },
      { key: 'night', label: 'Night', category: 'outdoor', asBackground: true, hidden: false, fileName: 'moonless_golf_1k.hdr' },
      { key: 'room-legacy', label: 'Room (reference)', category: 'procedural', asBackground: false, hidden: true, generator: 'room' },
    ] satisfies EnvironmentPreset[]
  ).map((preset) => Object.freeze(preset)),
);

/** Asked for the image of a preset that carries none. */
export type EnvironmentSource = (
  key: string,
  preset: Readonly<EnvironmentPreset>,
) => EnvironmentImage | null | undefined | Promise<EnvironmentImage | null | undefined>;

/** An environment source that looks for each preset's file below one address. */
export function environmentSourceFromBaseUrl(baseUrl: string): EnvironmentSource {
  const base = baseUrl === '' || baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  return (_key, preset) => (preset.fileName ? `${base}${preset.fileName}` : null);
}

export function isProcedural(preset: Pick<EnvironmentPreset, 'category'>): boolean {
  return preset.category === 'procedural';
}

/** The three settings that follow from the environment preset (LR-13, LR-180). */
export function deriveFromEnvironment(preset: Pick<EnvironmentPreset, 'category' | 'asBackground'>): {
  asBackground: boolean;
  floorMode: FloorMode;
  lights: RigLightsMode;
} {
  const procedural = isProcedural(preset);
  return {
    asBackground: preset.asBackground,
    floorMode: procedural ? 'paper' : 'catcher',
    lights: procedural ? 'full' : 'shadow-only',
  };
}

/** Settings after choosing an environment preset: only the source and what follows from it change (LR-181). */
export function withEnvironment(
  settings: DeepReadonly<RenderSettings> | RenderSettings,
  preset: Readonly<EnvironmentPreset>,
): RenderSettings {
  const next = cloneRenderSettings(settings);
  const derived = deriveFromEnvironment(preset);
  next.env.source = preset.key;
  next.env.asBackground = derived.asBackground;
  next.rig.floor.mode = derived.floorMode;
  next.rig.lights = derived.lights;
  return next;
}

// --- Light groups --------------------------------------------------------------------------

/** A named look: a complete set of render settings (LR-176). */
export interface LightGroup {
  key: string;
  label: string;
  /** One sentence for a tooltip. */
  description: string;
  settings: DeepReadonly<RenderSettings>;
}

function lightGroup(
  key: string,
  label: string,
  description: string,
  overrides: DeepPartial<RenderSettings>,
): Readonly<LightGroup> {
  const settings = deepFreeze(deepMerge(cloneRenderSettings(DEFAULT_RENDER_SETTINGS), overrides));
  return Object.freeze({ key, label, description, settings });
}

/** The four built-in light groups, in menu order (LR-175). */
export const DEFAULT_LIGHT_GROUPS: readonly Readonly<LightGroup>[] = Object.freeze([
  lightGroup(
    'studio-standard',
    'Standard studio',
    'Neutral product lighting on a dark grey backdrop.',
    {},
  ),
  lightGroup('studio-dark', 'Dark studio', 'Low-key look: near-black backdrop and a strong rim light.', {
    env: { solidColor: '#0a0a0b' },
    studio: {
      key: { power: 5.0, width: 6.0 },
      fill: { power: 0.85, width: 11.0 },
      rim: { power: 9.0, width: 5.0 },
      top: { power: 2.2 },
      side: { power: 3.0 },
      bounce: { power: 0.4 },
      wall: { level: 0.02 },
    },
    rig: {
      caster: { power: 1.1 },
      areaFill: { power: 0.6 },
      areaRim: { power: 1.4 },
      shadow: { strength: 0.75, penumbra: 0.35 },
      contact: { strength: 0.75, blur: 2.4, reach: 0.45 },
      floor: { roughness: 0.62, color: '#1a1a1c' },
    },
    tone: { exposure: 1.15 },
    post: {
      ao: { radius: 0.12, strength: 1.15 },
      bloom: { strength: 0.13, threshold: 0.92 },
      vignette: { enabled: true, amount: 0.28 },
      grain: { amount: 0.02 },
      fringe: { amount: 0.1 },
    },
  }),
  lightGroup('dramatic', 'Dramatic', 'High contrast: hard rim light, little fill and a vignette.', {
    env: { strength: 0.72, solidColor: '#000000' },
    studio: {
      key: { power: 6.5, width: 4.2, elevationDeg: 30 },
      fill: { power: 0.22 },
      rim: { power: 16, width: 4.0 },
      top: { power: 1.2 },
      side: { power: 4.5 },
      bounce: { power: 0.1 },
      wall: { level: 0.006 },
    },
    rig: {
      caster: { power: 1.5, elevationDeg: 30 },
      areaFill: { power: 0.25 },
      areaRim: { power: 2.4 },
      shadow: { strength: 0.85, penumbra: 0.28 },
    },
    tone: { exposure: 1.05 },
    post: {
      ao: { strength: 1.35 },
      bloom: { strength: 0.2 },
      vignette: { enabled: true, amount: 0.45 },
      grain: { amount: 0.03 },
    },
  }),
  lightGroup('clean-white', 'Clean white', 'Bright, even light on a light backdrop, tuned for accurate color.', {
    env: { strength: 1.35, solidColor: '#e8e8e8' },
    studio: {
      key: { power: 4.2, width: 10.5 },
      fill: { power: 2.0 },
      rim: { power: 4.5 },
      top: { power: 3.2 },
      bounce: { power: 1.1 },
      wall: { level: 0.38 },
    },
    rig: {
      caster: { power: 2.6 },
      shadow: { strength: 0.45 },
      contact: { strength: 0.55 },
      floor: { color: '#e0e0e0' },
    },
    tone: { curve: 'neutral', exposure: 1.0 },
    post: { ao: { strength: 0.9 }, grain: { amount: 0.004 } },
  }),
]);

/**
 * Settings after choosing a light group: the group replaces everything except the camera group
 * and the environment in use, and what follows from that environment is derived again
 * (LR-184, LR-185).
 */
export function withLightGroup(
  current: DeepReadonly<RenderSettings> | RenderSettings,
  group: Pick<LightGroup, 'settings'>,
  preset: Readonly<EnvironmentPreset>,
): RenderSettings {
  const next = cloneRenderSettings(group.settings);
  next.camera = cloneRenderSettings(current).camera;
  return withEnvironment(next, preset);
}

// --- Quality -------------------------------------------------------------------------------

export interface QualityTier {
  resolutionScale: number;
  pixelRatioCap: number;
  aoSamples: number;
  aoDenoiseSamples: number;
  accumSamples: number;
  interactiveAA: boolean;
}

/** The three quality tiers (LR-339). */
export const QUALITY_TIERS: Readonly<Record<QualityTierName, Readonly<QualityTier>>> = Object.freeze({
  economy: Object.freeze({ resolutionScale: 0.85, pixelRatioCap: 1.0, aoSamples: 8, aoDenoiseSamples: 8, accumSamples: 16, interactiveAA: true }),
  standard: Object.freeze({ resolutionScale: 1.0, pixelRatioCap: 1.0, aoSamples: 16, aoDenoiseSamples: 16, accumSamples: 48, interactiveAA: true }),
  high: Object.freeze({ resolutionScale: 1.0, pixelRatioCap: 2.0, aoSamples: 32, aoDenoiseSamples: 16, accumSamples: 128, interactiveAA: true }),
});

/** Drawing-buffer pixels per CSS pixel for a device and a tier (LR-340). */
export function pixelRatioFor(devicePixelRatio: number, tier: Pick<QualityTier, 'pixelRatioCap' | 'resolutionScale'>): number {
  return Math.min(devicePixelRatio, tier.pixelRatioCap) * tier.resolutionScale;
}

/** A pixel ratio is only applied when it differs by more than this (LR-341). */
export const PIXEL_RATIO_EPSILON = 0.001;

// --- Directions and color temperature ------------------------------------------------------

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

const DEG = Math.PI / 180;

/**
 * Position for an azimuth, an elevation and a distance. Azimuth 0 points to +Z and grows toward
 * +X; elevation 0 is level and 90 is straight up (LR-47).
 */
export function polarToPosition(azimuthDeg: number, elevationDeg: number, distance: number): Vec3 {
  const a = azimuthDeg * DEG;
  const e = elevationDeg * DEG;
  return {
    x: distance * Math.cos(e) * Math.sin(a),
    y: distance * Math.sin(e),
    z: distance * Math.cos(e) * Math.cos(a),
  };
}

export const KELVIN_RANGE = [1000, 12000] as const;

const clampUnit = (value: number): number => Math.min(1, Math.max(0, value));

/** sRGB color of a color temperature, each channel 0 to 1 (LR-144). */
export function kelvinToSrgb(kelvin: number): [number, number, number] {
  const t = Math.min(KELVIN_RANGE[1], Math.max(KELVIN_RANGE[0], kelvin)) / 100;
  let red: number;
  let green: number;
  let blue: number;
  if (t <= 66) {
    red = 255;
    green = 99.4708025861 * Math.log(t) - 161.1195681661;
    blue = t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  } else {
    red = 329.698727446 * Math.pow(t - 60, -0.1332047592);
    green = 288.1221695283 * Math.pow(t - 60, -0.0755148492);
    blue = 255;
  }
  return [clampUnit(red / 255), clampUnit(green / 255), clampUnit(blue / 255)];
}

/** sRGB transfer function, encoded to linear. */
export function srgbToLinear(value: number): number {
  return value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
}

/** Linear color of a color temperature (LR-144). */
export function kelvinToLinear(kelvin: number): [number, number, number] {
  const [r, g, b] = kelvinToSrgb(kelvin);
  return [srgbToLinear(r), srgbToLinear(g), srgbToLinear(b)];
}

// --- What a settings change costs ----------------------------------------------------------

export interface SettingsChange {
  /** Any setting differs. */
  any: boolean;
  /** The environment map has to be built again (LR-09). */
  environment: boolean;
}

function sameData(a: unknown, b: unknown): boolean {
  if (isPlainObject(a) && isPlainObject(b)) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const key of keys) if (!sameData(a[key], b[key])) return false;
    return true;
  }
  return a === b;
}

/** Whether two settings hold the same values. */
export function sameRenderSettings(a: DeepReadonly<RenderSettings>, b: DeepReadonly<RenderSettings>): boolean {
  return sameData(a, b);
}

/** What changed between two settings, as far as rebuilding is concerned (LR-10). */
export function diffRenderSettings(before: DeepReadonly<RenderSettings>, after: DeepReadonly<RenderSettings>): SettingsChange {
  return {
    any: !sameData(before, after),
    environment: before.env.source !== after.env.source || !sameData(before.studio, after.studio),
  };
}
