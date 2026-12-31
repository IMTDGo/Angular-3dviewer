import {
  DEFAULT_ENVIRONMENT_PRESETS,
  DEFAULT_LIGHT_GROUPS,
  type EnvironmentCategory,
  type EnvironmentOption,
  type LightGroupOption,
  type ViewPreset,
} from '@mki-ng/m3d/engine';
import { FALLBACK_MILLIMETERS_PER_UNIT } from './camera-fields';

/** The four things a trigger of the toolbar can open. At most one is open at a time. */
export type ToolbarOverlay = 'view' | 'camera' | 'environment' | 'lightGroup';

export type ToolbarIconName =
  | 'reset'
  | 'grid'
  | 'grid-off'
  | 'eye'
  | 'eye-off'
  | 'view'
  | 'camera'
  | 'environment'
  | 'light'
  | 'studio'
  | 'indoor'
  | 'outdoor'
  | 'check';

export interface ToolbarViewPresetOption {
  value: ViewPreset;
  label: string;
}

/** Every text the toolbar shows. Replace any of them through the `labels` input. */
export const DEFAULT_TOOLBAR_LABELS = Object.freeze({
  toolbar: 'Viewer toolbar',
  resetView: 'Reset view',
  grid: 'Grid',
  hideGrid: 'Hide grid',
  showGrid: 'Show grid',
  hideUnselected: 'Hide unselected meshes',
  showAll: 'Show all meshes',
  view: 'View',
  camera: 'Camera',
  environment: 'Environment',
  lightSet: 'Light set',
  viewTop: 'Top',
  viewBottom: 'Bottom',
  viewLeft: 'Left',
  viewRight: 'Right',
  viewFront: 'Front',
  viewBack: 'Back',
  focalLength: 'Focal Length',
  sensorFit: 'Sensor Fit',
  fitHorizontal: 'Horizontal',
  fitVertical: 'Vertical',
  sensorWidth: 'Width',
  sensorHeight: 'Height',
  depthOfField: 'Depth of Field',
  fStop: 'F-Stop',
  focusOnSubject: 'Focus on subject',
  focusDistance: 'Focus Distance',
  depthOfFieldHint: 'Depth of field is approximate while the view moves and refines once it stops.',
});

export type ToolbarLabels = { [K in keyof typeof DEFAULT_TOOLBAR_LABELS]: string };

export interface ToolbarConfig {
  /** Gap between a trigger and what it opens, in CSS pixels. */
  overlayOffset: number;
  /** Least distance between what a trigger opens and the left and right edge of the window, in CSS pixels. */
  viewportMargin: number;
  /** Largest focus distance, in world units. Keep it equal to the far plane of the camera. */
  focusMaxUnits: number;
  /** Smallest focus distance, in meters. */
  focusMinMeters: number;
  /** Step of the focus distance field, in meters. */
  focusStepMeters: number;
  /** Decimal places of the focus distance on screen. */
  focusDecimals: number;
  /** Millimeters per world unit used when the `millimetersPerUnit` input is not a positive number. */
  millimetersPerUnit: number;
}

export const DEFAULT_TOOLBAR_CONFIG: Readonly<ToolbarConfig> = Object.freeze({
  overlayOffset: 8,
  viewportMargin: 8,
  focusMaxUnits: 1000,
  focusMinMeters: 0.001,
  focusStepMeters: 0.01,
  focusDecimals: 3,
  millimetersPerUnit: FALLBACK_MILLIMETERS_PER_UNIT,
});

/** The built-in environment presets a menu lists: all but the hidden ones, in order. */
export function defaultEnvironmentOptions(): EnvironmentOption[] {
  return DEFAULT_ENVIRONMENT_PRESETS.filter((preset) => !preset.hidden).map(({ key, label, category }) => ({
    key,
    label,
    category,
  }));
}

/** The built-in light groups, in order. */
export function defaultLightGroupOptions(): LightGroupOption[] {
  return DEFAULT_LIGHT_GROUPS.map(({ key, label, description }) => ({ key, label, description }));
}

/** The six view presets in menu order. */
export function viewPresetOptions(labels: ToolbarLabels): ToolbarViewPresetOption[] {
  return [
    { value: 'top', label: labels.viewTop },
    { value: 'bottom', label: labels.viewBottom },
    { value: 'left', label: labels.viewLeft },
    { value: 'right', label: labels.viewRight },
    { value: 'front', label: labels.viewFront },
    { value: 'back', label: labels.viewBack },
  ];
}

/** The icon of an environment option: one per category. */
export function environmentIconName(category: EnvironmentCategory): ToolbarIconName {
  if (category === 'procedural') return 'studio';
  return category === 'indoor' ? 'indoor' : 'outdoor';
}
