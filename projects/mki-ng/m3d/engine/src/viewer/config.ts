import type { PartKeyResolver } from '@mki-ng/m3d/data';
import { cloneCameraSettings, DEFAULT_CAMERA_SETTINGS, type CameraSettings, type Vec3Like } from './camera-math';
import { DEFAULT_OUTLINE_COLORS, type OutlineColors } from './outline-renderer';

/** Viewer settings. Lengths are in world units unless a name says otherwise. */
export interface ViewerConfig {
  /** Scene background before an environment is applied, as a hex color number. */
  canvasBackground: number;
  cameraNear: number;
  cameraFar: number;
  /** Camera position before any model is loaded. */
  cameraInitialPosition: Vec3Like;
  cameraDefaults: CameraSettings;
  /** Horizontal distance of the load pose from the origin. */
  loadPoseRadius: number;
  /** Azimuth of the load pose, from +Z toward +X. */
  loadPoseAzimuthDeg: number;
  loadPoseHeight: number;
  /** Camera distance of the view presets from the orbit target. */
  viewPresetDistance: number;
  /** Z offset of the top and bottom view presets. */
  viewPresetPoleOffset: number;
  orbitDampingFactor: number;
  /** Uniform model scale when normalization is off. */
  modelScale: number;
  /** Model root position when normalization is off. */
  modelOffset: Vec3Like;
  /** Scale and center every model by its bounding box. */
  normalizeModel: boolean;
  /** Bounding-sphere radius of a normalized model. */
  normalizedRadius: number;
  /** Centimeters per model unit by format; overrides the loaders' own defaults. */
  formatUnitCm: Record<string, number>;
  /** Keep the materials that come with a model as the parts' initial look. */
  keepModelMaterials: boolean;
  unnamedPartPrefix: string;
  gridSize: number;
  gridDivisions: number;
  gridAxisColor: number;
  gridLineColor: number;
  gridShownInitially: boolean;
  /** Grid height before any model is loaded. */
  gridInitialHeight: number;
  /** How far the grid floats above the model's lowest point, in model radii. */
  gridLiftRatio: number;
  /** Millimeters per world unit while no model is loaded. */
  millimetersPerUnit: number;
  /** Supplies the candidate key of a part; the part name is used when absent. */
  partKeyResolver?: PartKeyResolver;
  /** Says whether a part can be clicked, by part key. Every part can when absent. */
  partInteractiveCheck?: (partKey: string) => boolean;
  /** Least time between two hover tests, in milliseconds. */
  hoverThrottleMs: number;
  /** A press that moves less than this many CSS pixels before release is a click. */
  clickMoveThresholdPx: number;
  outlineColors: OutlineColors;
  /** Outline width in CSS pixels. */
  outlineWidthPx: number;
  hideUnselectedInitially: boolean;
  /** Shown when the user tries to switch parts while a material is loading. */
  materialLoadingMessage: string;
}

export const DEFAULT_VIEWER_CONFIG: Readonly<ViewerConfig> = Object.freeze({
  canvasBackground: 0x1e1e1e,
  cameraNear: 0.1,
  cameraFar: 1000,
  cameraInitialPosition: Object.freeze({ x: 0, y: 3, z: 15 }),
  cameraDefaults: DEFAULT_CAMERA_SETTINGS as CameraSettings,
  loadPoseRadius: 15,
  loadPoseAzimuthDeg: 240,
  loadPoseHeight: 3,
  viewPresetDistance: 12,
  viewPresetPoleOffset: 0.001,
  orbitDampingFactor: 0.25,
  modelScale: 0.4,
  modelOffset: Object.freeze({ x: 0, y: -1, z: 0 }),
  normalizeModel: true,
  normalizedRadius: 6,
  formatUnitCm: Object.freeze({}) as Record<string, number>,
  keepModelMaterials: true,
  unnamedPartPrefix: 'Mesh_',
  gridSize: 20,
  gridDivisions: 20,
  gridAxisColor: 0x888888,
  gridLineColor: 0x444444,
  gridShownInitially: true,
  gridInitialHeight: -1,
  gridLiftRatio: 0.001,
  millimetersPerUnit: 25,
  hoverThrottleMs: 80,
  clickMoveThresholdPx: 10,
  outlineColors: DEFAULT_OUTLINE_COLORS as OutlineColors,
  outlineWidthPx: 2,
  hideUnselectedInitially: false,
  materialLoadingMessage: 'The material is still loading. Wait a moment before switching parts.',
});

export function resolveViewerConfig(overrides: Partial<ViewerConfig> | null | undefined): ViewerConfig {
  const config: ViewerConfig = { ...DEFAULT_VIEWER_CONFIG, ...overrides };
  config.cameraDefaults = cloneCameraSettings(config.cameraDefaults);
  config.formatUnitCm = { ...config.formatUnitCm };
  config.outlineColors = {
    hover: { ...config.outlineColors.hover },
    selected: { ...config.outlineColors.selected },
    active: { ...config.outlineColors.active },
  };
  return config;
}
