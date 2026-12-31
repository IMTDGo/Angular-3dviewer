import {
  BoxGeometry,
  Color,
  GridHelper,
  Group,
  Mesh,
  MeshPhongMaterial,
  MeshStandardMaterial,
  MOUSE,
  PCFSoftShadowMap,
  PerspectiveCamera,
  PointLight,
  SRGBColorSpace,
  TOUCH,
  Vector3,
  WebGLRenderer,
  type Object3D,
  type Scene,
} from 'three';
import { verticalFovDeg } from './camera-math';
import { createDefaultModelLoaders, type ModelLoadContext } from './model-loaders';
import { getPartKey } from './model-prepare';
import {
  boxMesh,
  createContainer,
  createFakeFetch,
  createFakeRenderer,
  createHarness,
  disposeHarnesses,
  exportGlb,
  exportGltfJson,
  exportObj,
  fbxBytes,
  FrameQueue,
  RecordingPipeline,
  RecordingRig,
  scenarioModel,
  tick,
  tinyTexture,
  waitFor,
  type Harness,
} from './test-kit.spec';
import { ViewerCore } from './viewer-core';

const LOAD_POSE = new Vector3(15 * Math.sin((240 * Math.PI) / 180), 3, 15 * Math.cos((240 * Math.PI) / 180));
const LOAD_POSE_DEPTH = Math.hypot(15, 3);

function started(options: Parameters<typeof createHarness>[0] = {}, size?: [number, number]): Harness {
  const harness = createHarness(options, size);
  harness.core.init();
  return harness;
}

function gridOf(scene: Scene): GridHelper {
  return scene.children.find((child): child is GridHelper => child instanceof GridHelper)!;
}

function disposeCount(target: { addEventListener(type: 'dispose', listener: () => void): void }): { count: number } {
  const counter = { count: 0 };
  target.addEventListener('dispose', () => counter.count++);
  return counter;
}

/** A loader whose result arrives when the test says so. */
function heldLoader() {
  const calls: { data: ArrayBuffer; context: ModelLoadContext }[] = [];
  const pending: ((root: Object3D) => void)[] = [];
  return {
    calls,
    load: (data: ArrayBuffer, context: ModelLoadContext): Promise<Object3D> => {
      calls.push({ data, context });
      return new Promise<Object3D>((resolve) => pending.push(resolve));
    },
    /** Finishes the oldest unfinished call. */
    finish: (root: Object3D): void => pending.shift()?.(root),
  };
}

function setTabVisibility(state: 'hidden' | 'visible'): void {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  document.dispatchEvent(new Event('visibilitychange'));
}

function restoreTabVisibility(): void {
  delete (document as unknown as Record<string, unknown>)['visibilityState'];
}

function pointer(type: string, x: number, y: number): PointerEvent {
  return new PointerEvent(type, { pointerId: 7, pointerType: 'mouse', button: 0, clientX: x, clientY: y, bubbles: true });
}

