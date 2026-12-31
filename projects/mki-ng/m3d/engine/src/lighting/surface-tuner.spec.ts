import {
  DataTexture,
  DoubleSide,
  Group,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  NearestFilter,
  PlaneGeometry,
  Vector2,
  type Texture,
} from 'three';
import { DEFAULT_RENDER_SETTINGS, type SurfaceSettings } from './render-settings';
import { SURFACE_TEXTURE_SLOTS, SurfaceTuner } from './surface-tuner';

const neutral = (): SurfaceSettings => ({ ...DEFAULT_RENDER_SETTINGS.surface });

function texture(minFilter: Texture['minFilter'] = LinearFilter): DataTexture {
  const made = new DataTexture(new Uint8Array(4), 1, 1);
  made.minFilter = minFilter;
  made.magFilter = NearestFilter;
  made.generateMipmaps = false;
  return made;
}

function part(material: MeshStandardMaterial | MeshBasicMaterial, name = 'Part'): Mesh {
  const mesh = new Mesh(new PlaneGeometry(), material);
  mesh.name = name;
  return mesh;
}

function model(...meshes: Mesh[]): Group {
  const group = new Group();
  group.add(...meshes);
  return group;
}

describe('SurfaceTuner', () => {
  let tuner: SurfaceTuner;

  beforeEach(() => {
    tuner = new SurfaceTuner();
  });

  it('LR-315 LR-317 LR-346 a new model: every mesh casts and receives shadows, and its materials are listed', () => {
    const a = part(new MeshStandardMaterial(), 'A');
    const b = part(new MeshStandardMaterial(), 'B');
    tuner.modelReady(model(a, b), 8, neutral());
    expect([a.castShadow, a.receiveShadow, b.castShadow, b.receiveShadow]).toEqual([true, true, true, true]);
    expect(tuner.stats()).toEqual({ materials: 2, textures: 0, maxAnisotropy: 8 });

    // The next model starts a new list.
    tuner.modelReady(model(part(new MeshStandardMaterial())), 16, neutral());
    expect(tuner.stats()).toEqual({ materials: 1, textures: 0, maxAnisotropy: 16 });
    expect(tuner.has(a.material as MeshStandardMaterial)).toBeFalse();
  });

  it('LR-318 a material of another kind becomes a rough, double-sided standard material and is freed', () => {
    const map = texture();
    const alphaMap = texture();
    const basic = new MeshBasicMaterial({ name: 'Paint', color: 0x336699, map, alphaMap, transparent: true, opacity: 0.4 });
    let freed = 0;
    basic.addEventListener('dispose', () => freed++);
    const mesh = part(basic);
    const untouched = new MeshStandardMaterial({ roughness: 0.3 });
    const other = part(untouched, 'Other');

    tuner.modelReady(model(mesh, other), 1, neutral());

    const converted = mesh.material as MeshStandardMaterial;
    expect(converted.isMeshStandardMaterial).toBeTrue();
    expect(converted.name).toBe('Paint');
    expect(converted.color.getHex()).toBe(0x336699);
    expect([converted.map, converted.alphaMap]).toEqual([map, alphaMap]);
    expect([converted.transparent, converted.opacity, converted.side]).toEqual([true, 0.4, DoubleSide]);
    expect([converted.roughness, converted.metalness]).toEqual([0.9, 0.1]);
    expect(freed).toBe(1);
    // A material that is already physically based is kept as it is.
    expect(other.material).toBe(untouched);
  });

  it('LR-319 LR-336 lists a shared material once and counts distinct textures', () => {
    const shared = new MeshStandardMaterial({ map: texture() });
    const second = new MeshStandardMaterial({ map: shared.map, normalMap: texture() });
    tuner.modelReady(model(part(shared, 'A'), part(shared, 'B'), part(second, 'C')), 4, neutral());
    expect(tuner.stats()).toEqual({ materials: 2, textures: 2, maxAnisotropy: 4 });
  });

  it('LR-320 LR-324 LR-325 LR-326 LR-327 applies the four gains to the values a material came with', () => {
    const plain = new MeshStandardMaterial({ roughness: 0.5, envMapIntensity: 0.8, normalScale: new Vector2(1, 2) });
    const cloth = new MeshPhysicalMaterial({ roughness: 0.9, sheen: 0.5 });
    const noSheen = new MeshPhysicalMaterial({ sheen: 0 });
    tuner.modelReady(model(part(plain, 'A'), part(cloth, 'B'), part(noSheen, 'C')), 1, {
      anisotropicFiltering: true,
      envGain: 2,
      normalGain: 0.5,
      roughnessBias: 0.2,
      sheenGain: 1.5,
    });
    expect(plain.envMapIntensity).toBeCloseTo(1.6, 9);
    expect(plain.roughness).toBeCloseTo(0.7, 9);
    expect(plain.normalScale.toArray()).toEqual([0.5, 1]);
    expect(cloth.roughness).toBe(1);
    expect(cloth.sheen).toBeCloseTo(0.75, 9);
    expect(noSheen.sheen).toBe(0);

    tuner.apply({ ...neutral(), roughnessBias: -0.9, sheenGain: 9 });
    expect(plain.roughness).toBe(0);
    expect(cloth.sheen).toBe(1);
  });

  it('LR-330 LR-337 applying the same gains again changes nothing, and neutral gains restore the original values', () => {
    const material = new MeshStandardMaterial({ roughness: 0.5, envMapIntensity: 0.8 });
    const mesh = part(material);
    tuner.modelReady(model(mesh), 1, neutral());
    const biased = { ...neutral(), roughnessBias: 0.2, envGain: 3 };
    tuner.apply(biased);
    tuner.apply(biased);
    tuner.apply(biased);
    expect(material.roughness).toBeCloseTo(0.7, 9);
    expect(material.envMapIntensity).toBeCloseTo(2.4, 9);

    tuner.apply(neutral());
    expect(material.roughness).toBe(0.5);
    expect(material.envMapIntensity).toBe(0.8);
    // Shadow flags stay.
    expect([mesh.castShadow, mesh.receiveShadow]).toEqual([true, true]);
  });

  it('LR-321 LR-322 textures without mipmaps get trilinear filtering; magnification becomes linear', () => {
    const linear = texture(LinearFilter);
    const nearest = texture(NearestFilter);
    const already = texture(LinearMipmapLinearFilter);
    const versions = [linear.version, nearest.version, already.version];
    tuner.modelReady(model(part(new MeshStandardMaterial({ map: linear, normalMap: nearest, roughnessMap: already }))), 1, {
      ...neutral(),
      anisotropicFiltering: false,
    });
    for (const made of [linear, nearest]) {
      expect(made.minFilter).toBe(LinearMipmapLinearFilter);
      expect(made.generateMipmaps).toBeTrue();
    }
    expect([linear.version, nearest.version].every((version, i) => version > versions[i]!)).toBeTrue();
    expect(already.version).toBe(versions[2]!);
    expect([linear.magFilter, nearest.magFilter, already.magFilter]).toEqual([LinearFilter, LinearFilter, LinearFilter]);
  });

  it('LR-323 covers sixteen texture slots', () => {
    expect(([...SURFACE_TEXTURE_SLOTS] as string[]).sort()).toEqual(
      [
        'alphaMap',
        'anisotropyMap',
        'aoMap',
        'bumpMap',
        'clearcoatMap',
        'clearcoatNormalMap',
        'clearcoatRoughnessMap',
        'displacementMap',
        'map',
        'metalnessMap',
        'normalMap',
        'roughnessMap',
        'sheenColorMap',
        'sheenRoughnessMap',
        'specularColorMap',
        'specularIntensityMap',
      ].sort(),
    );
    const maps = Object.fromEntries(SURFACE_TEXTURE_SLOTS.map((slot) => [slot, texture()]));
    const material = new MeshPhysicalMaterial(maps as never);
    tuner.modelReady(model(part(material)), 4, neutral());
    expect(tuner.stats().textures).toBe(16);
    expect(Object.values(maps).every((made) => made.anisotropy === 4)).toBeTrue();
  });

  it('LR-328 anisotropic filtering uses the hardware maximum, or 1 when switched off, and only touches textures that differ', () => {
    const map = texture(LinearMipmapLinearFilter);
    tuner.modelReady(model(part(new MeshStandardMaterial({ map }))), 16, neutral());
    expect(map.anisotropy).toBe(16);
    const version = map.version;
    tuner.apply(neutral());
    expect(map.version).toBe(version);
    tuner.apply({ ...neutral(), anisotropicFiltering: false });
    expect(map.anisotropy).toBe(1);
    expect(map.version).toBeGreaterThan(version);
  });

  it('LR-329 a material that was never recorded is left alone', () => {
    const stray = new MeshStandardMaterial({ roughness: 0.4 });
    tuner.modelReady(model(part(new MeshStandardMaterial())), 1, neutral());
    tuner.materialReleased(stray);
    tuner.apply({ ...neutral(), roughnessBias: 0.3 });
    expect(stray.roughness).toBe(0.4);
  });

  it('LR-331 a newly mounted material is added without dropping the others, and gets the current gains', () => {
    const first = new MeshStandardMaterial({ roughness: 0.5 });
    const firstPart = part(first, 'A');
    const secondPart = part(new MeshStandardMaterial({ roughness: 0.1 }), 'B');
    tuner.modelReady(model(firstPart, secondPart), 8, neutral());
    const biased = { ...neutral(), roughnessBias: 0.2 };
    tuner.apply(biased);
    tuner.apply(biased);
    tuner.apply(biased);
    expect(first.roughness).toBeCloseTo(0.7, 9);

    const map = texture();
    const fresh = new MeshStandardMaterial({ roughness: 0.25, map });
    secondPart.material = fresh;
    tuner.materialMounted(secondPart);

    expect(fresh.roughness).toBeCloseTo(0.45, 9);
    expect(map.anisotropy).toBe(8);
    expect(first.roughness).toBeCloseTo(0.7, 9);
    expect(tuner.has(first)).toBeTrue();
    expect(tuner.stats().materials).toBe(3);
  });

  it('LR-332 LR-333 a material rewritten in place takes its raw values as the new baseline, except the environment gain', () => {
    const material = new MeshStandardMaterial({ roughness: 0.5, envMapIntensity: 0.8 });
    tuner.modelReady(model(part(material)), 1, { ...neutral(), roughnessBias: 0.2, envGain: 2 });
    expect(material.roughness).toBeCloseTo(0.7, 9);
    expect(material.envMapIntensity).toBeCloseTo(1.6, 9);

    // The editor writes raw values, then reports it.
    material.roughness = 0.3;
    const map = texture();
    material.map = map;
    tuner.materialRewritten(material);
    expect(material.roughness).toBeCloseTo(0.5, 9);
    expect(material.envMapIntensity).toBeCloseTo(1.6, 9);
    expect(map.minFilter).toBe(LinearMipmapLinearFilter);

    tuner.apply({ ...neutral(), roughnessBias: 0.2, envGain: 2 });
    expect(material.roughness).toBeCloseTo(0.5, 9);
    expect(material.envMapIntensity).toBeCloseTo(1.6, 9);

    // A material that was not listed yet joins the list.
    const stranger = new MeshStandardMaterial({ roughness: 0.1 });
    tuner.materialRewritten(stranger);
    expect(tuner.has(stranger)).toBeTrue();
    expect(stranger.roughness).toBeCloseTo(0.3, 9);
  });

  it('MA-380 textures that arrive later are filtered like the rest and move no baseline', () => {
    const material = new MeshStandardMaterial({ roughness: 0.5 });
    const settings = { ...neutral(), roughnessBias: 0.2, normalGain: 2 };
    tuner.modelReady(model(part(material)), 8, settings);
    expect(material.roughness).toBeCloseTo(0.7, 9);

    const late = texture();
    material.roughnessMap = late;
    tuner.texturesChanged(material);
    tuner.texturesChanged(material);
    expect(late.minFilter).toBe(LinearMipmapLinearFilter);
    expect(late.anisotropy).toBe(8);
    // The adjusted value is not taken for a new raw value.
    expect(material.roughness).toBeCloseTo(0.7, 9);
    tuner.apply(neutral());
    expect(material.roughness).toBeCloseTo(0.5, 9);

    // A material nobody listed is left alone.
    const stranger = new MeshStandardMaterial({ roughness: 0.1, map: texture() });
    tuner.texturesChanged(stranger);
    expect(tuner.has(stranger)).toBeFalse();
    expect(stranger.map?.minFilter).toBe(LinearFilter);
  });

  it('LR-334 LR-335 released materials leave the list, and clearing drops every reference', () => {
    const a = new MeshStandardMaterial();
    const b = new MeshStandardMaterial();
    tuner.modelReady(model(part(a, 'A'), part(b, 'B')), 1, neutral());
    tuner.materialReleased(a);
    expect([tuner.has(a), tuner.has(b)]).toEqual([false, true]);
    let freed = 0;
    b.addEventListener('dispose', () => freed++);
    tuner.clear();
    expect(tuner.stats().materials).toBe(0);
    expect(freed).toBe(0);
  });

  it('LR-338 the built-in looks all use neutral gains', () => {
    expect(neutral()).toEqual({ anisotropicFiltering: true, envGain: 1, normalGain: 1, roughnessBias: 0, sheenGain: 1 });
  });
});
