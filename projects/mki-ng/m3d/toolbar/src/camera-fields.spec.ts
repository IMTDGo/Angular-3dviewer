import {
  clampToRange,
  formatFieldNumber,
  metersToUnits,
  parseFieldNumber,
  resolveFocusInput,
  resolveMillimetersPerUnit,
  unitsToMeters,
} from './camera-fields';

describe('camera fields', () => {
  const limits = { minMeters: 0.001, maxUnits: 1000 };

  it('TB-55 an empty or non-numeric text is no number, and a number outside its range is limited', () => {
    expect(parseFieldNumber('')).toBeNull();
    expect(parseFieldNumber('   ')).toBeNull();
    expect(parseFieldNumber('abc')).toBeNull();
    expect(parseFieldNumber('Infinity')).toBeNull();
    expect(parseFieldNumber('23.7')).toBe(23.7);
    expect(clampToRange(200, [10, 80])).toBe(80);
    expect(clampToRange(5, [10, 80])).toBe(10);
    expect(clampToRange(23.7, [10, 80])).toBe(23.7);
    expect(formatFieldNumber(80)).toBe('80');
    expect(formatFieldNumber(23.700000000000003)).toBe('23.7');
  });

  it('TB-62 world units show as meters, rounded to three places (scenario 17)', () => {
    expect(unitsToMeters(15.297, 25)).toBe(0.382);
    expect(unitsToMeters(15, 25)).toBe(0.375);
    expect(formatFieldNumber(unitsToMeters(10, 50))).toBe('0.5');
    expect(unitsToMeters(15, 25, 2)).toBe(0.38);
  });

  it('TB-63 a typed focus distance is limited in meters first, then converted (scenario 18)', () => {
    expect(resolveFocusInput('0.5', 25, limits)).toEqual({ meters: 0.5, units: 20 });
    const floor = resolveFocusInput('0', 25, limits)!;
    expect(floor.meters).toBe(0.001);
    expect(floor.units).toBeCloseTo(0.04, 12);
    expect(resolveFocusInput('-3', 25, limits)!.meters).toBe(0.001);
    expect(resolveFocusInput('', 25, limits)).toBeNull();
    expect(resolveFocusInput('x', 25, limits)).toBeNull();
    expect(metersToUnits(0.5, 50)).toBe(10);
  });

  it('TB-98 the focus distance stops at the far plane, expressed in meters (scenario 25)', () => {
    expect(resolveFocusInput('100', 25, limits)).toEqual({ meters: 25, units: 1000 });
    expect(resolveFocusInput('100', 50, limits)).toEqual({ meters: 50, units: 1000 });
    expect(resolveFocusInput('3', 25, { minMeters: 0.001, maxUnits: 40 })).toEqual({ meters: 1, units: 40 });
  });

  it('TB-89 a conversion factor that is not a positive number falls back to 25', () => {
    expect(resolveMillimetersPerUnit(43.3)).toBe(43.3);
    for (const bad of [0, -1, Number.NaN, Infinity, null, undefined, '25']) {
      expect(resolveMillimetersPerUnit(bad)).toBe(25);
    }
    expect(resolveMillimetersPerUnit(null, 10)).toBe(10);
  });
});
