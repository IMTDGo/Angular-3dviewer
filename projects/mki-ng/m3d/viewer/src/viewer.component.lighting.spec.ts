import { Component, NgZone, ViewChild } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import {
  StudioLighting,
  environmentSourceFromBaseUrl,
  type EnvironmentError,
  type EnvironmentSource,
  type LightingState,
  type ViewerCoreOptions,
} from '@mki-ng/m3d/engine';
import { fakeFetch, flatHdrImage, settle, waitFor, type FakeFetch } from '../../engine/src/lighting/lighting-kit.spec';
import { createFakeRenderer, FrameQueue } from '../../engine/src/viewer/test-kit.spec';
import { M3D_VIEWER_OPTIONS, M3dViewerComponent } from './viewer.component';

const SUNSET = 'hdri/venice_sunset_1k.hdr';

@Component({
  imports: [M3dViewerComponent],
  template: `
    <div style="position: relative; width: 200px; height: 150px">
      <m3d-viewer
        [environment]="environment"
        [lightGroup]="lightGroup"
        [environmentSource]="source"
        (lightingChange)="onLighting($event)"
        (environmentError)="errors.push($event)"
      />
    </div>
  `,
})
class HostComponent {
  environment: string | null = null;
  lightGroup: string | null = null;
  source: EnvironmentSource | null = environmentSourceFromBaseUrl('hdri');
  changes: LightingState[] = [];
  changeZones: boolean[] = [];
  errors: EnvironmentError[] = [];
  onLighting(state: LightingState): void {
    this.changes.push(state);
    this.changeZones.push(NgZone.isInAngularZone());
  }
  @ViewChild(M3dViewerComponent, { static: true }) viewer!: M3dViewerComponent;
}

