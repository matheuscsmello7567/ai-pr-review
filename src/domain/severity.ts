import { ConfigError } from "./errors.js";

export const SEVERITIES = ["info", "low", "medium", "high", "critical"] as const;
export type Severity = (typeof SEVERITIES)[number];

export function severityRank(severity: Severity): number {
  return SEVERITIES.indexOf(severity);
}

export function parseSeverity(raw: string): Severity {
  const value = raw.trim().toLowerCase();
  const found = SEVERITIES.find((s) => s === value);
  if (found === undefined) {
    throw new ConfigError(`min-severity must be one of: ${SEVERITIES.join(", ")}`);
  }
  return found;
}

export function atLeast(severity: Severity, minimum: Severity): boolean {
  return severityRank(severity) >= severityRank(minimum);
}
