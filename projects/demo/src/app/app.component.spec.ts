import { TestBed } from '@angular/core/testing';
import { AppComponent } from './app.component';

describe('AppComponent', () => {
  it('shows the empty viewer with the file and sample actions', () => {
    const fixture = TestBed.createComponent(AppComponent);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('m3d-viewer')).not.toBeNull();
    expect(element.querySelector('.m3d-viewer__empty-title')?.textContent).toContain('No model loaded');
    expect(element.querySelector('input[type="file"]')).not.toBeNull();
    fixture.destroy();
  });

  it('offers sample materials made of plain data and has an engine to apply them', () => {
    const fixture = TestBed.createComponent(AppComponent);
    const app = fixture.componentInstance;
    expect(app.sampleMaterials.length).toBe(6);
    // Plain data: every record survives a round trip through JSON.
    for (const sample of app.sampleMaterials) {
      expect(JSON.parse(JSON.stringify(sample.record))).toEqual(sample.record);
      expect(sample.record.layers.length).toBe(1);
    }
    expect(app.materials.snapshots.value).toEqual([]);
    expect(app.targetLabel()).toBe('all parts');
    expect(app.canRemove()).toBe(false);
    fixture.destroy();
  });
});