describe('ViewerCore', () => {
  afterEach(() => {
    restoreTabVisibility();
    disposeHarnesses();
  });

  // ---------------------------------------------------------------------------------------------
  describe('initialization', () => {
    it('VW-17 builds the scene in order, then loads the source that was waiting', () => {
      const order: string[] = [];
      const container = createContainer();
      const renderer = createFakeRenderer();
      const frames = new FrameQueue();
      let gridReadyAtPipelineInit = false;
      let canvasAttachedAtRigAttach = false;
      const rig = new RecordingRig();
      rig.attach = () => {
        canvasAttachedAtRigAttach = renderer.domElement.parentElement === container;
        order.push('rig');
      };
      const pipeline = new RecordingPipeline();
      pipeline.init = (_renderer, scene) => {
        gridReadyAtPipelineInit = scene.children.some((child) => child instanceof GridHelper) && core.controls !== null;
        order.push('pipeline');
      };
      const core = new ViewerCore(container, {
        createRenderer: () => {
          order.push('renderer');
          return renderer;
        },
        requestFrame: (callback) => {
          order.push('loop');
          return frames.request(callback);
        },
        cancelFrame: frames.cancel,
        lightRig: rig,
        pipeline,
        materialEngine: { setMaxAnisotropy: () => order.push('anisotropy') },
      });
      core.on('loadComplete', () => order.push('model'));
      core.setModel(scenarioModel());
      core.init();
      expect(order).toEqual(['renderer', 'anisotropy', 'rig', 'pipeline', 'loop', 'model']);
      expect(canvasAttachedAtRigAttach).toBeTrue();
      expect(gridReadyAtPipelineInit).toBeTrue();
      core.dispose();
    });

    it('VW-18 keeps only the latest source received before initialization (scenario 1)', () => {
      const { core, events } = createHarness();
      const first = scenarioModel();
      const second = scenarioModel();
      core.setModel(first);
      core.setModel(second);
      expect(core.model).toBeNull();
      expect(core.state.loading).toBeFalse();
      core.init();
      expect(core.model).toBe(second);
      expect(first.parent).toBeNull();
      expect(events.loadComplete.length).toBe(1);
      expect(events.loadError.length).toBe(0);
    });

    it('VW-18 a source withdrawn before initialization is not loaded', () => {
      const { core, events } = createHarness();
      core.setModel(scenarioModel());
      core.setModel(null);
      core.init();
      expect(core.model).toBeNull();
      expect(events.loadComplete.length).toBe(0);
    });

    it('VW-22 VW-23 VW-24 VW-25 creates a WebGL renderer without antialiasing or stencil, and draws a model', () => {
      const container = createContainer(320, 240);
      const frames = new FrameQueue();
      const core = new ViewerCore(container, { requestFrame: frames.request, cancelFrame: frames.cancel });
      try {
        try {
          core.init();
        } catch {
          pending('WebGL is not available in this browser');
          return;
        }
        const renderer = core.renderer as WebGLRenderer;
        expect(renderer).toBeInstanceOf(WebGLRenderer);
        const gl = renderer.getContext();
        const attributes = gl.getContextAttributes()!;
        expect(attributes.antialias).toBeFalse();
        expect(attributes.stencil).toBeFalse();
        expect(attributes.powerPreference).toBe('high-performance');
        expect(renderer.domElement.parentElement).toBe(container.querySelector('canvas')!.parentElement);

        core.setModel(boxMesh('Red', [-1, -1, -1], [1, 1, 1], new MeshStandardMaterial({ color: 0xff0000 })));
        frames.step();
        const pixel = new Uint8Array(4);
        gl.readPixels(gl.drawingBufferWidth >> 1, gl.drawingBufferHeight >> 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
        expect(pixel[0]).toBeGreaterThan(pixel[2]! + 40);
        expect(pixel[0]).toBeGreaterThan(60);
      } finally {
        core.dispose();
      }
    });

    it('VW-26 VW-27 VW-28 enables soft shadow maps without automatic updates, and sRGB output', () => {
      const { renderer } = started();
      expect(renderer.shadowMap.enabled).toBeTrue();
      expect(renderer.shadowMap.type).toBe(PCFSoftShadowMap);
      expect(renderer.shadowMap.autoUpdate).toBeFalse();
      expect(renderer.outputColorSpace).toBe(SRGBColorSpace);
    });

    it('VW-29 VW-30 VW-31 leaves tone mapping, pixel ratio and antialiasing to the render pipeline', () => {
      const { renderer, frames } = started();
      frames.step(3);
      // The only pixel ratio ever set is the one the pipeline chose.
      expect(renderer.pixelRatios).toEqual([1]);
      expect('toneMapping' in renderer).toBeFalse();
      expect('toneMappingExposure' in renderer).toBeFalse();
    });

    it('VW-32 the scene background starts as rgb(30, 30, 30) and follows the setting', () => {
      expect((started().core.scene!.background as Color).getHexString()).toBe('1e1e1e');
      expect((started({ config: { canvasBackground: 0x102030 } }).core.scene!.background as Color).getHexString()).toBe(
        '102030',
      );
    });

    it('VW-33 sizes the renderer to the container, in CSS pixels', () => {
      const { core, container, renderer, pipeline } = started({}, [640, 360]);
      expect(core.renderer!.getSize(new Vector3() as never)).toEqual(jasmine.objectContaining({ x: 640, y: 360 }));
      expect(renderer.domElement.parentElement).toBe(container);
      expect(pipeline.size).toEqual([640, 360]);
      expect(core.camera!.aspect).toBeCloseTo(640 / 360, 12);
    });

    it('VW-34 hands the maximum anisotropy to the texture cache once', () => {
      const values: number[] = [];
      const { frames } = started({ materialEngine: { setMaxAnisotropy: (value) => values.push(value) } });
      frames.step(3);
      expect(values).toEqual([16]);
    });
  });

  // ---------------------------------------------------------------------------------------------
  describe('camera', () => {
    it('VW-35 VW-36 VW-39 creates a perspective camera at (0, 3, 15) that looks at the origin', () => {
      const camera = started().core.camera!;
      expect(camera).toBeInstanceOf(PerspectiveCamera);
      expect(camera.near).toBe(0.1);
      expect(camera.far).toBe(1000);
      expect(camera.position.distanceTo(new Vector3(0, 3, 15))).toBeLessThan(1e-9);
      const direction = camera.getWorldDirection(new Vector3());
      expect(direction.distanceTo(new Vector3(0, -3, -15).normalize())).toBeLessThan(1e-9);
    });

    it('VW-38 starts from the default lens, a vertical field of view of about 74.9 degrees', () => {
      const { core } = started();
      expect(core.state.cameraSettings).toEqual({
        focalLengthMm: 23.5,
        fitAxis: 'vertical',
        sensorMm: 36,
        dof: { enabled: false, fNumber: 2.8, focusDistance: 15, focusOnOrigin: true },
      });
      expect(core.camera!.fov).toBeCloseTo(74.9, 1);
    });

    it('VW-40 VW-44 a finished load puts the camera on the load pose and publishes the depth', () => {
      const { core } = started();
      core.controls!.target.set(4, 4, 4);
      core.camera!.position.set(1, 1, 1);
      core.setModel(scenarioModel());
      expect(core.camera!.position.distanceTo(LOAD_POSE)).toBeLessThan(1e-9);
      expect(core.camera!.position.x).toBeCloseTo(-12.99, 2);
      expect(core.controls!.target.toArray()).toEqual([0, 0, 0]);
      const direction = core.camera!.getWorldDirection(new Vector3());
      expect(direction.distanceTo(LOAD_POSE.clone().negate().normalize())).toBeLessThan(1e-9);
      expect(core.state.worldCenterDepth).toBeCloseTo(LOAD_POSE_DEPTH, 9);
      expect(core.state.worldCenterDepth).toBeCloseTo(15.297, 3);
    });

    it('VW-42 the load pose does not depend on the model size', () => {
      const { core } = started({ config: { normalizeModel: false } });
      core.setModel(boxMesh('Small', [0, 0, 0], [0.01, 0.01, 0.01]));
      const small = core.camera!.position.clone();
      core.setModel(boxMesh('Large', [0, 0, 0], [900, 900, 900]));
      expect(core.camera!.position.distanceTo(small)).toBeLessThan(1e-9);
      expect(small.distanceTo(LOAD_POSE)).toBeLessThan(1e-9);
    });

    it('VW-41 VW-214 VW-216 VW-218 reset view returns to the pose of the last load and publishes the depth', () => {
      const { core, frames, pipeline } = started();
      core.camera!.position.set(2, 2, 2);
      core.controls!.target.set(1, 0, 0);
      core.resetView();
      expect(core.camera!.position.distanceTo(new Vector3(0, 3, 15))).toBeLessThan(1e-9);
      expect(core.controls!.target.toArray()).toEqual([0, 0, 0]);

      core.setModel(scenarioModel());
      frames.step();
      core.camera!.position.set(30, 1, 2);
      core.controls!.target.set(5, 5, 5);
      core.controls!.update();
      const draws = pipeline.draws.length;
      core.resetView();
      expect(core.camera!.position.distanceTo(LOAD_POSE)).toBeLessThan(1e-9);
      expect(core.controls!.target.toArray()).toEqual([0, 0, 0]);
      expect(core.state.worldCenterDepth).toBeCloseTo(LOAD_POSE_DEPTH, 9);
      frames.step();
      expect(pipeline.draws.length).toBe(draws + 1);
    });

    it('VW-215 reset view clears the inertia left from a drag', () => {
      const { core, renderer, frames } = started();
      core.setModel(scenarioModel());
      const canvas = renderer.domElement;
      spyOn(canvas, 'setPointerCapture');
      spyOn(canvas, 'releasePointerCapture');
      canvas.dispatchEvent(pointer('pointerdown', 100, 100));
      canvas.dispatchEvent(pointer('pointermove', 160, 110));
      canvas.dispatchEvent(pointer('pointerup', 160, 110));
      expect(core.camera!.position.distanceTo(LOAD_POSE)).toBeGreaterThan(0.1);

      core.resetView();
      expect(core.controls!.enableDamping).toBeTrue();
      frames.step(5);
      expect(core.camera!.position.distanceTo(LOAD_POSE)).toBeLessThan(1e-9);
    });

    it('VW-217 reset view and view presets do nothing before the scene exists', () => {
      const { core } = createHarness();
      expect(() => {
        core.resetView();
        core.setViewPreset('top');
      }).not.toThrow();
    });

    it('VW-208 VW-209 VW-210 VW-211 VW-212 a view preset moves the camera around the current target at once', () => {
      const { core, frames, pipeline } = started();
      frames.step();
      core.controls!.target.set(1, 2, 3);
      const expected: Record<string, [number, number, number]> = {
        top: [1, 14, 3.001],
        bottom: [1, -10, 3.001],
        left: [-11, 2, 3],
        right: [13, 2, 3],
        front: [1, 2, 15],
        back: [1, 2, -9],
      };
      for (const [preset, position] of Object.entries(expected)) {
        const draws = pipeline.draws.length;
        core.setViewPreset(preset);
        expect(core.camera!.position.distanceTo(new Vector3(...position)))
          .withContext(preset)
          .toBeLessThan(1e-9);
        expect(core.controls!.target.toArray()).toEqual([1, 2, 3]);
        const direction = core.camera!.getWorldDirection(new Vector3());
        const toTarget = new Vector3(1, 2, 3).sub(core.camera!.position).normalize();
        expect(direction.distanceTo(toTarget)).withContext(preset).toBeLessThan(1e-6);
        frames.step();
        expect(pipeline.draws.length).withContext(preset).toBe(draws + 1);
      }
    });

    it('VW-213 an unknown view preset is ignored', () => {
      const { core, frames, pipeline } = started();
      frames.step();
      const before = core.camera!.position.clone();
      core.setViewPreset('isometric');
      frames.step();
      expect(core.camera!.position.equals(before)).toBeTrue();
      expect(pipeline.draws.length).toBe(1);
    });

    it('VW-219 VW-223 a lens update is published, applied to the projection, handed to the pipeline and drawn', () => {
      const { core, frames, pipeline } = started();
      frames.step();
      const projection = core.camera!.projectionMatrix.clone();
      core.updateCameraSettings({ focalLengthMm: 50, dof: { enabled: true } });
      const settings = core.state.cameraSettings;
      expect(settings.focalLengthMm).toBe(50);
      expect(settings.sensorMm).toBe(36);
      expect(settings.dof).toEqual({ enabled: true, fNumber: 2.8, focusDistance: 15, focusOnOrigin: true });
      expect(core.camera!.fov).toBeCloseTo(verticalFovDeg(settings, 1.5), 12);
      expect(core.camera!.projectionMatrix.equals(projection)).toBeFalse();
      expect(pipeline.cameraSettings).toBe(settings);
      frames.step();
      expect(pipeline.draws.length).toBe(2);
    });

    it('VW-220 VW-221 turning focus-on-origin off keeps the focus, and values are clamped (scenarios 30, 31)', () => {
      const { core } = started({}, [1600, 800]);
      core.setModel(scenarioModel());
      core.updateCameraSettings({ dof: { focusOnOrigin: false } });
      expect(core.state.cameraSettings.dof.focusDistance).toBeCloseTo(15.297, 3);
      core.updateCameraSettings({ focalLengthMm: 5 });
      expect(core.state.cameraSettings.focalLengthMm).toBe(10);
      core.updateCameraSettings({ focalLengthMm: 200 });
      expect(core.state.cameraSettings.focalLengthMm).toBe(80);
      core.updateCameraSettings({ fitAxis: 'horizontal' });
      expect(core.camera!.aspect).toBe(2);
      expect(core.camera!.fov).toBeCloseTo(12.8, 1);
      // The manual focus distance stops at the far plane.
      core.updateCameraSettings({ dof: { focusDistance: 5000 } });
      expect(core.state.cameraSettings.dof.focusDistance).toBe(1000);
    });

    it('VW-224 before the camera exists a lens update only changes the values', () => {
      const { core } = createHarness();
      core.updateCameraSettings({ focalLengthMm: 50 });
      expect(core.state.cameraSettings.focalLengthMm).toBe(50);
      expect(core.camera).toBeNull();
      core.init();
      expect(core.camera!.fov).toBeCloseTo(verticalFovDeg(core.state.cameraSettings, 1.5), 12);
    });
  });

  // ---------------------------------------------------------------------------------------------
  describe('orbit controls', () => {
    it('VW-46 VW-47 VW-48 binds orbit controls to the canvas, with damping 0.25 and screen-space panning', () => {
      const { core, renderer } = started();
      const controls = core.controls!;
      expect(controls.domElement).toBe(renderer.domElement);
      expect(controls.object).toBe(core.camera!);
      expect(controls.enableDamping).toBeTrue();
      expect(controls.dampingFactor).toBe(0.25);
      expect(controls.screenSpacePanning).toBeTrue();
      expect(started({ config: { orbitDampingFactor: 0.1 } }).core.controls!.dampingFactor).toBe(0.1);
    });

    it('VW-49 leaves every other orbit parameter at its default', () => {
      const controls = started().core.controls!;
      expect([controls.enableRotate, controls.enableZoom, controls.enablePan]).toEqual([true, true, true]);
      expect([controls.rotateSpeed, controls.zoomSpeed, controls.panSpeed]).toEqual([1, 1, 1]);
      expect(controls.zoomToCursor).toBeFalse();
      expect([controls.minDistance, controls.maxDistance]).toEqual([0, Infinity]);
      expect([controls.minPolarAngle, controls.maxPolarAngle]).toEqual([0, Math.PI]);
      expect([controls.minAzimuthAngle, controls.maxAzimuthAngle]).toEqual([-Infinity, Infinity]);
      expect(controls.autoRotate).toBeFalse();
      expect(controls.mouseButtons).toEqual({ LEFT: MOUSE.ROTATE, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.PAN });
      expect(controls.touches).toEqual({ ONE: TOUCH.ROTATE, TWO: TOUCH.DOLLY_PAN });
    });

    it('VW-50 updates the orbit controls on every frame, drawn or not', () => {
      const { core, frames, pipeline } = started();
      const update = spyOn(core.controls!, 'update').and.callThrough();
      frames.step(4);
      expect(update).toHaveBeenCalledTimes(4);
      expect(pipeline.draws.length).toBe(1);
    });

    it('VW-51 VW-52 VW-53 orbit events hold off accumulation, request redraws and publish the depth', () => {
      const { core, frames, pipeline, clock } = started();
      pipeline.accumulationEnabled = true;
      const controls = core.controls!;
      frames.step();
      expect(pipeline.draws).toEqual(['interactive']);

      controls.dispatchEvent({ type: 'start' });
      controls.dispatchEvent({ type: 'change' });
      frames.step();
      expect(pipeline.draws).toEqual(['interactive', 'interactive']);
      // Still for longer than the delay, but the pointer is down: no accumulation.
      clock.now += 1000;
      frames.step(2);
      expect(pipeline.draws).toEqual(['interactive', 'interactive']);

      core.camera!.position.set(0, 0, 5);
      controls.update();
      controls.dispatchEvent({ type: 'end' });
      expect(core.state.worldCenterDepth).toBeCloseTo(5, 9);
      frames.step();
      expect(pipeline.draws.length).toBe(3);
      clock.now += 200;
      frames.step();
      expect(pipeline.draws[3]).toBe('sample');
    });

    it('VW-54 the orbit controls capture the pointer when it is pressed on the canvas', () => {
      const { renderer } = started();
      const capture = spyOn(renderer.domElement, 'setPointerCapture');
      spyOn(renderer.domElement, 'releasePointerCapture');
      renderer.domElement.dispatchEvent(pointer('pointerdown', 10, 10));
      expect(capture).toHaveBeenCalledOnceWith(7);
      renderer.domElement.dispatchEvent(pointer('pointerup', 10, 10));
    });
  });

  // ---------------------------------------------------------------------------------------------
  describe('render loop', () => {
    it('VW-55 VW-247 runs on animation frames with exactly one frame queued', () => {
      const { frames } = started();
      expect(frames.pending).toBe(1);
      frames.step(3);
      expect(frames.pending).toBe(1);
      expect(frames.requested).toBe(4);
    });

    it('VW-56 draws only when something changed', () => {
      const { core, frames, pipeline, renderer } = started();
      frames.step();
      expect(core.drawCount).toBe(1);
      frames.step(10);
      expect(core.drawCount).toBe(1);
      core.requestRender();
      frames.step(3);
      expect(core.drawCount).toBe(2);
      expect(pipeline.draws).toEqual(['interactive', 'interactive']);
      expect(renderer.renders).toBe(0);
    });

    it('VW-58 VW-59 accumulates after the pipeline delay and stops once converged', () => {
      const { frames, pipeline, clock } = started();
      pipeline.accumulationEnabled = true;
      pipeline.idleDelayMs = 500;
      frames.step();
      clock.now += 200;
      frames.step();
      expect(pipeline.draws).toEqual(['interactive']);
      clock.now += 300;
      frames.step(3);
      expect(pipeline.draws).toEqual(['interactive', 'sample', 'sample', 'sample']);
      pipeline.converged = true;
      frames.step(3);
      expect(pipeline.draws.length).toBe(4);
    });

    it('VW-60 tells the rig when accumulation begins and ends, and rebakes shadows after it ends', () => {
      const { core, frames, pipeline, rig, clock } = started();
      pipeline.accumulationEnabled = true;
      frames.step();
      clock.now += 200;
      frames.step(2);
      expect(rig.calls.filter((call) => call === 'begin').length).toBe(1);
      expect(rig.calls).not.toContain('end');
      expect(pipeline.shadowUpdateAtDraw).toEqual([true, false, false]);

      core.requestRender();
      frames.step();
      expect(rig.calls.filter((call) => call === 'end').length).toBe(1);
      expect(pipeline.calls.filter((call) => call === 'resetAccumulation').length).toBe(2);
      expect(pipeline.draws).toEqual(['interactive', 'sample', 'sample', 'interactive']);
      expect(pipeline.shadowUpdateAtDraw[3]).toBeTrue();
    });

    it('VW-45 VW-61 VW-206 before each drawn frame: one shadow update, the rig prepared without the grid, the focus depth', () => {
      const { core, frames, pipeline, rig } = started();
      frames.step();
      expect(pipeline.shadowUpdateAtDraw).toEqual([true]);
      expect(rig.hiddenAtPrepare).toEqual([gridOf(core.scene!)]);
      expect(pipeline.focusDepths.length).toBe(1);
      expect(pipeline.focusDepths[0]).toBeCloseTo(Math.hypot(3, 15), 9);

      core.camera!.position.set(0, 0, 8);
      core.requestRender();
      frames.step();
      expect(pipeline.shadowUpdateAtDraw).toEqual([true, false]);
      expect(pipeline.focusDepths[1]).toBeCloseTo(8, 9);
      frames.step(3);
      expect(pipeline.focusDepths.length).toBe(2);
    });

    it('VW-62 with soft shadows every accumulation sample updates the shadow map', () => {
      const { frames, pipeline, clock } = started();
      pipeline.accumulationEnabled = true;
      pipeline.shadowSoftness = 0.5;
      frames.step();
      clock.now += 200;
      frames.step(3);
      expect(pipeline.draws).toEqual(['interactive', 'sample', 'sample', 'sample']);
      expect(pipeline.shadowUpdateAtDraw).toEqual([true, true, true, true]);
    });

    it('VW-63 resets the light jitter before an interactive frame, not before a sample', () => {
      const { frames, pipeline, rig, clock } = started();
      pipeline.accumulationEnabled = true;
      frames.step();
      const drawSteps = (): string[] => rig.calls.filter((call) => call === 'resetJitter' || call === 'prepare');
      expect(drawSteps()).toEqual(['resetJitter', 'prepare']);
      clock.now += 200;
      frames.step();
      expect(drawSteps()).toEqual(['resetJitter', 'prepare', 'prepare']);
    });
  });

  // ---------------------------------------------------------------------------------------------
  describe('model loading', () => {
    it('VW-72 VW-76 VW-79 a new source starts a load, and a finished load sets the three states together', async () => {
      const glb = await exportGlb(scenarioModel());
      const fake = createFakeFetch({ 'model.glb': { data: glb, hold: true } });
      const { core, events } = started({ fetch: fake.fetch });
      core.setModel('model.glb');
      expect(core.state).toEqual(jasmine.objectContaining({ loading: true, progress: 0, hasModel: false }));
      await tick(20);
      expect(core.state.loading).toBeTrue();
      fake.release('model.glb');
      await waitFor(() => events.loadComplete.length === 1);
      expect(core.state).toEqual(jasmine.objectContaining({ loading: false, progress: 100, hasModel: true }));
      const done = events.stateChange.filter((state) => state.hasModel);
      expect(done[0]).toEqual(jasmine.objectContaining({ loading: false, progress: 100 }));
    });

    it('VW-74 loads GLB, glTF, OBJ and FBX files into the scene', async () => {
      const files: [string, ArrayBuffer][] = [
        ['a.glb', await exportGlb(scenarioModel())],
        ['a.gltf', await exportGltfJson(scenarioModel())],
        ['a.obj', exportObj(scenarioModel())],
        ['a.fbx', fbxBytes()],
      ];
      for (const [fileName, data] of files) {
        const { core, events } = started();
        core.setModel(new File([data], fileName));
        await waitFor(() => events.loadComplete.length + events.loadError.length === 1);
        expect(events.loadError).withContext(fileName).toEqual([]);
        expect(core.partKeys.length).withContext(fileName).toBe(1);
        expect(core.model!.parent).withContext(fileName).toBe(core.scene);
      }
    });

    it('VW-73 VW-80 VW-81 VW-86 an FBX URL with a query, normalization and model materials off (scenario 2)', async () => {
      const url = 'https://files.test/shoe.FBX?version=1.2';
      const fake = createFakeFetch({ [url]: { data: fbxBytes() } });
      const { core, events } = started({
        fetch: fake.fetch,
        config: { normalizeModel: false, keepModelMaterials: false },
      });
      core.setModel(url);
      await waitFor(() => events.loadComplete.length === 1);
      expect(core.state).toEqual(jasmine.objectContaining({ hasModel: true, loading: false, progress: 100 }));
      expect(core.camera!.position.distanceTo(LOAD_POSE)).toBeLessThan(1e-9);
      expect(core.controls!.target.toArray()).toEqual([0, 0, 0]);
      expect(core.model!.scale.toArray()).toEqual([0.4, 0.4, 0.4]);
      expect(core.model!.position.toArray()).toEqual([0, -1, 0]);
      const material = core.getPart('Tri')!.material as MeshStandardMaterial;
      expect(material.isMeshStandardMaterial).toBeTrue();
      expect(material.color.getHexString()).toBe('ffffff');
      // Scenario 37: an FBX without a declared unit is in centimeters.
      expect(core.state.unitCm).toBe(1);
      expect(core.state.millimetersPerUnit).toBeCloseTo(25, 9);
    });

    it('VW-77 VW-373 download progress updates the state and is reported', async () => {
      const glb = await exportGlb(scenarioModel());
      const quarter = Math.floor(glb.byteLength / 4);
      const fake = createFakeFetch({ 'model.glb': { data: glb, chunks: [quarter, quarter, glb.byteLength - 2 * quarter] } });
      const { core, events } = started({ fetch: fake.fetch });
      core.setModel('model.glb');
      await waitFor(() => events.loadComplete.length === 1);
      expect(events.loadProgress).toEqual([
        { loaded: quarter, total: glb.byteLength },
        { loaded: 2 * quarter, total: glb.byteLength },
        { loaded: glb.byteLength, total: glb.byteLength },
      ]);
      const seen = events.stateChange.filter((state) => state.loading).map((state) => state.progress);
      expect(seen).toContain(Math.round((quarter / glb.byteLength) * 100));
      expect(seen).toContain(Math.round(((2 * quarter) / glb.byteLength) * 100));
    });

    it('VW-77 progress stays where it is while the total length is unknown', async () => {
      const glb = await exportGlb(scenarioModel());
      const fake = createFakeFetch({ 'model.glb': { data: glb, chunks: [100, glb.byteLength - 100], noLength: true } });
      const { core, events } = started({ fetch: fake.fetch });
      core.setModel('model.glb');
      await waitFor(() => events.loadComplete.length === 1);
      expect(events.loadProgress.map((progress) => progress.total)).toEqual([null, null]);
      expect(events.stateChange.filter((state) => state.loading).every((state) => state.progress === 0)).toBeTrue();
    });

    it('VW-75 VW-369 an unsupported format is reported and changes nothing (scenario 4)', async () => {
      const fake = createFakeFetch({ 'part.stl': { data: new TextEncoder().encode('solid part').buffer as ArrayBuffer } });
      const { core, events } = started({ fetch: fake.fetch });
      const children = core.scene!.children.length;
      core.setModel('part.stl');
      await waitFor(() => events.loadError.length === 1);
      expect(events.loadError[0]!.kind).toBe('unsupported-format');
      expect(core.state).toEqual(jasmine.objectContaining({ hasModel: false, loading: false }));
      expect(core.scene!.children.length).toBe(children);
      expect(events.loadComplete.length).toBe(0);

      core.setModel({ src: new ArrayBuffer(8), format: 'stl', fileName: 'really.glb' });
      await waitFor(() => events.loadError.length === 2);
      expect(events.loadError[1]!.kind).toBe('unsupported-format');
    });

    it('VW-94 VW-369 a failed load is reported and keeps the model on screen (scenario 5)', async () => {
      const fake = createFakeFetch({ 'missing.glb': { status: 404 } });
      const { core, events } = started({ fetch: fake.fetch });
      const modelA = scenarioModel();
      core.setModel(modelA);

      core.setModel('missing.glb');
      expect(core.state.loading).toBeTrue();
      await waitFor(() => events.loadError.length === 1);
      expect(events.loadError[0]!.kind).toBe('download');
      expect(core.state).toEqual(jasmine.objectContaining({ hasModel: true, loading: false }));
      expect(core.model).toBe(modelA);
      expect(modelA.parent).toBe(core.scene);

      const stateAtError: boolean[] = [];
      core.on('loadError', () => stateAtError.push(core.state.loading));
      core.setModel({ src: new TextEncoder().encode('{ "asset": ').buffer as ArrayBuffer, fileName: 'broken.gltf' });
      await waitFor(() => events.loadError.length === 2);
      expect(events.loadError[1]!.kind).toBe('parse');
      expect(events.loadError[1]!.originalError).toBeInstanceOf(Error);
      expect(stateAtError).toEqual([false]);
      expect(core.model).toBe(modelA);
      expect(events.loadComplete.length).toBe(1);
    });

    it('VW-78 VW-339 a model that arrives after the viewer is destroyed is released and never shown (scenario 8)', async () => {
      const held = heldLoader();
      const loaders = createDefaultModelLoaders();
      loaders.register('held', held.load);
      const registered: Object3D[] = [];
      const { core, events } = started({ loaders, materialEngine: { registerModel: (root) => registered.push(root) } });
      const scene = core.scene!;
      core.setModel({ src: new ArrayBuffer(4), format: 'held' });
      await waitFor(() => held.calls.length === 1);
      core.dispose();
      const late = scenarioModel();
      const geometry = disposeCount((late.children[0] as Mesh).geometry);
      held.finish(late);
      await tick(20);
      expect(geometry.count).toBe(1);
      expect(late.parent).toBeNull();
      expect(scene.children.length).toBe(0);
      expect(registered).toEqual([]);
      expect(events.loadComplete.length + events.loadError.length).toBe(0);
    });

    it('VW-79 VW-89 VW-364 handles a finished load in order', () => {
      const snapshots: Record<string, unknown>[] = [];
      const harness = started({
        materialEngine: {
          registerModel: (root) =>
            snapshots.push({
              isModel: root === harness.core.model,
              inScene: root.parent === harness.core.scene,
              hasModel: harness.core.state.hasModel,
              onLoadPose: harness.core.camera!.position.distanceTo(LOAD_POSE) < 1e-9,
              keys: harness.core.partKeys.join(),
              keyOnPart: getPartKey(root.children[0] as Mesh),
              castsShadow: (root.children[0] as Mesh).castShadow,
              rigAligned: harness.rig.calls.includes('align'),
              shadowPending: harness.pipeline.shadowUpdateAtDraw.length,
            }),
        },
      });
      const { core, frames, pipeline, rig, events } = harness;
      frames.step();
      core.setModel(scenarioModel());
      expect(snapshots).toEqual([
        {
          isModel: true,
          inScene: true,
          hasModel: true,
          onLoadPose: true,
          keys: 'Block',
          keyOnPart: 'Block',
          castsShadow: true,
          rigAligned: false,
          shadowPending: 1,
        },
      ]);
      expect(rig.calls.filter((call) => call === 'align').length).toBe(1);
      expect(events.loadComplete.length).toBe(1);
      // The load asked for a redraw with fresh shadows.
      frames.step();
      expect(pipeline.shadowUpdateAtDraw).toEqual([true, true]);
    });

    it('VW-82 VW-91 VW-203 VW-355 scales and centers the model, and lights and grid follow (scenario 35)', async () => {
      const { core, events, pipeline, rig } = started();
      core.setModel(await exportGlb(scenarioModel()));
      await waitFor(() => events.loadComplete.length === 1);
      const root = core.model!;
      expect(root.scale.x).toBeCloseTo(20, 4);
      expect(root.scale.y).toBe(root.scale.x);
      expect(root.scale.z).toBe(root.scale.x);
      expect(root.position.x).toBeCloseTo(0, 5);
      expect(root.position.y).toBeCloseTo(-2, 5);
      expect(root.position.z).toBeCloseTo(0, 5);
      expect(core.state.unitCm).toBe(100);
      expect(core.state.scaleFactor!).toBeCloseTo(20, 4);
      expect(core.state.millimetersPerUnit).toBeCloseTo(50, 4);
      expect(rig.metrics.radius).toBeCloseTo(6, 6);
      expect(rig.metrics.floorY).toBeCloseTo(-2, 5);
      expect(pipeline.modelRadius!).toBeCloseTo(6, 6);
      expect(gridOf(core.scene!).position.y).toBeCloseTo(-1.994, 5);
    });

    it('VW-353 VW-359 the length unit of this load wins over the format default (scenario 36)', async () => {
      const glb = await exportGlb(scenarioModel());
      const { core, events } = started();
      core.setModel(glb, { unitCm: 1 });
      await waitFor(() => events.loadComplete.length === 1);
      expect(core.state.scaleFactor!).toBeCloseTo(20, 4);
      expect(core.state.unitCm).toBe(1);
      expect(core.state.millimetersPerUnit).toBeCloseTo(0.5, 5);

      // The next load does not inherit that unit; the source's own declaration comes second.
      core.setModel({ src: glb, unitCm: 2.54 });
      await waitFor(() => events.loadComplete.length === 2);
      expect(core.state.unitCm).toBe(2.54);
      core.setModel(glb);
      await waitFor(() => events.loadComplete.length === 3);
      expect(core.state.unitCm).toBe(100);
    });

    it('VW-354 the format defaults can be overridden', async () => {
      const { core, events } = started({ config: { formatUnitCm: { glb: 1 } } });
      core.setModel(await exportGlb(scenarioModel()));
      await waitFor(() => events.loadComplete.length === 1);
      expect(core.state.unitCm).toBe(1);
    });

    it('VW-356 a model without meshes loads with its transform untouched (scenario 38)', () => {
      const { core, events } = started();
      const empty = new Group();
      empty.position.set(1, 2, 3);
      empty.scale.setScalar(2);
      empty.add(new Group());
      core.setModel(empty);
      expect(events.loadComplete.length).toBe(1);
      expect(events.loadError.length).toBe(0);
      expect(empty.position.toArray()).toEqual([1, 2, 3]);
      expect(empty.scale.toArray()).toEqual([2, 2, 2]);
      expect(core.state.scaleFactor).toBe(1);
      expect(core.state.hasModel).toBeTrue();
    });

    it('VW-357 VW-359 with normalization off the fixed transform applies, 25 millimeters per unit (scenario 37)', () => {
      const { core, events } = started({ config: { normalizeModel: false } });
      core.setModel(scenarioModel());
      expect(core.model!.scale.toArray()).toEqual([0.4, 0.4, 0.4]);
      expect(core.model!.position.toArray()).toEqual([0, -1, 0]);
      expect(events.loadComplete[0]).toEqual({
        partKeys: ['Block'],
        unitCm: 1,
        scaleFactor: 0.4,
        millimetersPerUnit: jasmine.any(Number) as never,
      });
      expect(core.state.millimetersPerUnit).toBeCloseTo(25, 12);
    });

    it('VW-359 hands the length unit to the material engine and returns to the default after a clear', () => {
      const units: number[] = [];
      const { core } = started({ materialEngine: { registerModel: (_root, info) => units.push(info.unitCm) } });
      expect(core.state).toEqual(jasmine.objectContaining({ unitCm: null, scaleFactor: null, millimetersPerUnit: 25 }));
      core.setModel({ src: scenarioModel(), unitCm: 100 });
      expect(units).toEqual([100]);
      expect(core.state.millimetersPerUnit).toBeCloseTo(50, 4);
      core.setModel(null);
      expect(core.state).toEqual(jasmine.objectContaining({ unitCm: null, scaleFactor: null, millimetersPerUnit: 25 }));
    });

    it('VW-83 VW-84 VW-360 VW-362 VW-363 unnamed parts get names and same-named parts get their own keys (scenario 39)', () => {
      const { core, events } = started();
      const model = new Group();
      const names = ['A', 'A', 'A#2', ''];
      const meshes = names.map((name, index) => boxMesh(name, [index, 0, 0], [index + 1, 1, 1]));
      model.add(...meshes);
      core.setModel(model);
      expect(core.partKeys).toEqual(['A', 'A#3', 'A#2', 'Mesh_3']);
      expect(events.loadComplete[0]!.partKeys).toEqual(['A', 'A#3', 'A#2', 'Mesh_3']);
      expect(meshes.map((mesh) => mesh.name)).toEqual(['A', 'A', 'A#2', 'Mesh_3']);
      expect(meshes.map(getPartKey)).toEqual(['A', 'A#3', 'A#2', 'Mesh_3']);
      expect(core.getPart('A#3')).toBe(meshes[1]!);
      expect(core.getPart('A')).toBe(meshes[0]!);
      expect(core.getPart('missing')).toBeNull();
    });

    it('VW-361 the part key resolver of the settings supplies the candidates', () => {
      const { core } = started({ config: { partKeyResolver: (name) => name.split('_')[0] ?? '' } });
      const model = new Group();
      model.add(boxMesh('Sole_L', [0, 0, 0], [1, 1, 1]), boxMesh('Sole_R', [1, 0, 0], [2, 1, 1]));
      core.setModel(model);
      expect(core.partKeys).toEqual(['Sole', 'Sole#2']);
    });

    it('VW-85 VW-375 VW-376 keeps the materials of a model, converting the non-standard ones (scenario 43)', async () => {
      const map = tinyTexture();
      const textured = boxMesh('Textured', [0, 0, 0], [1, 1, 1], new MeshStandardMaterial({ map }));
      const { core, events } = started();
      core.setModel(await exportGlb(textured));
      await waitFor(() => events.loadComplete.length === 1);
      const kept = core.getPart('Textured')!.material as MeshStandardMaterial;
      expect(kept.isMeshStandardMaterial).toBeTrue();
      expect(kept.map).not.toBeNull();

      core.setModel(new File([fbxBytes()], 'red.fbx'));
      await waitFor(() => events.loadComplete.length === 2);
      const converted = core.getPart('Tri')!.material as MeshStandardMaterial;
      expect(converted.isMeshStandardMaterial).toBeTrue();
      expect(converted.name).toBe('Red');
      expect(converted.color.getHexString()).toBe('ff0000');
      expect(converted.roughness).toBe(0.9);
      expect(converted.metalness).toBe(0.1);
    });

    it('VW-378 with model materials off every part gets the default material and the originals are released (scenario 44)', () => {
      const map = tinyTexture();
      const original = new MeshPhongMaterial({ color: 0x00ff00, map });
      const counters = [disposeCount(original), disposeCount(map)];
      const { core } = started({ config: { keepModelMaterials: false } });
      core.setModel(boxMesh('Part', [0, 0, 0], [1, 1, 1], original as never));
      const material = core.getPart('Part')!.material as MeshStandardMaterial;
      expect(material.color.getHexString()).toBe('ffffff');
      expect(material.map).toBeNull();
      expect(counters.map((counter) => counter.count)).toEqual([1, 1]);
    });

    it('VW-95 the old model stays on screen until the new one is ready (scenario 6)', async () => {
      const held = heldLoader();
      const loaders = createDefaultModelLoaders();
      loaders.register('held', held.load);
      const { core, events } = started({ loaders });
      const modelA = scenarioModel();
      const geometryA = disposeCount((modelA.children[0] as Mesh).geometry);
      const materialA = disposeCount((modelA.children[0] as Mesh).material as MeshStandardMaterial);
      core.setModel(modelA);
      core.camera!.position.set(1, 1, 1);

      core.setModel({ src: new ArrayBuffer(4), format: 'held' });
      await waitFor(() => held.calls.length === 1);
      expect(core.model).toBe(modelA);
      expect(modelA.parent).toBe(core.scene);
      expect(core.state).toEqual(jasmine.objectContaining({ hasModel: true, loading: true }));
      expect(geometryA.count).toBe(0);

      const modelB = scenarioModel();
      held.finish(modelB);
      await waitFor(() => events.loadComplete.length === 2);
      expect(core.model).toBe(modelB);
      expect(modelA.parent).toBeNull();
      expect([geometryA.count, materialA.count]).toEqual([1, 1]);
      expect(core.camera!.position.distanceTo(LOAD_POSE)).toBeLessThan(1e-9);
    });

    it('VW-96 VW-370 VW-371 only the latest source stays; an earlier download is aborted (scenario 40)', async () => {
      const glb = await exportGlb(boxMesh('B', [0, 0, 0], [1, 1, 1]));
      const fake = createFakeFetch({ 'a.glb': { data: glb, hold: true }, 'b.glb': { data: glb } });
      const { core, events } = started({ fetch: fake.fetch });
      core.setModel('a.glb');
      core.setModel('b.glb');
      await waitFor(() => events.loadComplete.length === 1);
      expect(fake.aborted).toEqual(['a.glb']);
      fake.release('a.glb');
      await tick(30);
      expect(events.loadComplete.length).toBe(1);
      expect(events.loadError).toEqual([]);
      expect(core.partKeys).toEqual(['B']);
    });

    it('VW-370 a superseded load that finishes parsing later is released without any effect', async () => {
      const held = heldLoader();
      const loaders = createDefaultModelLoaders();
      loaders.register('held', held.load);
      const { core, events } = started({ loaders });
      core.setModel({ src: new ArrayBuffer(4), format: 'held' });
      await waitFor(() => held.calls.length === 1);
      expect(held.calls[0]!.context.signal!.aborted).toBeFalse();
      const newer = scenarioModel();
      core.setModel(newer);
      expect(held.calls[0]!.context.signal!.aborted).toBeTrue();

      const stateChanges = events.stateChange.length;
      const stale = scenarioModel();
      const geometry = disposeCount((stale.children[0] as Mesh).geometry);
      held.finish(stale);
      await tick(20);
      expect(geometry.count).toBe(1);
      expect(stale.parent).toBeNull();
      expect(core.model).toBe(newer);
      expect(events.stateChange.length).toBe(stateChanges);
      expect(events.loadComplete.length).toBe(1);
      expect(events.loadError).toEqual([]);
    });

    it('VW-372 clearing the source during a download aborts it without any event (scenario 42)', async () => {
      const fake = createFakeFetch({ 'slow.glb': { data: new ArrayBuffer(8), hold: true } });
      const { core, events } = started({ fetch: fake.fetch });
      core.setModel('slow.glb');
      core.setLoading(true, 40);
      core.setModel(null);
      expect(fake.aborted).toEqual(['slow.glb']);
      expect(core.state).toEqual(jasmine.objectContaining({ loading: false, progress: 0, hasModel: false }));
      fake.release('slow.glb');
      await tick(30);
      expect(events.loadComplete.length + events.loadError.length + events.loadProgress.length).toBe(0);
    });

    it('VW-372 clearing the source during a load also clears the model that was shown', async () => {
      const fake = createFakeFetch({ 'slow.glb': { data: new ArrayBuffer(8), hold: true } });
      const { core } = started({ fetch: fake.fetch });
      core.setModel(scenarioModel());
      core.setModel('slow.glb');
      core.setModel(null);
      expect(core.model).toBeNull();
      expect(core.state).toEqual(jasmine.objectContaining({ loading: false, progress: 0, hasModel: false }));
    });

    it('VW-97 a glTF that needs a mesh decoder fails as a parse error', async () => {
      const json = {
        asset: { version: '2.0' },
        extensionsUsed: ['KHR_draco_mesh_compression'],
        extensionsRequired: ['KHR_draco_mesh_compression'],
        scene: 0,
        scenes: [{ nodes: [0] }],
        nodes: [{ mesh: 0 }],
        meshes: [
          {
            primitives: [
              {
                attributes: { POSITION: 0 },
                extensions: { KHR_draco_mesh_compression: { bufferView: 0, attributes: { POSITION: 0 } } },
              },
            ],
          },
        ],
        accessors: [{ componentType: 5126, count: 3, type: 'VEC3' }],
        bufferViews: [{ buffer: 0, byteLength: 4 }],
        buffers: [{ byteLength: 4, uri: 'data:application/octet-stream;base64,AAAAAA==' }],
      };
      const { core, events } = started();
      core.setModel({ src: new TextEncoder().encode(JSON.stringify(json)).buffer as ArrayBuffer, format: 'gltf' });
      await waitFor(() => events.loadError.length === 1);
      expect(events.loadError[0]!.kind).toBe('parse');
      expect(String((events.loadError[0]!.originalError as Error).message)).toContain('DRACOLoader');
      expect(core.state.hasModel).toBeFalse();
    });

    it('VW-98 only the meshes of a model become parts', () => {
      const { core } = started();
      const model = new Group();
      model.add(new PerspectiveCamera(), new PointLight(), boxMesh('Body', [0, 0, 0], [1, 1, 1]), new Group());
      core.setModel(model);
      expect(core.partKeys).toEqual(['Body']);
    });

    it('VW-365 takes over a three.js object as it is, and releases it with the model', () => {
      const { core, events } = started();
      const model = scenarioModel();
      const geometry = disposeCount((model.children[0] as Mesh).geometry);
      core.setModel(model);
      expect(core.model).toBe(model);
      expect(core.state.unitCm).toBe(1);
      const factor = core.state.scaleFactor!;

      // Handing over the object that is already shown does not scale it a second time.
      core.setModel({ src: model, unitCm: 100 });
      expect(core.model).toBe(model);
      expect(core.state.scaleFactor!).toBeCloseTo(factor, 9);
      expect(core.state.unitCm).toBe(100);
      expect(geometry.count).toBe(0);
      expect(events.loadComplete.length).toBe(2);

      core.setModel(null);
      expect(geometry.count).toBe(1);
    });

    it('VW-366 VW-367 recognizes nameless data by its leading bytes (scenario 41)', async () => {
      const { core, events } = started();
      core.setModel(await exportGlb(scenarioModel()));
      await waitFor(() => events.loadComplete.length === 1);
      expect(core.partKeys).toEqual(['Block']);
      expect(core.state.unitCm).toBe(100);

      core.setModel(new Blob([exportObj(scenarioModel())]));
      await waitFor(() => events.loadComplete.length === 2);
      expect(core.state.unitCm).toBe(1);
    });

    it('VW-348 VW-368 downloads a URL itself, every time it is set', async () => {
      const glb = await exportGlb(scenarioModel());
      const fake = createFakeFetch({ 'https://files.test/models/a.glb': { data: glb } });
      const { core, events } = started({ fetch: fake.fetch });
      core.setModel('https://files.test/models/a.glb');
      await waitFor(() => events.loadComplete.length === 1);
      core.setModel('https://files.test/models/a.glb');
      await waitFor(() => events.loadComplete.length === 2);
      expect(fake.requests).toEqual(['https://files.test/models/a.glb', 'https://files.test/models/a.glb']);
    });

    it('VW-374 a registered loader handles its format and declares its unit', async () => {
      const loaders = createDefaultModelLoaders();
      const calls: { bytes: number; basePath: string; hasSignal: boolean }[] = [];
      loaders.register(
        'stl',
        async (data, context) => {
          calls.push({ bytes: data.byteLength, basePath: context.basePath, hasSignal: context.signal instanceof AbortSignal });
          return boxMesh('Printed', [0, 0, 0], [10, 10, 10]);
        },
        { unitCm: 0.1 },
      );
      const fake = createFakeFetch({ 'https://files.test/print/part.STL': { data: new ArrayBuffer(12) } });
      const { core, events } = started({ loaders, fetch: fake.fetch });
      core.setModel('https://files.test/print/part.STL');
      await waitFor(() => events.loadComplete.length === 1);
      expect(calls).toEqual([{ bytes: 12, basePath: 'https://files.test/print/', hasSignal: true }]);
      expect(core.partKeys).toEqual(['Printed']);
      expect(core.state.unitCm).toBe(0.1);
    });
  });

  // ---------------------------------------------------------------------------------------------
  describe('clearing the model', () => {
    it('VW-99 an empty source with nothing loaded does nothing', () => {
      const { core, events, rig } = started();
      const before = events.stateChange.length;
      core.setModel(null);
      core.setModel(undefined);
      expect(events.stateChange.length).toBe(before);
      expect(rig.calls).not.toContain('invalidateContact');
    });

    it('VW-99 VW-100 VW-101 clearing releases the model in order and leaves camera, target and grid alone (scenario 7)', () => {
      const { core, events, rig, pipeline, frames } = started();
      const model = scenarioModel();
      const geometry = disposeCount((model.children[0] as Mesh).geometry);
      core.setModel(model);
      frames.step();
      core.controls!.target.set(1, 2, 3);
      core.camera!.position.set(4, 5, 6);
      core.controls!.update();
      frames.step();
      const camera = core.camera!.position.clone();
      const grid = gridOf(core.scene!);
      const gridY = grid.position.y;
      const draws = pipeline.draws.length;

      let releasedAtNotice = -1;
      let hasModelAtNotice: boolean | null = null;
      rig.invalidateContactShadows = () => {
        releasedAtNotice = geometry.count;
        hasModelAtNotice = core.state.hasModel;
      };
      const changesBefore = events.stateChange.length;
      core.setModel(null);

      expect(model.parent).toBeNull();
      expect(core.model).toBeNull();
      expect(core.partKeys).toEqual([]);
      expect(geometry.count).toBe(1);
      expect(releasedAtNotice).toBe(1);
      expect(hasModelAtNotice as boolean | null).toBeTrue();
      expect(core.state).toEqual(jasmine.objectContaining({ hasModel: false, loading: false, progress: 0 }));
      // The three states change together, in one step.
      expect(events.stateChange.length).toBe(changesBefore + 1);

      expect(core.camera!.position.equals(camera)).toBeTrue();
      expect(core.controls!.target.toArray()).toEqual([1, 2, 3]);
      expect(grid.position.y).toBe(gridY);
      expect(grid.visible).toBeTrue();

      frames.step();
      expect(pipeline.draws.length).toBe(draws + 1);
      expect(pipeline.shadowUpdateAtDraw[pipeline.shadowUpdateAtDraw.length - 1]).toBeTrue();
    });
  });

  // ---------------------------------------------------------------------------------------------
  describe('grid', () => {
    it('VW-200 VW-201 VW-202 VW-204 the grid is a 20 by 20 helper at y = -1, shown by default', () => {
      const { core } = started();
      const grid = gridOf(core.scene!);
      expect(grid.position.toArray()).toEqual([0, -1, 0]);
      expect(grid.visible).toBeTrue();
      expect(core.state.gridVisible).toBeTrue();

      const positions = grid.geometry.getAttribute('position');
      const colors = grid.geometry.getAttribute('color');
      // 21 lines each way, two vertices per line.
      expect(positions.count).toBe(84);
      grid.geometry.computeBoundingBox();
      expect(grid.geometry.boundingBox!.min.toArray()).toEqual([-10, 0, -10]);
      expect(grid.geometry.boundingBox!.max.toArray()).toEqual([10, 0, 10]);

      const axis = new Color(0x888888);
      const line = new Color(0x444444);
      for (let index = 0; index < positions.count; index += 2) {
        const onAxis =
          (positions.getX(index) === 0 && positions.getX(index + 1) === 0) ||
          (positions.getZ(index) === 0 && positions.getZ(index + 1) === 0);
        expect(colors.getX(index)).toBeCloseTo((onAxis ? axis : line).r, 6);
      }
    });

    it('VW-204 the grid can start hidden', () => {
      const { core } = started({ config: { gridShownInitially: false } });
      expect(gridOf(core.scene!).visible).toBeFalse();
      expect(core.state.gridVisible).toBeFalse();
    });

    it('VW-205 toggling the grid flips it, publishes the state and redraws', () => {
      const { core, frames, pipeline, events } = started();
      frames.step();
      core.toggleGrid();
      expect(gridOf(core.scene!).visible).toBeFalse();
      expect(core.state.gridVisible).toBeFalse();
      expect(events.stateChange[events.stateChange.length - 1]!.gridVisible).toBeFalse();
      frames.step();
      expect(pipeline.draws.length).toBe(2);
      core.toggleGrid();
      expect(gridOf(core.scene!).visible).toBeTrue();
      expect(core.state.gridVisible).toBeTrue();
    });
  });

  // ---------------------------------------------------------------------------------------------
  describe('container size', () => {
    it('VW-239 follows its container through a resize observer', async () => {
      const { core, container, pipeline } = started();
      container.style.width = '900px';
      await waitFor(() => pipeline.size?.[0] === 900);
      expect(core.camera!.aspect).toBeCloseTo(1.125, 12);
    });

    it('VW-240 VW-241 VW-242 resizes once for a real change and ignores the rest (scenario 26)', () => {
      const { core, container, renderer, pipeline, frames } = started();
      frames.step();
      const sizeCalls = (): number => pipeline.calls.filter((call) => call === 'setSize').length;
      expect(sizeCalls()).toBe(1);

      container.style.width = '900px';
      core.syncSize();
      expect(core.camera!.aspect).toBeCloseTo(1.125, 12);
      expect(renderer.getSize(new Vector3() as never)).toEqual(jasmine.objectContaining({ x: 900, y: 800 }));
      expect(pipeline.size).toEqual([900, 800]);
      expect(sizeCalls()).toBe(2);
      frames.step();
      expect(pipeline.draws.length).toBe(2);

      core.syncSize();
      container.style.display = 'none';
      core.syncSize();
      frames.step(2);
      expect(sizeCalls()).toBe(2);
      expect(pipeline.draws.length).toBe(2);
      expect(core.camera!.aspect).toBeCloseTo(1.125, 12);
    });

    it('VW-243 a horizontal sensor fit recomputes the field of view on every resize', () => {
      const { core, container } = started();
      core.updateCameraSettings({ fitAxis: 'horizontal' });
      const wide = core.camera!.fov;
      const projection = core.camera!.projectionMatrix.clone();
      container.style.width = '600px';
      core.syncSize();
      expect(core.camera!.fov).toBeCloseTo(verticalFovDeg(core.state.cameraSettings, 0.75), 12);
      expect(core.camera!.fov).toBeGreaterThan(wide);
      expect(core.camera!.projectionMatrix.equals(projection)).toBeFalse();
    });
  });

  // ---------------------------------------------------------------------------------------------
  describe('tab visibility', () => {
    it('VW-244 VW-245 VW-246 VW-247 a hidden tab stops the loop; showing it redraws with a single loop (scenario 27)', () => {
      const { frames, pipeline } = started();
      frames.step();
      window.dispatchEvent(new Event('blur'));
      expect(frames.pending).toBe(1);

      setTabVisibility('hidden');
      expect(frames.pending).toBe(0);
      frames.step(5);
      expect(pipeline.draws.length).toBe(1);

      setTabVisibility('visible');
      setTabVisibility('visible');
      expect(frames.pending).toBe(1);
      frames.step();
      expect(pipeline.draws.length).toBe(2);
      expect(frames.pending).toBe(1);
    });
  });

  // ---------------------------------------------------------------------------------------------
  describe('lifecycle', () => {
    it('VW-07 the host can set loading and progress directly', () => {
      const { core } = started();
      core.setLoading(true, 42.4);
      expect(core.state).toEqual(jasmine.objectContaining({ loading: true, progress: 42 }));
      core.setLoading(true, 250);
      expect(core.state.progress).toBe(100);
      core.setLoading(false);
      expect(core.state).toEqual(jasmine.objectContaining({ loading: false, progress: 100 }));
    });

    it('VW-340 VW-341 VW-342 VW-347 VW-350 VW-352 releases everything in order (scenario 34)', () => {
      const order: string[] = [];
      let modelInSceneAtUnload = false;
      const harness = started({
        materialEngine: {
          sceneWillUnload: () => {
            modelInSceneAtUnload = model.parent === harness.core.scene;
            order.push('engine');
          },
        },
      });
      const { core, container, renderer, frames, pipeline, rig } = harness;
      const model = scenarioModel();
      core.setModel(model);
      (model.children[0] as Mesh).geometry.addEventListener('dispose', () => order.push('model'));
      const scene = core.scene!;
      const grid = gridOf(scene);
      grid.geometry.addEventListener('dispose', () => order.push('grid geometry'));
      grid.material.addEventListener('dispose', () => order.push('grid material'));
      const controls = core.controls!;
      const disposeControls = controls.dispose.bind(controls);
      spyOn(controls, 'dispose').and.callFake(() => {
        order.push('controls');
        disposeControls();
      });
      pipeline.dispose = () => order.push('pipeline');
      rig.dispose = () => order.push('rig');
      const canvasAttached: boolean[] = [];
      spyOn(renderer, 'forceContextLoss').and.callFake(() => {
        canvasAttached.push(renderer.domElement.parentElement === container);
        order.push('context');
      });
      spyOn(renderer, 'dispose').and.callFake(() => {
        canvasAttached.push(renderer.domElement.parentElement === container);
        order.push('renderer');
      });

      core.dispose();
      expect(order).toEqual([
        'engine',
        'model',
        'controls',
        'pipeline',
        'rig',
        'context',
        'renderer',
        'grid geometry',
        'grid material',
      ]);
      expect(modelInSceneAtUnload).toBeTrue();
      expect(canvasAttached).toEqual([true, false]);
      expect(container.querySelector('canvas')).toBeNull();
      expect(frames.pending).toBe(0);
      expect(scene.children.length).toBe(0);
      expect(core.scene).toBeNull();
      expect(() => core.dispose()).not.toThrow();
      expect(order.length).toBe(9);
    });

    it('VW-351 removes the listeners it registered, by the same references', () => {
      const add = spyOn(document, 'addEventListener').and.callThrough();
      const remove = spyOn(document, 'removeEventListener').and.callThrough();
      const { core, frames } = started();
      const registered = add.calls.all().find((call) => call.args[0] === 'visibilitychange')!.args[1];
      const controls = core.controls!;
      const listeners = (controls as unknown as { _listeners: Record<string, unknown[]> })._listeners;
      expect([listeners['start']!.length, listeners['change']!.length, listeners['end']!.length]).toEqual([1, 1, 1]);

      core.dispose();
      expect(remove.calls.all().some((call) => call.args[0] === 'visibilitychange' && call.args[1] === registered)).toBeTrue();
      expect([listeners['start']!.length, listeners['change']!.length, listeners['end']!.length]).toEqual([0, 0, 0]);
      setTabVisibility('visible');
      expect(frames.pending).toBe(0);
    });

    it('VW-339 nothing happens to a destroyed viewer', () => {
      const { core, events } = started();
      core.dispose();
      core.setModel(scenarioModel());
      core.init();
      expect(core.model).toBeNull();
      expect(core.isInitialized).toBeTrue();
      expect(events.loadComplete.length).toBe(0);
    });
  });
});
