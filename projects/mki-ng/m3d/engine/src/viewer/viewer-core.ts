import {
  Color,
  GridHelper,
  PCFSoftShadowMap,
  PerspectiveCamera,
  Scene,
  SRGBColorSpace,
  Vector2,
  Vector3,
  WebGLRenderer,
  type Mesh,
  type Object3D,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  cloneCameraSettings,
  loadPosePosition,
  mergeCameraSettings,
  millimetersPerWorldUnit,
  verticalFovDeg,
  viewPresetOffset,
  worldCenterDepth,
  type CameraSettings,
  type CameraSettingsPatch,
} from './camera-math';
import {
  BasicLightRig,
  BasicRenderPipeline,
  type LightRig,
  type MaterialEngineHooks,
  type RenderPipeline,
  type ViewerRenderer,
} from './collaborators';
import { resolveViewerConfig, type ViewerConfig } from './config';
import { createLoopState, decideFrame, type FrameAction, type LoopState } from './frame-decision';
import { decideFormat } from './model-format';
import { createDefaultModelLoaders, resolveUnitCm, type ModelLoaderRegistry } from './model-loaders';
import { applyModelTransform } from './model-measure';
import { assignPartKeys, collectParts, disposeModel, nameUnnamedParts, prepareParts } from './model-prepare';
import {
  acquireModelBytes,
  isAbortError,
  isObject3D,
  ModelLoadError,
  progressPercent,
  toModelDescriptor,
  type DownloadProgress,
  type ModelDescriptor,
  type ModelSource,
} from './model-source';

/** What the viewer exposes about itself. A new object is published on every change. */
export interface ViewerState {
  hasModel: boolean;
  loading: boolean;
  /** Load progress, 0 to 100. */
  progress: number;
  gridVisible: boolean;
  cameraSettings: CameraSettings;
  /** Distance of the world origin along the view direction, in world units. */
  worldCenterDepth: number;
  /** Centimeters per model unit of the current model; `null` without a model. */
  unitCm: number | null;
  /** Scale applied to the current model at load; `null` without a model. */
  scaleFactor: number | null;
  millimetersPerUnit: number;
}

export interface ModelLoadedInfo {
  /** Part keys in traversal order. */
  partKeys: string[];
  unitCm: number;
  scaleFactor: number;
  millimetersPerUnit: number;
}

export interface ViewerEventMap {
  stateChange: Readonly<ViewerState>;
  loadProgress: DownloadProgress;
  loadComplete: ModelLoadedInfo;
  loadError: ModelLoadError;
}

export interface ModelLoadOptions {
  /** Centimeters per model unit for this load; wins over what the source declares. */
  unitCm?: number | null;
}

export interface ViewerCoreOptions {
  config?: Partial<ViewerConfig> | null;
  loaders?: ModelLoaderRegistry;
  lightRig?: LightRig;
  pipeline?: RenderPipeline;
  materialEngine?: MaterialEngineHooks;
  /** Replaces the WebGL renderer, for environments without WebGL. */
  createRenderer?: () => ViewerRenderer;
  requestFrame?: (callback: () => void) => number;
  cancelFrame?: (handle: number) => void;
  now?: () => number;
  fetch?: typeof fetch;
}

type Listener<K extends keyof ViewerEventMap> = (payload: ViewerEventMap[K]) => void;

/**
 * The 3D view without any UI framework: scene, camera, orbit controls, render-on-demand loop and
 * model loading. Create it once its container element is in the document, call `init`, and call
 * `dispose` when the view goes away.
 */
export class ViewerCore {
  readonly config: ViewerConfig;
  readonly loaders: ModelLoaderRegistry;

  private readonly rig: LightRig;
  private readonly pipeline: RenderPipeline;
  private readonly materialEngine: MaterialEngineHooks;
  private readonly createRenderer: () => ViewerRenderer;
  private readonly requestFrame: (callback: () => void) => number;
  private readonly cancelFrame: (handle: number) => void;
  private readonly now: () => number;
  private readonly fetchFn: typeof fetch | undefined;

  private readonly loop: LoopState = createLoopState();
  private readonly listeners = new Map<keyof ViewerEventMap, Set<Listener<never>>>();
  private readonly sizeScratch = new Vector2();
  private readonly positionScratch = new Vector3();
  private readonly directionScratch = new Vector3();

