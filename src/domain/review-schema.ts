import { z } from "zod";
import { LlmError } from "../ports.js";
import { SEVERITIES, type Severity } from "./severity.js";

/** Upper bounds for what the model may return. Anything bigger is rejected whole. */
export const LIMITS = {
  summary: 1_500,
  findings: 30,
  path: 500,
  title: 150,
  explanation: 1_500,
  suggestion: 3_000,
  line: 10_000_000,
} as const;

/**
 * Sent to the API as the structured-output format. Kept small on purpose: only types,
 * enums and closed objects, the subset structured outputs supports everywhere.
 * `line` 0 means "the whole file"; an empty `suggestion` means "no suggestion".
 */
export const OUTPUT_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["summary", "findings"],
  properties: {
    summary: { type: "string" },
    findings: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["path", "line", "severity", "title", "explanation", "suggestion"],
        properties: {
          path: { type: "string" },
          line: { type: "integer" },
          severity: { type: "string", enum: [...SEVERITIES] },
          title: { type: "string" },
          explanation: { type: "string" },
          suggestion: { type: "string" },
        },
      },
    },
  },
} as const;

/** The same contract, enforced locally with the limits. The API schema is a hint; this is the gate. */
const FindingSchema = z.strictObject({
  path: z.string().min(1).max(LIMITS.path),
  line: z.number().int().min(0).max(LIMITS.line),
  severity: z.enum(SEVERITIES),
  title: z.string().min(1).max(LIMITS.title),
  explanation: z.string().max(LIMITS.explanation),
  suggestion: z.string().max(LIMITS.suggestion),
});

const OutputSchema = z.strictObject({
  summary: z.string().max(LIMITS.summary),
  findings: z.array(FindingSchema).max(LIMITS.findings),
});

export interface Finding {
  readonly path: string;
  readonly line: number;
  readonly severity: Severity;
  readonly title: string;
  readonly explanation: string;
  readonly suggestion: string;
}

export interface ModelReview {
  readonly summary: string;
  readonly findings: readonly Finding[];
  /** Findings dropped because they point at a file that was not in the reviewed diff. */
  readonly discarded: number;
}

/**
 * Turns the model's raw text into a review, or throws LlmError("invalid_output").
 * The model read untrusted content, so its output is untrusted too: it must be JSON,
 * match the closed schema and stay within the limits, and it may only talk about the
 * files it was shown. Nothing in it is ever executed; it is only rendered as text.
 */
export function parseModelOutput(text: string, reviewedPaths: ReadonlySet<string>): ModelReview {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new LlmError("invalid_output", "the model did not return JSON");
  }
  const parsed = OutputSchema.safeParse(raw);
  if (!parsed.success) {
    throw new LlmError("invalid_output", "the model output does not match the review schema");
  }
  const findings = parsed.data.findings.filter((f) => reviewedPaths.has(f.path));
  return {
    summary: parsed.data.summary,
    findings,
    discarded: parsed.data.findings.length - findings.length,
  };
}
