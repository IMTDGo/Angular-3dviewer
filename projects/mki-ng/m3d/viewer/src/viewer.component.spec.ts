import { Component, NgZone, PLATFORM_ID, ViewChild } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import {
  FEATURE_MATERIAL,
  PanelStateStore,
  SelectionStore,
  type ModelLoadedInfo,
  type ModelSource,
  type SelectionChange,
  type ViewerCoreOptions,
} from '@mki-ng/m3d/engine';
import {
  createFakeFetch,
  createFakeRenderer,
  FrameQueue,
  scenarioModel,
  type FakeRenderer,
} from '../../engine/src/viewer/test-kit.spec';
import { M3D_VIEWER_OPTIONS, M3dViewerComponent } from './viewer.component';

@Component({
  imports: [M3dViewerComponent],
  template: `
    <div style="position: relative; width: 400px; height: 300px">
      <m3d-viewer
        [model]="model"
        [emptyTitle]="title"
        [emptyDescription]="description"
        [emptyActionLabel]="action"
        [selection]="selection"
        [panels]="panels"
        (modelRequest)="requests = requests + 1"
        (modelLoad)="loads.push($event)"
        (selectionChange)="onSelection($event)"
        (hiddenPartsChange)="hidden.push($event)"
      />
    </div>
  `,
})
class HostComponent {
  model: ModelSource | null = null;
  title = 'No model loaded';
  description = 'Load a 3D model to get started.';
  action = 'Load model';
  requests = 0;
  loads: ModelLoadedInfo[] = [];
  selection = new SelectionStore();
  panels = new PanelStateStore();
  selections: SelectionChange[] = [];
  selectionZones: boolean[] = [];
  hidden: string[][] = [];
  onSelection(change: SelectionChange): void {
    this.selections.push(change);
    this.selectionZones.push(NgZone.isInAngularZone());
  }
  @ViewChild(M3dViewerComponent, { static: true }) viewer!: M3dViewerComponent;
}

