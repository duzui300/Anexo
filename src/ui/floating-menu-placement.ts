export interface FloatingMenuRect {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export interface FloatingMenuViewport {
  width: number;
  height: number;
}

export interface FloatingMenuPlacementOptions {
  width: number;
  flipThreshold: number;
  maxHeightCap: number;
  align: 'start' | 'end';
  margin?: number;
  offset?: number;
  minHeight?: number;
}

export interface FloatingMenuPlacement {
  top: number;
  left: number;
  up: boolean;
  maxHeight: number;
}

export function computeFloatingMenuPlacement(
  rect: FloatingMenuRect,
  viewport: FloatingMenuViewport,
  options: FloatingMenuPlacementOptions,
): FloatingMenuPlacement {
  const margin = options.margin ?? 8;
  const offset = options.offset ?? 6;
  const minHeight = options.minHeight ?? 200;
  const below = viewport.height - rect.bottom - margin * 2;
  const above = rect.top - margin * 2;
  const up = below < options.flipThreshold && above > below;
  const preferredLeft = options.align === 'end' ? rect.right - options.width : rect.left;

  return {
    top: up ? rect.top - offset : rect.bottom + offset,
    left: Math.max(margin, Math.min(preferredLeft, viewport.width - options.width - margin)),
    up,
    maxHeight: Math.max(minHeight, Math.min(options.maxHeightCap, up ? above : below)),
  };
}
