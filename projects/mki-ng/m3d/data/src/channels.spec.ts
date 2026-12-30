import {
  applyNeutralFactors,
  defaultChannelValue,
  getChannelColor,
  getChannelTexture,
  getChannelValue,
  hasChannelTexture,
  missingChannelValue,
  resolveBaseColorShading,
} from './channels';
import { normalizeRecord } from './normalize';
import { CHANNEL_NAMES, type ScalarChannelName } from './types';

const layerOf = (channels: unknown, extra: Record<string, unknown> = {}) =>
  normalizeRecord({ layers: [{ channels, ...extra }] }).record.layers[0]!;

describe('channels', () => {
  it('MD-24 MD-37 a missing channel reads as its table default', () => {
    const empty = layerOf({});
    const expected: Record<ScalarChannelName, number> = {
      normal: 0,
      roughness: 0,
      metalness: 0,
      occlusion: 0,
      height: 0,
      opacity: 1,
      transmission: 0,
      ior: 1,
      sheen: 0,
      sheenRoughness: 0.5,
      clearcoat: 0,
      clearcoatRoughness: 0,
      anisotropy: 0,
      anisotropyRotation: 0,
    };
    expect(Object.keys(expected).length).toBe(CHANNEL_NAMES.length - 1);
    for (const name of Object.keys(expected) as ScalarChannelName[]) {
      expect(getChannelValue(empty, name)).toBe(expected[name]);
      expect(defaultChannelValue(name)).toBe(expected[name]);
    }
    expect(getChannelColor(empty, 'baseColor')).toBe('#ffffff');
    expect(getChannelColor(empty, 'sheen')).toBe('#ffffff');
  });

  it('MD-107 reading an absent channel gives the default without creating it (scenario 26)', () => {
    const layer = layerOf({});
    expect(getChannelValue(layer, 'normal')).toBe(0);
    expect(getChannelValue(layer, 'sheenRoughness')).toBe(0.5);
    expect(layer.channels).toEqual({});
  });

  it('MD-109 reading and normalizing share one rule for missing values', () => {
    const raw = {
      channels: {
        normal: { texture: 'n.png' },
        height: { texture: 'h.png' },
        metalness: {},
        opacity: { texture: 'a.png' },
        roughness: { texture: 'r.png', value: 0 },
      },
    };
    const normalized = normalizeRecord({ layers: [raw] }).record.layers[0]!;
    for (const name of ['normal', 'height', 'metalness', 'opacity', 'roughness'] as const) {
      expect(getChannelValue(raw as never, name)).toBe(normalized.channels[name]!.value);
    }
    expect(missingChannelValue('normal', true)).toBe(1);
    expect(missingChannelValue('normal', false)).toBe(0);
    expect(missingChannelValue('height', true)).toBe(0.001);
    expect(missingChannelValue('clearcoat', true)).toBe(0);
  });

  it('MD-33 reads textures only from the channels that can carry one', () => {
    const layer = layerOf({ roughness: { texture: 'r.png' }, ior: { value: 1.5 } });
    expect(getChannelTexture(layer, 'roughness')).toBe('r.png');
    expect(hasChannelTexture(layer, 'roughness')).toBeTrue();
    expect(getChannelTexture(layer, 'normal')).toBeNull();
    expect(getChannelTexture({ channels: { ior: { value: 1.5, texture: 'x.png' } } } as never, 'ior')).toBeNull();
  });

  it('MD-34 a new apply gives a textured channel with scalar 0 its neutral factor (scenario 23)', () => {
    const { record } = normalizeRecord({
      layers: [
        {
          channels: {
            normal: { value: 0, texture: 'n.png' },
            roughness: { value: 0, texture: 'r.png' },
            metalness: { value: 0, texture: 'm.png' },
            occlusion: { value: 0, texture: 'o.png' },
            transmission: { value: 0, texture: 't.png' },
            height: { value: 0, texture: 'h.png' },
            opacity: { value: 0, texture: 'a.png' },
            clearcoat: { value: 0 },
          },
        },
        { channels: { roughness: { value: 0 }, normal: { value: 0.4, texture: 'n.png' } } },
      ],
    });
    const result = applyNeutralFactors(record);
    const base = result.record.layers[0]!.channels;
    expect(base.normal!.value).toBe(1);
    expect(base.roughness!.value).toBe(1);
    expect(base.metalness!.value).toBe(1);
    expect(base.occlusion!.value).toBe(1);
    expect(base.transmission!.value).toBe(1);
    expect(base.height!.value).toBe(0.001);
    expect(base.opacity!.value).toBe(0);
    expect(base.clearcoat!.value).toBe(0);
    const upper = result.record.layers[1]!.channels;
    expect(upper.roughness!.value).toBe(0);
    expect(upper.normal!.value).toBe(0.4);
    expect(result.changes.length).toBe(6);
    expect(record.layers[0]!.channels.roughness!.value).toBe(0);
  });

  it('MD-35 MD-36 the neutral rule belongs to a new apply; restoring alone keeps the stored 0 (scenario 22)', () => {
    const saved = { layers: [{ channels: { roughness: { value: 0, texture: 'r.png' } } }] };
    const restored = normalizeRecord(saved).record;
    expect(restored.layers[0]!.channels.roughness!.value).toBe(0);
    const applied = applyNeutralFactors(restored).record;
    expect(applied.layers[0]!.channels.roughness!.value).toBe(1);
  });

  it('MD-38 MD-110 a layer without a base color texture shows its color, switch on or off (scenario 27)', () => {
    for (const grayscaleTint of [false, true]) {
      const layer = layerOf({ baseColor: { color: '#ff0000' } }, { grayscaleTint });
      expect(resolveBaseColorShading(layer)).toEqual({ color: '#ff0000', grayscaleTexture: null });
    }
    expect(resolveBaseColorShading(layerOf({}))).toEqual({ color: '#ffffff', grayscaleTexture: null });
  });

  it('MD-38 MD-110 with a base color texture the switch decides between original and tinted grayscale (scenario 28)', () => {
    const channels = { baseColor: { color: '#ff0000', texture: 'wood.png' } };
    expect(resolveBaseColorShading(layerOf(channels, { grayscaleTint: false }))).toEqual({
      color: '#ffffff',
      grayscaleTexture: false,
    });
    expect(resolveBaseColorShading(layerOf(channels, { grayscaleTint: true }))).toEqual({
      color: '#ff0000',
      grayscaleTexture: true,
    });
  });
});
