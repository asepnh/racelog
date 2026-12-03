// Aligns an EdgeTX session (throttle/steering, low-rate GPS) with a
// RaceBox session (high-rate GPS + IMU g-force) from the same run, and
// merges them into one Sample[].
//
// Neither device's clock can be trusted to agree with the other's (see
// README/chat history: the radio's RTC isn't GPS-synced, and even if it
// were, we'd still rather not depend on two independent clocks matching
// to the tenth of a second). Instead this finds the time offset between
// the two logs by cross-correlating their speed-over-time traces --
// both devices measured the same physical car, so a hard brake or a
// burst of acceleration shows up as a matching feature in both,
// regardless of what either device's clock says. That offset is then
// used to resample EdgeTX's throttle/steering onto RaceBox's timeline.
import type { Sample } from "./models";

export interface AlignmentResult {
  /** Seconds to add to a RaceBox-timeline time to get the corresponding
   * EdgeTX-timeline time: edgetx_t = racebox_t + lagSeconds. */
  lagSeconds: number;
  /** Pearson correlation of the two speed traces at the chosen lag,
   * -1..1. Below ~0.3 the alignment is not trustworthy -- most likely
   * the two logs aren't from the same run, or don't overlap enough. */
  confidence: number;
  warnings: string[];
}

const DEFAULT_GRID_DT_S = 0.2;
const DEFAULT_MAX_LAG_S = 120;
const MIN_CONFIDENCE = 0.3;
const MIN_OVERLAP_SAMPLES = 10;

/** Linearly resamples a sparse (t, speed_kph) series onto a uniform grid
 * starting at `start`, step `dt`, for `count` points. Points outside the
 * series' own time range come back as NaN rather than extrapolated. */
function resampleSpeed(samples: Sample[], start: number, dt: number, count: number): number[] {
  const pts = samples
    .filter((s): s is Sample & { speed_kph: number } => s.speed_kph !== null && Number.isFinite(s.speed_kph))
    .map((s) => [s.t, s.speed_kph] as [number, number]);
  const out = new Array<number>(count).fill(NaN);
  if (pts.length < 2) return out;

  let j = 0;
  for (let i = 0; i < count; i++) {
    const t = start + i * dt;
    while (j < pts.length - 2 && pts[j + 1][0] < t) j++;
    const [t1, v1] = pts[j];
    const [t2, v2] = pts[Math.min(j + 1, pts.length - 1)];
    if (t < t1 || t > t2) continue;
    out[i] = t2 === t1 ? v1 : v1 + ((t - t1) / (t2 - t1)) * (v2 - v1);
  }
  return out;
}

function pearson(a: number[], b: number[], aOffset: number, bOffset: number, n: number): number | null {
  let count = 0, sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
  for (let i = 0; i < n; i++) {
    const x = a[i + aOffset];
    const y = b[i + bOffset];
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    count++;
    sa += x; sb += y; saa += x * x; sbb += y * y; sab += x * y;
  }
  if (count < MIN_OVERLAP_SAMPLES) return null;
  const meanA = sa / count;
  const meanB = sb / count;
  const covar = sab / count - meanA * meanB;
  const varA = saa / count - meanA * meanA;
  const varB = sbb / count - meanB * meanB;
  if (varA <= 0 || varB <= 0) return null;
  return covar / Math.sqrt(varA * varB);
}

