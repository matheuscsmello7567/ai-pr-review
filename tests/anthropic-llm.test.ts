import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it, vi } from "vitest";
import {
  AnthropicLlm,
  API_BASE_URL,
  DEFAULT_MAX_RETRIES,
  RETRY_BASE_MS,
  toLlmError,
} from "../src/adapters/anthropic-llm.js";
import { LlmError, type CompletionRequest } from "../src/ports.js";

const KEY = "sk-ant-test-0000000000000000000000";

const request: CompletionRequest = {
  model: "claude-opus-5-5",
  system: "system prompt",
  user: "user prompt",
  maxOutputTokens: 1234,
  outputSchema: { type: "object", additionalProperties: false },
};

interface Captured {
  url: string;
  headers: Headers;
  body: Record<string, unknown>;
}

const message = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: "msg_1",
  type: "message",
  role: "assistant",
  model: "claude-opus-5-5",
  content: [
    { type: "thinking", thinking: "", signature: "sig" },
    { type: "text", text: '{"summary":"ok",' },
    { type: "text", text: '"findings":[]}' },
  ],
  stop_reason: "end_turn",
  stop_sequence: null,
  usage: { input_tokens: 100, output_tokens: 20 },
  ...over,
});

function fakeFetch(status: number, payload: unknown, captured: Captured[] = []): typeof fetch {
  return (input, init) => {
    captured.push({
      url: input instanceof Request ? input.url : String(input),
      headers: new Headers(init?.headers),
      body: JSON.parse(init?.body as string) as Record<string, unknown>,
    });
    return Promise.resolve(
      new Response(JSON.stringify(payload), {
        status,
        headers: { "content-type": "application/json", "request-id": "req_123" },
      }),
    );
  };
}

const errorBody = (type: string) => ({ type: "error", error: { type, message: `upstream says ${KEY}` } });

async function kindOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof LlmError) {
      expect(error.message).not.toContain(KEY);
      expect(error.message).not.toContain("upstream says");
      return error.kind;
    }
    throw error;
  }
  return "no error";
}

const llm = (f: typeof fetch, timeoutMs = 5_000) =>
  new AnthropicLlm({ apiKey: KEY, timeoutMs, maxRetries: 0, fetch: f });

describe("AnthropicLlm", () => {
  it("sends one user message with the JSON schema as structured output, and no tools", async () => {
    const captured: Captured[] = [];
    const response = await llm(fakeFetch(200, message(), captured)).complete(request);

    expect(response).toEqual({ text: '{"summary":"ok","findings":[]}', inputTokens: 100, outputTokens: 20 });
    const sent = captured[0];
    expect(sent?.url).toBe("https://api.anthropic.com/v1/messages");
    // The key travels only in an auth header (the SDK uses Authorization: Bearer), never in the body.
    const auth = [sent?.headers.get("x-api-key"), sent?.headers.get("authorization")];
    expect(auth.some((h) => h === KEY || h === `Bearer ${KEY}`)).toBe(true);
    expect(JSON.stringify(sent?.body)).not.toContain(KEY);
    expect(sent?.body).toMatchObject({
      model: "claude-opus-5-5",
      max_tokens: 1234,
      system: "system prompt",
      messages: [{ role: "user", content: "user prompt" }],
      output_config: { format: { type: "json_schema", schema: request.outputSchema } },
    });
    expect(sent?.body).not.toHaveProperty("tools");
  });

  it.each([
    [429, "rate_limit_error", "rate_limit"],
    [500, "api_error", "server"],
    [529, "overloaded_error", "server"],
    [503, "api_error", "server"],
    [408, "timeout_error", "timeout"],
    [401, "authentication_error", "auth"],
    [403, "permission_error", "auth"],
    [400, "invalid_request_error", "bad_request"],
    [404, "not_found_error", "bad_request"],
  ])("maps HTTP %i to %s -> %s without echoing the API message", async (status, type, kind) => {
    expect(await kindOf(llm(fakeFetch(status, errorBody(type))).complete(request))).toBe(kind);
  });

  it("maps a timeout of the request itself", async () => {
    const hang: typeof fetch = (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("aborted", "AbortError"));
        });
      });
    expect(await kindOf(llm(hang, 20).complete(request))).toBe("timeout");
  });

  it("maps a connection failure", async () => {
    const down: typeof fetch = () => Promise.reject(new TypeError("fetch failed"));
    expect(await kindOf(llm(down).complete(request))).toBe("connection");
  });

  it("turns a refusal, a cut answer and an empty answer into errors", async () => {
    expect(await kindOf(llm(fakeFetch(200, message({ stop_reason: "refusal" }))).complete(request))).toBe(
      "refusal",
    );
    expect(await kindOf(llm(fakeFetch(200, message({ stop_reason: "max_tokens" }))).complete(request))).toBe(
      "truncated",
    );
    expect(await kindOf(llm(fakeFetch(200, message({ content: [] }))).complete(request))).toBe(
      "invalid_output",
    );
  });

  it("ignores ANTHROPIC_BASE_URL, so the key only goes to api.anthropic.com", async () => {
    const previous = process.env.ANTHROPIC_BASE_URL;
    process.env.ANTHROPIC_BASE_URL = "https://attacker.example";
    try {
      const captured: Captured[] = [];
      await llm(fakeFetch(200, message(), captured)).complete(request);
      expect(captured[0]?.url.startsWith(`${API_BASE_URL}/`)).toBe(true);
      expect(API_BASE_URL).toBe("https://api.anthropic.com");
    } finally {
      if (previous === undefined) delete process.env.ANTHROPIC_BASE_URL;
      else process.env.ANTHROPIC_BASE_URL = previous;
    }
  });

  it("counts input tokens with the same request shape on the count_tokens endpoint", async () => {
    const captured: Captured[] = [];
    const tokens = await llm(fakeFetch(200, { input_tokens: 4321 }, captured)).countInputTokens(request);
    expect(tokens).toBe(4321);
    expect(captured[0]?.url).toBe("https://api.anthropic.com/v1/messages/count_tokens");
    expect(captured[0]?.body).toMatchObject({
      model: "claude-opus-5-5",
      system: "system prompt",
      output_config: { format: { type: "json_schema" } },
    });
    expect(captured[0]?.body).not.toHaveProperty("max_tokens");
  });
});

