import { Overlay, type ConnectedPosition, type OverlayRef } from '@angular/cdk/overlay';
import { ComponentPortal } from '@angular/cdk/portal';
import {
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  Directive,
  ElementRef,
  inject,
  Input,
  OnChanges,
  OnDestroy,
  signal,
} from '@angular/core';

export type TooltipPlacement = 'above' | 'side';

/** Distance between an element and a tooltip beside it, in CSS pixels. */
const SIDE_GAP = 12;
/** Least distance between a tooltip and the edge of the window, in CSS pixels. */
const VIEWPORT_MARGIN = 4;
/** A tooltip beside its element is never made narrower than this, in CSS pixels. */
const MIN_SIDE_WIDTH = 72;

const POSITIONS: Record<TooltipPlacement, ConnectedPosition[]> = {
  above: [{ originX: 'center', originY: 'top', overlayX: 'center', overlayY: 'bottom', offsetY: -6 }],
  side: [
    { originX: 'end', originY: 'center', overlayX: 'start', overlayY: 'center', offsetX: SIDE_GAP },
    { originX: 'start', originY: 'center', overlayX: 'end', overlayY: 'center', offsetX: -SIDE_GAP },
  ],
};

/** The bubble a tooltip shows. It fades in after a delay set in CSS, so no timer is involved. */
@Component({
  selector: 'm3d-tooltip-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'm3d-tooltip', role: 'tooltip', '[class.m3d-tooltip--instant]': 'instant()' },
  template: '{{ text() }}',
  styles: `
    :host {
      display: block;
      box-sizing: border-box;
      max-width: 240px;
      padding: 4px 8px;
      border-radius: var(--m3d-tooltip-radius, 4px);
      background: var(--m3d-tooltip-bg, rgb(20, 20, 20));
      color: var(--m3d-tooltip-fg, #f1f1f1);
      box-shadow: 0 2px 8px rgb(0 0 0 / 0.4);
      font: 12px/1.4 var(--m3d-font-family, system-ui, -apple-system, 'Segoe UI', sans-serif);
      pointer-events: none;
      animation: m3d-tooltip-in 120ms ease-out var(--m3d-tooltip-delay, 350ms) both;
    }

    :host(.m3d-tooltip--instant) {
      animation-delay: 0ms;
    }

    @keyframes m3d-tooltip-in {
      from {
        opacity: 0;
      }
      to {
        opacity: 1;
      }
    }

    @media (prefers-reduced-motion: reduce) {
      :host {
        animation-duration: 1ms;
      }
    }
  `,
})
export class M3dTooltipPanelComponent {
  readonly text = signal('');
  /** Shown without the delay: used when the keyboard moved the focus here. */
  readonly instant = signal(false);
}

/**
 * A tooltip for mouse and keyboard users: it shows while the mouse rests on the element or the
 * keyboard focus is on it, and goes away on leave, blur, press or Escape.
 */
@Directive({
  selector: '[m3dTooltip]',
  host: {
    '(pointerenter)': 'onPointerEnter($event)',
    '(pointerleave)': 'hide()',
    '(focus)': 'onFocus()',
    '(blur)': 'hide()',
    '(pointerdown)': 'hide()',
    '(keydown.escape)': 'hide()',
  },
})
export class M3dTooltipDirective implements OnChanges, OnDestroy {
  @Input('m3dTooltip') text: string | null | undefined = '';
  @Input() m3dTooltipPlacement: TooltipPlacement = 'above';
  @Input({ transform: booleanAttribute }) m3dTooltipDisabled = false;

  /** The tooltip on screen. There is one at most, so focus and hover never show two. */
  private static active: M3dTooltipDirective | null = null;

  private readonly overlay = inject(Overlay);
  private readonly origin = inject<ElementRef<HTMLElement>>(ElementRef);
  private overlayRef: OverlayRef | null = null;
  private panel: M3dTooltipPanelComponent | null = null;

  /** Whether the tooltip is on screen. */
  get visible(): boolean {
    return this.overlayRef !== null;
  }

  ngOnChanges(): void {
    if (!this.overlayRef) return;
    if (this.m3dTooltipDisabled || !this.text) {
      this.hide();
      return;
    }
    this.panel?.text.set(this.text);
    this.overlayRef.updatePosition();
  }

  ngOnDestroy(): void {
    this.hide();
  }

  onPointerEnter(event: PointerEvent): void {
    // A finger has no hover: a tooltip opened by a tap would stay on top of what the tap did.
    if (event.pointerType === 'mouse') this.show(false);
  }

  onFocus(): void {
    // Only for focus that came from the keyboard; a click focuses as well.
    if (this.origin.nativeElement.matches(':focus-visible')) this.show(true);
  }

  show(instant: boolean): void {
    if (this.overlayRef || this.m3dTooltipDisabled || !this.text) return;
    M3dTooltipDirective.active?.hide();
    M3dTooltipDirective.active = this;
    const positionStrategy = this.overlay
      .position()
      .flexibleConnectedTo(this.origin)
      .withPositions(POSITIONS[this.m3dTooltipPlacement])
      .withFlexibleDimensions(false)
      .withPush(true)
      .withViewportMargin(VIEWPORT_MARGIN);
    const overlayRef = this.overlay.create({
      positionStrategy,
      scrollStrategy: this.overlay.scrollStrategies.reposition(),
      maxWidth: this.m3dTooltipPlacement === 'side' ? this.roomBeside() : undefined,
    });
    const panel = overlayRef.attach(new ComponentPortal(M3dTooltipPanelComponent)).instance;
    // The bubble must never take a click away from what is below it. Attaching turns pointer
    // events of the pane back on, so this comes after it.
    overlayRef.overlayElement.style.pointerEvents = 'none';
    panel.text.set(this.text);
    panel.instant.set(instant);
    this.overlayRef = overlayRef;
    this.panel = panel;
  }

  /**
   * Width a tooltip beside the element may take: the room on the wider side. With less room than
   * its text wants, the tooltip gets narrower and taller instead of covering the element.
   */
  private roomBeside(): number {
    const rect = this.origin.nativeElement.getBoundingClientRect();
    const room = Math.max(rect.left, document.documentElement.clientWidth - rect.right);
    return Math.max(room - SIDE_GAP - VIEWPORT_MARGIN, MIN_SIDE_WIDTH);
  }

  hide(): void {
    if (M3dTooltipDirective.active === this) M3dTooltipDirective.active = null;
    this.overlayRef?.dispose();
    this.overlayRef = null;
    this.panel = null;
  }
}
