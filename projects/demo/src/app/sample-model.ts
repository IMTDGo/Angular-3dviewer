import {
  BoxGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  SphereGeometry,
  TorusGeometry,
  type BufferGeometry,
} from 'three';

function part(name: string, geometry: BufferGeometry, color: number, x: number, y: number, z: number): Mesh {
  const mesh = new Mesh(geometry, new MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.05 }));
  mesh.name = name;
  mesh.position.set(x, y, z);
  return mesh;
}

/**
 * A small model built in code, so the demo needs no downloaded asset. Units are centimeters. Two
 * parts share the name "Leg" on purpose: the viewer gives them distinct part keys.
 */
export function createSampleModel(): Group {
  const model = new Group();
  model.name = 'Sample';
  model.add(
    part('Base', new BoxGeometry(24, 2, 16), 0x8d99ae, 0, 1, 0),
    part('Leg', new BoxGeometry(2, 10, 2), 0x2b2d42, -9, 7, 0),
    part('Leg', new BoxGeometry(2, 10, 2), 0x2b2d42, 9, 7, 0),
    part('Body', new CylinderGeometry(5, 6, 12, 48), 0xef8354, 0, 8, 0),
    part('Ring', new TorusGeometry(6.4, 0.7, 20, 64).rotateX(Math.PI / 2), 0xffd166, 0, 11, 0),
    part('Top', new SphereGeometry(4.5, 48, 32), 0x4f9dde, 0, 17, 0),
  );
  return model;
}
