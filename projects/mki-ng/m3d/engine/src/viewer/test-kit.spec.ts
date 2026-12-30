/* Shared helpers for the viewer tests. This file holds no tests of its own. */
import {
  BoxGeometry,
  CanvasTexture,
  Group,
  Mesh,
  MeshStandardMaterial,
  Scene,
  Vector2,
  type Object3D,
  type PerspectiveCamera,
} from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { OBJExporter } from 'three/addons/exporters/OBJExporter.js';
import type { CameraSettings } from './camera-math';
import type { LightRig, RenderPipeline, ViewerRenderer } from './collaborators';
import { INITIAL_MODEL_METRICS, measureModel, type ModelMetrics } from './model-measure';
import { ViewerCore, type ViewerCoreOptions, type ViewerEventMap } from './viewer-core';

export interface FakeRenderer extends ViewerRenderer {
  renders: number;
  disposed: boolean;
  contextLost: boolean;
  pixelRatios: number[];
}

/** A renderer that draws nothing, for tests that must not depend on WebGL. */
export function createFakeRenderer(): FakeRenderer {
  let width = 0;
  let height = 0;
  let ratio = 1;
  const fake = {
    domElement: document.createElement('canvas'),
    shadowMap: { enabled: false, type: -1, autoUpdate: true, needsUpdate: false },
    capabilities: { getMaxAnisotropy: () => 16 },
    outputColorSpace: '',
    renders: 0,
    disposed: false,
    contextLost: false,
    pixelRatios: [] as number[],
    setSize(w: number, h: number) {
      width = w;
      height = h;
    },
    getSize(target: Vector2) {
      return target.set(width, height);
    },
    setPixelRatio(value: number) {
      ratio = value;
      fake.pixelRatios.push(value);
    },
    getPixelRatio: () => ratio,
    render() {
      fake.renders++;
    },
    forceContextLoss() {
      fake.contextLost = true;
    },
    dispose() {
      fake.disposed = true;
    },
  };
  return fake as unknown as FakeRenderer;
}

/** Animation frames that only run when a test says so. */
export class FrameQueue {
  private next = 1;
  private readonly callbacks = new Map<number, () => void>();
  requested = 0;

  readonly request = (callback: () => void): number => {
    this.requested++;
    this.callbacks.set(this.next, callback);
    return this.next++;
  };

  readonly cancel = (handle: number): void => {
    this.callbacks.delete(handle);
  };

  get pending(): number {
    return this.callbacks.size;
  }

  /** Runs the frames that are queued now, `count` times over. */
  step(count = 1): void {
    for (let i = 0; i < count; i++) {
      const batch = [...this.callbacks.entries()];
      this.callbacks.clear();
      for (const [, callback] of batch) callback();
    }
  }
}

/** A render pipeline that records what the viewer asks of it. */
export class RecordingPipeline implements RenderPipeline {
  accumulationEnabled = false;
  idleDelayMs = 180;
  converged = false;
  shadowSoftness = 0;
  readonly calls: string[] = [];
  focusDepths: number[] = [];
  modelRadius: number | null = null;
  cameraSettings: Readonly<CameraSettings> | null = null;
  size: [number, number] | null = null;
  disposed = false;
  private renderer: ViewerRenderer | null = null;
  shadowUpdateAtDraw: boolean[] = [];

  init(renderer: ViewerRenderer, _scene: Scene, _camera: PerspectiveCamera): void {
    this.renderer = renderer;
    renderer.setPixelRatio(1);
    this.calls.push('init');
  }
  setSize(width: number, height: number): void {
    this.size = [width, height];
    this.calls.push('setSize');
  }
  resetAccumulation(): void {
    this.calls.push('resetAccumulation');
  }
  setFocusDepth(depth: number): void {
    this.focusDepths.push(depth);
  }
  setModelRadius(radius: number): void {
    this.modelRadius = radius;
  }
  setCameraSettings(settings: Readonly<CameraSettings>): void {
    this.cameraSettings = settings;
    this.calls.push('setCameraSettings');
  }
  private draw(kind: string): void {
    this.shadowUpdateAtDraw.push(this.renderer?.shadowMap.needsUpdate === true);
    if (this.renderer) this.renderer.shadowMap.needsUpdate = false;
    this.calls.push(kind);
  }
  renderInteractive(): void {
    this.draw('interactive');
  }
  renderAccumulationSample(): void {
    this.draw('sample');
  }
  replayFrozen(): void {
    this.calls.push('replay');
  }
  dispose(): void {
    this.disposed = true;
  }
  /** Draw calls only, in order. */
  get draws(): string[] {
    return this.calls.filter((call) => call === 'interactive' || call === 'sample' || call === 'replay');
  }
}

