/** Selection shared by the 3D view and every panel. A new object is published on each change. */
export interface SelectionState {
  /** Material mode: the part being edited. */
  readonly activeKey: string | null;
  /** Material mode: the multi-selection. Contains the active part whenever there is one. */
  readonly selectedKeys: ReadonlySet<string>;
  /** Part-info mode: the single selected part. */
  readonly partInfoKey: string | null;
  /** The selected node of the part tree. */
  readonly treeNodeId: string | null;
}

const EMPTY: SelectionState = Object.freeze({
  activeKey: null,
  selectedKeys: new Set<string>(),
  partInfoKey: null,
  treeNodeId: null,
});

/**
 * The single source of truth for selection (VW-14). The view and the panels read and write this
 * store and never keep a copy of their own, so a change made by one shows up in the other.
 */
export class SelectionStore {
  /** Whether a material is still loading; while it is, the active part cannot change (VW-144). */
  isMaterialLocked: () => boolean = () => false;

  private current: SelectionState = EMPTY;
  private partKeys: ReadonlySet<string> = new Set();
  private readonly listeners = new Set<(state: SelectionState) => void>();

  get state(): SelectionState {
    return this.current;
  }

  subscribe(listener: (state: SelectionState) => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  /** Tells the store which parts the current model has; selections of other parts are dropped (VW-149). */
  setModelParts(keys: Iterable<string>): void {
    this.partKeys = new Set(keys);
    const selectedKeys = new Set([...this.current.selectedKeys].filter((key) => this.partKeys.has(key)));
    const activeKey = this.current.activeKey !== null && selectedKeys.has(this.current.activeKey) ? this.current.activeKey : null;
    const partInfoKey =
      this.current.partInfoKey !== null && this.partKeys.has(this.current.partInfoKey) ? this.current.partInfoKey : null;
    this.publish({ ...this.current, activeKey, selectedKeys, partInfoKey });
  }

  /** Forgets the parts of a model that was removed. The selection itself is left as it is. */
  clearModelParts(): void {
    this.partKeys = new Set();
  }

  hasPart(key: string): boolean {
    return this.partKeys.has(key);
  }

  /** Plain selection: makes the part the active one (VW-144). Returns whether it succeeded. */
  select(key: string): boolean {
    const { activeKey, selectedKeys } = this.current;
    if (!this.partKeys.has(key)) return false;
    if (this.isMaterialLocked() && key !== activeKey) return false;
    const keepSet = selectedKeys.size >= 2 && selectedKeys.has(key);
    this.publish({ ...this.current, activeKey: key, selectedKeys: keepSet ? selectedKeys : new Set([key]) });
    return true;
  }

  /** Adds a part to the multi-selection without changing the active part (VW-145). */
  add(key: string): void {
    if (!this.partKeys.has(key)) return;
    if (this.current.activeKey === null) {
      this.select(key);
      return;
    }
    if (this.current.selectedKeys.has(key)) return;
    this.publish({ ...this.current, selectedKeys: new Set([...this.current.selectedKeys, key]) });
  }

  /** Removes a part from the multi-selection. The active part cannot be removed (VW-146). */
  remove(key: string): void {
    if (key === this.current.activeKey || !this.current.selectedKeys.has(key)) return;
    const selectedKeys = new Set(this.current.selectedKeys);
    selectedKeys.delete(key);
    this.publish({ ...this.current, selectedKeys });
  }

  /** Clears the active part and the multi-selection (VW-147). */
  clearMaterial(): void {
    this.publish({ ...this.current, activeKey: null, selectedKeys: new Set() });
  }

  /** Sets or clears the selection of the part-info mode (VW-148). */
  setPartInfo(key: string | null): void {
    this.publish({ ...this.current, partInfoKey: key });
  }

  setTreeSelection(nodeId: string | null): void {
    this.publish({ ...this.current, treeNodeId: nodeId });
  }

  private publish(next: SelectionState): void {
    const previous = this.current;
    const unchanged =
      previous.activeKey === next.activeKey &&
      previous.partInfoKey === next.partInfoKey &&
      previous.treeNodeId === next.treeNodeId &&
      previous.selectedKeys.size === next.selectedKeys.size &&
      [...next.selectedKeys].every((key) => previous.selectedKeys.has(key));
    if (unchanged) return;
    this.current = next;
    for (const listener of [...this.listeners]) listener(next);
  }
}
