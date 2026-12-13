import { describe, expect, it } from "vitest";
import { atLeast, parseSeverity, SEVERITIES, severityRank } from "../src/domain/severity.js";

describe("severity", () => {
  it("orders from info to critical", () => {
    const ranks = SEVERITIES.map(severityRank);
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    expect(severityRank("critical")).toBeGreaterThan(severityRank("high"));
  });

  it("parses case-insensitively and trims", () => {
    expect(parseSeverity(" HIGH ")).toBe("high");
  });

  it("rejects unknown values", () => {
    expect(() => parseSeverity("urgent")).toThrow(/min-severity/);
  });

  it("compares against a minimum, inclusive", () => {
    expect(atLeast("medium", "medium")).toBe(true);
    expect(atLeast("high", "medium")).toBe(true);
    expect(atLeast("low", "medium")).toBe(false);
  });
});