describe('M3dViewerComponent lighting', () => {
  let fixture: ComponentFixture<HostComponent>;
  let net: FakeFetch;
  let frames: FrameQueue;

  /** Creates the host without starting the view, so inputs can be set first. */
  function prepare(extra: ViewerCoreOptions = {}): HostComponent {
    net = fakeFetch();
    frames = new FrameQueue();
    const options: ViewerCoreOptions = {
      requestFrame: frames.request,
      cancelFrame: frames.cancel,
      lightingOptions: { fetch: net.fetch, decodeHdr: () => flatHdrImage(1, 0.5, 0.25), devicePixelRatio: () => 1 },
      ...extra,
    };
    TestBed.configureTestingModule({ providers: [{ provide: M3D_VIEWER_OPTIONS, useValue: options }] });
    fixture = TestBed.createComponent(HostComponent);
    return fixture.componentInstance;
  }

  /** Starts the view. Returns false, with the test marked pending, when there is no WebGL. */
  function start(): boolean {
    fixture.detectChanges();
    if (fixture.componentInstance.viewer.initError()) {
      pending('WebGL is not available in this browser');
      return false;
    }
    fixture.detectChanges();
    return true;
  }

  function hostElement(): HTMLElement {
    return (fixture.nativeElement as HTMLElement).querySelector('m3d-viewer')!;
  }

  afterEach(() => fixture?.destroy());

  it('LR-188 offers the menu data and shows the keys in use', () => {
    const host = prepare();
    if (!start()) return;
    const viewer = host.viewer;
    expect(viewer.lighting()).toEqual({ environment: 'studio', lightGroup: 'studio-standard', environmentLoading: false, degraded: false });
    expect(viewer.environments().map((option) => option.key)).toEqual([
      'studio',
      'photo-studio',
      'sunset',
      'forest-sunrise',
      'overcast',
      'sunny',
      'beach-sunrise',
      'night',
    ]);
    expect(viewer.lightGroups().map((option) => option.key)).toEqual(['studio-standard', 'studio-dark', 'dramatic', 'clean-white']);
    const element = hostElement();
    expect(element.getAttribute('data-environment')).toBe('studio');
    expect(element.getAttribute('data-light-group')).toBe('studio-standard');
    expect(element.getAttribute('data-environment-loading')).toBe('false');
  });

  it('LR-152 without an environment source only the generated environment is offered', () => {
    const host = prepare();
    host.source = null;
    if (!start()) return;
    expect(host.viewer.environments().map((option) => option.key)).toEqual(['studio']);
  });

  it('LR-379 an environment and a light group bound before the view exists are in effect when it starts', () => {
    const host = prepare();
    host.environment = 'room-legacy';
    host.lightGroup = 'dramatic';
    if (!start()) return;
    expect(host.viewer.lighting()).toEqual({ environment: 'room-legacy', lightGroup: 'dramatic', environmentLoading: false, degraded: false });
    const settings = (host.viewer.core!.lighting as StudioLighting).settings;
    expect([settings.env.source, settings.tone.exposure, settings.studio.rim.power]).toEqual(['room-legacy', 1.05, 16]);
  });

  it('LR-178 a changed input or a method call selects, and the change is announced inside the Angular zone', async () => {
    const host = prepare();
    if (!start()) return;
    host.changes.length = 0;

    host.lightGroup = 'clean-white';
    fixture.detectChanges();
    expect(host.changes.map((state) => state.lightGroup)).toEqual(['clean-white']);
    expect(host.changeZones).toEqual([true]);
    fixture.detectChanges();
    expect(hostElement().getAttribute('data-light-group')).toBe('clean-white');

    host.environment = 'room-legacy';
    fixture.detectChanges();
    expect(host.viewer.lighting()!.environment).toBe('room-legacy');

    expect(await host.viewer.selectLightGroup('dramatic')).toBeTrue();
    expect(host.viewer.lighting()!.lightGroup).toBe('dramatic');
    expect(await host.viewer.selectEnvironment('nowhere')).toBeFalse();
  });

  it('LR-376 LR-377 shows that an environment image is loading, then that it is in use', async () => {
    const host = prepare();
    if (!start()) return;
    const done = host.viewer.selectEnvironment('sunset');
    await settle();
    fixture.detectChanges();
    expect(host.viewer.lighting()).toEqual({ environment: 'sunset', lightGroup: 'studio-standard', environmentLoading: true, degraded: false });
    expect(hostElement().getAttribute('data-environment-loading')).toBe('true');

    net.answer(SUNSET);
    expect(await done).toBeTrue();
    fixture.detectChanges();
    expect(hostElement().getAttribute('data-environment')).toBe('sunset');
    expect(hostElement().getAttribute('data-environment-loading')).toBe('false');
    expect(host.errors).toEqual([]);
  });

  it('LR-167 LR-378 a failed download is announced and the earlier environment is shown as in use again', async () => {
    const host = prepare();
    host.environment = 'sunset';
    if (!start()) return;
    await settle();
    net.answer(SUNSET, null);
    await waitFor(() => host.errors.length > 0);

    expect(host.errors.map((error) => error.key)).toEqual(['sunset']);
    expect(host.viewer.lighting()).toEqual({ environment: 'studio', lightGroup: 'studio-standard', environmentLoading: false, degraded: false });
    fixture.detectChanges();
    expect(hostElement().getAttribute('data-environment')).toBe('studio');
  });

  it('LR-364 without the studio lighting there is nothing to list or select', async () => {
    const renderer = createFakeRenderer();
    const host = prepare({ createRenderer: () => renderer, lighting: null });
    host.environment = 'room-legacy';
    if (!start()) return;
    expect(host.viewer.lighting()).toBeNull();
    expect(host.viewer.environments()).toEqual([]);
    expect(host.viewer.lightGroups()).toEqual([]);
    expect(await host.viewer.selectEnvironment('studio')).toBeFalse();
    expect(await host.viewer.selectLightGroup('dramatic')).toBeFalse();
    expect(hostElement().hasAttribute('data-environment')).toBeFalse();
  });
});
