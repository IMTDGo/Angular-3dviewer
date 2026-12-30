import {
  ACESFilmicToneMapping,
  AgXToneMapping,
  CineonToneMapping,
  DepthTexture,
  HalfFloatType,
  LinearToneMapping,
  NeutralToneMapping,
  NoToneMapping,
  Vector2,
  WebGLRenderTarget,
  type PerspectiveCamera,
  type Scene,
  type ToneMapping,
  type WebGLRenderer,
} from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { DEFAULT_CAMERA_SETTINGS, cloneCameraSettings, type CameraSettings } from '../viewer/camera-math';
import type { RenderPipeline, ViewerRenderer } from '../viewer/collaborators';
import {
  DEFAULT_RENDER_SETTINGS,
  PIXEL_RATIO_EPSILON,
  QUALITY_TIERS,
  pixelRatioFor,
  type AccumSettings,
  type QualitySettings,
  type QualityTier,
  type ToneCurve,
  type ToneSettings,
} from './render-settings';

/** The tone mapping constant of three.js for each curve (LR-21). */
export const TONE_MAPPINGS: Readonly<Record<ToneCurve, ToneMapping>> = Object.freeze({
  agx: AgXToneMapping,
  aces: ACESFilmicToneMapping,
  neutral: NeutralToneMapping,
  cineon: CineonToneMapping,
  linear: LinearToneMapping,
});

/** Whether the graphics context can draw into half-float buffers. */
export function supportsHalfFloatTargets(renderer: Pick<WebGLRenderer, 'extensions'>): boolean {
  return renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float');
}

export interface StudioPipelineOptions {
  devicePixelRatio?: () => number;
  /** Told once when the post chain cannot be built and the scene is drawn directly instead. */
  onDegraded?: () => void;
}

/**
 * Draws the scene into linear, high-dynamic-range buffers and brings it to the screen: scene,
 * then tone mapping and conversion to sRGB in one place, then anti-aliasing. Tone mapping and
 * exposure are set on the renderer only as the place the output pass reads them from (LR-24).
 */
export class StudioRenderPipeline implements RenderPipeline {
  /** Accumulation over still frames is not part of this pipeline yet. */
  readonly accumulationEnabled = false;
  readonly converged = true;
  readonly shadowSoftness = 0;
  /** Receives a point on the unit disc before each accumulated sample; the rig moves the key light. */
  onLightJitter: ((u: number, v: number) => void) | null = null;

  composer: EffectComposer | null = null;
  scenePass: RenderPass | null = null;
  outputPass: OutputPass | null = null;
  antialiasPass: SMAAPass | null = null;
  /** How many frames were drawn; for tests and diagnostics. */
  frames = 0;

  private readonly devicePixelRatio: () => number;
  private readonly onDegraded: (() => void) | undefined;
  private readonly sizeScratch = new Vector2();
  private renderer: WebGLRenderer | null = null;
  private scene: Scene | null = null;
  private camera: PerspectiveCamera | null = null;
  private tone: ToneSettings = { ...DEFAULT_RENDER_SETTINGS.tone };
  private accum: AccumSettings = { ...DEFAULT_RENDER_SETTINGS.accum };
  private tier: Readonly<QualityTier> = QUALITY_TIERS[DEFAULT_RENDER_SETTINGS.quality.tier];
  private cameraState: CameraSettings = cloneCameraSettings(DEFAULT_CAMERA_SETTINGS);
  private width = 1;
  private height = 1;
  private radius = 1;
  private focus = 0;
  private degradedState = false;

  constructor(options: StudioPipelineOptions = {}) {
    this.devicePixelRatio = options.devicePixelRatio ?? (() => globalThis.devicePixelRatio ?? 1);
    this.onDegraded = options.onDegraded;
  }

  /** True when the post chain could not be built and the scene is drawn straight to the screen. */
  get degraded(): boolean {
    return this.degradedState;
  }

  get idleDelayMs(): number {
    return this.accum.idleDelayMs;
  }

  get cameraSettings(): Readonly<CameraSettings> {
    return this.cameraState;
  }

  get modelRadius(): number {
    return this.radius;
  }

  get focusDepth(): number {
    return this.focus;
  }

  /** The two buffers the passes alternate between: half-float color, each with a depth texture. */
  get buffers(): [WebGLRenderTarget, WebGLRenderTarget] | null {
    return this.composer ? [this.composer.renderTarget1, this.composer.renderTarget2] : null;
  }

