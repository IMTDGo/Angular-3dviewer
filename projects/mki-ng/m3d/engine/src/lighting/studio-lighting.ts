import { ColorManagement, type Object3D, type WebGLRenderer } from 'three';
import type { LightingContext, ViewerLighting } from '../viewer/collaborators';
import type { ModelMetrics } from '../viewer/model-measure';
import { EnvironmentManager, type HdrDecoder } from './environment-manager';
import { StudioLightRig } from './light-rig';
import { StudioRenderPipeline } from './render-pipeline';
import {
  DEFAULT_ENVIRONMENT_KEY,
  DEFAULT_ENVIRONMENT_PRESETS,
  DEFAULT_LIGHT_GROUP_KEY,
  DEFAULT_LIGHT_GROUPS,
  DEFAULT_RENDER_SETTINGS,
  cloneRenderSettings,
  diffRenderSettings,
  withEnvironment,
  withLightGroup,
  type EnvironmentCategory,
  type EnvironmentPreset,
  type EnvironmentSource,
  type LightGroup,
  type RenderSettings,
} from './render-settings';
import { SurfaceTuner } from './surface-tuner';

export interface LightingState {
  /** Key of the environment preset the user chose; it leads the scene while an image downloads. */
  environment: string;
  /** Key of the light group in use. */
  lightGroup: string;
  /** True while an environment image is downloaded and decoded. */
  environmentLoading: boolean;
  /** True when post-processing is unavailable and the scene is drawn directly. */
  degraded: boolean;
}

export interface EnvironmentError {
  /** Key of the preset whose image could not be loaded. */
  key: string;
  error: unknown;
}

/** What a menu needs to list an environment preset. */
export interface EnvironmentOption {
  key: string;
  label: string;
  category: EnvironmentCategory;
}

/** What a menu needs to list a light group. */
export interface LightGroupOption {
  key: string;
  label: string;
  description: string;
}

export interface StudioLightingOptions {
  /** Replaces the built-in environment presets. */
  environments?: readonly Readonly<EnvironmentPreset>[];
  /** Replaces the built-in light groups. */
  lightGroups?: readonly Readonly<LightGroup>[];
  /** Supplies the image of presets that carry none. */
  environmentSource?: EnvironmentSource | null;
  fetch?: typeof fetch;
  decodeHdr?: HdrDecoder;
  devicePixelRatio?: () => number;
}

/**
 * Lighting and rendering of one viewer: environment, light rig, surface adjustments and the
 * render pipeline, driven by one set of render settings. Users change it in three ways: pick an
 * environment, pick a light group, or adjust the lens through the viewer (LR-07).
 */
export class StudioLighting implements ViewerLighting {
  readonly rig = new StudioLightRig();
  readonly pipeline: StudioRenderPipeline;
  readonly environment: EnvironmentManager;
  readonly surface = new SurfaceTuner();

  private readonly presets: readonly Readonly<EnvironmentPreset>[];
  private readonly groups: readonly Readonly<LightGroup>[];
  private readonly listeners = new Set<(state: LightingState, previous: LightingState) => void>();
  private readonly errorListeners = new Set<(error: EnvironmentError) => void>();
  private context: LightingContext | null = null;
  private current: RenderSettings = cloneRenderSettings(DEFAULT_RENDER_SETTINGS);
  private currentState: LightingState;
  private environmentRequest = 0;
  private maxAnisotropy = 1;
  private disposed = false;

  constructor(options: StudioLightingOptions = {}) {
    this.presets = options.environments ?? DEFAULT_ENVIRONMENT_PRESETS;
    this.groups = options.lightGroups ?? DEFAULT_LIGHT_GROUPS;
    this.pipeline = new StudioRenderPipeline({
      devicePixelRatio: options.devicePixelRatio,
      onDegraded: () => this.setState({ degraded: true }),
    });
    this.environment = new EnvironmentManager({
      source: options.environmentSource ?? null,
      fetch: options.fetch,
      decode: options.decodeHdr,
      onLoadingChange: (environmentLoading) => this.setState({ environmentLoading }),
    });
    this.currentState = {
      environment: this.presets.some((preset) => preset.key === DEFAULT_ENVIRONMENT_KEY)
        ? DEFAULT_ENVIRONMENT_KEY
        : (this.presets[0]?.key ?? DEFAULT_ENVIRONMENT_KEY),
      lightGroup: this.groups.some((group) => group.key === DEFAULT_LIGHT_GROUP_KEY)
        ? DEFAULT_LIGHT_GROUP_KEY
        : (this.groups[0]?.key ?? DEFAULT_LIGHT_GROUP_KEY),
      environmentLoading: false,
      degraded: false,
    };
  }

