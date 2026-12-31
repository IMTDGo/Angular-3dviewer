import { Component, signal } from '@angular/core';
import {
  FEATURE_MATERIAL,
  PanelStateStore,
  SelectionStore,
  environmentSourceFromBaseUrl,
  type EnvironmentError,
  type ModelLoadedInfo,
  type ModelLoadError,
  type ModelSource,
  type SelectionChange,
} from '@mki-ng/m3d/engine';
import { M3dToolbarComponent } from '@mki-ng/m3d/toolbar';
import { M3dViewerComponent } from '@mki-ng/m3d/viewer';
import { createSampleModel } from './sample-model';

@Component({
  selector: 'demo-root',
  imports: [M3dToolbarComponent, M3dViewerComponent],
  templateUrl: './app.component.html',
  styleUrl: './app.component.css',
})
export class AppComponent {
  readonly model = signal<ModelSource | null>(null);
  readonly status = signal('');
  readonly error = signal<string | null>(null);
  readonly picked = signal('');

  /** Environment images are static files of this site, fetched when a preset is first chosen. */
  readonly environmentSource = environmentSourceFromBaseUrl('hdri');

  /** Selection and panel state, shared with the viewer. */
  readonly selection = new SelectionStore();
  readonly panels = new PanelStateStore();

  constructor() {
    // Part picking belongs to the material feature, so the demo runs with that feature on.
    this.panels.expand(FEATURE_MATERIAL);
  }

  onFileSelected(input: HTMLInputElement): void {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    this.error.set(null);
    this.model.set(file);
  }

  loadSample(): void {
    this.error.set(null);
    // The viewer takes ownership of the object, so every load gets a fresh one.
    this.model.set({ src: createSampleModel(), unitCm: 1 });
  }

  clear(): void {
    this.error.set(null);
    this.status.set('');
    this.model.set(null);
  }

  onLoad(info: ModelLoadedInfo): void {
    const parts = info.partKeys.length;
    this.status.set(
      `${parts} ${parts === 1 ? 'part' : 'parts'} · 1 model unit = ${info.unitCm} cm · scale × ${info.scaleFactor.toPrecision(3)}`,
    );
  }

  onError(error: ModelLoadError): void {
    this.error.set(error.message);
  }

  onEnvironmentError(error: EnvironmentError): void {
    this.error.set(`Could not load the "${error.key}" environment.`);
  }

  onSelection(change: SelectionChange): void {
    const others = change.selectedKeys.filter((key) => key !== change.activeKey);
    this.picked.set(
      change.activeKey === null ? '' : `Selected: ${change.activeKey}${others.length ? `, ${others.join(', ')}` : ''}`,
    );
  }
}
