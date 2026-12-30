import { SelectionStore } from './selection-store';

function storeWith(...keys: string[]): SelectionStore {
  const store = new SelectionStore();
  store.setModelParts(keys);
  return store;
}

describe('SelectionStore', () => {
  it('VW-142 VW-143 keeps an active part and a set that always contains it', () => {
    const store = storeWith('A', 'B', 'C');
    expect(store.state.activeKey).toBeNull();
    expect(store.state.selectedKeys.size).toBe(0);
    store.select('A');
    store.add('B');
    store.remove('A');
    expect(store.state.activeKey).toBe('A');
    expect(store.state.selectedKeys.has('A')).toBeTrue();
    expect([...store.state.selectedKeys]).toEqual(['A', 'B']);
  });

  it('VW-144 plain selection makes the part active and resets the set', () => {
    const store = storeWith('A', 'B', 'C');
    expect(store.select('missing')).toBeFalse();
    expect(store.select('A')).toBeTrue();
    expect([...store.state.selectedKeys]).toEqual(['A']);
    expect(store.select('B')).toBeTrue();
    expect(store.state.activeKey).toBe('B');
    expect([...store.state.selectedKeys]).toEqual(['B']);
  });

  it('VW-144 plain selection inside a multi-selection keeps the set (scenario 13)', () => {
    const store = storeWith('A', 'B', 'C');
    store.select('A');
    store.add('B');
    store.add('C');
    expect(store.select('B')).toBeTrue();
    expect(store.state.activeKey).toBe('B');
    expect([...store.state.selectedKeys]).toEqual(['A', 'B', 'C']);
  });

  it('VW-144 plain selection of another part fails while a material is loading', () => {
    const store = storeWith('A', 'B');
    store.select('A');
    store.isMaterialLocked = () => true;
    expect(store.select('B')).toBeFalse();
    expect(store.state.activeKey).toBe('A');
    // The active part itself can still be selected again.
    expect(store.select('A')).toBeTrue();
  });

  it('VW-145 adding extends the set and leaves the active part alone', () => {
    const store = storeWith('A', 'B', 'C');
    store.add('missing');
    expect(store.state.selectedKeys.size).toBe(0);
    // Without an active part, adding is a plain selection.
    store.add('A');
    expect(store.state.activeKey).toBe('A');
    const before = store.state;
    store.add('A');
    expect(store.state).toBe(before);
    store.add('B');
    expect(store.state.activeKey).toBe('A');
    expect([...store.state.selectedKeys]).toEqual(['A', 'B']);
  });

  it('VW-146 removing never takes the active part out', () => {
    const store = storeWith('A', 'B', 'C');
    store.select('A');
    store.add('B');
    const before = store.state;
    store.remove('A');
    store.remove('C');
    expect(store.state).toBe(before);
    store.remove('B');
    expect([...store.state.selectedKeys]).toEqual(['A']);
  });

  it('VW-147 clearing empties the active part and the set', () => {
    const store = storeWith('A', 'B');
    store.select('A');
    store.add('B');
    store.clearMaterial();
    expect(store.state.activeKey).toBeNull();
    expect(store.state.selectedKeys.size).toBe(0);
  });

  it('VW-148 part-info mode holds one part key or none', () => {
    const store = storeWith('A', 'B');
    store.setPartInfo('A');
    expect(store.state.partInfoKey).toBe('A');
    store.setPartInfo('B');
    expect(store.state.partInfoKey).toBe('B');
    store.setPartInfo(null);
    expect(store.state.partInfoKey).toBeNull();
  });

  it('VW-149 a newly registered model keeps only the selections it still has', () => {
    const store = storeWith('A', 'B', 'C');
    store.select('A');
    store.add('B');
    store.add('C');
    store.setPartInfo('C');
    store.setModelParts(['A', 'C', 'D']);
    expect(store.state.activeKey).toBe('A');
    expect([...store.state.selectedKeys]).toEqual(['A', 'C']);
    expect(store.state.partInfoKey).toBe('C');
    store.setModelParts(['D']);
    expect(store.state.activeKey).toBeNull();
    expect(store.state.selectedKeys.size).toBe(0);
    expect(store.state.partInfoKey).toBeNull();
  });

  it('VW-102 forgetting the parts of a removed model leaves the selection as it is', () => {
    const store = storeWith('A', 'B');
    store.select('A');
    store.clearModelParts();
    expect(store.state.activeKey).toBe('A');
    expect(store.hasPart('A')).toBeFalse();
    expect(store.select('B')).toBeFalse();
  });

  it('VW-14 tells every subscriber about a change, and only about a change', () => {
    const store = storeWith('A', 'B');
    const seen: (string | null)[] = [];
    const stop = store.subscribe((state) => seen.push(state.activeKey));
    store.select('A');
    store.select('A');
    store.setTreeSelection('node-1');
    store.setTreeSelection('node-1');
    expect(seen).toEqual(['A', 'A']);
    stop();
    store.select('B');
    expect(seen.length).toBe(2);
  });
});
