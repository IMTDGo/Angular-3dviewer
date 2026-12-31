import { OverlayContainer } from '@angular/cdk/overlay';
import { Component, NgZone, ViewChild } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import {
  cloneCameraSettings,
  DEFAULT_CAMERA_SETTINGS,
  mergeCameraSettings,
  type CameraSettings,
  type CameraSettingsPatch,
  type EnvironmentOption,
  type LightGroupOption,
} from '@mki-ng/m3d/engine';
import { M3dToolbarComponent } from './toolbar.component';
import type { ToolbarConfig, ToolbarLabels } from './toolbar-options';

@Component({
  imports: [M3dToolbarComponent],
  template: `
    <button type="button" class="outside" (click)="outsideClicks = outsideClicks + 1">outside</button>
    <m3d-toolbar
      [gridVisible]="grid"
      [hideUnselected]="hide"
      [environment]="environment"
      [lightGroup]="lightGroup"
      [cameraSettings]="camera"
      [worldCenterDepth]="depth"
      [millimetersPerUnit]="mm"
      [disabled]="disabled"
      [environments]="environments"
      [lightGroups]="lightGroups"
      [labels]="labels"
      [config]="config"
      (resetView)="record('resetView', $event)"
      (gridToggle)="record('gridToggle', $event)"
      (hideUnselectedToggle)="record('hideUnselectedToggle', $event)"
      (viewPresetSelect)="record('viewPresetSelect', $event)"
      (environmentSelect)="record('environmentSelect', $event)"
      (lightGroupSelect)="record('lightGroupSelect', $event)"
      (cameraSettingsChange)="record('cameraSettingsChange', $event)"
    />
  `,
})
class HostComponent {
  grid = true;
  hide = false;
  environment: string | null = 'studio';
  lightGroup: string | null = 'studio-standard';
  camera: CameraSettings | null = cloneCameraSettings(DEFAULT_CAMERA_SETTINGS);
  depth = 0;
  mm: number | null = null;
  disabled = false;
  environments: EnvironmentOption[] | null = null;
  lightGroups: LightGroupOption[] | null = null;
  labels: Partial<ToolbarLabels> | null = null;
  config: Partial<ToolbarConfig> | null = null;
  outsideClicks = 0;
  events: [string, unknown][] = [];
  /** When set, a camera change is applied the way the viewer does and comes back as input. */
  feedback = false;

  @ViewChild(M3dToolbarComponent, { static: true }) toolbar!: M3dToolbarComponent;

  record(name: string, value: unknown): void {
    this.events.push([name, value]);
    if (name === 'cameraSettingsChange' && this.feedback && this.camera) {
      this.camera = mergeCameraSettings(this.camera, value as CameraSettingsPatch, this.depth, 1000);
    }
  }
}

const TOOLS = ['reset', 'grid', 'hide-unselected', 'view', 'camera', 'environment', 'light-group'];

