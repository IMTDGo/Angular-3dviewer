import { Group } from 'three';
import {
  acquireModelBytes,
  isAbortError,
  isObject3D,
  ModelLoadError,
  progressPercent,
  toModelDescriptor,
  type DownloadProgress,
} from './model-source';
import { createFakeFetch } from './test-kit.spec';

const data = (length: number): ArrayBuffer => new Uint8Array(length).fill(7).buffer as ArrayBuffer;
const noProgress = (): void => {};

describe('model source', () => {
  it('VW-365 accepts a URL, a file, a buffer or a three.js object, bare or in a descriptor', () => {
    const group = new Group();
    const file = new File(['x'], 'a.glb');
    const buffer = new ArrayBuffer(4);
    for (const input of ['a.glb', file, buffer, new Uint8Array(buffer), group]) {
      expect(toModelDescriptor(input)).toEqual({ src: input });
    }
    const descriptor = { src: buffer, format: 'glb', fileName: 'a.glb', unitCm: 100, parts: { Sole: { groupKey: 'g' } } };
    expect(toModelDescriptor(descriptor)).toBe(descriptor);
    expect(isObject3D(group)).toBeTrue();
    expect(isObject3D({ src: group })).toBeFalse();
  });

  it('VW-365 reads files and buffers without a base path, keeping the file name for format detection', async () => {
    const signal = new AbortController().signal;
    const fromFile = await acquireModelBytes({ src: new File([new Uint8Array([1, 2, 3])], 'shoe.FBX') }, signal, noProgress);
    expect(fromFile.name).toBe('shoe.FBX');
    expect(fromFile.basePath).toBe('');
    expect(new Uint8Array(fromFile.data)).toEqual(new Uint8Array([1, 2, 3]));
    const fromBlob = await acquireModelBytes({ src: new Blob([new Uint8Array([4])]) }, signal, noProgress);
    expect(fromBlob.name).toBeNull();
    const buffer = data(8);
    expect((await acquireModelBytes({ src: buffer }, signal, noProgress)).data).toBe(buffer);
    const view = new Uint8Array(data(8), 2, 4);
    const fromView = await acquireModelBytes({ src: view, fileName: 'x.obj' }, signal, noProgress);
    expect(fromView.data.byteLength).toBe(4);
    expect(fromView.name).toBe('x.obj');
  });

  it('VW-368 downloads a URL itself and reports progress while it arrives', async () => {
    const fake = createFakeFetch({ 'https://cdn.example/m/shoe.glb?v=2': { data: data(100), chunks: [25, 25, 50] } });
    const progress: DownloadProgress[] = [];
    const result = await acquireModelBytes(
      { src: 'https://cdn.example/m/shoe.glb?v=2' },
      new AbortController().signal,
      (step) => progress.push(step),
      fake.fetch,
    );
    expect(fake.requests).toEqual(['https://cdn.example/m/shoe.glb?v=2']);
    expect(result.data.byteLength).toBe(100);
    expect(result.name).toBe('https://cdn.example/m/shoe.glb?v=2');
    expect(result.basePath).toBe('https://cdn.example/m/');
    expect(progress).toEqual([
      { loaded: 25, total: 100 },
      { loaded: 50, total: 100 },
      { loaded: 100, total: 100 },
    ]);
  });

  it('VW-368 an aborted download rejects with an abort, not with a load error', async () => {
    const fake = createFakeFetch({ 'slow.glb': { data: data(10), hold: true } });
    const controller = new AbortController();
    const pending = acquireModelBytes({ src: 'slow.glb' }, controller.signal, noProgress, fake.fetch);
    controller.abort();
    const error = await pending.catch((caught: unknown) => caught);
    expect(isAbortError(error)).toBeTrue();
    expect(error instanceof ModelLoadError).toBeFalse();
    expect(fake.aborted).toEqual(['slow.glb']);
  });

  it('VW-369 a failed download is reported with its kind and the original error', async () => {
    const fake = createFakeFetch({ 'gone.glb': { status: 404 } });
    for (const url of ['gone.glb', 'unreachable.glb']) {
      const error = await acquireModelBytes({ src: url }, new AbortController().signal, noProgress, fake.fetch).catch(
        (caught: unknown) => caught,
      );
      expect(error).toBeInstanceOf(ModelLoadError);
      expect((error as ModelLoadError).kind).toBe('download');
      expect((error as ModelLoadError).originalError).toBeInstanceOf(Error);
    }
  });

  it('VW-77 progress is a rounded percentage, and unknown when the total is unknown', () => {
    expect(progressPercent({ loaded: 50, total: 100 })).toBe(50);
    expect(progressPercent({ loaded: 1, total: 3 })).toBe(33);
    expect(progressPercent({ loaded: 2, total: 3 })).toBe(67);
    expect(progressPercent({ loaded: 150, total: 100 })).toBe(100);
    expect(progressPercent({ loaded: 50, total: null })).toBeNull();
    expect(progressPercent({ loaded: 50, total: 0 })).toBeNull();
  });

  it('VW-77 a download without a content length reports an unknown total', async () => {
    const fake = createFakeFetch({ 'a.glb': { data: data(10), noLength: true } });
    const progress: DownloadProgress[] = [];
    await acquireModelBytes({ src: 'a.glb' }, new AbortController().signal, (step) => progress.push(step), fake.fetch);
    expect(progress).toEqual([{ loaded: 10, total: null }]);
  });
});
