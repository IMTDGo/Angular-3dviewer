import {
  ACESFilmicToneMapping,
  AgXToneMapping,
  CineonToneMapping,
  Color,
  DepthTexture,
  HalfFloatType,
  LinearToneMapping,
  Mesh,
  MeshBasicMaterial,
  NeutralToneMapping,
  NoToneMapping,
  PerspectiveCamera,
  PlaneGeometry,
  RGBAFormat,
  Scene,
  Vector2,
  type WebGLRenderer,
} from 'three';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { createGl, disposeRenderers, readCanvasPixel } from './lighting-kit.spec';
import { StudioRenderPipeline, TONE_MAPPINGS, supportsHalfFloatTargets } from './render-pipeline';
import { DEFAULT_RENDER_SETTINGS, type QualityTierName, type ToneSettings } from './render-settings';

const accum = () => ({ ...DEFAULT_RENDER_SETTINGS.accum });
const tone = (patch: Partial<ToneSettings> = {}): ToneSettings => ({ ...DEFAULT_RENDER_SETTINGS.tone, ...patch });

/** A scene that fills the view with one unlit sRGB color. */
function flatScene(color: number): { scene: Scene; camera: PerspectiveCamera } {
  const scene = new Scene();
  scene.background = new Color(0x000000);
  const camera = new PerspectiveCamera(50, 1, 0.1, 100);
  camera.position.set(0, 0, 2);
  const plane = new Mesh(new PlaneGeometry(20, 20), new MeshBasicMaterial({ color }));
  scene.add(plane);
  return { scene, camera };
}

