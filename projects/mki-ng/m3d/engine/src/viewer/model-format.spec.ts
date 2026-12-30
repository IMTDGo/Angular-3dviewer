import { decideFormat, formatFromName, sniffFormat } from './model-format';

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
const BUILT_IN = new Set(['gltf', 'glb', 'fbx', 'obj']);
const registered = (format: string): boolean => BUILT_IN.has(format);

describe('model format', () => {
  it('VW-73 takes the text after the last period, before the first question mark, in lowercase', () => {
    expect(formatFromName('https://cdn.example/models/shoe.FBX?token=a.b.c')).toBe('fbx');
    expect(formatFromName('models/v1.2/shoe.glb')).toBe('glb');
    expect(formatFromName('shoe.tar.OBJ')).toBe('obj');
    expect(formatFromName('shoe')).toBe('shoe');
  });

  it('VW-367 recognizes the four formats from their leading bytes, in order', () => {
    expect(sniffFormat(bytes('glTF\u0002\u0000\u0000\u0000'))).toBe('glb');
    expect(sniffFormat(bytes('Kaydara FBX Binary  \u0000'))).toBe('fbx');
    expect(sniffFormat(bytes('; FBX 7.4.0 project file\nFBXHeaderExtension:  {\n'))).toBe('fbx');
    expect(sniffFormat(bytes('  \n{ "asset": { "version": "2.0" } }'))).toBe('gltf');
    expect(sniffFormat(bytes('# comment\no cube\nv 0 0 0\nv 1 0 0\n'))).toBe('obj');
    expect(sniffFormat(bytes('solid cube\nfacet normal 0 0 1\n'))).toBeNull();
    expect(sniffFormat(new Uint8Array(0))).toBeNull();
    expect(sniffFormat(bytes('vt 0 0\nvn 0 0 1\n'))).toBeNull();
  });

  it('VW-367 looks only at the first 1024 bytes of text', () => {
    expect(sniffFormat(bytes(`${'#'.repeat(1100)}\nv 0 0 0\n`))).toBeNull();
    expect(sniffFormat(bytes(`${'#'.repeat(900)}\nv 0 0 0\n`))).toBe('obj');
    expect(sniffFormat(bytes('v 0 0 0').buffer as ArrayBuffer)).toBe('obj');
  });

  it('VW-04 VW-366 an explicit format is used alone, without looking at the name or the bytes', () => {
    expect(decideFormat({ explicit: 'obj', name: 'shoe.glb', data: bytes('glTF') }, registered)).toBe('obj');
    expect(decideFormat({ explicit: '.GLB', name: 'shoe.bin' }, registered)).toBe('glb');
    expect(decideFormat({ explicit: 'stl', name: 'shoe.glb', data: bytes('glTF') }, registered)).toBeNull();
  });

  it('VW-366 without an explicit format the extension comes first, then the leading bytes', () => {
    expect(decideFormat({ name: 'shoe.fbx?x=1', data: bytes('glTF') }, registered)).toBe('fbx');
    expect(decideFormat({ name: 'download?id=7', data: bytes('glTF') }, registered)).toBe('glb');
    expect(decideFormat({ name: 'shoe.stl', data: bytes('v 0 0 0\n') }, registered)).toBe('obj');
    expect(decideFormat({ data: bytes('glTF') }, registered)).toBe('glb');
    expect(decideFormat({ name: 'shoe.stl', data: bytes('solid') }, registered)).toBeNull();
    expect(decideFormat({ name: 'shoe.glb' }, () => false)).toBeNull();
    expect(decideFormat({}, registered)).toBeNull();
  });
});
