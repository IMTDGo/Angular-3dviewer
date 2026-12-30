import { BufferGeometry, Group, GridHelper, Mesh, OrthographicCamera, Raycaster, Vector2 } from 'three';
import { acceleratedRaycast } from 'three-mesh-bvh';
import { ensureBoundsTrees, installAcceleratedRaycast, isWorldVisible, pickPart, pointerToNdc } from './picking';
import { boxMesh } from './test-kit.spec';

/** Looks down -Z at the origin from z = 10; one world unit is 1/10 of the view. */
function frontCamera(): OrthographicCamera {
  const camera = new OrthographicCamera(-10, 10, 10, -10, 0.1, 100);
  camera.position.set(0, 0, 10);
  camera.lookAt(0, 0, 0);
  return camera;
}

describe('picking', () => {
  it('VW-104 converts a pointer position to normalized device coordinates', () => {
    const rect = { left: 100, top: 50, width: 400, height: 200 };
    expect(pointerToNdc(100, 50, rect).toArray()).toEqual([-1, 1]);
    expect(pointerToNdc(500, 250, rect).toArray()).toEqual([1, -1]);
    expect(pointerToNdc(300, 150, rect).toArray()).toEqual([0, 0]);
    expect(pointerToNdc(200, 100, rect).toArray()).toEqual([-0.5, 0.5]);
  });

  it('VW-105 tests every mesh below the model root, however deep', () => {
    const root = new Group();
    const inner = new Group();
    const deep = boxMesh('Deep', [-1, -1, -1], [1, 1, 1]);
    inner.add(deep);
    root.add(inner);
    root.updateMatrixWorld(true);
    expect(pickPart(new Raycaster(), frontCamera(), new Vector2(0, 0), root)).toBe(deep);
    expect(pickPart(new Raycaster(), frontCamera(), new Vector2(0.9, 0.9), root)).toBeNull();
  });

  it('VW-106 returns the nearest mesh that is visible, skipping hidden ones', () => {
    const root = new Group();
    const near = boxMesh('Near', [-1, -1, 4], [1, 1, 5]);
    const far = boxMesh('Far', [-1, -1, -1], [1, 1, 1]);
    root.add(far, near);
    root.updateMatrixWorld(true);
    const raycaster = new Raycaster();
    expect(pickPart(raycaster, frontCamera(), new Vector2(0, 0), root)).toBe(near);
    near.visible = false;
    expect(pickPart(raycaster, frontCamera(), new Vector2(0, 0), root)).toBe(far);
    // A part inside a hidden group is hidden as well.
    near.visible = true;
    const hiddenGroup = new Group();
    hiddenGroup.visible = false;
    hiddenGroup.add(near);
    root.add(hiddenGroup);
    expect(isWorldVisible(near)).toBeFalse();
    expect(pickPart(raycaster, frontCamera(), new Vector2(0, 0), root)).toBe(far);
  });

  it('VW-107 never hits anything outside the model', () => {
    const root = new Group();
    root.add(boxMesh('Part', [5, 5, -1], [6, 6, 1]));
    root.updateMatrixWorld(true);
    // A grid and a ground plane sit under the pointer, but they are not part of the model.
    const grid = new GridHelper(20, 20);
    const ground = boxMesh('Ground', [-9, -9, -3], [9, 9, -2]);
    grid.updateMatrixWorld(true);
    ground.updateMatrixWorld(true);
    expect(pickPart(new Raycaster(), frontCamera(), new Vector2(0, 0), root)).toBeNull();
  });

  it('VW-108 switches three.js to accelerated ray casting, once', () => {
    installAcceleratedRaycast();
    const raycast = Mesh.prototype.raycast;
    const compute = BufferGeometry.prototype.computeBoundsTree;
    expect(raycast).toBe(acceleratedRaycast);
    expect(typeof compute).toBe('function');
    expect(typeof BufferGeometry.prototype.disposeBoundsTree).toBe('function');
    installAcceleratedRaycast();
    expect(Mesh.prototype.raycast).toBe(raycast);
    expect(BufferGeometry.prototype.computeBoundsTree).toBe(compute);
  });

  it('VW-111 VW-112 builds the acceleration structure of each geometry once', () => {
    const root = new Group();
    const a = boxMesh('A', [-1, -1, -1], [1, 1, 1]);
    const b = boxMesh('B', [2, -1, -1], [4, 1, 1]);
    const shared = new Mesh(a.geometry, a.material);
    root.add(a, b, shared);
    expect(a.geometry.boundsTree).toBeUndefined();
    // Two geometries, although three meshes use them.
    expect(ensureBoundsTrees(root)).toBe(2);
    expect(a.geometry.boundsTree).toBeDefined();
    expect(b.geometry.boundsTree).toBeDefined();
    expect(ensureBoundsTrees(root)).toBe(0);
  });

  it('VW-113 finds the same part with and without an acceleration structure', () => {
    const root = new Group();
    const near = boxMesh('Near', [-1, -1, 4], [1, 1, 5]);
    const far = boxMesh('Far', [-1, -1, -1], [1, 1, 1]);
    root.add(far, near);
    root.updateMatrixWorld(true);
    const raycaster = new Raycaster();
    expect(near.geometry.boundsTree).toBeUndefined();
    const before = pickPart(raycaster, frontCamera(), new Vector2(0, 0), root);
    ensureBoundsTrees(root);
    const after = pickPart(raycaster, frontCamera(), new Vector2(0, 0), root);
    expect(before).toBe(near);
    expect(after).toBe(near);
  });
});
