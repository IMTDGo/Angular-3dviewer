import { Matrix3, Texture, Vector2 } from 'three';
import {
  applyUvToTexture,
  clampRepeatMaxInput,
  computeRepeatMax,
  copyTextureTransform,
  transformUv,
  uvToMatrix3,
  uvToTextureTransform,
  wrapOffset,
  wrapRotation,
} from './uv';

const uv = (repeatX: number, repeatY: number, offsetX: number, offsetY: number, rotation: number) => ({
  repeatX,
  repeatY,
  offsetX,
  offsetY,
  rotation,
});

/** Transforms a coordinate with a real three.js texture set up through applyUvToTexture. */
function throughThree(settings: ReturnType<typeof uv>, u: number, v: number): [number, number] {
  const texture = new Texture();
  applyUvToTexture(settings, texture);
  texture.updateMatrix();
  const point = new Vector2(u, v).applyMatrix3(texture.matrix);
  return [point.x, point.y];
}

describe('uv', () => {
  it('MD-48 clamps a typed-in repeat limit to 1..10000, 10 when not finite', () => {
    expect(clampRepeatMaxInput(50)).toBe(50);
    expect(clampRepeatMaxInput(0)).toBe(1);
    expect(clampRepeatMaxInput(99999)).toBe(10000);
    expect(clampRepeatMaxInput('abc')).toBe(10);
    expect(clampRepeatMaxInput(NaN)).toBe(10);
    expect(clampRepeatMaxInput(500, { repeatMaxLimit: 100 })).toBe(100);
  });

  it('MD-49 the repeat limit covers the larger repeat count (scenarios 8, 9)', () => {
    expect(computeRepeatMax(10, 37.2, 5)).toBe(38);
    expect(computeRepeatMax(undefined, 1, 1)).toBe(10);
    expect(computeRepeatMax(0.2, 1, 1)).toBe(10);
    expect(computeRepeatMax(20, NaN, 'x')).toBe(20);
    expect(computeRepeatMax(20000, 1, 1)).toBe(10000);
    expect(computeRepeatMax(10, 123456, 1)).toBe(10000);
    expect(computeRepeatMax(undefined, 1, 1, { defaultRepeatMax: 4 })).toBe(4);
  });

  it('MD-50 rotates around the UV center', () => {
    for (const rotation of [0, 37, 90, 180, 271]) {
      const [u, v] = transformUv(uv(1, 1, 0, 0, rotation), 0.5, 0.5);
      expect(u).toBeCloseTo(0.5, 12);
      expect(v).toBeCloseTo(0.5, 12);
    }
  });

  it('MD-51 without rotation the transform is repeat times coordinate plus offset (scenario 10)', () => {
    const [u, v] = transformUv(uv(3, 2, 0.1, -0.2, 0), 0.25, 0.5);
    expect(u).toBeCloseTo(0.85, 12);
    expect(v).toBeCloseTo(0.8, 12);
  });

  it('MD-51 rotates by 90 degrees (scenario 11)', () => {
    const [u, v] = transformUv(uv(1, 1, 0, 0, 90), 1, 0.5);
    expect(u).toBeCloseTo(0.5, 12);
    expect(v).toBeCloseTo(0, 12);
  });

  it('MD-52 the three.js texture transform is equivalent, offset correction included', () => {
    expect(uvToTextureTransform(uv(3, 2, 0.1, -0.2, 90))).toEqual({
      centerX: 0.5,
      centerY: 0.5,
      rotation: Math.PI / 2,
      repeatX: 3,
      repeatY: 2,
      offsetX: 0.1 + 1,
      offsetY: -0.2 + 0.5,
    });
    const cases = [uv(3, 2, 0.1, -0.2, 0), uv(1, 1, 0, 0, 90), uv(2.5, 0.4, -0.3, 0.45, 33), uv(7, 7, 0.5, -0.5, 315)];
    for (const settings of cases) {
      for (const [u, v] of [[0, 0], [1, 0.5], [0.25, 0.75], [1, 1]] as const) {
        const expected = transformUv(settings, u, v);
        const actual = throughThree(settings, u, v);
        expect(actual[0]).toBeCloseTo(expected[0], 10);
        expect(actual[1]).toBeCloseTo(expected[1], 10);
      }
    }
  });

  it('MD-53 one function sets all four transform properties of a texture', () => {
    const texture = new Texture();
    applyUvToTexture(uv(4, 2, 0.25, -0.1, 180), texture);
    expect(texture.center.toArray()).toEqual([0.5, 0.5]);
    expect(texture.rotation).toBeCloseTo(Math.PI, 12);
    expect(texture.repeat.toArray()).toEqual([4, 2]);
    expect(texture.offset.x).toBeCloseTo(0.25 + 1.5, 12);
    expect(texture.offset.y).toBeCloseTo(-0.1 + 0.5, 12);
  });

  it('MD-54 a derived texture copies repeat, offset, center and rotation', () => {
    const source = new Texture();
    applyUvToTexture(uv(4, 2, 0.25, -0.1, 30), source);
    const derived = new Texture();
    copyTextureTransform(source, derived);
    expect(derived.repeat.equals(source.repeat)).toBeTrue();
    expect(derived.offset.equals(source.offset)).toBeTrue();
    expect(derived.center.equals(source.center)).toBeTrue();
    expect(derived.rotation).toBe(source.rotation);
    expect(derived.repeat).not.toBe(source.repeat);
  });

  it('MD-55 the 3x3 matrix matches the transform and the three.js texture matrix', () => {
    const settings = uv(2.5, 0.4, -0.3, 0.45, 33);
    const m = uvToMatrix3(settings);
    expect(m.slice(6)).toEqual([0, 0, 1]);
    const [u, v] = transformUv(settings, 0.2, 0.9);
    expect(m[0]! * 0.2 + m[1]! * 0.9 + m[2]!).toBeCloseTo(u, 12);
    expect(m[3]! * 0.2 + m[4]! * 0.9 + m[5]!).toBeCloseTo(v, 12);

    const texture = new Texture();
    applyUvToTexture(settings, texture);
    texture.updateMatrix();
    const rowMajor = new Matrix3().copy(texture.matrix).transpose().elements;
    rowMajor.forEach((value, index) => expect(value).toBeCloseTo(m[index]!, 10));
  });

  it('MD-125 wraps offsets into -0.5..0.5 and rotations into 0..360', () => {
    expect(wrapOffset(0.7)).toBeCloseTo(-0.3, 12);
    expect(wrapOffset(-0.7)).toBeCloseTo(0.3, 12);
    expect(wrapOffset(1.5)).toBeCloseTo(-0.5, 12);
    expect(wrapOffset(0.5)).toBe(0.5);
    expect(wrapOffset(-0.5)).toBe(-0.5);
    expect(wrapOffset(0.123)).toBe(0.123);
    expect(wrapRotation(-90)).toBe(270);
    expect(wrapRotation(725)).toBe(5);
    expect(wrapRotation(360)).toBe(360);
    expect(wrapRotation(0)).toBe(0);
    for (const offset of [0.7, -1.25, 3.4]) {
      const before = throughThree(uv(2, 3, offset, 0, 20), 0.3, 0.6);
      const after = throughThree(uv(2, 3, wrapOffset(offset), 0, 20), 0.3, 0.6);
      const shift = before[0] - after[0];
      expect(shift).toBeCloseTo(Math.round(shift), 10);
    }
    const turned = throughThree(uv(2, 3, 0.1, 0.2, -90), 0.3, 0.6);
    const wrapped = throughThree(uv(2, 3, 0.1, 0.2, wrapRotation(-90)), 0.3, 0.6);
    expect(wrapped[0]).toBeCloseTo(turned[0], 10);
    expect(wrapped[1]).toBeCloseTo(turned[1], 10);
  });
});
