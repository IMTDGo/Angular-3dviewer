/** Returns the key candidate for a part. Anything but a non-empty string falls back to the part's name. */
export type PartKeyResolver = (name: string, index: number) => unknown;

/** Candidate key of every part, in traversal order (MD-07). The default candidate is the part's name. */
export function resolvePartKeyCandidates(names: readonly string[], resolver?: PartKeyResolver): string[] {
  return names.map((name, index) => {
    const candidate = resolver === undefined ? name : resolver(name, index);
    return typeof candidate === 'string' && candidate.length > 0 ? candidate : name;
  });
}

/**
 * Makes part keys unique within one model (MD-07). The first part keeps its candidate; later
 * parts with the same candidate get `#2`, `#3`, ... skipping any string that is already taken or
 * equals another part's candidate.
 */
export function makeUniquePartKeys(candidates: readonly string[]): string[] {
  const all = new Set(candidates);
  const used = new Set<string>();
  return candidates.map((candidate) => {
    let key = candidate;
    if (used.has(key)) {
      let n = 2;
      while (used.has(`${candidate}#${n}`) || all.has(`${candidate}#${n}`)) n++;
      key = `${candidate}#${n}`;
    }
    used.add(key);
    return key;
  });
}

/** Unique part keys for a model's parts, given their names in traversal order. */
export function resolvePartKeys(names: readonly string[], resolver?: PartKeyResolver): string[] {
  return makeUniquePartKeys(resolvePartKeyCandidates(names, resolver));
}
