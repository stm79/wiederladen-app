import { describe, expect, it } from "vitest";
import { loadSchema } from "./load";

const base = { loadNumber: 1, variantLetter: "A", createdAt: "2026-12-31", firearmId: "f1", chargeGrains: 43 };
const errorPaths = (input: object) => loadSchema.safeParse(input).error?.issues.map((i) => i.path[0]) ?? [];

describe("loadSchema barrel time", () => {
  it("accepts both values or neither", () => {
    expect(errorPaths(base)).toEqual([]);
    expect(errorPaths({ ...base, barrelTimeMs: null, barrelTimeV0Mps: null })).toEqual([]);
    expect(errorPaths({ ...base, barrelTimeMs: 1.12, barrelTimeV0Mps: 800 })).toEqual([]);
  });

  it("points at the missing half of the pair", () => {
    expect(errorPaths({ ...base, barrelTimeMs: 1.12 })).toEqual(["barrelTimeV0Mps"]);
    expect(errorPaths({ ...base, barrelTimeV0Mps: 800 })).toEqual(["barrelTimeMs"]);
  });
});
