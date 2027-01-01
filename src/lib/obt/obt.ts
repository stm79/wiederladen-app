import { grainsToGrams, mmToInches } from "@/lib/units/conversions";
import { computeVelocityStats } from "@/lib/stats/velocity-stats";
import { simulateBarrelTime } from "./ballistics";
import { findCartridge } from "./cartridges";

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
 * How barrel time follows v0 for small changes of one recipe: t ~ v0^-n.
 * Simulated from .223 to .300 Win. Mag., n is 1.4-1.8: a faster load also
 * gains time early on, so it is well above the 1 of pure proportionality.
 */
const TIME_EXPONENT = 1.55;

/**
 * Last resort without usable cartridge data: t = k * 2 * travel / v0, where
 * k = 1 would be constant acceleration; k is 0.82-0.97 across rifle rounds.
 */
const TRAVEL_FACTOR = 0.9;
/** The bullet base sits at roughly this fraction of the OAL. */
const BULLET_BASE_FRACTION = 0.55;
const FALLBACK_OAL_MM = 70;
/** Typical seating depth in calibers. */
const SEATING_CALIBERS = 1.5;

/** Where a barrel time comes from: GRT/QuickLOAD value on the load, our own
 *  simulation, or the rule of thumb. */
export type BarrelTimeMethod = "reference" | "simulation" | "estimate";

/** Uncertainty of the barrel time itself (0 = not drawn). */
export const METHOD_TOLERANCE: Record<BarrelTimeMethod, number> = { reference: 0, simulation: 0.04, estimate: 0.06 };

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

/** The firearm and recipe behind a measured v0. */
export interface ObtRecipe {
  barrelLenMm: number;
  caliber: string;
  chargeGrains: number;
  bulletWeightGr: number | null;
  oalMm: number | null;
  /** Simulated barrel time and the v0 it belongs to (GRT/QuickLOAD). */
  barrelTimeMs: number | null;
  barrelTimeV0Mps: number | null;
}

export function barrelTime(recipe: ObtRecipe, v0Mps: number): { timeMs: number; method: BarrelTimeMethod } {
  if (recipe.barrelTimeMs != null && recipe.barrelTimeV0Mps != null) {
    return {
      method: "reference",
      timeMs: recipe.barrelTimeMs * (recipe.barrelTimeV0Mps / v0Mps) ** TIME_EXPONENT,
    };
  }

  const travelMm = recipe.barrelLenMm - BULLET_BASE_FRACTION * (recipe.oalMm ?? FALLBACK_OAL_MM);
  const cartridge = findCartridge(recipe.caliber);
  if (cartridge && recipe.bulletWeightGr != null && recipe.chargeGrains > 0) {
    const timeMs = simulateBarrelTime(
      {
        ...cartridge,
        bulletMassG: grainsToGrams(recipe.bulletWeightGr),
        chargeG: grainsToGrams(recipe.chargeGrains),
        seatingDepthMm: SEATING_CALIBERS * cartridge.bulletDiameterMm,
        travelMm,
      },
      v0Mps
    );
    if (timeMs != null) return { method: "simulation", timeMs };
  }
  // mm / (m/s) = ms
  return { method: "estimate", timeMs: (TRAVEL_FACTOR * 2 * travelMm) / v0Mps };
}

export interface ChronoSet {
  avgMps: number | null;
  shots: { velocityMps: number }[];
}

export interface ObtResult {
  method: BarrelTimeMethod;
  /** v0 comes from GRT/QuickLOAD, nothing measured yet. */
  simulatedV0: boolean;
  avgMps: number;
  timeMs: number;
  /** Fastest and slowest single shot. */
  shotRangeMs: [number, number];
  /** Uncertainty of the barrel time itself; null with a GRT/QuickLOAD value. */
  toleranceMs: [number, number] | null;
  nearest: ObtNode;
  /** Signed: positive = the bullet leaves later than the node. */
  deviation: number;
  onNode: boolean;
  /** v0 at which this recipe would hit the nearest node. */
  nodeV0Mps: number;
}

export function computeObt(recipe: ObtRecipe, chronoSets: ChronoSet[]): ObtResult | null {
  const shots = chronoSets.flatMap((s) => s.shots.map((shot) => shot.velocityMps)).filter((v) => v > 0);
  // Sets without single shots only carry an average.
  const averages = chronoSets.map((s) => s.avgMps).filter((v): v is number => v != null && v > 0);
  const velocities = shots.length > 0 ? shots : averages;
  const stats = computeVelocityStats(velocities);
  if (!stats) return null;

  const { avgMps } = stats;
  const { method, timeMs } = barrelTime(recipe, avgMps);
  if (!(timeMs > 0)) return null;
  const timeAt = (v0: number) => timeMs * (avgMps / v0) ** TIME_EXPONENT;

  const nearest = obtNodes(recipe.barrelLenMm).reduce((best, node) =>
    Math.abs(node.timeMs - timeMs) < Math.abs(best.timeMs - timeMs) ? node : best
  );
  const deviation = timeMs / nearest.timeMs - 1;
  const tolerance = METHOD_TOLERANCE[method];

  return {
    method,
    simulatedV0: false,
    avgMps,
    timeMs,
    shotRangeMs: [timeAt(Math.max(...velocities)), timeAt(Math.min(...velocities))],
    toleranceMs: tolerance > 0 ? [timeMs * (1 - tolerance), timeMs * (1 + tolerance)] : null,
    nearest,
    deviation,
    onNode: Math.abs(deviation) <= NODE_TOLERANCE,
    nodeV0Mps: avgMps * (timeMs / nearest.timeMs) ** (1 / TIME_EXPONENT),
  };
}

/** The GRT/QuickLOAD prediction itself, for loads without a measured v0. */
export function computeSimulatedObt(recipe: ObtRecipe): ObtResult | null {
  if (recipe.barrelTimeMs == null || recipe.barrelTimeV0Mps == null) return null;
  const result = computeObt(recipe, [{ avgMps: recipe.barrelTimeV0Mps, shots: [] }]);
  return result && { ...result, simulatedV0: true };
}

/** Time window to draw: all results plus the next node on either side, or
 *  nodes 1-6 while there is no v0 yet. */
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
