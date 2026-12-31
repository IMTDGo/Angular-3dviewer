import {
  BoxGeometry,
  type CanvasTexture,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  SphereGeometry,
  Texture,
  type Material,
  type Object3D,
} from 'three';
import type { PartAssignment } from '@mki-ng/m3d/data';
import { SurfaceTuner } from '../lighting/surface-tuner';
import { DEFAULT_RENDER_SETTINGS } from '../lighting/render-settings';
import type { MaterialHandOff, MaterialViewLink } from '../viewer/collaborators';
import { consoleDiagnostics } from './material-config';
import { assignPartKeys, collectParts, getPartKey } from '../viewer/model-prepare';
import {
  ManualFrames,
  assign,
  baseRecord,
  createEngine,
  flush,
  materialOf,
  partsModel,
  pixelCanvas,
  solidCanvas,
} from './material-kit.spec';
import { hasGeneratedTangents } from './tangents';
import { TEXTURE_SOURCE_FIELD } from './texture-cache';

const physical = (material: Material): MeshPhysicalMaterial => material as MeshPhysicalMaterial;
const red = baseRecord({ baseColor: { color: '#ff0000' }, roughness: { value: 0.35 } });
const blue = baseRecord({ baseColor: { color: '#0000ff' } });

/** A record with one texture per given URL, on normal, roughness and metalness. */
function textured(...urls: string[]): ReturnType<typeof baseRecord> {
  const [normal, roughness, metalness] = urls;
  return baseRecord({
    ...(normal ? { normal: { value: 1, texture: normal } } : {}),
    ...(roughness ? { roughness: { value: 1, texture: roughness } } : {}),
    ...(metalness ? { metalness: { value: 1, texture: metalness } } : {}),
  });
}

/** A hand-off that writes down what it is told. */
class RecordingSurface implements MaterialHandOff {
  readonly calls: [string, unknown][] = [];
  materialMounted(target: Object3D): void {
    this.calls.push(['mounted', target]);
  }
  materialRewritten(material: Material): void {
    this.calls.push(['rewritten', material]);
  }
  texturesChanged(material: Material): void {
    this.calls.push(['textures', material]);
  }
  materialReleased(material: Material): void {
    this.calls.push(['released', material]);
  }
  names(): string[] {
    return this.calls.map(([name]) => name);
  }
}

function link(surface: MaterialHandOff | null = null): MaterialViewLink & { appearance: number; preview: number } {
  const state = {
    surface,
    appearance: 0,
    preview: 0,
    appearanceChanged: () => void (state.appearance += 1),
    previewChanged: () => void (state.preview += 1),
  };
  return state;
}

