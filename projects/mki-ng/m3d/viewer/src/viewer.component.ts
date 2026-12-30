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
  ViewerCore,
  type CameraSettingsPatch,
  type DownloadProgress,
  type ModelLoadedInfo,
  type ModelLoadError,
  type ModelLoaderRegistry,
  type ModelSource,
  type ViewerConfig,
  type ViewerCoreOptions,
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
  @Input() emptyTitle = 'No model loaded';
  @Input() emptyDescription = 'Load a 3D model to get started.';
  @Input() emptyActionLabel = 'Load model';

  /** The user asked to provide a model. */
  readonly modelRequest = output<void>();
  readonly modelLoad = output<ModelLoadedInfo>();
  readonly modelError = output<ModelLoadError>();
  readonly modelProgress = output<DownloadProgress>();

  private readonly viewerState = signal<ViewerState>(INITIAL_STATE);
  private readonly initFailure = signal<string | null>(null);
  /** Everything the viewer publishes about itself. */
  readonly state = this.viewerState.asReadonly();
  /** Set when the 3D view could not be created, for example without WebGL. */
  readonly initError = this.initFailure.asReadonly();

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
  }

  ngAfterViewInit(): void {
    if (!this.isBrowser) return;
    const options: ViewerCoreOptions = { ...this.providedOptions };
    if (this.config) options.config = { ...options.config, ...this.config };
    if (this.loaders) options.loaders = this.loaders;
    // The render loop and every DOM listener of the viewer stay outside change detection.
    this.zone.runOutsideAngular(() => {
      const core = new ViewerCore(this.canvasHost.nativeElement, options);
      this.viewerCore = core;
      core.on('stateChange', (state) => this.zone.run(() => this.viewerState.set(state)));
      core.on('loadProgress', (progress) => this.zone.run(() => this.modelProgress.emit(progress)));
      core.on('loadComplete', (info) => this.zone.run(() => this.modelLoad.emit(info)));
      core.on('loadError', (error) => this.zone.run(() => this.modelError.emit(error)));
      this.viewerState.set(core.state);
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

  /** Switches to a view preset: top, bottom, left, right, forward or back. */
  setViewPreset(preset: ViewPreset): void {
    this.viewerCore?.setViewPreset(preset);
  }

  updateCameraSettings(patch: CameraSettingsPatch): void {
    this.viewerCore?.updateCameraSettings(patch);
  }

  requestRender(): void {
    this.viewerCore?.requestRender();
  }
}
