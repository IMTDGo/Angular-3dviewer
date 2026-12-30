import { FEATURE_MATERIAL, FEATURE_PART_INFO, PanelStateStore } from './panel-state';

describe('PanelStateStore', () => {
  it('VW-312 starts with no feature and no panel showing', () => {
    expect(new PanelStateStore().state).toEqual({
      expandedFeature: null,
      runningFeature: null,
      materialPanelVisible: false,
      libraryPanelVisible: false,
      partListOpen: false,
    });
  });

  it('VW-313 expanding a feature also makes it the running feature', () => {
    const panels = new PanelStateStore();
    panels.expand(FEATURE_MATERIAL);
    expect(panels.state.expandedFeature).toBe(FEATURE_MATERIAL);
    expect(panels.state.runningFeature).toBe(FEATURE_MATERIAL);
  });

  it('VW-314 collapsing the tab keeps the running feature', () => {
    const panels = new PanelStateStore();
    panels.expand(FEATURE_PART_INFO);
    panels.collapse();
    expect(panels.state.expandedFeature).toBeNull();
    expect(panels.state.runningFeature).toBe(FEATURE_PART_INFO);
  });

  it('VW-315 ending the feature clears both', () => {
    const panels = new PanelStateStore();
    panels.expand(FEATURE_MATERIAL);
    panels.endFeature();
    expect(panels.state.expandedFeature).toBeNull();
    expect(panels.state.runningFeature).toBeNull();
  });

  it('VW-316 hiding the material panel hides the library panel with it', () => {
    const panels = new PanelStateStore();
    panels.showMaterialPanel();
    panels.toggleLibraryPanel();
    expect(panels.state.libraryPanelVisible).toBeTrue();
    panels.hideMaterialPanel();
    expect(panels.state.materialPanelVisible).toBeFalse();
    expect(panels.state.libraryPanelVisible).toBeFalse();
  });

  it('VW-317 resetting the panels hides both material panels and keeps the feature', () => {
    const panels = new PanelStateStore();
    panels.expand(FEATURE_MATERIAL);
    panels.showMaterialPanel();
    panels.toggleLibraryPanel();
    panels.resetPanels();
    expect(panels.state.materialPanelVisible).toBeFalse();
    expect(panels.state.libraryPanelVisible).toBeFalse();
    expect(panels.state.runningFeature).toBe(FEATURE_MATERIAL);
  });

  it('VW-312 reports each change once, with the state before it', () => {
    const panels = new PanelStateStore();
    const seen: [string | null, string | null][] = [];
    panels.subscribe((state, previous) => seen.push([previous.runningFeature, state.runningFeature]));
    panels.expand(FEATURE_MATERIAL);
    panels.expand(FEATURE_MATERIAL);
    panels.expand(FEATURE_PART_INFO);
    expect(seen).toEqual([
      [null, FEATURE_MATERIAL],
      [FEATURE_MATERIAL, FEATURE_PART_INFO],
    ]);
  });
});
