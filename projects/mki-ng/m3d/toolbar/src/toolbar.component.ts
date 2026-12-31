import { Overlay, type OverlayRef } from '@angular/cdk/overlay';
import { TemplatePortal } from '@angular/cdk/portal';
import {
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  inject,
  Input,
  NgZone,
  OnChanges,
  OnDestroy,
  output,
  signal,
  SimpleChanges,
  TemplateRef,
  ViewChild,
  ViewContainerRef,
} from '@angular/core';
import {
  F_NUMBER_RANGE,
  FOCAL_LENGTH_RANGE,
  SENSOR_RANGE,
  type CameraSettings,
  type CameraSettingsPatch,
  type EnvironmentCategory,
  type EnvironmentOption,
  type FitAxis,
  type LightGroupOption,
  type ViewPreset,
} from '@mki-ng/m3d/engine';
import {
  clampToRange,
  formatFieldNumber,
  parseFieldNumber,
  resolveFocusInput,
  resolveMillimetersPerUnit,
  unitsToMeters,
} from './camera-fields';
import { AboveTriggerPositionStrategy } from './overlay-position';
import { M3dToolbarIconComponent } from './toolbar-icon.component';
import {
  DEFAULT_TOOLBAR_CONFIG,
  DEFAULT_TOOLBAR_LABELS,
  defaultEnvironmentOptions,
  defaultLightGroupOptions,
  environmentIconName,
  viewPresetOptions,
  type ToolbarConfig,
  type ToolbarIconName,
  type ToolbarLabels,
  type ToolbarOverlay,
  type ToolbarViewPresetOption,
} from './toolbar-options';
import { M3dTooltipDirective } from './tooltip.directive';

/** The camera fields that hold a number. */
type NumberField = 'focalLengthMm' | 'sensorMm' | 'fNumber' | 'focusDistance';

let nextId = 0;

/** Drops the entries a caller left undefined, so they do not erase a default. */
function defined<T extends object>(value: Partial<T> | null | undefined): Partial<T> {
  const result: Partial<T> = {};
  for (const key of Object.keys(value ?? {}) as (keyof T)[]) {
    const entry = value![key];
    if (entry !== undefined && entry !== null) result[key] = entry;
  }
  return result;
}

/**
 * The row of tools below the viewer: reset view, grid, hide unselected, view presets, camera
 * settings, environment and light set.
 *
 * It only shows what its inputs say and reports what the user did. The host passes each event on
 * to the viewer and feeds the state of the viewer back in (TB-01, TB-02). Apart from which
 * overlay is open, the toolbar keeps no state.
 */
@Component({
  selector: 'm3d-toolbar',
  imports: [M3dToolbarIconComponent, M3dTooltipDirective],
  templateUrl: './toolbar.component.html',
  // Three files, so that none of them is larger than the default style budget of an application.
  styleUrls: ['./toolbar.component.css', './toolbar-menu.css', './toolbar-camera-panel.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'm3d-toolbar',
    role: 'toolbar',
    '[attr.aria-label]': 'text.toolbar',
    '[attr.aria-disabled]': "disabled ? 'true' : null",
    '[attr.data-open]': 'openOverlay()',
    '(scroll)': 'onScroll()',
  },
})
export class M3dToolbarComponent implements OnChanges, OnDestroy {
  /** Whether the grid is shown. */
  @Input() gridVisible = true;
  /** Whether parts outside the selection are hidden. */
  @Input() hideUnselected = false;
  /** Key of the environment preset in use. */
  @Input() environment: string | null | undefined = 'studio';
  /** Key of the light group in use. */
  @Input() lightGroup: string | null | undefined = 'studio-standard';
  /** The lens of the viewer; without it the camera panel does not open. */
  @Input() cameraSettings: CameraSettings | null | undefined = null;
  /** Distance of the world origin along the view direction, in world units. */
  @Input() worldCenterDepth = 0;
  /** Millimeters per world unit, as the viewer reports it. */
  @Input() millimetersPerUnit: number | null | undefined = null;
  /** Turns every tool off and closes what is open. */
  @Input({ transform: booleanAttribute }) disabled = false;
  /** The environment menu. Pass what the viewer offers; the built-in presets are used otherwise. */
  @Input() environments: readonly EnvironmentOption[] | null | undefined = null;
  /** The light set menu. The built-in light groups are used when absent. */
  @Input() lightGroups: readonly LightGroupOption[] | null | undefined = null;
  /** Replaces any of the texts the toolbar shows. */
  @Input() labels: Partial<ToolbarLabels> | null | undefined = null;
  /** Replaces any of the numeric settings. */
  @Input() config: Partial<ToolbarConfig> | null | undefined = null;

