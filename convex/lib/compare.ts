/**
 * Who owns whom, from one pair's head-to-head. Shared by `stats.compare` and
 * the compare screen, so the verdict and the tug bar cannot disagree.
 */

/**
 * Below this many balls in either direction there is no verdict. Fixed, not
 * from any community's data: five overs is the least that reads as a contest
 * rather than one lucky over.
 */
export const COMPARE_MIN_BALLS = 30;

/**
 * One batting average this many times the other is "owns"; anything closer is
 * level. Fixed, not from any community's data: half as much again is a gap
 * nobody in the group argues with.
 */
export const COMPARE_OWNS_RATIO = 1.5;

/** One direction of a head-to-head: a batter's runs, balls and outs off one bowler. */
export type Duel = { runs: number; balls: number; outs: number };

export type Verdict =
  | { kind: "owns"; winner: "a" | "b"; shareA: number }
  | { kind: "level"; shareA: number }
  | { kind: "few"; shareA: number };

/** Runs per dismissal; no dismissal reads as one, so 40 not out is 40. */
export function duelAverage(d: Duel): number {
  return d.runs / Math.max(d.outs, 1);
}

/**
 * `aBats` is A batting against B's bowling, `bBats` the reverse. `shareA` is
 * A's part of the tug bar, from the two averages; half each when both are 0.
 */
export function compareVerdict(aBats: Duel, bBats: Duel): Verdict {
  const avgA = duelAverage(aBats);
  const avgB = duelAverage(bBats);
  const total = avgA + avgB;
  const shareA = total > 0 ? avgA / total : 0.5;
  if (aBats.balls < COMPARE_MIN_BALLS || bBats.balls < COMPARE_MIN_BALLS) {
    return { kind: "few", shareA: 0.5 };
  }
  if (avgA > avgB && avgA >= COMPARE_OWNS_RATIO * avgB) {
    return { kind: "owns", winner: "a", shareA };
  }
  if (avgB > avgA && avgB >= COMPARE_OWNS_RATIO * avgA) {
    return { kind: "owns", winner: "b", shareA };
  }
  return { kind: "level", shareA };
}
