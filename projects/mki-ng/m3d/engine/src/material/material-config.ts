import { DoubleSide, type Side } from 'three';
import { DEFAULT_MAX_LAYERS } from '@mki-ng/m3d/data';

/** Settings of the material engine. Lengths are in centimeters unless a comment says otherwise. */
export interface MaterialEngineConfig {
  /** Name prefix of meshes without a name, for models that did not come through the viewer. */
  unnamedPartPrefix: string;
  /** Which faces a material made from a record draws. */
  materialSide: Side;
  /** Most layers of a record that are used, the base layer included. */
  maxLayers: number;
  /** Above this index of refraction the base layer refracts instead of fading. */
  glassIorThreshold: number;
  /** Upper bound of the index of refraction; the lower bound is 1. */
  iorMax: number;
  /** Thickness of a refracting surface that lets light through. */
  glassThickness: number;
  /** Thickness of a refracting surface that lets no light through. */
  glassIdleThickness: number;
  /** Least thickness of a fading surface that also transmits light. */
  minTransmissionThickness: number;
  /** Red, green and blue weights of a gray value. */
  lumaWeights: readonly [number, number, number];
  /** Share of the pixels at or below white after white point scaling. */
  whitePointPercentile: number;
  /** Cross-origin mode of images the engine downloads itself. */
  textureCrossOrigin: 'anonymous' | 'use-credentials';
  /** Anisotropic filtering of shared textures; `null` uses what the renderer reports. */
  maxTextureAnisotropy: number | null;
  /** Most texture tasks that run at the same time. */
  textureConcurrency: number;
  /** Most parts that get a new material in one animation frame. */
  partsPerFrame: number;
  /** World direction the generated tangents circle around. */
  tangentAxis: readonly [number, number, number];
  /** While true, nothing may write a snapshot or change a part's material. */
  readOnly: boolean;
}

export const DEFAULT_MATERIAL_ENGINE_CONFIG: Readonly<MaterialEngineConfig> = Object.freeze({
  unnamedPartPrefix: 'Mesh_',
  materialSide: DoubleSide,
  maxLayers: DEFAULT_MAX_LAYERS,
  glassIorThreshold: 1.001,
  iorMax: 2.333,
  glassThickness: 1.5,
  glassIdleThickness: 0.1,
  minTransmissionThickness: 0.01,
  lumaWeights: [0.299, 0.587, 0.114] as const,
  whitePointPercentile: 0.95,
  textureCrossOrigin: 'anonymous',
  maxTextureAnisotropy: null,
  textureConcurrency: 4,
  partsPerFrame: 3,
  tangentAxis: [0, 1, 0] as const,
  readOnly: false,
});

export type DiagnosticLevel = 'warn' | 'error';

/** One skipped, dropped or degraded step, for whoever debugs it (MA-420). */
export interface MaterialDiagnostic {
  level: DiagnosticLevel;
  /** Short stable name of what happened, for example `texture-load-failed`. */
  code: string;
  message: string;
  partKey?: string;
  /** Text that identifies the texture involved. */
  source?: string;
  error?: unknown;
}

export type DiagnosticSink = (diagnostic: MaterialDiagnostic) => void;

/** Writes diagnostics to the console. */
export const consoleDiagnostics: DiagnosticSink = (diagnostic) => {
  const subject = [diagnostic.partKey, diagnostic.source].filter((item) => item !== undefined).join(', ');
  const text = `[m3d] ${diagnostic.message}${subject === '' ? '' : ` (${subject})`}`;
  if (diagnostic.level === 'error') console.error(text, diagnostic.error ?? '');
  else console.warn(text);
};