export function alignSessions(
  edgetx: Sample[],
  racebox: Sample[],
  opts?: { gridDtS?: number; maxLagS?: number }
): AlignmentResult {
  const warnings: string[] = [];
  if (edgetx.length === 0 || racebox.length === 0) {
    return { lagSeconds: 0, confidence: 0, warnings: ["One of the sessions has no samples"] };
  }

  const dt = opts?.gridDtS ?? DEFAULT_GRID_DT_S;
  const maxLagS = opts?.maxLagS ?? DEFAULT_MAX_LAG_S;

  const eStart = edgetx[0].t;
  const eEnd = edgetx[edgetx.length - 1].t;
  const rStart = racebox[0].t;
  const rEnd = racebox[racebox.length - 1].t;

  const eCount = Math.max(2, Math.floor((eEnd - eStart) / dt) + 1);
  const rCount = Math.max(2, Math.floor((rEnd - rStart) / dt) + 1);
  const eSpeed = resampleSpeed(edgetx, eStart, dt, eCount);
  const rSpeed = resampleSpeed(racebox, rStart, dt, rCount);

  const maxShift = Math.floor(maxLagS / dt);
  let bestShift = 0;
  let bestScore = -Infinity;

  for (let shift = -maxShift; shift <= maxShift; shift++) {
    // Compare rSpeed[i] against eSpeed[i + shift] over the overlapping range.
    const lo = Math.max(0, -shift);
    const hi = Math.min(rSpeed.length, eSpeed.length - shift);
    const n = hi - lo;
    if (n < MIN_OVERLAP_SAMPLES) continue;
    const score = pearson(eSpeed, rSpeed, shift + lo, lo, n);
    if (score !== null && score > bestScore) {
      bestScore = score;
      bestShift = shift;
    }
  }

  if (bestScore === -Infinity) {
    warnings.push(
      "Could not align sessions -- not enough overlapping speed data (check both logs have real GPS-derived speed, and were recorded during the same run)"
    );
    return { lagSeconds: 0, confidence: 0, warnings };
  }

  // edgetx_t = eStart + (i + bestShift) * dt; racebox_t = rStart + i * dt.
  // Their difference is independent of i:
  const lagSeconds = eStart - rStart + bestShift * dt;

  if (bestScore < MIN_CONFIDENCE) {
    warnings.push(
      `Low alignment confidence (${bestScore.toFixed(2)}) -- the two logs likely aren't from the same run, or barely overlap. Treat this offset as unreliable.`
    );
  }

  return { lagSeconds, confidence: bestScore, warnings };
}

/** Builds a linear interpolator over a Sample[]'s (t, value[key]) pairs,
 * clamped at the ends rather than extrapolated. */
function buildInterpolator(samples: Sample[], key: keyof Sample): (t: number) => number | null {
  const pts = samples
    .map((s) => [s.t, s[key]] as [number, number | null])
    .filter((p): p is [number, number] => p[1] !== null && Number.isFinite(p[1]));
  if (pts.length === 0) return () => null;

  return (t: number): number | null => {
    if (t <= pts[0][0]) return pts[0][1];
    if (t >= pts[pts.length - 1][0]) return pts[pts.length - 1][1];
    let lo = 0;
    let hi = pts.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (pts[mid][0] <= t) lo = mid;
      else hi = mid;
    }
    const [t1, v1] = pts[lo];
    const [t2, v2] = pts[hi];
    return t2 === t1 ? v1 : v1 + ((t - t1) / (t2 - t1)) * (v2 - v1);
  };
}

/** Merges onto RaceBox's timeline (higher rate, real IMU g-force) by
 * pulling throttle/brake/steering/rpm from EdgeTX at each RaceBox
 * sample's aligned time. */
export function mergeSessions(edgetx: Sample[], racebox: Sample[], alignment: AlignmentResult): Sample[] {
  const throttleAt = buildInterpolator(edgetx, "throttle");
  const brakeAt = buildInterpolator(edgetx, "brake");
  const steeringAt = buildInterpolator(edgetx, "steering");
  const rpmAt = buildInterpolator(edgetx, "rpm");

  return racebox.map((s) => {
    const edgetxT = s.t + alignment.lagSeconds;
    return {
      ...s,
      throttle: throttleAt(edgetxT),
      brake: brakeAt(edgetxT),
      steering: steeringAt(edgetxT),
      rpm: s.rpm ?? rpmAt(edgetxT),
    };
  });
}
