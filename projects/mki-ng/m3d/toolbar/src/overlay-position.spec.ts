import { overlayLeft } from './overlay-position';

describe('overlay position', () => {
  it('TB-34 an overlay with room on both sides is centered on its trigger', () => {
    expect(overlayLeft(400, 176, 800, 8)).toBe(312);
    expect(overlayLeft(96.5, 112, 800, 8)).toBe(40.5);
  });

  it('TB-35 an overlay that would leave the window moves sideways just far enough to keep the margin', () => {
    // Right edge: 349 + 96 would end at 445 in a 375 px window.
    expect(overlayLeft(349, 192, 375, 8)).toBe(175);
    // Left edge.
    expect(overlayLeft(32, 112, 375, 8)).toBe(8);
    // Exactly at the margin: not moved.
    expect(overlayLeft(104, 192, 375, 8)).toBe(8);
    expect(overlayLeft(271, 192, 375, 8)).toBe(175);
    // The margin is a setting.
    expect(overlayLeft(349, 192, 375, 0)).toBe(183);
  });

  it('TB-35 an overlay wider than the room keeps its left edge at the margin', () => {
    expect(overlayLeft(150, 288, 280, 8)).toBe(8);
    expect(overlayLeft(20, 288, 280, 8)).toBe(8);
  });
});
