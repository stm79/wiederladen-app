import { describe, expect, it } from "vitest";
import { fpsToMps, inchesToMm } from "@/lib/units/conversions";
import { simulateBarrelTime } from "./ballistics";
import { findCartridge } from "./cartridges";
import { barrelTime, computeObt, computeSimulatedObt, isOutsideModelRange, obtTimeMs, obtWindow, type ObtRecipe } from "./obt";

const recipe: ObtRecipe = {
  barrelLenMm: 508,
  caliber: ".308 Winchester",
  chargeGrains: 43,
  bulletWeightGr: 168,
  oalMm: 71,
  barrelTimeMs: null,
  barrelTimeV0Mps: null,
};

describe("obtTimeMs", () => {
  it("matches published values for a 24 inch barrel", () => {
    const expected = [0.816, 0.8948, 1.0221, 1.1016, 1.2282, 1.3084, 1.4343];
    expected.forEach((ms, i) => expect(obtTimeMs(inchesToMm(24), i + 1)).toBeCloseTo(ms, 3));
  });
});

describe("simulateBarrelTime", () => {
  // Tables 2 and 3 of Long's paper: .223 AI, 27" barrel, QuickLOAD results.
  it.each([
    [75, 25.0, 2.397, 2951, 1.249],
    [75, 24.5, 2.397, 2945, 1.24],
    [75, 24.4, 2.397, 2884, 1.259],
    [75, 24.3, 2.397, 2858, 1.277],
    [80, 25.5, 2.374, 2968, 1.188],
    [80, 25.0, 2.374, 2923, 1.244],
    [75, 25.5, 2.525, 2989, 1.226],
    [75, 24.5, 2.525, 2993, 1.238],
    [75, 25.5, 2.525, 2917, 1.25],
  ])("%d gr, %d gr powder at %d in: %d fps → %d ms within 3 %%", (bullet, charge, oalIn, fps, ms) => {
    const baseMm = inchesToMm(oalIn - (bullet === 75 ? 1.105 : 1.066));
    const t = simulateBarrelTime(
      {
        bulletMassG: bullet * 0.0648,
        chargeG: charge * 0.0648,
        bulletDiameterMm: 5.69,
        caseVolumeCm3: 2.05,
        seatingDepthMm: 44.7 - baseMm,
        travelMm: inchesToMm(27) - baseMm,
      },
      fpsToMps(fps)
    )!;
    expect(Math.abs(t / ms - 1)).toBeLessThan(0.03);
  });
});

describe("findCartridge", () => {
  it("understands common spellings", () => {
    const win308 = findCartridge(".308 Winchester");
    expect(win308?.bulletDiameterMm).toBe(7.82);
    for (const s of [".308 Win.", "308 win", ".308", ".308 Win. (7,62x51)"]) expect(findCartridge(s)).toEqual(win308);
    expect(findCartridge("8 x 57 JS")).toEqual(findCartridge("8x57 IS"));
    expect(findCartridge("6,5 Creedmoor")).toEqual(findCartridge("6.5 Creedmoor"));
  });

  it("gives up on unknown or ambiguous names", () => {
    expect(findCartridge("9mm Luger")).toBeNull();
    expect(findCartridge(".300")).toBeNull();
    expect(findCartridge("")).toBeNull();
  });
});

describe("barrelTime", () => {
  it("prefers the GRT value, scaled to the measured v0", () => {
    const r = { ...recipe, barrelTimeMs: 1.1, barrelTimeV0Mps: 800 };
    expect(barrelTime(r, 800)).toEqual({ method: "reference", timeMs: 1.1 });
    expect(barrelTime(r, 816).timeMs).toBeCloseTo(1.1 * (1 - 0.0302), 3);
  });

  it("simulates when the cartridge is known", () => {
    const { method, timeMs } = barrelTime(recipe, 795);
    expect(method).toBe("simulation");
    expect(timeMs).toBeGreaterThan(0.98);
    expect(timeMs).toBeLessThan(1.15);
  });

  it("falls back to the rule of thumb", () => {
    expect(barrelTime({ ...recipe, bulletWeightGr: null }, 795).method).toBe("estimate");
    expect(barrelTime({ ...recipe, caliber: "Wildcat" }, 795).method).toBe("estimate");
    // 43 gr can't push 168 gr to 1200 m/s
    expect(barrelTime(recipe, 1200).method).toBe("estimate");
  });
});

describe("computeObt", () => {
  it("returns null without velocities", () => {
    expect(computeObt(recipe, [])).toBeNull();
    expect(computeObt(recipe, [{ avgMps: null, shots: [] }])).toBeNull();
  });

  it("finds the node and a v0 that actually hits it", () => {
    const r = { ...recipe, barrelTimeMs: obtTimeMs(508, 5) * 1.03, barrelTimeV0Mps: 800 };
    const result = computeObt(r, [{ avgMps: 800, shots: [{ velocityMps: 795 }, { velocityMps: 805 }] }])!;
    expect(result.nearest.n).toBe(5);
    expect(result.deviation).toBeCloseTo(0.03);
    expect(result.onNode).toBe(false);
    expect(result.toleranceMs).toBeNull();
    expect(result.shotRangeMs[0]).toBeLessThan(result.timeMs);
    expect(result.shotRangeMs[1]).toBeGreaterThan(result.timeMs);
    expect(barrelTime(r, result.nodeV0Mps).timeMs).toBeCloseTo(result.nearest.timeMs);
  });

  it("uses set averages when there are no single shots", () => {
    expect(computeObt(recipe, [{ avgMps: 800, shots: [] }])!.avgMps).toBe(800);
  });
});

describe("computeSimulatedObt", () => {
  it("places the GRT prediction without any measurement", () => {
    const result = computeSimulatedObt({ ...recipe, barrelTimeMs: 1.1, barrelTimeV0Mps: 800 })!;
    expect(result).toMatchObject({ simulatedV0: true, method: "reference", avgMps: 800, timeMs: 1.1, toleranceMs: null });
    expect(result.shotRangeMs).toEqual([1.1, 1.1]);
  });

  it("needs both values", () => {
    expect(computeSimulatedObt(recipe)).toBeNull();
    expect(computeSimulatedObt({ ...recipe, barrelTimeMs: 1.1 })).toBeNull();
  });
});

describe("obtWindow", () => {
  it("contains every result and a node on each side", () => {
    const r = computeObt(recipe, [{ avgMps: 800, shots: [] }])!;
    const w = obtWindow(508, [r]);
    expect(w.min).toBeLessThan(r.toleranceMs![0]);
    expect(w.max).toBeGreaterThan(r.toleranceMs![1]);
    expect(w.nodes[0].timeMs).toBeLessThan(r.timeMs);
    expect(w.nodes.at(-1)!.timeMs).toBeGreaterThan(r.timeMs);
  });
});

it("flags barrel lengths outside the model", () => {
  expect(isOutsideModelRange(inchesToMm(16))).toBe(false);
  expect(isOutsideModelRange(300)).toBe(true);
});
