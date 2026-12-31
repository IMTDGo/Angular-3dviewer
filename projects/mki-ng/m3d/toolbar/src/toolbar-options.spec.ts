import {
  DEFAULT_TOOLBAR_CONFIG,
  DEFAULT_TOOLBAR_LABELS,
  defaultEnvironmentOptions,
  defaultLightGroupOptions,
  environmentIconName,
  viewPresetOptions,
} from './toolbar-options';

describe('toolbar options', () => {
  it('TB-44 the view menu has six presets in a fixed order, named like their values', () => {
    expect(viewPresetOptions(DEFAULT_TOOLBAR_LABELS)).toEqual([
      { value: 'top', label: 'Top' },
      { value: 'bottom', label: 'Bottom' },
      { value: 'left', label: 'Left' },
      { value: 'right', label: 'Right' },
      { value: 'front', label: 'Front' },
      { value: 'back', label: 'Back' },
    ]);
  });

  it('TB-69 TB-70 the built-in environment list keeps its order and leaves out the hidden preset', () => {
    const options = defaultEnvironmentOptions();
    expect(options.map((option) => option.key)).toEqual([
      'studio',
      'photo-studio',
      'sunset',
      'forest-sunrise',
      'overcast',
      'sunny',
      'beach-sunrise',
      'night',
    ]);
    expect(options.map((option) => option.category)).toEqual([
      'procedural',
      'indoor',
      'outdoor',
      'outdoor',
      'outdoor',
      'outdoor',
      'outdoor',
      'outdoor',
    ]);
    expect(options.every((option) => option.label.length > 0)).toBeTrue();
  });

  it('TB-76 the built-in light groups come in order, each with a description', () => {
    const options = defaultLightGroupOptions();
    expect(options.map((option) => option.key)).toEqual(['studio-standard', 'studio-dark', 'dramatic', 'clean-white']);
    expect(options.every((option) => option.label.length > 0 && option.description.length > 0)).toBeTrue();
  });

  it('TB-71 an environment gets the icon of its category', () => {
    expect(environmentIconName('procedural')).toBe('studio');
    expect(environmentIconName('indoor')).toBe('indoor');
    expect(environmentIconName('outdoor')).toBe('outdoor');
  });

  it('TB-34 TB-35 TB-98 the numeric defaults: 8 px above the trigger, 8 px to the window edge, focus from 1 mm to the far plane', () => {
    expect(DEFAULT_TOOLBAR_CONFIG).toEqual({
      overlayOffset: 8,
      viewportMargin: 8,
      focusMaxUnits: 1000,
      focusMinMeters: 0.001,
      focusStepMeters: 0.01,
      focusDecimals: 3,
      millimetersPerUnit: 25,
    });
  });
});
