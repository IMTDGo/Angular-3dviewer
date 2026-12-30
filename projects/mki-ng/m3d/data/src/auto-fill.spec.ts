import {
  applyAutoFill,
  autoFillForNewSource,
  autoFillLayer,
  computeAutoFill,
  isAxisSwapped,
  needsAutoFill,
  refillRecordForPart,
} from './auto-fill';
import { createBlankLayer } from './layers';
import type { MaterialLayer } from './types';

const surface = { u: 30, v: 20 };
const tile = { x: 5, y: 4 };

function layerWith(overrides: Partial<MaterialLayer> = {}): MaterialLayer {
  return { ...createBlankLayer('base'), tileSize: { ...tile }, ...overrides };
}

describe('auto-fill', () => {
  it('MD-58 each repeat count is the surface size divided by the tile size (scenario 12)', () => {
    expect(computeAutoFill({ surfaceSize: surface, tileSize: tile })).toEqual({
      ok: true,
      repeatX: 6,
      repeatY: 5,
      swapped: false,
    });
    const { layer, result } = autoFillLayer(layerWith(), surface);
    expect(result.ok).toBeTrue();
    expect(layer.uv.repeatX).toBe(6);
    expect(layer.uv.repeatY).toBe(5);
    expect(layer.seamless.autoFilled).toBeTrue();
  });

  it('MD-59 reports that nothing can be computed when an input is missing or not positive (scenarios 15, 31)', () => {
    const inputs = [
      { surfaceSize: { u: 30, v: 0 }, tileSize: tile },
      { surfaceSize: { u: -1, v: 20 }, tileSize: tile },
      { surfaceSize: null, tileSize: tile },
      { surfaceSize: surface, tileSize: null },
      { surfaceSize: surface, tileSize: { x: 5 } },
      { surfaceSize: surface, tileSize: { x: '5', y: 4 } },
      { surfaceSize: { u: NaN, v: 20 }, tileSize: tile },
    ];
    for (const input of inputs) {
      const result = computeAutoFill(input);
      expect(result.ok).toBeFalse();
      if (!result.ok) expect(result.reason).toBe('missingInput');
    }
    const before = layerWith({ uv: { ...createBlankLayer('base').uv, repeatX: 2, repeatY: 3 } });
    const { layer } = autoFillLayer(before, { u: 30, v: 0 });
    expect(layer).toBe(before);
    expect(layer.uv.repeatX).toBe(2);
    expect(layer.seamless.autoFilled).toBeFalse();
  });

  it('MD-60 the effective tile size is the tile size times the coverage (scenario 13)', () => {
    const result = computeAutoFill({ surfaceSize: surface, tileSize: tile, coverage: { x: 0.8, y: 0.8 } });
    expect(result.ok).toBeTrue();
    if (result.ok) {
      expect(result.repeatX).toBeCloseTo(7.5, 12);
      expect(result.repeatY).toBeCloseTo(6.25, 12);
    }
    const unprocessed = computeAutoFill({ surfaceSize: surface, tileSize: tile, coverage: { x: 0, y: null } });
    expect(unprocessed).toEqual(jasmine.objectContaining({ repeatX: 6, repeatY: 5 }));
  });

  it('MD-61 a rotation near an odd multiple of 90 degrees swaps the part axes (scenario 14)', () => {
    expect(computeAutoFill({ surfaceSize: surface, tileSize: tile, rotation: 90 })).toEqual({
      ok: true,
      repeatX: 4,
      repeatY: 7.5,
      swapped: true,
    });
    for (const angle of [45, 90, 134.9, 225, 270, 314.9, -90, 450]) expect(isAxisSwapped(angle)).toBeTrue();
    for (const angle of [0, 44.9, 135, 180, 224.9, 315, 360, -180]) expect(isAxisSwapped(angle)).toBeFalse();
    for (const angle of [undefined, null, NaN, 'ninety']) expect(isAxisSwapped(angle)).toBeFalse();
  });

  it('MD-62 does not apply a result outside 0.1..10000 and keeps the numbers for diagnosis (scenario 16)', () => {
    const result = computeAutoFill({ surfaceSize: { u: 500000, v: 20 }, tileSize: { x: 0.01, y: 4 } });
    expect(result).toEqual({
      ok: false,
      reason: 'outOfRange',
      diagnostics: { surfaceU: 500000, surfaceV: 20, tileX: 0.01, tileY: 4, repeatX: 50000000, repeatY: 5 },
    });
    expect(computeAutoFill({ surfaceSize: { u: 0.1, v: 20 }, tileSize: { x: 50, y: 4 } }).ok).toBeFalse();
    const before = layerWith({ tileSize: { x: 0.01, y: 4 } });
    expect(autoFillLayer(before, { u: 500000, v: 20 }).layer).toBe(before);
  });

  it('MD-63 raises the repeat limit first and writes both axes independently', () => {
    const before = layerWith();
    const after = applyAutoFill(before, { repeatX: 37.2, repeatY: 0.5 });
    expect(after.uv.repeatMax).toBe(38);
    expect(after.uv.repeatX).toBe(37.2);
    expect(after.uv.repeatY).toBe(0.5);
    expect(before.uv.repeatX).toBe(1);
    expect(before.seamless.autoFilled).toBeFalse();
  });

  it('MD-64 a flagged layer is not auto-filled again on load', () => {
    const filled = autoFillLayer(layerWith(), surface).layer;
    expect(needsAutoFill(layerWith())).toBeTrue();
    expect(needsAutoFill(filled)).toBeFalse();
  });

  it('MD-65 a new source material clears the flag and fills once when the data is complete', () => {
    const flagged = layerWith({ seamless: { ...createBlankLayer('base').seamless, autoFilled: true } });
    const complete = autoFillForNewSource(flagged, surface);
    expect(complete.layer.uv.repeatX).toBe(6);
    expect(complete.layer.seamless.autoFilled).toBeTrue();
    const incomplete = autoFillForNewSource({ ...flagged, tileSize: null }, surface);
    expect(incomplete.result.ok).toBeFalse();
    expect(incomplete.layer.seamless.autoFilled).toBeFalse();
    expect(flagged.seamless.autoFilled).toBeTrue();
  });

  it('MD-66 every part recomputes the flagged layers from its own surface size', () => {
    const flagged = autoFillLayer(layerWith(), surface).layer;
    const manual = { ...createBlankLayer('upper', { id: 'manual' }), tileSize: { ...tile } };
    manual.uv.repeatX = 9;
    const record = { version: 1, layers: [flagged, manual] };
    const other = refillRecordForPart(record, { u: 60, v: 10 });
    expect(other.layers[0]!.uv.repeatX).toBe(12);
    expect(other.layers[0]!.uv.repeatY).toBe(2.5);
    expect(other.layers[0]!.uv.repeatMax).toBe(12);
    expect(other.layers[1]!.uv.repeatX).toBe(9);
    expect(record.layers[0]!.uv.repeatX).toBe(6);
    const covered = refillRecordForPart(record, { u: 60, v: 10 }, { base: { x: 0.5, y: 1 } });
    expect(covered.layers[0]!.uv.repeatX).toBe(24);
    const unknown = refillRecordForPart(record, null);
    expect(unknown.layers[0]!.uv.repeatX).toBe(6);
  });
});