describe('MaterialEngine', () => {
  describe('parts', () => {
    it('MA-15 MA-16 MA-25 MA-04 lists every mesh as a part under the key the viewer gave it', () => {
      const { engine } = createEngine();
      const model = partsModel(['Sole', 'Upper', 'Sole']);
      const nested = new Group();
      nested.add(new Mesh(new BoxGeometry(1, 1, 1), new MeshStandardMaterial()));
      (nested.children[0] as Mesh).name = 'Lace';
      model.add(nested);
      assignPartKeys(collectParts(model));
      engine.registerModel(model, { unitCm: 1 });

      expect(engine.partKeys()).toEqual(['Sole', 'Upper', 'Sole#2', 'Lace']);
      expect(engine.getPart('Sole#2')).toBe(model.children[2] as Mesh);
      expect(engine.getPart('Lace')).toBe(nested.children[0] as Mesh);
      expect(engine.getPart('Missing')).toBeNull();
      expect(engine.getSnapshot('Missing')).toBeNull();

      // A new model replaces the list; nothing of the old one is left.
      engine.registerModel(partsModel(['Other']));
      expect(engine.partKeys()).toEqual(['Other']);
      expect(engine.getPart('Sole')).toBeNull();
    });

    it('MA-16 MA-17 MA-18 names and keys the meshes of a model that did not come through the viewer', async () => {
      const { engine, idle } = createEngine();
      const model = partsModel(['', 'Strap', '', 'Strap'], false);
      engine.registerModel(model);
      expect(model.children.map((child) => child.name)).toEqual(['Mesh_1', 'Strap', 'Mesh_3', 'Strap']);
      expect(engine.partKeys()).toEqual(['Mesh_1', 'Strap', 'Mesh_3', 'Strap#2']);
      expect(getPartKey(model.children[3] as Mesh)).toBe('Strap#2');

      // Two meshes with one name are two parts, each with a material of its own.
      await engine.applyRecords([assign('Strap', red), assign('Strap#2', blue)]);
      await idle();
      expect(physical(materialOf(engine, 'Strap')).color.getHexString()).toBe('ff0000');
      expect(physical(materialOf(engine, 'Strap#2')).color.getHexString()).toBe('0000ff');

      const custom = createEngine({ config: { unnamedPartPrefix: 'Part-' }, partKeyResolver: (name) => name.toUpperCase() });
      custom.engine.registerModel(partsModel(['', 'a'], false));
      expect(custom.engine.partKeys()).toEqual(['PART-1', 'A']);
    });

    it('MA-19 MA-20 MA-21 MA-22 MA-407 keeps standard materials and makes the rest usable', () => {
      const { engine } = createEngine();
      const model = partsModel(['Standard', 'Basic', 'Bare']);
      const [standard, basic, bare] = model.children as Mesh[];
      const kept = standard!.material as MeshStandardMaterial;
      kept.roughness = 0.42;
      kept.name = 'own';
      const legacy = new MeshBasicMaterial({ color: 0x336699 });
      let legacyDisposed = 0;
      legacy.addEventListener('dispose', () => (legacyDisposed += 1));
      basic!.material = legacy;
      (bare as unknown as { material: null }).material = null;
      bare!.castShadow = false;
      engine.registerModel(model);

      expect(standard!.material).toBe(kept);
      expect([kept.roughness, kept.name]).toEqual([0.42, 'own']);

      const converted = basic!.material as MeshStandardMaterial;
      expect(converted.isMeshStandardMaterial).toBe(true);
      expect(converted.color.getHexString()).toBe('336699');
      expect(legacyDisposed).toBe(1);

      const fallback = bare!.material as MeshStandardMaterial;
      expect(fallback.isMeshStandardMaterial).toBe(true);
      expect([fallback.color.getHexString(), fallback.roughness, fallback.metalness]).toEqual(['ffffff', 0.9, 0.1]);
      expect(bare!.castShadow).toBe(true);
    });

    it('MA-23 MA-30 MA-424 removing a record brings the untouched initial material back', async () => {
      const { engine, idle } = createEngine();
      const model = partsModel(['Body']);
      const initial = (model.children[0] as Mesh).material as MeshStandardMaterial;
      let initialDisposed = 0;
      initial.addEventListener('dispose', () => (initialDisposed += 1));
      engine.registerModel(model);
      let appearance = 0;
      engine.onAppearanceChanged(() => (appearance += 1));

      await engine.applyRecords([assign('Body', red)]);
      await idle();
      const made = materialOf(engine, 'Body');
      expect(made).not.toBe(initial);
      let madeDisposed = 0;
      made.addEventListener('dispose', () => (madeDisposed += 1));
      const before = appearance;

      expect(engine.removePartMaterial('Body')).toBe(true);
      expect(materialOf(engine, 'Body')).toBe(initial);
      expect([initial.roughness, initial.color.getHexString()]).toEqual([0.6, '808080']);
      expect(initialDisposed).toBe(0);
      expect(madeDisposed).toBe(1);
      expect(engine.getSnapshot('Body')).toBeNull();
      expect(appearance).toBe(before + 1);

      // Nothing to remove the second time.
      expect(engine.removePartMaterial('Body')).toBe(false);
      expect(appearance).toBe(before + 1);
    });

    it('MA-29 a part with several materials gets one, and its own several back', async () => {
      const { engine, idle } = createEngine();
      const model = partsModel(['Shoe']);
      const mesh = model.children[0] as Mesh;
      const several = [new MeshStandardMaterial({ color: 0x111111 }), new MeshStandardMaterial({ color: 0x222222 })];
      mesh.material = several;
      engine.registerModel(model);
      const initial = mesh.material as Material[];
      expect(initial).toEqual(several);
      expect(engine.partKeys()).toEqual(['Shoe']);

      await engine.applyRecords([assign('Shoe', red)]);
      await idle();
      expect(Array.isArray(mesh.material)).toBe(false);
      expect(physical(materialOf(engine, 'Shoe')).color.getHexString()).toBe('ff0000');

      engine.removePartMaterial('Shoe');
      expect(mesh.material as Material[]).toBe(initial);
      expect(initial[0]).toBe(several[0] as Material);
      expect(initial[1]).toBe(several[1] as Material);
    });

    it('MA-14 MA-30 in read-only mode nothing is stored and no material changes', async () => {
      const { engine, idle } = createEngine({ config: { readOnly: true } });
      engine.loadAssignments([assign('Body', red)]);
      const model = partsModel(['Body', 'Sole']);
      engine.registerModel(model);
      await idle();
      const shown = materialOf(engine, 'Body');

      const result = await engine.applyRecords([assign('Body', blue), assign('Sole', blue)]);
      expect(result).toEqual({ applied: [], skipped: ['Body', 'Sole'], failed: [] });
      expect(engine.getSnapshot('Body')?.record).toBe(red);
      expect(engine.getSnapshot('Sole')).toBeNull();
      expect(engine.removePartMaterial('Body')).toBe(false);
      expect(materialOf(engine, 'Body')).toBe(shown);
    });
  });

  describe('applying records', () => {
    it('MA-31 MA-32 MA-234 MA-421 every part gets a material of its own, built anew each time', async () => {
      const { engine, idle } = createEngine();
      engine.registerModel(partsModel(['A', 'B']));
      await engine.applyRecords([assign('A', red), assign('B', red)]);
      await idle();
      const first = materialOf(engine, 'A');
      expect(first).toBeInstanceOf(MeshPhysicalMaterial);
      expect(materialOf(engine, 'B')).not.toBe(first);

      // The material is rebuilt from the record, never patched and never read back.
      physical(first).roughness = 0.99;
      await engine.applySnapshots(['A']);
      await idle();
      const second = materialOf(engine, 'A');
      expect(second).not.toBe(first);
      expect(physical(second).roughness).toBe(0.35);
    });

    it('MA-12 MA-230 MA-232 MA-378 MA-381 mounting tells the pipeline, then frees the material it replaced', async () => {
      const { engine, idle } = createEngine();
      const surface = new RecordingSurface();
      const view = link(surface);
      engine.attachView(view);
      engine.registerModel(partsModel(['A']));
      const mesh = engine.getPart('A') as Mesh;

      await engine.applyRecords([assign('A', red)]);
      await idle();
      const first = materialOf(engine, 'A');
      expect(surface.calls).toEqual([['mounted', mesh]]);
      expect(view.appearance).toBe(1);
      let disposedAfterNotice = false;
      first.addEventListener('dispose', () => (disposedAfterNotice = surface.names().includes('released')));

      await engine.applyRecords([assign('A', blue)]);
      await idle();
      expect(surface.calls).toEqual([
        ['mounted', mesh],
        ['mounted', mesh],
        ['released', first],
      ]);
      expect(disposedAfterNotice).toBe(true);
      expect(view.appearance).toBe(2);
      expect(view.preview).toBe(0);
    });

    it('MA-231 MA-240 MA-415 MA-420 a part the model does not have is skipped and reported', async () => {
      const { engine, log, idle } = createEngine();
      engine.registerModel(partsModel(['A']));

      const result = await engine.applyRecords([assign('Ghost', red), assign('A', red), { record: red } as PartAssignment]);
      expect(result).toEqual({ applied: ['A'], skipped: ['Ghost'], failed: [] });
      expect(engine.getSnapshot('Ghost')).toBeNull();

      expect(() => engine.loadAssignments([assign('Ghost', red), assign('A', blue)])).not.toThrow();
      await idle();
      expect(physical(materialOf(engine, 'A')).color.getHexString()).toBe('0000ff');
      const skipped = log.entries.find((entry) => entry.code === 'part-not-in-model');
      expect(skipped).toEqual(jasmine.objectContaining({ partKey: 'Ghost', level: 'warn' }));
      expect(skipped?.message).toBeTruthy();
      expect(engine.removePartMaterial('Nobody')).toBe(false);
    });

    it('MA-41 a record without layers is skipped with a warning; the others still apply', async () => {
      const { engine, log, idle } = createEngine();
      engine.registerModel(partsModel(['A', 'B']));
      const initial = materialOf(engine, 'A');
      await engine.applyRecords([assign('A', { version: 1, layers: [] }), assign('B', red)]);
      await idle();
      expect(materialOf(engine, 'A')).toBe(initial);
      expect(physical(materialOf(engine, 'B')).color.getHexString()).toBe('ff0000');
      expect(log.entries).toContain(jasmine.objectContaining({ code: 'record-without-layers', partKey: 'A' }));
      expect(engine.isLoading()).toBe(false);
    });

    it('MA-426 layers beyond the limit are ignored, with a warning that names them', async () => {
      const { engine, log, idle } = createEngine({ config: { maxLayers: 2 } });
      engine.registerModel(partsModel(['A']));
      const record = baseRecord({ baseColor: { color: '#00ff00' } });
      const layer = record.layers[0]!;
      record.layers.push({ ...layer, id: 'second', mix: 1 }, { ...layer, id: 'third', mix: 1 }, { ...layer, id: 'fourth', mix: 1 });
      await engine.applyRecords([assign('A', record)]);
      await idle();
      expect(physical(materialOf(engine, 'A')).color.getHexString()).toBe('00ff00');
      const warning = log.entries.find((entry) => entry.code === 'layers-over-limit');
      expect(warning?.partKey).toBe('A');
      expect(warning?.message).toContain('third, fourth');
      expect(warning?.message).not.toContain('second');
    });

    it('MA-55 MA-70 lengths follow the unit of the model and the scale of the part', async () => {
      const { engine, idle } = createEngine();
      const model = partsModel(['Plain', 'Scaled']);
      model.scale.setScalar(0.5);
      model.position.set(3, 1, 0);
      const group = new Group();
      group.scale.setScalar(4);
      const scaled = model.children[1] as Mesh;
      group.add(scaled);
      model.add(group);
      scaled.scale.set(0.5, 0.5, 0.5);
      engine.registerModel(model, { unitCm: 100 });

      const record = baseRecord({ height: { value: 0.2, texture: 'h.png' }, transmission: { value: 0.3 } });
      await engine.applyRecords([assign('Plain', record), assign('Scaled', record)]);
      await idle();
      // The scale of the model itself does not count; the part's scale inside the model does (4 x 0.5).
      const plain = physical(materialOf(engine, 'Plain'));
      const double = physical(materialOf(engine, 'Scaled'));
      expect(plain.displacementScale).toBeCloseTo(0.002, 10);
      expect(plain.thickness).toBeCloseTo(0.003, 10);
      expect(double.displacementScale).toBeCloseTo(0.001, 10);
      expect(double.displacementBias).toBeCloseTo(-0.0005, 10);
      expect(double.thickness).toBeCloseTo(0.0015, 10);
    });

    it('MA-49 MA-382 the color of a part is read from its snapshot, not from the material', async () => {
      const { engine, idle } = createEngine();
      engine.registerModel(partsModel(['A']));
      const record = baseRecord({ baseColor: { color: '#3366cc', texture: 'c.png' }, roughness: { value: 0.4 } });
      await engine.applyRecords([assign('A', record)]);
      await idle();
      const material = physical(materialOf(engine, 'A'));
      expect(material.color.getHexString()).toBe('ffffff');
      // Whatever the pipeline does to the material, the record is what was stored.
      material.roughness = 0.9;
      expect(engine.getSnapshot('A')?.record.layers[0]?.channels.baseColor?.color).toBe('#3366cc');
      expect(engine.getSnapshot('A')?.record.layers[0]?.channels.roughness?.value).toBe(0.4);
    });

    it('MA-116 a part without UVs still gets its material (scenario 27)', async () => {
      const { engine, idle } = createEngine();
      const model = partsModel(['A']);
      (model.children[0] as Mesh).geometry.deleteAttribute('uv');
      engine.registerModel(model);
      const result = await engine.applyRecords([assign('A', textured('n.png', 'r.png'))]);
      await idle();
      expect(result.failed).toEqual([]);
      expect(physical(materialOf(engine, 'A')).normalMap).toBeTruthy();
      expect((model.children[0] as Mesh).geometry.getAttribute('uv2')).toBeUndefined();
    });

    it('MA-115 makes no second UV set', async () => {
      const { engine, idle } = createEngine();
      const model = partsModel(['A']);
      engine.registerModel(model);
      await engine.applyRecords([assign('A', baseRecord({ occlusion: { value: 1, texture: 'ao.png' } }))]);
      await idle();
      const geometry = (model.children[0] as Mesh).geometry;
      expect(geometry.getAttribute('uv1')).toBeUndefined();
      expect(geometry.getAttribute('uv2')).toBeUndefined();
      expect(physical(materialOf(engine, 'A')).aoMap?.channel).toBe(0);
    });
  });

  describe('textures', () => {
    it('MA-178 MA-101 MA-32 three parts share one download and get three textures of their own (scenario 46)', async () => {
      const { engine, loader, idle } = createEngine();
      engine.registerModel(partsModel(['A', 'B', 'C']));
      const record = baseRecord({ baseColor: { color: '#ffffff', texture: 'c.png' } });
      await engine.applyRecords(['A', 'B', 'C'].map((key) => assign(key, record)));
      await idle();
      const maps = ['A', 'B', 'C'].map((key) => physical(materialOf(engine, key)).map as Texture);
      expect(loader.count('c.png')).toBe(1);
      expect(engine.cache.refCount(engine.cache.keyOf('c.png') as string)).toBe(3);
      expect(new Set(maps).size).toBe(3);
      maps[0]!.repeat.set(5, 5);
      expect(maps[1]!.repeat.toArray()).toEqual([1, 1]);
      expect(maps[2]!.repeat.toArray()).toEqual([1, 1]);
    });

    it('MA-193 MA-195 MA-77 MA-200 MA-386 a texture goes into its slot and is reported when it arrives', async () => {
      const { engine, loader, idle } = createEngine();
      engine.registerModel(partsModel(['A']));
      let appearance = 0;
      engine.onAppearanceChanged(() => (appearance += 1));
      const open = loader.hold('o.png');
      const record = baseRecord({ opacity: { value: 1, texture: 'o.png' }, normal: { value: 1, texture: 'n.png' } });
      await engine.applyRecords([assign('A', record)]);
      await flush();
      await flush();
      const material = physical(materialOf(engine, 'A'));
      // Mounted, plus the normal texture; the alpha texture is still on its way.
      expect(appearance).toBe(2);
      expect(material.normalMap).toBeTruthy();
      expect(material.alphaMap).toBeNull();
      expect(material.transparent).toBe(false);

      open();
      await idle();
      expect(appearance).toBe(3);
      expect(material.alphaMap).toBeTruthy();
      expect([material.transparent, material.depthWrite]).toEqual([true, false]);
      expect(material.alphaMap?.userData[TEXTURE_SOURCE_FIELD]).toBe(engine.cache.keyOf('o.png'));
    });

    it('MA-375 MA-393 a part shows its numbers first; each texture that arrives marks the material once', async () => {
      const { engine, loader, idle } = createEngine();
      engine.registerModel(partsModel(['A']));
      const open = [loader.hold('n.png'), loader.hold('r.png')];
      const done = engine.applyRecords([assign('A', baseRecord({ roughness: { value: 0.3, texture: 'r.png' }, normal: { value: 1, texture: 'n.png' } }))]);
      await done;
      const material = physical(materialOf(engine, 'A'));
      expect(material.roughness).toBe(0.3);
      expect([material.normalMap, material.roughnessMap]).toEqual([null, null]);
      expect(engine.isLoading()).toBe(true);

      await flush();
      const version = material.version;
      open[0]!();
      await flush();
      expect(material.normalMap).toBeTruthy();
      expect(material.roughnessMap).toBeNull();
      expect(material.version).toBe(version + 1);
      open[1]!();
      await idle();
      expect(material.version).toBe(version + 2);
    });

    it('MA-197 MA-203 MA-198 never runs more downloads than the limit; a failure frees its place', async () => {
      const { engine, loader, idle } = createEngine({ config: { textureConcurrency: 2 } });
      engine.registerModel(partsModel(['A', 'B', 'C']));
      loader.fail('a-1.png').fail('a-2.png');
      await engine.applyRecords([
        assign('A', textured('a-1.png', 'a-2.png', 'a-3.png')),
        assign('B', textured('b-1.png', 'b-2.png', 'shared.png')),
        assign('C', textured('c-1.png', 'shared.png', 'shared.png')),
      ]);
      await idle();
      expect(loader.peak).toBe(2);
      expect(loader.count('shared.png')).toBe(1);
      expect(physical(materialOf(engine, 'A')).metalnessMap).toBeTruthy();
      expect(physical(materialOf(engine, 'C')).metalnessMap).toBeTruthy();
      expect(engine.loadingState.value).toEqual({ loading: false, progress: 100, settled: 9, total: 9 });
    });

    it('MA-199 MA-208 MA-413 MA-427 a texture that fails leaves its slot empty and is listed (scenario 52)', async () => {
      const { engine, loader, log, idle } = createEngine();
      engine.registerModel(partsModel(['A', 'B']));
      loader.fail('broken.png');
      const lists: number[] = [];
      engine.failedTextures.subscribe((failures) => lists.push(failures.length));
      await engine.applyRecords([assign('A', textured('n.png', 'broken.png')), assign('B', textured('broken.png', 'r.png'))]);
      await idle();

      expect(physical(materialOf(engine, 'A')).normalMap).toBeTruthy();
      expect(physical(materialOf(engine, 'A')).roughnessMap).toBeNull();
      expect(physical(materialOf(engine, 'B')).roughnessMap).toBeTruthy();
      expect(engine.loadingState.value).toEqual({ loading: false, progress: 100, settled: 4, total: 4 });
      const errors = log.entries.filter((entry) => entry.code === 'texture-load-failed');
      expect(errors.map((entry) => [entry.partKey, entry.source, entry.level])).toEqual([
        ['A', 'broken.png', 'error'],
        ['B', 'broken.png', 'error'],
      ]);
      expect(engine.failedTextures.value).toEqual([
        { partKey: 'A', layerIndex: 0, slot: 'roughnessMap', source: 'broken.png', reason: 'Cannot load broken.png' },
        { partKey: 'B', layerIndex: 0, slot: 'normalMap', source: 'broken.png', reason: 'Cannot load broken.png' },
      ]);
      expect(lists).toEqual([1, 2]);

      // A rebuilt part starts with a clean slate; so does a part without a record, and an empty scene.
      await engine.applyRecords([assign('A', red)]);
      await idle();
      expect(engine.failedTextures.value.map((failure) => failure.partKey)).toEqual(['B']);
      engine.removePartMaterial('B');
      expect(engine.failedTextures.value).toEqual([]);
      await engine.applyRecords([assign('A', textured('broken.png'))]);
      await idle();
      expect(engine.failedTextures.value.length).toBe(1);
      engine.sceneWillUnload();
      expect(engine.failedTextures.value).toEqual([]);
    });

    it('MA-413 MA-420 words a failure whatever the host rejects with, and names part and source in the console', async () => {
      const rejections: unknown[] = [new Event('error'), 'Signed link expired', new Error(''), { status: 404 }];
      const reasons: string[] = [];
      const { engine, idle } = createEngine({ loadUrl: () => Promise.reject(rejections.shift()) });
      engine.registerModel(partsModel(['A']));
      for (const url of ['1.png', '2.png', '3.png', '4.png']) {
        await engine.applyRecords([assign('A', textured(url))]);
        await idle();
        reasons.push(...engine.failedTextures.value.map((failure) => failure.reason));
      }
      expect(reasons).toEqual(['Unknown error.', 'Signed link expired', 'Unknown error.', 'Unknown error.']);

      const error = spyOn(console, 'error');
      const warn = spyOn(console, 'warn');
      consoleDiagnostics({ level: 'error', code: 'texture-load-failed', message: 'A texture could not be loaded', partKey: 'A', source: 'n.png' });
      consoleDiagnostics({ level: 'warn', code: 'part-not-in-model', message: 'Skipped', partKey: 'Ghost' });
      consoleDiagnostics({ level: 'warn', code: 'other', message: 'Plain' });
      expect(error.calls.mostRecent().args[0]).toBe('[m3d] A texture could not be loaded (A, n.png)');
      expect(warn.calls.allArgs().map((args) => args[0])).toEqual(['[m3d] Skipped (Ghost)', '[m3d] Plain']);
    });

    it('MA-194 MA-202 MA-400 MA-399 a texture that arrives for a replaced material is given back (scenario 103)', async () => {
      const { engine, loader, idle } = createEngine();
      engine.registerModel(partsModel(['A']));
      const open = loader.hold('late.png');
      await engine.applyRecords([assign('A', textured('late.png'))]);
      await flush();
      await flush();
      const first = physical(materialOf(engine, 'A'));

      await engine.applyRecords([assign('A', textured('other.png'))]);
      await flush();
      await flush();
      open();
      await idle();
      expect(first.normalMap).toBeNull();
      expect(engine.cache.has(engine.cache.keyOf('late.png') as string)).toBe(false);
      expect(engine.cache.refCount(engine.cache.keyOf('other.png') as string)).toBe(1);
      expect(engine.cache.size).toBe(1);
      expect(engine.isLoading()).toBe(false);
      expect(engine.loadingState.value.progress).toBe(100);
    });

    it('MA-235 a texture the old and the new material share is not downloaded again', async () => {
      const { engine, loader, idle } = createEngine();
      engine.registerModel(partsModel(['A']));
      await engine.applyRecords([assign('A', textured('shared.png', 'old.png'))]);
      await idle();
      const shared = engine.cache.peek(engine.cache.keyOf('shared.png') as string);
      let freed = 0;
      shared?.addEventListener('dispose', () => (freed += 1));

      await engine.applyRecords([assign('A', textured('shared.png', 'new.png'))]);
      await idle();
      expect(loader.count('shared.png')).toBe(1);
      expect(freed).toBe(0);
      expect(engine.cache.peek(engine.cache.keyOf('shared.png') as string)).toBe(shared);
      expect(engine.cache.refCount(engine.cache.keyOf('shared.png') as string)).toBe(1);
      expect(engine.cache.has(engine.cache.keyOf('old.png') as string)).toBe(false);
    });

    it('MA-394 MA-398 replacing a material frees it and what only it used (scenario 100)', async () => {
      const { engine, idle } = createEngine();
      const surface = new RecordingSurface();
      engine.attachView(link(surface));
      engine.registerModel(partsModel(['A']));
      await engine.applyRecords([assign('A', textured('only.png', 'also.png'))]);
      await idle();
      const old = physical(materialOf(engine, 'A'));
      const copies = [old.normalMap as Texture, old.roughnessMap as Texture];
      const shared = engine.cache.peek(engine.cache.keyOf('only.png') as string) as Texture;
      const disposed: unknown[] = [];
      for (const item of [old, shared, ...copies]) item.addEventListener('dispose', () => disposed.push(item));

      await engine.applyRecords([assign('A', red)]);
      await idle();
      expect(engine.cache.size).toBe(0);
      expect(disposed).toContain(shared);
      expect(disposed).toContain(copies[0]);
      expect(disposed).toContain(copies[1]);
      expect(disposed.filter((item) => item === old).length).toBe(1);
      expect(surface.calls).toContain(['released', old]);
    });

    it('MA-06 MA-192 textures with a key come from the texture source of the host', async () => {
      const asked: string[] = [];
      const { engine, idle, loader } = createEngine({
        textureSource: { resolve: (ref) => (asked.push(ref.key), `https://cdn.test/${ref.key}.png?sig=${asked.length}`) },
      });
      engine.registerModel(partsModel(['A', 'B']));
      const record = baseRecord({ normal: { value: 1, texture: { key: 'leather-normal' } } });
      await engine.applyRecords([assign('A', record), assign('B', record)]);
      await idle();
      expect(asked).toEqual(['leather-normal']);
      expect(loader.calls).toEqual(['https://cdn.test/leather-normal.png?sig=1']);
      expect(physical(materialOf(engine, 'B')).normalMap).toBeTruthy();
      // The snapshot still holds the reference it was given.
      expect(engine.getSnapshot('A')?.record.layers[0]?.channels.normal?.texture).toEqual({ key: 'leather-normal' });
    });

    it('MA-414 MA-409 a base color that cannot be converted is shown unconverted, and that is on record', async () => {
      const { engine, log, idle } = createEngine({
        createCanvas: () => {
          throw new Error('The canvas has been tainted.');
        },
      });
      engine.registerModel(partsModel(['A']));
      const record = baseRecord({ baseColor: { color: '#3366cc', texture: 'c.png' } }, { grayscaleTint: true });
      await engine.applyRecords([assign('A', record)]);
      await idle();
      const material = physical(materialOf(engine, 'A'));
      expect(material.map).toBeTruthy();
      expect(material.color.getHexString()).toBe('3366cc');
      expect(log.entries).toContain(jasmine.objectContaining({ code: 'grayscale-unreadable', partKey: 'A', level: 'error' }));
      // Freed once, like any other texture.
      engine.removePartMaterial('A');
      expect(engine.cache.size).toBe(0);
    });

    it('MA-50 MA-92 a tinted part shows its texture in gray under its color (scenario 3)', async () => {
      const { engine, loader, idle } = createEngine();
      loader.image('c.png', pixelCanvas(8, 8, (x) => [200 - x * 10, 120, 40, 255]));
      engine.registerModel(partsModel(['A']));
      await engine.applyRecords([assign('A', baseRecord({ baseColor: { color: '#3366cc', texture: 'c.png' } }, { grayscaleTint: true }))]);
      await idle();
      const material = physical(materialOf(engine, 'A'));
      const map = material.map as Texture;
      expect(material.color.getHexString()).toBe('3366cc');
      expect((map as CanvasTexture).isCanvasTexture).toBe(true);
      const context = (map.image as HTMLCanvasElement).getContext('2d') as CanvasRenderingContext2D;
      const pixels = context.getImageData(0, 0, 8, 8).data;
      expect(pixels.every((value, i) => i % 4 === 3 || value === pixels[i - (i % 4)])).toBe(true);
      expect(engine.cache.refCount(engine.cache.keyOf('c.png') as string)).toBe(1);
    });
  });

  it('MA-02 offers the operations this stage needs, by name', () => {
    const { engine } = createEngine();
    const operations = [
      'registerModel',
      'setMaxAnisotropy',
      'loadAssignments',
      'writeSnapshot',
      'applyRecords',
      'sceneWillUnload',
      'clearAll',
      'externalLoadStarted',
      'externalLoadEnded',
    ] as const;
    for (const name of operations) expect(typeof engine[name]).toBe('function');
  });

  describe('rounds', () => {
    it('MA-236 MA-209 MA-212 MA-374 a few parts per frame, with the texture count known up front (scenario 51)', async () => {
      const frames = new ManualFrames();
      const { engine, loader } = createEngine({ requestFrame: frames.request });
      const names = Array.from({ length: 20 }, (_, i) => `P${i}`);
      const model = partsModel(names);
      engine.registerModel(model);
      const progress: number[] = [];
      engine.loadingState.subscribe((state) => state.progress !== null && progress.push(state.progress));

      void engine.applyRecords(names.map((name) => assign(name, textured(`${name}-n.png`, `${name}-r.png`, `${name}-m.png`))));
      expect(engine.loadingState.value).toEqual({ loading: true, progress: 0, settled: 0, total: 60 });
      expect(names.every((name) => !(materialOf(engine, name) as MeshPhysicalMaterial).isMeshPhysicalMaterial)).toBe(true);

      const perFrame: number[] = [];
      let done = 0;
      while (frames.waiting > 0) {
        await frames.step();
        const now = names.filter((name) => (materialOf(engine, name) as MeshPhysicalMaterial).isMeshPhysicalMaterial).length;
        perFrame.push(now - done);
        done = now;
        expect(engine.loadingState.value.total).toBe(60);
      }
      expect(perFrame).toEqual([3, 3, 3, 3, 3, 3, 2]);
      expect(frames.count).toBe(7);

      await engine.whenIdle();
      expect(loader.peak).toBeLessThanOrEqual(4);
      expect(loader.calls.length).toBe(60);
      expect(progress[progress.length - 1]).toBe(100);
      expect(progress.every((value, i) => i === 0 || value >= (progress[i - 1] as number))).toBe(true);
      expect(engine.loadingState.value).toEqual({ loading: false, progress: 100, settled: 60, total: 60 });
    });

    it('MA-239 MA-210 a snapshot replaced while its round waits is left to whoever replaced it (scenario 53)', async () => {
      const frames = new ManualFrames();
      const { engine } = createEngine({ requestFrame: frames.request });
      engine.registerModel(partsModel(['A', 'B', 'C', 'X']));
      void engine.applyRecords([
        assign('A', red),
        assign('B', red),
        assign('C', red),
        assign('X', textured('x-1.png', 'x-2.png', 'x-3.png')),
      ]);
      expect(engine.loadingState.value.total).toBe(3);
      await frames.step();

      // X is not reached yet. A newer snapshot takes its place and is shown by its own round.
      void engine.applyRecords([assign('X', blue)]);
      await frames.drain();
      await engine.whenIdle();
      expect(physical(materialOf(engine, 'X')).color.getHexString()).toBe('0000ff');
      expect(engine.loadingState.value.total).toBe(0);
      expect(engine.loadingState.value.loading).toBe(false);
      expect(engine.cache.size).toBe(0);
    });

    it('MA-238 MA-214 MA-417 MA-241 one record that cannot be built does not stop the rest (scenario 54)', async () => {
      const { engine, log, idle } = createEngine();
      engine.registerModel(partsModel(['A', 'B', 'C', 'D', 'E']));
      const broken = { version: 1, layers: [null] } as unknown as ReturnType<typeof baseRecord>;
      Object.defineProperty(broken, 'layers', { value: [null], enumerable: true });
      const result = await engine.applyRecords([
        assign('A', textured('a.png')),
        assign('B', red),
        assign('C', red),
        assign('D', broken),
        assign('E', textured('e.png')),
      ]);
      await idle();
      expect(result).toEqual({ applied: ['A', 'B', 'C', 'D', 'E'], skipped: [], failed: ['D'] });
      expect(physical(materialOf(engine, 'E')).normalMap).toBeTruthy();
      expect((materialOf(engine, 'D') as MeshPhysicalMaterial).isMeshPhysicalMaterial).toBeUndefined();
      expect(engine.loadingState.value).toEqual({ loading: false, progress: 100, settled: 2, total: 2 });
      expect(log.entries).toContain(jasmine.objectContaining({ code: 'material-build-failed', partKey: 'D', level: 'error' }));
    });

    it('MA-213 a new round starts its count from zero (scenario 55)', async () => {
      const { engine, idle } = createEngine();
      engine.registerModel(partsModel(['A', 'B']));
      await engine.applyRecords([assign('A', textured('a-1.png', 'a-2.png'))]);
      await idle();
      expect(engine.loadingState.value).toEqual({ loading: false, progress: 100, settled: 2, total: 2 });

      const round = engine.applyRecords([assign('B', textured('b-1.png'))]);
      expect(engine.loadingState.value).toEqual({ loading: true, progress: 0, settled: 0, total: 1 });
      await round;
      await idle();
      expect(engine.loadingState.value).toEqual({ loading: false, progress: 100, settled: 1, total: 1 });
    });

    it('MA-205 MA-206 outside loads are counted, not flagged (scenario 56)', () => {
      const { engine } = createEngine();
      const states: boolean[] = [];
      engine.loadingState.subscribe((state) => states.push(state.loading));
      engine.externalLoadStarted();
      engine.externalLoadStarted();
      engine.externalLoadEnded();
      expect(engine.isLoading()).toBe(true);
      engine.externalLoadEnded();
      expect(engine.isLoading()).toBe(false);
      engine.externalLoadEnded();
      expect(engine.isLoading()).toBe(false);
      engine.externalLoadStarted();
      expect(engine.isLoading()).toBe(true);
      expect(states).toEqual([true, false, true]);
    });

    it('MA-207 progress is a whole percent, and has no value without textures', async () => {
      const { engine, loader, idle } = createEngine();
      engine.registerModel(partsModel(['A']));
      expect(engine.loadingState.value.progress).toBeNull();
      await engine.applyRecords([assign('A', red)]);
      await idle();
      expect(engine.loadingState.value).toEqual({ loading: false, progress: null, settled: 0, total: 0 });

      const open = loader.hold('3.png');
      await engine.applyRecords([assign('A', textured('1.png', '2.png', '3.png'))]);
      await flush();
      await flush();
      expect(engine.loadingState.value).toEqual({ loading: true, progress: 66, settled: 2, total: 3 });
      open();
      await idle();
      expect(engine.loadingState.value.progress).toBe(100);
    });

    it('MA-211 MA-216 showing stored snapshots again counts their textures before the first frame', async () => {
      const frames = new ManualFrames();
      const { engine } = createEngine({ requestFrame: frames.request });
      engine.registerModel(partsModel(['A', 'B']));
      engine.writeSnapshots([assign('A', textured('a-1.png', 'a-2.png')), assign('B', textured('b-1.png'))]);
      expect(engine.isLoading()).toBe(false);

      void engine.applySnapshots();
      expect(engine.loadingState.value).toEqual({ loading: true, progress: 0, settled: 0, total: 3 });
      await frames.drain();
      await engine.whenIdle();
      expect(physical(materialOf(engine, 'B')).normalMap).toBeTruthy();
      expect(engine.loadingState.value.total).toBe(3);
    });

    it('MA-237 MA-201 MA-401 MA-402 MA-215 unloading the scene stops the round and the downloads (scenario 98)', async () => {
      const frames = new ManualFrames();
      const { engine, loader } = createEngine({ requestFrame: frames.request, config: { textureConcurrency: 1 } });
      const names = ['A', 'B', 'C', 'D', 'E', 'F'];
      const model = partsModel(names);
      const initials = (model.children as Mesh[]).map((mesh) => mesh.material);
      engine.registerModel(model);
      const open = loader.hold('A-1.png');
      void engine.applyRecords(names.map((name) => assign(name, textured(`${name}-1.png`, `${name}-2.png`))));
      await frames.step();
      expect(loader.calls).toEqual(['A-1.png']);
      const made = (model.children[0] as Mesh).material as MeshPhysicalMaterial;
      let madeDisposed = 0;
      made.addEventListener('dispose', () => (madeDisposed += 1));

      engine.sceneWillUnload();
      expect(engine.loadingState.value).toEqual({ loading: false, progress: null, settled: 0, total: 0 });
      expect(engine.partKeys()).toEqual([]);
      // Every part has the material it came with again, to be released with the model.
      expect((model.children as Mesh[]).map((mesh) => mesh.material)).toEqual(initials);
      expect(madeDisposed).toBe(1);
      // Snapshots stay.
      expect(engine.snapshots.value.length).toBe(6);

      open();
      await frames.drain();
      await flush();
      await flush();
      expect(loader.calls).toEqual(['A-1.png']);
      expect(made.normalMap).toBeNull();
      expect(engine.cache.size).toBe(0);
      expect(engine.isLoading()).toBe(false);
      expect(engine.loadingState.value.total).toBe(0);
      expect((model.children as Mesh[]).map((mesh) => mesh.material)).toEqual(initials);
    });

    it('MA-385 MA-388 MA-392 reports changes and nothing more: no drawing, no timers', async () => {
      const frames = new ManualFrames();
      const { engine } = createEngine({ requestFrame: frames.request });
      const view = link(new RecordingSurface());
      engine.attachView(view);
      engine.registerModel(partsModel(['A', 'B', 'C', 'D']));
      const timeout = spyOn(globalThis, 'setTimeout').and.callThrough();
      const interval = spyOn(globalThis, 'setInterval').and.callThrough();
      void engine.applyRecords(['A', 'B', 'C', 'D'].map((key) => assign(key, red)));
      const batch = frames.waiting;
      expect(timeout).not.toHaveBeenCalled();
      expect(interval).not.toHaveBeenCalled();
      timeout.and.callThrough();
      await frames.drain();
      await engine.whenIdle();
      expect(batch).toBe(1);
      expect(view.appearance).toBe(4);
      expect(view.preview).toBe(0);
      // All the view was asked for is in the link above.
      expect(Object.keys(view).sort()).toEqual(['appearance', 'appearanceChanged', 'preview', 'previewChanged', 'surface']);
    });
  });

  describe('snapshots', () => {
    it('MA-05 MA-217 MA-218 MA-219 MA-03 writing snapshots stores them and touches nothing else', () => {
      let now = 5000;
      const { engine, log } = createEngine({ now: () => now });
      const model = partsModel(['A', 'B']);
      engine.registerModel(model);
      const initial = materialOf(engine, 'A');
      const published: number[] = [];
      engine.snapshots.subscribe((list) => published.push(list.length));

      const first = assign('A', red);
      expect(engine.writeSnapshot(first)).toBe(true);
      expect(engine.getSnapshot('A')).toBe(first);
      expect(materialOf(engine, 'A')).toBe(initial);
      expect(engine.isLoading()).toBe(false);

      expect(engine.writeSnapshot({ record: red } as PartAssignment)).toBe(false);
      expect(log.codes()).toEqual(['snapshot-without-part-key']);

      now = 6000;
      const replaced = assign('A', blue);
      expect(engine.writeSnapshots([replaced, assign('B', red), { record: red } as PartAssignment])).toEqual(['A', 'B']);
      expect(engine.getSnapshot('A')).toBe(replaced);
      // One publication per call, however many snapshots it carried.
      expect(published).toEqual([1, 2]);
      expect(engine.snapshots.value.map((snapshot) => snapshot.partKey)).toEqual(['A', 'B']);

      // Both were written at 6000: a batch requested at 5999 does not replace either.
      engine.loadAssignments([assign('A', red), assign('B', blue)], { requestedAt: 5999 });
      expect(engine.getSnapshot('A')).toBe(replaced);
      expect(engine.getSnapshot('B')?.record).toBe(red);
    });

    it('MA-220 MA-221 keeps the newest of several records for one part and drops what has no part (scenarios 57, 61)', () => {
      const { engine, log } = createEngine({
        resolvePartKey: (raw) => ((raw as { legacyName?: string }).legacyName === 'tongue' ? 'Tongue' : null),
      });
      const early = assign('X', red, { recordId: 'early', updatedAt: '2026-03-01T10:00:00Z' });
      const late = assign('X', blue, { recordId: 'late', updatedAt: '2026-03-02T10:00:00Z' });
      const undated = assign('X', red, { recordId: 'undated' });
      engine.loadAssignments([
        early,
        late,
        undated,
        { recordId: 'by-name', record: red, legacyName: 'tongue' },
        { recordId: 'orphan', record: red },
        'not an object',
      ]);
      expect(engine.getSnapshot('X')).toBe(late);
      expect(engine.getSnapshot('Tongue')).toEqual(jasmine.objectContaining({ partKey: 'Tongue', recordId: 'by-name' }));
      expect(engine.snapshots.value.map((snapshot) => snapshot.partKey)).toEqual(['X', 'Tongue']);
      const duplicates = log.entries.find((entry) => entry.code === 'assignment-duplicates');
      expect(duplicates?.partKey).toBe('X');
      expect(duplicates?.message).toContain('early, late, undated');
      expect(duplicates?.message).toContain('using late');
      expect(log.entries).toContain(jasmine.objectContaining({ code: 'assignment-without-part-key', source: 'orphan' }));
      expect(log.codes()).toContain('assignment-dropped');

      // Equal times: the first one stays. The created time counts when there is no modified time.
      const tieA = assign('Y', red, { recordId: 'tie-a', updatedAt: '2026-03-01T10:00:00Z' });
      const tieB = assign('Y', blue, { recordId: 'tie-b', updatedAt: '2026-03-01T10:00:00Z' });
      const created = assign('Z', red, { recordId: 'created', createdAt: '2026-05-01T00:00:00Z' });
      const older = assign('Z', blue, { recordId: 'older', updatedAt: '2026-04-01T00:00:00Z', createdAt: '2026-06-01T00:00:00Z' });
      const garbled = assign('Z', blue, { recordId: 'garbled', updatedAt: 'yesterday' });
      engine.loadAssignments([tieA, tieB, garbled, older, created]);
      expect(engine.getSnapshot('Y')).toBe(tieA);
      expect(engine.getSnapshot('Z')).toBe(created);
    });

    it('MA-222 MA-223 MA-224 MA-225 MA-227 a batch replaces the table, except what was written after it was asked for (scenario 58)', async () => {
      let now = 1000;
      const { engine, idle } = createEngine({ now: () => now });
      engine.registerModel(partsModel(['X', 'Y', 'Z']));
      engine.loadAssignments([assign('X', red), assign('Y', red)]);
      await idle();

      const requestedAt = 2000;
      now = 3000;
      const saved = assign('X', blue, { recordId: 'saved-here' });
      await engine.applyRecords([saved]);
      await idle();
      const shownX = materialOf(engine, 'X');
      const shownY = materialOf(engine, 'Y');

      // The batch was asked for at 2000 and still has the old X.
      const stale = assign('X', red, { recordId: 'stale' });
      const sameY = engine.getSnapshot('Y') as PartAssignment;
      engine.loadAssignments([assign('Z', red), stale, sameY], { requestedAt });
      await idle();
      expect(engine.getSnapshot('X')).toBe(saved);
      expect(materialOf(engine, 'X')).toBe(shownX);
      // Unchanged snapshots are not shown again; new ones are.
      expect(materialOf(engine, 'Y')).toBe(shownY);
      expect(physical(materialOf(engine, 'Z')).color.getHexString()).toBe('ff0000');
      // What was kept comes first, then the batch in its order.
      expect(engine.snapshots.value.map((snapshot) => snapshot.partKey)).toEqual(['X', 'Z', 'Y']);

      // Without a request time the batch wins everywhere, and X's write time is forgotten with it.
      engine.loadAssignments([stale]);
      await idle();
      expect(engine.getSnapshot('X')).toBe(stale);
      expect(engine.snapshots.value.map((snapshot) => snapshot.partKey)).toEqual(['X']);
      engine.loadAssignments([assign('X', blue, { recordId: 'newer' })], { requestedAt: 0 });
      expect(engine.getSnapshot('X')?.recordId).toBe('newer');
    });

    it('MA-226 MA-229 a part that loses its snapshot goes back to its initial material (scenario 60)', async () => {
      const { engine, idle } = createEngine();
      const model = partsModel(['X', 'Y']);
      const initialX = (model.children[0] as Mesh).material as Material;
      engine.registerModel(model);
      engine.loadAssignments([assign('X', textured('x.png')), assign('Y', red)]);
      await idle();
      const madeX = materialOf(engine, 'X');
      let disposed = 0;
      madeX.addEventListener('dispose', () => (disposed += 1));
      const madeY = materialOf(engine, 'Y');

      engine.loadAssignments([engine.getSnapshot('Y') as PartAssignment]);
      await idle();
      expect(engine.getSnapshot('X')).toBeNull();
      expect(materialOf(engine, 'X')).toBe(initialX);
      expect(disposed).toBe(1);
      expect(engine.cache.size).toBe(0);
      expect(materialOf(engine, 'Y')).toBe(madeY);

      // An empty batch, or none at all, means nothing is stored anywhere.
      engine.loadAssignments([]);
      expect(engine.snapshots.value).toEqual([]);
      expect((materialOf(engine, 'Y') as MeshPhysicalMaterial).isMeshPhysicalMaterial).toBeUndefined();
      expect(engine.isLoading()).toBe(false);
      engine.loadAssignments(null);
      expect(engine.snapshots.value).toEqual([]);
    });

    it('MA-27 MA-228 MA-370 MA-374 assignments and model may arrive in either order (scenario 59)', async () => {
      const assignments = (): PartAssignment[] => [assign('A', red), assign('B', textured('n.png'))];
      const modelFirst = createEngine();
      const modelA = partsModel(['A', 'B']);
      const initial = (modelA.children[0] as Mesh).material as Material;
      modelFirst.engine.registerModel(modelA);
      expect(materialOf(modelFirst.engine, 'A')).toBe(initial);
      modelFirst.engine.loadAssignments(assignments());
      await modelFirst.idle();

      const dataFirst = createEngine();
      dataFirst.engine.loadAssignments(assignments());
      expect(dataFirst.engine.isLoading()).toBe(false);
      dataFirst.engine.registerModel(partsModel(['A', 'B']));
      expect(dataFirst.engine.isLoading()).toBe(true);
      await dataFirst.idle();

      for (const { engine } of [modelFirst, dataFirst]) {
        const a = physical(materialOf(engine, 'A'));
        const b = physical(materialOf(engine, 'B'));
        expect([a.color.getHexString(), a.roughness]).toEqual(['ff0000', 0.35]);
        expect(b.normalMap).toBeTruthy();
        expect(b.normalScale.toArray()).toEqual([1, 1]);
      }
    });

    it('MA-01 MA-376 MA-377 the table outlives the view and is shown again on the next model', async () => {
      const { engine, loader, idle } = createEngine();
      engine.registerModel(partsModel(['A']));
      await engine.applyRecords([assign('A', textured('n.png'))]);
      await idle();
      engine.sceneWillUnload();
      engine.detachView();

      // Arrives while there is no scene: stored, shown later.
      engine.loadAssignments([engine.getSnapshot('A') as PartAssignment, assign('B', blue)]);
      expect(engine.isLoading()).toBe(false);
      expect(engine.snapshots.value.length).toBe(2);

      engine.registerModel(partsModel(['A', 'B']));
      expect(engine.loadingState.value).toEqual({ loading: true, progress: 0, settled: 0, total: 1 });
      await idle();
      expect(physical(materialOf(engine, 'A')).normalMap).toBeTruthy();
      expect(physical(materialOf(engine, 'B')).color.getHexString()).toBe('0000ff');
      expect(loader.count('n.png')).toBe(2);
    });

    it('MA-241 MA-242 a batch is stored whole before the first frame', async () => {
      const frames = new ManualFrames();
      const { engine } = createEngine({ requestFrame: frames.request });
      engine.registerModel(partsModel(['A', 'B', 'C', 'D', 'E']));
      const batch = ['A', 'B', 'C', 'D', 'E'].map((key) => assign(key, red));
      const result = engine.applyRecords([...batch, assign('A', blue)]);
      expect(engine.snapshots.value.length).toBe(5);
      expect(engine.getSnapshot('A')?.record).toBe(blue);

      await frames.step();
      // The scene goes away halfway: the table is complete all the same.
      engine.sceneWillUnload();
      await frames.drain();
      expect(await result).toEqual({ applied: ['A', 'B', 'C', 'D', 'E'], skipped: [], failed: [] });
      expect(engine.snapshots.value.map((snapshot) => snapshot.partKey)).toEqual(['A', 'B', 'C', 'D', 'E']);
    });

    it('MA-422 a snapshot is replaced as a whole; the same object is never shown twice', async () => {
      const { engine, idle } = createEngine();
      engine.registerModel(partsModel(['A']));
      const snapshot = assign('A', red);
      engine.loadAssignments([snapshot]);
      await idle();
      const shown = materialOf(engine, 'A');

      engine.loadAssignments([snapshot]);
      await idle();
      expect(materialOf(engine, 'A')).toBe(shown);

      engine.loadAssignments([{ ...snapshot }]);
      await idle();
      expect(materialOf(engine, 'A')).not.toBe(shown);
    });

    it('MA-403 clearing everything empties the scene list and the table', async () => {
      const { engine, idle } = createEngine();
      const model = partsModel(['A']);
      const initial = (model.children[0] as Mesh).material;
      engine.registerModel(model);
      await engine.applyRecords([assign('A', textured('n.png'))]);
      await idle();

      engine.clearAll();
      expect(engine.snapshots.value).toEqual([]);
      expect(engine.getSnapshot('A')).toBeNull();
      expect(engine.partKeys()).toEqual([]);
      expect((model.children[0] as Mesh).material).toBe(initial);
      expect(engine.cache.size).toBe(0);
      expect(engine.loadingState.value).toEqual({ loading: false, progress: null, settled: 0, total: 0 });

      // Nothing is left to show on the next model.
      engine.registerModel(partsModel(['A']));
      expect(engine.isLoading()).toBe(false);
    });
  });

  describe('the view', () => {
    it('MA-164 MA-173 MA-174 anisotropy brings tangents; a material without it takes them away again', async () => {
      const { engine, idle } = createEngine();
      const model = new Group();
      const geometry = new SphereGeometry(1, 12, 8);
      for (const name of ['A', 'B']) {
        const mesh = new Mesh(geometry, new MeshStandardMaterial());
        mesh.name = name;
        model.add(mesh);
      }
      assignPartKeys(collectParts(model));
      engine.registerModel(model);
      const brushed = baseRecord({ anisotropy: { value: 0.6 }, anisotropyRotation: { value: 0.25 } });

      await engine.applyRecords([assign('A', brushed), assign('B', brushed)]);
      await idle();
      expect(geometry.getAttribute('tangent')?.itemSize).toBe(4);
      expect(hasGeneratedTangents(geometry)).toBe(true);
      const tangents = geometry.getAttribute('tangent');

      // The same record again computes nothing new (scenario 6).
      await engine.applySnapshots(['A']);
      await idle();
      expect(geometry.getAttribute('tangent')).toBe(tangents);

      // B still needs them.
      await engine.applyRecords([assign('A', red)]);
      await idle();
      expect(geometry.getAttribute('tangent')).toBe(tangents);

      const version = physical(materialOf(engine, 'A')).version;
      engine.removePartMaterial('B');
      expect(geometry.getAttribute('tangent')).toBeUndefined();
      expect(physical(materialOf(engine, 'A')).version).toBeGreaterThan(version);
    });

    it('MA-175 tangents a model came with are back when anisotropy is gone, and when the model leaves', async () => {
      const { engine, idle } = createEngine();
      const model = partsModel(['A']);
      const geometry = (model.children[0] as Mesh).geometry;
      geometry.computeTangents();
      const own = geometry.getAttribute('tangent');
      engine.registerModel(model);

      await engine.applyRecords([assign('A', baseRecord({ anisotropy: { value: 0.5 } }))]);
      await idle();
      expect(geometry.getAttribute('tangent')).not.toBe(own);
      await engine.applyRecords([assign('A', red)]);
      await idle();
      expect(geometry.getAttribute('tangent')).toBe(own);

      await engine.applyRecords([assign('A', baseRecord({ anisotropy: { value: 0.5 } }))]);
      await idle();
      engine.sceneWillUnload();
      expect(geometry.getAttribute('tangent')).toBe(own);
    });

    it('MA-380 LR-331 LR-334 the pipeline keeps its adjustments in step without measuring twice', async () => {
      const { engine, loader, idle } = createEngine();
      const tuner = new SurfaceTuner();
      const model = partsModel(['A']);
      const settings = { ...DEFAULT_RENDER_SETTINGS.surface, roughnessBias: 0.1, normalGain: 2, anisotropicFiltering: false };
      engine.setMaxAnisotropy(8);
      engine.attachView(link(tuner));
      engine.registerModel(model);
      tuner.modelReady(model, 8, settings);
      expect(tuner.stats().materials).toBe(1);

      const open = loader.hold('late.png');
      await engine.applyRecords([assign('A', baseRecord({ roughness: { value: 0.3, texture: 'r.png' }, normal: { value: 1, texture: 'late.png' } }))]);
      await flush();
      await flush();
      const material = physical(materialOf(engine, 'A'));
      expect(tuner.has(material)).toBe(true);
      expect(material.roughness).toBeCloseTo(0.4, 12);
      expect(material.roughnessMap?.anisotropy).toBe(1);

      // A late texture changes no number: the adjustment is applied once, not once more.
      open();
      await idle();
      expect(material.roughness).toBeCloseTo(0.4, 12);
      expect(material.normalScale.x).toBeCloseTo(2, 12);
      expect(material.normalMap?.anisotropy).toBe(1);

      // The record is unchanged by all of this, and a material that is gone is no longer listed.
      expect(engine.getSnapshot('A')?.record.layers[0]?.channels.roughness?.value).toBe(0.3);
      engine.removePartMaterial('A');
      expect(tuner.has(material)).toBe(false);
      expect(tuner.stats().materials).toBe(1);
    });

    it('MA-405 a texture from the cache goes back to it when the viewer releases a model', async () => {
      const { engine } = createEngine();
      const shared = await engine.cache.acquire('a.png');
      const copy = shared.clone();
      let copyDisposed = 0;
      copy.addEventListener('dispose', () => (copyDisposed += 1));
      const foreign = new Texture(solidCanvas(1, 1, 1));

      expect(engine.releaseTexture(foreign)).toBe(false);
      expect(engine.releaseTexture(copy)).toBe(true);
      expect(copyDisposed).toBe(1);
      expect(engine.cache.size).toBe(0);
    });

    it('MA-99 MA-98 passes the anisotropy of the renderer on to the textures it loads', async () => {
      const { engine, idle } = createEngine();
      engine.registerModel(partsModel(['A', 'B']));
      await engine.applyRecords([assign('A', textured('early.png'))]);
      await idle();
      engine.setMaxAnisotropy(16);
      await engine.applyRecords([assign('B', textured('late.png'))]);
      await idle();
      expect(physical(materialOf(engine, 'A')).normalMap?.anisotropy).toBe(1);
      expect(physical(materialOf(engine, 'B')).normalMap?.anisotropy).toBe(16);
    });
  });
});
