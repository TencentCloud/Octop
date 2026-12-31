/** Short seconds label for a completed reply. Sub-10s keeps one decimal unless integer. */
export function formatElapsedSeconds(
  durationMs: number | undefined,
): string | null {
  if (
    typeof durationMs !== "number" ||
    !Number.isFinite(durationMs) ||
    durationMs < 0
  ) {
    return null;
  }
  const seconds = durationMs / 1000;
  return seconds < 10
    ? seconds.toFixed(1).replace(/\.0$/, "")
    : String(Math.round(seconds));
}
