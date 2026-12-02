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

/**
 * Scrolls the chip strip ONLY when the active chip is clipped or outside the
 * current horizontal viewport. Already-visible chips stay stationary cleanly
 * under the user's finger without jittering or shifting right/left on tap.
 */
export function computeMinimalPillTabScrollX(
  frame: PillTabFrame,
  containerWidth: number,
  contentWidth: number,
  currentScrollX: number,
  edgePadding: number = 16
): number {
  if (containerWidth <= 0) return 0;
  if (contentWidth > 0 && contentWidth <= containerWidth) return 0;

  const maxScrollX =
    contentWidth > 0 ? Math.max(0, contentWidth - containerWidth) : Math.max(0, frame.x);
  const clampedCurrent = Math.max(0, Math.min(currentScrollX, maxScrollX));

  const chipLeft = frame.x;
  const chipRight = frame.x + frame.width;
  const safeLeft = clampedCurrent <= 1 ? 0 : clampedCurrent + edgePadding;
  const safeRight =
    clampedCurrent >= maxScrollX - 1
      ? clampedCurrent + containerWidth
      : clampedCurrent + containerWidth - edgePadding;

  if (chipLeft >= safeLeft && chipRight <= safeRight) {
    return clampedCurrent;
  }

  if (chipLeft < safeLeft) {
    return Math.max(0, chipLeft - edgePadding);
  }

  return Math.max(0, Math.min(chipRight + edgePadding - containerWidth, maxScrollX));
}
