import type { Config } from "./config.js";
import { MARKER, renderComment, selectFindings } from "./domain/comment.js";
import { actualCostUsd, allowedInputTokens, inputCharBudget } from "./domain/cost.js";
import { selectFiles, type FileSelection, type IncludedFile } from "./domain/diff.js";
import { buildPrompt, fileBlock } from "./domain/prompt.js";
import { OUTPUT_JSON_SCHEMA, parseModelOutput } from "./domain/review-schema.js";
import {
  LlmError,
  type CompletionRequest,
  type LlmClient,
  type LlmErrorKind,
  type Logger,
  type PullRequestGateway,
} from "./ports.js";

export interface ReviewDeps {
  readonly llm: LlmClient;
  readonly pr: PullRequestGateway;
  readonly logger: Logger;
}

export interface ReviewInput {
  readonly config: Config;
  readonly title: string;
  readonly nonce: string;
}

export type Outcome =
  | { readonly status: "reviewed"; readonly findings: number; readonly costUsd: number }
  | { readonly status: "warning"; readonly kind: LlmErrorKind }
  | { readonly status: "nothing" };

// Shown in the PR. Fixed text: no API message or model output ever reaches it.
const WARNING_TEXT: Readonly<Record<LlmErrorKind, string>> = {
  timeout: "The Claude API did not answer in time.",
  rate_limit: "The Claude API is rate limited (429).",
  server: "The Claude API had a server error (5xx).",
  connection: "The runner could not reach the Claude API.",
  auth: "The Claude API rejected the key (check the ANTHROPIC_API_KEY secret).",
  bad_request: "The Claude API rejected the request (check the model input).",
  refusal: "The model declined to review this diff.",
  truncated: "The answer hit max-output-tokens before it was complete.",
  invalid_output: "The model answer did not match the review format and was discarded.",
  over_budget: "Even a reduced diff would cost more than max-cost-usd.",
  unknown: "The Claude API call failed.",
};

const blockSize = (file: IncludedFile): number => fileBlock(file).length;

/** Counting rounds before giving up on fitting the diff under the cost cap. */
export const MAX_COUNT_ROUNDS = 3;
/** Safety margin when the diff is cut again after an exact count. */
const SHRINK_MARGIN = 0.9;

async function upsert(pr: PullRequestGateway, body: string): Promise<void> {
  const id = await pr.findOwnComment(MARKER);
  if (id === undefined) {
    await pr.createComment(body);
  } else {
    await pr.updateComment(id, body);
  }
}

interface Fitted {
  readonly selection: FileSelection;
  readonly request: CompletionRequest;
}

/**
 * Chooses the files and builds the request so that the exact input tokens (counted by
 * the API, free) plus the full output cap stay within max-cost-usd. The first pass uses
 * a pessimistic estimate; if the real count is higher (non-Latin text, unusual tokens),
 * the diff is cut by the measured ratio and counted again.
 */
async function fitToBudget(deps: ReviewDeps, input: ReviewInput, first: FileSelection): Promise<Fitted> {
  const { config } = input;
  const files = first.included.map((f) => ({ path: f.path, patch: f.patch }));
  const allowed = allowedInputTokens(config);
  let selection = first;

  for (let round = 1; ; round++) {
    const prompt = buildPrompt({
      title: input.title,
      files: selection.included,
      language: config.language,
      nonce: input.nonce,
    });
    const request: CompletionRequest = {
      model: config.model,
      system: prompt.system,
      user: prompt.user,
      maxOutputTokens: config.maxOutputTokens,
      outputSchema: OUTPUT_JSON_SCHEMA,
    };
    const tokens = await deps.llm.countInputTokens(request);
    if (tokens <= allowed) return { selection, request };
    if (round >= MAX_COUNT_ROUNDS) {
      throw new LlmError(
        "over_budget",
        `${String(tokens)} input tokens exceed the ${String(allowed)} allowed`,
      );
    }
    const budget = Math.floor(selection.totalChars * (allowed / tokens) * SHRINK_MARGIN);
    const again = selectFiles(files, [], budget, blockSize);
    if (again.included.length === 0) {
      throw new LlmError("over_budget", "no file fits under max-cost-usd");
    }
    // Files cut in this round join the ones skipped before (ignored, no patch, budget).
    selection = { ...again, skipped: [...first.skipped, ...again.skipped] };
  }
}

export async function runReview(deps: ReviewDeps, input: ReviewInput): Promise<Outcome> {
  const { config } = input;
  const files = await deps.pr.listChangedFiles();

  const empty = buildPrompt({ title: input.title, files: [], language: config.language, nonce: input.nonce });
  const budget = inputCharBudget(config, empty.system.length + empty.user.length);
  const first = selectFiles(files, config.ignore, budget, blockSize);

  if (first.included.length === 0) {
    await upsert(deps.pr, renderComment({ kind: "nothing", skipped: first.skipped }));
    deps.logger.notice("Nothing to review: no file with a diff fits the inputs.");
    return { status: "nothing" };
  }

  try {
    const { selection, request } = await fitToBudget(deps, input, first);
    deps.logger.info(
      `Reviewing ${String(selection.included.length)} file(s), ${String(selection.totalChars)} chars, with ${config.model}.`,
    );
    const response = await deps.llm.complete(request);
    const review = parseModelOutput(response.text, new Set(selection.included.map((f) => f.path)));
    const { shown, hidden } = selectFindings(review.findings, config.minSeverity);
    const costUsd = actualCostUsd(config.model, response.inputTokens, response.outputTokens);
    await upsert(
      deps.pr,
      renderComment({
        kind: "reviewed",
        summary: review.summary,
        findings: shown,
        hiddenBelowMinimum: hidden,
        discarded: review.discarded,
        reviewedFiles: selection.included.length,
        skipped: selection.skipped,
        model: config.model,
        costUsd,
      }),
    );
    deps.logger.info(`Posted ${String(shown.length)} finding(s); cost about $${costUsd.toFixed(4)}.`);
    return { status: "reviewed", findings: shown.length, costUsd };
  } catch (error) {
    if (!(error instanceof LlmError)) throw error;
    deps.logger.warning(`Review skipped (${error.kind}): ${error.message}`);
    await upsert(deps.pr, renderComment({ kind: "warning", reason: WARNING_TEXT[error.kind] }));
    return { status: "warning", kind: error.kind };
  }
}
