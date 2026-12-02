export interface PillTabFrame {
  x: number;
  width: number;
}

/**
 * Computes the horizontal ScrollView offset needed to keep the active chip centered
 * in view (or clamped cleanly within `[0, contentWidth - containerWidth]`).
 */
export function computePillTabScrollX(
  frame: PillTabFrame,
  containerWidth: number,
  contentWidth: number
): number {
  if (containerWidth <= 0) return 0;
  const targetX = frame.x + frame.width / 2 - containerWidth / 2;
  const maxScrollX = contentWidth > 0 ? Math.max(0, contentWidth - containerWidth) : targetX;
  return Math.max(0, Math.min(targetX, maxScrollX));
}