  get state(): LightingState {
    return this.currentState;
  }

  /** A copy of the settings in effect. The camera group mirrors the lens of the viewer. */
  get settings(): RenderSettings {
    const copy = cloneRenderSettings(this.current);
    copy.camera = { ...copy.camera, ...this.pipeline.cameraSettings, dof: { ...this.pipeline.cameraSettings.dof } };
    return copy;
  }

  /** Model radius, center and lowest point, as last measured (LR-44). */
  get metrics(): ModelMetrics {
    return this.rig.metrics;
  }

  subscribe(listener: (state: LightingState, previous: LightingState) => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  /** Called when the image of an environment could not be loaded (LR-167). */
  onEnvironmentError(listener: (error: EnvironmentError) => void): () => void {
    this.errorListeners.add(listener);
    return () => void this.errorListeners.delete(listener);
  }

  /** The presets a menu shows, in order: not hidden, and with an image that can be found (LR-188). */
  environments(): EnvironmentOption[] {
    return this.presets
      .filter((preset) => !preset.hidden && this.environment.canResolve(preset))
      .map(({ key, label, category }) => ({ key, label, category }));
  }

  lightGroups(): LightGroupOption[] {
    return this.groups.map(({ key, label, description }) => ({ key, label, description }));
  }

  init(context: LightingContext): void {
    if (this.context || this.disposed) return;
    this.context = context;
    // Rendering happens in linear sRGB; do not rely on the library default (LR-15).
    ColorManagement.enabled = true;
    const renderer = context.renderer as WebGLRenderer;
    this.maxAnisotropy = renderer.capabilities.getMaxAnisotropy();

    // 1. Rig into the scene. 2. Post chain. 3. Light jitter goes from the pipeline to the rig.
    this.rig.attach(context.scene, context.renderer);
    this.pipeline.init(context.renderer, context.scene, context.camera);
    this.pipeline.onLightJitter = (u, v) => this.rig.jitter(u, v);
    this.environment.init(renderer, context.scene);

    // 4. Settings: the defaults, or the light group chosen before this point (LR-379).
    const wanted = this.currentState.environment;
    const fallback = this.findPreset(DEFAULT_ENVIRONMENT_KEY) ?? this.presets.find((preset) => preset.category === 'procedural');
    const group = this.findGroup(this.currentState.lightGroup);
    const wantedPreset = this.findPreset(wanted);
    // An image that still has to be downloaded must not leave the scene dark meanwhile.
    const first = wantedPreset && this.environment.isReady(wantedPreset) ? wantedPreset : fallback;
    let settings = cloneRenderSettings(DEFAULT_RENDER_SETTINGS);
    if (first) settings = group ? withLightGroup(settings, group, first) : withEnvironment(settings, first);
    this.current = settings;
    this.applyAll();

    // 5. Environment.
    if (first) void this.environment.apply(first, this.current.studio);
    if (wantedPreset && wantedPreset !== first) void this.requestEnvironment(wantedPreset);
    else if (first && first.key !== wanted) this.setState({ environment: first.key });
    context.requestRender();
  }

  /**
   * Chooses an environment preset. Before `init` the choice is only recorded. Resolves to whether
   * the environment is now on the scene.
   */
  selectEnvironment(key: string): Promise<boolean> {
    const preset = this.findPreset(key);
    if (!preset || this.disposed) return Promise.resolve(false);
    // The choice shows at once, so a menu can mark it (LR-178).
    this.setState({ environment: key });
    if (!this.context) return Promise.resolve(false);
    return this.requestEnvironment(preset);
  }

  /** Chooses a light group. It sets the look; the environment and the lens stay (LR-184). */
  selectLightGroup(key: string): Promise<boolean> {
    const group = this.findGroup(key);
    if (!group || this.disposed) return Promise.resolve(false);
    this.setState({ lightGroup: key });
    const context = this.context;
    if (!context) return Promise.resolve(false);
    const preset = this.findPreset(this.current.env.source);
    if (!preset) return Promise.resolve(false);

    // A preset still downloading is asked for again afterwards, so both choices hold.
    const pendingKey = this.currentState.environment !== this.current.env.source ? this.currentState.environment : null;
    this.current = withLightGroup(this.settings, group, preset);
    this.applyAll();
    const applied = this.environment.apply(preset, this.current.studio).then((result) => {
      if (result.applied) context.requestRender();
      return result.applied;
    });
    const pending = pendingKey ? this.findPreset(pendingKey) : undefined;
    if (pending) void this.requestEnvironment(pending);
    return applied;
  }

  /**
   * Changes individual settings. The environment source and the camera group cannot be changed
   * here: use `selectEnvironment` and the viewer's lens settings.
   */
  updateSettings(change: (draft: RenderSettings) => void): void {
    const context = this.context;
    const draft = this.settings;
    change(draft);
    draft.env.source = this.current.env.source;
    draft.camera = cloneRenderSettings(this.current).camera;
    const preset = this.findPreset(draft.env.source);
    // What follows from the environment cannot be set on its own (LR-13).
    const next = preset ? withEnvironment(draft, preset) : draft;
    const difference = diffRenderSettings(this.current, next);
    if (!difference.any) return;
    this.current = next;
    if (!context) return;
    this.applyAll();
    if (difference.environment && preset) {
      void this.environment.apply(preset, next.studio).then((result) => {
        if (result.applied) context.requestRender();
      });
    }
  }

  /** The model is in the scene: adjust its materials, measure it, and fit the rig to it. */
  modelReady(root: Object3D): ModelMetrics {
    this.surface.modelReady(root, this.maxAnisotropy, this.current.surface);
    const metrics = this.rig.alignToModel(root);
    this.pipeline.setModelRadius(metrics.radius);
    this.context?.invalidateShadows();
    this.context?.requestRender();
    return metrics;
  }

  /** The model left the scene. The rig stays where it was until the next model (LR-46). */
  modelRemoved(): void {
    this.surface.clear();
    this.rig.invalidateContactShadows();
    this.context?.invalidateShadows();
    this.context?.requestRender();
  }

  /** Lights a still that another renderer draws; call the returned function when done. */
  enterNeutralLighting(): () => void {
    const restore = this.rig.enterNeutralLighting();
    return () => {
      restore();
      this.context?.requestRender();
    };
  }

  /** The graphics context came back: everything that lived on it is made again (LR-357). */
  contextRestored(): void {
    const context = this.context;
    if (!context) return;
    this.environment.regenerate();
    context.invalidateShadows();
    this.rig.invalidateContactShadows();
    this.pipeline.resetAccumulation();
    context.requestRender();
  }

  /** Pipeline first, then rig, environment and the material list (LR-370). */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.pipeline.dispose();
    this.rig.dispose();
    this.environment.dispose();
    this.surface.clear();
    this.context = null;
    this.listeners.clear();
    this.errorListeners.clear();
  }

