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
});