  readonly resetView = output<void>();
  /** The user toggled the grid. The new state comes back through `gridVisible`. */
  readonly gridToggle = output<void>();
  /** The user toggled hide-unselected. The new state comes back through `hideUnselected`. */
  readonly hideUnselectedToggle = output<void>();
  readonly viewPresetSelect = output<ViewPreset>();
  readonly environmentSelect = output<string>();
  readonly lightGroupSelect = output<string>();
  /** One changed field of the lens; the applied value comes back through `cameraSettings`. */
  readonly cameraSettingsChange = output<CameraSettingsPatch>();

  private readonly overlay = inject(Overlay);
  private readonly zone = inject(NgZone);
  private readonly viewContainer = inject(ViewContainerRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  @ViewChild('viewMenu', { static: true }) private readonly viewMenu!: TemplateRef<unknown>;
  @ViewChild('cameraPanel', { static: true }) private readonly cameraPanel!: TemplateRef<unknown>;
  @ViewChild('environmentMenu', { static: true }) private readonly environmentMenu!: TemplateRef<unknown>;
  @ViewChild('lightGroupMenu', { static: true }) private readonly lightGroupMenu!: TemplateRef<unknown>;

  private readonly builtInEnvironments = defaultEnvironmentOptions();
  private readonly builtInLightGroups = defaultLightGroupOptions();
  private readonly openState = signal<ToolbarOverlay | null>(null);
  private overlayRef: OverlayRef | null = null;
  private openTrigger: HTMLElement | null = null;
  private subscriptions: { unsubscribe(): void }[] = [];
  /** The number field the user is typing in; it is left alone while fields are refreshed. */
  private editing: HTMLInputElement | null = null;
  /** The number field whose Enter already committed, so the change event that follows is skipped. */
  private committedByEnter: HTMLInputElement | null = null;

  /** Which overlay is open, if any. */
  readonly openOverlay = this.openState.asReadonly();

  protected readonly uid = `m3d-toolbar-${nextId++}`;
  protected readonly focalRange = FOCAL_LENGTH_RANGE;
  protected readonly apertureRange = F_NUMBER_RANGE;
  protected readonly sensorRange = SENSOR_RANGE;
  protected text: ToolbarLabels = DEFAULT_TOOLBAR_LABELS;
  protected settings: ToolbarConfig = DEFAULT_TOOLBAR_CONFIG;
  protected viewOptions: ToolbarViewPresetOption[] = viewPresetOptions(DEFAULT_TOOLBAR_LABELS);
  protected environmentOptions: readonly EnvironmentOption[] = this.builtInEnvironments;
  protected lightGroupOptions: readonly LightGroupOption[] = this.builtInLightGroups;

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['labels']) {
      this.text = { ...DEFAULT_TOOLBAR_LABELS, ...defined<ToolbarLabels>(this.labels) };
      this.viewOptions = viewPresetOptions(this.text);
    }
    if (changes['config']) this.settings = { ...DEFAULT_TOOLBAR_CONFIG, ...defined<ToolbarConfig>(this.config) };
    if (changes['environments']) this.environmentOptions = this.environments ?? this.builtInEnvironments;
    if (changes['lightGroups']) this.lightGroupOptions = this.lightGroups ?? this.builtInLightGroups;

