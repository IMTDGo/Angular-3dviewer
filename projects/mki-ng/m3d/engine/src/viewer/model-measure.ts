import { Box3, Vector3, type Mesh, type Object3D } from 'three';
import type { Vec3Like } from './camera-math';

function isMesh(object: Object3D): object is Mesh {
  return (object as Mesh).isMesh === true;
}

const scratchBox = new Box3();

/**
 * World-space axis-aligned box around every mesh under `root`. Only meshes count; the caller must
 * have updated the world matrices. The box is empty when there is no geometry.
 */
export function measureMeshBounds(root: Object3D, target: Box3 = new Box3()): Box3 {
  target.makeEmpty();
  root.traverse((object) => {
    if (!isMesh(object) || !object.geometry) return;
    const geometry = object.geometry;
    if (geometry.boundingBox === null) geometry.computeBoundingBox();
    const box = geometry.boundingBox;
    if (box === null || box.isEmpty()) return;
    target.union(scratchBox.copy(box).applyMatrix4(object.matrixWorld));
  });
  return target;
}

export interface ModelSphere {
  center: Vector3;
  radius: number;
}

/** Sphere around a box: centered on the box, radius half its diagonal. `null` for an empty box. */
export function boundingSphereOfBox(box: Box3): ModelSphere | null {
  if (box.isEmpty()) return null;
  const center = box.getCenter(new Vector3());
  const radius = box.getSize(new Vector3()).length() / 2;
  return { center, radius };
}

export interface ModelTransformOptions {
  normalizeModel: boolean;
  normalizedRadius: number;
  modelScale: number;
  modelOffset: Vec3Like;
}

/**
 * Scales and positions a freshly loaded model root and returns the scale factor.
 *
 * With normalization on, the model keeps the transform its loader gave it, is scaled so that its
 * bounding sphere has the reference radius, and is moved so the sphere center sits on the world
 * origin (VW-355). A model without geometry is left untouched, factor 1 (VW-356). With
 * normalization off, the fixed scale and offset are applied (VW-357). Only the root's scale and
 * position change (VW-358).
 */
export function applyModelTransform(root: Object3D, options: ModelTransformOptions): number {
  if (!options.normalizeModel) {
    root.scale.setScalar(options.modelScale);
    root.position.set(options.modelOffset.x, options.modelOffset.y, options.modelOffset.z);
    root.updateMatrixWorld(true);
    return options.modelScale;
  }
  root.updateMatrixWorld(true);
  const sphere = boundingSphereOfBox(measureMeshBounds(root));
  if (sphere === null || !Number.isFinite(sphere.radius) || sphere.radius <= 0) return 1;
  const factor = options.normalizedRadius / sphere.radius;
  root.scale.multiplyScalar(factor);
  root.position.sub(sphere.center).multiplyScalar(factor);
  root.updateMatrixWorld(true);
  return factor;
}

/** What the light rig reports after aligning to a model. */
export interface ModelMetrics {
  radius: number;
  center: Vector3;
  /** Lowest y of the model's bounding box. */
  floorY: number;
}

export const INITIAL_MODEL_METRICS: Readonly<ModelMetrics> = Object.freeze({
  radius: 1,
  center: new Vector3(),
  floorY: 0,
});

/** Measures a model in world space. Returns `previous` when the model has no geometry. */
export function measureModel(root: Object3D, previous: ModelMetrics): ModelMetrics {
  root.updateMatrixWorld(true);
  const box = measureMeshBounds(root);
  const sphere = boundingSphereOfBox(box);
  if (sphere === null) return previous;
  return { radius: Math.max(sphere.radius, 0.0001), center: sphere.center, floorY: box.min.y };
}
