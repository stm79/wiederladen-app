import { describe, expect, it } from "vitest";
import { inchesToMm, fpsToMps } from "@/lib/units/conversions";
import { barrelTimeAt, computeObt, ESTIMATE_TOLERANCE, isOutsideModelRange, obtTimeMs, obtWindow } from "./obt";

const load = {
  id: "l1",
  label: "#001",
  chargeGrains: 43,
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

describe("barrelTimeAt", () => {
  it("estimates Long's QuickLOAD results (.223 AI, 27 inch) within the stated tolerance", () => {
    const cases = [[2951, 1.249], [2945, 1.24], [2884, 1.259], [2858, 1.277], [2923, 1.244], [2993, 1.238]];
    for (const [fps, ms] of cases) {
      const t = barrelTimeAt(
        { barrelLenMm: inchesToMm(27), oalMm: inchesToMm(2.397), barrelTimeMs: null, barrelTimeV0Mps: null },
        fpsToMps(fps)
      );
      expect(Math.abs(t / ms - 1)).toBeLessThan(ESTIMATE_TOLERANCE + 0.005);
    }
  });

  it("scales a simulated reference to the measured v0", () => {
    const input = { barrelLenMm: 508, oalMm: 71, barrelTimeMs: 1.1, barrelTimeV0Mps: 800 };
    expect(barrelTimeAt(input, 800)).toBeCloseTo(1.1);
    expect(barrelTimeAt(input, 880)).toBeCloseTo(1.0);
  });
});

describe("computeObt", () => {
  it("returns null without velocities", () => {
    expect(computeObt(508, { ...load, velocitySets: [] })).toBeNull();
    expect(computeObt(508, { ...load, velocitySets: [{ avgMps: null, shots: [] }] })).toBeNull();
  });

  it("finds the node and the v0 that would hit it", () => {
    const node = obtTimeMs(508, 5);
    const r = computeObt(508, {
      ...load,
      barrelTimeMs: node * 1.03,
      barrelTimeV0Mps: 800,
      velocitySets: [{ avgMps: 800, shots: [{ velocityMps: 795 }, { velocityMps: 805 }] }],
    })!;
    expect(r.method).toBe("reference");
    expect(r.nearest.n).toBe(5);
    expect(r.deviation).toBeCloseTo(0.03);
    expect(r.onNode).toBe(false);
    expect(r.nodeV0Mps).toBeCloseTo(824);
    expect(r.toleranceMs).toBeNull();
    expect(r.shotRangeMs[0]).toBeLessThan(r.timeMs);
    expect(r.shotRangeMs[1]).toBeGreaterThan(r.timeMs);
  });

  it("falls back to set averages when there are no single shots", () => {
    const r = computeObt(508, { ...load, velocitySets: [{ avgMps: 810, shots: [] }] })!;
    expect(r.avgMps).toBe(810);
    expect(r.shotCount).toBe(0);
    expect(r.method).toBe("estimate");
  });
});

describe("obtWindow", () => {
  it("contains every result and a node on each side", () => {
    const r = computeObt(508, { ...load, velocitySets: [{ avgMps: 810, shots: [] }] })!;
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