describe('M3dViewerComponent', () => {
  let frames: FrameQueue;
  let renderer: FakeRenderer;
  let zoneAtFrameRequest: boolean[];
  let fixture: ComponentFixture<HostComponent>;

  function create(extra: ViewerCoreOptions = {}, platform = 'browser'): HTMLElement {
    frames = new FrameQueue();
    renderer = createFakeRenderer();
    zoneAtFrameRequest = [];
    const options: ViewerCoreOptions = {
      createRenderer: () => renderer,
      // The fake renderer cannot run the studio lighting.
      lighting: null,
      requestFrame: (callback) => {
        zoneAtFrameRequest.push(NgZone.isInAngularZone());
        return frames.request(callback);
      },
      cancelFrame: frames.cancel,
      ...extra,
    };
    TestBed.configureTestingModule({
      providers: [
        { provide: M3D_VIEWER_OPTIONS, useValue: options },
        { provide: PLATFORM_ID, useValue: platform },
      ],
    });
    fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    return (fixture.nativeElement as HTMLElement).querySelector('m3d-viewer')!;
  }

  afterEach(() => fixture?.destroy());

  it('VW-01 is a single component whose canvas fills its container', () => {
    const element = create();
    expect(element.classList).toContain('m3d-viewer');
    expect([element.clientWidth, element.clientHeight]).toEqual([400, 300]);
    const host = element.querySelector<HTMLElement>('.m3d-viewer__canvas')!;
    expect([host.clientWidth, host.clientHeight]).toEqual([400, 300]);
    expect(renderer.domElement.parentElement).toBe(host);
    expect(fixture.componentInstance.viewer.core!.camera!.aspect).toBeCloseTo(400 / 300, 12);
  });

  it('VW-02 VW-277 without a model source shows icon, title, description and action, top to bottom', () => {
    const element = create();
    const layer = element.querySelector('.m3d-viewer__empty')!;
    expect(Array.from(layer.children).map((child) => child.classList[0])).toEqual([
      'm3d-viewer__empty-icon',
      'm3d-viewer__empty-copy',
      'm3d-viewer__empty-action',
    ]);
    expect(Array.from(layer.querySelector('.m3d-viewer__empty-copy')!.children).map((child) => child.classList[0])).toEqual([
      'm3d-viewer__empty-title',
      'm3d-viewer__empty-text',
    ]);
    expect(element.getAttribute('data-has-model')).toBe('false');
  });

  it('VW-09 VW-10 the empty-state action asks the host for a model and opens nothing itself', () => {
    const element = create();
    element.querySelector<HTMLButtonElement>('.m3d-viewer__empty-action')!.click();
    expect(fixture.componentInstance.requests).toBe(1);
    expect(element.querySelector('input, dialog')).toBeNull();
  });

  it('VW-16 creates no renderer, scene or listener outside a browser', () => {
    const element = create({}, 'server');
    expect(fixture.componentInstance.viewer.core).toBeNull();
    expect(element.querySelector('canvas')).toBeNull();
    expect(frames.requested).toBe(0);
    expect(element.querySelector('.m3d-viewer__empty-title')!.textContent).toContain('No model loaded');
  });

  it('VW-55 starts the render loop outside change detection', () => {
    create();
    frames.step(2);
    expect(zoneAtFrameRequest.length).toBe(3);
    expect(zoneAtFrameRequest[0]).toBeFalse();
  });

  it('VW-72 VW-99 VW-284 a model source is loaded, removes the empty state, and null clears it', () => {
    const element = create();
    const host = fixture.componentInstance;
    host.model = { src: scenarioModel(), unitCm: 100 };
    fixture.detectChanges();
    expect(host.loads.map((info) => info.partKeys)).toEqual([['Block']]);
    expect(host.viewer.state().hasModel).toBeTrue();
    expect(element.querySelector('.m3d-viewer__empty')).toBeNull();
    expect(element.getAttribute('data-has-model')).toBe('true');

    host.model = null;
    fixture.detectChanges();
    expect(host.viewer.state().hasModel).toBeFalse();
    expect(element.querySelector('.m3d-viewer__empty')).not.toBeNull();
  });

  it('VW-18 a model source bound before the view exists is loaded once the view is ready', () => {
    TestBed.overrideComponent(HostComponent, { set: {} });
    frames = new FrameQueue();
    renderer = createFakeRenderer();
    TestBed.configureTestingModule({
      providers: [
        {
          provide: M3D_VIEWER_OPTIONS,
          useValue: { createRenderer: () => renderer, lighting: null, requestFrame: frames.request, cancelFrame: frames.cancel },
        },
      ],
    });
    fixture = TestBed.createComponent(HostComponent);
    fixture.componentInstance.model = scenarioModel();
    fixture.detectChanges();
    expect(fixture.componentInstance.viewer.state().hasModel).toBeTrue();
    fixture.detectChanges();
    expect(fixture.componentInstance.loads.length).toBe(1);
  });

  it('VW-276 the empty state covers the whole view over the canvas, on rgb(30, 30, 30), centered', () => {
    const element = create();
    const layer = element.querySelector<HTMLElement>('.m3d-viewer__empty')!;
    const style = getComputedStyle(layer);
    expect([layer.offsetWidth, layer.offsetHeight]).toEqual([400, 300]);
    expect(style.backgroundColor).toBe('rgb(30, 30, 30)');
    expect([style.alignItems, style.justifyContent]).toEqual(['center', 'center']);
    expect(style.pointerEvents).not.toBe('none');
    const canvas = element.querySelector('.m3d-viewer__canvas')!;
    expect(canvas.compareDocumentPosition(layer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const rect = layer.getBoundingClientRect();
    expect(document.elementFromPoint(rect.left + 5, rect.top + 5)).toBe(layer);
  });

  it('VW-278 VW-279 VW-280 sizes the icon, the texts and the action as specified', () => {
    const element = create();
    const icon = element.querySelector<SVGElement>('.m3d-viewer__empty-icon')!;
    const iconBox = icon.getBoundingClientRect();
    expect([iconBox.width, iconBox.height]).toEqual([96, 96]);
    expect(icon.getAttribute('aria-hidden')).toBe('true');

    const title = getComputedStyle(element.querySelector('.m3d-viewer__empty-title')!);
    const text = getComputedStyle(element.querySelector('.m3d-viewer__empty-text')!);
    expect([title.fontSize, title.fontWeight, title.textAlign]).toEqual(['20px', '500', 'center']);
    expect([text.fontSize, text.textAlign]).toEqual(['14px', 'center']);
    expect(text.color).toBe(getComputedStyle(icon).color);
    expect(text.color).not.toBe(title.color);

    const action = element.querySelector<HTMLButtonElement>('.m3d-viewer__empty-action')!;
    const actionIcon = action.querySelector('svg')!.getBoundingClientRect();
    expect([actionIcon.width, actionIcon.height]).toEqual([20, 20]);
    expect(action.firstElementChild!.tagName.toLowerCase()).toBe('svg');
    expect(action.getBoundingClientRect().height).toBe(48);
  });

  it('VW-281 the host sets the title, the description and the action label', () => {
    const element = create();
    const host = fixture.componentInstance;
    host.title = 'Nothing here';
    host.description = 'Pick a file.';
    host.action = 'Choose';
    fixture.detectChanges();
    expect(element.querySelector('.m3d-viewer__empty-title')!.textContent).toBe('Nothing here');
    expect(element.querySelector('.m3d-viewer__empty-text')!.textContent).toBe('Pick a file.');
    expect(element.querySelector('.m3d-viewer__empty-action')!.textContent!.trim()).toBe('Choose');
    element.querySelector<HTMLButtonElement>('.m3d-viewer__empty-action')!.click();
    expect(host.requests).toBe(1);
  });

  it('VW-07 VW-282 VW-283 while loading shows only the progress text and a 256 pixel bar (scenario 3)', () => {
    const element = create();
    fixture.componentInstance.viewer.setLoading(true, 50);
    fixture.detectChanges();
    const layer = element.querySelector('.m3d-viewer__empty')!;
    expect(layer.querySelector('.m3d-viewer__empty-icon, .m3d-viewer__empty-title, .m3d-viewer__empty-action')).toBeNull();
    const text = layer.querySelector<HTMLElement>('.m3d-viewer__progress-text')!;
    expect(text.textContent).toBe('Loading model... 50%');
    expect(getComputedStyle(text).fontSize).toBe('14px');
    const bar = layer.querySelector<HTMLProgressElement>('progress')!;
    expect(bar.getBoundingClientRect().width).toBe(256);
    expect([bar.max, bar.value]).toEqual([100, 50]);
    expect(element.getAttribute('data-loading')).toBe('true');
  });

  it('VW-77 VW-283 the progress of a download shows up while it runs', async () => {
    const fake = createFakeFetch({ 'model.glb': { data: new ArrayBuffer(200), chunks: [100, 100], hold: true } });
    const element = create({ fetch: fake.fetch });
    fixture.componentInstance.model = 'model.glb';
    fixture.detectChanges();
    expect(element.querySelector('.m3d-viewer__progress-text')!.textContent).toBe('Loading model... 0%');
    const seen: number[] = [];
    fixture.componentInstance.viewer.core!.on('stateChange', (state) => seen.push(state.progress));
    fake.release('model.glb');
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(seen).toContain(50);
  });

  it('VW-14 VW-156 shares the selection store of the host and reports what the view shows as selected', () => {
    const element = create();
    const host = fixture.componentInstance;
    host.model = scenarioModel();
    fixture.detectChanges();
    expect(host.viewer.core!.selection).toBe(host.selection);
    expect(host.viewer.core!.panels).toBe(host.panels);

    host.panels.expand(FEATURE_MATERIAL);
    host.selection.select('Block');
    expect(host.selections).toEqual([{ activeKey: 'Block', selectedKeys: ['Block'] }]);
    // Outputs are delivered inside change detection, although the viewer runs outside it.
    expect(host.selectionZones).toEqual([true]);

    expect(element.getAttribute('data-hide-unselected')).toBe('off');
    host.viewer.toggleHideUnselected();
    fixture.detectChanges();
    expect(host.viewer.state().hideUnselected).toBeTrue();
    expect(element.getAttribute('data-hide-unselected')).toBe('on');
  });

  it('VW-199 reports the parts that are not shown', () => {
    create();
    const host = fixture.componentInstance;
    const model = scenarioModel();
    model.add(model.children[0]!.clone());
    host.model = model;
    fixture.detectChanges();
    host.panels.expand(FEATURE_MATERIAL);
    host.selection.select('Block');
    host.viewer.setHideUnselected(true);
    expect(host.hidden).toEqual([['Block#2']]);
  });

  it('VW-339 destroying the component releases the viewer', () => {
    create();
    const core = fixture.componentInstance.viewer.core!;
    fixture.destroy();
    expect(renderer.disposed).toBeTrue();
    expect(frames.pending).toBe(0);
    expect(core.scene).toBeNull();
    expect(fixture.componentInstance.viewer.core).toBeNull();
  });
});
