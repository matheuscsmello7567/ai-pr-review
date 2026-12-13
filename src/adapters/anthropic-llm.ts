import Anthropic from "@anthropic-ai/sdk";
import {
  LlmError,
  type CompletionRequest,
  type CompletionResponse,
  type LlmClient,
  type LlmErrorKind,
} from "../ports.js";

export interface AnthropicLlmOptions {
  readonly apiKey: string;
  readonly timeoutMs: number;
  /** Extra attempts after a 429, a 5xx or a failed connection. Never after a timeout. */
  readonly maxRetries?: number;
  /** Injected in tests; production uses the global fetch. */
  readonly fetch?: typeof fetch;
  /** Injected in tests; production waits for real. */
  readonly sleep?: (ms: number) => Promise<void>;
}

export const DEFAULT_MAX_RETRIES = 2;
export const RETRY_BASE_MS = 2_000;

/**
 * Failures where the API produced no billed answer, so trying again cannot double the
 * cost. A timeout is not here: the server may still finish and bill the first attempt.
 * (The SDK's own retries are off because it also retries timeouts.)
 */
const RETRYABLE = new Set<LlmErrorKind>(["rate_limit", "server", "connection"]);

/**
 * Fixed on purpose: the SDK would otherwise honor ANTHROPIC_BASE_URL from the
 * environment, and a variable set by an earlier step could send the key elsewhere.
 */
export const API_BASE_URL = "https://api.anthropic.com";

/** Maps SDK errors to LlmError. Only the status and request id are kept, never the API's message. */
export function toLlmError(error: unknown): LlmError {
  if (error instanceof Anthropic.APIConnectionTimeoutError) {
    return new LlmError("timeout", "the request to the Claude API timed out");
  }
  if (error instanceof Anthropic.APIConnectionError) {
    return new LlmError("connection", "could not connect to the Claude API");
  }
  if (error instanceof Anthropic.APIError) {
    const status: number = typeof error.status === "number" ? error.status : 0;
    const detail = `the Claude API returned HTTP ${String(status)}${error.requestID ? ` (request id ${error.requestID})` : ""}`;
    if (status === 429) return new LlmError("rate_limit", detail);
    if (status === 408) return new LlmError("timeout", detail);
    if (status >= 500) return new LlmError("server", detail);
    if (status === 401 || status === 403) return new LlmError("auth", detail);
    if (status >= 400) return new LlmError("bad_request", detail);
    return new LlmError("unknown", detail);
  }
  return new LlmError("unknown", "the Claude API call failed");
}

export class AnthropicLlm implements LlmClient {
  private readonly client: Anthropic;
  private readonly maxRetries: number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(options: AnthropicLlmOptions) {
    this.client = new Anthropic({
      apiKey: options.apiKey,
      baseURL: API_BASE_URL,
      timeout: options.timeoutMs,
      maxRetries: 0,
      ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    });
    this.maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
    this.sleep = options.sleep ?? ((ms): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  private async withRetry<T>(call: () => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await call();
      } catch (error) {
        const failure = toLlmError(error);
        if (!RETRYABLE.has(failure.kind) || attempt >= this.maxRetries) throw failure;
        await this.sleep(RETRY_BASE_MS * 2 ** attempt);
      }
    }
  }

  private params(request: CompletionRequest): Anthropic.MessageCountTokensParams {
    return {
      model: request.model,
      system: request.system,
      messages: [{ role: "user", content: request.user }],
      // No tools: the model can only answer with JSON text, it cannot ask to run anything.
      output_config: { format: { type: "json_schema", schema: { ...request.outputSchema } } },
    };
  }

  /** Exact input tokens of the request, from the free count_tokens endpoint. */
  async countInputTokens(request: CompletionRequest): Promise<number> {
    const counted = await this.withRetry(() => this.client.messages.countTokens(this.params(request)));
    return counted.input_tokens;
  }

  async complete(request: CompletionRequest): Promise<CompletionResponse> {
    const message = await this.withRetry(() =>
      this.client.messages.create({ ...this.params(request), max_tokens: request.maxOutputTokens }),
    );

    if (message.stop_reason === "refusal") {
      throw new LlmError("refusal", "the model declined the request");
    }
    if (message.stop_reason === "max_tokens") {
      throw new LlmError("truncated", "the answer reached max-output-tokens");
    }
    const text = message.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");
    if (text === "") {
      throw new LlmError("invalid_output", "the model returned no text");
    }
    return {
      text,
      inputTokens: message.usage.input_tokens,
      outputTokens: message.usage.output_tokens,
    };
  }
}
