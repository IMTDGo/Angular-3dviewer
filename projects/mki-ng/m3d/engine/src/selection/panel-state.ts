export const FEATURE_MATERIAL = 'material';
export const FEATURE_PART_INFO = 'partInfo';

/** Which side-panel feature is open and which panels are showing. */
export interface PanelState {
  /** The tab that is expanded now; `null` when every tab is collapsed. */
  readonly expandedFeature: string | null;
  /** The feature in effect. It survives collapsing its tab. */
  readonly runningFeature: string | null;
  readonly materialPanelVisible: boolean;
  readonly libraryPanelVisible: boolean;
  /** Whether the part list panel is open. */
  readonly partListOpen: boolean;
}

const INITIAL: PanelState = Object.freeze({
  expandedFeature: null,
  runningFeature: null,
  materialPanelVisible: false,
  libraryPanelVisible: false,
  partListOpen: false,
});

/** Panel state shared by the view, the side panel and the material editor (VW-312). */
export class PanelStateStore {
  private current: PanelState = INITIAL;
  private readonly listeners = new Set<(state: PanelState, previous: PanelState) => void>();

  get state(): PanelState {
    return this.current;
  }

  subscribe(listener: (state: PanelState, previous: PanelState) => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  /** Expands a feature tab; it becomes the running feature too (VW-313). */
  expand(feature: string): void {
    this.patch({ expandedFeature: feature, runningFeature: feature });
  }

  /** Collapses the tab. The running feature stays (VW-314). */
  collapse(): void {
    this.patch({ expandedFeature: null });
  }

  /** Ends the feature altogether (VW-315). */
  endFeature(): void {
    this.patch({ expandedFeature: null, runningFeature: null });
  }

  showMaterialPanel(): void {
    this.patch({ materialPanelVisible: true });
  }

  /** Hides the material panel and, with it, the library panel (VW-316). */
  hideMaterialPanel(): void {
    this.patch({ materialPanelVisible: false, libraryPanelVisible: false });
  }

  toggleLibraryPanel(): void {
    this.patch({ libraryPanelVisible: !this.current.libraryPanelVisible });
  }

  hideLibraryPanel(): void {
    this.patch({ libraryPanelVisible: false });
  }

  /** Hides both material panels (VW-317). */
  resetPanels(): void {
    this.patch({ materialPanelVisible: false, libraryPanelVisible: false });
  }

  openPartList(): void {
    this.patch({ partListOpen: true });
  }

  closePartList(): void {
    this.patch({ partListOpen: false });
  }

  private patch(change: Partial<PanelState>): void {
    const previous = this.current;
    const next = { ...previous, ...change };
    if ((Object.keys(next) as (keyof PanelState)[]).every((key) => next[key] === previous[key])) return;
    this.current = next;
    for (const listener of [...this.listeners]) listener(next, previous);
  }
}