describe('StudioRenderPipeline', () => {
  let pipeline: StudioRenderPipeline;
  let renderer: WebGLRenderer;
  let devicePixelRatio = 1;
  let degradedCalls = 0;

  function setup(width = 64, height = 64, color = 0x808080): { scene: Scene; camera: PerspectiveCamera } | null {
    const gl = createGl(width, height);
    if (!gl) return null;
    renderer = gl;
    devicePixelRatio = 1;
    degradedCalls = 0;
    pipeline = new StudioRenderPipeline({ devicePixelRatio: () => devicePixelRatio, onDegraded: () => degradedCalls++ });
    return flatScene(color);
  }

  afterEach(() => {
    pipeline?.dispose();
    disposeRenderers();
  });

  it('LR-21 maps the five tone curves to their constants', () => {
    expect(TONE_MAPPINGS).toEqual({
      agx: AgXToneMapping,
      aces: ACESFilmicToneMapping,
      neutral: NeutralToneMapping,
      cineon: CineonToneMapping,
      linear: LinearToneMapping,
    });
  });

  it('LR-227 before it is initialized every draw action does nothing and it reports as converged', () => {
    const idle = new StudioRenderPipeline();
    idle.renderInteractive();
    idle.renderAccumulationSample();
    idle.replayFrozen();
    idle.setSize(10, 10);
    idle.dispose();
    expect(idle.frames).toBe(0);
    expect(idle.converged).toBeTrue();
  });

  it('LR-22 LR-24 puts curve and exposure on the renderer, where the output pass reads them', () => {
    const view = setup();
    if (!view) return;
    pipeline.init(renderer, view.scene, view.camera);
    expect([renderer.toneMapping, renderer.toneMappingExposure]).toEqual([AgXToneMapping, 1.1]);
    pipeline.update(tone({ curve: 'neutral', exposure: 1.0 }), { tier: 'standard' }, accum());
    expect([renderer.toneMapping, renderer.toneMappingExposure]).toEqual([NeutralToneMapping, 1.0]);
    pipeline.update(tone({ curve: 'cineon', exposure: 0.5 }), { tier: 'standard' }, accum());
    expect([renderer.toneMapping, renderer.toneMappingExposure]).toEqual([CineonToneMapping, 0.5]);
  });

  it('LR-189 LR-211 LR-212 LR-223 runs scene, output and anti-aliasing passes in that order', () => {
    const view = setup();
    if (!view) return;
    pipeline.init(renderer, view.scene, view.camera);
    const passes = pipeline.composer!.passes;
    expect(passes.length).toBe(3);
    expect(passes[0]).toBeInstanceOf(RenderPass);
    expect(passes[1]).toBeInstanceOf(OutputPass);
    expect(passes[2]).toBeInstanceOf(SMAAPass);
    expect(passes.map((pass) => pass.enabled)).toEqual([true, true, true]);
  });

  it('LR-190 LR-191 LR-347 alternates between two half-float buffers, each with its own depth texture', () => {
    const view = setup(80, 60);
    if (!view) return;
    pipeline.init(renderer, view.scene, view.camera);
    const [first, second] = pipeline.buffers!;
    expect(first).not.toBe(second);
    for (const buffer of [first, second]) {
      expect([buffer.width, buffer.height]).toEqual([80, 60]);
      expect([buffer.texture.type, buffer.texture.format]).toEqual([HalfFloatType, RGBAFormat]);
      expect(buffer.depthTexture).toBeInstanceOf(DepthTexture);
    }
    expect(first.depthTexture).not.toBe(second.depthTexture);
  });

  it('LR-193 LR-224 the last enabled pass draws to the screen; anti-aliasing follows the quality tier', () => {
    const view = setup();
    if (!view) return;
    pipeline.init(renderer, view.scene, view.camera);
    pipeline.renderInteractive();
    expect(pipeline.frames).toBe(1);
    expect(pipeline.antialiasPass!.enabled).toBeTrue();
    expect([pipeline.outputPass!.renderToScreen, pipeline.antialiasPass!.renderToScreen]).toEqual([false, true]);
    expect(renderer.getRenderTarget()).toBeNull();
  });

  it('LR-23 LR-25 tone mapping and the conversion to sRGB happen once, in the output pass', () => {
    const view = setup();
    if (!view) return;
    pipeline.init(renderer, view.scene, view.camera);
    pipeline.update(tone({ curve: 'linear', exposure: 1 }), { tier: 'standard' }, accum());
    pipeline.renderInteractive();
    const plain = readCanvasPixel(renderer, 32, 32);
    for (const channel of plain.slice(0, 3)) expect(Math.abs(channel - 128)).toBeLessThanOrEqual(1);

    pipeline.update(tone({ curve: 'linear', exposure: 2 }), { tier: 'standard' }, accum());
    pipeline.renderInteractive();
    const doubled = readCanvasPixel(renderer, 32, 32);
    // Linear value doubled, then encoded: about 176. Twice-applied exposure would give about 239.
    for (const channel of doubled.slice(0, 3)) expect(Math.abs(channel - 176)).toBeLessThanOrEqual(2);
  });

  it('LR-27 the background goes through exposure and tone mapping like the rest of the scene', () => {
    const view = setup();
    if (!view) return;
    view.scene.clear();
    view.scene.background = new Color(0x808080);
    pipeline.init(renderer, view.scene, view.camera);
    pipeline.update(tone({ curve: 'linear', exposure: 1 }), { tier: 'standard' }, accum());
    pipeline.renderInteractive();
    expect(Math.abs(readCanvasPixel(renderer, 32, 32)[0]! - 128)).toBeLessThanOrEqual(1);
    pipeline.update(tone({ curve: 'linear', exposure: 2 }), { tier: 'standard' }, accum());
    pipeline.renderInteractive();
    expect(Math.abs(readCanvasPixel(renderer, 32, 32)[0]! - 176)).toBeLessThanOrEqual(2);
    pipeline.update(tone({ curve: 'agx', exposure: 1 }), { tier: 'standard' }, accum());
    pipeline.renderInteractive();
    expect(readCanvasPixel(renderer, 32, 32)[0]).not.toBe(128);
  });

  it('LR-21 the curves give different pictures of the same bright color', () => {
    const view = setup(64, 64, 0xf0f0f0);
    if (!view) return;
    pipeline.init(renderer, view.scene, view.camera);
    const seen: Record<string, number> = {};
    for (const curve of ['linear', 'agx', 'aces', 'neutral', 'cineon'] as const) {
      pipeline.update(tone({ curve, exposure: 1 }), { tier: 'standard' }, accum());
      pipeline.renderInteractive();
      seen[curve] = readCanvasPixel(renderer, 32, 32)[0]!;
    }
    expect(Math.abs(seen['linear']! - 240)).toBeLessThanOrEqual(1);
    expect(new Set(Object.values(seen)).size).toBeGreaterThanOrEqual(4);
    for (const curve of ['agx', 'aces', 'cineon']) expect(seen[curve]).withContext(curve).toBeLessThan(seen['linear']!);
  });

  it('LR-340 LR-341 sets the drawing buffer from the device pixel ratio and the quality tier', () => {
    const view = setup(80, 60);
    if (!view) return;
    devicePixelRatio = 2;
    pipeline.init(renderer, view.scene, view.camera);
    const size = new Vector2();
    const expected: Record<QualityTierName, [number, number]> = {
      economy: [68, 51],
      standard: [80, 60],
      high: [160, 120],
    };
    for (const tier of ['economy', 'standard', 'high'] as const) {
      pipeline.update(tone(), { tier }, accum());
      expect(renderer.getDrawingBufferSize(size).toArray()).withContext(tier).toEqual(expected[tier]);
      const buffer = pipeline.buffers![0];
      expect([buffer.width, buffer.height]).withContext(`${tier} buffers`).toEqual(expected[tier]);
      pipeline.renderInteractive();
    }

    // The same ratio again is not applied a second time.
    const setPixelRatio = spyOn(renderer, 'setPixelRatio').and.callThrough();
    pipeline.update(tone(), { tier: 'high' }, accum());
    expect(setPixelRatio).not.toHaveBeenCalled();
  });

  it('LR-342 the pixel ratio is worked out when settings are applied, not when the device ratio changes', () => {
    const view = setup(80, 60);
    if (!view) return;
    pipeline.init(renderer, view.scene, view.camera);
    pipeline.update(tone(), { tier: 'high' }, accum());
    expect(renderer.getPixelRatio()).toBe(1);
    devicePixelRatio = 2;
    pipeline.setSize(100, 60);
    pipeline.renderInteractive();
    expect(renderer.getPixelRatio()).toBe(1);
    pipeline.update(tone(), { tier: 'high' }, accum());
    expect(renderer.getPixelRatio()).toBe(2);
  });

  it('LR-353 LR-354 a new size resizes both buffers to the size times the pixel ratio, never below one pixel', () => {
    const view = setup(80, 60);
    if (!view) return;
    devicePixelRatio = 2;
    pipeline.init(renderer, view.scene, view.camera);
    pipeline.update(tone(), { tier: 'high' }, accum());
    renderer.setSize(100, 60, false);
    pipeline.setSize(100, 60);
    for (const buffer of pipeline.buffers!) expect([buffer.width, buffer.height]).toEqual([200, 120]);
    pipeline.setSize(0, 0);
    for (const buffer of pipeline.buffers!) expect([buffer.width, buffer.height]).toEqual([2, 2]);
  });

  it('LR-349 without half-float buffers it draws straight to the screen and says so, instead of showing black', () => {
    const view = setup();
    if (!view) return;
    expect(supportsHalfFloatTargets(renderer)).toBeTrue();
    spyOn(renderer.extensions, 'has').and.returnValue(false);
    pipeline.init(renderer, view.scene, view.camera);
    expect(pipeline.degraded).toBeTrue();
    expect(degradedCalls).toBe(1);
    expect(pipeline.composer).toBeNull();

    pipeline.update(tone({ curve: 'linear', exposure: 1 }), { tier: 'standard' }, accum());
    expect(renderer.toneMapping).toBe(LinearToneMapping);
    pipeline.renderInteractive();
    const pixel = readCanvasPixel(renderer, 32, 32);
    for (const channel of pixel.slice(0, 3)) expect(Math.abs(channel - 128)).toBeLessThanOrEqual(1);
  });

  it('LR-367 dispose frees the passes, both buffers and their depth textures', () => {
    const view = setup();
    if (!view) return;
    pipeline.init(renderer, view.scene, view.camera);
    pipeline.renderInteractive();
    const freed: string[] = [];
    const [first, second] = pipeline.buffers!;
    first.addEventListener('dispose', () => freed.push('buffer'));
    second.addEventListener('dispose', () => freed.push('buffer'));
    first.depthTexture!.addEventListener('dispose', () => freed.push('depth'));
    second.depthTexture!.addEventListener('dispose', () => freed.push('depth'));
    const smaa = spyOn(pipeline.antialiasPass!, 'dispose').and.callThrough();
    const output = spyOn(pipeline.outputPass!, 'dispose').and.callThrough();

    pipeline.dispose();
    expect(freed.filter((entry) => entry === 'buffer').length).toBe(2);
    expect(freed.filter((entry) => entry === 'depth').length).toBeGreaterThanOrEqual(2);
    expect(smaa).toHaveBeenCalledTimes(1);
    expect(output).toHaveBeenCalledTimes(1);
    expect(pipeline.composer).toBeNull();
    expect(renderer.toneMapping).toBe(NoToneMapping);
    // Safe to call again, and nothing is drawn afterwards.
    pipeline.dispose();
    pipeline.renderInteractive();
    expect(pipeline.frames).toBe(1);
  });
});
