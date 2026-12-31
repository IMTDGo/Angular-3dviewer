import { ChangeDetectionStrategy, Component, Input } from '@angular/core';
import type { ToolbarIconName } from './toolbar-options';

/**
 * The line icons of the toolbar, drawn for this package on a 24 × 24 grid. They take the text
 * color of their surroundings and are decorative: the control around them carries the name.
 */
@Component({
  selector: 'm3d-toolbar-icon',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'm3d-toolbar-icon', 'aria-hidden': 'true', '[attr.data-icon]': 'name' },
  template: `
    <svg viewBox="0 0 24 24" focusable="false">
      @switch (name) {
        @case ('reset') {
          <path d="M5 8A8 8 0 1 1 4 12" />
          <path d="M5 3.5V8h4.5" />
        }
        @case ('grid') {
          <rect x="4" y="4" width="16" height="16" rx="1.5" />
          <path d="M4 9.33h16M4 14.67h16M9.33 4v16M14.67 4v16" />
        }
        @case ('grid-off') {
          <rect x="4" y="4" width="16" height="16" rx="1.5" />
          <path d="M4 9.33h16M4 14.67h16M9.33 4v16M14.67 4v16" />
          <path d="M3 21 21 3" />
        }
        @case ('eye') {
          <path d="M2.5 12C4.6 7.8 8 5.5 12 5.5s7.4 2.3 9.5 6.5c-2.1 4.2-5.5 6.5-9.5 6.5S4.6 16.2 2.5 12Z" />
          <circle cx="12" cy="12" r="3" />
        }
        @case ('eye-off') {
          <path d="M2.5 12C4.6 7.8 8 5.5 12 5.5s7.4 2.3 9.5 6.5c-2.1 4.2-5.5 6.5-9.5 6.5S4.6 16.2 2.5 12Z" />
          <circle cx="12" cy="12" r="3" />
          <path d="M4 20 20 4" />
        }
        @case ('view') {
          <path d="M12 3l7.8 4.5v9L12 21l-7.8-4.5v-9L12 3Z" />
          <path d="M4.2 7.5 12 12l7.8-4.5M12 12v9" />
        }
        @case ('camera') {
          <rect x="3" y="7" width="18" height="12.5" rx="2" />
          <path d="M8.5 7l1.3-2.5h4.4L15.5 7" />
          <circle cx="12" cy="13.25" r="3.5" />
        }
        @case ('environment') {
          <circle cx="12" cy="12" r="8.5" />
          <path d="M3.5 12h17" />
          <path d="M12 3.5c3.4 2.6 3.4 14.4 0 17M12 3.5c-3.4 2.6-3.4 14.4 0 17" />
        }
        @case ('light') {
          <path d="M12 3.5a6 6 0 0 0-3.6 10.8c.5.4.8 1 .8 1.6v.1h5.6v-.1c0-.6.3-1.2.8-1.6A6 6 0 0 0 12 3.5Z" />
          <path d="M9.5 18.5h5M10.5 21h3" />
        }
        @case ('studio') {
          <rect x="5" y="3.5" width="14" height="10" rx="1.5" />
          <path d="M12 13.5v7M8.5 20.5h7" />
        }
        @case ('indoor') {
          <path d="M4 11l8-7 8 7" />
          <path d="M6 9.5V20h12V9.5" />
          <path d="M10 20v-5h4v5" />
        }
        @case ('outdoor') {
          <circle cx="16.5" cy="7.5" r="2.5" />
          <path d="M3 19l5.5-8 4 5.5 2.5-3L21 19Z" />
        }
        @case ('check') {
          <path d="M5 12.5l4.5 4.5L19 7.5" />
        }
      }
    </svg>
  `,
  styles: `
    :host {
      display: inline-flex;
      flex: 0 0 auto;
    }

    svg {
      display: block;
      width: 100%;
      height: 100%;
      fill: none;
      stroke: currentColor;
      stroke-width: 2;
      stroke-linecap: round;
      stroke-linejoin: round;
    }
  `,
})
export class M3dToolbarIconComponent {
  @Input({ required: true }) name!: ToolbarIconName;
}
