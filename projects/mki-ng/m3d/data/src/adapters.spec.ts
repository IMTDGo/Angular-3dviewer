import { Color, MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial, Texture } from 'three';
import {
  AdapterNotFoundError,
  createDefaultAdapterRegistry,
  createImageSetAdapter,
  createThreeMaterialAdapter,
  matchTextureSuffix,
  MaterialAdapterRegistry,
  type MaterialAdapter,
  type MaterialSource,
} from './adapters';
import { normalizeRecord } from './normalize';

function canvasTexture(): Texture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 2;
  return new Texture(canvas);
}

describe('material adapters', () => {
  it('MD-96 a material source returns records or any format an adapter understands', async () => {
    const registry = createDefaultAdapterRegistry();
    const source: MaterialSource = {
      get: async (key) => (key === 'record' ? { layers: [{ channels: { roughness: { value: 0.2 } } }] } : [new File(['x'], 'oak_Roughness.png')]),
      list: async () => [{ key: 'record' }, { key: 'files', note: 'host data' }],
    };
    expect((await source.list!()).map((entry) => entry.key)).toEqual(['record', 'files']);
    const record = normalizeRecord(await source.get('record')).record;
    expect(record.layers[0]!.channels.roughness!.value).toBe(0.2);
    const converted = registry.convert(await source.get('files')).record;
    expect(converted.layers[0]!.channels.roughness!.value).toBe(1);
  });

  it('MD-97 tries adapters from the most recently registered and lets them be removed', () => {
    const adapter = (name: string, accepts: boolean): MaterialAdapter => ({
      name,
      canHandle: () => accepts,
      convert: () => ({ layers: [{ label: name }] }),
    });
    const registry = new MaterialAdapterRegistry();
    registry.register(adapter('first', true));
    const removeSecond = registry.register(adapter('second', true));
    registry.register(adapter('third', false));
    expect(registry.adapterNames).toEqual(['first', 'second', 'third']);
    expect(registry.convert('anything').record.layers[0]!.label).toBe('second');
    removeSecond();
    expect(registry.convert('anything').record.layers[0]!.label).toBe('first');
  });

  it('MD-98 converts a three.js standard material to a single-layer record', () => {
    const material = new MeshStandardMaterial({ color: new Color('#336699'), roughness: 0.35, metalness: 0.8, opacity: 0.9 });
    material.name = 'Painted metal';
    material.map = canvasTexture();
    material.normalMap = canvasTexture();
    material.normalScale.set(0.5, 0.5);
    material.aoMap = canvasTexture();
    material.aoMapIntensity = 0.7;
    material.displacementMap = canvasTexture();
    material.displacementScale = 0.002;
    const record = createDefaultAdapterRegistry({ three: { unitCm: 100 } }).convert(material).record;
    expect(record.layers.length).toBe(1);
    const layer = record.layers[0]!;
    expect(layer.id).toBe('base');
    expect(layer.label).toBe('Painted metal');
    expect(layer.channels.baseColor!.color).toBe('#336699');
    expect(layer.channels.baseColor!.texture).toBe(material.map.image);
    expect(layer.channels.roughness!.value).toBe(0.35);
    expect(layer.channels.metalness!.value).toBe(0.8);
    expect(layer.channels.opacity!.value).toBe(0.9);
    expect(layer.channels.normal).toEqual({ value: 0.5, texture: material.normalMap.image });
    expect(layer.channels.occlusion).toEqual({ value: 0.7, texture: material.aoMap.image });
    expect(layer.channels.height!.value).toBeCloseTo(0.2, 12);
    expect(layer.channels.height!.texture).toBe(material.displacementMap.image);
    expect(layer.channels.ior).toBeUndefined();
  });

  it('MD-98 converts the extra channels of a three.js physical material', () => {
    const material = new MeshPhysicalMaterial({
      transmission: 0.4,
      ior: 1.45,
      sheen: 0.6,
      sheenColor: new Color('#ff0000'),
      sheenRoughness: 0.3,
      clearcoat: 0.9,
      clearcoatRoughness: 0.1,
      anisotropy: 0.5,
      anisotropyRotation: Math.PI / 2,
    });
    const channels = createThreeMaterialAdapter().convert(material) as { layers: [{ channels: Record<string, { value?: number; color?: string }> }] };
    const record = normalizeRecord(channels).record.layers[0]!.channels;
    expect(record.transmission!.value).toBe(0.4);
    expect(record.ior!.value).toBe(1.45);
    expect(record.sheen).toEqual({ value: 0.6, color: '#ff0000' });
    expect(record.sheenRoughness!.value).toBe(0.3);
    expect(record.clearcoat!.value).toBe(0.9);
    expect(record.clearcoatRoughness!.value).toBe(0.1);
    expect(record.anisotropy!.value).toBe(0.5);
    expect(record.anisotropyRotation!.value).toBeCloseTo(0.25, 12);
    expect(record.normal).toBeUndefined();
    expect(record.height).toBeUndefined();
    const adapter = createThreeMaterialAdapter();
    expect(adapter.canHandle(new MeshBasicMaterial())).toBeFalse();
    expect(adapter.canHandle({ roughness: 1 })).toBeFalse();
  });

  it('MD-99 reads a set of image files by file-name suffix (scenario 24)', () => {
    const files = [new File(['a'], 'oak_BaseColor.png'), new File(['b'], 'oak_Normal.png'), new File(['c'], 'oak_Roughness.jpg')];
    const record = createDefaultAdapterRegistry().convert(files).record;
    expect(record.layers.length).toBe(1);
    const channels = record.layers[0]!.channels;
    expect(channels.baseColor!.texture).toBe(files[0]);
    expect(channels.normal!.texture).toBe(files[1]);
    expect(channels.roughness!.texture).toBe(files[2]);
    expect(channels.normal!.value).toBe(1);
    expect(channels.roughness!.value).toBe(1);
    expect(Object.keys(channels).sort()).toEqual(['baseColor', 'normal', 'roughness']);
  });

  it('MD-99 matches every documented suffix, ignoring case and the extension', () => {
    const table: Record<string, string[]> = {
      baseColor: ['basecolor', 'base_color', 'albedo', 'diffuse', 'color', 'col'],
      normal: ['normal', 'nor', 'nrm'],
      roughness: ['roughness', 'rough'],
      metalness: ['metallic', 'metalness', 'metal'],
      occlusion: ['ao', 'occlusion', 'ambientocclusion'],
      height: ['height', 'displacement', 'disp'],
      opacity: ['opacity', 'alpha'],
      transmission: ['transmission', 'translucent'],
    };
    for (const channel of Object.keys(table)) {
      for (const suffix of table[channel]!) {
        expect(matchTextureSuffix(`Wood_${suffix.toUpperCase()}.PNG`)).toBe(channel as never);
        expect(matchTextureSuffix(`dir/sub\\wood-${suffix}.tiff`)).toBe(channel as never);
      }
    }
    expect(matchTextureSuffix('normal.png')).toBe('normal');
    expect(matchTextureSuffix('cacao.png')).toBeNull();
    expect(matchTextureSuffix('wood_preview.png')).toBeNull();
    expect(matchTextureSuffix('wood_metal_rough.png')).toBe('roughness');
  });

  it('MD-99 the suffix table can be replaced, and named texture pairs are accepted', () => {
    const adapter = createImageSetAdapter({ suffixMap: { roughness: ['gloss'], height: ['bump'] } });
    expect(adapter.canHandle([{ name: 'a_gloss.png', texture: 'https://cdn.example/a_gloss.png' }])).toBeTrue();
    expect(adapter.canHandle([])).toBeFalse();
    expect(adapter.canHandle([{ texture: 'x.png' }])).toBeFalse();
    const registry = new MaterialAdapterRegistry();
    registry.register(adapter);
    const channels = registry.convert([
      { name: 'a_gloss.png', texture: 'https://cdn.example/a_gloss.png' },
      { name: 'a_bump.png', texture: { key: 'a/bump' } },
      { name: 'a_roughness.png', texture: 'ignored.png' },
    ]).record.layers[0]!.channels;
    expect(channels.roughness).toEqual({ texture: 'https://cdn.example/a_gloss.png', value: 1 });
    expect(channels.height).toEqual({ texture: { key: 'a/bump' }, value: 0.001 });
  });

  it('MD-100 adapter output is normalized and then treated as a new apply', () => {
    const registry = new MaterialAdapterRegistry();
    registry.register({
      name: 'zeros',
      canHandle: () => true,
      convert: () => ({ layers: [{ channels: { roughness: { value: 0, texture: 'r.png' }, baseColor: { color: 'F80' } }, uv: { repeatX: 'x' } }] }),
    });
    const { record, fixes } = registry.convert({});
    const layer = record.layers[0]!;
    expect(layer.channels.roughness!.value).toBe(1);
    expect(layer.channels.baseColor!.color).toBe('#ff8800');
    expect(layer.uv.repeatX).toBe(1);
    expect(fixes.length).toBeGreaterThan(0);
    expect(normalizeRecord(record).fixes).toEqual([]);
  });

  it('MD-101 reports the input type and the registered adapters when nothing can convert', () => {
    const registry = createDefaultAdapterRegistry();
    let error: unknown;
    try {
      registry.convert(42);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(AdapterNotFoundError);
    expect((error as AdapterNotFoundError).inputType).toBe('number');
    expect((error as AdapterNotFoundError).adapterNames).toEqual(['three-material', 'image-set']);
    expect((error as Error).message).toContain('number');
    expect((error as Error).message).toContain('three-material');
    expect(() => new MaterialAdapterRegistry().convert({})).toThrowError(/\(none\)/);
  });
});