export class RecordingRig implements LightRig {
  readonly calls: string[] = [];
  metrics: ModelMetrics = INITIAL_MODEL_METRICS;
  hiddenAtPrepare: readonly Object3D[] = [];
  attach(): void {
    this.calls.push('attach');
  }
  alignToModel(root: Object3D): ModelMetrics {
    this.calls.push('align');
    return (this.metrics = measureModel(root, this.metrics));
  }
  beginAccumulation(): void {
    this.calls.push('begin');
  }
  endAccumulation(): void {
    this.calls.push('end');
  }
  resetJitter(): void {
    this.calls.push('resetJitter');
  }
  invalidateContactShadows(): void {
    this.calls.push('invalidateContact');
  }
  prepareFrame(hidden: readonly Object3D[]): void {
    this.hiddenAtPrepare = hidden;
    this.calls.push('prepare');
  }
  dispose(): void {
    this.calls.push('dispose');
  }
}

export interface Harness {
  core: ViewerCore;
  container: HTMLElement;
  renderer: FakeRenderer;
  frames: FrameQueue;
  pipeline: RecordingPipeline;
  rig: RecordingRig;
  clock: { now: number };
  events: { [K in keyof ViewerEventMap]: ViewerEventMap[K][] };
}

const containers: HTMLElement[] = [];
const cores: ViewerCore[] = [];

export function createContainer(width = 1200, height = 800): HTMLElement {
  const container = document.createElement('div');
  container.style.cssText = `position:absolute;left:0;top:0;width:${width}px;height:${height}px;`;
  document.body.appendChild(container);
  containers.push(container);
  return container;
}

/** A viewer wired to fakes. Call `disposeHarnesses` after each test. */
export function createHarness(options: ViewerCoreOptions = {}, size: [number, number] = [1200, 800]): Harness {
  const container = createContainer(size[0], size[1]);
  const renderer = createFakeRenderer();
  const frames = new FrameQueue();
  const pipeline = new RecordingPipeline();
  const rig = new RecordingRig();
  const clock = { now: 1000 };
  const core = new ViewerCore(container, {
    createRenderer: () => renderer,
    requestFrame: frames.request,
    cancelFrame: frames.cancel,
    now: () => clock.now,
    pipeline,
    lightRig: rig,
    ...options,
  });
  cores.push(core);
  const events: Harness['events'] = { stateChange: [], loadProgress: [], loadComplete: [], loadError: [] };
  core.on('stateChange', (state) => events.stateChange.push(state));
  core.on('loadProgress', (progress) => events.loadProgress.push(progress));
  core.on('loadComplete', (info) => events.loadComplete.push(info));
  core.on('loadError', (error) => events.loadError.push(error));
  return { core, container, renderer, frames, pipeline, rig, clock, events };
}

export function disposeHarnesses(): void {
  for (const core of cores.splice(0)) core.dispose();
  for (const container of containers.splice(0)) container.remove();
}

