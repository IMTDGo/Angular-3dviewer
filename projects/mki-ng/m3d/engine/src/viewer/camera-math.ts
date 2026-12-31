export type FitAxis = 'horizontal' | 'vertical';

export interface DofSettings {
  enabled: boolean;
  fNumber: number;
  /** Manual focus distance in world units. */
  focusDistance: number;
  /** When true the focus distance follows the depth of the world origin. */
  focusOnOrigin: boolean;
}

/** Lens described by physical quantities; the field of view is derived from it. */
export interface CameraSettings {
  focalLengthMm: number;
  fitAxis: FitAxis;
  sensorMm: number;
  dof: DofSettings;
}

export interface CameraSettingsPatch {
  focalLengthMm?: number;
  fitAxis?: FitAxis;
  sensorMm?: number;
  dof?: Partial<DofSettings>;
}

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export const DEFAULT_CAMERA_SETTINGS: Readonly<CameraSettings> = Object.freeze({
  focalLengthMm: 23.5,
  fitAxis: 'vertical',
  sensorMm: 36,
  dof: Object.freeze({ enabled: false, fNumber: 2.8, focusDistance: 15, focusOnOrigin: true }),
});

export const FOCAL_LENGTH_RANGE = [10, 80] as const;
export const F_NUMBER_RANGE = [1.4, 12] as const;
export const SENSOR_RANGE = [1, 100] as const;
export const MIN_FOCUS_DISTANCE = 0.01;
/** Guards the aspect ratio against a division by zero. */
export const MIN_ASPECT = 1e-6;
/** Depth reported when the world origin is behind the camera. */
export const MIN_WORLD_CENTER_DEPTH = 0.001;

export function cloneCameraSettings(settings: Readonly<CameraSettings>): CameraSettings {
  return { ...settings, dof: { ...settings.dof } };
}

/** Vertical field of view in degrees for a lens and a viewport aspect ratio (VW-37). */
export function verticalFovDeg(
  settings: Pick<CameraSettings, 'focalLengthMm' | 'fitAxis' | 'sensorMm'>,
  aspect: number,
): number {
  const half = settings.sensorMm / (2 * settings.focalLengthMm);
  const vertical = settings.fitAxis === 'horizontal' ? half / Math.max(aspect, MIN_ASPECT) : half;
  return (2 * Math.atan(vertical) * 180) / Math.PI;
}

function clampFinite(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

/**
 * Limits every field to its range; non-finite numbers fall back to the defaults (VW-221). The
 * manual focus distance stops at `maxFocusDistance`, the far plane of the camera.
 */
export function clampCameraSettings(settings: CameraSettings, maxFocusDistance = Infinity): CameraSettings {
  const defaults = DEFAULT_CAMERA_SETTINGS;
  return {
    focalLengthMm: clampFinite(settings.focalLengthMm, FOCAL_LENGTH_RANGE[0], FOCAL_LENGTH_RANGE[1], defaults.focalLengthMm),
    fitAxis: settings.fitAxis === 'horizontal' ? 'horizontal' : 'vertical',
    sensorMm: clampFinite(settings.sensorMm, SENSOR_RANGE[0], SENSOR_RANGE[1], defaults.sensorMm),
    dof: {
      enabled: settings.dof.enabled === true,
      fNumber: clampFinite(settings.dof.fNumber, F_NUMBER_RANGE[0], F_NUMBER_RANGE[1], defaults.dof.fNumber),
      focusDistance: clampFinite(
        settings.dof.focusDistance,
        MIN_FOCUS_DISTANCE,
        Math.max(MIN_FOCUS_DISTANCE, maxFocusDistance),
        defaults.dof.focusDistance,
      ),
      focusOnOrigin: settings.dof.focusOnOrigin === true,
    },
  };
}

/**
 * Merges a partial update into the current settings (VW-219). Turning focus-on-origin off without
 * giving a focus distance takes the current world-center depth, so the picture keeps its focus
 * (VW-220). The result is clamped (VW-221).
 */
export function mergeCameraSettings(
  current: Readonly<CameraSettings>,
  patch: CameraSettingsPatch,
  worldCenterDepth: number,
  maxFocusDistance = Infinity,
): CameraSettings {
  const merged: CameraSettings = {
    focalLengthMm: patch.focalLengthMm ?? current.focalLengthMm,
    fitAxis: patch.fitAxis ?? current.fitAxis,
    sensorMm: patch.sensorMm ?? current.sensorMm,
    dof: { ...current.dof, ...patch.dof },
  };
  const turnedOff = current.dof.focusOnOrigin && merged.dof.focusOnOrigin === false;
  if (turnedOff && patch.dof?.focusDistance === undefined) merged.dof.focusDistance = worldCenterDepth;
  return clampCameraSettings(merged, maxFocusDistance);
}

/** Camera position of the load pose: on a circle around the origin at a fixed height (VW-40). */
export function loadPosePosition(radius: number, azimuthDeg: number, height: number): Vec3Like {
  const azimuth = (azimuthDeg * Math.PI) / 180;
  return { x: radius * Math.sin(azimuth), y: height, z: radius * Math.cos(azimuth) };
}

/** Distance of the world origin along the view direction, never below 0.001 (VW-43). */
export function worldCenterDepth(position: Vec3Like, direction: Vec3Like): number {
  const dot = position.x * direction.x + position.y * direction.y + position.z * direction.z;
  return Math.max(-dot, MIN_WORLD_CENTER_DEPTH);
}

export type ViewPreset = 'top' | 'bottom' | 'left' | 'right' | 'front' | 'back';

/**
 * Camera offset from the orbit target for a view preset; `null` for an unknown name. Top and
 * bottom keep a small z offset: looking exactly along the up axis loses the azimuth.
 */
export function viewPresetOffset(preset: string, distance: number, poleOffset: number): Vec3Like | null {
  switch (preset) {
    case 'top':
      return { x: 0, y: distance, z: poleOffset };
    case 'bottom':
      return { x: 0, y: -distance, z: poleOffset };
    case 'left':
      return { x: -distance, y: 0, z: 0 };
    case 'right':
      return { x: distance, y: 0, z: 0 };
    case 'front':
      return { x: 0, y: 0, z: distance };
    case 'back':
      return { x: 0, y: 0, z: -distance };
    default:
      return null;
  }
}

/** Millimeters per world unit for a model's length unit and scale factor (VW-359). */
export function millimetersPerWorldUnit(unitCm: number, scaleFactor: number): number {
  return (unitCm * 10) / scaleFactor;
}
