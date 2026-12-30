import { Color, Mesh, type Object3D, type WebGLRenderer } from 'three';
import { StudioLighting } from '../lighting/studio-lighting';
import type { LightingContext, ViewerLighting } from './collaborators';
import { measureModel, type ModelMetrics } from './model-measure';
import {
  FrameQueue,
  RecordingPipeline,
  RecordingRig,
  createContainer,
  createHarness,
  disposeHarnesses,
  scenarioModel,
} from './test-kit.spec';
import { ViewerCore } from './viewer-core';

/** A lighting unit that records what the viewer asks of it. */
class RecordingLighting implements ViewerLighting {
  readonly rig = new RecordingRig();
  readonly pipeline = new RecordingPipeline();
  readonly calls: string[] = [];
  context: LightingContext | null = null;
  sceneAtInit: { grid: boolean; controls: boolean } | null = null;
  onDispose: (() => void) | null = null;

  init(context: LightingContext): void {
    this.context = context;
    this.pipeline.init(context.renderer, context.scene, context.camera);
    this.pipeline.calls.length = 0;
    this.calls.push('init');
  }
  modelReady(root: Object3D): ModelMetrics {
    this.calls.push('modelReady');
    return (this.rig.metrics = measureModel(root, this.rig.metrics));
  }
  modelRemoved(): void {
    this.calls.push('modelRemoved');
  }
  contextRestored(): void {
    this.calls.push('contextRestored');
  }
  dispose(): void {
    this.calls.push('dispose');
    this.onDispose?.();
  }
}

