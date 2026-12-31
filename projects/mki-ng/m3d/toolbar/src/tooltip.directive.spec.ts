import { OverlayContainer } from '@angular/cdk/overlay';
import { Component } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { M3dTooltipDirective } from './tooltip.directive';

@Component({
  imports: [M3dTooltipDirective],
  template: `
    <div style="position: fixed; left: 200px; top: 300px">
      <button type="button" class="target" [m3dTooltip]="text" [m3dTooltipDisabled]="off" [m3dTooltipPlacement]="placement">
        target
      </button>
    </div>
  `,
})
class HostComponent {
  text: string | null = 'Reset view';
  off = false;
  placement: 'above' | 'side' = 'above';
}

describe('M3dTooltipDirective', () => {
  let fixture: ComponentFixture<HostComponent>;

  const target = (): HTMLButtonElement => (fixture.nativeElement as HTMLElement).querySelector('.target')!;
  const bubble = (): HTMLElement | null => document.querySelector('.cdk-overlay-container .m3d-tooltip');
  const hover = (pointerType = 'mouse'): void => {
    target().dispatchEvent(new PointerEvent('pointerenter', { pointerType }));
    fixture.detectChanges();
  };
  const send = (event: Event): void => {
    target().dispatchEvent(event);
    fixture.detectChanges();
  };

  beforeEach(() => {
    fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
  });

  afterEach(() => {
    fixture.destroy();
    TestBed.inject(OverlayContainer).ngOnDestroy();
  });

  it('TB-97 shows above its element while the mouse rests on it, and hides when it leaves (scenario 24)', async () => {
    expect(bubble()).toBeNull();
    hover();
    await fixture.whenStable();
    const shown = bubble()!;
    expect(shown.textContent).toBe('Reset view');
    expect(shown.getAttribute('role')).toBe('tooltip');
    const box = shown.getBoundingClientRect();
    const origin = target().getBoundingClientRect();
    expect(box.bottom).toBeCloseTo(origin.top - 6, 0);
    expect(box.left + box.width / 2).toBeCloseTo(origin.left + origin.width / 2, 0);
    // It never takes a click away from what is below it.
    expect(getComputedStyle(shown).pointerEvents).toBe('none');
    expect((shown.closest('.cdk-overlay-pane') as HTMLElement).style.pointerEvents).toBe('none');
    send(new PointerEvent('pointerleave', { pointerType: 'mouse' }));
    expect(bubble()).toBeNull();
  });

  it('TB-97 waits before it fades in on hover, with a delay that is plain CSS', () => {
    hover();
    const style = getComputedStyle(bubble()!);
    expect(style.animationDelay).toBe('0.35s');
    expect(style.animationName).not.toBe('none');
  });

  it('TB-97 shows at once for keyboard focus and hides on blur', () => {
    target().focus();
    fixture.detectChanges();
    const shown = bubble();
    expect(shown).not.toBeNull();
    expect(shown!.classList).toContain('m3d-tooltip--instant');
    expect(getComputedStyle(shown!).animationDelay).toBe('0s');
    target().blur();
    fixture.detectChanges();
    expect(bubble()).toBeNull();
  });

  it('TB-97 hides on press and on Escape, and a touch does not open it', () => {
    hover();
    send(new PointerEvent('pointerdown', { pointerType: 'mouse' }));
    expect(bubble()).toBeNull();
    hover();
    send(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(bubble()).toBeNull();
    hover('touch');
    expect(bubble()).toBeNull();
  });

  it('TB-97 follows its text, shows nothing without one, and goes away when switched off', () => {
    hover();
    fixture.componentInstance.text = 'Show grid';
    fixture.detectChanges();
    expect(bubble()!.textContent).toBe('Show grid');
    fixture.componentInstance.off = true;
    fixture.detectChanges();
    expect(bubble()).toBeNull();
    hover();
    expect(bubble()).toBeNull();
    fixture.componentInstance.off = false;
    fixture.componentInstance.text = null;
    fixture.detectChanges();
    hover();
    expect(bubble()).toBeNull();
  });

  it('TB-97 can sit beside its element instead', async () => {
    fixture.componentInstance.placement = 'side';
    fixture.detectChanges();
    hover();
    await fixture.whenStable();
    const box = bubble()!.getBoundingClientRect();
    const origin = target().getBoundingClientRect();
    expect(box.left).toBeCloseTo(origin.right + 12, 0);
    expect(box.top + box.height / 2).toBeCloseTo(origin.top + origin.height / 2, 0);
  });

  it('TB-97 beside an element with little room it gets narrower instead of covering the element', async () => {
    const host = fixture.componentInstance;
    host.placement = 'side';
    host.text = 'A description that is long enough to need more than one line of text beside it.';
    fixture.detectChanges();
    // 200 px of room on the left, 100 px on the right.
    target().style.width = `${document.documentElement.clientWidth - 300}px`;
    hover();
    await fixture.whenStable();
    const box = bubble()!.getBoundingClientRect();
    const origin = target().getBoundingClientRect();
    // 200 − 12 − 4
    expect(box.width).toBeLessThanOrEqual(184);
    expect(box.width).toBeGreaterThan(100);
    expect(box.right).toBeCloseTo(origin.left - 12, 0);
    expect(box.left).toBeGreaterThanOrEqual(3.5);
    expect(box.height).toBeGreaterThan(30);
  });

  it('TB-97 only one tooltip is on screen at a time', () => {
    const second = TestBed.createComponent(HostComponent);
    second.componentInstance.text = 'Second';
    second.detectChanges();
    target().focus();
    fixture.detectChanges();
    (second.nativeElement as HTMLElement)
      .querySelector('.target')!
      .dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
    second.detectChanges();
    const bubbles = Array.from(document.querySelectorAll('.m3d-tooltip'));
    expect(bubbles.map((element) => element.textContent)).toEqual(['Second']);
    second.destroy();
    expect(bubble()).toBeNull();
  });

  it('TB-85 is removed together with its element', () => {
    hover();
    expect(bubble()).not.toBeNull();
    fixture.destroy();
    expect(bubble()).toBeNull();
  });
});