describe('M3dToolbarComponent', () => {
  let fixture: ComponentFixture<HostComponent>;

  function create(init: Partial<HostComponent> = {}): HostComponent {
    fixture = TestBed.createComponent(HostComponent);
    Object.assign(fixture.componentInstance, init);
    fixture.detectChanges();
    return fixture.componentInstance;
  }

  const bar = (): HTMLElement => (fixture.nativeElement as HTMLElement).querySelector('m3d-toolbar')!;
  const tool = (name: string): HTMLButtonElement => bar().querySelector(`[data-tool="${name}"]`)!;
  const container = (): HTMLElement | null => document.querySelector('.cdk-overlay-container');
  const menu = (): HTMLElement | null => container()?.querySelector('.m3d-toolbar-menu') ?? null;
  const panel = (): HTMLElement | null => container()?.querySelector('.m3d-camera-panel') ?? null;
  const bubble = (): HTMLElement | null => container()?.querySelector('.m3d-tooltip') ?? null;
  const items = (): HTMLButtonElement[] => Array.from(menu()!.querySelectorAll('.m3d-toolbar-menu__item'));
  const item = (value: string): HTMLButtonElement => menu()!.querySelector(`[data-value="${value}"]`)!;
  const control = (field: string, kind: string): HTMLInputElement =>
    panel()!.querySelector(`[data-field="${field}"][data-control="${kind}"]`)!;
  const events = (): [string, unknown][] => fixture.componentInstance.events;
  const cameraEvents = (): unknown[] => events().filter(([name]) => name === 'cameraSettingsChange').map(([, value]) => value);

  function press(name: string): void {
    tool(name).click();
    fixture.detectChanges();
  }

  function click(element: HTMLElement): void {
    element.click();
    fixture.detectChanges();
  }

  function key(element: Element, name: string): KeyboardEvent {
    const event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true });
    element.dispatchEvent(event);
    fixture.detectChanges();
    return event;
  }

  function type(input: HTMLInputElement, text: string): void {
    input.value = text;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    fixture.detectChanges();
  }

  function fire(element: Element, name: string): void {
    element.dispatchEvent(new Event(name, { bubbles: true }));
    fixture.detectChanges();
  }

  function slide(input: HTMLInputElement, value: number): void {
    input.value = String(value);
    fire(input, 'input');
  }

  async function settle(): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve, 0));
    fixture.detectChanges();
  }

  /** Rotation of an element in degrees, read from its computed transform. */
  function angleOf(element: Element): number {
    const transform = getComputedStyle(element).transform;
    if (transform === 'none') return 0;
    const [a, b] = transform.slice(transform.indexOf('(') + 1).split(',').map(Number);
    return Math.round((Math.atan2(b, a) * 180) / Math.PI);
  }

  function findRule(match: (selector: string) => boolean): CSSStyleRule | null {
    for (const sheet of Array.from(document.styleSheets)) {
      for (const rule of Array.from(sheet.cssRules)) {
        if (rule instanceof CSSStyleRule && match(rule.selectorText)) return rule;
      }
    }
    return null;
  }

  afterEach(() => {
    fixture?.destroy();
    TestBed.inject(OverlayContainer).ngOnDestroy();
  });

  describe('data flow', () => {
    it('TB-01 TB-02 TB-05 shows what its inputs say and reports a toggle without deciding the new state', () => {
      const host = create();
      press('grid');
      expect(events()).toEqual([['gridToggle', undefined]]);
      // Nothing changes until the host feeds the new state back in.
      expect(tool('grid').getAttribute('aria-pressed')).toBe('true');
      host.grid = false;
      fixture.detectChanges();
      expect(tool('grid').getAttribute('aria-pressed')).toBe('false');
      press('hide-unselected');
      expect(events()[1]).toEqual(['hideUnselectedToggle', undefined]);
      expect(tool('hide-unselected').getAttribute('aria-pressed')).toBe('false');
      // Which overlay is open is the only state the toolbar keeps.
      expect(host.toolbar.openOverlay()).toBeNull();
    });

    it('TB-03 has the documented inputs with their defaults', () => {
      const bare = TestBed.createComponent(M3dToolbarComponent);
      bare.detectChanges();
      const toolbar = bare.componentInstance;
      expect(toolbar.gridVisible).toBeTrue();
      expect(toolbar.hideUnselected).toBeFalse();
      expect(toolbar.environment).toBe('studio');
      expect(toolbar.lightGroup).toBe('studio-standard');
      expect(toolbar.cameraSettings).toBeNull();
      expect(toolbar.worldCenterDepth).toBe(0);
      expect(toolbar.millimetersPerUnit).toBeNull();
      expect(toolbar.disabled).toBeFalse();
      expect(toolbar.environments).toBeNull();
      expect(toolbar.lightGroups).toBeNull();
      const element = bare.nativeElement as HTMLElement;
      expect(element.querySelector('[data-tool="grid"]')!.getAttribute('aria-pressed')).toBe('true');
      expect(element.querySelector('[data-tool="hide-unselected"]')!.getAttribute('aria-pressed')).toBe('false');
      bare.destroy();
    });

    it('TB-04 TB-17 TB-19 TB-24 sends one event for each of the seven actions', () => {
      create();
      press('reset');
      press('grid');
      press('hide-unselected');
      press('view');
      click(item('left'));
      press('environment');
      click(item('sunset'));
      press('light-group');
      click(item('dramatic'));
      press('camera');
      slide(control('focalLengthMm', 'range'), 50);
      expect(events()).toEqual([
        ['resetView', undefined],
        ['gridToggle', undefined],
        ['hideUnselectedToggle', undefined],
        ['viewPresetSelect', 'left'],
        ['environmentSelect', 'sunset'],
        ['lightGroupSelect', 'dramatic'],
        ['cameraSettingsChange', { focalLengthMm: 50 }],
      ]);
    });

    it('TB-06 TB-84 touches no storage, no network and starts no timer', () => {
      const calls = [
        spyOn(Storage.prototype, 'setItem').and.callThrough(),
        spyOn(Storage.prototype, 'getItem').and.callThrough(),
        spyOn(window, 'fetch').and.callThrough(),
        spyOn(XMLHttpRequest.prototype, 'open').and.callThrough(),
        spyOn(window, 'setTimeout').and.callThrough(),
        spyOn(window, 'setInterval').and.callThrough(),
      ];
      create({ feedback: true });
      tool('reset').dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
      fixture.detectChanges();
      for (const name of TOOLS) press(name);
      press('camera');
      slide(control('focalLengthMm', 'range'), 35);
      type(control('focalLengthMm', 'number'), '40');
      key(control('focalLengthMm', 'number'), 'Enter');
      press('environment');
      click(item('night'));
      press('light-group');
      key(document.activeElement!, 'Escape');
      for (const spy of calls) expect(spy).not.toHaveBeenCalled();
    });
  });

  describe('layout', () => {
    it('TB-07 TB-15 sits fixed at the bottom centre of the window', () => {
      create();
      const style = getComputedStyle(bar());
      const box = bar().getBoundingClientRect();
      expect(style.position).toBe('fixed');
      expect(style.bottom).toBe('16px');
      expect(window.innerHeight - box.bottom).toBeCloseTo(16, 0);
      expect(box.left + box.width / 2).toBeCloseTo(document.documentElement.clientWidth / 2, 0);
    });

    it('TB-08 TB-09 is a dark rounded bar with a shadow on layer 10', () => {
      create();
      const style = getComputedStyle(bar());
      expect(style.zIndex).toBe('10');
      expect(style.backgroundColor).toBe('rgb(35, 35, 35)');
      expect(style.padding).toBe('8px');
      expect(style.borderRadius).toBe('8px');
      expect(style.boxShadow).not.toBe('none');
    });

    it('TB-10 TB-12 TB-13 TB-14 seven tools in order, 16 px apart, each a 36 px square around a 20 px icon', () => {
      create();
      const tools = Array.from(bar().querySelectorAll<HTMLElement>('.m3d-toolbar__tool'));
      expect(tools.map((element) => element.dataset['tool'])).toEqual(TOOLS);
      const boxes = tools.map((element) => element.getBoundingClientRect());
      for (const box of boxes) expect([box.width, box.height]).toEqual([36, 36]);
      for (let index = 1; index < boxes.length; index++) {
        expect(boxes[index].left - boxes[index - 1].right).toBeCloseTo(16, 3);
        expect(boxes[index].top).toBe(boxes[0].top);
      }
      // 7 × 36 + 6 × 16 + 2 × 8
      expect(bar().getBoundingClientRect().width).toBeCloseTo(364, 3);
      const style = getComputedStyle(tools[0]);
      expect(style.padding).toBe('8px');
      expect(style.borderRadius).toBe('4px');
      const hover = findRule((selector) => selector.includes('.m3d-toolbar__tool') && selector.includes(':hover'));
      expect(hover!.style.background).toContain('rgb(64, 64, 64)');
      const icons = Array.from(bar().querySelectorAll<HTMLElement>('.m3d-toolbar__icon'));
      expect(icons.length).toBe(9);
      for (const icon of icons) {
        // Layout size: one of the grid icons is turned, which widens its bounding box.
        expect([icon.offsetWidth, icon.offsetHeight]).toEqual([20, 20]);
        const svg = icon.querySelector('svg')!;
        expect(svg.getAttribute('viewBox')).toBe('0 0 24 24');
        expect(svg.hasAttribute('preserveAspectRatio')).toBeFalse();
        expect([svg.clientWidth, svg.clientHeight]).toEqual([20, 20]);
      }
    });

    it('TB-11 stays narrower than the window and scrolls instead of squeezing its tools (scenario 2)', () => {
      create();
      expect(getComputedStyle(bar()).maxWidth).toBe(`${window.innerWidth - 32}px`);
      // The same rule with a margin that leaves 288 px, as in a 320 px wide window.
      bar().style.setProperty('--m3d-toolbar-viewport-margin', 'calc(100vw - 288px)');
      expect(bar().getBoundingClientRect().width).toBe(288);
      expect(getComputedStyle(bar()).overflowX).toBe('auto');
      expect(bar().scrollWidth).toBe(364);
      for (const name of TOOLS) expect(tool(name).getBoundingClientRect().width).toBe(36);
      bar().scrollLeft = 1000;
      expect(bar().scrollLeft).toBe(364 - 288);
    });
  });

  describe('reset and toggles', () => {
    it('TB-16 the reset tool is a button named "Reset view" whose look never changes (scenario 3)', () => {
      create();
      const reset = tool('reset');
      expect(reset.tagName).toBe('BUTTON');
      expect(reset.getAttribute('aria-label')).toBe('Reset view');
      expect(reset.querySelector('.m3d-toolbar__icon')!.getAttribute('data-icon')).toBe('reset');
      const before = reset.outerHTML;
      press('reset');
      expect(events()).toEqual([['resetView', undefined]]);
      expect(reset.outerHTML).toBe(before);
    });

    it('TB-18 TB-20 TB-22 the grid toggle follows its input and swaps two icons in the text color (scenario 4)', () => {
      const host = create();
      const grid = tool('grid');
      const [on, off] = Array.from(grid.querySelectorAll<HTMLElement>('.m3d-toolbar__icon'));
      expect([on.dataset['icon'], off.dataset['icon']]).toEqual(['grid', 'grid-off']);
      expect(grid.getAttribute('aria-label')).toBe('Grid');
      expect(grid.getAttribute('aria-pressed')).toBe('true');
      expect(grid.querySelector('.m3d-toolbar__swap')!.classList).toContain('m3d-toolbar__swap--on');
      expect(getComputedStyle(on).opacity).toBe('1');
      expect(getComputedStyle(off).opacity).toBe('0');
      for (const icon of [on, off]) {
        expect(getComputedStyle(icon.querySelector('svg')!).stroke).toBe(getComputedStyle(bar()).color);
      }
      // Both icons share one spot.
      expect(on.getBoundingClientRect()).toEqual(off.getBoundingClientRect());
      host.grid = false;
      fixture.detectChanges();
      expect(grid.getAttribute('aria-pressed')).toBe('false');
      expect(grid.querySelector('.m3d-toolbar__swap')!.classList).not.toContain('m3d-toolbar__swap--on');
    });

    it('TB-21 the grid icons cross-fade in 0.2 s and turn by 45 degrees', () => {
      create({ grid: true });
      let [on, off] = Array.from(tool('grid').querySelectorAll<HTMLElement>('.m3d-toolbar__icon'));
      for (const icon of [on, off]) {
        const style = getComputedStyle(icon);
        expect(style.transitionProperty).toBe('opacity, transform');
        expect(style.transitionDuration).toBe('0.2s, 0.2s');
        expect(style.transitionTimingFunction).toBe('cubic-bezier(0, 0, 0.2, 1), cubic-bezier(0, 0, 0.2, 1)');
      }
      // Shown: the grid icon is upright and the crossed one waits at −45°.
      expect([angleOf(on), angleOf(off)]).toEqual([0, -45]);
      fixture.destroy();
      create({ grid: false });
      [on, off] = Array.from(tool('grid').querySelectorAll<HTMLElement>('.m3d-toolbar__icon'));
      // Hidden: the grid icon waits at 45° and the crossed one is upright.
      expect([angleOf(on), angleOf(off)]).toEqual([45, 0]);
      expect([getComputedStyle(on).opacity, getComputedStyle(off).opacity]).toEqual(['0', '1']);
    });

    it('TB-23 TB-25 TB-26 TB-28 the hide toggle follows its input; its tooltip says what a press does (scenario 5)', () => {
      const host = create();
      const hide = tool('hide-unselected');
      const hover = (): void => {
        hide.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
        fixture.detectChanges();
      };
      const [hidden, shown] = Array.from(hide.querySelectorAll<HTMLElement>('.m3d-toolbar__icon'));
      expect([hidden.dataset['icon'], shown.dataset['icon']]).toEqual(['eye-off', 'eye']);
      expect(hide.getAttribute('aria-label')).toBe('Hide unselected meshes');
      expect(hide.getAttribute('aria-pressed')).toBe('false');
      expect([getComputedStyle(hidden).opacity, getComputedStyle(shown).opacity]).toEqual(['0', '1']);
      hover();
      expect(bubble()!.textContent).toBe('Hide unselected meshes');
      press('hide-unselected');
      expect(events()).toEqual([['hideUnselectedToggle', undefined]]);
      // On because the input says so, whether or not anything is selected in the viewer.
      host.hide = true;
      fixture.detectChanges();
      expect(hide.getAttribute('aria-pressed')).toBe('true');
      expect(hide.querySelector('.m3d-toolbar__swap')!.classList).toContain('m3d-toolbar__swap--on');
      hide.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' }));
      hover();
      expect(bubble()!.textContent).toBe('Show all meshes');
    });

    it('TB-27 the hide icons cross-fade in 0.2 s without turning', () => {
      create({ hide: true });
      const [hidden, shown] = Array.from(tool('hide-unselected').querySelectorAll<HTMLElement>('.m3d-toolbar__icon'));
      expect(hidden.getBoundingClientRect()).toEqual(shown.getBoundingClientRect());
      for (const icon of [hidden, shown]) {
        const style = getComputedStyle(icon);
        expect(style.transitionDuration).toBe('0.2s, 0.2s');
        expect(style.transform).toBe('none');
      }
      expect([getComputedStyle(hidden).opacity, getComputedStyle(shown).opacity]).toEqual(['1', '0']);
    });
  });

  describe('overlays', () => {
    it('TB-29 TB-30 TB-31 at most one of the four overlays is open; a trigger toggles its own (scenario 6)', () => {
      const host = create();
      expect(host.toolbar.openOverlay()).toBeNull();
      expect(bar().hasAttribute('data-open')).toBeFalse();
      const expected: [string, string][] = [
        ['view', 'view'],
        ['camera', 'camera'],
        ['environment', 'environment'],
        ['light-group', 'lightGroup'],
      ];
      for (const [name, overlay] of expected) {
        press(name);
        expect(host.toolbar.openOverlay()).toBe(overlay as ReturnType<typeof host.toolbar.openOverlay>);
        expect(bar().getAttribute('data-open')).toBe(overlay);
        expect(tool(name).getAttribute('aria-expanded')).toBe('true');
        expect(container()!.querySelectorAll('.m3d-toolbar-menu, .m3d-camera-panel').length).toBe(1);
        press(name);
        expect(host.toolbar.openOverlay()).toBeNull();
        expect(tool(name).getAttribute('aria-expanded')).toBe('false');
        expect(container()!.querySelectorAll('.m3d-toolbar-menu, .m3d-camera-panel').length).toBe(0);
      }
      // Opening one closes the other.
      press('view');
      press('camera');
      expect(host.toolbar.openOverlay()).toBe('camera');
      expect(menu()).toBeNull();
      expect(panel()).not.toBeNull();
    });

    it('TB-32 TB-33 a click elsewhere closes the overlay and still reaches what was clicked (scenarios 8, 9)', () => {
      const host = create();
      press('light-group');
      expect(document.querySelector('.cdk-overlay-backdrop')).toBeNull();
      // Something outside the toolbar, such as the 3D view.
      click((fixture.nativeElement as HTMLElement).querySelector('.outside')!);
      expect(host.outsideClicks).toBe(1);
      expect(host.toolbar.openOverlay()).toBeNull();
      expect(menu()).toBeNull();
      // Another tool: it does its job on the same click.
      press('view');
      press('grid');
      expect(events()).toEqual([['gridToggle', undefined]]);
      expect(host.toolbar.openOverlay()).toBeNull();
      // Another trigger: its overlay opens right away.
      press('view');
      press('environment');
      expect(host.toolbar.openOverlay()).toBe('environment');
      expect(menu()!.classList).toContain('m3d-toolbar-menu--environment');
      expect(container()!.querySelectorAll('.m3d-toolbar-menu').length).toBe(1);
      // A click inside the overlay is not a click elsewhere.
      click(menu()!);
      expect(host.toolbar.openOverlay()).toBe('environment');
    });

    it('TB-34 TB-35 TB-36 the overlay is centred above its trigger, 8 px away, outside the toolbar', async () => {
      create();
      for (const name of ['view', 'camera', 'environment', 'light-group']) {
        press(name);
        await settle();
        const overlay = (menu() ?? panel())!;
        const box = overlay.getBoundingClientRect();
        const origin = tool(name).getBoundingClientRect();
        expect(origin.top - box.bottom).toBeCloseTo(8, 0);
        expect(box.left + box.width / 2).toBeCloseTo(origin.left + origin.width / 2, 0);
        expect(bar().contains(overlay)).toBeFalse();
        expect(container()!.parentElement).toBe(document.body);
        press(name);
      }
      // No second position: without room above, the overlay still goes above its trigger.
      bar().style.setProperty('--m3d-toolbar-bottom', 'calc(100vh - 60px)');
      press('environment');
      await settle();
      const box = menu()!.getBoundingClientRect();
      expect(box.top).toBeLessThan(0);
      expect(tool('environment').getBoundingClientRect().top - box.bottom).toBeCloseTo(8, 0);
    });

    it('TB-35 an overlay near the edge of the window moves sideways to stay inside it (scenario 27)', async () => {
      const host = create();
      const width = document.documentElement.clientWidth;
      const edges = (): DOMRect => (menu() ?? panel())!.getBoundingClientRect();
      const gap = (name: string): number => tool(name).getBoundingClientRect().top - edges().bottom;

      // The bar against the right edge: the last trigger is 26 px from it, its menu is 192 px wide.
      Object.assign(bar().style, { left: 'auto', right: '0px', transform: 'none' });
      press('light-group');
      await settle();
      expect(edges().right).toBeCloseTo(width - 8, 0);
      expect(edges().width).toBe(192);
      expect(gap('light-group')).toBeCloseTo(8, 0);
      // A trigger with room keeps its overlay centered.
      press('view');
      await settle();
      const origin = tool('view').getBoundingClientRect();
      expect(edges().left + edges().width / 2).toBeCloseTo(origin.left + origin.width / 2, 0);

      // The bar partly beyond the left edge.
      Object.assign(bar().style, { left: '-150px', right: 'auto' });
      document.dispatchEvent(new Event('scroll'));
      await settle();
      expect(edges().left).toBeCloseTo(8, 0);
      expect(edges().width).toBe(112);
      expect(gap('view')).toBeCloseTo(8, 0);
      press('camera');
      await settle();
      expect(edges().left).toBeCloseTo(8, 0);
      expect(edges().width).toBe(288);

      // The distance to the edge is a setting.
      host.config = { viewportMargin: 20 };
      fixture.detectChanges();
      press('view');
      await settle();
      expect(edges().left).toBeCloseTo(20, 0);
    });

    it('TB-35 TB-37 a resize of the window moves the overlay back inside, without change detection', async () => {
      create();
      Object.assign(bar().style, { left: 'auto', right: '-60px', transform: 'none' });
      press('environment');
      await settle();
      const width = document.documentElement.clientWidth;
      expect(menu()!.getBoundingClientRect().right).toBeCloseTo(width - 8, 0);
      // The window did not really change; the bar moved, which is what a resize does to it.
      bar().style.right = '200px';
      let checks = 0;
      const count = (): void => void checks++;
      const zone = TestBed.inject(NgZone);
      const subscription = zone.onMicrotaskEmpty.subscribe(count);
      window.dispatchEvent(new Event('resize'));
      const origin = tool('environment').getBoundingClientRect();
      const box = menu()!.getBoundingClientRect();
      expect(box.left + box.width / 2).toBeCloseTo(origin.left + origin.width / 2, 0);
      expect(checks).toBe(0);
      subscription.unsubscribe();
      // Closing removes the listener.
      const removed = spyOn(window, 'removeEventListener').and.callThrough();
      press('environment');
      expect(removed.calls.allArgs().some(([name]) => name === 'resize')).toBeTrue();
    });

    it('TB-34 the gap above the trigger can be set', async () => {
      create({ config: { overlayOffset: 20 } });
      press('view');
      await settle();
      expect(tool('view').getBoundingClientRect().top - menu()!.getBoundingClientRect().bottom).toBeCloseTo(20, 0);
    });

    it('TB-37 the overlay follows its trigger when the page scrolls, the window resizes or the bar scrolls', async () => {
      create();
      press('light-group');
      await settle();
      const gap = (): number => tool('light-group').getBoundingClientRect().top - menu()!.getBoundingClientRect().bottom;
      const offCentre = (): number => {
        const box = menu()!.getBoundingClientRect();
        const origin = tool('light-group').getBoundingClientRect();
        return box.left + box.width / 2 - (origin.left + origin.width / 2);
      };
      expect(gap()).toBeCloseTo(8, 0);

      bar().style.setProperty('--m3d-toolbar-bottom', '116px');
      expect(gap()).not.toBeCloseTo(8, 0);
      document.dispatchEvent(new Event('scroll'));
      await settle();
      expect(gap()).toBeCloseTo(8, 0);

      bar().style.setProperty('--m3d-toolbar-bottom', '56px');
      window.dispatchEvent(new Event('resize'));
      await new Promise((resolve) => setTimeout(resolve, 80));
      await settle();
      expect(gap()).toBeCloseTo(8, 0);

      // The bar scrolls sideways when it is too narrow for its tools.
      bar().style.setProperty('--m3d-toolbar-viewport-margin', 'calc(100vw - 288px)');
      document.dispatchEvent(new Event('scroll'));
      await settle();
      expect(offCentre()).toBeCloseTo(0, 0);
      bar().scrollLeft = 0;
      bar().dispatchEvent(new Event('scroll'));
      await settle();
      const before = tool('light-group').getBoundingClientRect().left;
      bar().scrollLeft = 76;
      expect(tool('light-group').getBoundingClientRect().left).toBe(before - 76);
      bar().dispatchEvent(new Event('scroll'));
      await settle();
      expect(offCentre()).toBeCloseTo(0, 0);
    });

    it('TB-38 TB-45 picking a view preset reports it first, then closes the menu (scenario 7)', () => {
      const host = create();
      const openAtEvent: unknown[] = [];
      const record = host.record.bind(host);
      host.record = (name, value) => {
        openAtEvent.push(host.toolbar.openOverlay());
        record(name, value);
      };
      press('view');
      click(item('bottom'));
      expect(events()).toEqual([['viewPresetSelect', 'bottom']]);
      expect(openAtEvent).toEqual(['view']);
      expect(host.toolbar.openOverlay()).toBeNull();
      expect(menu()).toBeNull();
    });

    it('TB-39 changing camera fields keeps the panel open (scenario 14)', () => {
      const host = create({ feedback: true });
      press('camera');
      slide(control('focalLengthMm', 'range'), 30);
      type(control('sensorMm', 'number'), '24');
      key(control('sensorMm', 'number'), 'Enter');
      click(control('dofEnabled', 'switch'));
      fire(Object.assign(panel()!.querySelector<HTMLSelectElement>('[data-field="fitAxis"]')!, { value: 'horizontal' }), 'change');
      expect(cameraEvents().length).toBe(4);
      expect(host.toolbar.openOverlay()).toBe('camera');
      expect(panel()).not.toBeNull();
    });

    it('TB-40 Escape closes the overlay, and the next press opens it again (scenario 20)', () => {
      const host = create();
      press('view');
      const escape = key(document.activeElement!, 'Escape');
      expect(escape.defaultPrevented).toBeTrue();
      expect(menu()).toBeNull();
      expect(host.toolbar.openOverlay()).toBeNull();
      expect(tool('view').getAttribute('aria-expanded')).toBe('false');
      press('view');
      expect(host.toolbar.openOverlay()).toBe('view');
      expect(menu()).not.toBeNull();
      // Escape also works while the focus is still on the trigger.
      tool('view').focus();
      key(tool('view'), 'Escape');
      expect(host.toolbar.openOverlay()).toBeNull();
    });

    it('TB-41 menus and the camera panel are surfaces with a radius, a shadow and their own padding', () => {
      create();
      for (const name of ['view', 'environment', 'light-group']) {
        press(name);
        const style = getComputedStyle(menu()!);
        expect(style.backgroundColor).toBe('rgb(43, 43, 43)');
        expect(style.borderRadius).toBe('8px');
        expect(style.boxShadow).not.toBe('none');
        expect(style.padding).toBe('8px');
        press(name);
      }
      press('camera');
      const style = getComputedStyle(panel()!);
      expect(style.backgroundColor).toBe('rgb(43, 43, 43)');
      expect(style.borderRadius).toBe('8px');
      expect(style.boxShadow).not.toBe('none');
      expect(style.padding).toBe('16px');
    });

    it('TB-42 TB-86 a closed overlay leaves nothing behind and is rebuilt from the inputs of the moment', () => {
      const host = create();
      press('environment');
      expect(item('studio').getAttribute('aria-checked')).toBe('true');
      press('environment');
      expect(document.querySelector('.m3d-toolbar-menu')).toBeNull();
      expect(document.querySelector('.cdk-overlay-pane')).toBeNull();
      host.environment = 'sunset';
      fixture.detectChanges();
      press('environment');
      expect(item('studio').getAttribute('aria-checked')).toBe('false');
      expect(item('sunset').getAttribute('aria-checked')).toBe('true');
    });

    it('TB-43 TB-44 TB-46 the view menu lists six presets, 112 px wide, and marks none', () => {
      create();
      const trigger = tool('view');
      expect(trigger.getAttribute('aria-label')).toBe('View');
      expect(trigger.querySelector('.m3d-toolbar__icon')!.getAttribute('data-icon')).toBe('view');
      press('view');
      expect(menu()!.getBoundingClientRect().width).toBe(112);
      expect(items().map((element) => [element.textContent!.trim(), element.dataset['value']])).toEqual([
        ['Top', 'top'],
        ['Bottom', 'bottom'],
        ['Left', 'left'],
        ['Right', 'right'],
        ['Front', 'front'],
        ['Back', 'back'],
      ]);
      for (const element of items()) {
        expect(element.hasAttribute('aria-checked')).toBeFalse();
        expect(element.querySelector('.m3d-toolbar-menu__check')).toBeNull();
        expect(getComputedStyle(element).backgroundColor).toBe('rgba(0, 0, 0, 0)');
      }
    });
  });

  describe('camera panel', () => {
    it('TB-47 TB-48 TB-82 the camera trigger opens nothing without camera settings (scenario 13)', () => {
      const host = create({ camera: null });
      const trigger = tool('camera');
      expect(trigger.getAttribute('aria-label')).toBe('Camera');
      const svg = trigger.querySelector('svg')!;
      expect(trigger.querySelector('.m3d-toolbar__icon')!.getAttribute('data-icon')).toBe('camera');
      expect(getComputedStyle(svg).stroke).toBe('rgb(227, 227, 227)');
      expect(getComputedStyle(svg).strokeWidth).toBe('2px');
      expect(getComputedStyle(svg).fill).toBe('none');

      press('camera');
      expect(host.toolbar.openOverlay()).toBeNull();
      expect(document.querySelector('.cdk-overlay-pane')).toBeNull();
      // The press left no trace: the panel does not pop up once settings arrive.
      host.camera = cloneCameraSettings(DEFAULT_CAMERA_SETTINGS);
      fixture.detectChanges();
      expect(panel()).toBeNull();
      press('camera');
      expect(panel()).not.toBeNull();
      // And it goes away when the settings do.
      host.camera = null;
      fixture.detectChanges();
      expect(panel()).toBeNull();
      expect(host.toolbar.openOverlay()).toBeNull();
      // Other tools still work, and pressing the camera trigger closes another overlay.
      press('view');
      press('camera');
      expect(host.toolbar.openOverlay()).toBeNull();
      press('reset');
      expect(events()).toEqual([['resetView', undefined]]);
    });

    it('TB-49 TB-50 the panel is 288 px wide and lists its fields in order under a "Camera" title', () => {
      create();
      press('camera');
      const style = getComputedStyle(panel()!);
      expect(panel()!.getBoundingClientRect().width).toBe(288);
      expect(style.display).toBe('flex');
      expect(style.flexDirection).toBe('column');
      expect(style.rowGap).toBe('12px');
      expect(style.fontSize).toBe('14px');
      const title = panel()!.firstElementChild as HTMLElement;
      expect(title.textContent).toBe('Camera');
      expect(getComputedStyle(title).fontWeight).toBe('600');
      const order = Array.from(
        panel()!.querySelectorAll<HTMLElement>('[data-control], .m3d-camera-panel__divider, .m3d-camera-panel__hint'),
      ).map((element) => element.dataset['field'] ?? element.className.replace('m3d-camera-panel__', ''));
      expect(order).toEqual([
        'focalLengthMm',
        'focalLengthMm',
        'fitAxis',
        'sensorMm',
        'divider',
        'dofEnabled',
        'fNumber',
        'fNumber',
        'focusOnOrigin',
        'focusDistance',
        'hint',
      ]);
      // Small controls.
      for (const field of ['focalLengthMm', 'sensorMm', 'fNumber', 'focusDistance']) {
        expect(control(field, 'number').getBoundingClientRect().height).toBe(24);
      }
    });

    it('TB-51 TB-53 TB-54 focal length and f-stop each have a slider and a number box showing one value', () => {
      const host = create({ feedback: true });
      press('camera');
      const focalSlider = control('focalLengthMm', 'range');
      const focalBox = control('focalLengthMm', 'number');
      expect([focalSlider.min, focalSlider.max, focalSlider.step, focalSlider.value]).toEqual(['10', '80', '0.1', '23.5']);
      expect([focalBox.min, focalBox.max, focalBox.step, focalBox.value]).toEqual(['10', '80', '0.1', '23.5']);
      const fSlider = control('fNumber', 'range');
      const fBox = control('fNumber', 'number');
      expect([fSlider.min, fSlider.max, fSlider.step, fSlider.value]).toEqual(['1.4', '12', '0.1', '2.8']);
      expect([fBox.min, fBox.max, fBox.step, fBox.value]).toEqual(['1.4', '12', '0.1', '2.8']);
      const sensor = control('sensorMm', 'number');
      expect([sensor.min, sensor.max, sensor.step, sensor.value]).toEqual(['1', '100', '0.1', '36']);
      const focus = control('focusDistance', 'number');
      expect([focus.min, focus.max, focus.step]).toEqual(['0.001', '25', '0.01']);

      // A slider reports every step while it moves; the number box follows the input.
      for (const value of [30, 40.5, 50]) slide(focalSlider, value);
      expect(cameraEvents()).toEqual([{ focalLengthMm: 30 }, { focalLengthMm: 40.5 }, { focalLengthMm: 50 }]);
      expect(host.camera!.focalLengthMm).toBe(50);
      expect([focalSlider.value, focalBox.value]).toEqual(['50', '50']);
      // And the slider follows the number box.
      type(focalBox, '23.7');
      key(focalBox, 'Enter');
      expect([focalSlider.value, focalBox.value]).toEqual(['23.7', '23.7']);

      // Label and unit on the first line, slider and a 64 px number box on the second.
      const field = focalSlider.closest('.m3d-camera-panel__field')!;
      const [first, second] = Array.from(field.children);
      expect(first.querySelector('label')!.textContent).toBe('Focal Length');
      const unit = first.querySelector<HTMLElement>('.m3d-camera-panel__unit')!;
      expect(unit.textContent).toBe('mm');
      expect(getComputedStyle(unit).opacity).toBe('0.6');
      expect(unit.getBoundingClientRect().right).toBeCloseTo(field.getBoundingClientRect().right, 0);
      expect(focalBox.getBoundingClientRect().width).toBe(64);
      const row = second.getBoundingClientRect();
      expect(focalSlider.getBoundingClientRect().width).toBeCloseTo(row.width - 64 - 8, 0);
      expect(fSlider.closest('.m3d-camera-panel__field')!.querySelector('label')!.textContent).toBe('F-Stop');
    });

    it('TB-52 a number box reports on Enter or on leaving with a change, never while typing', () => {
      create({ feedback: true });
      press('camera');
      const box = control('focalLengthMm', 'number');
      type(box, '3');
      type(box, '35');
      expect(cameraEvents()).toEqual([]);
      // Leaving the box with a change.
      fire(box, 'change');
      expect(cameraEvents()).toEqual([{ focalLengthMm: 35 }]);
      // Enter, followed by the change event browsers send for it: one report.
      type(box, '40');
      key(box, 'Enter');
      fire(box, 'change');
      expect(cameraEvents()).toEqual([{ focalLengthMm: 35 }, { focalLengthMm: 40 }]);
      // Leaving without a change reports nothing.
      fire(box, 'blur');
      expect(cameraEvents().length).toBe(2);
      // An Enter that was not followed by a change event does not swallow the next change.
      type(box, '45');
      key(box, 'Enter');
      type(box, '46');
      fire(box, 'change');
      expect(cameraEvents().slice(2)).toEqual([{ focalLengthMm: 45 }, { focalLengthMm: 46 }]);
    });

    it('TB-55 a number outside its range is limited and shown; an empty box reports nothing (scenario 15)', () => {
      const host = create({ feedback: true });
      press('camera');
      const box = control('focalLengthMm', 'number');
      type(box, '200');
      key(box, 'Enter');
      expect(box.value).toBe('80');
      expect(cameraEvents()).toEqual([{ focalLengthMm: 80 }]);
      // Again, while the applied value is already 80: the box must not keep showing 200.
      type(box, '200');
      key(box, 'Enter');
      expect(box.value).toBe('80');
      expect(host.camera!.focalLengthMm).toBe(80);
      type(box, '');
      key(box, 'Enter');
      expect(cameraEvents().length).toBe(2);
      expect(box.value).toBe('80');
      // The same for the sensor size and the f-stop.
      const sensor = control('sensorMm', 'number');
      type(sensor, '0.2');
      key(sensor, 'Enter');
      expect(sensor.value).toBe('1');
      click(control('dofEnabled', 'switch'));
      const fStop = control('fNumber', 'number');
      type(fStop, '99');
      key(fStop, 'Enter');
      expect(fStop.value).toBe('12');
      type(fStop, '');
      fire(fStop, 'change');
      expect(cameraEvents().slice(2)).toEqual([{ sensorMm: 1 }, { dof: { enabled: true } }, { dof: { fNumber: 12 } }]);
    });

    it('TB-56 TB-57 sensor fit picks the axis and renames the sensor size (scenario 19)', () => {
      const host = create();
      press('camera');
      const select = panel()!.querySelector<HTMLSelectElement>('[data-field="fitAxis"]')!;
      const label = panel()!.querySelector<HTMLElement>('[data-role="sensor-label"]')!;
      const sensor = control('sensorMm', 'number');
      expect(select.getBoundingClientRect().width).toBe(112);
      expect(Array.from(select.options).map((option) => [option.textContent, option.value])).toEqual([
        ['Horizontal', 'horizontal'],
        ['Vertical', 'vertical'],
      ]);
      expect(select.value).toBe('vertical');
      expect(label.textContent!.trim()).toBe('Height');
      expect(sensor.type).toBe('number');
      expect(panel()!.querySelectorAll('[data-field="sensorMm"]').length).toBe(1);
      expect(sensor.nextElementSibling!.textContent).toBe('mm');

      select.value = 'horizontal';
      fire(select, 'change');
      expect(cameraEvents()).toEqual([{ fitAxis: 'horizontal' }]);
      // Still vertical until the input says otherwise.
      expect(select.value).toBe('vertical');
      host.camera = { ...host.camera!, fitAxis: 'horizontal' };
      fixture.detectChanges();
      expect(select.value).toBe('horizontal');
      expect(label.textContent!.trim()).toBe('Width');
      expect(sensor.value).toBe('36');
    });

    it('TB-58 TB-59 TB-83 the depth-of-field switch turns the three fields below it on and off (scenario 16)', () => {
      const host = create();
      press('camera');
      const toggle = control('dofEnabled', 'switch');
      // The color change is animated; read the end value.
      toggle.style.transition = 'none';
      const row = toggle.closest('label')!;
      const group = panel()!.querySelector<HTMLFieldSetElement>('.m3d-camera-panel__group')!;
      expect(toggle.getAttribute('role')).toBe('switch');
      expect(row.firstElementChild!.textContent).toBe('Depth of Field');
      expect(getComputedStyle(row.firstElementChild!).fontWeight).toBe('500');
      expect(row.lastElementChild).toBe(toggle);
      expect(row.getBoundingClientRect().width).toBeCloseTo(288 - 32, 0);
      expect(toggle.getBoundingClientRect().height).toBe(16);

      expect(toggle.checked).toBeFalse();
      expect(group.disabled).toBeTrue();
      expect(getComputedStyle(group).opacity).toBe('0.4');
      for (const [field, kind] of [['fNumber', 'range'], ['fNumber', 'number'], ['focusOnOrigin', 'checkbox'], ['focusDistance', 'number']]) {
        expect(group.contains(control(field, kind))).toBeTrue();
        expect(control(field, kind).matches(':disabled')).toBeTrue();
      }
      // Nothing above the switch is ever turned off.
      for (const field of ['focalLengthMm', 'sensorMm']) expect(control(field, 'number').matches(':disabled')).toBeFalse();

      // The whole row is the click target.
      click(row);
      expect(cameraEvents()).toEqual([{ dof: { enabled: true } }]);
      expect(toggle.checked).toBeFalse();
      host.camera = mergeCameraSettings(host.camera!, { dof: { enabled: true } }, 0);
      fixture.detectChanges();
      expect(toggle.checked).toBeTrue();
      expect(getComputedStyle(toggle).backgroundColor).toBe('rgb(14, 165, 233)');
      expect(group.disabled).toBeFalse();
      expect(getComputedStyle(group).opacity).toBe('1');
      expect(control('fNumber', 'number').matches(':disabled')).toBeFalse();
      expect(control('focusOnOrigin', 'checkbox').matches(':disabled')).toBeFalse();
      // Focus on the subject is on by default, so the distance stays off.
      expect(control('focusDistance', 'number').matches(':disabled')).toBeTrue();
    });

    it('TB-60 TB-61 TB-62 with focus on the subject the distance follows the world origin (scenario 17)', () => {
      const lens = mergeCameraSettings(cloneCameraSettings(DEFAULT_CAMERA_SETTINGS), { dof: { enabled: true } }, 0);
      const host = create({ camera: lens, depth: 15.297 });
      press('camera');
      const box = control('focusOnOrigin', 'checkbox');
      const row = box.closest('label')!;
      const distance = control('focusDistance', 'number');
      expect(box.type).toBe('checkbox');
      expect(row.firstElementChild).toBe(box);
      expect(row.lastElementChild!.textContent).toBe('Focus on subject');
      expect(getComputedStyle(box).accentColor).toBe('rgb(14, 165, 233)');
      expect(box.checked).toBeTrue();
      expect(distance.disabled).toBeTrue();
      expect(distance.value).toBe('0.382');
      // The depth changes when the camera stops moving.
      host.depth = 12;
      fixture.detectChanges();
      expect(distance.value).toBe('0.3');

      click(row);
      expect(cameraEvents()).toEqual([{ dof: { focusOnOrigin: false } }]);
      expect(box.checked).toBeTrue();
      host.camera = mergeCameraSettings(host.camera!, { dof: { focusOnOrigin: false } }, host.depth);
      fixture.detectChanges();
      expect(box.checked).toBeFalse();
      expect(distance.disabled).toBeFalse();
      // Now it shows the manual distance, which the viewer set to the depth of that moment.
      expect(distance.value).toBe('0.3');
      host.camera = mergeCameraSettings(host.camera!, { dof: { focusDistance: 15 } }, host.depth);
      fixture.detectChanges();
      expect(distance.value).toBe('0.375');
    });

    it('TB-63 TB-64 a typed focus distance is limited in meters and sent in world units (scenario 18)', () => {
      const lens = mergeCameraSettings(DEFAULT_CAMERA_SETTINGS, { dof: { enabled: true, focusOnOrigin: false } }, 15);
      create({ camera: lens, feedback: true });
      press('camera');
      const distance = control('focusDistance', 'number');
      expect(distance.getBoundingClientRect().width).toBe(80);
      expect(distance.nextElementSibling!.textContent).toBe('m');
      expect(panel()!.querySelector(`label[for="${distance.id}"]`)!.textContent).toBe('Focus Distance');
      expect(distance.value).toBe('0.375');

      type(distance, '0.5');
      key(distance, 'Enter');
      expect(cameraEvents()).toEqual([{ dof: { focusDistance: 20 } }]);
      expect(distance.value).toBe('0.5');
      type(distance, '0');
      key(distance, 'Enter');
      expect(distance.value).toBe('0.001');
      const floor = cameraEvents()[1] as { dof: { focusDistance: number } };
      expect(floor.dof.focusDistance).toBeCloseTo(0.04, 12);
      type(distance, '');
      key(distance, 'Enter');
      type(distance, 'abc');
      fire(distance, 'change');
      expect(cameraEvents().length).toBe(2);
      expect(distance.value).toBe('0.001');
    });

    it('TB-98 the focus distance stops at the far plane (scenario 25)', () => {
      const lens = mergeCameraSettings(DEFAULT_CAMERA_SETTINGS, { dof: { enabled: true, focusOnOrigin: false } }, 15);
      const host = create({ camera: lens, feedback: true });
      press('camera');
      const distance = control('focusDistance', 'number');
      type(distance, '100');
      key(distance, 'Enter');
      expect(distance.value).toBe('25');
      expect(cameraEvents()).toEqual([{ dof: { focusDistance: 1000 } }]);
      // The far plane is a setting, in world units.
      host.config = { focusMaxUnits: 400 };
      fixture.detectChanges();
      expect(distance.max).toBe('10');
      type(distance, '100');
      key(distance, 'Enter');
      expect(distance.value).toBe('10');
      expect(cameraEvents()[1]).toEqual({ dof: { focusDistance: 400 } });
      // The bound has the digits the field shows, so the limited value is never out of range.
      host.config = null;
      host.mm = 29.979738528249744;
      fixture.detectChanges();
      expect(distance.max).toBe('29.98');
      type(distance, '100000');
      key(distance, 'Enter');
      expect(distance.value).toBe('29.98');
      expect(distance.validity.rangeOverflow).toBeFalse();
      expect(cameraEvents()[2]).toEqual({ dof: { focusDistance: 1000 } });
    });

    it('TB-89 the conversion between meters and world units comes from the input (scenario 26)', () => {
      const lens = mergeCameraSettings(DEFAULT_CAMERA_SETTINGS, { dof: { enabled: true } }, 15);
      const host = create({ camera: lens, depth: 10, mm: 50 });
      press('camera');
      const distance = control('focusDistance', 'number');
      expect(distance.value).toBe('0.5');
      expect(distance.max).toBe('50');
      // A new model changes the factor while the panel is open.
      host.mm = 43.3;
      fixture.detectChanges();
      expect(distance.value).toBe('0.433');
      // Without a usable factor one world unit is 25 mm.
      for (const bad of [null, 0, Number.NaN]) {
        host.mm = bad;
        fixture.detectChanges();
        expect(distance.value).toBe('0.25');
      }
      host.camera = mergeCameraSettings(host.camera!, { dof: { focusOnOrigin: false, focusDistance: 15 } }, 10);
      host.mm = 50;
      fixture.detectChanges();
      type(distance, '0.5');
      key(distance, 'Enter');
      expect(cameraEvents()).toEqual([{ dof: { focusDistance: 10 } }]);
    });

    it('TB-65 a hint in small dimmed text closes the panel', () => {
      create();
      press('camera');
      const hint = panel()!.lastElementChild as HTMLElement;
      expect(hint.classList).toContain('m3d-camera-panel__hint');
      expect(hint.textContent!.length).toBeGreaterThan(20);
      expect(getComputedStyle(hint).fontSize).toBe('12px');
      expect(getComputedStyle(hint).opacity).toBe('0.6');
      // It is not part of the group that depth of field turns off.
      expect(hint.closest('fieldset')).toBeNull();
    });

    it('TB-66 TB-67 every camera event carries the one changed field, and the panel shows what comes back', () => {
      const host = create();
      press('camera');
      const slider = control('focalLengthMm', 'range');
      const box = control('focalLengthMm', 'number');
      slide(slider, 60);
      type(control('sensorMm', 'number'), '24');
      key(control('sensorMm', 'number'), 'Enter');
      click(control('dofEnabled', 'switch'));
      expect(cameraEvents()).toEqual([{ focalLengthMm: 60 }, { sensorMm: 24 }, { dof: { enabled: true } }]);
      for (const patch of cameraEvents()) expect(Object.keys(patch as object).length).toBe(1);
      // The host did not apply anything, so the panel is back on the input values.
      host.camera = cloneCameraSettings(host.camera!);
      fixture.detectChanges();
      expect([slider.value, box.value, control('sensorMm', 'number').value]).toEqual(['23.5', '23.5', '36']);
      expect(control('dofEnabled', 'switch').checked).toBeFalse();
      // The viewer may apply something else than what was asked for; that is what shows.
      host.camera = { ...host.camera!, focalLengthMm: 42 };
      fixture.detectChanges();
      expect([slider.value, box.value]).toEqual(['42', '42']);
      // A box the user is typing in is left alone until the input is confirmed.
      type(box, '7');
      host.camera = { ...host.camera!, sensorMm: 30 };
      fixture.detectChanges();
      expect(box.value).toBe('7');
      expect(control('sensorMm', 'number').value).toBe('30');
    });
  });

  describe('menus', () => {
    it('TB-68 TB-69 TB-70 TB-74 the environment menu lists the visible presets, 176 px wide (scenario 10)', () => {
      create({ environment: 'sunset' });
      const trigger = tool('environment');
      expect(trigger.getAttribute('aria-label')).toBe('Environment');
      expect(trigger.querySelector('.m3d-toolbar__icon')!.getAttribute('data-icon')).toBe('environment');
      press('environment');
      expect(menu()!.getBoundingClientRect().width).toBe(176);
      expect(items().map((element) => element.dataset['value'])).toEqual([
        'studio',
        'photo-studio',
        'sunset',
        'forest-sunrise',
        'overcast',
        'sunny',
        'beach-sunrise',
        'night',
      ]);
      expect(items().every((element) => element.textContent!.trim().length > 0)).toBeTrue();
      expect(items().filter((element) => element.getAttribute('aria-checked') === 'true').map((element) => element.dataset['value'])).toEqual([
        'sunset',
      ]);
    });

    it('TB-71 TB-72 TB-94 an icon per category; the current environment is highlighted and checked', () => {
      create({ environment: 'sunset' });
      press('environment');
      const icons = items().map((element) => element.querySelector<HTMLElement>('.m3d-toolbar-menu__icon')!);
      expect(icons.map((icon) => icon.dataset['icon'])).toEqual([
        'studio',
        'indoor',
        'outdoor',
        'outdoor',
        'outdoor',
        'outdoor',
        'outdoor',
        'outdoor',
      ]);
      for (const icon of icons) {
        const box = icon.getBoundingClientRect();
        expect([box.width, box.height]).toEqual([16, 16]);
        expect(icon.getAttribute('aria-hidden')).toBe('true');
        expect(icon.nextElementSibling!.getBoundingClientRect().left - box.right).toBeCloseTo(6, 3);
      }
      for (const element of items()) {
        const current = element.dataset['value'] === 'sunset';
        const style = getComputedStyle(element);
        expect(element.getAttribute('aria-checked')).toBe(String(current));
        expect(element.querySelector('.m3d-toolbar-menu__check') !== null).toBe(current);
        expect(style.backgroundColor).toBe(current ? 'rgb(0, 146, 184)' : 'rgba(0, 0, 0, 0)');
        expect(style.color).toBe(current ? 'rgb(255, 255, 255)' : 'rgb(227, 227, 227)');
      }
      expect(item('sunset').querySelector('.m3d-toolbar-menu__check')!.getAttribute('data-icon')).toBe('check');
    });

    it('TB-73 picking the current environment still reports it (scenario 11)', () => {
      const host = create({ environment: 'sunset' });
      press('environment');
      click(item('sunset'));
      expect(events()).toEqual([['environmentSelect', 'sunset']]);
      expect(host.toolbar.openOverlay()).toBeNull();
      press('environment');
      click(item('night'));
      expect(events()[1]).toEqual(['environmentSelect', 'night']);
      expect(menu()).toBeNull();
    });

    it('TB-75 TB-76 TB-78 TB-80 the light set menu lists the light groups, 192 px wide, and marks the current one (scenario 12)', () => {
      create({ lightGroup: 'studio-standard' });
      const trigger = tool('light-group');
      expect(trigger.getAttribute('aria-label')).toBe('Light set');
      expect(trigger.querySelector('.m3d-toolbar__icon')!.getAttribute('data-icon')).toBe('light');
      press('light-group');
      expect(menu()!.getBoundingClientRect().width).toBe(192);
      expect(items().map((element) => element.dataset['value'])).toEqual(['studio-standard', 'studio-dark', 'dramatic', 'clean-white']);
      for (const element of items()) {
        const current = element.dataset['value'] === 'studio-standard';
        expect(element.getAttribute('aria-checked')).toBe(String(current));
        expect(getComputedStyle(element).backgroundColor).toBe(current ? 'rgb(0, 146, 184)' : 'rgba(0, 0, 0, 0)');
        expect(element.querySelector('.m3d-toolbar-menu__check') !== null).toBe(current);
      }
    });

    it('TB-77 TB-79 a light group has an icon, shows its description on hover and focus, and reports its key', async () => {
      const host = create();
      press('light-group');
      const dramatic = item('dramatic');
      const icon = dramatic.querySelector<HTMLElement>('.m3d-toolbar-menu__icon')!;
      expect(icon.dataset['icon']).toBe('light');
      expect([icon.getBoundingClientRect().width, icon.getBoundingClientRect().height]).toEqual([16, 16]);
      const description = dramatic.getAttribute('aria-description')!;
      expect(description.length).toBeGreaterThan(10);

      dramatic.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
      await settle();
      expect(bubble()!.textContent).toBe(description);
      // Beside the item, on the side that has room, so the list stays readable.
      const beside = bubble()!.getBoundingClientRect();
      const row = dramatic.getBoundingClientRect();
      expect(beside.left >= row.right || beside.right <= row.left).toBeTrue();
      expect(beside.top + beside.height / 2).toBeCloseTo(row.top + row.height / 2, 0);
      expect(container()!.querySelectorAll('.m3d-tooltip').length).toBe(1);
      dramatic.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' }));
      fixture.detectChanges();
      expect(bubble()).toBeNull();
      key(document.activeElement!, 'ArrowDown');
      expect(bubble()!.textContent).toBe(item('studio-dark').getAttribute('aria-description'));

      click(dramatic);
      expect(events()).toEqual([['lightGroupSelect', 'dramatic']]);
      expect(host.toolbar.openOverlay()).toBeNull();
      expect(bubble()).toBeNull();
    });

    it('TB-87 TB-90 menus list what the host passes and the built-in lists otherwise', () => {
      const host = create({
        environments: [
          { key: 'studio', label: 'Lightbox', category: 'procedural' },
          { key: 'loft', label: 'Loft', category: 'indoor' },
        ],
        lightGroups: [{ key: 'flat', label: 'Flat', description: '' }],
        environment: 'loft',
        lightGroup: 'flat',
      });
      press('environment');
      expect(items().map((element) => [element.dataset['value'], element.textContent!.trim()])).toEqual([
        ['studio', 'Lightbox'],
        ['loft', 'Loft'],
      ]);
      expect(item('loft').getAttribute('aria-checked')).toBe('true');
      press('light-group');
      expect(items().map((element) => element.dataset['value'])).toEqual(['flat']);
      expect(item('flat').hasAttribute('aria-description')).toBeFalse();
      // An empty description shows no tooltip.
      item('flat').dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
      fixture.detectChanges();
      expect(bubble()).toBeNull();
      press('light-group');

      // A new list is used the next time the menu opens.
      host.environments = [{ key: 'studio', label: 'Only one', category: 'procedural' }];
      fixture.detectChanges();
      press('environment');
      expect(items().length).toBe(1);
      press('environment');
      host.environments = null;
      host.lightGroups = null;
      fixture.detectChanges();
      press('environment');
      expect(items().length).toBe(8);
      press('light-group');
      expect(items().length).toBe(4);
    });

    it('TB-91 menus, items, the camera panel and the triggers carry their roles', () => {
      create();
      expect(bar().getAttribute('role')).toBe('toolbar');
      expect(bar().getAttribute('aria-label')).toBe('Viewer toolbar');
      const popups: [string, string][] = [
        ['view', 'menu'],
        ['camera', 'dialog'],
        ['environment', 'menu'],
        ['light-group', 'menu'],
      ];
      for (const [name, popup] of popups) {
        expect(tool(name).getAttribute('aria-haspopup')).toBe(popup);
        expect(tool(name).getAttribute('aria-expanded')).toBe('false');
      }
      for (const name of ['reset', 'grid', 'hide-unselected']) expect(tool(name).hasAttribute('aria-haspopup')).toBeFalse();

      press('view');
      expect(menu()!.getAttribute('role')).toBe('menu');
      expect(menu()!.getAttribute('aria-label')).toBe('View');
      expect(items().every((element) => element.getAttribute('role') === 'menuitem')).toBeTrue();
      for (const name of ['environment', 'light-group']) {
        press(name);
        expect(menu()!.getAttribute('role')).toBe('menu');
        expect(items().every((element) => element.getAttribute('role') === 'menuitemradio')).toBeTrue();
      }
      press('camera');
      expect(panel()!.getAttribute('role')).toBe('dialog');
      const title = document.getElementById(panel()!.getAttribute('aria-labelledby')!)!;
      expect(title.textContent).toBe('Camera');
      // Every control of the panel has a name.
      for (const element of Array.from(panel()!.querySelectorAll<HTMLElement>('input, select'))) {
        const named =
          element.hasAttribute('aria-label') ||
          (element.id !== '' && panel()!.querySelector(`label[for="${element.id}"]`) !== null) ||
          element.closest('label') !== null;
        expect(named).withContext(element.dataset['field'] ?? '').toBeTrue();
      }
      expect(control('focalLengthMm', 'range').getAttribute('aria-label')).toBe('Focal Length (mm)');
      expect(control('focalLengthMm', 'number').getAttribute('aria-label')).toBe('Focal Length (mm)');
    });

    it('TB-92 TB-93 TB-95 arrow keys, Home and End move through a menu; Escape and Tab return to the trigger (scenario 23)', () => {
      const host = create({ lightGroup: 'dramatic' });
      const trigger = tool('light-group');
      trigger.focus();
      press('light-group');
      // The focus moves to the current choice.
      expect(document.activeElement).toBe(item('dramatic'));
      expect(key(document.activeElement!, 'ArrowDown').defaultPrevented).toBeTrue();
      expect(document.activeElement).toBe(item('clean-white'));
      key(document.activeElement!, 'ArrowDown');
      expect(document.activeElement).toBe(item('studio-standard'));
      key(document.activeElement!, 'ArrowUp');
      expect(document.activeElement).toBe(item('clean-white'));
      key(document.activeElement!, 'Home');
      expect(document.activeElement).toBe(item('studio-standard'));
      key(document.activeElement!, 'End');
      expect(document.activeElement).toBe(item('clean-white'));
      // Items are native buttons, so Enter and the space bar pick the focused one.
      for (const element of items()) {
        expect([element.tagName, element.type, element.tabIndex]).toEqual(['BUTTON', 'button', -1]);
      }
      key(document.activeElement!, 'Escape');
      expect(menu()).toBeNull();
      expect(document.activeElement).toBe(trigger);

      // Tab leaves the menu and continues from the trigger.
      press('light-group');
      const tab = key(document.activeElement!, 'Tab');
      expect(tab.defaultPrevented).toBeFalse();
      expect(host.toolbar.openOverlay()).toBeNull();
      expect(document.activeElement).toBe(trigger);

      // Picking an item and pressing the trigger again also return the focus.
      press('light-group');
      click(item('studio-dark'));
      expect(document.activeElement).toBe(trigger);
      press('light-group');
      press('light-group');
      expect(document.activeElement).toBe(trigger);

      // A menu without a current choice starts on its first item; the camera panel on its first control.
      press('view');
      expect(document.activeElement).toBe(item('top'));
      press('camera');
      expect(document.activeElement).toBe(control('focalLengthMm', 'range'));

      // A click elsewhere closes without moving the focus to the trigger.
      click((fixture.nativeElement as HTMLElement).querySelector('.outside')!);
      expect(host.toolbar.openOverlay()).toBeNull();
      expect(document.activeElement).not.toBe(tool('camera'));
    });
  });

  describe('disabling and lifetime', () => {
    it('TB-81 TB-88 a disabled toolbar turns every tool off and closes what is open (scenario 22)', () => {
      const host = create();
      // Tools never turn themselves off: no model and no selection are the business of the host.
      for (const name of TOOLS) expect(tool(name).disabled).toBeFalse();
      press('environment');
      tool('environment').focus();
      host.disabled = true;
      fixture.detectChanges();
      expect(menu()).toBeNull();
      expect(host.toolbar.openOverlay()).toBeNull();
      expect(bar().getAttribute('aria-disabled')).toBe('true');
      for (const name of TOOLS) {
        expect(tool(name).disabled).toBeTrue();
        expect(getComputedStyle(tool(name)).opacity).toBe('0.4');
        press(name);
      }
      expect(events()).toEqual([]);
      expect(host.toolbar.openOverlay()).toBeNull();
      expect(document.querySelector('.cdk-overlay-pane')).toBeNull();

      host.disabled = false;
      fixture.detectChanges();
      expect(bar().hasAttribute('aria-disabled')).toBeFalse();
      for (const name of TOOLS) expect(tool(name).disabled).toBeFalse();
      press('reset');
      expect(events()).toEqual([['resetView', undefined]]);
    });

    it('TB-85 destroying the toolbar removes its overlay and its tooltip (scenario 21)', () => {
      create();
      press('light-group');
      tool('reset').dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
      fixture.detectChanges();
      expect(menu()).not.toBeNull();
      expect(bubble()).not.toBeNull();
      fixture.destroy();
      expect(document.querySelector('.m3d-toolbar-menu')).toBeNull();
      expect(document.querySelector('.m3d-tooltip')).toBeNull();
      expect(document.querySelector('.cdk-overlay-pane')).toBeNull();
    });

    it('TB-96 every tool has a tooltip, and a trigger hides its own while its overlay is open', () => {
      const host = create();
      const hover = (name: string): string | null => {
        tool(name).dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
        fixture.detectChanges();
        const text = bubble()?.textContent ?? null;
        tool(name).dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' }));
        fixture.detectChanges();
        return text;
      };
      expect(TOOLS.map(hover)).toEqual([
        'Reset view',
        'Hide grid',
        'Hide unselected meshes',
        'View',
        'Camera',
        'Environment',
        'Light set',
      ]);
      host.grid = false;
      fixture.detectChanges();
      expect(hover('grid')).toBe('Show grid');
      // Every tool has a name for assistive technology as well.
      expect(TOOLS.map((name) => tool(name).getAttribute('aria-label'))).toEqual([
        'Reset view',
        'Grid',
        'Hide unselected meshes',
        'View',
        'Camera',
        'Environment',
        'Light set',
      ]);

      tool('view').dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
      fixture.detectChanges();
      expect(bubble()).not.toBeNull();
      press('view');
      expect(bubble()).toBeNull();
      expect(hover('view')).toBeNull();
      expect(hover('camera')).toBe('Camera');
    });

    it('TB-96 texts can be replaced', () => {
      create({ labels: { resetView: 'Home', viewFront: 'Face', toolbar: 'Tools' } });
      expect(tool('reset').getAttribute('aria-label')).toBe('Home');
      expect(bar().getAttribute('aria-label')).toBe('Tools');
      // What is not replaced keeps its default.
      expect(tool('camera').getAttribute('aria-label')).toBe('Camera');
      press('view');
      expect(item('front').textContent!.trim()).toBe('Face');
    });
  });
});
