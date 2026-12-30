import { Group, Line, BufferGeometry, Vector3 } from 'three';
import { DEFAULT_VIEWER_CONFIG } from './config';
import {
  applyModelTransform,
  boundingSphereOfBox,
  INITIAL_MODEL_METRICS,
  measureMeshBounds,
  measureModel,
} from './model-measure';
import { millimetersPerWorldUnit } from './camera-math';
import { boxMesh, scenarioModel } from './test-kit.spec';

const options = (overrides: Partial<typeof DEFAULT_VIEWER_CONFIG> = {}) => ({ ...DEFAULT_VIEWER_CONFIG, ...overrides });

describe('model measurement and normalization', () => {
  it('VW-355 scales the bounding sphere to the reference radius and centers it (scenario 35)', () => {
    const root = scenarioModel();
    root.updateMatrixWorld(true);
    const before = boundingSphereOfBox(measureMeshBounds(root))!;
    // Vertex positions are 32-bit floats, so compare to six decimals.
    expect(before.radius).toBeCloseTo(0.3, 6);
    expect(before.center.toArray()).toEqual([0, 0.1, 0]);

    const factor = applyModelTransform(root, options());
    expect(factor).toBeCloseTo(20, 5);
    expect(root.scale.toArray().map((value) => +value.toFixed(5))).toEqual([20, 20, 20]);
    expect(root.position.toArray().map((value) => +value.toFixed(5) + 0)).toEqual([0, -2, 0]);
    expect(millimetersPerWorldUnit(100, factor)).toBeCloseTo(50, 5);

    const metrics = measureModel(root, INITIAL_MODEL_METRICS);
    expect(metrics.radius).toBeCloseTo(6, 9);
    expect(metrics.center.length()).toBeCloseTo(0, 9);
    expect(metrics.floorY).toBeCloseTo(-2, 9);
    expect(metrics.floorY + metrics.radius * DEFAULT_VIEWER_CONFIG.gridLiftRatio).toBeCloseTo(-1.994, 9);
  });

  it('VW-355 keeps the transform the loader gave the root and measures meshes only', () => {
    const root = new Group();
    root.scale.setScalar(0.01);
    root.position.set(5, 5, 5);
    root.rotation.y = Math.PI / 2;
    const child = new Group();
    child.position.set(100, 0, 0);
    child.add(boxMesh('A', [-20, 0, -20], [20, 20, 20]));
    root.add(child);
    const farLine = new Line(new BufferGeometry().setFromPoints([new Vector3(0, 0, 0), new Vector3(9999, 0, 0)]));
    root.add(farLine);

    applyModelTransform(root, options({ normalizedRadius: 3 }));
    const metrics = measureModel(root, INITIAL_MODEL_METRICS);
    expect(metrics.radius).toBeCloseTo(3, 9);
    expect(metrics.center.length()).toBeCloseTo(0, 9);
    expect(root.rotation.y).toBe(Math.PI / 2);
    expect(root.scale.x).toBeCloseTo(0.01 * (3 / 0.3), 12);
  });

  it('VW-356 a model without geometry is left untouched, with a scale factor of 1 (scenario 38)', () => {
    const root = new Group();
    root.add(new Group());
    root.position.set(1, 2, 3);
    root.scale.set(2, 2, 2);
    expect(applyModelTransform(root, options())).toBe(1);
    expect(root.position.toArray()).toEqual([1, 2, 3]);
    expect(root.scale.toArray()).toEqual([2, 2, 2]);
    expect(measureMeshBounds(root).isEmpty()).toBeTrue();
  });

  it('VW-357 with normalization off the fixed scale and offset apply (scenario 37)', () => {
    const root = scenarioModel();
    root.position.set(9, 9, 9);
    const factor = applyModelTransform(root, options({ normalizeModel: false }));
    expect(factor).toBe(0.4);
    expect(root.scale.toArray()).toEqual([0.4, 0.4, 0.4]);
    expect(root.position.toArray()).toEqual([0, -1, 0]);
    expect(millimetersPerWorldUnit(1, factor)).toBeCloseTo(25, 12);
  });

  it('VW-358 normalization changes only the root scale and position', () => {
    const root = scenarioModel();
    root.rotation.set(0.1, 0.2, 0.3);
    const mesh = root.children[0]!;
    const positions = Array.from((mesh as never as { geometry: BufferGeometry }).geometry.getAttribute('position').array);
    const childPosition = mesh.position.clone();
    const rotation = root.quaternion.clone();
    applyModelTransform(root, options());
    expect(Array.from((mesh as never as { geometry: BufferGeometry }).geometry.getAttribute('position').array)).toEqual(positions);
    expect(mesh.position.equals(childPosition)).toBeTrue();
    expect(mesh.scale.toArray()).toEqual([1, 1, 1]);
    expect(root.quaternion.equals(rotation)).toBeTrue();
  });

  it('VW-91 reports the bounding radius and the lowest point, keeping the last result for an empty model', () => {
    expect(INITIAL_MODEL_METRICS.radius).toBe(1);
    expect(INITIAL_MODEL_METRICS.floorY).toBe(0);
    const root = new Group();
    root.add(boxMesh('A', [-3, -1, -4], [3, 1, 4]));
    const metrics = measureModel(root, INITIAL_MODEL_METRICS);
    expect(metrics.radius).toBeCloseTo(Math.hypot(6, 2, 8) / 2, 9);
    expect(metrics.floorY).toBe(-1);
    expect(measureModel(new Group(), metrics)).toBe(metrics);
  });
});
