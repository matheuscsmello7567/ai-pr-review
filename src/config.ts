import { worstCaseCostUsd } from "./domain/cost.js";
import { ConfigError } from "./domain/errors.js";
import { parseSeverity, type Severity } from "./domain/severity.js";

export const DEFAULT_MODEL = "claude-opus-5-5";

/** Generated, vendored or binary-like files: noise for a reviewer, cost for the bill. */
export const DEFAULT_IGNORE: readonly string[] = [
  "**/package-lock.json",
  "**/yarn.lock",
  "**/pnpm-lock.yaml",
  "**/uv.lock",
  "**/poetry.lock",
  "**/Cargo.lock",
  "**/go.sum",
  "dist/**",
  "build/**",
  "**/*.min.js",
  "**/*.map",
  "**/*.snap",
  "**/vendor/**",
];

export interface Config {
  readonly model: string;
  readonly language: string;
  readonly ignore: readonly string[];
  readonly minSeverity: Severity;
  readonly maxDiffChars: number;
  readonly maxOutputTokens: number;
  readonly maxCostUsd: number;
  readonly timeoutSeconds: number;
}

/** Reads one action input; returns "" when it is not set. */
export type InputReader = (name: string) => string;

// Model ids are lowercase words joined by dashes or dots (claude-opus-5-5).
const MODEL = /^[a-z0-9][a-z0-9.-]{2,63}$/;
// A language name, not a sentence: it is interpolated into the system prompt.
const LANGUAGE = /^[\p{L}][\p{L} ()-]{0,39}$/u;

function integer(read: InputReader, name: string, fallback: number, min: number, max: number): number {
  const raw = read(name).trim();
  if (raw === "") return fallback;
  if (!/^\d+$/.test(raw)) throw new ConfigError(`${name} must be a whole number, got "${raw}"`);
  const value = Number(raw);
  if (value < min || value > max) {
    throw new ConfigError(`${name} must be between ${String(min)} and ${String(max)}, got ${raw}`);
  }
  return value;
}

function usd(read: InputReader, name: string, fallback: number): number {
  const raw = read(name).trim();
  if (raw === "") return fallback;
  if (!/^\d+(\.\d+)?$/.test(raw))
    throw new ConfigError(`${name} must be a dollar amount like 0.50, got "${raw}"`);
  const value = Number(raw);
  if (value <= 0 || value > 10) throw new ConfigError(`${name} must be above 0 and at most 10, got ${raw}`);
  return value;
}

export function parseConfig(read: InputReader): Config {
  const model = read("model").trim() || DEFAULT_MODEL;
  if (!MODEL.test(model)) throw new ConfigError(`model "${model}" is not a valid model id`);

  const language = read("language").trim() || "English";
  if (!LANGUAGE.test(language)) {
    throw new ConfigError("language must be a language name of up to 40 letters, e.g. Brazilian Portuguese");
  }

  const ignoreRaw = read("ignore");
  const ignore =
    ignoreRaw.trim() === ""
      ? DEFAULT_IGNORE
      : ignoreRaw
          .split("\n")
          .map((line) => line.trim())
          .filter((line) => line !== "");

  const minSeverityRaw = read("min-severity").trim();
  const minSeverity = minSeverityRaw === "" ? "low" : parseSeverity(minSeverityRaw);

  const maxDiffChars = integer(read, "max-diff-chars", 60_000, 1, 1_000_000);
  const maxOutputTokens = integer(read, "max-output-tokens", 8_000, 1_000, 64_000);
  const maxCostUsd = usd(read, "max-cost-usd", 0.5);
  const timeoutSeconds = integer(read, "timeout-seconds", 120, 10, 600);

  if (worstCaseCostUsd(model, 0, maxOutputTokens) >= maxCostUsd) {
    throw new ConfigError(
      `max-cost-usd ($${String(maxCostUsd)}) does not even pay for max-output-tokens (${String(maxOutputTokens)}) on ${model}`,
    );
  }

  return { model, language, ignore, minSeverity, maxDiffChars, maxOutputTokens, maxCostUsd, timeoutSeconds };
}
