import { isPlatformBrowser } from '@angular/common';
import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  inject,
  InjectionToken,
  Input,
  NgZone,
  OnChanges,
  OnDestroy,
  output,
  PLATFORM_ID,
  signal,
  SimpleChanges,
  ViewChild,
} from '@angular/core';
import {
  cloneCameraSettings,
  DEFAULT_CAMERA_SETTINGS,
  DEFAULT_VIEWER_CONFIG,
  StudioLighting,
  ViewerCore,
  type CameraSettingsPatch,
  type DownloadProgress,
  type EnvironmentError,
  type EnvironmentOption,
  type EnvironmentSource,
  type LightGroupOption,
  type LightingState,
  type MaterialEngineHooks,
  type ModelLoadedInfo,
  type ModelLoadError,
  type ModelLoaderRegistry,
  type ModelSource,
  type PanelStateStore,
  type SelectionChange,
  type SelectionStore,
  type ViewerConfig,
  type ViewerCoreOptions,
  type ViewerHooks,
  type ViewerNotice,
  type ViewPreset,
  type ViewerState,
} from '@mki-ng/m3d/engine';

/**
 * Extra options for the viewer behind every `m3d-viewer` in scope: collaborators such as the
 * light rig, the render pipeline or the material engine. Inputs of the component win.
 */
export const M3D_VIEWER_OPTIONS = new InjectionToken<ViewerCoreOptions>('M3D_VIEWER_OPTIONS');

const INITIAL_STATE: ViewerState = {
  hasModel: false,
  loading: false,
  progress: 0,
  gridVisible: DEFAULT_VIEWER_CONFIG.gridShownInitially,
  cameraSettings: cloneCameraSettings(DEFAULT_CAMERA_SETTINGS),
  worldCenterDepth: 0,
  unitCm: null,
  scaleFactor: null,
  millimetersPerUnit: DEFAULT_VIEWER_CONFIG.millimetersPerUnit,
  hideUnselected: DEFAULT_VIEWER_CONFIG.hideUnselectedInitially,
};

/**
 * A 3D canvas that fills its container and shows one model.
 *
 * The component never fetches data on its own behalf and never opens a file picker: the host
 * supplies the model through `model` and reacts to `modelRequest` (VW-09 to VW-11).
 */
@Component({
  selector: 'm3d-viewer',
  templateUrl: './viewer.component.html',
  styleUrl: './viewer.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'm3d-viewer',
    '[attr.data-has-model]': 'state().hasModel',
    '[attr.data-loading]': 'state().loading',
    '[attr.data-grid]': "state().gridVisible ? 'on' : 'off'",
    '[attr.data-hide-unselected]': "state().hideUnselected ? 'on' : 'off'",
    '[attr.data-environment]': 'lighting()?.environment',
    '[attr.data-light-group]': 'lighting()?.lightGroup',
    '[attr.data-environment-loading]': 'lighting()?.environmentLoading',
  },
})
export class M3dViewerComponent implements AfterViewInit, OnChanges, OnDestroy {
  /** The model to show: a URL, a file, a buffer, a three.js object, or a descriptor of one. */
  @Input() model: ModelSource | null | undefined = null;
  /** Centimeters per model unit for the next load; wins over what the source declares. */
  @Input() unitCm: number | null | undefined = null;
  /** Viewer settings. Read once, when the view is created. */
  @Input() config: Partial<ViewerConfig> | null | undefined = null;
  /** Model loaders. Read once, when the view is created. */
  @Input() loaders: ModelLoaderRegistry | null | undefined = null;
  /** Selection to share with panels. Read once; the viewer creates its own when absent. */
  @Input() selection: SelectionStore | null | undefined = null;
  /** Panel state to share with the host. Read once; the viewer creates its own when absent. */
  @Input() panels: PanelStateStore | null | undefined = null;
  /** Callbacks the viewer asks the host through. Read once, when the view is created. */
  @Input() hooks: ViewerHooks | null | undefined = null;
  /** The material engine that gives parts their materials. Read once, when the view is created. */
  @Input() materialEngine: MaterialEngineHooks | null | undefined = null;
  /** Key of the environment preset to light the scene with. */
  @Input() environment: string | null | undefined = null;
  /** Key of the light group that sets the look. */
  @Input() lightGroup: string | null | undefined = null;
  /** Where the images of environment presets come from. Read once, when the view is created. */
  @Input() environmentSource: EnvironmentSource | null | undefined = null;
  @Input() emptyTitle = 'No model loaded';
  @Input() emptyDescription = 'Load a 3D model to get started.';
  @Input() emptyActionLabel = 'Load model';

  /** The user asked to provide a model. */
  readonly modelRequest = output<void>();
  readonly modelLoad = output<ModelLoadedInfo>();
  readonly modelError = output<ModelLoadError>();
  readonly modelProgress = output<DownloadProgress>();
  /** The parts the view shows as selected changed. */
  readonly selectionChange = output<SelectionChange>();
  /** The set of parts that are not shown changed. */
  readonly hiddenPartsChange = output<string[]>();
  /** The viewer has a message for the user. */
  readonly notice = output<ViewerNotice>();
  /** The environment, the light group or the loading flag changed. */
  readonly lightingChange = output<LightingState>();
  /** The image of an environment could not be loaded; the earlier environment stays. */
  readonly environmentError = output<EnvironmentError>();

  private readonly viewerState = signal<ViewerState>(INITIAL_STATE);
  private readonly initFailure = signal<string | null>(null);
  private readonly lightingState = signal<LightingState | null>(null);
  private readonly environmentList = signal<EnvironmentOption[]>([]);
  private readonly lightGroupList = signal<LightGroupOption[]>([]);
  /** Everything the viewer publishes about itself. */
  readonly state = this.viewerState.asReadonly();
  /** Set when the 3D view could not be created, for example without WebGL. */
  readonly initError = this.initFailure.asReadonly();
  /** Environment and light group in use; `null` when the viewer runs without the studio lighting. */
  readonly lighting = this.lightingState.asReadonly();

