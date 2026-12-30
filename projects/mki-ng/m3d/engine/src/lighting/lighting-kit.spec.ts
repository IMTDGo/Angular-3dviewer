import { BoxGeometry, Group, Mesh, MeshStandardMaterial, Scene, WebGLRenderer } from 'three';
import type { HdrImageData } from './environment-manager';

const renderers: WebGLRenderer[] = [];

/**
 * A real renderer on a small canvas, or `null` after marking the test pending when the browser
 * has no WebGL. Call `disposeRenderers` after each test: browsers allow only a few contexts.
 */
export function createGl(width = 64, height = 64): WebGLRenderer | null {
  let renderer: WebGLRenderer;
  try {
    renderer = new WebGLRenderer({ antialias: false, stencil: false });
  } catch {
    pending('WebGL is not available in this browser');
    return null;
  }
  renderer.setPixelRatio(1);
  renderer.setSize(width, height, false);
  renderers.push(renderer);
  return renderer;
}

export function disposeRenderers(): void {
  for (const renderer of renderers.splice(0)) {
    renderer.forceContextLoss();
    renderer.dispose();
  }
}

/** One pixel of the canvas, `[r, g, b, a]`, with `(0, 0)` at the bottom left. */
export function readCanvasPixel(renderer: WebGLRenderer, x: number, y: number): number[] {
  const gl = renderer.getContext();
  const data = new Uint8Array(4);
  gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, data);
  return [...data];
}

/** A box of the given size centered on `center`, with a standard material. */
export function modelBox(size: [number, number, number], center: [number, number, number], name = 'Box'): Group {
  const mesh = new Mesh(new BoxGeometry(...size), new MeshStandardMaterial({ color: 0x808080 }));
  mesh.name = name;
  mesh.position.set(...center);
  const group = new Group();
  group.add(mesh);
  return group;
}

/** A box whose bounding sphere has radius 2 around (0, 1, 0) and whose lowest point is y = -0.5. */
export function scenarioBox(): Group {
  const height = 3;
  const half = Math.sqrt((4 - (height / 2) ** 2) / 2);
  return modelBox([2 * half, height, 2 * half], [0, 1, 0]);
}

export function sceneWith(...objects: Group[]): Scene {
  const scene = new Scene();
  scene.add(...objects);
  return scene;
}

/** A float as a half-float bit pattern; enough for the constant images used in tests. */
export function toHalf(value: number): number {
  const floatView = new Float32Array(1);
  const intView = new Uint32Array(floatView.buffer);
  floatView[0] = value;
  const x = intView[0]!;
  const sign = (x >> 16) & 0x8000;
  const exponent = ((x >> 23) & 0xff) - 127 + 15;
  const mantissa = (x >> 13) & 0x3ff;
  if (exponent <= 0) return sign;
  if (exponent >= 31) return sign | 0x7c00;
  return sign | (exponent << 10) | mantissa;
}

/** A decoded image of one color, 8 by 4 pixels. */
export function flatHdrImage(r: number, g: number, b: number): HdrImageData {
  const width = 8;
  const height = 4;
  const data = new Uint16Array(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set([toHalf(r), toHalf(g), toHalf(b), toHalf(1)], i * 4);
  return { width, height, data };
}

/** The bytes of a tiny Radiance file: 4 by 2 pixels, stored flat, every pixel (1, 0.5, 0.25). */
export function tinyHdrFile(): ArrayBuffer {
  const header = '#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 2 +X 4\n';
  const bytes = new Uint8Array(header.length + 4 * 2 * 4);
  for (let i = 0; i < header.length; i++) bytes[i] = header.charCodeAt(i);
  // Mantissas 128, 64, 32 with exponent 129: value = mantissa / 256 * 2^(129 - 128).
  for (let i = 0; i < 8; i++) bytes.set([128, 64, 32, 129], header.length + i * 4);
  return bytes.buffer;
}

export interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T): void;
  reject(error: unknown): void;
}

export function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Lets pending promise callbacks run. */
export async function settle(rounds = 6): Promise<void> {
  for (let i = 0; i < rounds; i++) await Promise.resolve();
}

export interface StubRender {
  /** Name of the first child, or of the object itself, that was drawn. */
  subject: string;
  target: unknown;
  background: unknown;
  overrideMaterial: unknown;
  shadows: boolean;
  clearAlpha: number;
  hidden: string[];
}

/** A renderer that draws nothing and records what it was asked to do. */
export function createStubRenderer(watch: readonly { name: string; visible: boolean }[] = []) {
  let target: unknown = null;
  let clearAlpha = 1;
  const renders: StubRender[] = [];
  const renderer = {
    shadowMap: { enabled: true },
    autoClear: true,
    clears: 0,
    renders,
    getRenderTarget: () => target,
    setRenderTarget: (next: unknown) => {
      target = next;
    },
    getClearAlpha: () => clearAlpha,
    getClearColor: (color: { set(value: number): unknown }) => color.set(0x112233),
    setClearColor: (_color: unknown, alpha = 1) => {
      clearAlpha = alpha;
    },
    clear: () => {
      renderer.clears++;
    },
    render: (object: { name?: string; background?: unknown; overrideMaterial?: unknown; isScene?: boolean }) => {
      renders.push({
        subject: object.isScene ? 'scene' : (object.name ?? ''),
        target,
        background: object.background,
        overrideMaterial: object.overrideMaterial,
        shadows: renderer.shadowMap.enabled,
        clearAlpha,
        hidden: watch.filter((entry) => !entry.visible).map((entry) => entry.name),
      });
    },
  };
  return renderer;
}

export interface FakeFetch {
  fetch: typeof fetch;
  calls: string[];
  /** Completes the oldest waiting request for an address; `null` answers with HTTP 404. */
  answer(url: string, body?: ArrayBuffer | null): void;
}

/** A `fetch` whose requests wait until the test answers them. */
export function fakeFetch(): FakeFetch {
  const calls: string[] = [];
  const waiting = new Map<string, Deferred<Response>[]>();
  return {
    calls,
    fetch: ((input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      const entry = deferred<Response>();
      waiting.set(url, [...(waiting.get(url) ?? []), entry]);
      return entry.promise;
    }) as typeof fetch,
    answer(url, body = new ArrayBuffer(8)) {
      const entry = waiting.get(url)?.shift();
      if (!entry) throw new Error(`No request is waiting for ${url}`);
      entry.resolve(body === null ? new Response(null, { status: 404 }) : new Response(body));
    },
  };
}

/** Waits, a task at a time, until `done` holds. Fails the test after about a second. */
export async function waitFor(done: () => boolean, attempts = 200): Promise<void> {
  for (let i = 0; i < attempts && !done(); i++) await new Promise<void>((resolve) => setTimeout(resolve, 5));
  if (!done()) fail('The awaited condition never held');
}
