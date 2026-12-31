import type { OverlayRef, PositionStrategy } from '@angular/cdk/overlay';

/**
 * Left edge of an overlay that is centered on a point and kept inside the window.
 *
 * The overlay moves sideways only as far as it must to keep `margin` to both edges of the window.
 * One that is wider than the room keeps its left edge at the margin.
 */
export function overlayLeft(centerX: number, overlayWidth: number, viewportWidth: number, margin: number): number {
  const centered = centerX - overlayWidth / 2;
  const last = viewportWidth - margin - overlayWidth;
  if (last < margin) return margin;
  return Math.min(Math.max(centered, margin), last);
}

/** What `AboveTriggerPositionStrategy` needs to know; read again every time it positions. */
export interface AboveTriggerPlacement {
  /** Gap between the trigger and the overlay, in CSS pixels. */
  gap: number;
  /** Smallest distance to the left and right edge of the window, in CSS pixels. */
  margin: number;
}

/**
 * Puts an overlay above its trigger: centered on it, a gap away, and moved sideways where it would
 * leave the window. There is no second position; an overlay without room above still goes above.
 */
export class AboveTriggerPositionStrategy implements PositionStrategy {
  private overlayRef: OverlayRef | null = null;
  private stopListening: (() => void) | null = null;

  /**
   * @param listenToResize Registers a callback for window resizes and returns how to remove it.
   */
  constructor(
    private readonly trigger: HTMLElement,
    private readonly placement: () => AboveTriggerPlacement,
    private readonly listenToResize: (callback: () => void) => () => void,
  ) {}

  attach(overlayRef: OverlayRef): void {
    this.overlayRef = overlayRef;
    // Its own width, whatever room is left beside it; otherwise moving it would also resize it.
    overlayRef.overlayElement.style.width = 'max-content';
    this.stopListening ??= this.listenToResize(() => this.apply());
  }

  apply(): void {
    const pane = this.overlayRef?.overlayElement;
    // The overlay container, which covers the window.
    const frame = pane?.offsetParent?.getBoundingClientRect();
    if (!pane || !frame) return;
    const { gap, margin } = this.placement();
    const origin = this.trigger.getBoundingClientRect();
    const centerX = origin.left + origin.width / 2 - frame.left;
    pane.style.left = `${overlayLeft(centerX, pane.offsetWidth, frame.width, margin)}px`;
    // Anchored by its lower edge, so that a change of its height keeps the gap.
    pane.style.bottom = `${frame.bottom - (origin.top - gap)}px`;
  }

  detach(): void {
    this.stopListening?.();
    this.stopListening = null;
  }

  dispose(): void {
    this.detach();
    this.overlayRef = null;
  }
}
