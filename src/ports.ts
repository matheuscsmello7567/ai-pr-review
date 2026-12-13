// The boundaries of the action. The use case (review.ts) depends only on these
// interfaces; the Anthropic SDK and Octokit live behind them in src/adapters.

/** A file of the pull request, as the GitHub API reports it. */
export interface ChangedFile {
  readonly path: string;
  /** Unified diff of the file. GitHub omits it for binary and very large files. */
  readonly patch: string | undefined;
}

export interface CompletionRequest {
  readonly model: string;
  readonly system: string;
  readonly user: string;
  readonly maxOutputTokens: number;
  /** JSON schema the model output must follow (structured outputs). */
  readonly outputSchema: Readonly<Record<string, unknown>>;
}

export interface CompletionResponse {
  /** The raw text the model returned. Untrusted: the use case validates it. */
  readonly text: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
}

export type LlmErrorKind =
  | "timeout"
  | "rate_limit"
  | "server"
  | "connection"
  | "auth"
  | "bad_request"
  | "refusal"
  | "truncated"
  | "invalid_output"
  | "over_budget"
  | "unknown";

/**
 * Any failure of the model call. The message is written by this project, never
 * copied from the API, so it cannot carry a key, a header or PR content into the log.
 */
export class LlmError extends Error {
  constructor(
    readonly kind: LlmErrorKind,
    message: string,
  ) {
    super(message);
    this.name = "LlmError";
  }
}

export interface LlmClient {
  /** Exact input tokens the request would use. Throws LlmError on failure. */
  countInputTokens(request: CompletionRequest): Promise<number>;
  /** Throws LlmError on every failure of the API or of the response. */
  complete(request: CompletionRequest): Promise<CompletionResponse>;
}

export interface PullRequestGateway {
  listChangedFiles(): Promise<readonly ChangedFile[]>;
  /** Id of the comment this action posted earlier on the PR, if any. */
  findOwnComment(marker: string): Promise<number | undefined>;
  createComment(body: string): Promise<void>;
  updateComment(id: number, body: string): Promise<void>;
}

export interface Logger {
  info(message: string): void;
  notice(message: string): void;
  warning(message: string): void;
}