  private currentState: ViewerState;
  private sceneRef: Scene | null = null;
  private cameraRef: PerspectiveCamera | null = null;
  private rendererRef: ViewerRenderer | null = null;
  private controlsRef: OrbitControls | null = null;
  private grid: GridHelper | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private modelRoot: Object3D | null = null;
  /** Root transform of the current model as it was handed over, before scaling and centering. */
  private modelBase: { position: Vector3; scale: Vector3 } | null = null;
  private partIndex = new Map<string, Mesh>();

  private initialized = false;
  private destroyed = false;
  private frameHandle: number | null = null;
  private drawn = 0;
  private pending: { source: ModelSource | null; options: ModelLoadOptions } | null = null;
  private loadSequence = 0;
  private activeLoad: AbortController | null = null;

  constructor(
    private readonly container: HTMLElement,
    options: ViewerCoreOptions = {},
  ) {
    this.config = resolveViewerConfig(options.config);
    this.loaders = options.loaders ?? createDefaultModelLoaders();
    this.rig = options.lightRig ?? new BasicLightRig();
    this.pipeline = options.pipeline ?? new BasicRenderPipeline();
    this.materialEngine = options.materialEngine ?? {};
    this.createRenderer =
      options.createRenderer ??
      (() => new WebGLRenderer({ antialias: false, powerPreference: 'high-performance', stencil: false }));
    this.requestFrame = options.requestFrame ?? ((callback) => requestAnimationFrame(callback));
    this.cancelFrame = options.cancelFrame ?? ((handle) => cancelAnimationFrame(handle));
    this.now = options.now ?? (() => performance.now());
    this.fetchFn = options.fetch;
    this.currentState = {
      hasModel: false,
      loading: false,
      progress: 0,
      gridVisible: this.config.gridShownInitially,
      cameraSettings: cloneCameraSettings(this.config.cameraDefaults),
      worldCenterDepth: 0,
      unitCm: null,
      scaleFactor: null,
      millimetersPerUnit: this.config.millimetersPerUnit,
    };
  }

  // ---------------------------------------------------------------------------------------------
  // Public surface

  get state(): Readonly<ViewerState> {
    return this.currentState;
  }

  get scene(): Scene | null {
    return this.sceneRef;
  }

  get camera(): PerspectiveCamera | null {
    return this.cameraRef;
  }

  get renderer(): ViewerRenderer | null {
    return this.rendererRef;
  }

  get controls(): OrbitControls | null {
    return this.controlsRef;
  }

  /** Root of the model in the scene, or `null`. */
  get model(): Object3D | null {
    return this.modelRoot;
  }

  get partKeys(): string[] {
    return [...this.partIndex.keys()];
  }

  /** Frames drawn so far. Stays constant while nothing changes. */
  get drawCount(): number {
    return this.drawn;
  }

  get isInitialized(): boolean {
    return this.initialized;
  }

  getPart(partKey: string): Mesh | null {
    return this.partIndex.get(partKey) ?? null;
  }

  on<K extends keyof ViewerEventMap>(type: K, listener: Listener<K>): () => void {
    let set = this.listeners.get(type);
    if (!set) this.listeners.set(type, (set = new Set()));
    set.add(listener as Listener<never>);
    return () => void set.delete(listener as Listener<never>);
  }

  /**
   * Builds the scene and starts the loop (VW-17). Does nothing outside a browser (VW-16).
   *
   * @throws when no WebGL context can be created.
   */
  init(): void {
    if (this.initialized || this.destroyed || typeof document === 'undefined') return;

    // 1. Container size. A hidden container reports 0; 1 keeps the aspect ratio valid until the
    //    first real size arrives.
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);

    // 2. Scene.
    const scene = (this.sceneRef = new Scene());
    scene.background = new Color(this.config.canvasBackground);

    // 3. Camera.
    const aspect = width / height;
    const camera = (this.cameraRef = new PerspectiveCamera(
      verticalFovDeg(this.currentState.cameraSettings, aspect),
      aspect,
      this.config.cameraNear,
      this.config.cameraFar,
    ));
    const start = this.config.cameraInitialPosition;
    camera.position.set(start.x, start.y, start.z);
    camera.lookAt(0, 0, 0);

    // 4. Renderer. Tone mapping, exposure and pixel ratio belong to the render pipeline.
    const renderer = (this.rendererRef = this.createRenderer());
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFSoftShadowMap;
    renderer.shadowMap.autoUpdate = false;
    renderer.outputColorSpace = SRGBColorSpace;
    renderer.setSize(width, height);
    this.container.appendChild(renderer.domElement);