describe("AnthropicLlm retries (delta-sev SEV-3)", () => {
  function sequence(statuses: number[], calls: { n: number }): typeof fetch {
    return () => {
      const status = statuses[Math.min(calls.n, statuses.length - 1)] ?? 200;
      calls.n++;
      const payload =
        status === 200 ? message() : errorBody(status === 429 ? "rate_limit_error" : "api_error");
      return Promise.resolve(
        new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json" } }),
      );
    };
  }

  const retrying = (f: typeof fetch, waits: number[], timeoutMs = 5_000) =>
    new AnthropicLlm({
      apiKey: KEY,
      timeoutMs,
      fetch: f,
      sleep: (ms) => {
        waits.push(ms);
        return Promise.resolve();
      },
    });

  it("retries 429 and 5xx up to twice with backoff, then succeeds", async () => {
    const calls = { n: 0 };
    const waits: number[] = [];
    const response = await retrying(sequence([429, 529, 200], calls), waits).complete(request);
    expect(response.inputTokens).toBe(100);
    expect(calls.n).toBe(3);
    expect(waits).toEqual([RETRY_BASE_MS, RETRY_BASE_MS * 2]);
  });

  it("stops after the last retry and reports the failure", async () => {
    const calls = { n: 0 };
    expect(await kindOf(retrying(sequence([500], calls), []).complete(request))).toBe("server");
    expect(calls.n).toBe(DEFAULT_MAX_RETRIES + 1);
  });

  it("never retries a timeout: the first attempt may still be billed", async () => {
    let calls = 0;
    const hang: typeof fetch = (_input, init) => {
      calls++;
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("aborted", "AbortError"));
        });
      });
    };
    expect(await kindOf(retrying(hang, [], 20).complete(request))).toBe("timeout");
    expect(calls).toBe(1);
  });

  it("uses the global fetch by default (blocked in tests, so it fails as a connection error)", async () => {
    const client = new AnthropicLlm({ apiKey: KEY, timeoutMs: 1_000, maxRetries: 0 });
    expect(await kindOf(client.complete(request))).toBe("connection");
  });

  it("never retries a client error", async () => {
    const calls = { n: 0 };
    expect(await kindOf(retrying(sequence([400], calls), []).complete(request))).toBe("bad_request");
    expect(calls.n).toBe(1);
  });

  it("waits for real by default", async () => {
    vi.useFakeTimers();
    try {
      const calls = { n: 0 };
      const client = new AnthropicLlm({ apiKey: KEY, timeoutMs: 5_000, fetch: sequence([429, 200], calls) });
      const pending = client.complete(request);
      await vi.advanceTimersByTimeAsync(RETRY_BASE_MS);
      await pending;
      expect(calls.n).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("toLlmError", () => {
  it("handles API errors without a status or request id, and unknown errors", () => {
    expect(toLlmError(new Anthropic.APIError(undefined, undefined, "x", undefined)).kind).toBe("unknown");
    expect(toLlmError(new Anthropic.APIError(302, undefined, "x", new Headers())).kind).toBe("unknown");
    expect(toLlmError(new Error(KEY)).kind).toBe("unknown");
    expect(toLlmError(new Error(KEY)).message).not.toContain(KEY);
  });
});
