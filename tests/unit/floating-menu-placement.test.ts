import { describe, expect, it } from 'vitest';
import { computeFloatingMenuPlacement } from '@/ui/floating-menu-placement';

describe('computeFloatingMenuPlacement', () => {
  it('places menu below anchor with start alignment when space below is sufficient', () => {
    const placement = computeFloatingMenuPlacement(
      { top: 100, bottom: 132, left: 40, right: 160 },
      { width: 1200, height: 800 },
      { width: 280, flipThreshold: 260, maxHeightCap: 420, align: 'start' },
    );

    expect(placement).toEqual({
      top: 138,
      left: 40,
      up: false,
      maxHeight: 420,
    });
  });

  it('places menu with end alignment using anchor right edge minus menu width', () => {
    const placement = computeFloatingMenuPlacement(
      { top: 80, bottom: 110, left: 320, right: 350 },
      { width: 1000, height: 800 },
      { width: 240, flipThreshold: 300, maxHeightCap: 460, align: 'end' },
    );

    expect(placement).toEqual({
      top: 116,
      left: 110,
      up: false,
      maxHeight: 460,
    });
  });

  it('flips above anchor when space below is below threshold and space above is larger', () => {
    const placement = computeFloatingMenuPlacement(
      { top: 620, bottom: 650, left: 50, right: 120 },
      { width: 1000, height: 800 },
      { width: 280, flipThreshold: 260, maxHeightCap: 420, align: 'start' },
    );

    // below = 800 - 650 - 16 = 134 (< 260), above = 620 - 16 = 604 (> 134)
    expect(placement).toEqual({
      top: 614,
      left: 50,
      up: true,
      maxHeight: 420,
    });
  });

  it('stays below when space below is tight but space above is not larger', () => {
    const placement = computeFloatingMenuPlacement(
      { top: 120, bottom: 150, left: 50, right: 120 },
      { width: 1000, height: 320 },
      { width: 240, flipThreshold: 300, maxHeightCap: 460, align: 'start' },
    );

    // below = 320 - 150 - 16 = 154, above = 120 - 16 = 104 (above <= below)
    expect(placement).toEqual({
      top: 156,
      left: 50,
      up: false,
      maxHeight: 200,
    });
  });

  it('clamps left position within 8px viewport margins on both right and left overflow', () => {
    const rightOverflow = computeFloatingMenuPlacement(
      { top: 50, bottom: 80, left: 900, right: 980 },
      { width: 1000, height: 800 },
      { width: 280, flipThreshold: 260, maxHeightCap: 420, align: 'start' },
    );
    expect(rightOverflow.left).toBe(1000 - 280 - 8);

    const leftOverflow = computeFloatingMenuPlacement(
      { top: 50, bottom: 80, left: 10, right: 40 },
      { width: 1000, height: 800 },
      { width: 240, flipThreshold: 300, maxHeightCap: 460, align: 'end' },
    );
    expect(leftOverflow.left).toBe(8);
  });

  it('clamps maxHeight between minHeight (200) and maxHeightCap', () => {
    const midSpace = computeFloatingMenuPlacement(
      { top: 50, bottom: 80, left: 40, right: 100 },
      { width: 1000, height: 400 },
      { width: 280, flipThreshold: 260, maxHeightCap: 420, align: 'start' },
    );
    // below = 400 - 80 - 16 = 304
    expect(midSpace.maxHeight).toBe(304);

    const tinySpace = computeFloatingMenuPlacement(
      { top: 50, bottom: 80, left: 40, right: 100 },
      { width: 1000, height: 150 },
      { width: 280, flipThreshold: 260, maxHeightCap: 420, align: 'start' },
    );
    expect(tinySpace.maxHeight).toBe(200);
  });
});
