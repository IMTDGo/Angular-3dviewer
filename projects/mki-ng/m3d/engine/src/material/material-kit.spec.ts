import { BoxGeometry, Group, Mesh, MeshStandardMaterial, Texture, type Material } from 'three';
import {
  createBlankLayer,
  type ChannelSet,
  type MaterialLayer,
  type MaterialRecord,
  type PartAssignment,
} from '@mki-ng/m3d/data';
import { assignPartKeys, collectParts } from '../viewer/model-prepare';
import type { DiagnosticSink, MaterialDiagnostic } from './material-config';
import { MaterialEngine, type MaterialEngineOptions } from './material-engine';

/** Helpers shared by the material tests. This file holds no test of its own. */

export type Rgba = [number, number, number, number];

/** A canvas whose pixels come from a function. */
export function pixelCanvas(width: number, height: number, pixel: (x: number, y: number) => Rgba): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d') as CanvasRenderingContext2D;
  const data = context.createImageData(width, height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) data.data.set(pixel(x, y), (y * width + x) * 4);
  }
  context.putImageData(data, 0, 0);
  return canvas;
}

export function solidCanvas(r: number, g: number, b: number, a = 255, size = 4): HTMLCanvasElement {
  return pixelCanvas(size, size, () => [r, g, b, a]);
}

/** The pixels of a texture's image, row by row. */
export function texturePixels(texture: Texture): Uint8ClampedArray {
  const image = texture.image as HTMLCanvasElement;
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  const context = canvas.getContext('2d') as CanvasRenderingContext2D;
  context.drawImage(image, 0, 0);
  return context.getImageData(0, 0, image.width, image.height).data;
}

/** Lets pending promise work and timers of zero delay finish. */
export function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** Stands in for downloads: every URL gives a small canvas unless told otherwise. */
export class FakeLoader {
  readonly calls: string[] = [];
  readonly crossOrigins: string[] = [];
  /** Most downloads that were under way at one time. */
  peak = 0;
  private active = 0;
  private readonly images = new Map<string, HTMLCanvasElement>();
  private readonly failing = new Set<string>();
  private readonly gates = new Map<string, { promise: Promise<void>; open: () => void }>();

  image(url: string, canvas: HTMLCanvasElement): this {
    this.images.set(url, canvas);
    return this;
  }

  fail(url: string): this {
    this.failing.add(url);
    return this;
  }

  /** Makes downloads of a URL wait. Returns the function that lets them through. */
  hold(url: string): () => void {
    let open = (): void => {};
    const promise = new Promise<void>((resolve) => (open = resolve));
    this.gates.set(url, { promise, open });
    return () => {
      this.gates.delete(url);
      open();
    };
  }

  count(url: string): number {
    return this.calls.filter((call) => call === url).length;
  }

  readonly loadUrl = async (url: string, crossOrigin: string): Promise<Texture> => {
    this.calls.push(url);
    this.crossOrigins.push(crossOrigin);
    this.active += 1;
    this.peak = Math.max(this.peak, this.active);
    try {
      // A real download never finishes in the task that started it.
      await flush();
      await this.gates.get(url)?.promise;
      if (this.failing.has(url)) throw new Error(`Cannot load ${url}`);
      return new Texture(this.images.get(url) ?? solidCanvas(128, 128, 128));
    } finally {
      this.active -= 1;
    }
  };
}

/** Animation frames that only run when a test says so. */
export class ManualFrames {
  private queue: (() => void)[] = [];
  /** Frames run so far. */
  count = 0;

  readonly request = (callback: () => void): void => {
    this.queue.push(callback);
  };

  get waiting(): number {
    return this.queue.length;
  }

  /** Runs the callbacks waiting for the next frame, then lets what they started settle. */
  async step(): Promise<void> {
    const batch = this.queue.splice(0);
    if (batch.length > 0) this.count += 1;
    for (const callback of batch) callback();
    await flush();
  }

  /** Runs frames until none is asked for. */
  async drain(limit = 200): Promise<void> {
    for (let i = 0; i < limit && this.queue.length > 0; i++) await this.step();
  }
}

export interface Diagnostics {
  log: DiagnosticSink;
  entries: MaterialDiagnostic[];
  codes(): string[];
}

export function diagnostics(): Diagnostics {
  const entries: MaterialDiagnostic[] = [];
  return { log: (entry) => entries.push(entry), entries, codes: () => entries.map((entry) => entry.code) };
}

/** A record with one layer that has the given channels. */
export function baseRecord(channels: ChannelSet = {}, layer: Partial<MaterialLayer> = {}): MaterialRecord {
  return { version: 1, layers: [{ ...createBlankLayer('base'), ...layer, channels }] };
}

export function assign(partKey: string, record: MaterialRecord, extra: Partial<PartAssignment> = {}): PartAssignment {
  return { partKey, recordId: `record-${partKey}`, record, ...extra };
}

/** A model with one unit box per name, each with a gray standard material, keyed as the viewer would. */
export function partsModel(names: readonly string[], keyed = true): Group {
  const model = new Group();
  names.forEach((name, index) => {
    const mesh = new Mesh(new BoxGeometry(1, 1, 1), new MeshStandardMaterial({ color: 0x808080, roughness: 0.6 }));
    mesh.name = name;
    mesh.position.x = index * 2;
    model.add(mesh);
  });
  if (keyed) assignPartKeys(collectParts(model));
  return model;
}

export function materialOf(engine: MaterialEngine, partKey: string): Material {
  return engine.getPart(partKey)?.material as Material;
}

export interface EngineKit {
  engine: MaterialEngine;
  loader: FakeLoader;
  log: Diagnostics;
  /** Waits until nothing is loading any more. */
  idle(): Promise<void>;
}

/** An engine that downloads nothing and whose frames are timers of zero delay. */
export function createEngine(options: MaterialEngineOptions = {}): EngineKit {
  const loader = new FakeLoader();
  const log = diagnostics();
  const engine = new MaterialEngine({
    requestFrame: (callback) => void setTimeout(callback, 0),
    loadUrl: loader.loadUrl,
    log: log.log,
    ...options,
  });
  return {
    engine,
    loader,
    log,
    idle: async () => {
      await engine.whenIdle();
      await flush();
    },
  };
}
