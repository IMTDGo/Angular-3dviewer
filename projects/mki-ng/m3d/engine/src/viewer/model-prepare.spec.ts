import {
  BoxGeometry,
  DoubleSide,
  FrontSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshPhongMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  type Material,
} from 'three';
import {
  assignPartKeys,
  BASE_VISIBLE_FIELD,
  collectParts,
  createDefaultPartMaterial,
  disposeModel,
  getPartKey,
  materialTextures,
  nameUnnamedParts,
  prepareInitialMaterial,
  prepareParts,
} from './model-prepare';
import { tinyTexture } from './test-kit.spec';

function named(...names: string[]): Mesh[] {
  return names.map((name) => {
    const mesh = new Mesh(new BoxGeometry(1, 1, 1), new MeshStandardMaterial());
    mesh.name = name;
    return mesh;
  });
}

function disposals(target: { addEventListener(type: 'dispose', listener: () => void): void }): { count: number } {
  const counter = { count: 0 };
  target.addEventListener('dispose', () => counter.count++);
  return counter;
}

describe('model preparation', () => {
  it('VW-83 names unnamed parts Mesh_ plus the count of distinct names so far plus one', () => {
    const parts = named('', 'A', '', 'A', '  ');
    nameUnnamedParts(parts, 'Mesh_');
    expect(parts.map((part) => part.name)).toEqual(['Mesh_1', 'A', 'Mesh_3', 'A', 'Mesh_4']);
  });

  it('VW-83 visits parts in depth-first order', () => {
    const root = new Group();
    const [a, b, c, d] = named('a', 'b', 'c', 'd') as [Mesh, Mesh, Mesh, Mesh];
    const inner = new Group();
    inner.add(b, c);
    a.add(inner);
    root.add(a, d);
    expect(collectParts(root).map((part) => part.name)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('VW-360 VW-361 VW-362 gives every part a unique key and leaves the names alone (scenario 39)', () => {
    const parts = named('A', 'A', 'A#2', '');
    nameUnnamedParts(parts, 'Mesh_');
    const index = assignPartKeys(parts);
    expect(parts.map(getPartKey)).toEqual(['A', 'A#3', 'A#2', 'Mesh_3']);
    expect(parts.map((part) => part.name)).toEqual(['A', 'A', 'A#2', 'Mesh_3']);
    expect([...index.keys()]).toEqual(['A', 'A#3', 'A#2', 'Mesh_3']);
    expect(index.get('A#3')).toBe(parts[1]!);
    expect(new Set(index.keys()).size).toBe(parts.length);
  });

  it('VW-361 uses the key resolver for candidates and falls back to the name', () => {
    const parts = named('L_a', 'L_b', 'Heel');
    assignPartKeys(parts, (name) => (name.startsWith('L_') ? 'Left' : ''));
    expect(parts.map(getPartKey)).toEqual(['Left', 'Left#2', 'Heel']);
  });

  it('VW-86 the default material is white, rough, slightly metallic, double-sided and smooth', () => {
    const material = createDefaultPartMaterial();
    expect(material.isMeshStandardMaterial).toBeTrue();
    expect(material.color.getHexString()).toBe('ffffff');
    expect(material.roughness).toBe(0.9);
    expect(material.metalness).toBe(0.1);
    expect(material.side).toBe(DoubleSide);
    expect(material.flatShading).toBeFalse();
    expect(createDefaultPartMaterial()).not.toBe(material);
  });

  it('VW-375 VW-376 keeps standard and physical materials as they are, textures included (scenario 43)', () => {
    const standard = new MeshStandardMaterial({ color: 0x336699, map: tinyTexture(), side: FrontSide });
    const physical = new MeshPhysicalMaterial({ clearcoat: 1 });
    for (const material of [standard, physical]) {
      const mesh = new Mesh(new BoxGeometry(), material);
      const disposed = disposals(material);
      prepareInitialMaterial(mesh, true);
      expect(mesh.material).toBe(material);
      expect(disposed.count).toBe(0);
    }
    expect(standard.map).not.toBeNull();
    expect(standard.side).toBe(FrontSide);
  });

  it('VW-376 replaces a non-standard material by a standard one that keeps its look (scenario 43)', () => {
    const map = tinyTexture();
    const normalMap = tinyTexture();
    const alphaMap = tinyTexture();
    const phong = new MeshPhongMaterial({ color: 0xff0000, map, normalMap, alphaMap, transparent: true, opacity: 0.5 });
    phong.name = 'Red';
    const materialDisposed = disposals(phong);
    const mapDisposed = disposals(map);
    const mesh = new Mesh(new BoxGeometry(), phong);
    prepareInitialMaterial(mesh, true);
    const result = mesh.material as unknown as MeshStandardMaterial;
    expect(result.isMeshStandardMaterial).toBeTrue();
    expect(result.name).toBe('Red');
    expect(result.color.getHexString()).toBe('ff0000');
    expect(result.map).toBe(map);
    expect(result.normalMap).toBe(normalMap);
    expect(result.alphaMap).toBe(alphaMap);
    expect(result.transparent).toBeTrue();
    expect(result.opacity).toBe(0.5);
    expect(result.side).toBe(DoubleSide);
    expect(result.roughness).toBe(0.9);
    expect(result.metalness).toBe(0.1);
    expect(materialDisposed.count).toBe(1);
    expect(mapDisposed.count).toBe(0);
  });

  it('VW-85 VW-376 handles every entry of a material array', () => {
    const standard = new MeshStandardMaterial();
    const basic = new MeshBasicMaterial({ color: 0x00ff00 });
    const mesh = new Mesh(new BoxGeometry(), [standard, basic]);
    prepareInitialMaterial(mesh, true);
    const result = mesh.material as Material[];
    expect(result.length).toBe(2);
    expect(result[0]).toBe(standard);
    expect((result[1] as MeshStandardMaterial).isMeshStandardMaterial).toBeTrue();
    expect((result[1] as MeshStandardMaterial).color.getHexString()).toBe('00ff00');
  });

  it('VW-377 a part without a material gets the default material, whatever the setting', () => {
    for (const keep of [true, false]) {
      const mesh = new Mesh(new BoxGeometry());
      (mesh as { material: unknown }).material = undefined;
      prepareInitialMaterial(mesh, keep);
      const material = mesh.material as MeshStandardMaterial;
      expect(material.isMeshStandardMaterial).toBeTrue();
      expect(material.color.getHexString()).toBe('ffffff');
    }
  });

  it('VW-378 when model materials are not kept, the original and its textures are released (scenario 44)', () => {
    const map = tinyTexture();
    const first = new MeshStandardMaterial({ color: 0x336699, map });
    const second = new MeshPhongMaterial();
    const counters = [disposals(first), disposals(second), disposals(map)];
    const mesh = new Mesh(new BoxGeometry(), [first, second]);
    prepareInitialMaterial(mesh, false);
    const material = mesh.material as unknown as MeshStandardMaterial;
    expect(Array.isArray(mesh.material)).toBeFalse();
    expect(material.color.getHexString()).toBe('ffffff');
    expect(material.map).toBeNull();
    expect(counters.map((counter) => counter.count)).toEqual([1, 1, 1]);
  });

  it('VW-87 VW-88 every part casts shadows and remembers its visibility at load', () => {
    const parts = named('shown', 'hidden');
    parts[1]!.visible = false;
    prepareParts(parts, true);
    expect(parts.map((part) => part.castShadow)).toEqual([true, true]);
    expect(parts.map((part) => part.userData[BASE_VISIBLE_FIELD])).toEqual([true, false]);
    expect(parts.map((part) => part.receiveShadow)).toEqual([false, false]);
  });

  it('VW-343 releasing a model releases every geometry, material and texture once', () => {
    const map = tinyTexture();
    const emissiveMap = tinyTexture();
    const shared = new MeshStandardMaterial({ map, emissiveMap });
    const other = new MeshStandardMaterial({ map });
    const geometry = new BoxGeometry();
    const root = new Group();
    root.add(new Mesh(geometry, shared), new Mesh(geometry, [shared, other]), new Group());
    const counters = [geometry, shared, other, map, emissiveMap].map(disposals);
    expect(materialTextures(shared).length).toBe(2);
    disposeModel(root);
    expect(counters.map((counter) => counter.count)).toEqual([1, 1, 1, 1, 1]);
  });

  it('VW-343 releases the acceleration structure of a geometry before the geometry', () => {
    const order: string[] = [];
    const geometry = new BoxGeometry();
    (geometry as unknown as { disposeBoundsTree: () => void }).disposeBoundsTree = () => order.push('bvh');
    geometry.addEventListener('dispose', () => order.push('geometry'));
    disposeModel(new Mesh(geometry, new MeshStandardMaterial()));
    expect(order).toEqual(['bvh', 'geometry']);
  });

  it('VW-345 a texture taken over by the cache callback is not released directly', () => {
    const cached = tinyTexture();
    const own = tinyTexture();
    const counters = [disposals(cached), disposals(own)];
    const released: unknown[] = [];
    disposeModel(new Mesh(new BoxGeometry(), new MeshStandardMaterial({ map: cached, normalMap: own })), (texture) => {
      if (texture !== cached) return false;
      released.push(texture);
      return true;
    });
    expect(released).toEqual([cached]);
    expect(counters.map((counter) => counter.count)).toEqual([0, 1]);
  });
});
