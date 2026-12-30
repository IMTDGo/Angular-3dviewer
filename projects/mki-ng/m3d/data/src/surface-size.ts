import type { SurfaceSize } from './types';
import { isFiniteNumber, isPlainObject } from './util';

export interface MeshGeometryInput {
  /** Vertex positions, three numbers per vertex, in model units. */
  positions: ArrayLike<number>;
  /** Texture coordinates, two numbers per vertex. */
  uvs: ArrayLike<number> | null | undefined;
  /** Triangle indices. Without them, every three vertices form a triangle. */
  indices?: ArrayLike<number> | null;
  /**
   * Optional 4x4 column-major matrix applied to the positions: the part's own transform and its
   * parents', without the scale applied when the model is fitted to the view (MD-113).
   */
  matrix?: ArrayLike<number> | null;
}

/** Triangles with a UV determinant below this are skipped (MD-113). */
const MIN_UV_DETERMINANT = 1e-12;

/**
 * Estimates how many centimeters one full UV tile spans on a mesh, in the U and V directions
 * (MD-112 to MD-115). Per triangle, the length of one UV unit comes from the position and UV
 * edges; the result is the area-weighted average, converted with `unitCm` (centimeters per model
 * unit). `null` when the mesh has no UVs or no usable triangle.
 */
export function estimateSurfaceSize(geometry: MeshGeometryInput, unitCm: number): SurfaceSize | null {
  const { positions, uvs, indices, matrix } = geometry;
  if (!isFiniteNumber(unitCm) || unitCm <= 0) return null;
  const vertexCount = Math.floor(positions.length / 3);
  if (uvs === null || uvs === undefined || uvs.length < vertexCount * 2 || vertexCount < 3) return null;

  const m = matrix !== null && matrix !== undefined && matrix.length >= 16 ? matrix : null;
  const point = (index: number): [number, number, number] => {
    const x = positions[index * 3] as number;
    const y = positions[index * 3 + 1] as number;
    const z = positions[index * 3 + 2] as number;
    if (m === null) return [x, y, z];
    return [
      (m[0] as number) * x + (m[4] as number) * y + (m[8] as number) * z + (m[12] as number),
      (m[1] as number) * x + (m[5] as number) * y + (m[9] as number) * z + (m[13] as number),
      (m[2] as number) * x + (m[6] as number) * y + (m[10] as number) * z + (m[14] as number),
    ];
  };

  const useIndices = indices !== null && indices !== undefined;
  const triangleCount = Math.floor((useIndices ? indices.length : vertexCount) / 3);
  let weight = 0;
  let sumU = 0;
  let sumV = 0;
  for (let t = 0; t < triangleCount; t++) {
    const i0 = useIndices ? (indices[t * 3] as number) : t * 3;
    const i1 = useIndices ? (indices[t * 3 + 1] as number) : t * 3 + 1;
    const i2 = useIndices ? (indices[t * 3 + 2] as number) : t * 3 + 2;
    if (i0 >= vertexCount || i1 >= vertexCount || i2 >= vertexCount) continue;
    const p0 = point(i0);
    const p1 = point(i1);
    const p2 = point(i2);
    const e1 = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]] as const;
    const e2 = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]] as const;
    const area =
      0.5 *
      Math.hypot(e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]);
    const du1 = (uvs[i1 * 2] as number) - (uvs[i0 * 2] as number);
    const dv1 = (uvs[i1 * 2 + 1] as number) - (uvs[i0 * 2 + 1] as number);
    const du2 = (uvs[i2 * 2] as number) - (uvs[i0 * 2] as number);
    const dv2 = (uvs[i2 * 2 + 1] as number) - (uvs[i0 * 2 + 1] as number);
    const determinant = Math.abs(du1 * dv2 - du2 * dv1);
    if (!(area > 0) || !(determinant >= MIN_UV_DETERMINANT)) continue;
    const lengthU =
      Math.hypot(e1[0] * dv2 - e2[0] * dv1, e1[1] * dv2 - e2[1] * dv1, e1[2] * dv2 - e2[2] * dv1) / determinant;
    const lengthV =
      Math.hypot(e2[0] * du1 - e1[0] * du2, e2[1] * du1 - e1[1] * du2, e2[2] * du1 - e1[2] * du2) / determinant;
    weight += area;
    sumU += lengthU * area;
    sumV += lengthV * area;
  }
  if (!(weight > 0)) return null;
  return { u: (sumU / weight) * unitCm, v: (sumV / weight) * unitCm };
}

/** Where a surface size came from, so the interface can tell the user (MD-115). */
export type SurfaceSizeOrigin = 'source' | 'estimated';

export interface ResolvedSurfaceSize extends SurfaceSize {
  origin: SurfaceSizeOrigin;
}

/** A provided surface size counts only when both values are finite and above 0 (MD-111). */
export function isValidSurfaceSize(value: unknown): value is SurfaceSize {
  if (!isPlainObject(value)) return false;
  const u = value['u'];
  const v = value['v'];
  return isFiniteNumber(u) && u > 0 && isFiniteNumber(v) && v > 0;
}

/**
 * Surface size of a part (MD-67, MD-111): the value provided with the part's metadata when it is
 * valid, otherwise the mesh estimate, otherwise `null`.
 */
export function resolveSurfaceSize(
  provided: unknown,
  estimate: () => SurfaceSize | null,
): ResolvedSurfaceSize | null {
  if (isValidSurfaceSize(provided)) return { u: provided.u, v: provided.v, origin: 'source' };
  const estimated = estimate();
  return estimated === null ? null : { u: estimated.u, v: estimated.v, origin: 'estimated' };
}

/**
 * Keeps each part's resolved surface size until the model is replaced, so the mesh is not
 * measured again on every auto-fill (MD-115).
 */
export class SurfaceSizeCache {
  private readonly entries = new Map<string, ResolvedSurfaceSize | null>();

  get(partKey: string, provided: unknown, estimate: () => SurfaceSize | null): ResolvedSurfaceSize | null {
    if (isValidSurfaceSize(provided)) return { u: provided.u, v: provided.v, origin: 'source' };
    if (!this.entries.has(partKey)) this.entries.set(partKey, resolveSurfaceSize(undefined, estimate));
    return this.entries.get(partKey) ?? null;
  }

  /** Call when the model is replaced. */
  clear(): void {
    this.entries.clear();
  }
}
