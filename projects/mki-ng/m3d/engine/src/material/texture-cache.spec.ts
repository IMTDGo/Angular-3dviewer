import {
  LinearFilter,
  LinearMipmapLinearFilter,
  RGBAFormat,
  RepeatWrapping,
  Texture,
  UnsignedByteType,
} from 'three';
import { FakeLoader, diagnostics, flush, solidCanvas } from './material-kit.spec';
import { TEXTURE_SOURCE_FIELD, TextureCache, describeTextureRef, isEngineTextureRef, type TextureSource } from './texture-cache';

function blobOf(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob as Blob)));
}

describe('TextureCache', () => {
  let loader: FakeLoader;

  beforeEach(() => {
    loader = new FakeLoader();
  });

  it('MA-06 MA-07 turns every form of reference into a texture', async () => {
    const fromSource = solidCanvas(1, 2, 3);
    const source: TextureSource = { resolve: (ref) => (ref.key === 'leather' ? fromSource : 'https://cdn.test/by-key.png') };
    const cache = new TextureCache({ source, loadUrl: loader.loadUrl });
    const canvas = solidCanvas(9, 9, 9);
    const bitmap = await createImageBitmap(solidCanvas(200, 0, 0, 255, 8));
    const image = new Image();
    image.src = canvas.toDataURL();

    const viaUrl = await cache.acquire('https://cdn.test/a.png');
    const viaData = await cache.acquire('data:image/png;base64,AAAA');
    const viaKey = await cache.acquire({ key: 'leather' });
    const viaKeyUrl = await cache.acquire({ key: 'other' });
    const viaCanvas = await cache.acquire(canvas);
    const viaBitmap = await cache.acquire(bitmap);
    const viaImage = await cache.acquire(image);
    const viaFunction = await cache.acquire(() => Promise.resolve(canvas));
    const viaFunctionUrl = await cache.acquire(() => 'https://cdn.test/made.png');

    for (const texture of [viaUrl, viaData, viaKey, viaKeyUrl, viaCanvas, viaBitmap, viaImage, viaFunction, viaFunctionUrl]) {
      expect(texture).toBeInstanceOf(Texture);
      expect(texture.image).toBeTruthy();
    }
    expect(viaKey.image).toBe(fromSource);
    expect(viaCanvas.image).toBe(canvas);
    expect(viaImage.image).toBe(image);
    expect((viaBitmap.image as HTMLCanvasElement).width).toBe(8);
    expect(loader.calls).toEqual([
      'https://cdn.test/a.png',
      'data:image/png;base64,AAAA',
      'https://cdn.test/by-key.png',
      'https://cdn.test/made.png',
    ]);
    expect(cache.size).toBe(9);
  });

  it('MA-06 a reference with a key cannot be loaded without a texture source', async () => {
    const cache = new TextureCache({ loadUrl: loader.loadUrl });
    await expectAsync(cache.acquire({ key: 'leather' })).toBeRejectedWithError(/texture source/);
    expect(cache.size).toBe(0);
    expect(isEngineTextureRef({ key: 'leather' })).toBe(true);
    expect(isEngineTextureRef({ url: 'x' })).toBe(false);
    expect(isEngineTextureRef('')).toBe(false);
  });

  it('MA-08 loads URLs and files with the built-in loader and revokes the temporary URL of a file', async () => {
    const cache = new TextureCache();
    const canvas = solidCanvas(10, 200, 30, 255, 6);
    const revoke = spyOn(URL, 'revokeObjectURL').and.callThrough();
    const create = spyOn(URL, 'createObjectURL').and.callThrough();

    const fromData = await cache.acquire(canvas.toDataURL());
    expect((fromData.image as HTMLImageElement).naturalWidth).toBe(6);

    const fromBlob = await cache.acquire(await blobOf(canvas));
    expect((fromBlob.image as HTMLImageElement).naturalWidth).toBe(6);
    expect(create).toHaveBeenCalledTimes(1);
    expect(revoke).toHaveBeenCalledOnceWith(create.calls.first().returnValue);
    cache.clear();
  });

  it('MA-08 MA-413 a download that fails with the built-in loader is an error that says so', async () => {
    const cache = new TextureCache();
    let caught: unknown = null;
    await cache.acquire('data:image/png;base64,AAAA').catch((error: unknown) => (caught = error));
    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).message).toBe('The image could not be downloaded or decoded.');
    expect(cache.size).toBe(0);
  });

  it('MA-09 downloads with a cross-origin mode so pixels stay readable', async () => {
    const anonymous = new TextureCache({ loadUrl: loader.loadUrl });
    const credentials = new TextureCache({ loadUrl: loader.loadUrl, crossOrigin: 'use-credentials' });
    await anonymous.acquire('https://cdn.test/a.png');
    await credentials.acquire('https://cdn.test/a.png');
    expect(loader.crossOrigins).toEqual(['anonymous', 'use-credentials']);
  });

  it('MA-10 MA-176 passes a URL on unchanged and keys it by the whole string', async () => {
    const cache = new TextureCache({ loadUrl: loader.loadUrl });
    const signed = 'https://cdn.test/a.png?X-Signature=abc%2F123&Expires=99#frag';
    await cache.acquire(signed);
    await cache.acquire('https://cdn.test/a.png?X-Signature=zzz&Expires=100');
    expect(loader.calls[0]).toBe(signed);
    expect(cache.size).toBe(2);
    expect(cache.keyOf(signed)).toContain(signed);
  });

  it('MA-97 MA-100 sets wrapping, filtering and mipmaps on the shared texture and nothing else', async () => {
    const cache = new TextureCache({ loadUrl: loader.loadUrl });
    const texture = await cache.acquire('a.png');
    const untouched = new Texture();
    expect([texture.wrapS, texture.wrapT]).toEqual([RepeatWrapping, RepeatWrapping]);
    expect(texture.minFilter).toBe(LinearMipmapLinearFilter);
    expect(texture.magFilter).toBe(LinearFilter);
    expect(texture.generateMipmaps).toBe(true);
    expect(texture.flipY).toBe(untouched.flipY);
    expect(texture.premultiplyAlpha).toBe(untouched.premultiplyAlpha);
    expect(texture.format).toBe(RGBAFormat);
    expect(texture.type).toBe(UnsignedByteType);
  });

  it('MA-98 MA-99 uses anisotropy 1 until the renderer has reported its maximum', async () => {
    const cache = new TextureCache({ loadUrl: loader.loadUrl });
    const early = await cache.acquire('early.png');
    cache.setMaxAnisotropy(16);
    const late = await cache.acquire('late.png');
    expect(early.anisotropy).toBe(1);
    expect(late.anisotropy).toBe(16);

    const capped = new TextureCache({ loadUrl: loader.loadUrl, maxAnisotropy: 4 });
    expect(capped.anisotropy).toBe(1);
    capped.setMaxAnisotropy(16);
    expect(capped.anisotropy).toBe(4);
    capped.setMaxAnisotropy(2);
    expect(capped.anisotropy).toBe(2);
  });

  it('MA-105 MA-180 marks the shared texture with its key as plain text that survives cloning', async () => {
    const cache = new TextureCache({ loadUrl: loader.loadUrl });
    const canvas = solidCanvas(1, 1, 1);
    const texture = await cache.acquire(canvas);
    const key = cache.keyOf(canvas) as string;
    expect(texture.userData[TEXTURE_SOURCE_FIELD]).toBe(key);
    expect(JSON.parse(JSON.stringify(texture.userData))).toEqual(texture.userData);
    expect(texture.clone().userData[TEXTURE_SOURCE_FIELD]).toBe(key);
    expect(cache.refCount(key)).toBe(1);
  });

  it('MA-177 keys references by their key, by identity, or as the host says', async () => {
    const source: TextureSource = { resolve: () => solidCanvas(1, 1, 1) };
    const cache = new TextureCache({ source, loadUrl: loader.loadUrl });
    const first = solidCanvas(1, 1, 1);
    const second = solidCanvas(1, 1, 1);
    const resolver = (): HTMLCanvasElement => first;

    expect(cache.keyOf({ key: 'k1' })).toBe(cache.keyOf({ key: 'k1', label: 'again' }));
    expect(cache.keyOf({ key: 'k1' })).not.toBe(cache.keyOf({ key: 'k2' }));
    expect(cache.keyOf({ key: 'a.png' })).not.toBe(cache.keyOf('a.png'));
    expect(cache.keyOf(first)).toBe(cache.keyOf(first));
    expect(cache.keyOf(first)).not.toBe(cache.keyOf(second));
    expect(cache.keyOf(resolver)).toBe(cache.keyOf(resolver));
    expect(cache.keyOf(resolver)).not.toBe(cache.keyOf(first));
    expect(cache.keyOf(42)).toBeNull();
    expect(cache.keyOf(null)).toBeNull();

    const named = new TextureCache({ loadUrl: loader.loadUrl, textureKey: (ref) => (typeof ref === 'string' ? ref.split('?')[0] : null) });
    await named.acquire('a.png?v=1');
    await named.acquire('a.png?v=2');
    expect(named.size).toBe(1);
    expect(loader.calls).toEqual(['a.png?v=1']);
  });

  it('MA-178 MA-179 hands the same shared texture to every request and counts them', async () => {
    const cache = new TextureCache({ loadUrl: loader.loadUrl });
    const first = await cache.acquire('a.png');
    const second = await cache.acquire('a.png');
    const key = cache.keyOf('a.png') as string;
    expect(second).toBe(first);
    expect(cache.size).toBe(1);
    expect(cache.refCount(key)).toBe(2);
    expect(cache.peek(key)).toBe(first);
    expect(loader.count('a.png')).toBe(1);
  });

  it('MA-181 shares a download that is under way (scenario 47)', async () => {
    const cache = new TextureCache({ loadUrl: loader.loadUrl });
    const open = loader.hold('a.png');
    const requests = [cache.acquire('a.png'), cache.acquire('a.png'), cache.acquire('a.png')];
    await flush();
    expect(cache.size).toBe(0);
    open();
    const textures = await Promise.all(requests);
    expect(loader.count('a.png')).toBe(1);
    expect(textures[1]).toBe(textures[0]);
    expect(textures[2]).toBe(textures[0]);
    expect(cache.refCount(cache.keyOf('a.png') as string)).toBe(3);
  });

  it('MA-182 a request that continues after its entry was freed lists the same texture again', async () => {
    const cache = new TextureCache({ loadUrl: loader.loadUrl });
    const key = cache.keyOf('a.png') as string;
    const open = loader.hold('a.png');
    const request = cache.acquire('a.png');
    // Until the download waits at the gate.
    await flush();
    await flush();
    open();
    // The entry exists for a moment before the request counts itself; free it right then.
    let freed = false;
    for (let i = 0; i < 100 && !freed; i++) {
      await Promise.resolve();
      if (cache.has(key) && cache.refCount(key) === 0) {
        cache.release(key);
        freed = true;
      }
    }
    expect(freed).toBe(true);
    expect(cache.has(key)).toBe(false);
    const texture = await request;
    expect(cache.peek(key)).toBe(texture);
    expect(cache.refCount(key)).toBe(1);
  });

  it('MA-183 MA-184 does not remember a failed load and does not retry it (scenario 48)', async () => {
    const cache = new TextureCache({ loadUrl: loader.loadUrl });
    loader.fail('broken.png');
    const both = [cache.acquire('broken.png'), cache.acquire('broken.png')];
    await expectAsync(both[0] as Promise<Texture>).toBeRejectedWithError(/Cannot load/);
    await expectAsync(both[1] as Promise<Texture>).toBeRejectedWithError(/Cannot load/);
    expect(loader.count('broken.png')).toBe(1);
    expect(cache.size).toBe(0);
    await expectAsync(cache.acquire('broken.png')).toBeRejected();
    expect(loader.count('broken.png')).toBe(2);
    expect(cache.has(cache.keyOf('broken.png') as string)).toBe(false);
  });

  it('MA-185 counts one more user by hand, and warns for a key that is not cached (scenario 50)', async () => {
    const log = diagnostics();
    const cache = new TextureCache({ loadUrl: loader.loadUrl, log: log.log });
    expect(cache.retain('url:missing.png')).toBe(false);
    expect(log.codes()).toEqual(['texture-retain-missing']);
    expect(cache.size).toBe(0);

    await cache.acquire('a.png');
    const key = cache.keyOf('a.png') as string;
    expect(cache.retain(key)).toBe(true);
    expect(cache.refCount(key)).toBe(2);
  });

  it('MA-186 MA-187 frees the shared texture with its last user and ignores unknown keys (scenario 49)', async () => {
    const cache = new TextureCache({ loadUrl: loader.loadUrl });
    const texture = await cache.acquire('a.png');
    await cache.acquire('a.png');
    const key = cache.keyOf('a.png') as string;
    let disposed = 0;
    texture.addEventListener('dispose', () => (disposed += 1));

    cache.release(key);
    expect(cache.refCount(key)).toBe(1);
    expect(disposed).toBe(0);
    cache.release(key);
    expect(disposed).toBe(1);
    expect(cache.has(key)).toBe(false);
    expect(() => cache.release(key)).not.toThrow();
    expect(() => cache.release('never-seen')).not.toThrow();
    expect(disposed).toBe(1);
  });

  it('MA-188 MA-189 MA-190 reports its size and counts, keeps any number of entries, and can drop them all', async () => {
    const cache = new TextureCache({ loadUrl: loader.loadUrl });
    const textures = await Promise.all(Array.from({ length: 120 }, (_, i) => cache.acquire(`t${i}.png`)));
    let disposed = 0;
    for (const texture of textures) texture.addEventListener('dispose', () => (disposed += 1));
    expect(cache.size).toBe(120);
    expect(cache.refCount(cache.keyOf('t7.png') as string)).toBe(1);
    expect(cache.refCount('unknown')).toBe(0);
    cache.clear();
    expect(cache.size).toBe(0);
    expect(disposed).toBe(120);
  });

  it('MA-191 asks an expiring source once more before a load counts as failed', async () => {
    const answers = ['expired.png', 'fresh.png', 'expired.png', 'expired.png'];
    let asked = 0;
    loader.fail('expired.png');
    const expiring: TextureSource = { expires: true, resolve: () => answers[asked++] as string };
    const cache = new TextureCache({ source: expiring, loadUrl: loader.loadUrl });
    await expectAsync(cache.acquire({ key: 'signed' })).toBeResolved();
    expect(asked).toBe(2);
    expect(loader.calls).toEqual(['expired.png', 'fresh.png']);

    await expectAsync(cache.acquire({ key: 'gone' })).toBeRejected();
    expect(asked).toBe(4);

    let plainAsked = 0;
    const plain: TextureSource = { resolve: () => (plainAsked++, 'expired.png') };
    const other = new TextureCache({ source: plain, loadUrl: loader.loadUrl });
    await expectAsync(other.acquire({ key: 'signed' })).toBeRejected();
    expect(plainAsked).toBe(1);
  });

  it('MA-192 keeps one entry for a reference whose resolved URL changes', async () => {
    let asked = 0;
    const source: TextureSource = { expires: true, resolve: () => `https://cdn.test/a.png?token=${++asked}` };
    const cache = new TextureCache({ source, loadUrl: loader.loadUrl });
    const ref = { key: 'leather' };
    const first = await cache.acquire(ref);
    const second = await cache.acquire({ key: 'leather' });
    expect(second).toBe(first);
    expect(asked).toBe(1);
    expect(cache.keyOf(ref)).toBe('key:leather');
    expect(String(first.userData[TEXTURE_SOURCE_FIELD])).not.toContain('token');
  });

  it('MA-420 describes a reference in a few words for messages', () => {
    expect(describeTextureRef('https://cdn.test/a.png')).toBe('https://cdn.test/a.png');
    expect(describeTextureRef({ key: 'leather' })).toBe('key:leather');
    expect(describeTextureRef(solidCanvas(1, 1, 1))).toBe('[HTMLCanvasElement]');
    expect(describeTextureRef(() => 'a.png')).toBe('[function]');
    expect(describeTextureRef(`data:image/png;base64,${'A'.repeat(5000)}`).length).toBeLessThan(80);
    expect(describeTextureRef(7)).toBe('[not a texture reference]');
  });
});
