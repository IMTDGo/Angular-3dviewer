import {
  Color,
  DataTexture,
  EquirectangularReflectionMapping,
  HalfFloatType,
  LinearFilter,
  LinearSRGBColorSpace,
  PMREMGenerator,
  RGBAFormat,
  Scene,
  type Texture,
  type WebGLRenderer,
} from 'three';
import { EnvironmentManager, createEquirectTexture, decodeHdr, type EnvironmentApplyResult } from './environment-manager';
import { createGl, disposeRenderers, fakeFetch, flatHdrImage, settle, tinyHdrFile, type FakeFetch } from './lighting-kit.spec';
import {
  DEFAULT_ENVIRONMENT_PRESETS,
  DEFAULT_RENDER_SETTINGS,
  cloneRenderSettings,
  environmentSourceFromBaseUrl,
  type EnvironmentPreset,
  type EnvSettings,
} from './render-settings';

const preset = (key: string): Readonly<EnvironmentPreset> => DEFAULT_ENVIRONMENT_PRESETS.find((p) => p.key === key)!;
const studio = () => cloneRenderSettings(DEFAULT_RENDER_SETTINGS).studio;
const envSettings = (patch: Partial<EnvSettings> = {}): EnvSettings => ({ ...cloneRenderSettings(DEFAULT_RENDER_SETTINGS).env, ...patch });

