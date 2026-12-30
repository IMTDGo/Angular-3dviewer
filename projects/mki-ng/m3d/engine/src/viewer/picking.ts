import { BufferGeometry, Mesh, Vector2, type Object3D, type OrthographicCamera, type PerspectiveCamera, type Raycaster } from 'three';
import { acceleratedRaycast, computeBoundsTree, disposeBoundsTree } from 'three-mesh-bvh';

let installed = false;

/**
 * Switches three.js to accelerated ray casting. The change is global and is made once (VW-108).
 * A geometry without an acceleration structure is still tested correctly, only slower (VW-113).
 */
export function installAcceleratedRaycast(): void {
  if (installed) return;
  installed = true;
  BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
  BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree;
  Mesh.prototype.raycast = acceleratedRaycast;
}

// The switch is made when this module loads.
installAcceleratedRaycast();

/** Builds the acceleration structure of every geometry that has none yet (VW-111, VW-112). */
export function ensureBoundsTrees(root: Object3D): number {
  let built = 0;
  root.traverse((object) => {
    const mesh = object as Mesh;
    if (!mesh.isMesh || mesh.geometry.boundsTree) return;
    mesh.geometry.computeBoundsTree();
    built++;
  });
  return built;
}

/** Whether an object and all of its ancestors are visible. */
export function isWorldVisible(object: Object3D): boolean {
  for (let node: Object3D | null = object; node; node = node.parent) {
    if (!node.visible) return false;
  }
  return true;
}

export interface RectLike {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Converts a pointer position in the window to normalized device coordinates (VW-104). */
export function pointerToNdc(clientX: number, clientY: number, rect: RectLike, target = new Vector2()): Vector2 {
  return target.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
}

/**
 * The nearest visible mesh of the model under the given position, or `null` (VW-105, VW-106).
 * Only the model is tested, so helpers and ground planes can never be hit (VW-107).
 */
export function pickPart(
  raycaster: Raycaster,
  camera: PerspectiveCamera | OrthographicCamera,
  ndc: Vector2,
  root: Object3D,
): Mesh | null {
  camera.updateMatrixWorld();
  raycaster.setFromCamera(ndc, camera);
  // One hit per mesh is enough to find the nearest mesh.
  raycaster.firstHitOnly = true;
  // three.js does not check visibility while ray casting, so hidden parts are filtered here.
  for (const hit of raycaster.intersectObject(root, true)) {
    if ((hit.object as Mesh).isMesh && isWorldVisible(hit.object)) return hit.object as Mesh;
  }
  return null;
}
