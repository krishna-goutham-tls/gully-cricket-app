/**
 * Should this app show "Gully has an update"?
 *
 * Only when the version on record is a different build AND it was recorded
 * after this build was made. A release records its version a few minutes
 * after Netlify finishes, so for those minutes the new build differs from the
 * record while being newer than it. Without the time check every phone on the
 * new build showed the bar, and Tap to reload loaded the same build again.
 */
export function isUpdateWaiting(
  running: string,
  builtAt: number,
  live: { version: string; setAt: number } | null | undefined,
): boolean {
  if (!running || !live || !live.version) return false;
  if (live.version === running) return false;
  if (!Number.isFinite(builtAt) || builtAt <= 0) return true;
  return live.setAt > builtAt;
}
