/**
 * Pure math & formatting helpers for Token Usage Studio charts.
 */

export interface Point2D {
  x: number;
  y: number;
}

/**
 * Fritsch-Carlson monotone cubic Hermite spline SVG path (`M ... C ...`).
 * Guarantees no overshoot past local extrema (critical for non-negative token series).
 */
export function monotoneCubicPath(points: readonly Point2D[]): string {
  const n = points.length;
  if (n === 0) return "";
  if (n === 1) return `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  if (n === 2) {
    return `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(
      1,
    )} L ${points[1].x.toFixed(1)} ${points[1].y.toFixed(1)}`;
  }

  const dx: number[] = [];
  const dy: number[] = [];
  const slope: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    const dxi = points[i + 1].x - points[i].x;
    const dyi = points[i + 1].y - points[i].y;
    dx.push(dxi);
    dy.push(dyi);
    slope.push(dxi === 0 ? 0 : dyi / dxi);
  }

  const m: number[] = Array.from<number>({ length: n }).fill(0);
  m[0] = slope[0];
  m[n - 1] = slope[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (slope[i - 1] * slope[i] <= 0) {
      m[i] = 0;
    } else {
      const w1 = 2 * dx[i] + dx[i - 1];
      const w2 = dx[i] + 2 * dx[i - 1];
      m[i] = (w1 + w2) / (w1 / slope[i - 1] + w2 / slope[i]);
    }
  }

  let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 0; i < n - 1; i++) {
    const step = dx[i] / 3;
    const c1x = points[i].x + step;
    const c1y = points[i].y + m[i] * step;
    const c2x = points[i + 1].x - step;
    const c2y = points[i + 1].y - m[i + 1] * step;
    d += ` C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(
      1,
    )} ${c2y.toFixed(1)}, ${points[i + 1].x.toFixed(1)} ${points[i + 1].y.toFixed(1)}`;
  }
  return d;
}

/**
 * Closed area SVG path beneath a monotone cubic curve down to `baselineY`.
 */
export function monotoneAreaPath(
  points: readonly Point2D[],
  baselineY: number,
): string {
  if (points.length === 0) return "";
  const stroke = monotoneCubicPath(points);
  const first = points[0];
  const last = points[points.length - 1];
  return `${stroke} L ${last.x.toFixed(1)} ${baselineY.toFixed(
    1,
  )} L ${first.x.toFixed(1)} ${baselineY.toFixed(1)} Z`;
}

/**
 * Round a raw data maximum up to a clean 1 / 2 / 2.5 / 5 × 10^k ceiling.
 */
export function niceMax(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 10;
  const exp = Math.floor(Math.log10(value));
  const pow = 10 ** exp;
  const frac = value / pow;
  let nice = 10;
  if (frac <= 1) nice = 1;
  else if (frac <= 2) nice = 2;
  else if (frac <= 2.5) nice = 2.5;
  else if (frac <= 5) nice = 5;
  else nice = 10;
  return nice * pow;
}

/**
 * Select evenly spaced X-axis tick indices that never collide near the right edge.
 */
export function sampleAxisTickIndices(count: number, maxTicks = 7): number[] {
  if (count <= 0) return [];
  if (count === 1) return [0];
  if (count <= maxTicks) {
    return Array.from({ length: count }, (_, i) => i);
  }
  const step = Math.ceil((count - 1) / (maxTicks - 1));
  const indices: number[] = [];
  for (let i = 0; i < count; i += step) {
    indices.push(i);
  }
  const last = count - 1;
  const prev = indices[indices.length - 1];
  if (prev !== last) {
    // Only append the final tick if there is comfortable room (prevent overlap like 11/30 + 12/02).
    if (last - prev >= Math.max(2, Math.floor(step * 0.55))) {
      indices.push(last);
    } else {
      indices[indices.length - 1] = last;
    }
  }
  return indices;
}

/**
 * Format short MM/DD axis label from YYYY-MM-DD.
 */
export function shortDayLabel(isoDay: string): string {
  const parts = isoDay.split("-");
  if (parts.length === 3) {
    return `${parts[1]}/${parts[2]}`;
  }
  return isoDay;
}

/**
 * Format millisecond durations cleanly (e.g. "420ms", "1.8s", "2m 14s").
 */
export function formatDurationMs(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms) || ms <= 0) return "—";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const sec = ms / 1000;
  if (sec < 60) return `${sec >= 10 ? sec.toFixed(0) : sec.toFixed(1)}s`;
  const m = Math.floor(sec / 60);
  const rem = Math.round(sec % 60);
  return rem > 0 ? `${m}m ${rem}s` : `${m}m`;
}

/**
 * Consistent compact axis tick formatter so ticks on the same Y-axis never mix
 * raw integers with Chinese/English units (e.g. 100万 / 75万 / 50万 / 25万 or 1M / 750K).
 */
export function formatAxisCount(value: number, locale: string): string {
  if (!Number.isFinite(value) || value === 0) return "0";
  const abs = Math.abs(value);
  const sign = value < 0 ? "-" : "";
  const trim = (n: number) =>
    (n >= 100 ? n.toFixed(0) : n.toFixed(1)).replace(/\.0$/, "");
  if (locale.toLowerCase().startsWith("zh")) {
    if (abs >= 1e8) return `${sign}${trim(abs / 1e8)}亿`;
    if (abs >= 1e4) return `${sign}${trim(abs / 1e4)}万`;
    if (abs >= 1e3) return `${sign}${trim(abs / 1e3)}k`;
    return `${sign}${Math.round(abs)}`;
  }
  if (abs >= 1e9) return `${sign}${trim(abs / 1e9)}B`;
  if (abs >= 1e6) return `${sign}${trim(abs / 1e6)}M`;
  if (abs >= 1e3) return `${sign}${trim(abs / 1e3)}K`;
  return `${sign}${Math.round(abs)}`;
}

/**
 * Short trailing identifier for untitled or deleted sessions (e.g. "thr_01M2...1PCZ" -> "#1PCZ").
 */
export function shortThreadTag(threadId: string): string {
  const clean = threadId.trim();
  if (!clean) return "";
  const tail = clean.length > 5 ? clean.slice(-5) : clean;
  return `#${tail}`;
}

/**
 * Curated perceptual chart palette anchored on the active Octop brand color.
 * Keeps adjacent series distinct across light & dark themes.
 */
export function buildSeriesPalette(
  brandColor: string,
  isDark: boolean,
): string[] {
  const base = [
    brandColor,
    isDark ? "#60a5fa" : "#2563eb",
    isDark ? "#34d399" : "#059669",
    isDark ? "#f59e0b" : "#d97706",
    isDark ? "#c084fc" : "#7c3aed",
    isDark ? "#fb7185" : "#e11d48",
    isDark ? "#2dd4bf" : "#0d9488",
    isDark ? "#94a3b8" : "#64748b",
  ];
  // Deduplicate if brandColor matches one of the slots
  const seen = new Set<string>();
  const out: string[] = [];
  for (const c of base) {
    const key = c.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(c);
    }
  }
  return out;
}

/**
 * Neutral muted slate for the folded "Other (N)" tail bucket.
 */
export function otherBucketColor(isDark: boolean): string {
  return isDark ? "#52525b" : "#9ca3af";
}