  init(renderer: ViewerRenderer, scene: Scene, camera: PerspectiveCamera): void {
    if (this.renderer) return;
    const gl = (this.renderer = renderer as WebGLRenderer);
    this.scene = scene;
    this.camera = camera;
    const size = gl.getSize(this.sizeScratch);
    this.width = Math.max(1, size.x);
    this.height = Math.max(1, size.y);

    if (!supportsHalfFloatTargets(gl)) {
      // No black screen: draw directly and let the renderer do the tone mapping.
      this.degradedState = true;
      this.applyTone();
      this.applyPixelRatio();
      this.onDegraded?.();
      return;
    }

    const ratio = gl.getPixelRatio();
    const w = Math.max(1, Math.round(this.width * ratio));
    const h = Math.max(1, Math.round(this.height * ratio));
    // The composer clones this target, depth texture included, for its second buffer.
    const target = new WebGLRenderTarget(w, h, { type: HalfFloatType, depthTexture: new DepthTexture(w, h) });
    const composer = (this.composer = new EffectComposer(gl, target));
    composer.setPixelRatio(ratio);
    composer.setSize(this.width, this.height);

    this.scenePass = new RenderPass(scene, camera);
    this.outputPass = new OutputPass();
    this.antialiasPass = new SMAAPass(w, h);
    composer.addPass(this.scenePass);
    composer.addPass(this.outputPass);
    composer.addPass(this.antialiasPass);

    this.applyTone();
    this.applyPixelRatio();
  }

  /** Applies tone, quality and accumulation settings; buffers are resized only when the pixel ratio changes. */
  update(tone: Readonly<ToneSettings>, quality: Readonly<QualitySettings>, accum: Readonly<AccumSettings>): void {
    this.tone = { ...tone };
    this.accum = { ...accum };
    this.tier = QUALITY_TIERS[quality.tier] ?? QUALITY_TIERS.standard;
    this.applyTone();
    this.applyPixelRatio();
    this.resetAccumulation();
  }

  setSize(width: number, height: number): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.composer?.setSize(this.width, this.height);
    this.resetAccumulation();
  }

  resetAccumulation(): void {}

  setFocusDepth(depth: number): void {
    this.focus = depth;
  }

  setModelRadius(radius: number): void {
    this.radius = radius;
  }

  setCameraSettings(settings: Readonly<CameraSettings>): void {
    this.cameraState = cloneCameraSettings(settings);
  }

  renderInteractive(): void {
    const renderer = this.renderer;
    if (!renderer || !this.scene || !this.camera) return;
    this.frames++;
    if (!this.composer) {
      renderer.setRenderTarget(null);
      renderer.render(this.scene, this.camera);
      return;
    }
    if (this.antialiasPass) this.antialiasPass.enabled = this.tier.interactiveAA;
    this.composer.render();
  }

  renderAccumulationSample(): void {
    this.renderInteractive();
  }

  replayFrozen(): void {
    this.renderInteractive();
  }

  dispose(): void {
    const renderer = this.renderer;
    if (!renderer) return;
    this.antialiasPass?.dispose();
    this.outputPass?.dispose();
    const composer = this.composer;
    if (composer) {
      composer.renderTarget1.depthTexture?.dispose();
      composer.renderTarget2.depthTexture?.dispose();
      composer.dispose();
    }
    // Leave the renderer as it was found: no tone mapping of its own.
    renderer.toneMapping = NoToneMapping;
    renderer.toneMappingExposure = 1;
    this.composer = null;
    this.scenePass = this.outputPass = this.antialiasPass = null;
    this.renderer = this.scene = this.camera = null;
    this.onLightJitter = null;
    this.degradedState = false;
  }

  private applyTone(): void {
    const renderer = this.renderer;
    if (!renderer) return;
    renderer.toneMapping = TONE_MAPPINGS[this.tone.curve] ?? AgXToneMapping;
    renderer.toneMappingExposure = this.tone.exposure;
  }

  private applyPixelRatio(): void {
    const renderer = this.renderer;
    if (!renderer) return;
    const ratio = pixelRatioFor(this.devicePixelRatio(), this.tier);
    if (Math.abs(ratio - renderer.getPixelRatio()) <= PIXEL_RATIO_EPSILON) return;
    renderer.setPixelRatio(ratio);
    // Resizes both buffers and every pass.
    this.composer?.setPixelRatio(ratio);
  }
}
