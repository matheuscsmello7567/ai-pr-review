import { describe, expect, it } from "vitest";
import {
  actualCostUsd,
  CHARS_PER_TOKEN,
  inputCharBudget,
  priceOf,
  worstCaseCostUsd,
} from "../src/domain/cost.js";

describe("priceOf", () => {
  it("knows the default model", () => {
    expect(priceOf("claude-opus-5-5")).toEqual({ inputPerMTok: 4, outputPerMTok: 20 });
  });

  it("assumes the most expensive known price for an unknown model, so the cap still holds", () => {
    expect(priceOf("claude-something-new")).toEqual({ inputPerMTok: 10, outputPerMTok: 50 });
  });
});

describe("worstCaseCostUsd", () => {
  it("counts every input char as 1/CHARS_PER_TOKEN tokens and the full output cap", () => {
    // 30k chars -> 10k tokens * $4/M = $0.04 ; 5k output * $20/M = $0.10
    expect(worstCaseCostUsd("claude-opus-5-5", 30_000, 5_000)).toBeCloseTo(0.14, 10);
  });
});

describe("inputCharBudget", () => {
  it("is the smaller of max-diff-chars and what max-cost-usd can pay for", () => {
    expect(
      inputCharBudget(
        { model: "claude-opus-5-5", maxDiffChars: 1_000, maxOutputTokens: 5_000, maxCostUsd: 1 },
        0,
      ),
    ).toBe(1_000);
    // $0.14 pays 5k output ($0.10) + 10k input tokens ($0.04) = 30k chars
    expect(
      inputCharBudget(
        { model: "claude-opus-5-5", maxDiffChars: 1_000_000, maxOutputTokens: 5_000, maxCostUsd: 0.14 },
        0,
      ),
    ).toBe(30_000);
  });

  it("reserves room for the prompt overhead", () => {
    expect(
      inputCharBudget(
        { model: "claude-opus-5-5", maxDiffChars: 1_000_000, maxOutputTokens: 5_000, maxCostUsd: 0.14 },
        2_000,
      ),
    ).toBe(28_000);
  });

  it("is zero when the output cap alone already costs more than the limit", () => {
    expect(
      inputCharBudget(
        { model: "claude-opus-5-5", maxDiffChars: 1_000, maxOutputTokens: 5_000, maxCostUsd: 0.05 },
        0,
      ),
    ).toBe(0);
  });

  it("keeps the worst case at or under the limit", () => {
    const limits = {
      model: "claude-opus-5-5",
      maxDiffChars: 10_000_000,
      maxOutputTokens: 8_000,
      maxCostUsd: 0.5,
    };
    const chars = inputCharBudget(limits, 3_000);
    expect(worstCaseCostUsd(limits.model, chars + 3_000, limits.maxOutputTokens)).toBeLessThanOrEqual(0.5);
    expect(CHARS_PER_TOKEN).toBe(3);
  });
});

describe("actualCostUsd", () => {
  it("prices the tokens the API reported", () => {
    expect(actualCostUsd("claude-opus-5-5", 1_000_000, 100_000)).toBeCloseTo(6, 10);
  });
});
