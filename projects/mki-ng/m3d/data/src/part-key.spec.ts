import { makeUniquePartKeys, resolvePartKeyCandidates, resolvePartKeys } from './part-key';

describe('part keys', () => {
  it('MD-07 the part key is the part name by default', () => {
    expect(resolvePartKeys(['Upper', 'Sole', 'Lace'])).toEqual(['Upper', 'Sole', 'Lace']);
  });

  it('MD-07 parts with the same name get #2, #3 in traversal order', () => {
    expect(resolvePartKeys(['Sole', 'Upper', 'Sole', 'Sole'])).toEqual(['Sole', 'Upper', 'Sole#2', 'Sole#3']);
  });

  it('MD-07 a generated key never equals another part name', () => {
    expect(makeUniquePartKeys(['Sole', 'Sole', 'Sole#2', 'Sole'])).toEqual(['Sole', 'Sole#3', 'Sole#2', 'Sole#4']);
    const keys = makeUniquePartKeys(['a', 'a#2', 'a', 'a#2']);
    expect(new Set(keys).size).toBe(4);
    expect(keys.slice(0, 2)).toEqual(['a', 'a#2']);
  });

  it('MD-07 a custom resolver supplies the candidates; duplicates and empty results are handled', () => {
    const resolver = (name: string) => (name.startsWith('L_') ? 'Left' : name === 'odd' ? 42 : '');
    expect(resolvePartKeyCandidates(['L_a', 'L_b', 'odd', 'Heel'], resolver)).toEqual(['Left', 'Left', 'odd', 'Heel']);
    expect(resolvePartKeys(['L_a', 'L_b', 'odd', 'Heel'], resolver)).toEqual(['Left', 'Left#2', 'odd', 'Heel']);
  });
});
