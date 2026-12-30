import { createBlankLayer, createLayerId, diffLayers } from './layers';
import { isValidLayerId, normalizeRecord } from './normalize';

describe('layers', () => {
  it('MD-12 a new layer id is the prefix plus a random UUID', () => {
    const id = createLayerId();
    expect(id).toMatch(/^layer-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(isValidLayerId(id)).toBeTrue();
    expect(createLayerId()).not.toBe(id);
    expect(createLayerId({ prefix: 'L_', randomUuid: () => 'abc' })).toBe('L_abc');
  });

  it('MD-12 without UUID support the id is a base-36 timestamp plus eight random characters', () => {
    const id = createLayerId({ randomUuid: null, now: () => 1735689600000, random: () => 0.5 });
    expect(id).toBe(`layer-${(1735689600000).toString(36)}iiiiiiii`);
    expect(isValidLayerId(id)).toBeTrue();
    expect(createLayerId({ randomUuid: null })).toMatch(/^layer-[0-9a-z]{9,}$/);
  });

  it('MD-22 a blank layer uses the default settings', () => {
    const base = createBlankLayer('base');
    expect(base).toEqual({
      id: 'base',
      sourceId: '',
      channels: {},
      grayscaleTint: false,
      seamless: { method: 'minErrorSeam', blendWidth: 0, applied: false, autoFilled: false },
      uv: { offsetX: 0, offsetY: 0, repeatX: 1, repeatY: 1, repeatMax: 10, rotation: 0 },
      tileSize: null,
    });
    const upper = createBlankLayer('upper', { id: 'layer-x' });
    expect(upper.mix).toBe(1);
    expect(upper.mask).toBeNull();
    expect(upper.id).toBe('layer-x');
    expect(isValidLayerId(createBlankLayer('upper').id)).toBeTrue();
    const record = { version: 1, layers: [base, upper] };
    expect(normalizeRecord(record).fixes).toEqual([]);
  });

  it('MD-23 replacing the layer list means update, add and remove by id', () => {
    const layer = (id: string, mask: string | null = null) => ({ ...createBlankLayer('upper', { id }), mask });
    const previous = [createBlankLayer('base'), layer('a', 'mask-a.png'), layer('b')];
    const next = [createBlankLayer('base'), layer('b'), layer('c')];
    const diff = diffLayers(previous, next);
    expect(diff.updated).toEqual(['base', 'b']);
    expect(diff.added).toEqual(['c']);
    expect(diff.removed.map((removed) => removed.id)).toEqual(['a']);
    expect(diff.removed[0]!.mask).toBe('mask-a.png');
    const reordered = diffLayers([layer('a'), layer('b')], [layer('b'), layer('a')]);
    expect(reordered).toEqual({ updated: ['b', 'a'], added: [], removed: [] });
  });
});
