import { CHANNEL_NAMES } from './types';
import {
  cloneRecord,
  isValidLayerId,
  migrateRecord,
  normalizeRecord,
  RecordVersionError,
  type NormalizeOptions,
} from './normalize';

const rec = (input: unknown, options?: NormalizeOptions) => normalizeRecord(input, options).record;
const fixes = (input: unknown, options?: NormalizeOptions) => normalizeRecord(input, options).fixes;
const fixPaths = (input: unknown, options?: NormalizeOptions) => fixes(input, options).map((fix) => fix.path);

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze((value as Record<string, unknown>)[key]);
  }
  return value;
}

describe('normalizeRecord: record', () => {
  it('MD-01 a normalized record survives a JSON round trip', () => {
    const record = rec({ layers: [{ channels: { roughness: { value: 0.4, texture: 'a.png' } } }, { mask: { key: 'm' } }] });
    expect(JSON.parse(JSON.stringify(record))).toEqual(record);
  });

  it('MD-02 writes structure version 1', () => {
    expect(rec({}).version).toBe(1);
    expect(rec({ version: 1, layers: [{}] }).version).toBe(1);
  });

  it('MD-03 keeps the layer order, with the base layer first', () => {
    expect(rec({ layers: [{ id: 'base' }, { id: 'b' }, { id: 'a' }] }).layers.map((layer) => layer.id)).toEqual([
      'base',
      'b',
      'a',
    ]);
  });

  it('MD-04 keeps between one layer and the layer limit', () => {
    const five = { layers: [{}, {}, {}, {}, {}] };
    expect(rec({ layers: [] }).layers.length).toBe(1);
    expect(rec(five).layers.length).toBe(3);
    expect(rec(five, { maxLayers: 2 }).layers.length).toBe(2);
  });

  it('MD-05 keeps unknown fields at every level and leaves them out of the report (scenario 40)', () => {
    const input = {
      vendor: { code: 'V-1' },
      layers: [
        {
          supplier: 'acme',
          channels: { roughness: { value: 0.3, batch: 7 }, glitter: { value: 9 } },
          uv: { pivot: [1, 2] },
          seamless: { note: 'x' },
          tileSize: { x: 5, y: 4, unit: 'cm' },
        },
        { mask: { key: 'mask-1', bucket: 'b' } },
      ],
    };
    const { record, fixes: report } = normalizeRecord(input);
    const base = record.layers[0]!;
    expect(record['vendor']).toEqual({ code: 'V-1' });
    expect(base['supplier']).toBe('acme');
    expect(base.channels.roughness!['batch']).toBe(7);
    expect(base.channels['glitter']).toEqual({ value: 9 });
    expect(base.uv['pivot']).toEqual([1, 2]);
    expect(base.seamless['note']).toBe('x');
    expect(base.tileSize!['unit']).toBe('cm');
    expect(record.layers[1]!.mask).toEqual({ key: 'mask-1', bucket: 'b' });
    const reported = report.map((fix) => fix.path).join(' ');
    for (const name of ['vendor', 'supplier', 'batch', 'glitter', 'pivot', 'note', 'unit', 'bucket']) {
      expect(reported).not.toContain(name);
    }
  });

  it('MD-06 a record does not store which part it is assigned to', () => {
    const { record, fixes: report } = normalizeRecord({ partKey: 'Sole', layers: [{}] });
    expect('partKey' in record).toBeFalse();
    expect(report.some((fix) => fix.path === 'partKey' && fix.kind === 'dropped')).toBeTrue();
  });

  it('MD-08 cloneRecord gives every part an independent copy', () => {
    const image = new Blob(['x']);
    const original = rec({ layers: [{ channels: { baseColor: { texture: image } } }] });
    const copy = cloneRecord(original);
    copy.layers[0]!.uv.repeatX = 6;
    expect(original.layers[0]!.uv.repeatX).toBe(1);
    expect(copy.layers[0]!.channels.baseColor!.texture).toBe(image);
  });

  it('MD-120 treats a missing or invalid version as version 1 and reports it (scenario 37)', () => {
    for (const version of [undefined, 0, 1.5, '1', null]) {
      const { record, fixes: report } = normalizeRecord({ version, layers: [{}] });
      expect(record.version).toBe(1);
      expect(report.some((fix) => fix.path === 'version' && fix.to === 1)).toBeTrue();
    }
    expect(fixPaths({ version: 1, layers: [{}] })).not.toContain('version');
  });

  it('MD-121 runs migrations one version at a time, in order', () => {
    const calls: number[] = [];
    const steps = {
      1: (input: Record<string, unknown>) => (calls.push(1), { ...input, a: true }),
      2: (input: Record<string, unknown>) => (calls.push(2), { ...input, b: true }),
    };
    expect(migrateRecord({ layers: [] }, 1, 3, steps)).toEqual({ layers: [], a: true, b: true });
    expect(calls).toEqual([1, 2]);
    expect(migrateRecord({ x: 1 }, 3, 3, steps)).toEqual({ x: 1 });
    expect(() => migrateRecord({}, 1, 4, steps)).toThrowError(/version 3/);
  });

  it('MD-122 refuses a record from a newer structure version (scenario 38)', () => {
    let error: unknown;
    try {
      normalizeRecord({ version: 2, layers: [{}] });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(RecordVersionError);
    expect((error as RecordVersionError).recordVersion).toBe(2);
    expect((error as RecordVersionError).supportedVersion).toBe(1);
    expect((error as Error).message).toContain('2');
    expect((error as Error).message).toContain('1');
  });
});

describe('normalizeRecord: layers', () => {
  it('MD-09 MD-11 layer ids are stable strings and unique within a record', () => {
    const ids = rec({ layers: [{ id: 'x' }, { id: 'x' }, { id: 'x' }] }).layers.map((layer) => layer.id);
    expect(new Set(ids).size).toBe(3);
    expect(ids[0]).toBe('x');
  });

  it('MD-10 a layer id holds letters, digits, underscores and hyphens, 1 to 64 characters', () => {
    expect(isValidLayerId('layer-1_A')).toBeTrue();
    expect(isValidLayerId('a'.repeat(64))).toBeTrue();
    expect(isValidLayerId('a'.repeat(65))).toBeFalse();
    expect(isValidLayerId('')).toBeFalse();
    expect(isValidLayerId('x y')).toBeFalse();
    expect(isValidLayerId('é')).toBeFalse();
    expect(isValidLayerId(5)).toBeFalse();
  });

  it('MD-13 MD-88 MD-92 data without a layer array becomes one base layer (scenario 2)', () => {
    const input = {
      name: 'Leather',
      channels: { roughness: { value: 0.6 } },
      uv: { repeatX: 2, repeatY: 3 },
      tileSize: { x: 12, y: 8 },
      seamless: { blendWidth: 32 },
      sourceId: 'lib-7',
    };
    const record = rec(input);
    expect(record.layers.length).toBe(1);
    const base = record.layers[0]!;
    expect(base.id).toBe('base');
    expect(base.channels.roughness!.value).toBe(0.6);
    expect(base.uv.repeatX).toBe(2);
    expect(base.tileSize).toEqual({ x: 12, y: 8 });
    expect(base.seamless.blendWidth).toBe(32);
    expect(base.sourceId).toBe('lib-7');
    expect(record['name']).toBe('Leather');
    for (const key of ['channels', 'uv', 'tileSize', 'seamless', 'sourceId']) expect(key in record).toBeFalse();
  });

  it('MD-14 MD-86 MD-87 fills every required field of a layer (scenario 1)', () => {
    const record = rec({ layers: [{}] });
    expect(record.layers.length).toBe(1);
    const base = record.layers[0]!;
    expect(base.id).toBe('base');
    expect(base.sourceId).toBe('');
    expect(base.channels).toEqual({});
    expect(base.grayscaleTint).toBeFalse();
    expect(base.uv).toEqual({ offsetX: 0, offsetY: 0, repeatX: 1, repeatY: 1, repeatMax: 10, rotation: 0 });
    expect(base.seamless).toEqual({ method: 'minErrorSeam', blendWidth: 0, applied: false, autoFilled: false });
    expect(base.tileSize).toBeNull();
    expect('mix' in base).toBeFalse();
  });

  it('MD-15 the source id is an empty string when there is no source', () => {
    const layers = rec({ layers: [{ sourceId: null }, { sourceId: 12 }, { sourceId: 'lib-1' }] }).layers;
    expect(layers.map((layer) => layer.sourceId)).toEqual(['', '', 'lib-1']);
  });

  it('MD-16 keeps a display name and drops a label that is not a string', () => {
    const layers = rec({ layers: [{ label: 'Upper' }, { label: 3 }] }).layers;
    expect(layers[0]!.label).toBe('Upper');
    expect('label' in layers[1]!).toBeFalse();
  });

  it('MD-17 an upper layer has a mix of 0..1, 1 by default (scenario 4)', () => {
    const layers = rec({ layers: [{}, { mix: 1.7 }, {}] }).layers;
    expect(layers[1]!.mix).toBe(1);
    expect(layers[2]!.mix).toBe(1);
    expect(rec({ layers: [{}, { mix: -2 }] }).layers[1]!.mix).toBe(0);
    expect(rec({ layers: [{}, { mix: 0.25 }] }).layers[1]!.mix).toBe(0.25);
    expect(rec({ layers: [{}, { mix: 'x' }] }, { defaultLayerMix: 0.5 }).layers[1]!.mix).toBe(0.5);
  });

  it('MD-18 the base layer carries no mix', () => {
    const { record, fixes: report } = normalizeRecord({ layers: [{ mix: 0.4 }] });
    expect('mix' in record.layers[0]!).toBeFalse();
    expect(report.some((fix) => fix.path === 'layers[0].mix' && fix.kind === 'dropped')).toBeTrue();
  });

  it('MD-19 an upper layer keeps its mask reference, or null', () => {
    const layers = rec({ layers: [{}, { mask: 'masks/a.png?sig=1' }, {}, { mask: 7 }] }, { maxLayers: 4 }).layers;
    expect(layers[1]!.mask).toBe('masks/a.png?sig=1');
    expect(layers[2]!.mask).toBeNull();
    expect(layers[3]!.mask).toBeNull();
  });

  it('MD-20 a mask on the base layer is ignored', () => {
    const { record, fixes: report } = normalizeRecord({ layers: [{ mask: 'm.png' }] });
    expect('mask' in record.layers[0]!).toBeFalse();
    expect(report.some((fix) => fix.path === 'layers[0].mask')).toBeTrue();
  });

  it('MD-21 mix and the opacity channel are separate values', () => {
    const upper = rec({ layers: [{}, { mix: 0.3, channels: { opacity: { value: 0.8 } } }] }).layers[1]!;
    expect(upper.mix).toBe(0.3);
    expect(upper.channels.opacity!.value).toBe(0.8);
  });

  it('MD-38 MD-39 the grayscale tint switch is a boolean and is off when missing', () => {
    const layers = rec({ layers: [{}, { grayscaleTint: true }, { grayscaleTint: 'yes' }] }).layers;
    expect(layers.map((layer) => layer.grayscaleTint)).toEqual([false, true, false]);
    expect(rec({ layers: [{}] }, { defaultGrayscaleTint: true }).layers[0]!.grayscaleTint).toBeTrue();
  });

  it('MD-89 drops layer entries that are not objects', () => {
    const { record, fixes: report } = normalizeRecord({ layers: [{ id: 'base' }, 5, null, 'x', { id: 'a' }] });
    expect(record.layers.map((layer) => layer.id)).toEqual(['base', 'a']);
    expect(report.filter((fix) => fix.kind === 'dropped').length).toBe(3);
  });

  it('MD-90 adds a default base layer when no layer is left', () => {
    expect(rec({ layers: [] }).layers).toEqual(rec({ layers: [{}] }).layers);
    expect(rec({ layers: [1, 2] }).layers.length).toBe(1);
    expect(rec(null).layers.length).toBe(1);
  });

  it('MD-91 fills a missing id with base for the base layer and layer-N above it', () => {
    expect(rec({ layers: [{}, {}, {}] }).layers.map((layer) => layer.id)).toEqual(['base', 'layer-1', 'layer-2']);
    expect(rec({ layers: [{}, { id: 'base' }, { id: 'layer-1' }] }).layers.map((layer) => layer.id)).toEqual([
      'layer-2',
      'base',
      'layer-1',
    ]);
  });

  it('MD-123 regenerates duplicate and invalid layer ids and reports them (scenario 39)', () => {
    const first = normalizeRecord({ layers: [{ id: 'base' }, { id: 'a' }, { id: 'a' }] });
    expect(first.record.layers.map((layer) => layer.id)).toEqual(['base', 'a', 'layer-1']);
    expect(first.fixes).toContain(jasmine.objectContaining({ path: 'layers[2].id', from: 'a', to: 'layer-1' }));

    const second = normalizeRecord({ layers: [{}, { id: 'layer-1' }, { id: 'x y' }] });
    expect(second.record.layers.map((layer) => layer.id)).toEqual(['base', 'layer-1', 'layer-2']);
    expect(second.fixes).toContain(jasmine.objectContaining({ path: 'layers[0].id', to: 'base' }));
    expect(second.fixes).toContain(jasmine.objectContaining({ path: 'layers[2].id', from: 'x y', to: 'layer-2' }));

    expect(rec(first.record).layers.map((layer) => layer.id)).toEqual(['base', 'a', 'layer-1']);
    expect(rec(second.record).layers.map((layer) => layer.id)).toEqual(['base', 'layer-1', 'layer-2']);
  });

  it('MD-116 keeps the lowest layers and reports the dropped ones (scenario 33)', () => {
    const { record, fixes: report } = normalizeRecord({
      layers: [{ id: 'base' }, { id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }],
    });
    expect(record.layers.map((layer) => layer.id)).toEqual(['base', 'a', 'b']);
    const dropped = report.filter((fix) => fix.kind === 'dropped').map((fix) => fix.from);
    expect(dropped).toEqual(['c', 'd']);
  });
});

describe('normalizeRecord: channels', () => {
  const channelsOf = (channels: unknown) => rec({ layers: [{ channels }] }).layers[0]!.channels;

  it('MD-24 accepts the fifteen channels and leaves absent ones absent', () => {
    const all: Record<string, unknown> = {};
    for (const name of CHANNEL_NAMES) all[name] = {};
    expect(Object.keys(channelsOf(all)).sort()).toEqual([...CHANNEL_NAMES].sort());
    expect(channelsOf({ roughness: { value: 0.2 } })).toEqual({ roughness: { value: 0.2 } });
  });

  it('MD-25 roughness and metalness are stored as real 0..1 values, unscaled', () => {
    const channels = channelsOf({ roughness: { value: 0.37 }, metalness: { value: 1 } });
    expect(channels.roughness!.value).toBe(0.37);
    expect(channels.metalness!.value).toBe(1);
  });

  it('MD-26 normal strength ranges from 0 to 10', () => {
    expect(channelsOf({ normal: { value: 10 } }).normal!.value).toBe(10);
    expect(channelsOf({ normal: { value: 14 } }).normal!.value).toBe(10);
    expect(channelsOf({ normal: { value: -1 } }).normal!.value).toBe(0);
  });

  it('MD-27 height is a displacement distance in centimeters, 0 to 1', () => {
    expect(channelsOf({ height: { value: 0.05 } }).height!.value).toBe(0.05);
    expect(channelsOf({ height: { value: 3 } }).height!.value).toBe(1);
  });

  it('MD-28 anisotropy rotation is stored in turns, 0 to 1', () => {
    expect(channelsOf({ anisotropyRotation: { value: 0.25 } }).anisotropyRotation!.value).toBe(0.25);
    expect(channelsOf({ anisotropyRotation: { value: 90 } }).anisotropyRotation!.value).toBe(1);
  });

  it('MD-29 the index of refraction ranges from 1 to 2.333', () => {
    expect(channelsOf({ ior: {} }).ior!.value).toBe(1);
    expect(channelsOf({ ior: { value: 0.5 } }).ior!.value).toBe(1);
    expect(channelsOf({ ior: { value: 1.45 } }).ior!.value).toBe(1.45);
  });

  it('MD-30 the base color is normalized, white when missing or invalid (scenarios 6, 7)', () => {
    expect(channelsOf({ baseColor: { color: '  F80 ' } }).baseColor!.color).toBe('#ff8800');
    expect(channelsOf({ baseColor: { color: 'red' } }).baseColor!.color).toBe('#ffffff');
    expect(channelsOf({ baseColor: {} }).baseColor!.color).toBe('#ffffff');
  });

  it('MD-31 keeps the swatch id as a note next to the color', () => {
    const baseColor = channelsOf({ baseColor: { color: '#112233', swatchId: 'sw-9' } }).baseColor!;
    expect(baseColor).toEqual({ color: '#112233', swatchId: 'sw-9' });
    expect('swatchId' in channelsOf({ baseColor: { color: '#112233', swatchId: 4 } }).baseColor!).toBeFalse();
  });

  it('MD-32 the sheen channel carries a color, white when missing or invalid', () => {
    expect(channelsOf({ sheen: { value: 0.5 } }).sheen).toEqual({ value: 0.5, color: '#ffffff' });
    expect(channelsOf({ sheen: { value: 0.5, color: 'ABC' } }).sheen!.color).toBe('#aabbcc');
  });

  it('MD-33 only eight channels keep a texture reference', () => {
    const channels = channelsOf({
      baseColor: { texture: 'b.png' },
      normal: { texture: 'n.png' },
      roughness: { texture: 'r.png' },
      metalness: { texture: 'm.png' },
      occlusion: { texture: 'o.png' },
      height: { texture: 'h.png' },
      opacity: { texture: 'a.png' },
      transmission: { texture: 't.png' },
      ior: { texture: 'x.png' },
      sheen: { texture: 'x.png' },
      clearcoat: { texture: 'x.png' },
      anisotropy: { texture: 'x.png' },
    });
    for (const name of ['baseColor', 'normal', 'roughness', 'metalness', 'occlusion', 'height', 'opacity', 'transmission']) {
      expect((channels[name] as { texture?: unknown }).texture).toBeDefined();
    }
    for (const name of ['ior', 'sheen', 'clearcoat', 'anisotropy']) {
      expect('texture' in (channels[name] as object)).toBeFalse();
    }
  });

  it('MD-36 restoring a saved record keeps a stored 0 next to a texture (scenario 22)', () => {
    expect(channelsOf({ roughness: { value: 0, texture: 'r.png' } }).roughness!.value).toBe(0);
  });

  it('MD-40 accepts URL, data URL, key and in-memory references and rejects the rest (scenario 34)', () => {
    const blob = new Blob(['x']);
    const { record, fixes: report } = normalizeRecord({
      layers: [
        {
          channels: {
            baseColor: { texture: 'textures/a.png' },
            normal: { texture: { key: 'mat-12/normal' } },
            roughness: { texture: 5 },
            metalness: { texture: '' },
            occlusion: { texture: {} },
            height: { texture: 'data:image/png;base64,AAAA' },
            opacity: { texture: blob },
          },
        },
      ],
    });
    const channels = record.layers[0]!.channels;
    expect(channels.baseColor!.texture).toBe('textures/a.png');
    expect(channels.normal!.texture).toEqual({ key: 'mat-12/normal' });
    expect(channels.height!.texture).toBe('data:image/png;base64,AAAA');
    expect(channels.opacity!.texture).toBe(blob);
    for (const name of ['roughness', 'metalness', 'occlusion'] as const) {
      expect('texture' in channels[name]!).toBeFalse();
      expect(report.some((fix) => fix.path === `layers[0].channels.${name}.texture` && fix.kind === 'dropped')).toBeTrue();
    }
  });

  it('MD-106 fills a missing scalar with the neutral factor only when the channel has a texture (scenario 25)', () => {
    const input = {
      layers: [
        {
          channels: {
            normal: { texture: 'n.png' },
            roughness: { texture: 'r.png', value: 0 },
            height: { texture: 'h.png' },
            metalness: {},
            transmission: { texture: 't.png', value: 'x' },
            occlusion: { texture: 'o.png' },
            opacity: { texture: 'a.png' },
            sheenRoughness: {},
          },
        },
      ],
    };
    const first = rec(input);
    const channels = first.layers[0]!.channels;
    expect(channels.normal!.value).toBe(1);
    expect(channels.roughness!.value).toBe(0);
    expect(channels.height!.value).toBe(0.001);
    expect(channels.metalness!.value).toBe(0);
    expect(channels.transmission!.value).toBe(1);
    expect(channels.occlusion!.value).toBe(1);
    expect(channels.opacity!.value).toBe(1);
    expect(channels.sheenRoughness!.value).toBe(0.5);
    expect(rec(first)).toEqual(first);
  });

  it('MD-107 does not create channels that are not in the layer (scenario 26)', () => {
    expect(channelsOf({})).toEqual({});
    expect(channelsOf(undefined)).toEqual({});
  });

  it('MD-108 never changes a finite value that is stored, including 0', () => {
    const channels = channelsOf({
      normal: { value: 0, texture: 'n.png' },
      occlusion: { value: 0, texture: 'o.png' },
      height: { value: 0, texture: 'h.png' },
      opacity: { value: 0 },
      sheenRoughness: { value: 0 },
    });
    for (const name of ['normal', 'occlusion', 'height', 'opacity', 'sheenRoughness'] as const) {
      expect(channels[name]!.value).toBe(0);
    }
  });

  it('MD-124 clamps an out-of-range scalar to its range and reports it (scenario 43)', () => {
    const { record, fixes: report } = normalizeRecord({
      layers: [{ channels: { roughness: { value: 1.4 }, ior: { value: 3 } }, uv: { offsetX: 0.7, rotation: -90 } }],
    });
    const base = record.layers[0]!;
    expect(base.channels.roughness!.value).toBe(1);
    expect(base.channels.ior!.value).toBe(2.333);
    expect(base.uv.offsetX).toBeCloseTo(-0.3, 12);
    expect(base.uv.rotation).toBe(270);
    const paths = report.map((fix) => fix.path);
    for (const path of ['channels.roughness.value', 'channels.ior.value', 'uv.offsetX', 'uv.rotation']) {
      expect(paths).toContain(`layers[0].${path}`);
    }
  });
});

describe('normalizeRecord: uv, tile size, seamless', () => {
  const uvOf = (uv: unknown, options?: NormalizeOptions) => rec({ layers: [{ uv }] }, options).layers[0]!.uv;
  const seamlessOf = (seamless: unknown) => rec({ layers: [{ seamless }] }).layers[0]!.seamless;

  it('MD-45 every layer has exactly one UV block', () => {
    for (const layer of rec({ layers: [{}, { uv: 3 }, { uv: { repeatX: 2 } }] }).layers) {
      expect(Object.keys(layer.uv).sort()).toEqual(['offsetX', 'offsetY', 'repeatMax', 'repeatX', 'repeatY', 'rotation']);
    }
  });

  it('MD-46 fills missing or non-finite UV fields with the defaults (scenario 44)', () => {
    expect(uvOf({ offsetX: 'a', offsetY: NaN, repeatX: 'wide', repeatY: 0.02, rotation: Infinity })).toEqual({
      offsetX: 0,
      offsetY: 0,
      repeatX: 1,
      repeatY: 0.1,
      repeatMax: 10,
      rotation: 0,
    });
  });

  it('MD-47 keeps repeat counts between 0.1 and the limit', () => {
    expect(uvOf({ repeatX: 0.01, repeatY: -3 })).toEqual(jasmine.objectContaining({ repeatX: 0.1, repeatY: 0.1 }));
    const huge = uvOf({ repeatX: 50000, repeatY: 2 });
    expect(huge.repeatX).toBe(10000);
    expect(huge.repeatMax).toBe(10000);
    expect(uvOf({ repeatX: 0.01 }, { repeatMin: 0.5 }).repeatX).toBe(0.5);
  });

  it('MD-49 raises the repeat limit during normalization (scenarios 8, 9)', () => {
    expect(uvOf({ repeatMax: 10, repeatX: 37.2, repeatY: 5 }).repeatMax).toBe(38);
    expect(uvOf({ repeatX: 1, repeatY: 1 }).repeatMax).toBe(10);
    expect(uvOf({ repeatMax: 0.5 }).repeatMax).toBe(10);
    expect(uvOf({ repeatMax: 25000 }).repeatMax).toBe(10000);
    const uv = uvOf({ repeatMax: 4, repeatX: 3, repeatY: 9.01 });
    expect(uv.repeatMax).toBeGreaterThanOrEqual(Math.max(uv.repeatX, uv.repeatY));
  });

  it('MD-125 replaces out-of-range offsets and rotations by equivalent values', () => {
    expect(uvOf({ offsetX: 0.7, offsetY: -0.7 }).offsetX).toBeCloseTo(-0.3, 12);
    expect(uvOf({ offsetX: 0.7, offsetY: -0.7 }).offsetY).toBeCloseTo(0.3, 12);
    expect(uvOf({ rotation: -90 }).rotation).toBe(270);
    expect(uvOf({ rotation: 450 }).rotation).toBe(90);
    expect(uvOf({ offsetX: 0.5, offsetY: -0.5, rotation: 360 })).toEqual(
      jasmine.objectContaining({ offsetX: 0.5, offsetY: -0.5, rotation: 360 }),
    );
  });

  it('MD-56 MD-57 a layer has one tile size, valid only with two numbers (scenario 5)', () => {
    const tile = (tileSize: unknown) => rec({ layers: [{ tileSize }] }).layers[0]!.tileSize;
    expect(tile({})).toBeNull();
    expect(tile({ x: 5 })).toBeNull();
    expect(tile({ x: '5', y: 4 })).toBeNull();
    expect(tile(undefined)).toBeNull();
    expect(tile({ x: 12, y: 8 })).toEqual({ x: 12, y: 8 });
  });

  it('MD-82 every layer has exactly one seamless block', () => {
    for (const layer of rec({ layers: [{}, { seamless: 'x' }] }).layers) {
      expect(Object.keys(layer.seamless).sort()).toEqual(['applied', 'autoFilled', 'blendWidth', 'method']);
    }
  });

  it('MD-83 the blend width is 0 when missing or not finite', () => {
    expect(seamlessOf({}).blendWidth).toBe(0);
    expect(seamlessOf({ blendWidth: 'wide' }).blendWidth).toBe(0);
    expect(seamlessOf({ blendWidth: NaN }).blendWidth).toBe(0);
  });

  it('MD-84 an unknown method becomes minErrorSeam; edgeAverage is kept', () => {
    expect(seamlessOf({ method: 'cosine' }).method).toBe('minErrorSeam');
    expect(seamlessOf({}).method).toBe('minErrorSeam');
    expect(seamlessOf({ method: 'edgeAverage' }).method).toBe('edgeAverage');
  });

  it('MD-85 keeps the applied flag and the requested blend width as stored', () => {
    expect(seamlessOf({ applied: true, blendWidth: 0 })).toEqual(
      jasmine.objectContaining({ applied: true, blendWidth: 0 }),
    );
    expect(seamlessOf({ applied: false, blendWidth: 40 })).toEqual(
      jasmine.objectContaining({ applied: false, blendWidth: 40 }),
    );
  });

  it('MD-118 infers applied from the blend width when the flag is missing (scenario 35)', () => {
    const layers = rec({ layers: [{ seamless: { blendWidth: 105 } }, { seamless: { blendWidth: 0 } }] }).layers;
    expect(layers[0]!.seamless).toEqual(jasmine.objectContaining({ applied: true, blendWidth: 105 }));
    expect(layers[1]!.seamless).toEqual(jasmine.objectContaining({ applied: false, blendWidth: 0 }));
    expect(seamlessOf({ blendWidth: 12, applied: 'yes' }).applied).toBeTrue();
  });

  it('MD-119 rounds the blend width and turns a value above 256 into automatic (scenario 36)', () => {
    expect(seamlessOf({ blendWidth: 12.5 }).blendWidth).toBe(13);
    expect(seamlessOf({ blendWidth: -4 }).blendWidth).toBe(0);
    expect(seamlessOf({ blendWidth: 256 }).blendWidth).toBe(256);
    const { record, fixes: report } = normalizeRecord({ layers: [{ seamless: { blendWidth: 614 } }] });
    expect(record.layers[0]!.seamless).toEqual(jasmine.objectContaining({ blendWidth: 0, applied: true }));
    expect(report.some((fix) => fix.path === 'layers[0].seamless.blendWidth' && fix.from === 614)).toBeTrue();
    expect(seamlessOf({ blendWidth: 614, applied: false }).applied).toBeTrue();
  });
});

describe('normalizeRecord: guarantees', () => {
  const messy = {
    title: 'Mixed',
    layers: [
      {
        channels: { baseColor: { color: 'F80', texture: 'a.png?x=1' }, normal: { texture: { key: 'n' } }, ior: { value: 9 } },
        uv: { repeatX: 37.2, offsetX: 3.25, rotation: -45 },
        seamless: { blendWidth: 700 },
        tileSize: {},
        mix: 2,
      },
      { id: 'base', mix: 4, mask: 9 },
      7,
      { id: 'x y', channels: 'none' },
    ],
  };

  it('MD-93 normalizing a normalized record changes nothing (scenario 3)', () => {
    const single = rec({ channels: { roughness: { value: 0.6 } }, uv: { repeatX: 2 }, tileSize: { x: 12, y: 8 } });
    expect(rec(single)).toEqual(single);
    expect(fixes(single)).toEqual([]);
    const once = rec(messy);
    expect(rec(once)).toEqual(once);
    expect(fixes(once)).toEqual([]);
  });

  it('MD-94 returns a new object and leaves the input untouched', () => {
    const input = deepFreeze(JSON.parse(JSON.stringify(messy)) as Record<string, unknown>);
    const snapshot = JSON.stringify(input);
    const record = rec(input);
    expect(JSON.stringify(input)).toBe(snapshot);
    expect(record).not.toBe(input as never);
    const normalized = rec({ layers: [{}] });
    const again = rec(normalized);
    expect(again).not.toBe(normalized);
    expect(again.layers[0]).not.toBe(normalized.layers[0]);
  });

  it('MD-95 reports defaults, clamps and dropped values', () => {
    const report = fixes(messy);
    const kinds = new Set(report.map((fix) => fix.kind));
    for (const kind of ['defaulted', 'clamped', 'wrapped', 'replaced', 'dropped']) expect(kinds).toContain(kind);
    expect(report).toContain(jasmine.objectContaining({ path: 'layers[0].channels.ior.value', from: 9, to: 2.333 }));
    expect(report).toContain(jasmine.objectContaining({ path: 'layers[2]', kind: 'dropped' }));
    expect(fixPaths({ channels: {} })).toContain('channels');
  });
});
