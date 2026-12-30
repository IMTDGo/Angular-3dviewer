import {
  DEFAULT_ENVIRONMENT_PRESETS,
  DEFAULT_LIGHT_GROUPS,
  DEFAULT_RENDER_SETTINGS,
  PIXEL_RATIO_EPSILON,
  QUALITY_TIERS,
  RENDER_SETTING_GROUPS,
  cloneRenderSettings,
  deriveFromEnvironment,
  diffRenderSettings,
  environmentSourceFromBaseUrl,
  kelvinToLinear,
  kelvinToSrgb,
  pixelRatioFor,
  polarToPosition,
  sameRenderSettings,
  withEnvironment,
  withLightGroup,
  type EnvironmentPreset,
  type LightGroup,
  type RenderSettings,
} from './render-settings';

const preset = (key: string): Readonly<EnvironmentPreset> => DEFAULT_ENVIRONMENT_PRESETS.find((p) => p.key === key)!;
const group = (key: string): Readonly<LightGroup> => DEFAULT_LIGHT_GROUPS.find((g) => g.key === key)!;

function expectTriple(actual: readonly number[], expected: readonly number[], precision = 3): void {
  expect(actual.length).toBe(3);
  actual.forEach((value, i) => expect(value).withContext(`component ${i}`).toBeCloseTo(expected[i]!, precision));
}

function containsOnlyData(value: unknown): boolean {
  if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) return true;
  if (typeof value !== 'object' || Array.isArray(value)) return false;
  if (Object.getPrototypeOf(value) !== Object.prototype) return false;
  return Object.values(value as object).every(containsOnlyData);
}