  /** Applies the whole set of settings, in a fixed order (LR-08). */
  private applyAll(): void {
    const context = this.context;
    if (!context) return;
    this.rig.update(this.current.rig);
    this.surface.apply(this.current.surface);
    this.pipeline.update(this.current.tone, this.current.quality, this.current.accum);
    this.environment.updateLive(this.current.env);
    context.invalidateShadows();
    context.requestRender();
  }

  private requestEnvironment(preset: Readonly<EnvironmentPreset>): Promise<boolean> {
    const context = this.context;
    if (!context) return Promise.resolve(false);
    const request = ++this.environmentRequest;
    // Settings change only when the map is ready, together with it (LR-376, LR-377).
    return this.environment
      .apply(preset, this.current.studio, {
        beforeMount: () => {
          this.current = withEnvironment(this.current, preset);
          this.applyAll();
        },
      })
      .then((result) => {
        if (result.applied) {
          context.requestRender();
          return true;
        }
        if (this.disposed) return false;
        if (result.reason === 'failed') {
          for (const listener of [...this.errorListeners]) listener({ key: preset.key, error: result.error });
        }
        // Back to what is on the scene, unless a newer choice is waiting (LR-378).
        if (request === this.environmentRequest) this.setState({ environment: this.current.env.source });
        return false;
      });
  }

  private findPreset(key: string): Readonly<EnvironmentPreset> | undefined {
    return this.presets.find((preset) => preset.key === key);
  }

  private findGroup(key: string): Readonly<LightGroup> | undefined {
    return this.groups.find((group) => group.key === key);
  }

  private setState(patch: Partial<LightingState>): void {
    const previous = this.currentState;
    const next = { ...previous, ...patch };
    if (
      next.environment === previous.environment &&
      next.lightGroup === previous.lightGroup &&
      next.environmentLoading === previous.environmentLoading &&
      next.degraded === previous.degraded
    ) {
      return;
    }
    this.currentState = next;
    for (const listener of [...this.listeners]) listener(next, previous);
  }
}
