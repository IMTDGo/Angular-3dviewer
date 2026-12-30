import {
  classifyTextureRef,
  isAcceptedMaskFileType,
  isMemoryImage,
  isSameTextureRef,
  isSerializableTextureRef,
  stripUrlQuery,
} from './texture-ref';

describe('texture references', () => {
  it('MD-40 classifies URL strings, data URLs and key objects', () => {
    expect(classifyTextureRef('https://cdn.example/a.png')).toBe('url');
    expect(classifyTextureRef('textures/a.png')).toBe('url');
    expect(classifyTextureRef('mat-12/normal')).toBe('url');
    expect(classifyTextureRef('data:image/png;base64,AAAA')).toBe('dataUrl');
    expect(classifyTextureRef({ key: 'mat-12/normal' })).toBe('key');
    expect(classifyTextureRef({ key: 'k', bucket: 'b' })).toBe('key');
  });

  it('MD-40 classifies the five in-memory image types', async () => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 2;
    const bitmap = await createImageBitmap(canvas);
    const images = [new Blob(['x']), new File(['x'], 'a.png'), bitmap, new Image(), canvas];
    for (const image of images) {
      expect(isMemoryImage(image)).toBeTrue();
      expect(classifyTextureRef(image)).toBe('memory');
    }
    bitmap.close();
  });

  it('MD-40 rejects everything else', () => {
    for (const bad of [5, '', '   ', {}, { key: '' }, { key: 3 }, [], ['a.png'], null, undefined, true, new Date()]) {
      expect(classifyTextureRef(bad)).toBeNull();
    }
    expect(classifyTextureRef(new Date(), () => true)).toBe('memory');
  });

  it('MD-41 only URL, data URL and key references can be serialized', () => {
    expect(isSerializableTextureRef('a.png')).toBeTrue();
    expect(isSerializableTextureRef('data:image/png;base64,AAAA')).toBeTrue();
    expect(isSerializableTextureRef({ key: 'k' })).toBeTrue();
    expect(isSerializableTextureRef(new Blob(['x']))).toBeFalse();
    expect(isSerializableTextureRef(7)).toBeFalse();
  });

  it('MD-42 compares URLs without their query string and fragment (scenario 21)', () => {
    expect(stripUrlQuery('https://cdn.example/m/a.png?sig=1#top')).toBe('https://cdn.example/m/a.png');
    expect(isSameTextureRef('https://cdn.example/m/a.png?sig=abc', 'https://cdn.example/m/a.png?sig=xyz')).toBeTrue();
    expect(isSameTextureRef('a.png#1', 'a.png')).toBeTrue();
    expect(isSameTextureRef('a.png?x=1', 'b.png?x=1')).toBeFalse();
  });

  it('MD-42 compares key references by key and in-memory images by identity', () => {
    const blob = new Blob(['x']);
    expect(isSameTextureRef({ key: 'k' }, { key: 'k', bucket: 'other' })).toBeTrue();
    expect(isSameTextureRef({ key: 'k' }, { key: 'K' })).toBeFalse();
    expect(isSameTextureRef(blob, blob)).toBeTrue();
    expect(isSameTextureRef(blob, new Blob(['x']))).toBeFalse();
    expect(isSameTextureRef('k', { key: 'k' })).toBeFalse();
    expect(isSameTextureRef(null, null)).toBeFalse();
    expect(isSameTextureRef('data:image/png;base64,AA?x', 'data:image/png;base64,AA?y')).toBeFalse();
  });

  it('MD-43 mask images may be PNG, JPEG or WebP', () => {
    for (const type of ['image/png', 'image/jpeg', 'image/webp', 'IMAGE/PNG']) expect(isAcceptedMaskFileType(type)).toBeTrue();
    for (const type of ['image/gif', 'image/svg+xml', 'application/pdf', '', undefined]) {
      expect(isAcceptedMaskFileType(type)).toBeFalse();
    }
    expect(isAcceptedMaskFileType('image/gif', ['image/gif'])).toBeTrue();
  });
});
