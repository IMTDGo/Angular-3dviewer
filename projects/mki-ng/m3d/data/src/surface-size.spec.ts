import { computeAutoFill } from './auto-fill';
import { estimateSurfaceSize, isValidSurfaceSize, resolveSurfaceSize, SurfaceSizeCache } from './surface-size';

/** A width x height rectangle in the XY plane, two triangles, with UVs spanning 0..uMax and 0..1. */
function rectangle(width: number, height: number, uMax = 1) {
  return {
    positions: [0, 0, 0, width, 0, 0, width, height, 0, 0, height, 0],
    uvs: [0, 0, uMax, 0, uMax, 1, 0, 1],
    indices: [0, 1, 2, 0, 2, 3],
  };
}

describe('surface size', () => {
  it('MD-112 MD-114 estimates the size of one UV tile from the mesh (scenario 29)', () => {
    const size = estimateSurfaceSize(rectangle(0.3, 0.2), 100)!;
    expect(size.u).toBeCloseTo(30, 10);
    expect(size.v).toBeCloseTo(20, 10);
    const resolved = resolveSurfaceSize(undefined, () => size)!;
    expect(resolved.origin).toBe('estimated');
  });

  it('MD-112 a UV range repeated twice halves the size of one tile (scenario 30)', () => {
    const size = estimateSurfaceSize(rectangle(0.3, 0.2, 2), 100)!;
    expect(size.u).toBeCloseTo(15, 10);
    expect(size.v).toBeCloseTo(20, 10);
  });

  it('MD-113 measures positions in model units through the part transform, weights by area, skips degenerate triangles', () => {
    // Scale x by 2 and translate: column-major 4x4.
    const matrix = [2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 6, 7, 1];
    const scaled = estimateSurfaceSize({ ...rectangle(0.3, 0.2), matrix }, 100)!;
    expect(scaled.u).toBeCloseTo(60, 10);
    expect(scaled.v).toBeCloseTo(20, 10);

    // A 1x1 quad at 1 unit per UV and a 3x1 quad at 3 units per UV: area-weighted U = (1*1 + 3*3) / 4.
    const mixed = estimateSurfaceSize(
      {
        positions: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 2, 0, 3, 2, 0, 3, 3, 0, 0, 3, 0],
        uvs: [0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1],
        indices: [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7],
      },
      1,
    )!;
    expect(mixed.u).toBeCloseTo(2.5, 10);
    expect(mixed.v).toBeCloseTo(1, 10);

    const withDegenerates = rectangle(0.3, 0.2);
    withDegenerates.positions.push(9, 9, 9, 9, 9, 9, 9, 9, 9, 0, 0, 5, 1, 0, 5, 0, 1, 5);
    withDegenerates.uvs.push(0, 0, 1, 0, 0, 1, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5);
    withDegenerates.indices.push(4, 5, 6, 7, 8, 9);
    const size = estimateSurfaceSize(withDegenerates, 100)!;
    expect(size.u).toBeCloseTo(30, 10);
    expect(size.v).toBeCloseTo(20, 10);
  });

  it('MD-114 has no result without UVs or without a usable triangle (scenario 31)', () => {
    const { positions, indices } = rectangle(0.3, 0.2);
    expect(estimateSurfaceSize({ positions, uvs: null, indices }, 100)).toBeNull();
    expect(estimateSurfaceSize({ positions, uvs: [0, 0], indices }, 100)).toBeNull();
    expect(estimateSurfaceSize({ positions, uvs: [0, 0, 0, 0, 0, 0, 0, 0], indices }, 100)).toBeNull();
    expect(estimateSurfaceSize(rectangle(0.3, 0.2), 0)).toBeNull();
    const none = resolveSurfaceSize(undefined, () => estimateSurfaceSize({ positions, uvs: null, indices }, 100));
    expect(none).toBeNull();
    expect(computeAutoFill({ surfaceSize: none, tileSize: { x: 5, y: 4 } }).ok).toBeFalse();
  });

  it('MD-115 works on plain number arrays and typed arrays, indexed or not', () => {
    const { positions, uvs, indices } = rectangle(0.3, 0.2);
    const typed = estimateSurfaceSize(
      { positions: new Float32Array(positions), uvs: new Float32Array(uvs), indices: new Uint16Array(indices) },
      100,
    )!;
    expect(typed.u).toBeCloseTo(30, 4);
    const unindexed = estimateSurfaceSize(
      {
        positions: indices.flatMap((i) => positions.slice(i * 3, i * 3 + 3)),
        uvs: indices.flatMap((i) => uvs.slice(i * 2, i * 2 + 2)),
      },
      100,
    )!;
    expect(unindexed.u).toBeCloseTo(30, 10);
    expect(unindexed.v).toBeCloseTo(20, 10);
  });

  it('MD-115 keeps a part estimate until the model is replaced', () => {
    const cache = new SurfaceSizeCache();
    let calls = 0;
    const estimate = () => (calls++, { u: 30, v: 20 });
    expect(cache.get('Sole', undefined, estimate)).toEqual({ u: 30, v: 20, origin: 'estimated' });
    expect(cache.get('Sole', undefined, estimate)).toEqual({ u: 30, v: 20, origin: 'estimated' });
    expect(calls).toBe(1);
    expect(cache.get('Sole', { u: 50, v: 40 }, estimate)!.origin).toBe('source');
    cache.clear();
    cache.get('Sole', undefined, estimate);
    expect(calls).toBe(2);
  });

  it('MD-67 MD-111 a valid size from the model source wins over the estimate (scenario 32)', () => {
    let estimated = false;
    const resolved = resolveSurfaceSize({ u: 50, v: 40 }, () => ((estimated = true), { u: 30, v: 20 }));
    expect(resolved).toEqual({ u: 50, v: 40, origin: 'source' });
    expect(estimated).toBeFalse();
    for (const bad of [{ u: 50 }, { u: 0, v: 40 }, { u: 50, v: -1 }, { u: '50', v: 40 }, null, 'big']) {
      expect(isValidSurfaceSize(bad)).toBeFalse();
      expect(resolveSurfaceSize(bad, () => ({ u: 30, v: 20 }))!.origin).toBe('estimated');
    }
  });
});
