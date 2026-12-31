import { Mesh, MeshPhysicalMaterial, Texture, type Material, type Object3D } from 'three';
import { SurfaceTuner } from '../lighting/surface-tuner';
import { assign, baseRecord, createEngine, flush, partsModel, solidCanvas } from '../material/material-kit.spec';
import { TEXTURE_SOURCE_FIELD } from '../material/texture-cache';
import type { LightingContext, MaterialViewLink, ViewerLighting } from './collaborators';
import { measureModel, type ModelMetrics } from './model-measure';
import { createDefaultModelLoaders } from './model-loaders';
import { getPartKey } from './model-prepare';
import {
  RecordingPipeline,
  RecordingRig,
  createHarness,
  disposeHarnesses,
  tick,
  waitFor,
  type Harness,
} from './test-kit.spec';
import type { ViewerCoreOptions } from './viewer-core';

/** A lighting unit with a real material hand-off and nothing else that draws. */
class TunedLighting implements ViewerLighting {
  readonly rig = new RecordingRig();
  readonly pipeline = new RecordingPipeline();
  readonly surface = new SurfaceTuner();
  onModelReady: (() => void) | null = null;
  init(context: LightingContext): void {
    this.pipeline.init(context.renderer, context.scene, context.camera);
  }
  modelReady(root: Object3D): ModelMetrics {
    this.onModelReady?.();
    this.surface.modelReady(root, 1, { anisotropicFiltering: true, envGain: 1, normalGain: 1, roughnessBias: 0.1, sheenGain: 1 });
    return (this.rig.metrics = measureModel(root, this.rig.metrics));
  }
  modelRemoved(): void {
    this.surface.clear();
  }
  contextRestored(): void {}
  dispose(): void {}
}

function started(options: ViewerCoreOptions = {}): Harness {
  const harness = createHarness(options);
  harness.core.init();
  return harness;
}

const red = baseRecord({ baseColor: { color: '#ff0000' }, roughness: { value: 0.35 } });
const withNormal = (url: string): ReturnType<typeof baseRecord> => baseRecord({ normal: { value: 1, texture: url } });
const materialOf = (model: Object3D, index: number): Material => (model.children[index] as Mesh).material as Material;

