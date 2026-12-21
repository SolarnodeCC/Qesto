/**
 * Integer vote share for live/recap tallies.
 * Always use this (not an animated intermediate) for the visible "%" label
 * so 1/1 never renders as 99% mid-tween (#1076).
 */
export function votePercent(count: number, total: number): number {
  if (total <= 0) return 0
  return Math.round((count / total) * 100)
}
