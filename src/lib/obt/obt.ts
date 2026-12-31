import { mmToInches } from "@/lib/units/conversions";
import { computeVelocityStats } from "@/lib/stats/velocity-stats";

/**
 * Optimal Barrel Time (OBT) after Chris Long: groups are said to be smallest
 * when the bullet leaves while the pressure wave running back and forth in the
 * barrel is away from the muzzle. Barrel time means 10 % of peak pressure to
 * muzzle exit, the same definition QuickLOAD and GRT use.
 *
 * Source: http://www.the-long-family.com/OBT_paper.htm ("Master Model")
 */
const MASTER_MODEL = {
  odd: { a: 4.42642857e-3, b: 2.84942857e-2, c: -3.18785714e-3, d: 2.91180952e-2 },
  even: { a: 4.40803571e-3, b: 2.68380952e-2, c: -2.4014881e-3, d: 4.39015873e-2 },
};

/** Barrel lengths covered by Long's simulation; outside, the formula extrapolates. */
const MODEL_RANGE_IN = { min: 16, max: 30 };

/** Long found the best loads within 2 % of the predicted time. */
export const NODE_TOLERANCE = 0.02;

/**
 * Estimating barrel time from v0 alone: t = k * 2 * travel / v0, where k = 1
 * would be constant acceleration. The nine QuickLOAD results in Long's paper
 * (.223 AI, 27") give k = 0.82-0.87; shorter barrels relative to the case
 * volume (.308, 20") come out nearer 0.93. Hence a middle value and a band.
 */
const TRAVEL_FACTOR = 0.9;
export const ESTIMATE_TOLERANCE = 0.06;
/** The bullet base sits at roughly this fraction of the OAL. */
const BULLET_BASE_FRACTION = 0.55;
const FALLBACK_OAL_MM = 70;

export interface ObtNode {
  n: number;
  timeMs: number;
}

export function obtTimeMs(barrelLenMm: number, n: number): number {
  const { a, b, c, d } = n % 2 === 0 ? MASTER_MODEL.even : MASTER_MODEL.odd;
  return (a * n + b) * mmToInches(barrelLenMm) + c * n + d;
}

export function obtNodes(barrelLenMm: number, maxNode = 12): ObtNode[] {
  return Array.from({ length: maxNode }, (_, i) => ({ n: i + 1, timeMs: obtTimeMs(barrelLenMm, i + 1) }));
}

export function isOutsideModelRange(barrelLenMm: number): boolean {
  const inches = mmToInches(barrelLenMm);
  return inches < MODEL_RANGE_IN.min - 0.05 || inches > MODEL_RANGE_IN.max + 0.05;
}

export interface BarrelTimeInput {
  barrelLenMm: number;
  oalMm: number | null;
  /** Simulated barrel time and the v0 it belongs to (GRT/QuickLOAD). */
  barrelTimeMs: number | null;
  barrelTimeV0Mps: number | null;
}

export type BarrelTimeMethod = "reference" | "estimate";

export function barrelTimeMethod(input: BarrelTimeInput): BarrelTimeMethod {
  return input.barrelTimeMs != null && input.barrelTimeV0Mps != null ? "reference" : "estimate";
}

/** Barrel time at a measured v0. A reference is scaled by v0: for small
 *  changes of the same recipe, time and velocity are inversely proportional. */
export function barrelTimeAt(input: BarrelTimeInput, v0Mps: number): number {
  if (input.barrelTimeMs != null && input.barrelTimeV0Mps != null) {
    return (input.barrelTimeMs * input.barrelTimeV0Mps) / v0Mps;
  }
  const travelMm = input.barrelLenMm - BULLET_BASE_FRACTION * (input.oalMm ?? FALLBACK_OAL_MM);
  // mm / (m/s) = ms
  return (TRAVEL_FACTOR * 2 * travelMm) / v0Mps;
}

export interface ObtLoadInput {
  id: string;
  label: string;
  chargeGrains: number;
  oalMm: number | null;
  barrelTimeMs: number | null;
  barrelTimeV0Mps: number | null;
  /** One entry per chrono string shot with this load in the session. */
  velocitySets: { avgMps: number | null; shots: { velocityMps: number }[] }[];
}

export interface ObtResult {
  id: string;
  label: string;
  chargeGrains: number;
  method: BarrelTimeMethod;
  avgMps: number;
  shotCount: number;
  timeMs: number;
  /** Fastest and slowest single shot. */
  shotRangeMs: [number, number];
  /** Uncertainty of the barrel time itself; null with a simulated reference. */
  toleranceMs: [number, number] | null;
  nearest: ObtNode;
  /** Signed: positive = the bullet leaves later than the node. */
  deviation: number;
  onNode: boolean;
  /** v0 at which this recipe would hit the nearest node. */
  nodeV0Mps: number;
}

export function computeObt(barrelLenMm: number, load: ObtLoadInput): ObtResult | null {
  const shots = load.velocitySets.flatMap((s) => s.shots.map((shot) => shot.velocityMps)).filter((v) => v > 0);
  // Sets without single shots only carry an average.
  const averages = load.velocitySets.map((s) => s.avgMps).filter((v): v is number => v != null && v > 0);
  const velocities = shots.length > 0 ? shots : averages;
  const stats = computeVelocityStats(velocities);
  if (!stats) return null;

  const input = { ...load, barrelLenMm };
  const method = barrelTimeMethod(input);
  const timeMs = barrelTimeAt(input, stats.avgMps);
  if (!(timeMs > 0)) return null;

  const nearest = obtNodes(barrelLenMm).reduce((best, node) =>
    Math.abs(node.timeMs - timeMs) < Math.abs(best.timeMs - timeMs) ? node : best
  );
  const deviation = timeMs / nearest.timeMs - 1;

  return {
    id: load.id,
    label: load.label,
    chargeGrains: load.chargeGrains,
    method,
    avgMps: stats.avgMps,
    shotCount: shots.length,
    timeMs,
    shotRangeMs: [barrelTimeAt(input, Math.max(...velocities)), barrelTimeAt(input, Math.min(...velocities))],
    toleranceMs:
      method === "estimate" ? [timeMs * (1 - ESTIMATE_TOLERANCE), timeMs * (1 + ESTIMATE_TOLERANCE)] : null,
    nearest,
    deviation,
    onNode: Math.abs(deviation) <= NODE_TOLERANCE,
    nodeV0Mps: (stats.avgMps * timeMs) / nearest.timeMs,
  };
}

/** Time window to draw: all results plus the next node on either side, or
 *  nodes 1-6 while nothing has been measured yet. */
export function obtWindow(barrelLenMm: number, results: ObtResult[]): { min: number; max: number; nodes: ObtNode[] } {
  const all = obtNodes(barrelLenMm);
  let lo = all[0].timeMs;
  let hi = all[5].timeMs;
  if (results.length > 0) {
    const values = results.flatMap((r) => [...r.shotRangeMs, ...(r.toleranceMs ?? [])]);
    const low = Math.min(...values);
    const high = Math.max(...values);
    lo = Math.min(low, all.findLast((n) => n.timeMs < low)?.timeMs ?? low);
    hi = Math.max(high, all.find((n) => n.timeMs > high)?.timeMs ?? high);
  }
  const min = lo * (1 - NODE_TOLERANCE) - 0.015;
  const max = hi * (1 + NODE_TOLERANCE) + 0.015;
  return { min, max, nodes: all.filter((n) => n.timeMs > min && n.timeMs < max) };
}