describe('ViewerCore materials', () => {
  afterEach(() => disposeHarnesses());

  it('MA-404 links the engine once, and tells it about an unload before the model is freed', () => {
    const order: string[] = [];
    let link: MaterialViewLink | null = null;
    const lighting = new TunedLighting();
    const model = partsModel(['A'], false);
    (model.children[0] as Mesh).geometry.addEventListener('dispose', () => order.push('model freed'));
    const { core } = started({
      lighting,
      materialEngine: {
        setMaxAnisotropy: () => order.push('anisotropy'),
        attachView: (given) => {
          link = given;
          order.push('attach');
        },
        registerModel: () => order.push('register'),
        sceneWillUnload: () => order.push(`unload, model ${model.parent === core.scene ? 'in' : 'out of'} scene`),
        detachView: () => order.push('detach'),
      },
    });
    expect(order).toEqual(['anisotropy', 'attach']);
    expect((link as MaterialViewLink | null)?.surface).toBe(lighting.surface);

    core.setModel(model);
    core.dispose();
    expect(order).toEqual(['anisotropy', 'attach', 'register', 'unload, model in scene', 'model freed', 'detach']);
  });

  it('a viewer without a lighting unit of its own passes no hand-off', () => {
    let link: MaterialViewLink | null = null;
    started({ materialEngine: { attachView: (given) => (link = given) } });
    expect((link as MaterialViewLink | null)?.surface).toBeNull();
  });

  it('MA-384 an appearance change re-bakes shadows and redraws; a preview change only redraws', () => {
    let link: MaterialViewLink | null = null;
    const { core, frames, pipeline, rig, renderer } = started({ materialEngine: { attachView: (given) => (link = given) } });
    core.setModel(partsModel(['A'], false));
    frames.step(3);
    const reset = (): void => {
      pipeline.calls.length = 0;
      pipeline.shadowUpdateAtDraw.length = 0;
      rig.calls.length = 0;
      renderer.shadowMap.needsUpdate = false;
    };

    reset();
    (link as MaterialViewLink | null)?.appearanceChanged();
    expect(rig.calls).toContain('invalidateContact');
    frames.step();
    expect(pipeline.draws.length).toBe(1);
    expect(pipeline.shadowUpdateAtDraw).toEqual([true]);

    reset();
    (link as MaterialViewLink | null)?.previewChanged();
    expect(rig.calls).not.toContain('invalidateContact');
    frames.step();
    expect(pipeline.draws.length).toBe(1);
    expect(pipeline.shadowUpdateAtDraw).toEqual([false]);
  });

  it('MA-200 MA-386 a material that is mounted, and each texture that arrives, redraws the view', async () => {
    const { engine, loader, idle } = createEngine();
    const { core, frames, pipeline, rig } = started({ materialEngine: engine });
    core.setModel(partsModel(['A'], false));
    frames.step(3);
    pipeline.calls.length = 0;
    rig.calls.length = 0;

    const open = loader.hold('n.png');
    await engine.applyRecords([assign('A', withNormal('n.png'))]);
    await flush();
    await flush();
    expect(rig.calls).toContain('invalidateContact');
    frames.step();
    expect(pipeline.draws.length).toBeGreaterThan(0);
    frames.step(3);
    pipeline.calls.length = 0;
    rig.calls.length = 0;

    open();
    await idle();
    expect(rig.calls).toContain('invalidateContact');
    frames.step();
    expect(pipeline.draws.length).toBeGreaterThan(0);
    expect((core.getPart('A')?.material as MeshPhysicalMaterial).normalMap).toBeTruthy();
  });

  it('MA-28 MA-383 VW-364 the engine registers a model, with the keys of the viewer, before the lighting prepares it', async () => {
    const { engine, idle } = createEngine();
    const lighting = new TunedLighting();
    const registeredAtReady: string[][] = [];
    lighting.onModelReady = () => registeredAtReady.push(engine.partKeys());
    const { core } = started({ lighting, materialEngine: engine });
    engine.loadAssignments([assign('Sole#2', red)]);
    const model = partsModel(['Sole', 'Sole'], false);
    core.setModel(model, { unitCm: 100 });
    await idle();

    expect(registeredAtReady).toEqual([['Sole', 'Sole#2']]);
    expect(engine.getPart('Sole#2')).toBe(model.children[1] as Mesh);
    expect(getPartKey(model.children[1] as Mesh)).toBe('Sole#2');
    expect((materialOf(model, 1) as MeshPhysicalMaterial).color.getHexString()).toBe('ff0000');
    expect((materialOf(model, 0) as MeshPhysicalMaterial).isMeshPhysicalMaterial).toBeUndefined();

    // Height is a length: the unit the viewer passed on is the one that converts it.
    await engine.applyRecords([assign('Sole', baseRecord({ height: { value: 0.5, texture: 'h.png' } }))]);
    await idle();
    const scale = (materialOf(model, 0) as MeshPhysicalMaterial).displacementScale;
    expect(scale).toBeGreaterThan(0);
    expect(scale).toBeLessThan(0.5 / 100 + 1e-9);
  });

  it('MA-405 VW-345 replacing the model frees what the engine made, once, and empties the cache (scenario 99)', async () => {
    const { engine, idle } = createEngine();
    const { core } = started({ materialEngine: engine });
    const first = partsModel(['A', 'B'], false);
    const ownTexture = new Texture(solidCanvas(1, 2, 3));
    ((first.children[1] as Mesh).material as MeshPhysicalMaterial).map = ownTexture;
    core.setModel(first);
    const initialA = materialOf(first, 0);
    await engine.applyRecords([assign('A', withNormal('n.png'))]);
    await idle();
    const made = materialOf(first, 0) as MeshPhysicalMaterial;
    const copy = made.normalMap as Texture;
    const shared = engine.cache.peek(engine.cache.keyOf('n.png') as string) as Texture;
    expect(copy.userData[TEXTURE_SOURCE_FIELD]).toBe(engine.cache.keyOf('n.png'));

    const disposed = new Map<object, number>();
    for (const item of [made, copy, shared, initialA, ownTexture, (first.children[0] as Mesh).geometry]) {
      disposed.set(item, 0);
      item.addEventListener('dispose', () => disposed.set(item, (disposed.get(item) ?? 0) + 1));
    }

    core.setModel(partsModel(['A'], false));
    // Everything exactly once: the engine's material and textures, and the model's own.
    expect([...disposed.values()]).toEqual([1, 1, 1, 1, 1, 1]);
    expect(engine.cache.size).toBe(0);
    expect(first.parent).toBeNull();

    // The snapshot outlived the model and is shown on the next one.
    await idle();
    expect((core.getPart('A')?.material as MeshPhysicalMaterial).normalMap).toBeTruthy();
    expect(engine.cache.size).toBe(1);
  });

  it('MA-405 a texture from the cache that sits on a material of the model goes back to the cache', async () => {
    const { engine } = createEngine();
    const { core } = started({ materialEngine: engine });
    const model = partsModel(['A'], false);
    const shared = await engine.cache.acquire('hand-made.png');
    const copy = shared.clone();
    ((model.children[0] as Mesh).material as MeshPhysicalMaterial).map = copy;
    core.setModel(model);
    expect(engine.cache.size).toBe(1);

    core.setModel(null);
    expect(engine.cache.size).toBe(0);
  });

  it('MA-406 a model that finishes loading after the viewer is gone is freed and never registered', async () => {
    const pending: ((root: Object3D) => void)[] = [];
    const loaders = createDefaultModelLoaders();
    loaders.register('held', () => new Promise<Object3D>((resolve) => pending.push(resolve)));
    const registered: Object3D[] = [];
    const { core } = started({ loaders, materialEngine: { registerModel: (root) => registered.push(root) } });
    core.setModel({ src: new ArrayBuffer(4), format: 'held' });
    await waitFor(() => pending.length === 1);

    core.dispose();
    const late = partsModel(['A'], false);
    let freed = 0;
    (late.children[0] as Mesh).geometry.addEventListener('dispose', () => (freed += 1));
    pending[0]?.(late);
    await tick(20);
    expect(registered).toEqual([]);
    expect(freed).toBe(1);
    expect(late.parent).toBeNull();
  });

  it('MA-01 MA-376 disposing the viewer leaves the engine and its snapshots ready for the next one (scenario 101)', async () => {
    const { engine, idle } = createEngine();
    const first = started({ materialEngine: engine });
    first.core.setModel(partsModel(['A'], false));
    await engine.applyRecords([assign('A', withNormal('n.png'))]);
    await idle();

    first.core.dispose();
    first.core.dispose();
    expect(engine.cache.size).toBe(0);
    expect(engine.partKeys()).toEqual([]);
    expect(engine.snapshots.value.length).toBe(1);

    const second = started({ materialEngine: engine });
    second.core.setModel(partsModel(['A'], false));
    await idle();
    expect((second.core.getPart('A')?.material as MeshPhysicalMaterial).normalMap).toBeTruthy();
  });

  it('MA-205 a material that is still on its way locks the active part', async () => {
    const { engine, loader, idle } = createEngine();
    const { core } = started({ materialEngine: engine });
    core.setModel(partsModel(['A', 'B'], false));
    const open = loader.hold('n.png');
    await engine.applyRecords([assign('A', withNormal('n.png'))]);
    expect(core.selection.isMaterialLocked()).toBe(true);
    open();
    await idle();
    expect(core.selection.isMaterialLocked()).toBe(false);
  });

  it('MA-378 the scene lighting adjusts a material made from a record, and its record stays raw', async () => {
    const { engine, idle } = createEngine();
    const lighting = new TunedLighting();
    const { core } = started({ lighting, materialEngine: engine });
    core.setModel(partsModel(['A'], false));
    await engine.applyRecords([assign('A', red)]);
    await idle();
    const material = core.getPart('A')?.material as MeshPhysicalMaterial;
    expect(lighting.surface.has(material)).toBe(true);
    expect(material.roughness).toBeCloseTo(0.45, 9);
    expect(engine.getSnapshot('A')?.record.layers[0]?.channels.roughness?.value).toBe(0.35);
  });
});
