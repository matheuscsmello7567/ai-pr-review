export interface Price {
  /** USD per million input tokens. */
  readonly inputPerMTok: number;
  /** USD per million output tokens (thinking tokens are billed as output). */
  readonly outputPerMTok: number;
}

// Anthropic first-party list prices, checked on 2026-12-13. Update with the model list.
const PRICES: Readonly<Record<string, Price>> = {
  "claude-fable-5-2": { inputPerMTok: 8, outputPerMTok: 40 },
  "claude-fable-5-1": { inputPerMTok: 10, outputPerMTok: 50 },
  "claude-opus-5-5": { inputPerMTok: 4, outputPerMTok: 20 },
  "claude-opus-5": { inputPerMTok: 5, outputPerMTok: 25 },
  "claude-opus-4-8": { inputPerMTok: 5, outputPerMTok: 25 },
  "claude-sonnet-5-5": { inputPerMTok: 2, outputPerMTok: 10 },
  "claude-sonnet-5": { inputPerMTok: 2, outputPerMTok: 10 },
  "claude-sonnet-4-6": { inputPerMTok: 3, outputPerMTok: 15 },
  // Haiku 5.5 costs $0.10/$0.50 up to 100K input tokens and $0.50/$2.50 beyond; the cap uses the higher.
  "claude-haiku-5-5": { inputPerMTok: 0.5, outputPerMTok: 2.5 },
  "claude-haiku-4-5": { inputPerMTok: 1, outputPerMTok: 5 },
};

const MOST_EXPENSIVE: Price = { inputPerMTok: 10, outputPerMTok: 50 };

/**
 * Pessimistic chars-per-token ratio for code. Real diffs are usually ~3.5-4 chars per
 * token, so the estimate overcounts tokens and the real bill lands under the cap.
 */
export const CHARS_PER_TOKEN = 3;

/** An unknown model is priced as the most expensive known one, so the cost cap never loosens. */
export function priceOf(model: string): Price {
  return PRICES[model] ?? MOST_EXPENSIVE;
}

export function worstCaseCostUsd(model: string, inputChars: number, maxOutputTokens: number): number {
  const price = priceOf(model);
  const inputTokens = Math.ceil(inputChars / CHARS_PER_TOKEN);
  return (inputTokens * price.inputPerMTok + maxOutputTokens * price.outputPerMTok) / 1_000_000;
}

export interface CostLimits {
  readonly model: string;
  readonly maxDiffChars: number;
  readonly maxOutputTokens: number;
  readonly maxCostUsd: number;
}

/**
 * How many diff characters one run may send: the smaller of `max-diff-chars` and what
 * `max-cost-usd` still pays for after the full output cap and the prompt overhead.
 */
export function inputCharBudget(limits: CostLimits, overheadChars: number): number {
  const price = priceOf(limits.model);
  const outputUsd = (limits.maxOutputTokens * price.outputPerMTok) / 1_000_000;
  const leftUsd = limits.maxCostUsd - outputUsd;
  // The epsilon absorbs float noise (0.14 - 0.10 = 0.04000000000000001).
  const tokens = Math.floor((leftUsd * 1_000_000) / price.inputPerMTok + 1e-9);
  const chars = tokens * CHARS_PER_TOKEN - overheadChars;
  return Math.max(0, Math.min(limits.maxDiffChars, chars));
}

/** Most input tokens one run may send after reserving the full output cap. */
export function allowedInputTokens(limits: CostLimits): number {
  const price = priceOf(limits.model);
  const leftUsd = limits.maxCostUsd - (limits.maxOutputTokens * price.outputPerMTok) / 1_000_000;
  return Math.max(0, Math.floor((leftUsd * 1_000_000) / price.inputPerMTok + 1e-9));
}

export function actualCostUsd(model: string, inputTokens: number, outputTokens: number): number {
  const price = priceOf(model);
  return (inputTokens * price.inputPerMTok + outputTokens * price.outputPerMTok) / 1_000_000;
}