  @ViewChild('canvasHost', { static: true }) private readonly canvasHost!: ElementRef<HTMLElement>;

  private readonly zone = inject(NgZone);
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly providedOptions = inject(M3D_VIEWER_OPTIONS, { optional: true });
  private viewerCore: ViewerCore | null = null;

  /** The framework-free viewer behind this component; `null` before the view exists. */
  get core(): ViewerCore | null {
    return this.viewerCore;
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['model'] && this.viewerCore) this.viewerCore.setModel(this.model, { unitCm: this.unitCm });
    if (changes['environment'] && this.environment) void this.selectEnvironment(this.environment);
    if (changes['lightGroup'] && this.lightGroup) void this.selectLightGroup(this.lightGroup);
  }

  ngAfterViewInit(): void {
    if (!this.isBrowser) return;
    const options: ViewerCoreOptions = { ...this.providedOptions };
    if (this.config) options.config = { ...options.config, ...this.config };
    if (this.loaders) options.loaders = this.loaders;
    if (this.selection) options.selection = this.selection;
    if (this.panels) options.panels = this.panels;
    if (this.hooks) options.hooks = { ...options.hooks, ...this.hooks };
    if (this.materialEngine) options.materialEngine = this.materialEngine;
    if (this.environmentSource) {
      options.lightingOptions = { ...options.lightingOptions, environmentSource: this.environmentSource };
    }
    // The render loop and every DOM listener of the viewer stay outside change detection.
    this.zone.runOutsideAngular(() => {
      const core = new ViewerCore(this.canvasHost.nativeElement, options);
      this.viewerCore = core;
      core.on('stateChange', (state) => this.zone.run(() => this.viewerState.set(state)));
      core.on('loadProgress', (progress) => this.zone.run(() => this.modelProgress.emit(progress)));
      core.on('loadComplete', (info) => this.zone.run(() => this.modelLoad.emit(info)));
      core.on('loadError', (error) => this.zone.run(() => this.modelError.emit(error)));
      core.on('selectionChange', (change) => this.zone.run(() => this.selectionChange.emit(change)));
      core.on('hiddenPartsChange', (keys) => this.zone.run(() => this.hiddenPartsChange.emit(keys)));
      core.on('notice', (notice) => this.zone.run(() => this.notice.emit(notice)));
      this.viewerState.set(core.state);
      const studio = this.studio;
      if (studio) {
        // Choices made before the view exists are recorded here and applied when it starts.
        if (this.environment) void studio.selectEnvironment(this.environment);
        if (this.lightGroup) void studio.selectLightGroup(this.lightGroup);
        this.lightingState.set(studio.state);
        this.environmentList.set(studio.environments());
        this.lightGroupList.set(studio.lightGroups());
        studio.subscribe((state) =>
          this.zone.run(() => {
            this.lightingState.set(state);
            this.lightingChange.emit(state);
          }),
        );
        studio.onEnvironmentError((error) => this.zone.run(() => this.environmentError.emit(error)));
      }
      core.setModel(this.model, { unitCm: this.unitCm });
      try {
        core.init();
      } catch (error) {
        this.initFailure.set(error instanceof Error ? error.message : String(error));
      }
    });
  }

  ngOnDestroy(): void {
    this.viewerCore?.dispose();
    this.viewerCore = null;
  }

  /** Shows or hides load progress before a model source exists. */
  setLoading(loading: boolean, progress?: number): void {
    this.viewerCore?.setLoading(loading, progress);
  }

  toggleGrid(): void {
    this.viewerCore?.toggleGrid();
  }

  resetView(): void {
    this.viewerCore?.resetView();
  }

  /** Switches to a view preset: top, bottom, left, right, front or back. */
  setViewPreset(preset: ViewPreset): void {
    this.viewerCore?.setViewPreset(preset);
  }

  updateCameraSettings(patch: CameraSettingsPatch): void {
    this.viewerCore?.updateCameraSettings(patch);
  }

  requestRender(): void {
    this.viewerCore?.requestRender();
  }

  /** Hides every part outside the selection while something is selected. */
  setHideUnselected(enabled: boolean): void {
    this.viewerCore?.setHideUnselected(enabled);
  }

  toggleHideUnselected(): void {
    this.viewerCore?.toggleHideUnselected();
  }

  /** Asks again which parts can be clicked, after the data behind that answer changed. */
  refreshPartFlags(): void {
    this.viewerCore?.refreshPartFlags();
  }

  /** The environment presets a menu can offer, in order. Empty before the view exists. */
  environments(): EnvironmentOption[] {
    return this.environmentList();
  }

  /** The light groups a menu can offer, in order. Empty before the view exists. */
  lightGroups(): LightGroupOption[] {
    return this.lightGroupList();
  }

  /** Lights the scene with an environment preset. Resolves to whether it is now in use. */
  selectEnvironment(key: string): Promise<boolean> {
    const studio = this.studio;
    if (!studio) return Promise.resolve(false);
    return this.zone.runOutsideAngular(() => studio.selectEnvironment(key));
  }

  /** Sets the look with a light group; the environment stays. */
  selectLightGroup(key: string): Promise<boolean> {
    const studio = this.studio;
    if (!studio) return Promise.resolve(false);
    return this.zone.runOutsideAngular(() => studio.selectLightGroup(key));
  }

  private get studio(): StudioLighting | null {
    const lighting = this.viewerCore?.lighting;
    return lighting instanceof StudioLighting ? lighting : null;
  }
}