    if (this.disabled && this.openState() !== null) this.close(false);
    if (this.openState() !== 'camera') return;
    if (!this.cameraSettings) {
      this.close(false);
    } else if (changes['cameraSettings'] || changes['worldCenterDepth'] || changes['millimetersPerUnit'] || changes['config']) {
      this.refreshCameraFields();
    }
  }

  ngOnDestroy(): void {
    this.close(false);
  }

  /** Closes whatever is open. */
  closeOverlay(): void {
    this.close(false);
  }

  /** The upper bound of the focus distance field, with the digits the field shows. */
  protected get focusMaxMeters(): number {
    const meters = unitsToMeters(this.settings.focusMaxUnits, this.metersFactor, this.settings.focusDecimals);
    return Math.max(this.settings.focusMinMeters, meters);
  }

  protected environmentIcon(category: EnvironmentCategory): ToolbarIconName {
    return environmentIconName(category);
  }

  /** What a number field shows for the given lens. */
  protected fieldText(field: NumberField, lens: CameraSettings): string {
    switch (field) {
      case 'focalLengthMm':
        return formatFieldNumber(lens.focalLengthMm);
      case 'sensorMm':
        return formatFieldNumber(lens.sensorMm);
      case 'fNumber':
        return formatFieldNumber(lens.dof.fNumber);
      case 'focusDistance': {
        // With focus on the subject the field follows the depth of the world origin.
        const units = lens.dof.focusOnOrigin ? this.worldCenterDepth : lens.dof.focusDistance;
        const decimals = this.settings.focusDecimals;
        return formatFieldNumber(unitsToMeters(units, this.metersFactor, decimals), decimals);
      }
    }
  }

  protected toggle(name: ToolbarOverlay, trigger: HTMLElement): void {
    if (this.disabled) return;
    if (this.openState() === name) {
      this.close(true);
      return;
    }
    // Without a lens there is nothing to show, and the press must leave no trace behind.
    if (name === 'camera' && !this.cameraSettings) {
      this.close(false);
      return;
    }
    this.open(name, trigger);
  }

  protected selectViewPreset(value: ViewPreset): void {
    this.viewPresetSelect.emit(value);
    this.close(true);
  }

  protected selectEnvironment(key: string): void {
    this.environmentSelect.emit(key);
    this.close(true);
  }

  protected selectLightGroup(key: string): void {
    this.lightGroupSelect.emit(key);
    this.close(true);
  }

  /** Arrow keys, Home and End move through a menu; Tab leaves it. */
  protected onMenuKeydown(event: KeyboardEvent): void {
    const menu = event.currentTarget as HTMLElement;
    const items = Array.from(menu.querySelectorAll<HTMLElement>('[role^="menuitem"]'));
    if (items.length === 0) return;
    const index = items.indexOf(menu.ownerDocument.activeElement as HTMLElement);
    let next: number;
    switch (event.key) {
      case 'ArrowDown':
        next = index < 0 ? 0 : (index + 1) % items.length;
        break;
      case 'ArrowUp':
        next = index < 0 ? items.length - 1 : (index - 1 + items.length) % items.length;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = items.length - 1;
        break;
      case 'Tab':
        // Focus returns to the trigger and the Tab carries on from there.
        this.close(true);
        return;
      default:
        return;
    }
    event.preventDefault();
    items[next].focus();
  }

  /** A slider reports every step while it is dragged. */
  protected onSliderInput(event: Event, field: 'focalLengthMm' | 'fNumber'): void {
    const value = parseFieldNumber((event.target as HTMLInputElement).value);
    if (value === null) return;
    const range = field === 'focalLengthMm' ? FOCAL_LENGTH_RANGE : F_NUMBER_RANGE;
    this.emitNumber(field, clampToRange(value, range));
  }

  protected onNumberInput(event: Event): void {
    this.editing = event.target as HTMLInputElement;
    this.committedByEnter = null;
  }

  protected onNumberEnter(event: Event, field: NumberField): void {
    const input = event.target as HTMLInputElement;
    this.commitNumber(input, field);
    this.committedByEnter = input;
  }

  protected onNumberChange(event: Event, field: NumberField): void {
    const input = event.target as HTMLInputElement;
    if (this.committedByEnter === input) {
      this.committedByEnter = null;
      return;
    }
    this.commitNumber(input, field);
  }

  protected onNumberBlur(): void {
    this.editing = null;
    this.committedByEnter = null;
  }

  protected onFitChange(event: Event): void {
    const select = event.target as HTMLSelectElement;
    const next: FitAxis = select.value === 'horizontal' ? 'horizontal' : 'vertical';
    // The control only ever shows what the input says; the new value has to come back through it.
    if (this.cameraSettings) select.value = this.cameraSettings.fitAxis;
    this.cameraSettingsChange.emit({ fitAxis: next });
  }

  protected onDofToggle(event: Event): void {
    const input = event.target as HTMLInputElement;
    const next = input.checked;
    if (this.cameraSettings) input.checked = this.cameraSettings.dof.enabled;
    this.cameraSettingsChange.emit({ dof: { enabled: next } });
  }

  protected onFocusOnOriginToggle(event: Event): void {
    const input = event.target as HTMLInputElement;
    const next = input.checked;
    if (this.cameraSettings) input.checked = this.cameraSettings.dof.focusOnOrigin;
    this.cameraSettingsChange.emit({ dof: { focusOnOrigin: next } });
  }

  protected onScroll(): void {
    // The triggers moved with the scroll of the bar; what they opened follows.
    this.overlayRef?.updatePosition();
  }

  private get metersFactor(): number {
    return resolveMillimetersPerUnit(this.millimetersPerUnit, this.settings.millimetersPerUnit);
  }

  private templateFor(name: ToolbarOverlay): TemplateRef<unknown> {
    switch (name) {
      case 'view':
        return this.viewMenu;
      case 'camera':
        return this.cameraPanel;
      case 'environment':
        return this.environmentMenu;
      case 'lightGroup':
        return this.lightGroupMenu;
    }
  }

  private open(name: ToolbarOverlay, trigger: HTMLElement): void {
    this.close(false);
    // One position only: centered above the trigger. It moves sideways to stay inside the window,
    // and never down.
    const positionStrategy = new AboveTriggerPositionStrategy(
      trigger,
      () => ({ gap: this.settings.overlayOffset, margin: this.settings.viewportMargin }),
      (callback) =>
        this.zone.runOutsideAngular(() => {
          window.addEventListener('resize', callback);
          return () => window.removeEventListener('resize', callback);
        }),
    );
    const overlayRef = this.overlay.create({
      positionStrategy,
      scrollStrategy: this.overlay.scrollStrategies.reposition(),
    });
    this.overlayRef = overlayRef;
    this.openTrigger = trigger;
    this.openState.set(name);
    overlayRef.attach(new TemplatePortal(this.templateFor(name), this.viewContainer));
    // In place before anything in it takes the focus.
    overlayRef.updatePosition();
    this.subscriptions = [
      overlayRef.outsidePointerEvents().subscribe((event) => this.onOutsidePointer(event)),
      overlayRef.keydownEvents().subscribe((event) => this.onOverlayKeydown(event)),
    ];
    this.focusInside(overlayRef.overlayElement);
  }

  private close(returnFocus: boolean): void {
    const overlayRef = this.overlayRef;
    const trigger = this.openTrigger;
    for (const subscription of this.subscriptions) subscription.unsubscribe();
    this.subscriptions = [];
    this.overlayRef = null;
    this.openTrigger = null;
    this.editing = null;
    this.committedByEnter = null;
    overlayRef?.dispose();
    if (this.openState() !== null) this.openState.set(null);
    if (overlayRef && returnFocus) trigger?.focus({ preventScroll: true });
  }

  /** Nothing covers the page while an overlay is open, so a click elsewhere also reaches its target. */
  private onOutsidePointer(event: MouseEvent): void {
    const target = event.target instanceof Element ? event.target : null;
    const trigger = target?.closest('[data-m3d-trigger]');
    // A press on one of the triggers is theirs to handle: it closes this overlay or switches.
    if (trigger && this.host.nativeElement.contains(trigger)) return;
    this.close(false);
  }

  private onOverlayKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    this.close(true);
  }

  /** Moves the focus into what just opened: the current choice, else the first item or control. */
  private focusInside(root: HTMLElement): void {
    const target =
      root.querySelector<HTMLElement>('[role="menuitemradio"][aria-checked="true"]') ??
      root.querySelector<HTMLElement>('[role^="menuitem"], input:not(:disabled), select:not(:disabled)');
    target?.focus({ preventScroll: true });
  }

  /**
   * Reads a number field when the user confirms it. An empty or non-numeric text changes nothing
   * and the field goes back to the current value. A number outside the range is limited first; the
   * field shows the limited number and that number is reported.
   */
  private commitNumber(input: HTMLInputElement, field: NumberField): void {
    const lens = this.cameraSettings;
    if (!lens) return;
    this.editing = null;
    if (field === 'focusDistance') {
      const focus = resolveFocusInput(input.value, this.metersFactor, {
        minMeters: this.settings.focusMinMeters,
        maxUnits: this.settings.focusMaxUnits,
      });
      if (!focus) {
        input.value = this.fieldText(field, lens);
        return;
      }
      input.value = formatFieldNumber(focus.meters, this.settings.focusDecimals);
      this.emitNumber(field, focus.units);
      return;
    }
    const typed = parseFieldNumber(input.value);
    if (typed === null) {
      input.value = this.fieldText(field, lens);
      return;
    }
    const range = field === 'focalLengthMm' ? FOCAL_LENGTH_RANGE : field === 'sensorMm' ? SENSOR_RANGE : F_NUMBER_RANGE;
    const value = clampToRange(typed, range);
    input.value = formatFieldNumber(value);
    this.emitNumber(field, value);
  }

  /** Every event carries the one field that changed. */
  private emitNumber(field: NumberField, value: number): void {
    switch (field) {
      case 'focalLengthMm':
        this.cameraSettingsChange.emit({ focalLengthMm: value });
        break;
      case 'sensorMm':
        this.cameraSettingsChange.emit({ sensorMm: value });
        break;
      case 'fNumber':
        this.cameraSettingsChange.emit({ dof: { fNumber: value } });
        break;
      case 'focusDistance':
        this.cameraSettingsChange.emit({ dof: { focusDistance: value } });
        break;
    }
  }

  /**
   * Writes the current lens into the controls of the open camera panel. Bindings alone would
   * leave a control on what the user typed whenever the applied value equals the earlier one.
   */
  private refreshCameraFields(): void {
    const lens = this.cameraSettings;
    const root = this.overlayRef?.overlayElement;
    if (!lens || !root) return;
    for (const control of Array.from(root.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-field]'))) {
      if (control === this.editing) continue;
      const field = control.dataset['field'];
      switch (field) {
        case 'focalLengthMm':
        case 'sensorMm':
        case 'fNumber':
        case 'focusDistance':
          control.value = this.fieldText(field, lens);
          break;
        case 'fitAxis':
          control.value = lens.fitAxis;
          break;
        case 'dofEnabled':
          (control as HTMLInputElement).checked = lens.dof.enabled;
          break;
        case 'focusOnOrigin':
          (control as HTMLInputElement).checked = lens.dof.focusOnOrigin;
          break;
      }
    }
  }
}
