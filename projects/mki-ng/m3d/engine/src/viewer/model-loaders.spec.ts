import { Group, Mesh, MeshStandardMaterial, type Object3D } from 'three';
import { createDefaultModelLoaders, ModelLoaderRegistry, resolveUnitCm } from './model-loaders';
import { collectParts } from './model-prepare';
import { boxMesh, exportGlb, exportGltfJson, exportObj, fbxBytes } from './test-kit.spec';

const context = { basePath: '' };

describe('model loaders', () => {
  it('VW-74 the default registry holds fbx, gltf, glb and obj', () => {
    expect(createDefaultModelLoaders().formats.sort()).toEqual(['fbx', 'glb', 'gltf', 'obj']);
  });

  it('VW-74 loads a binary glTF and returns its scene node', async () => {
    const data = await exportGlb(boxMesh('Heel', [0, 0, 0], [1, 2, 3]));
    const root = await createDefaultModelLoaders().get('glb')!.load(data, context);
    const parts = collectParts(root);
    expect(parts.map((part) => part.name)).toEqual(['Heel']);
    expect((parts[0]!.material as MeshStandardMaterial).isMeshStandardMaterial).toBeTrue();
  });

  it('VW-74 loads a JSON glTF with embedded buffers', async () => {
    const data = await exportGltfJson(boxMesh('Toe', [0, 0, 0], [1, 1, 1]));
    const root = await createDefaultModelLoaders().get('gltf')!.load(data, context);
    expect(collectParts(root).map((part) => part.name)).toEqual(['Toe']);
  });

  it('VW-74 loads an OBJ and returns the loader result itself', async () => {
    const group = new Group();
    group.add(boxMesh('Sole', [0, 0, 0], [1, 1, 1]));
    const root = await createDefaultModelLoaders().get('obj')!.load(exportObj(group), context);
    const parts = collectParts(root);
    expect(parts.length).toBe(1);
    expect(parts[0]!.geometry.getAttribute('position').count).toBeGreaterThan(0);
  });

  it('VW-74 loads a text FBX and returns the loader result itself', async () => {
    const root = await createDefaultModelLoaders().get('fbx')!.load(fbxBytes(), context);
    const parts = collectParts(root);
    expect(parts.map((part) => part.name)).toEqual(['Tri']);
    expect(parts[0]!.geometry.getAttribute('position').count).toBe(3);
  });

  it('VW-374 registers, replaces and removes loaders by lowercase extension', async () => {
    const registry = createDefaultModelLoaders();
    const custom = new Group();
    const remove = registry.register('.STL', async () => custom, { unitCm: 0.1 });
    expect(registry.has('stl')).toBeTrue();
    expect(registry.get('STL')!.unitCm).toBe(0.1);
    expect(await registry.get('stl')!.load(new ArrayBuffer(0), context)).toBe(custom);

    const replacement: Object3D = new Mesh();
    registry.register('glb', async () => replacement);
    expect(await registry.get('glb')!.load(new ArrayBuffer(0), context)).toBe(replacement);

    remove();
    expect(registry.has('stl')).toBeFalse();
    const stale = new ModelLoaderRegistry();
    const removeFirst = stale.register('x', async () => custom);
    stale.register('x', async () => replacement);
    removeFirst();
    expect(stale.has('x')).toBeTrue();
  });

  it('VW-353 picks the length unit: this load, then the source, then the format default', () => {
    const registry = createDefaultModelLoaders();
    expect(resolveUnitCm(2.54, 10, 'glb', {}, registry)).toBe(2.54);
    expect(resolveUnitCm(undefined, 10, 'glb', {}, registry)).toBe(10);
    expect(resolveUnitCm(null, null, 'glb', {}, registry)).toBe(100);
    for (const invalid of [0, -1, NaN, Infinity, '5']) {
      expect(resolveUnitCm(invalid, 10, 'glb', {}, registry)).toBe(10);
      expect(resolveUnitCm(invalid, invalid, 'fbx', {}, registry)).toBe(1);
    }
  });

  it('VW-354 format defaults: glTF and GLB in meters, FBX and OBJ in centimeters, all overridable', () => {
    const registry = createDefaultModelLoaders();
    expect(resolveUnitCm(null, null, 'gltf', {}, registry)).toBe(100);
    expect(resolveUnitCm(null, null, 'glb', {}, registry)).toBe(100);
    expect(resolveUnitCm(null, null, 'fbx', {}, registry)).toBe(1);
    expect(resolveUnitCm(null, null, 'obj', {}, registry)).toBe(1);
    expect(resolveUnitCm(null, null, 'fbx', { fbx: 2.54 }, registry)).toBe(2.54);
    registry.register('stl', async () => new Group(), { unitCm: 0.1 });
    registry.register('ply', async () => new Group());
    expect(resolveUnitCm(null, null, 'stl', {}, registry)).toBe(0.1);
    expect(resolveUnitCm(null, null, 'ply', {}, registry)).toBe(1);
    expect(resolveUnitCm(null, null, null, {}, registry)).toBe(1);
  });
});