/** Resolves once `predicate` holds; fails the test after `timeoutMs`. */
export async function waitFor(predicate: () => boolean, timeoutMs = 3000): Promise<void> {
  const start = performance.now();
  while (!predicate()) {
    if (performance.now() - start > timeoutMs) throw new Error('waitFor: condition not met in time');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

export function tick(ms = 0): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ------------------------------------------------------------------------------------------------
// Model files built in code

/** A box mesh spanning the given corners. */
export function boxMesh(
  name: string,
  min: [number, number, number],
  max: [number, number, number],
  material = new MeshStandardMaterial({ color: 0x808080 }),
): Mesh {
  const size = [max[0] - min[0], max[1] - min[1], max[2] - min[2]] as const;
  const mesh = new Mesh(new BoxGeometry(size[0], size[1], size[2]), material);
  mesh.name = name;
  mesh.position.set((min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2);
  return mesh;
}

/** The model of the normalization scenarios: bounds (-0.2, 0, -0.2) to (0.2, 0.2, 0.2). */
export function scenarioModel(): Group {
  const group = new Group();
  group.add(boxMesh('Block', [-0.2, 0, -0.2], [0.2, 0.2, 0.2]));
  return group;
}

export async function exportGlb(object: Object3D): Promise<ArrayBuffer> {
  const scene = new Scene();
  scene.add(object);
  return (await new GLTFExporter().parseAsync(scene, { binary: true })) as ArrayBuffer;
}

export async function exportGltfJson(object: Object3D): Promise<ArrayBuffer> {
  const scene = new Scene();
  scene.add(object);
  const json = await new GLTFExporter().parseAsync(scene, { binary: false });
  return new TextEncoder().encode(JSON.stringify(json)).buffer as ArrayBuffer;
}

export function exportObj(object: Object3D): ArrayBuffer {
  object.updateMatrixWorld(true);
  return new TextEncoder().encode(new OBJExporter().parse(object)).buffer as ArrayBuffer;
}

/** A 2x2 texture that needs no image file. */
export function tinyTexture(): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 2;
  const context = canvas.getContext('2d');
  if (context) {
    context.fillStyle = '#ff8800';
    context.fillRect(0, 0, 2, 2);
  }
  return new CanvasTexture(canvas);
}

/** A minimal text FBX: one triangle named "Tri" with a red Phong material. */
export const ASCII_FBX = [
  '; FBX 7.4.0 project file',
  'FBXHeaderExtension:  {',
  '\tFBXHeaderVersion: 1003',
  '\tFBXVersion: 7400',
  '}',
  'GlobalSettings:  {',
  '\tVersion: 1000',
  '\tProperties70:  {',
  '\t\tP: "UpAxis", "int", "Integer", "",1',
  '\t\tP: "UnitScaleFactor", "double", "Number", "",1',
  '\t}',
  '}',
  'Objects:  {',
  '\tGeometry: 1000, "Geometry::Tri", "Mesh" {',
  '\t\tVertices: *9 {',
  '\t\t\ta: 0,0,0,1,0,0,0,1,0',
  '\t\t} ',
  '\t\tPolygonVertexIndex: *3 {',
  '\t\t\ta: 0,1,-3',
  '\t\t} ',
  '\t\tGeometryVersion: 124',
  '\t\tLayerElementNormal: 0 {',
  '\t\t\tVersion: 101',
  '\t\t\tName: ""',
  '\t\t\tMappingInformationType: "ByPolygonVertex"',
  '\t\t\tReferenceInformationType: "Direct"',
  '\t\t\tNormals: *9 {',
  '\t\t\t\ta: 0,0,1,0,0,1,0,0,1',
  '\t\t\t} ',
  '\t\t}',
  '\t\tLayer: 0 {',
  '\t\t\tVersion: 100',
  '\t\t\tLayerElement:  {',
  '\t\t\t\tType: "LayerElementNormal"',
  '\t\t\t\tTypedIndex: 0',
  '\t\t\t}',
  '\t\t}',
  '\t}',
  '\tModel: 2000, "Model::Tri", "Mesh" {',
  '\t\tVersion: 232',
  '\t\tProperties70:  {',
  '\t\t\tP: "Lcl Translation", "Lcl Translation", "", "A",0,0,0',
  '\t\t}',
  '\t\tShading: T',
  '\t\tCulling: "CullingOff"',
  '\t}',
  '\tMaterial: 3000, "Material::Red", "" {',
  '\t\tVersion: 102',
  '\t\tShadingModel: "phong"',
  '\t\tProperties70:  {',
  '\t\t\tP: "DiffuseColor", "Color", "", "A",1,0,0',
  '\t\t}',
  '\t}',
  '}',
  'Connections:  {',
  '\tC: "OO",2000,0',
  '\tC: "OO",1000,2000',
  '\tC: "OO",3000,2000',
  '}',
  '',
].join('\n');

export function fbxBytes(): ArrayBuffer {
  return new TextEncoder().encode(ASCII_FBX).buffer as ArrayBuffer;
}

// ------------------------------------------------------------------------------------------------
// Downloads

export interface FakeFetch {
  fetch: typeof fetch;
  /** URLs requested, in order. */
  requests: string[];
  aborted: string[];
  /** Completes a download that was registered as held. */
  release(url: string): void;
}

export interface FakeFile {
  data?: ArrayBuffer;
  status?: number;
  /** Chunk sizes to deliver the body in; one chunk when absent. */
  chunks?: number[];
  /** Leave out the content length. */
  noLength?: boolean;
  /** Keep the request pending until `release(url)`. */
  hold?: boolean;
}

/** A `fetch` that serves the given files and honors abort signals. */
export function createFakeFetch(files: Record<string, FakeFile>): FakeFetch {
  const held = new Map<string, () => void>();
  const result: FakeFetch = {
    requests: [],
    aborted: [],
    release: (url) => held.get(url)?.(),
    fetch: ((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const file = files[url];
      const signal = init?.signal ?? undefined;
      result.requests.push(url);
      return new Promise<Response>((resolve, reject) => {
        const respond = (): void => {
          if (!file) return reject(new TypeError('Failed to fetch'));
          const data = new Uint8Array(file.data ?? new ArrayBuffer(0));
          const sizes = file.chunks ?? [data.byteLength];
          let offset = 0;
          const body = new ReadableStream<Uint8Array>({
            pull(controller) {
              const size = sizes.shift();
              if (size === undefined || offset >= data.byteLength) return controller.close();
              controller.enqueue(data.slice(offset, offset + size));
              offset += size;
            },
          });
          const headers: Record<string, string> = file.noLength ? {} : { 'content-length': String(data.byteLength) };
          resolve(new Response(body, { status: file.status ?? 200, headers }));
        };
        signal?.addEventListener('abort', () => {
          result.aborted.push(url);
          reject(new DOMException('The operation was aborted.', 'AbortError'));
        });
        if (file?.hold) held.set(url, respond);
        else respond();
      });
    }) as typeof fetch,
  };
  return result;
}
