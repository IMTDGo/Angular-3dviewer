import { ColorManagement, PerspectiveCamera, Scene, type Mesh, type Texture, type WebGLRenderer } from 'three';
import type { LightingContext } from '../viewer/collaborators';
import { createGl, disposeRenderers, fakeFetch, flatHdrImage, scenarioBox, settle, waitFor, type FakeFetch } from './lighting-kit.spec';
import {
  DEFAULT_LIGHT_GROUPS,
  DEFAULT_RENDER_SETTINGS,
  cloneRenderSettings,
  environmentSourceFromBaseUrl,
  sameRenderSettings,
} from './render-settings';
import { StudioLighting, type EnvironmentError, type LightingState, type StudioLightingOptions } from './studio-lighting';

const SUNSET = 'hdri/venice_sunset_1k.hdr';
const NIGHT = 'hdri/moonless_golf_1k.hdr';

describe('StudioLighting', () => {
  let renderer: WebGLRenderer;
  let scene: Scene;
  let camera: PerspectiveCamera;
  let net: FakeFetch;
  let lighting: StudioLighting;
  let context: LightingContext;
  let log: string[];
  let states: LightingState[];
  let errors: EnvironmentError[];

  /** Creates the lighting without initializing it. Returns false when WebGL is missing. */
  function create(options: StudioLightingOptions = {}): boolean {
    const gl = createGl(64, 64);
    if (!gl) return false;
    renderer = gl;
    scene = new Scene();
    camera = new PerspectiveCamera(50, 1, 0.1, 100);
    camera.position.set(0, 0, 6);
    net = fakeFetch();
    log = [];
    states = [];
    errors = [];
    lighting = new StudioLighting({
      environmentSource: environmentSourceFromBaseUrl('hdri'),
      fetch: net.fetch,
      decodeHdr: () => flatHdrImage(1, 0.5, 0.25),
      devicePixelRatio: () => 1,
      ...options,
    });
    lighting.subscribe((state) => states.push(state));
    lighting.onEnvironmentError((error) => errors.push(error));
    context = {
      renderer,
      scene,
      camera,
      requestRender: () => log.push('render'),
      invalidateShadows: () => log.push('shadows'),
    };
    return true;
  }

  function setup(options: StudioLightingOptions = {}): boolean {
    if (!create(options)) return false;
    lighting.init(context);
    log.length = 0;
    states.length = 0;
    return true;
  }

  /** Records the order in which the parts are driven. */
  function watchParts(): void {
    spyOn(lighting.rig, 'update').and.callFake((...args) => {
      log.push('rig');
      (Object.getPrototypeOf(lighting.rig) as typeof lighting.rig).update.apply(lighting.rig, args);
    });
    spyOn(lighting.surface, 'apply').and.callFake((...args) => {
      log.push('surface');
      (Object.getPrototypeOf(lighting.surface) as typeof lighting.surface).apply.apply(lighting.surface, args);
    });
    spyOn(lighting.pipeline, 'update').and.callFake((...args) => {
      log.push('pipeline');
      (Object.getPrototypeOf(lighting.pipeline) as typeof lighting.pipeline).update.apply(lighting.pipeline, args);
    });
    spyOn(lighting.environment, 'updateLive').and.callFake((...args) => {
      log.push('env');
      (Object.getPrototypeOf(lighting.environment) as typeof lighting.environment).updateLive.apply(lighting.environment, args);
    });
  }

  afterEach(() => {
    lighting?.dispose();
    disposeRenderers();
  });

  it('LR-15 LR-177 LR-365 init adds the rig, builds the post chain, links the light jitter, then applies default settings and environment', () => {
    if (!create()) return;
    ColorManagement.enabled = false;
    const order: string[] = [];
    spyOn(lighting.rig, 'attach').and.callFake((...args) => {
      order.push('rig');
      (Object.getPrototypeOf(lighting.rig) as typeof lighting.rig).attach.apply(lighting.rig, args);
    });
    spyOn(lighting.pipeline, 'init').and.callFake((...args) => {
      order.push('pipeline');
      (Object.getPrototypeOf(lighting.pipeline) as typeof lighting.pipeline).init.apply(lighting.pipeline, args);
    });
    spyOn(lighting.pipeline, 'update').and.callFake((...args) => {
      order.push('settings');
      (Object.getPrototypeOf(lighting.pipeline) as typeof lighting.pipeline).update.apply(lighting.pipeline, args);
    });
    spyOn(lighting.environment, 'apply').and.callFake((...args) => {
      order.push('environment');
      return (Object.getPrototypeOf(lighting.environment) as typeof lighting.environment).apply.apply(lighting.environment, args);
    });

    lighting.init(context);

    expect(order).toEqual(['rig', 'pipeline', 'settings', 'environment']);
    expect(ColorManagement.enabled).toBeTrue();
    expect(lighting.rig.caster.parent).toBe(scene);
    expect(lighting.pipeline.composer).not.toBeNull();
    expect(scene.environment).not.toBeNull();
    expect([lighting.state.environment, lighting.state.lightGroup]).toEqual(['studio', 'studio-standard']);
    expect(sameRenderSettings(lighting.settings, DEFAULT_RENDER_SETTINGS)).toBeTrue();
    expect(log).toContain('render');

    // The jitter the pipeline asks for reaches the key light, scaled by the penumbra in effect.
    const base = lighting.rig.casterBasePosition.clone();
    lighting.pipeline.onLightJitter!(1, 0);
    expect(lighting.rig.caster.position.distanceTo(base)).toBeCloseTo(0.48, 6);
    lighting.rig.resetJitter();
  });

  it('LR-06 nothing is written to browser storage', async () => {
    if (!create()) return;
    const local = spyOn(Storage.prototype, 'setItem').and.callThrough();
    lighting.init(context);
    await lighting.selectLightGroup('dramatic');
    await lighting.selectEnvironment('room-legacy');
    lighting.updateSettings((draft) => (draft.tone.exposure = 2));
    expect(local).not.toHaveBeenCalled();
  });

  it('LR-07 LR-188 lists the presets and light groups a menu shows, and the keys in use', () => {
    if (!setup()) return;
    expect(lighting.environments()).toEqual([
      { key: 'studio', label: 'Studio', category: 'procedural' },
      { key: 'photo-studio', label: 'Photo studio', category: 'indoor' },
      { key: 'sunset', label: 'Sunset', category: 'outdoor' },
      { key: 'forest-sunrise', label: 'Forest sunrise', category: 'outdoor' },
      { key: 'overcast', label: 'Overcast', category: 'outdoor' },
      { key: 'sunny', label: 'Sunny day', category: 'outdoor' },
      { key: 'beach-sunrise', label: 'Beach sunrise', category: 'outdoor' },
      { key: 'night', label: 'Night', category: 'outdoor' },
    ]);
    expect(lighting.lightGroups().map((group) => group.key)).toEqual(DEFAULT_LIGHT_GROUPS.map((group) => group.key));
    expect(lighting.lightGroups().every((group) => group.label.length > 0 && group.description.length > 0)).toBeTrue();
    expect(lighting.state).toEqual({ environment: 'studio', lightGroup: 'studio-standard', environmentLoading: false, degraded: false });

    // Without a source for the images only the generated environment can be offered.
    const bare = new StudioLighting();
    expect(bare.environments().map((entry) => entry.key)).toEqual(['studio']);
    bare.dispose();
  });

  it('LR-08 LR-11 applies a whole set in order: rig, surface, pipeline, environment values, then shadows and a redraw', async () => {
    if (!setup()) return;
    watchParts();
    const reset = spyOn(lighting.pipeline, 'resetAccumulation').and.callThrough();
    await lighting.selectLightGroup('dramatic');
    expect(log.slice(0, 6)).toEqual(['rig', 'surface', 'pipeline', 'env', 'shadows', 'render']);
    expect(reset).toHaveBeenCalled();
  });

  it('LR-178 LR-181 LR-182 LR-183 choosing a generated environment shows at once, changes only what follows from it, and rebuilds every time', async () => {
    if (!setup()) return;
    await lighting.selectLightGroup('dramatic');
    const before = lighting.settings;
    const builds = lighting.environment.builds;
    watchParts();
    log.length = 0;

    const done = lighting.selectEnvironment('room-legacy');
    // State first, then settings and environment, all before the call returns.
    expect(lighting.state.environment).toBe('room-legacy');
    expect(lighting.settings.env.source).toBe('room-legacy');
    expect(lighting.environment.builds).toBe(builds + 1);
    expect(log.slice(0, 6)).toEqual(['rig', 'surface', 'pipeline', 'env', 'shadows', 'render']);
    expect(await done).toBeTrue();
    expect(log[log.length - 1]).toBe('render');

    const after = lighting.settings;
    after.env.source = before.env.source;
    expect(sameRenderSettings(after, before)).toBeTrue();

    // The same preset again is not skipped.
    expect(await lighting.selectEnvironment('room-legacy')).toBeTrue();
    expect(lighting.environment.builds).toBe(builds + 2);
    // An unknown key changes nothing.
    expect(await lighting.selectEnvironment('nowhere')).toBeFalse();
    expect(lighting.state.environment).toBe('room-legacy');
  });

  it('LR-187 LR-376 while an image downloads nothing changes except the chosen key and the loading flag', async () => {
    if (!setup()) return;
    const environment = scene.environment;
    const background = scene.background;
    const done = lighting.selectEnvironment('sunset');
    await settle();

    expect(lighting.state).toEqual({ environment: 'sunset', lightGroup: 'studio-standard', environmentLoading: true, degraded: false });
    const settings = lighting.settings;
    expect([settings.env.source, settings.env.asBackground, settings.rig.floor.mode, settings.rig.lights]).toEqual(['studio', false, 'paper', 'full']);
    expect([lighting.rig.paper.visible, lighting.rig.fill.visible, lighting.rig.rim.visible, lighting.rig.caster.intensity]).toEqual([true, true, true, 4.2]);
    expect(scene.environment).toBe(environment);
    expect(scene.background).toBe(background);
    expect(net.calls).toEqual([SUNSET]);

    net.answer(SUNSET);
    await done;
  });

  it('LR-377 when the image is ready, settings, rig, ground and environment switch together', async () => {
    if (!setup()) return;
    const oldEnvironment = scene.environment;
    const done = lighting.selectEnvironment('sunset');
    await settle();

    // What the scene looks like right after the settings change, before anything else can run.
    let mountedWithSettings: boolean | null = null;
    const update = lighting.rig.update.bind(lighting.rig);
    spyOn(lighting.rig, 'update').and.callFake((settings) => {
      update(settings);
      void Promise.resolve().then(() => {
        mountedWithSettings ??= scene.environment !== oldEnvironment;
      });
    });
    log.length = 0;
    net.answer(SUNSET);
    expect(await done).toBeTrue();

    expect(mountedWithSettings).toBeTrue();
    const settings = lighting.settings;
    expect([settings.env.source, settings.env.asBackground, settings.rig.floor.mode, settings.rig.lights]).toEqual(['sunset', true, 'catcher', 'shadow-only']);
    expect([lighting.rig.paper.visible, lighting.rig.catcher.visible, lighting.rig.fill.visible, lighting.rig.rim.visible]).toEqual([false, true, false, false]);
    expect([lighting.rig.caster.intensity, lighting.rig.caster.castShadow]).toEqual([0, true]);
    expect((scene.background as Texture).isTexture).toBeTrue();
    expect(scene.environment).not.toBe(oldEnvironment);
    expect(lighting.state).toEqual({ environment: 'sunset', lightGroup: 'studio-standard', environmentLoading: false, degraded: false });
    expect(log).toContain('shadows');
    expect(log[log.length - 1]).toBe('render');
  });

  it('LR-167 LR-378 a failed download reports it and puts the chosen key back; choosing again retries', async () => {
    if (!setup()) return;
    const environment = scene.environment;
    const done = lighting.selectEnvironment('sunset');
    await settle();
    net.answer(SUNSET, null);
    expect(await done).toBeFalse();

    expect(errors.length).toBe(1);
    expect(errors[0]!.key).toBe('sunset');
    expect(String(errors[0]!.error)).toContain('404');
    expect(lighting.state).toEqual({ environment: 'studio', lightGroup: 'studio-standard', environmentLoading: false, degraded: false });
    expect(lighting.settings.env.source).toBe('studio');
    expect(scene.environment).toBe(environment);
    expect(lighting.rig.paper.visible).toBeTrue();

    const retry = lighting.selectEnvironment('sunset');
    await settle();
    expect(net.calls).toEqual([SUNSET, SUNSET]);
    net.answer(SUNSET);
    expect(await retry).toBeTrue();
    expect(lighting.state.environment).toBe('sunset');
    expect(errors.length).toBe(1);
  });

  it('LR-163 LR-378 a newer choice wins over an older download, whichever ends first', async () => {
    if (!setup()) return;
    const older = lighting.selectEnvironment('sunset');
    const newer = lighting.selectEnvironment('night');
    await settle();
    expect(lighting.state.environment).toBe('night');
    net.answer(NIGHT);
    expect(await newer).toBeTrue();
    net.answer(SUNSET);
    expect(await older).toBeFalse();
    expect(lighting.state.environment).toBe('night');
    expect(lighting.settings.env.source).toBe('night');
    expect(errors).toEqual([]);

    // A generated environment chosen while an image downloads also wins.
    const pending = lighting.selectEnvironment('sunny');
    expect(await lighting.selectEnvironment('studio')).toBeTrue();
    await settle();
    net.answer('hdri/quarry_01_1k.hdr');
    expect(await pending).toBeFalse();
    expect(lighting.state.environment).toBe('studio');
    expect(lighting.settings.env.source).toBe('studio');
  });

  it('LR-184 LR-185 LR-186 a light group replaces the look, keeps the environment and the lens, and filters the cached image again', async () => {
    if (!setup()) return;
    const request = lighting.selectEnvironment('sunset');
    await settle();
    net.answer(SUNSET);
    await request;
    lighting.pipeline.setCameraSettings({ ...lighting.pipeline.cameraSettings, focalLengthMm: 50 });
    const builds = lighting.environment.builds;

    const done = lighting.selectLightGroup('clean-white');
    expect(lighting.state.lightGroup).toBe('clean-white');
    expect(await done).toBeTrue();

    const settings = lighting.settings;
    expect(settings.env.source).toBe('sunset');
    expect(settings.camera.focalLengthMm).toBe(50);
    expect([settings.tone.curve, settings.tone.exposure, settings.env.strength, settings.rig.shadow.strength]).toEqual(['neutral', 1, 1.35, 0.45]);
    expect([settings.rig.lights, settings.rig.floor.mode, settings.env.asBackground]).toEqual(['shadow-only', 'catcher', true]);
    expect(lighting.rig.catcher.material.opacity).toBe(0.45);
    expect(scene.environmentIntensity).toBe(1.35);
    expect(lighting.environment.builds).toBe(builds + 1);
    expect(net.calls).toEqual([SUNSET]);

    // With the generated environment, the studio of the new group is baked.
    await lighting.selectEnvironment('studio');
    const bakes = lighting.environment.builds;
    await lighting.selectLightGroup('dramatic');
    expect(lighting.environment.builds).toBe(bakes + 1);
    expect(lighting.settings.studio.rim.power).toBe(16);
    expect(await lighting.selectLightGroup('nowhere')).toBeFalse();
    expect(lighting.state.lightGroup).toBe('dramatic');
  });

  it('LR-376 a light group chosen while an image downloads keeps both choices', async () => {
    if (!setup()) return;
    const pending = lighting.selectEnvironment('sunset');
    await settle();
    await lighting.selectLightGroup('dramatic');
    expect(lighting.state).toEqual({ environment: 'sunset', lightGroup: 'dramatic', environmentLoading: true, degraded: false });
    expect(lighting.settings.env.source).toBe('studio');
    expect(lighting.settings.tone.exposure).toBe(1.05);

    await settle();
    net.answer(SUNSET);
    await pending;
    await waitFor(() => !lighting.state.environmentLoading);
    expect(net.calls).toEqual([SUNSET]);
    expect(lighting.state).toEqual({ environment: 'sunset', lightGroup: 'dramatic', environmentLoading: false, degraded: false });
    const settings = lighting.settings;
    expect([settings.env.source, settings.rig.lights, settings.tone.exposure]).toEqual(['sunset', 'shadow-only', 1.05]);
  });

  it('LR-179 before init a choice is only recorded', () => {
    if (!create()) return;
    void lighting.selectEnvironment('room-legacy');
    void lighting.selectLightGroup('dramatic');
    expect(lighting.state).toEqual({ environment: 'room-legacy', lightGroup: 'dramatic', environmentLoading: false, degraded: false });
    expect(states.length).toBe(2);
    expect(sameRenderSettings(lighting.settings, DEFAULT_RENDER_SETTINGS)).toBeTrue();
    expect(scene.children.length).toBe(0);
    expect(scene.environment).toBeNull();
    expect(log).toEqual([]);
    expect(net.calls).toEqual([]);
  });

  it('LR-379 init applies the light group and the environment chosen before it', async () => {
    if (!create()) return;
    void lighting.selectEnvironment('room-legacy');
    void lighting.selectLightGroup('dramatic');
    lighting.init(context);

    expect(lighting.state).toEqual({ environment: 'room-legacy', lightGroup: 'dramatic', environmentLoading: false, degraded: false });
    const expected = cloneRenderSettings(DEFAULT_LIGHT_GROUPS.find((group) => group.key === 'dramatic')!.settings);
    expected.env.source = 'room-legacy';
    expect(sameRenderSettings(lighting.settings, expected)).toBeTrue();
    expect(scene.environment).not.toBeNull();
    expect(lighting.rig.caster.intensity).toBe(expected.rig.caster.power);
  });

  it('LR-379 an image chosen before init is downloaded after it, with the default environment meanwhile', async () => {
    if (!create()) return;
    void lighting.selectEnvironment('sunset');
    lighting.init(context);

    expect(scene.environment).not.toBeNull();
    expect(lighting.settings.env.source).toBe('studio');
    expect([lighting.state.environment, lighting.state.environmentLoading]).toEqual(['sunset', true]);
    await settle();
    net.answer(SUNSET);
    await waitFor(() => !lighting.state.environmentLoading);
    expect([lighting.state.environment, lighting.state.environmentLoading]).toEqual(['sunset', false]);
    expect(lighting.settings.env.source).toBe('sunset');
  });

  it('LR-09 LR-10 LR-13 single settings: values update in place, studio changes bake again, derived settings cannot be set', async () => {
    if (!setup()) return;
    const builds = lighting.environment.builds;
    lighting.updateSettings((draft) => {
      draft.env.strength = 0.5;
      draft.tone.exposure = 2;
      draft.rig.caster.power = 1;
    });
    expect(lighting.environment.builds).toBe(builds);
    expect([scene.environmentIntensity, renderer.toneMappingExposure, lighting.rig.caster.intensity]).toEqual([0.5, 2, 1]);
    expect(log.slice(-2)).toEqual(['shadows', 'render']);

    lighting.updateSettings((draft) => (draft.studio.rim.power = 9));
    expect(lighting.environment.builds).toBe(builds + 1);

    // No change: nothing happens.
    log.length = 0;
    lighting.updateSettings((draft) => (draft.studio.rim.power = 9));
    expect(log).toEqual([]);

    lighting.updateSettings((draft) => {
      draft.env.source = 'sunset';
      draft.rig.floor.mode = 'catcher';
      draft.rig.lights = 'shadow-only';
      draft.env.asBackground = true;
      draft.camera.focalLengthMm = 200;
    });
    const settings = lighting.settings;
    expect([settings.env.source, settings.rig.floor.mode, settings.rig.lights, settings.env.asBackground]).toEqual(['studio', 'paper', 'full', false]);
    expect(settings.camera.focalLengthMm).toBe(23.5);
    expect(net.calls).toEqual([]);
  });

  it('LR-42 LR-43 LR-44 LR-316 a new model is adjusted and measured; the radius goes to the pipeline and outside', () => {
    if (!setup()) return;
    const radius = spyOn(lighting.pipeline, 'setModelRadius').and.callThrough();
    const model = scenarioBox();
    scene.add(model);

    const metrics = lighting.modelReady(model);

    expect(metrics.radius).toBeCloseTo(2, 6);
    expect(metrics.floorY).toBeCloseTo(-0.5, 6);
    expect(lighting.metrics).toBe(metrics);
    expect(radius).toHaveBeenCalledOnceWith(metrics.radius);
    const mesh = model.children[0] as Mesh;
    expect([mesh.castShadow, mesh.receiveShadow]).toEqual([true, true]);
    expect(lighting.surface.stats().materials).toBe(1);
    expect(lighting.rig.paper.scale.x).toBeCloseTo(18, 6);
    expect(log).toEqual(['shadows', 'render']);
  });

  it('LR-46 LR-335 when the model leaves, the material list empties and the rig stays where it was', () => {
    if (!setup()) return;
    const model = scenarioBox();
    scene.add(model);
    lighting.modelReady(model);
    const position = lighting.rig.caster.position.clone();
    log.length = 0;

    scene.remove(model);
    lighting.modelRemoved();

    expect(lighting.surface.stats().materials).toBe(0);
    expect(lighting.rig.caster.position.equals(position)).toBeTrue();
    expect(lighting.metrics.radius).toBeCloseTo(2, 6);
    expect(lighting.rig.contact.needsCapture).toBeTrue();
    expect(log).toEqual(['shadows', 'render']);
  });

  it('LR-349 reports when post-processing is unavailable', () => {
    if (!create()) return;
    spyOn(renderer.extensions, 'has').and.returnValue(false);
    lighting.init(context);
    expect(lighting.state.degraded).toBeTrue();
    expect(states.some((state) => state.degraded)).toBeTrue();
    // The scene is still lit.
    expect(scene.environment).not.toBeNull();
  });

  it('LR-357 after the context returns: environment map, shadow map, contact shadows, accumulation, then a redraw', () => {
    if (!setup()) return;
    spyOn(lighting.environment, 'regenerate').and.callFake(() => void log.push('environment'));
    spyOn(lighting.rig, 'invalidateContactShadows').and.callFake(() => void log.push('contact'));
    spyOn(lighting.pipeline, 'resetAccumulation').and.callFake(() => void log.push('accumulation'));
    lighting.contextRestored();
    expect(log).toEqual(['environment', 'shadows', 'contact', 'accumulation', 'render']);
  });

  it('LR-363 leaving neutral lighting restores the rig and asks for a redraw', () => {
    if (!setup()) return;
    const environment = scene.environment;
    const restore = lighting.enterNeutralLighting();
    expect(scene.environment).toBeNull();
    expect(lighting.rig.caster.visible).toBeFalse();
    restore();
    expect(scene.environment).toBe(environment);
    expect(lighting.rig.caster.visible).toBeTrue();
    expect(log).toEqual(['render']);
  });

  it('LR-364 LR-370 LR-372 dispose frees pipeline, rig, environment and the material list, once', () => {
    if (!setup()) return;
    const order: string[] = [];
    spyOn(lighting.pipeline, 'dispose').and.callFake(() => void order.push('pipeline'));
    spyOn(lighting.rig, 'dispose').and.callFake(() => void order.push('rig'));
    spyOn(lighting.environment, 'dispose').and.callFake(() => void order.push('environment'));
    spyOn(lighting.surface, 'clear').and.callFake(() => void order.push('materials'));
    lighting.dispose();
    lighting.dispose();
    expect(order).toEqual(['pipeline', 'rig', 'environment', 'materials']);

    // Never initialized: disposing is harmless.
    const idle = new StudioLighting();
    expect(() => idle.dispose()).not.toThrow();
    expect(() => idle.dispose()).not.toThrow();
  });

  it('LR-374 a download that ends after dispose changes nothing and reports nothing', async () => {
    if (!setup()) return;
    const late = lighting.selectEnvironment('sunset');
    await settle();
    lighting.dispose();
    const stateCount = states.length;
    net.answer(SUNSET);
    expect(await late).toBeFalse();
    expect(scene.environment).toBeNull();
    expect(errors).toEqual([]);
    expect(states.length).toBe(stateCount);
  });

  it('LR-375 creating and disposing it repeatedly leaves no geometry or texture on the renderer', async () => {
    if (!create()) return;
    lighting.dispose();
    const memory = renderer.info.memory;
    const count = () => ({ geometries: memory.geometries, textures: memory.textures, programs: renderer.info.programs!.length });
    // The first round also creates what the renderer keeps for itself, such as its background mesh.
    let start = count();
    for (let round = 0; round < 4; round++) {
      const local = new StudioLighting({
        environmentSource: environmentSourceFromBaseUrl('hdri'),
        fetch: net.fetch,
        decodeHdr: () => flatHdrImage(1, 0.5, 0.25),
        devicePixelRatio: () => 1,
      });
      const localScene = new Scene();
      local.init({ ...context, scene: localScene });
      const model = scenarioBox();
      localScene.add(model);
      local.modelReady(model);
      const request = local.selectEnvironment('sunset');
      await settle();
      net.answer(SUNSET);
      await request;
      renderer.shadowMap.enabled = true;
      local.rig.prepareFrame([]);
      local.pipeline.renderInteractive();
      expect(memory.textures).toBeGreaterThan(start.textures);

      localScene.remove(model);
      local.modelRemoved();
      const mesh = model.children[0] as Mesh;
      mesh.geometry.dispose();
      (mesh.material as { dispose(): void }).dispose();
      local.dispose();
      if (round === 0) start = count();
    }
    expect(count()).toEqual(start);
  });
});