describe('ViewerCore lighting', () => {
  afterEach(() => disposeHarnesses());

  it('LR-364 creates studio lighting of its own unless told otherwise', () => {
    const frames = new FrameQueue();
    const loop = { requestFrame: frames.request, cancelFrame: frames.cancel };
    const own = new ViewerCore(createContainer(), loop);
    const none = new ViewerCore(createContainer(), { ...loop, lighting: null });
    const parts = new ViewerCore(createContainer(), { ...loop, lightRig: new RecordingRig() });
    const given = new RecordingLighting();
    const custom = new ViewerCore(createContainer(), { ...loop, lighting: given });

    expect(own.lighting).toBeInstanceOf(StudioLighting);
    expect(none.lighting).toBeNull();
    expect(parts.lighting).toBeNull();
    expect(custom.lighting).toBe(given);
    for (const core of [own, none, parts, custom]) core.dispose();
  });

  it('LR-358 disposing a viewer that never got a graphics context is harmless', () => {
    const core = new ViewerCore(createContainer(), {
      createRenderer: () => {
        throw new Error('No WebGL');
      },
    });
    expect(() => core.init()).toThrow();
    expect(() => core.dispose()).not.toThrow();
    expect(() => core.dispose()).not.toThrow();
  });

  it('LR-365 hands renderer, scene and camera to the lighting unit, which adds its own rig and pipeline', () => {
    const lighting = new RecordingLighting();
    const { core, renderer } = createHarness({ lighting });
    core.init();

    expect(lighting.calls).toEqual(['init']);
    expect(lighting.context!.renderer).toBe(renderer);
    expect(lighting.context!.scene).toBe(core.scene!);
    expect(lighting.context!.camera).toBe(core.camera!);
    // The viewer does not attach or initialize the parts a second time.
    expect(lighting.rig.calls).not.toContain('attach');
    expect(lighting.pipeline.calls).not.toContain('init');
    expect(lighting.pipeline.size).toEqual([1200, 800]);
    expect(lighting.pipeline.cameraSettings).not.toBeNull();
  });

  it('LR-08 a redraw or a shadow update the lighting unit asks for reaches the next frame', () => {
    const lighting = new RecordingLighting();
    const { core, frames } = createHarness({ lighting });
    core.init();
    frames.step(3);
    const drawn = lighting.pipeline.draws.length;
    frames.step(3);
    expect(lighting.pipeline.draws.length).toBe(drawn);

    lighting.context!.requestRender();
    frames.step();
    expect(lighting.pipeline.draws.length).toBe(drawn + 1);
    expect(lighting.pipeline.shadowUpdateAtDraw[drawn]).toBeFalse();

    lighting.context!.invalidateShadows();
    lighting.context!.requestRender();
    frames.step();
    expect(lighting.pipeline.shadowUpdateAtDraw[drawn + 1]).toBeTrue();
  });

  it('LR-42 LR-44 a new model goes to the lighting unit, and the grid sits just above the measured ground', () => {
    const lighting = new RecordingLighting();
    const { core } = createHarness({ lighting });
    core.init();
    core.setModel(scenarioModel());

    expect(lighting.calls).toEqual(['init', 'modelReady']);
    expect(lighting.rig.calls).not.toContain('align');
    const { radius, floorY } = lighting.rig.metrics;
    expect(radius).toBeGreaterThan(1);
    core.toggleGrid();
    const grid = core.scene!.children.find((child) => child.type === 'GridHelper')!;
    expect(grid.position.y).toBeCloseTo(floorY + radius * 0.001, 9);
  });

  it('LR-46 tells the lighting unit when the model leaves', () => {
    const lighting = new RecordingLighting();
    const { core } = createHarness({ lighting });
    core.init();
    core.setModel(scenarioModel());
    core.setModel(null);
    expect(lighting.calls).toEqual(['init', 'modelReady', 'modelRemoved']);
    expect(lighting.rig.metrics.radius).toBeGreaterThan(1);
  });

  it('LR-370 LR-371 frees the lighting after the model and before the graphics context is given back', () => {
    const lighting = new RecordingLighting();
    const { core, renderer } = createHarness({ lighting });
    core.init();
    const model = scenarioModel();
    core.setModel(model);
    const order: string[] = [];
    model.traverse((object) => {
      if ((object as Mesh).isMesh) (object as Mesh).geometry.addEventListener('dispose', () => order.push('model'));
    });
    lighting.onDispose = () => order.push(renderer.contextLost || renderer.disposed ? 'lighting-late' : 'lighting');

    core.dispose();

    expect(order.length).toBeGreaterThan(1);
    expect(order[order.length - 1]).toBe('lighting');
    expect(order.slice(0, -1).every((entry) => entry === 'model')).toBeTrue();
    expect([renderer.contextLost, renderer.disposed]).toEqual([true, true]);
    expect(lighting.calls.filter((call) => call === 'dispose').length).toBe(1);
  });

  it('LR-356 a lost graphics context stops drawing and keeps the browser from giving up on it', () => {
    const lighting = new RecordingLighting();
    const { core, renderer, frames } = createHarness({ lighting });
    core.init();
    frames.step(3);
    const drawn = lighting.pipeline.draws.length;

    const lost = new Event('webglcontextlost', { cancelable: true });
    renderer.domElement.dispatchEvent(lost);
    expect(lost.defaultPrevented).toBeTrue();

    core.requestRender();
    frames.step(4);
    expect(lighting.pipeline.draws.length).toBe(drawn);
    // The loop keeps running so that it can pick up again.
    expect(frames.pending).toBe(1);
  });

  it('LR-357 when the context returns, the lighting unit rebuilds, shadows and outline are redone, and a frame is drawn', () => {
    const lighting = new RecordingLighting();
    const { core, renderer, frames, outline } = createHarness({ lighting });
    core.init();
    core.setModel(scenarioModel());
    frames.step(3);
    renderer.domElement.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    const drawn = lighting.pipeline.draws.length;
    const invalidations = outline.invalidations;
    lighting.rig.calls.length = 0;

    renderer.domElement.dispatchEvent(new Event('webglcontextrestored'));

    expect(lighting.calls[lighting.calls.length - 1]).toBe('contextRestored');
    expect(outline.invalidations).toBe(invalidations + 1);
    expect(lighting.rig.calls).toContain('invalidateContact');
    frames.step();
    expect(lighting.pipeline.draws.length).toBe(drawn + 1);
    expect(lighting.pipeline.shadowUpdateAtDraw[drawn]).toBeTrue();
  });

  it('LR-356 stops listening for context events once disposed', () => {
    const lighting = new RecordingLighting();
    const { core, renderer } = createHarness({ lighting });
    core.init();
    const canvas = renderer.domElement;
    core.dispose();
    const lost = new Event('webglcontextlost', { cancelable: true });
    canvas.dispatchEvent(lost);
    canvas.dispatchEvent(new Event('webglcontextrestored'));
    expect(lost.defaultPrevented).toBeFalse();
    expect(lighting.calls).not.toContain('contextRestored');
  });

  it('LR-16 LR-27 LR-177 with its own lighting: a lit model on a tone-mapped background, in a real context', () => {
    const container = createContainer(160, 120);
    const frames = new FrameQueue();
    const core = new ViewerCore(container, { requestFrame: frames.request, cancelFrame: frames.cancel });
    try {
      try {
        core.init();
      } catch {
        pending('WebGL is not available in this browser');
        return;
      }
      const lighting = core.lighting as StudioLighting;
      expect(lighting.state).toEqual({ environment: 'studio', lightGroup: 'studio-standard', environmentLoading: false, degraded: false });
      expect(core.renderer!.outputColorSpace).toBe('srgb');
      expect(core.scene!.environment).not.toBeNull();
      expect((core.scene!.background as Color).getHexString()).toBe('1e1e1e');

      core.setModel(scenarioModel());
      frames.step(2);
      expect(lighting.metrics.radius).toBeCloseTo(6, 3);
      expect(lighting.pipeline.frames).toBeGreaterThan(0);

      const gl = (core.renderer as WebGLRenderer).getContext();
      const read = (x: number, y: number): number[] => {
        const data = new Uint8Array(4);
        gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, data);
        return [...data];
      };
      const width = gl.drawingBufferWidth;
      const height = gl.drawingBufferHeight;
      const corner = read(2, height - 3);
      const center = read(Math.floor(width / 2), Math.floor(height / 2));
      // The background is dark and neutral, close to but not exactly the configured color.
      expect(Math.max(...corner.slice(0, 3))).toBeLessThan(60);
      expect(Math.max(...corner.slice(0, 3)) - Math.min(...corner.slice(0, 3))).toBeLessThanOrEqual(3);
      // The model is lit: clearly brighter than the background.
      expect(Math.max(...center.slice(0, 3))).toBeGreaterThan(Math.max(...corner.slice(0, 3)) + 20);
    } finally {
      core.dispose();
    }
  });
});