describe('EnvironmentManager', () => {
  let renderer: WebGLRenderer;
  let scene: Scene;
  let net: FakeFetch;
  let loading: boolean[];
  let manager: EnvironmentManager;

  function setup(): boolean {
    const gl = createGl(32, 32);
    if (!gl) return false;
    renderer = gl;
    scene = new Scene();
    net = fakeFetch();
    loading = [];
    manager = new EnvironmentManager({
      source: environmentSourceFromBaseUrl('hdri'),
      fetch: net.fetch,
      decode: () => flatHdrImage(1, 0.5, 0.25),
      onLoadingChange: (value) => loading.push(value),
    });
    manager.init(renderer, scene);
    return true;
  }

  afterEach(() => {
    manager?.dispose();
    disposeRenderers();
  });

  it('LR-131 LR-146 bakes the studio at once, without ever reporting a download', async () => {
    if (!setup()) return;
    const result = manager.apply(preset('studio'), studio());
    // Done before the call returns.
    expect(scene.environment).not.toBeNull();
    expect(manager.builds).toBe(1);
    expect(await result).toEqual({ applied: true });
    expect(loading).toEqual([]);
    expect(net.calls).toEqual([]);
    expect(scene.environment).toBe(manager.environmentTarget!.texture);
    expect(manager.environmentTarget!.texture.type).toBe(HalfFloatType);
  });

  it('LR-147 the hidden reference preset bakes the built-in room', async () => {
    if (!setup()) return;
    const fromScene = spyOn(PMREMGenerator.prototype, 'fromScene').and.callThrough();
    expect(await manager.apply(preset('room-legacy'), studio())).toEqual({ applied: true });
    expect(fromScene.calls.mostRecent().args[1]).toBe(0.04);
    await manager.apply(preset('studio'), studio());
    expect(fromScene.calls.mostRecent().args[1]).toBe(0.02);
    expect(scene.environment).not.toBeNull();
  });

  it('LR-154 LR-20 LR-155 decodes a Radiance file into a linear, half-float equirectangular texture', async () => {
    const image = await decodeHdr(tinyHdrFile());
    expect([image.width, image.height]).toEqual([4, 2]);
    expect(image.data).toBeInstanceOf(Uint16Array);
    expect(image.data.length).toBe(4 * 2 * 4);

    const texture = createEquirectTexture(image);
    expect(texture).toBeInstanceOf(DataTexture);
    expect([texture.type, texture.format]).toEqual([HalfFloatType, RGBAFormat]);
    expect(texture.colorSpace).toBe(LinearSRGBColorSpace);
    expect(texture.mapping).toBe(EquirectangularReflectionMapping);
    expect([texture.minFilter, texture.magFilter, texture.generateMipmaps, texture.flipY]).toEqual([LinearFilter, LinearFilter, false, true]);
    texture.dispose();
  });

  it('LR-152 LR-156 LR-157 LR-162 loads an image from an address, filters it and keeps the original for the background', async () => {
    if (!setup()) return;
    manager.updateLive(envSettings({ asBackground: true }));
    const fromEquirect = spyOn(PMREMGenerator.prototype, 'fromEquirectangular').and.callThrough();
    const result = manager.apply(preset('sunset'), studio());
    expect(manager.loading).toBeTrue();
    expect(scene.environment).toBeNull();
    await settle();
    expect(net.calls).toEqual(['hdri/venice_sunset_1k.hdr']);
    net.answer('hdri/venice_sunset_1k.hdr');
    expect(await result).toEqual({ applied: true });

    expect(manager.loading).toBeFalse();
    expect(loading).toEqual([true, false]);
    expect(fromEquirect).toHaveBeenCalledTimes(1);
    const original = fromEquirect.calls.mostRecent().args[0] as Texture;
    expect(scene.environment).toBe(manager.environmentTarget!.texture);
    expect(scene.background).toBe(original);
    expect(manager.cachedKeys).toEqual(['hdri/venice_sunset_1k.hdr']);
  });

  it('LR-152 LR-158 accepts a Blob or an ArrayBuffer and caches those under the preset key', async () => {
    if (!setup()) return;
    const fromBlob: EnvironmentPreset = { ...preset('night'), key: 'mine', source: new Blob([new Uint8Array(4)]) };
    const fromBuffer: EnvironmentPreset = { ...preset('night'), key: 'yours', source: new ArrayBuffer(4) };
    expect(await manager.apply(fromBlob, studio())).toEqual({ applied: true });
    expect(await manager.apply(fromBuffer, studio())).toEqual({ applied: true });
    expect(manager.cachedKeys.sort()).toEqual(['mine', 'yours']);
    expect(net.calls).toEqual([]);
    expect(manager.fetches).toBe(2);
    // Again: no second read.
    await manager.apply(fromBlob, studio());
    expect(manager.fetches).toBe(2);
  });

  it('LR-158 LR-159 LR-160 LR-162 a cached image is neither downloaded nor decoded again, but filtered anew each time', async () => {
    if (!setup()) return;
    const first = manager.apply(preset('sunset'), studio());
    await settle();
    net.answer('hdri/venice_sunset_1k.hdr');
    await first;
    await manager.apply(preset('studio'), studio());
    loading.length = 0;
    const builds = manager.builds;

    const again = manager.apply(preset('sunset'), studio());
    // From the cache: done at once, and never reported as loading.
    expect(manager.isReady(preset('sunset'))).toBeTrue();
    expect(scene.environment).toBe(manager.environmentTarget!.texture);
    expect(await again).toEqual({ applied: true });
    expect(loading).toEqual([]);
    expect(net.calls.length).toBe(1);
    expect(manager.fetches).toBe(1);
    expect(manager.builds).toBe(builds + 1);
    // Still cached after switching away and back.
    await manager.apply(preset('studio'), studio());
    expect(manager.cachedKeys).toEqual(['hdri/venice_sunset_1k.hdr']);
  });

  it('LR-161 creates one filter generator on first use and keeps it', async () => {
    if (!setup()) return;
    const compile = spyOn(PMREMGenerator.prototype, 'compileEquirectangularShader').and.callThrough();
    expect(compile).not.toHaveBeenCalled();
    await manager.apply(preset('studio'), studio());
    await manager.apply(preset('room-legacy'), studio());
    await manager.apply(preset('studio'), studio());
    expect(compile).toHaveBeenCalledTimes(1);
  });

  it('LR-163 LR-164 a slower, older request leaves the scene to the newer one; both images end up cached', async () => {
    if (!setup()) return;
    const slow = manager.apply(preset('sunset'), studio());
    const fast = manager.apply(preset('night'), studio());
    await settle();
    net.answer('hdri/moonless_golf_1k.hdr');
    expect(await fast).toEqual({ applied: true });
    const mounted = scene.environment;
    const builds = manager.builds;

    net.answer('hdri/venice_sunset_1k.hdr');
    expect(await slow).toEqual({ applied: false, reason: 'superseded' });
    expect(scene.environment).toBe(mounted);
    // Nothing was filtered for the request that lost, so nothing is left to free.
    expect(manager.builds).toBe(builds);
    expect(manager.cachedKeys.sort()).toEqual(['hdri/moonless_golf_1k.hdr', 'hdri/venice_sunset_1k.hdr']);
    expect(manager.loading).toBeFalse();
  });

  it('LR-163 a generated environment supersedes a download in progress', async () => {
    if (!setup()) return;
    const slow = manager.apply(preset('sunset'), studio());
    expect(manager.loading).toBeTrue();
    await manager.apply(preset('studio'), studio());
    expect(manager.loading).toBeFalse();
    const mounted = scene.environment;
    await settle();
    net.answer('hdri/venice_sunset_1k.hdr');
    expect(await slow).toEqual({ applied: false, reason: 'superseded' });
    expect(scene.environment).toBe(mounted);
    expect(loading).toEqual([true, false]);
  });

  it('LR-165 LR-166 mounts the new map before the old one is freed, and never frees a cached background', async () => {
    if (!setup()) return;
    manager.updateLive(envSettings({ asBackground: true }));
    const first = manager.apply(preset('sunset'), studio());
    await settle();
    net.answer('hdri/venice_sunset_1k.hdr');
    await first;
    const oldTarget = manager.environmentTarget!;
    const background = scene.background as Texture;
    let environmentAtDispose: Texture | null | undefined;
    oldTarget.addEventListener('dispose', () => (environmentAtDispose = scene.environment));
    let backgroundFreed = 0;
    background.addEventListener('dispose', () => backgroundFreed++);

    await manager.apply(preset('studio'), studio());

    expect(environmentAtDispose).toBe(manager.environmentTarget!.texture);
    expect(environmentAtDispose).not.toBe(oldTarget.texture);
    expect(backgroundFreed).toBe(0);
    expect(manager.isReady(preset('sunset'))).toBeTrue();
  });

  it('LR-167 a failed download keeps the environment and background, ends loading and reports the failure', async () => {
    if (!setup()) return;
    manager.updateLive(envSettings());
    await manager.apply(preset('studio'), studio());
    const environment = scene.environment;
    const background = scene.background;

    const failing = manager.apply(preset('sunset'), studio());
    await settle();
    net.answer('hdri/venice_sunset_1k.hdr', null);
    const result = (await failing) as Extract<EnvironmentApplyResult, { reason: 'failed' }>;
    expect([result.applied, result.reason]).toEqual([false, 'failed']);
    expect(String(result.error)).toContain('404');
    expect(scene.environment).toBe(environment);
    expect(scene.background).toBe(background);
    expect(manager.loading).toBeFalse();
    expect(loading).toEqual([true, false]);

    // Without any source for the image the request fails too.
    const lonely = new EnvironmentManager({ fetch: net.fetch });
    lonely.init(renderer, scene);
    expect(lonely.canResolve(preset('sunset'))).toBeFalse();
    expect(lonely.canResolve(preset('studio'))).toBeTrue();
    const missing = await lonely.apply(preset('sunset'), studio());
    expect(missing.applied).toBeFalse();
  });

  it('LR-168 LR-169 strength and rotation go straight to the scene', async () => {
    if (!setup()) return;
    manager.updateLive(envSettings({ strength: 0.72, yawDeg: 90 }));
    expect(scene.environmentIntensity).toBe(0.72);
    expect(scene.environmentRotation.toArray().slice(0, 3)).toEqual([0, Math.PI / 2, 0]);
    expect(scene.backgroundRotation.toArray().slice(0, 3)).toEqual([0, Math.PI / 2, 0]);
    manager.updateLive(envSettings());
    expect(scene.environmentRotation.y).toBeCloseTo((-68 * Math.PI) / 180, 12);
  });

  it('LR-170 LR-171 LR-172 LR-174 the background is the image when asked for and available, else one reused color', async () => {
    if (!setup()) return;
    // A generated environment has no image: the background is the solid color whatever is asked.
    manager.updateLive(envSettings({ asBackground: true, solidColor: '#102030', backgroundSoftness: 0.4, backgroundLevel: 2 }));
    await manager.apply(preset('studio'), studio());
    const solid = scene.background as Color;
    expect(solid.getHexString()).toBe('102030');
    expect([scene.backgroundBlurriness, scene.backgroundIntensity]).toEqual([0, 1]);

    const request = manager.apply(preset('sunset'), studio());
    await settle();
    net.answer('hdri/venice_sunset_1k.hdr');
    await request;
    expect((scene.background as Texture).isTexture).toBeTrue();
    expect([scene.backgroundBlurriness, scene.backgroundIntensity]).toEqual([0.4, 2]);

    manager.updateLive(envSettings({ asBackground: false, solidColor: '#e8e8e8', backgroundSoftness: 0.4, backgroundLevel: 2 }));
    expect(scene.background).toBe(solid);
    expect(solid.getHexString()).toBe('e8e8e8');
    expect([scene.backgroundBlurriness, scene.backgroundIntensity]).toEqual([0, 1]);
  });

  it('LR-173 a hundred live updates build nothing', async () => {
    if (!setup()) return;
    await manager.apply(preset('studio'), studio());
    const builds = manager.builds;
    const textures = renderer.info.memory.textures;
    const target = manager.environmentTarget;
    for (let i = 0; i < 100; i++) manager.updateLive(envSettings({ strength: i / 100, yawDeg: i * 3 }));
    expect(manager.builds).toBe(builds);
    expect(manager.environmentTarget).toBe(target);
    expect(renderer.info.memory.textures).toBe(textures);
    expect(scene.environmentIntensity).toBe(0.99);
    expect(scene.environmentRotation.y).toBeCloseTo((297 * Math.PI) / 180, 12);
  });

  it('LR-357 makes the current map again on request', async () => {
    if (!setup()) return;
    manager.updateLive(envSettings({ asBackground: true }));
    const request = manager.apply(preset('sunset'), studio());
    await settle();
    net.answer('hdri/venice_sunset_1k.hdr');
    await request;
    const before = manager.environmentTarget;
    const background = scene.background;
    manager.regenerate();
    expect(manager.environmentTarget).not.toBe(before);
    expect(scene.environment).toBe(manager.environmentTarget!.texture);
    expect(scene.background).toBe(background);
    expect(net.calls.length).toBe(1);
  });

  it('LR-369 LR-374 dispose clears the scene and the cache; a download that ends later changes nothing', async () => {
    if (!setup()) return;
    const cachedRequest = manager.apply(preset('night'), studio());
    await settle();
    net.answer('hdri/moonless_golf_1k.hdr');
    await cachedRequest;
    const target = manager.environmentTarget!;
    const cached = scene.background;
    manager.updateLive(envSettings({ asBackground: true }));
    const image = scene.background as Texture;
    expect(image.isTexture).toBeTrue();
    expect(cached).not.toBe(image);
    let freed = 0;
    target.addEventListener('dispose', () => freed++);
    image.addEventListener('dispose', () => freed++);
    const disposeGenerator = spyOn(PMREMGenerator.prototype, 'dispose').and.callThrough();

    const late = manager.apply(preset('sunset'), studio());
    await settle();
    manager.dispose();
    expect(scene.environment).toBeNull();
    expect(scene.background).toBeNull();
    expect(freed).toBe(2);
    expect(disposeGenerator).toHaveBeenCalledTimes(1);
    expect(manager.cachedKeys).toEqual([]);

    net.answer('hdri/venice_sunset_1k.hdr');
    expect(await late).toEqual({ applied: false, reason: 'superseded' });
    expect(scene.environment).toBeNull();
    expect(manager.cachedKeys).toEqual([]);
    expect(manager.loading).toBeFalse();
  });
});
