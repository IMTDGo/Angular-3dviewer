export type Dict = Record<string, unknown>;

export function isPlainObject(value: unknown): value is Dict {
  if (typeof value !== 'object' || value === null) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Rounds half up: 2.5 gives 3. */
export function roundHalfUp(value: number): number {
  return Math.floor(value + 0.5);
}

/**
 * Deep-copies plain objects and arrays. Everything else (primitives, in-memory images, class
 * instances) is returned as is, so in-memory texture references keep their identity.
 */
export function cloneValue<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => cloneValue(item as unknown)) as unknown as T;
  if (isPlainObject(value)) {
    const copy: Dict = {};
    for (const key of Object.keys(value)) copy[key] = cloneValue(value[key]);
    return copy as T;
  }
  return value;
}

/** Copies every key of `source` that is not listed in `known` (MD-05). */
export function copyUnknownFields(source: Dict, known: ReadonlySet<string>, target: Dict): void {
  for (const key of Object.keys(source)) {
    if (!known.has(key)) target[key] = cloneValue(source[key]);
  }
}

/** Short description of a value's type for error messages. */
export function describeType(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return `array(${value.length})`;
  if (typeof value !== 'object') return typeof value;
  const tag = Object.prototype.toString.call(value).slice(8, -1);
  return tag === 'Object' ? 'object' : tag;
}