    // 5. Hardware capabilities for the texture cache.
    this.materialEngine.setMaxAnisotropy?.(renderer.capabilities.getMaxAnisotropy());

    // 6. Lights.
    this.rig.attach(scene);

    // 7. Grid.
    const grid = (this.grid = new GridHelper(
      this.config.gridSize,
      this.config.gridDivisions,
      this.config.gridAxisColor,
      this.config.gridLineColor,
    ));
    grid.position.y = this.config.gridInitialHeight;
    grid.visible = this.currentState.gridVisible;
    scene.add(grid);

    // 8. Orbit controls.
    const controls = (this.controlsRef = new OrbitControls(camera, renderer.domElement));
    controls.enableDamping = true;
    controls.dampingFactor = this.config.orbitDampingFactor;
    controls.screenSpacePanning = true;
    controls.addEventListener('start', this.onControlsStart);
    controls.addEventListener('change', this.onControlsChange);
    controls.addEventListener('end', this.onControlsEnd);

    // 9. Render pipeline.
    this.pipeline.init(renderer, scene, camera);
    this.pipeline.setSize(width, height);
    this.pipeline.setCameraSettings(this.currentState.cameraSettings);

    this.initialized = true;
    this.publishWorldCenterDepth();

    // 13. Loop. 14. Container size. 15. Tab visibility.
    this.loop.tabVisible = document.visibilityState !== 'hidden';
    this.startLoop();
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.syncSize());
      this.resizeObserver.observe(this.container);
    }
    document.addEventListener('visibilitychange', this.onVisibilityChange);

    // 17. A model source that arrived before the scene existed.
    const pending = this.pending;
    this.pending = null;
    if (pending && pending.source !== null) this.applySource(pending.source, pending.options);
  }

  /**
   * Sets the model to show; `null` clears it. Before `init` only the latest source is kept and it
   * is loaded once the scene exists (VW-18).
   */
  setModel(source: ModelSource | null | undefined, options: ModelLoadOptions = {}): void {
    if (this.destroyed) return;
    const value = source ?? null;
    if (!this.initialized) {
      this.pending = { source: value, options };
      return;
    }
    this.applySource(value, options);
  }

  /** Lets the host show progress before it has a model source to hand over (VW-07). */
  setLoading(loading: boolean, progress?: number): void {
    const patch: Partial<ViewerState> = { loading };
    if (progress !== undefined && Number.isFinite(progress)) {
      patch.progress = Math.min(100, Math.max(0, Math.round(progress)));
    }
    this.setState(patch);
  }

  toggleGrid(): void {
    const visible = !this.currentState.gridVisible;
    if (this.grid) this.grid.visible = visible;
    this.setState({ gridVisible: visible });
    this.requestRender();
  }

  /** Merges a partial lens update, clamps it and applies it to the camera (VW-219 to VW-224). */
  updateCameraSettings(patch: CameraSettingsPatch): void {
    const depth = this.cameraRef ? this.computeWorldCenterDepth() : this.currentState.worldCenterDepth;
    const next = mergeCameraSettings(this.currentState.cameraSettings, patch, depth);
    this.setState({ cameraSettings: next });
    const camera = this.cameraRef;
    if (!camera) return;
    camera.fov = verticalFovDeg(next, camera.aspect);
    camera.updateProjectionMatrix();
    this.pipeline.setCameraSettings(next);
    this.requestRender();
  }

  /**
   * Returns to the pose of the last model load, or to the initial pose when no model was loaded
   * yet (VW-214 to VW-218).
   */
  resetView(): void {
    const controls = this.controlsRef;
    if (!controls) return;
    this.clearInertia();
    // Restoring the saved state emits a change, which asks for a redraw.
    controls.reset();
    this.publishWorldCenterDepth();
  }

  /**
   * Moves the camera to one of the six view presets around the current orbit target (VW-208 to
   * VW-213). Unknown names are ignored.
   */
  setViewPreset(preset: string): void {
    const camera = this.cameraRef;
    const controls = this.controlsRef;
    if (!camera || !controls) return;
    const offset = viewPresetOffset(preset, this.config.viewPresetDistance, this.config.viewPresetPoleOffset);
    if (!offset) return;
    camera.position.set(controls.target.x + offset.x, controls.target.y + offset.y, controls.target.z + offset.z);
    camera.lookAt(controls.target);
    controls.update();
    this.requestRender();
  }

  /** Asks for the scene to be drawn again on the next frame. */
  requestRender(): void {
    this.loop.needsRender = true;
  }

  /** Re-reads the container size. Called automatically when the container resizes. */
  syncSize(): void {
    const camera = this.cameraRef;
    const renderer = this.rendererRef;
    if (!camera || !renderer || this.destroyed) return;
    const width = this.container.clientWidth;
    const height = this.container.clientHeight;
    if (width === 0 || height === 0) return;
    const current = renderer.getSize(this.sizeScratch);
    if (current.x === width && current.y === height) return;
    camera.aspect = width / height;
    camera.fov = verticalFovDeg(this.currentState.cameraSettings, camera.aspect);
    camera.updateProjectionMatrix();
    renderer.setSize(width, height);
    this.pipeline.setSize(width, height);
    this.requestRender();
  }

  /** Releases everything the viewer created (VW-340). Safe to call more than once. */
  dispose(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.stopLoop();
    this.abortActiveLoad();
    this.pending = null;

    const controls = this.controlsRef;
    controls?.removeEventListener('start', this.onControlsStart);
    controls?.removeEventListener('change', this.onControlsChange);
    controls?.removeEventListener('end', this.onControlsEnd);
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.onVisibilityChange);

    if (this.initialized) this.materialEngine.sceneWillUnload?.();
    this.removeModel();
    controls?.dispose();
    this.pipeline.dispose();
    this.rig.dispose();

    const renderer = this.rendererRef;
    if (renderer) {
      renderer.forceContextLoss();
      renderer.domElement.remove();
      renderer.dispose();
    }
    if (this.grid) {
      this.sceneRef?.remove(this.grid);
      this.grid.dispose();
    }
    this.sceneRef?.clear();

    this.grid = null;
    this.controlsRef = null;
    this.rendererRef = null;
    this.cameraRef = null;
    this.sceneRef = null;
    this.listeners.clear();
  }

  // ---------------------------------------------------------------------------------------------
  // State and events

  private setState(patch: Partial<ViewerState>): void {
    let changed = false;
    for (const key of Object.keys(patch) as (keyof ViewerState)[]) {
      if (patch[key] !== undefined && patch[key] !== this.currentState[key]) changed = true;
    }
    if (!changed) return;
    this.currentState = { ...this.currentState, ...patch };
    this.emit('stateChange', this.currentState);
  }

  private emit<K extends keyof ViewerEventMap>(type: K, payload: ViewerEventMap[K]): void {
    const set = this.listeners.get(type);
    if (!set) return;
    for (const listener of [...set]) (listener as Listener<K>)(payload);
  }

  // ---------------------------------------------------------------------------------------------
  // Loop

  private startLoop(): void {
    if (this.frameHandle === null && !this.destroyed && this.loop.tabVisible) {
      this.frameHandle = this.requestFrame(this.tick);
    }
  }

  private stopLoop(): void {
    if (this.frameHandle !== null) this.cancelFrame(this.frameHandle);
    this.frameHandle = null;
  }

  private readonly tick = (): void => {
    this.frameHandle = null;
    if (this.destroyed || !this.initialized) return;
    // A hidden tab ends the loop; it restarts when the tab is shown again.
    if (!this.loop.tabVisible) return;
    // Damping only settles when the controls are updated every frame, drawn or not.
    this.controlsRef?.update();
    this.performFrame(
      decideFrame(this.loop, {
        now: this.now(),
        accumulationEnabled: this.pipeline.accumulationEnabled,
        idleDelayMs: this.pipeline.idleDelayMs,
        converged: this.pipeline.converged,
      }),
    );
    this.frameHandle = this.requestFrame(this.tick);
  };

  private performFrame(action: FrameAction): void {
    switch (action) {
      case 'stop':
      case 'idle':
        // Nothing drawn: a pending overlay update stays pending.
        return;
      case 'interactive':
        this.loop.needsRender = false;
        this.loop.lastInteractionTime = this.now();
        if (this.loop.accumulating) {
          this.loop.accumulating = false;
          this.rig.endAccumulation();
          // The key light returns from its jittered position.
          this.loop.shadowsDirty = true;
        }
        this.pipeline.resetAccumulation();
        this.drawInteractive();
        return;
      case 'overlay':
        this.drawInteractive();
        return;
      case 'beginAccumulation':
        this.loop.accumulating = true;
        this.rig.beginAccumulation();
        this.drawSample();
        return;
      case 'accumulate':
        this.drawSample();
        return;
      case 'replay':
        this.pipeline.replayFrozen();
        this.afterDraw();
        return;
    }
  }

  private beforeDraw(): void {
    const renderer = this.rendererRef;
    if (renderer && this.loop.shadowsDirty) {
      this.loop.shadowsDirty = false;
      renderer.shadowMap.needsUpdate = true;
    }
    this.rig.prepareFrame(this.grid ? [this.grid] : []);
    this.pipeline.setFocusDepth(this.computeWorldCenterDepth());
  }

  private drawInteractive(): void {
    this.rig.resetJitter();
    this.beforeDraw();
    this.pipeline.renderInteractive();
    this.afterDraw();
  }

  private drawSample(): void {
    this.beforeDraw();
    // Every sample has its own light position when shadows are soft.
    if (this.rendererRef && this.pipeline.shadowSoftness > 0) this.rendererRef.shadowMap.needsUpdate = true;
    this.pipeline.renderAccumulationSample();
    this.afterDraw();
  }

  private afterDraw(): void {
    this.drawn++;
    this.loop.overlayDirty = false;
  }

  private readonly onControlsStart = (): void => {
    this.loop.pointerActive = true;
  };

  private readonly onControlsChange = (): void => {
    this.loop.needsRender = true;
  };

  private readonly onControlsEnd = (): void => {
    this.loop.pointerActive = false;
    this.loop.needsRender = true;
    this.publishWorldCenterDepth();
  };

  private readonly onVisibilityChange = (): void => {
    const visible = document.visibilityState !== 'hidden';
    this.loop.tabVisible = visible;
    if (!visible) {
      this.stopLoop();
      return;
    }
    this.loop.needsRender = true;
    this.startLoop();
  };

  // ---------------------------------------------------------------------------------------------
  // Camera

  private computeWorldCenterDepth(): number {
    const camera = this.cameraRef;
    if (!camera) return this.currentState.worldCenterDepth;
    camera.updateMatrixWorld();
    return worldCenterDepth(
      camera.getWorldPosition(this.positionScratch),
      camera.getWorldDirection(this.directionScratch),
    );
  }

  private publishWorldCenterDepth(): void {
    this.setState({ worldCenterDepth: this.computeWorldCenterDepth() });
  }

  /** Drops the inertia left from a drag, so the next pose is exact (VW-215). */
  private clearInertia(): void {
    const controls = this.controlsRef;
    if (!controls) return;
    controls.enableDamping = false;
    controls.update();
    controls.enableDamping = true;
  }

  /** Puts the camera on the load pose and stores it as the state a view reset returns to. */
  private applyLoadPose(): void {
    const camera = this.cameraRef;
    const controls = this.controlsRef;
    if (!camera || !controls) return;
    this.clearInertia();
    const pose = loadPosePosition(this.config.loadPoseRadius, this.config.loadPoseAzimuthDeg, this.config.loadPoseHeight);
    controls.target.set(0, 0, 0);
    camera.position.set(pose.x, pose.y, pose.z);
    camera.lookAt(controls.target);
    controls.update();
    controls.saveState();
    this.publishWorldCenterDepth();
  }

  // ---------------------------------------------------------------------------------------------
  // Model

  private applySource(source: ModelSource | null, options: ModelLoadOptions): void {
    if (source === null) {
      // A source cleared while its load is still running: stop that load.
      if (this.abortActiveLoad()) this.setState({ loading: false, progress: 0 });
      if (this.modelRoot) this.clearModel();
      return;
    }
    this.abortActiveLoad();
    const sequence = ++this.loadSequence;
    const controller = (this.activeLoad = new AbortController());
    this.setState({ loading: true, progress: 0 });
    void this.runLoad(sequence, toModelDescriptor(source), options, controller);
  }

  /** Stops the load in progress, if any. Its result is discarded when it still arrives. */
  private abortActiveLoad(): boolean {
    const active = this.activeLoad;
    if (!active) return false;
    this.activeLoad = null;
    this.loadSequence++;
    active.abort();
    return true;
  }

  private isStale(sequence: number): boolean {
    return this.destroyed || sequence !== this.loadSequence;
  }

  private async runLoad(
    sequence: number,
    descriptor: ModelDescriptor,
    options: ModelLoadOptions,
    controller: AbortController,
  ): Promise<void> {
    try {
      let root: Object3D;
      let format: string | null = null;
      if (isObject3D(descriptor.src)) {
        root = descriptor.src;
      } else {
        const bytes = await acquireModelBytes(
          descriptor,
          controller.signal,
          (progress) => this.onDownloadProgress(sequence, progress),
          this.fetchFn,
        );
        if (this.isStale(sequence)) return;
        format = decideFormat({ explicit: descriptor.format, name: bytes.name, data: bytes.data }, (name) =>
          this.loaders.has(name),
        );
        const loader = format === null ? undefined : this.loaders.get(format);
        if (format === null || !loader) {
          throw new ModelLoadError('unsupported-format', 'The model format is not supported.');
        }
        try {
          root = await loader.load(bytes.data, { basePath: bytes.basePath, signal: controller.signal });
        } catch (error) {
          if (isAbortError(error)) throw error;
          throw new ModelLoadError('parse', `The ${format} model could not be read.`, error);
        }
      }
      // A load that was superseded, or finished after the viewer was destroyed, is released
      // without touching the scene.
      if (this.isStale(sequence)) {
        if (root !== this.modelRoot) disposeModel(root);
        return;
      }
      this.activeLoad = null;
      this.installModel(root, format, descriptor, options);
    } catch (error) {
      if (this.isStale(sequence) || isAbortError(error)) return;
      this.activeLoad = null;
      this.setState({ loading: false });
      this.emit(
        'loadError',
        error instanceof ModelLoadError ? error : new ModelLoadError('parse', 'The model could not be loaded.', error),
      );
    }
  }

  private onDownloadProgress(sequence: number, progress: DownloadProgress): void {
    if (this.isStale(sequence)) return;
    const percent = progressPercent(progress);
    if (percent !== null) this.setState({ progress: percent });
    this.emit('loadProgress', progress);
  }

  /** Puts a loaded model into the scene (VW-79). */
  private installModel(
    root: Object3D,
    format: string | null,
    descriptor: ModelDescriptor,
    options: ModelLoadOptions,
  ): void {
    const scene = this.sceneRef;
    if (!scene) return;

    // 1-2. The previous model leaves the scene and is released.
    if (root === this.modelRoot) {
      // The host handed over the object that is already shown: start again from the transform it
      // had, so that it is not scaled twice.
      scene.remove(root);
      if (this.modelBase) {
        root.position.copy(this.modelBase.position);
        root.scale.copy(this.modelBase.scale);
      }
      this.modelRoot = null;
      this.partIndex = new Map();
    } else {
      this.removeModel();
    }
    root.removeFromParent();
    this.modelBase = { position: root.position.clone(), scale: root.scale.clone() };

    // 3. Length unit, scale and position.
    const unitCm = resolveUnitCm(options.unitCm, descriptor.unitCm, format, this.config.formatUnitCm, this.loaders);
    const scaleFactor = applyModelTransform(root, this.config);
    const millimetersPerUnit = millimetersPerWorldUnit(unitCm, scaleFactor);

    // 4. Camera.
    this.applyLoadPose();

    // 5-6. Part names, keys, materials, shadows, base visibility.
    const parts = collectParts(root);
    nameUnnamedParts(parts, this.config.unnamedPartPrefix);
    this.partIndex = assignPartKeys(parts, this.config.partKeyResolver);
    prepareParts(parts, this.config.keepModelMaterials);

    // 7. Scene.
    scene.add(root);
    this.modelRoot = root;

    // 9-10. Public state and redraw.
    this.setState({ hasModel: true, loading: false, progress: 100, unitCm, scaleFactor, millimetersPerUnit });
    this.loop.shadowsDirty = true;
    this.requestRender();

    // 11. Material engine.
    this.materialEngine.registerModel?.(root, { unitCm });

    // 13-14. Lights and grid follow the model.
    const metrics = this.rig.alignToModel(root);
    this.pipeline.setModelRadius(metrics.radius);
    if (this.grid) this.grid.position.y = metrics.floorY + metrics.radius * this.config.gridLiftRatio;

    this.emit('loadComplete', { partKeys: this.partKeys, unitCm, scaleFactor, millimetersPerUnit });
  }

  private removeModel(): void {
    const root = this.modelRoot;
    if (!root) return;
    this.sceneRef?.remove(root);
    disposeModel(root);
    this.modelRoot = null;
    this.modelBase = null;
    this.partIndex = new Map();
  }

  /** Removes the model (VW-100). Camera, orbit target and grid stay as they are (VW-101). */
  private clearModel(): void {
    this.removeModel();
    this.rig.invalidateContactShadows();
    this.setState({
      hasModel: false,
      loading: false,
      progress: 0,
      unitCm: null,
      scaleFactor: null,
      millimetersPerUnit: this.config.millimetersPerUnit,
    });
    this.loop.shadowsDirty = true;
    this.requestRender();
  }
}
