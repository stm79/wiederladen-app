/**
 * Small lumped-parameter interior ballistics model, used for one thing only:
 * the barrel time that goes with a *measured* v0. Charge, bullet, case and
 * barrel are known; the powder's burn rate isn't, so it is solved for until
 * the model reproduces the v0. Any powder then needs no data of its own.
 *
 * The burn shape was tuned on the nine QuickLOAD results in Chris Long's OBT
 * paper (.223 AI, 27"), which it reproduces within 2.5 %. The pressures are
 * NOT good enough to judge a load and must never be shown as such.
 */
const ENERGY_J_PER_KG = 3.75e6;
const KAPPA = 1.235;
const PROGRESSIVITY = 0.5;
const PROGRESSIVE_UNTIL = 0.52;
const SOLID_DENSITY = 1600; // kg/m³
const COVOLUME = 1e-3; // m³/kg
const START_PRESSURE = 250e5; // Pa
const HEAT_LOSS = 1.1;
const FRICTION = 0.97;
const STEP_S = 1e-6;
const MAX_TIME_S = 6e-3;
/** Beyond this the inputs can't belong together (typo in charge, v0, …). */
const IMPLAUSIBLE_PRESSURE = 6000e5;

export interface ShotInput {
  bulletMassG: number;
  chargeG: number;
  bulletDiameterMm: number;
  caseVolumeCm3: number;
  /** How far the bullet sits in the case. */
  seatingDepthMm: number;
  /** Bullet base from its seated position to the muzzle. */
  travelMm: number;
}

function simulate(input: ShotInput, burnRate: number) {
  const area = (Math.PI / 4) * (input.bulletDiameterMm / 1e3) ** 2 * 0.987; // lands
  const charge = input.chargeG / 1e3;
  const mass = input.bulletMassG / 1e3 + charge / 2;
  const travel = input.travelMm / 1e3;
  const volume0 = input.caseVolumeCm3 * 1e-6 - (area * input.seatingDepthMm) / 1e3;
  const force = ENERGY_J_PER_KG * (KAPPA - 1);

  let burnt = 0.01;
  let x = 0;
  let v = 0;
  let t = 0;
  let peak = 0;
  const pressures: number[] = [];
  while (x < travel && t < MAX_TIME_S) {
    const shape =
      burnt < PROGRESSIVE_UNTIL
        ? 1 + PROGRESSIVITY * burnt
        : (1 + PROGRESSIVITY * PROGRESSIVE_UNTIL) * Math.sqrt(Math.max(0, (1 - burnt) / (1 - PROGRESSIVE_UNTIL)));
    const volume = volume0 + area * x - (charge * (1 - burnt)) / SOLID_DENSITY - charge * burnt * COVOLUME;
    if (volume <= 0) return null;
    const p = Math.max(1e5, (force * charge * burnt - ((KAPPA - 1) / 2) * mass * v * v * HEAT_LOSS) / volume);
    burnt = Math.min(1, burnt + burnRate * shape * (p / 1e5) * STEP_S);
    if (x > 0 || p > START_PRESSURE) v += ((area * p) / mass) * STEP_S * FRICTION;
    x += v * STEP_S;
    t += STEP_S;
    peak = Math.max(peak, p);
    pressures.push(p);
  }
  if (x < travel) return null;
  // Barrel time counts from 10 % of peak pressure.
  const start = pressures.findIndex((p) => p >= peak * 0.1);
  return { v0Mps: v, timeMs: (pressures.length - 1 - start) * STEP_S * 1e3, peak };
}

/** Barrel time (ms) at the measured v0, or null if no plausible burn rate
 *  explains it. */
export function simulateBarrelTime(input: ShotInput, v0Mps: number): number | null {
  let slow = 0.05;
  let fast = 2.5;
  for (let i = 0; i < 20; i++) {
    const mid = Math.sqrt(slow * fast);
    const shot = simulate(input, mid);
    if (shot && shot.v0Mps < v0Mps) slow = mid;
    else if (shot) fast = mid;
    else slow = mid; // never left the barrel
  }
  const shot = simulate(input, fast);
  if (!shot || Math.abs(shot.v0Mps / v0Mps - 1) > 0.005 || shot.peak > IMPLAUSIBLE_PRESSURE) return null;
  return shot.timeMs;
}
