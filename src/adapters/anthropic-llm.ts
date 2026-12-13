import Anthropic from "@anthropic-ai/sdk";
import { LlmError, type CompletionRequest, type CompletionResponse, type LlmClient } from "../ports.js";

export interface AnthropicLlmOptions {
  readonly apiKey: string;
  readonly timeoutMs: number;
  /** The SDK retries 408/409/429/5xx and connection errors with backoff. */
  readonly maxRetries?: number;
  /** Injected in tests; production uses the global fetch. */
  readonly fetch?: typeof fetch;
}

export const DEFAULT_MAX_RETRIES = 2;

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

  constructor(options: AnthropicLlmOptions) {
    this.client = new Anthropic({
      apiKey: options.apiKey,
      baseURL: API_BASE_URL,
      timeout: options.timeoutMs,
      maxRetries: options.maxRetries ?? DEFAULT_MAX_RETRIES,
      ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    });
  }

  async complete(request: CompletionRequest): Promise<CompletionResponse> {
    let message: Anthropic.Message;
    try {
      message = await this.client.messages.create({
        model: request.model,
        max_tokens: request.maxOutputTokens,
        system: request.system,
        messages: [{ role: "user", content: request.user }],
        // No tools: the model can only answer with JSON text, it cannot ask to run anything.
        output_config: { format: { type: "json_schema", schema: { ...request.outputSchema } } },
      });
    } catch (error) {
      throw toLlmError(error);
    }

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