describe('render settings', () => {
  it('LR-01 groups every setting into nine groups', () => {
    expect(Object.keys(DEFAULT_RENDER_SETTINGS).sort()).toEqual([...RENDER_SETTING_GROUPS].sort());
    expect(RENDER_SETTING_GROUPS).toEqual(['env', 'studio', 'rig', 'camera', 'tone', 'post', 'surface', 'accum', 'quality']);
  });

  it('LR-02 LR-03 holds plain data only and survives a JSON round trip', () => {
    expect(containsOnlyData(DEFAULT_RENDER_SETTINGS)).toBeTrue();
    for (const entry of DEFAULT_LIGHT_GROUPS) {
      expect(containsOnlyData(entry.settings)).withContext(entry.key).toBeTrue();
      const restored = JSON.parse(JSON.stringify(entry.settings)) as RenderSettings;
      expect(sameRenderSettings(restored, entry.settings)).withContext(entry.key).toBeTrue();
    }
  });

  it('LR-04 the default settings are complete and equal the standard studio light group', () => {
    expect(sameRenderSettings(DEFAULT_RENDER_SETTINGS, group('studio-standard').settings)).toBeTrue();
    const d = DEFAULT_RENDER_SETTINGS;
    expect(d.env).toEqual({
      source: 'studio',
      strength: 1,
      yawDeg: -68,
      asBackground: false,
      backgroundSoftness: 0,
      backgroundLevel: 1,
      solidColor: '#1e1e1e',
    });
    expect(d.rig.caster).toEqual({ power: 4.2, azimuthDeg: -168, elevationDeg: 45 });
    expect(d.rig.shadow).toEqual({ strength: 0.7, penumbra: 0.3, resolution: 2048 });
    expect(d.rig.contact).toEqual({ enabled: true, strength: 0.85, blur: 2.2, reach: 0.35 });
    expect(d.rig.floor).toEqual({ enabled: true, mode: 'paper', roughness: 0.9, color: '#2a2a2c' });
    expect(d.tone).toEqual({ curve: 'agx', exposure: 1.1 });
    expect(d.camera.focalLengthMm).toBe(23.5);
    expect(d.camera.worldUnitMm).toBe(25);
    expect(d.surface).toEqual({ anisotropicFiltering: true, envGain: 1, normalGain: 1, roughnessBias: 0, sheenGain: 1 });
    expect(d.accum).toEqual({ enabled: true, sampleCount: 48, idleDelayMs: 180 });
    expect(d.quality).toEqual({ tier: 'standard' });
  });

  it('LR-05 a copy shares nothing with the defaults, which cannot be written to', () => {
    const copy = cloneRenderSettings(DEFAULT_RENDER_SETTINGS);
    copy.rig.caster.power = 99;
    copy.studio.key.width = 1;
    expect(DEFAULT_RENDER_SETTINGS.rig.caster.power).toBe(4.2);
    expect(DEFAULT_RENDER_SETTINGS.studio.key.width).toBe(8.5);
    expect(Object.isFrozen(DEFAULT_RENDER_SETTINGS.rig.caster)).toBeTrue();
    expect(Object.isFrozen(group('dramatic').settings.post.vignette)).toBeTrue();
  });

  it('LR-47 converts azimuth, elevation and distance to a position', () => {
    expectTriple(Object.values(polarToPosition(0, 0, 2)), [0, 0, 2]);
    expectTriple(Object.values(polarToPosition(90, 0, 2)), [2, 0, 0]);
    expectTriple(Object.values(polarToPosition(0, 90, 2)), [0, 2, 0]);
    // The three lights of the default rig around a model of radius 1 at the origin.
    expectTriple(Object.values(polarToPosition(-168, 45, 4)), [-0.588, 2.828, -2.767]);
    expectTriple(Object.values(polarToPosition(58 - 68, 14, 3.2)), [-0.539, 0.774, 3.058]);
    expectTriple(Object.values(polarToPosition(165 - 68, 28, 3.0)), [2.629, 1.408, -0.323]);
  });

  it('LR-67 LR-68 LR-69 LR-70 the default directions agree with each other and with the load pose', () => {
    for (const entry of DEFAULT_LIGHT_GROUPS) {
      const s = entry.settings;
      expect(s.rig.caster.azimuthDeg).withContext(entry.key).toBe(s.studio.key.azimuthDeg + s.env.yawDeg);
      expect(s.rig.caster.elevationDeg).withContext(entry.key).toBe(s.studio.key.elevationDeg);
      expect(s.rig.yawOffsetDeg).withContext(entry.key).toBe(s.env.yawDeg);
      // The camera starts at an azimuth of 240 degrees, the same as -120.
      const apart = Math.abs(s.rig.caster.azimuthDeg - -120);
      expect(apart).withContext(entry.key).toBeGreaterThanOrEqual(45);
      expect(apart).withContext(entry.key).toBeLessThanOrEqual(55);
    }
    expect(DEFAULT_LIGHT_GROUPS.map((g) => g.settings.studio.key.elevationDeg)).toEqual([45, 45, 30, 45]);
  });

  it('LR-144 converts a color temperature to a color', () => {
    expectTriple(kelvinToSrgb(5600), [1.0, 0.9384, 0.8835], 4);
    expectTriple(kelvinToLinear(5600), [1.0, 0.8655, 0.7551], 4);
    expectTriple(kelvinToLinear(3200), [1.0, 0.4771, 0.1985], 4);
    expectTriple(kelvinToLinear(9000), [0.6416, 0.7369, 1.0], 4);
    // Out-of-range temperatures are clamped to 1000 and 12000.
    expectTriple(kelvinToLinear(200), kelvinToLinear(1000), 6);
    expectTriple(kelvinToLinear(50000), kelvinToLinear(12000), 6);
    expect(kelvinToSrgb(1500)[2]).toBe(0);
  });

  it('LR-148 LR-149 lists nine environment presets in menu order, each with its data', () => {
    expect(DEFAULT_ENVIRONMENT_PRESETS.map((p) => p.key)).toEqual([
      'studio',
      'photo-studio',
      'sunset',
      'forest-sunrise',
      'overcast',
      'sunny',
      'beach-sunrise',
      'night',
      'room-legacy',
    ]);
    expect(DEFAULT_ENVIRONMENT_PRESETS.map((p) => p.category)).toEqual([
      'procedural',
      'indoor',
      'outdoor',
      'outdoor',
      'outdoor',
      'outdoor',
      'outdoor',
      'outdoor',
      'procedural',
    ]);
    for (const p of DEFAULT_ENVIRONMENT_PRESETS) {
      expect(p.label.length).withContext(p.key).toBeGreaterThan(0);
      expect(p.asBackground).withContext(p.key).toBe(p.category !== 'procedural');
      expect(p.fileName?.endsWith('_1k.hdr') ?? false).withContext(p.key).toBe(p.category !== 'procedural');
    }
  });

  it('LR-150 an environment preset carries no strength, rotation, exposure or background settings', () => {
    const allowed = ['key', 'label', 'category', 'asBackground', 'hidden', 'generator', 'source', 'fileName'];
    for (const p of DEFAULT_ENVIRONMENT_PRESETS) {
      expect(Object.keys(p).every((key) => allowed.includes(key))).withContext(p.key).toBeTrue();
    }
  });

  it('LR-151 only the reference room is hidden', () => {
    expect(DEFAULT_ENVIRONMENT_PRESETS.filter((p) => p.hidden).map((p) => p.key)).toEqual(['room-legacy']);
  });

  it('LR-152 an environment source can map each preset to a file below one address', () => {
    const source = environmentSourceFromBaseUrl('assets/hdri');
    expect(source('sunset', preset('sunset'))).toBe('assets/hdri/venice_sunset_1k.hdr');
    expect(environmentSourceFromBaseUrl('hdri/')('night', preset('night'))).toBe('hdri/moonless_golf_1k.hdr');
    expect(source('studio', preset('studio'))).toBeNull();
  });

  it('LR-175 LR-176 lists four light groups in menu order, each with a label, a description and full settings', () => {
    expect(DEFAULT_LIGHT_GROUPS.map((g) => g.key)).toEqual(['studio-standard', 'studio-dark', 'dramatic', 'clean-white']);
    for (const entry of DEFAULT_LIGHT_GROUPS) {
      expect(entry.label.length).withContext(entry.key).toBeGreaterThan(0);
      expect(entry.description.length).withContext(entry.key).toBeGreaterThan(0);
      expect(Object.keys(entry.settings).sort()).withContext(entry.key).toEqual([...RENDER_SETTING_GROUPS].sort());
    }
    const dark = group('studio-dark').settings;
    expect([dark.env.solidColor, dark.studio.rim.power, dark.rig.caster.power, dark.rig.contact.reach]).toEqual(['#0a0a0b', 9, 1.1, 0.45]);
    expect([dark.rig.floor.roughness, dark.tone.exposure, dark.post.bloom.threshold, dark.post.fringe.amount]).toEqual([0.62, 1.15, 0.92, 0.1]);
    const dramatic = group('dramatic').settings;
    expect([dramatic.env.strength, dramatic.studio.key.width, dramatic.studio.rim.power, dramatic.rig.caster.elevationDeg]).toEqual([0.72, 4.2, 16, 30]);
    expect([dramatic.post.vignette.enabled, dramatic.post.vignette.amount, dramatic.rig.shadow.strength]).toEqual([true, 0.45, 0.85]);
    const white = group('clean-white').settings;
    expect([white.tone.curve, white.tone.exposure, white.env.strength, white.env.solidColor]).toEqual(['neutral', 1, 1.35, '#e8e8e8']);
    expect([white.rig.shadow.strength, white.rig.contact.strength, white.rig.floor.color, white.post.vignette.enabled]).toEqual([0.45, 0.55, '#e0e0e0', false]);
    // Camera, surface, accumulation and quality are the same in every group.
    for (const entry of DEFAULT_LIGHT_GROUPS) {
      for (const name of ['camera', 'surface', 'accum', 'quality'] as const) {
        expect(entry.settings[name]).withContext(`${entry.key}.${name}`).toEqual(DEFAULT_RENDER_SETTINGS[name]);
      }
    }
  });

  it('LR-13 LR-180 derives background, ground mode and light mode from the environment preset', () => {
    expect(deriveFromEnvironment(preset('studio'))).toEqual({ asBackground: false, floorMode: 'paper', lights: 'full' });
    expect(deriveFromEnvironment(preset('room-legacy'))).toEqual({ asBackground: false, floorMode: 'paper', lights: 'full' });
    expect(deriveFromEnvironment(preset('sunset'))).toEqual({ asBackground: true, floorMode: 'catcher', lights: 'shadow-only' });
    expect(deriveFromEnvironment(preset('photo-studio'))).toEqual({ asBackground: true, floorMode: 'catcher', lights: 'shadow-only' });
  });

  it('LR-181 choosing an environment changes the source and the three derived settings, nothing else', () => {
    const before = cloneRenderSettings(group('dramatic').settings);
    const after = withEnvironment(before, preset('sunset'));
    expect([after.env.source, after.env.asBackground, after.rig.floor.mode, after.rig.lights]).toEqual(['sunset', true, 'catcher', 'shadow-only']);
    const reverted = cloneRenderSettings(after);
    reverted.env.source = before.env.source;
    reverted.env.asBackground = before.env.asBackground;
    reverted.rig.floor.mode = before.rig.floor.mode;
    reverted.rig.lights = before.rig.lights;
    expect(sameRenderSettings(reverted, before)).toBeTrue();
    expect(before.env.source).toBe('studio');
  });

  it('LR-184 LR-185 a light group replaces everything except the camera group and the environment in use', () => {
    const current = withEnvironment(DEFAULT_RENDER_SETTINGS, preset('sunset'));
    current.camera.focalLengthMm = 50;
    const next = withLightGroup(current, group('clean-white'), preset('sunset'));
    expect(next.env.source).toBe('sunset');
    expect(next.camera.focalLengthMm).toBe(50);
    expect([next.tone.curve, next.tone.exposure, next.env.strength, next.rig.shadow.strength]).toEqual(['neutral', 1, 1.35, 0.45]);
    // Derived again from the environment that was kept.
    expect([next.rig.lights, next.rig.floor.mode, next.env.asBackground]).toEqual(['shadow-only', 'catcher', true]);
    expect(group('clean-white').settings.env.source).toBe('studio');
  });

  it('LR-09 LR-10 tells a change that needs a new environment map from one that only updates values', () => {
    const base = cloneRenderSettings(DEFAULT_RENDER_SETTINGS);
    expect(diffRenderSettings(base, cloneRenderSettings(base))).toEqual({ any: false, environment: false });

    const cheap = cloneRenderSettings(base);
    cheap.env.strength = 0.5;
    cheap.env.yawDeg = 10;
    cheap.env.solidColor = '#ffffff';
    cheap.rig.caster.power = 1;
    cheap.rig.shadow.strength = 0.2;
    cheap.tone.exposure = 2;
    cheap.surface.envGain = 2;
    expect(diffRenderSettings(base, cheap)).toEqual({ any: true, environment: false });

    const studio = cloneRenderSettings(base);
    studio.studio.rim.power = 5;
    expect(diffRenderSettings(base, studio)).toEqual({ any: true, environment: true });
    expect(diffRenderSettings(base, withEnvironment(base, preset('night')))).toEqual({ any: true, environment: true });
  });

  it('LR-339 LR-345 defines three quality tiers, all with anti-aliasing while interacting', () => {
    expect(QUALITY_TIERS.economy).toEqual({ resolutionScale: 0.85, pixelRatioCap: 1, aoSamples: 8, aoDenoiseSamples: 8, accumSamples: 16, interactiveAA: true });
    expect(QUALITY_TIERS.standard).toEqual({ resolutionScale: 1, pixelRatioCap: 1, aoSamples: 16, aoDenoiseSamples: 16, accumSamples: 48, interactiveAA: true });
    expect(QUALITY_TIERS.high).toEqual({ resolutionScale: 1, pixelRatioCap: 2, aoSamples: 32, aoDenoiseSamples: 16, accumSamples: 128, interactiveAA: true });
  });

  it('LR-340 LR-343 the pixel ratio is the capped device ratio times the resolution scale', () => {
    expect(pixelRatioFor(2, QUALITY_TIERS.economy)).toBeCloseTo(0.85, 6);
    expect(pixelRatioFor(2, QUALITY_TIERS.standard)).toBe(1);
    expect(pixelRatioFor(2, QUALITY_TIERS.high)).toBe(2);
    expect(pixelRatioFor(0.75, QUALITY_TIERS.standard)).toBe(0.75);
    expect(pixelRatioFor(3, QUALITY_TIERS.high)).toBe(2);
    expect(PIXEL_RATIO_EPSILON).toBe(0.001);
    // Every built-in look uses the standard tier.
    expect(DEFAULT_LIGHT_GROUPS.every((g) => g.settings.quality.tier === 'standard')).toBeTrue();
  });
});
