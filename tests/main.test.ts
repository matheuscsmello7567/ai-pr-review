import { describe, expect, it } from "vitest";
import type { GitHubRest } from "../src/adapters/github-gateway.js";
import { run, type ActionsCore, type Environment } from "../src/main.js";
import { LlmError, type LlmClient } from "../src/ports.js";

const KEY = "sk-ant-api03-secret-value-that-must-never-be-logged";

class FakeCore implements ActionsCore {
  readonly secrets: string[] = [];
  readonly outputs: Record<string, string> = {};
  readonly log: string[] = [];
  failed: string | undefined;
  constructor(private readonly inputs: Record<string, string>) {}
  getInput(name: string): string {
    return this.inputs[name] ?? "";
  }
  setSecret(secret: string): void {
    this.secrets.push(secret);
  }
  setOutput(name: string, value: string): void {
    this.outputs[name] = value;
  }
  setFailed(message: string): void {
    this.failed = message;
    this.log.push(`error: ${message}`);
  }
  info(message: string): void {
    this.log.push(`info: ${message}`);
  }
  notice(message: string): void {
    this.log.push(`notice: ${message}`);
  }
  warning(message: string): void {
    this.log.push(`warning: ${message}`);
  }
}

const pullRequest = (over: { head?: string | null; title?: string } = {}) => ({
  pull_request: {
    number: 42,
    title: over.title ?? "Add feature",
    head: { repo: over.head === null ? null : { full_name: over.head ?? "me/repo" } },
    base: { repo: { full_name: "me/repo" } },
  },
});

function restWith(comments: { id: number; body: string; user: { type: string; login: string } }[] = []) {
  const posted: string[] = [];
  const rest: GitHubRest = {
    pulls: { listFiles: () => Promise.resolve({ data: [{ filename: "src/a.ts", patch: "+x" }] }) },
    issues: {
      listComments: () => Promise.resolve({ data: comments }),
      createComment: (p) => {
        posted.push(p.body);
        return Promise.resolve({});
      },
      updateComment: (p) => {
        posted.push(p.body);
        return Promise.resolve({});
      },
    },
  };
  return { rest, posted };
}

const okLlm: LlmClient = {
  countInputTokens: () => Promise.resolve(100),
  complete: () =>
    Promise.resolve({
      text: JSON.stringify({
        summary: "ok",
        findings: [
          { path: "src/a.ts", line: 1, severity: "high", title: "Bug", explanation: "e", suggestion: "" },
        ],
      }),
      inputTokens: 10,
      outputTokens: 10,
    }),
};

function environment(
  options: {
    inputs?: Record<string, string>;
    eventName?: string;
    payload?: unknown;
    llm?: LlmClient;
    rest?: GitHubRest;
  } = {},
) {
  const core = new FakeCore(options.inputs ?? { "anthropic-api-key": KEY, "github-token": "ghs_token" });
  const tokens: string[] = [];
  const llmOptions: { apiKey: string; timeoutMs: number }[] = [];
  const env: Environment = {
    core,
    context: {
      eventName: options.eventName ?? "pull_request",
      repo: { owner: "me", repo: "repo" },
      payload: options.payload ?? pullRequest(),
    },
    makeRest: (token) => {
      tokens.push(token);
      return options.rest ?? restWith().rest;
    },
    makeLlm: (o) => {
      llmOptions.push(o);
      return options.llm ?? okLlm;
    },
    nonce: () => "n0nce",
  };
  return { env, core, tokens, llmOptions };
}

describe("run", () => {
  it("masks the key first, reviews, posts and sets the outputs", async () => {
    const { rest, posted } = restWith();
    const { env, core, tokens, llmOptions } = environment({ rest });
    await run(env);

    expect(core.secrets[0]).toBe(KEY);
    expect(core.failed).toBeUndefined();
    expect(core.outputs).toEqual({ status: "reviewed", findings: "1" });
    expect(tokens).toEqual(["ghs_token"]);
    expect(llmOptions).toEqual([{ apiKey: KEY, timeoutMs: 120_000 }]);
    expect(posted).toHaveLength(1);
    expect(posted[0]).toContain("Bug");
  });

  it("never writes the key to the log or the comment, even when the API fails", async () => {
    const { rest, posted } = restWith();
    const failing: LlmClient = {
      countInputTokens: () => Promise.resolve(100),
      complete: () => Promise.reject(new LlmError("rate_limit", "429")),
    };
    const { env, core } = environment({ rest, llm: failing });
    await run(env);
    expect(core.outputs).toEqual({ status: "warning", findings: "0" });
    expect(core.failed).toBeUndefined();
    expect(core.log.join("\n")).not.toContain(KEY);
    expect(posted.join("\n")).not.toContain(KEY);
  });

  it("refuses pull_request_target and fails the step", async () => {
    const { env, core, llmOptions } = environment({ eventName: "pull_request_target" });
    await run(env);
    expect(core.failed).toMatch(/pull_request_target/);
    expect(core.outputs.status).toBe("skipped");
    expect(llmOptions).toEqual([]);
  });

  it("skips a fork PR with a notice, without building a client", async () => {
    const { env, core, llmOptions, tokens } = environment({
      payload: pullRequest({ head: "stranger/repo" }),
    });
    await run(env);
    expect(core.failed).toBeUndefined();
    expect(core.log.some((l) => l.startsWith("notice:") && l.includes("fork"))).toBe(true);
    expect(llmOptions).toEqual([]);
    expect(tokens).toEqual([]);
  });

  it("treats a deleted head repository as a fork", async () => {
    const { env, llmOptions } = environment({ payload: pullRequest({ head: null }) });
    await run(env);
    expect(llmOptions).toEqual([]);
  });

  it("skips with a notice when the key is missing, and masks nothing empty", async () => {
    const { env, core } = environment({ inputs: { "github-token": "t" } });
    await run(env);
    expect(core.secrets).toEqual([]);
    expect(core.failed).toBeUndefined();
    expect(core.outputs.status).toBe("skipped");
  });

  it("fails on an event without a pull request payload", async () => {
    const { env, core } = environment({ payload: { action: "opened" } });
    await run(env);
    expect(core.failed).toMatch(/pull_request event/);
  });

  it("fails clearly on a bad input, after masking the key", async () => {
    const { env, core } = environment({
      inputs: { "anthropic-api-key": KEY, "github-token": "t", "max-cost-usd": "lots" },
    });
    await run(env);
    expect(core.secrets).toEqual([KEY]);
    expect(core.failed).toMatch(/^Invalid input: max-cost-usd/);
  });

  it("fails when the GitHub token is empty", async () => {
    const { env, core } = environment({ inputs: { "anthropic-api-key": KEY } });
    await run(env);
    expect(core.failed).toMatch(/github-token/);
  });

  it("reports a GitHub permission error with a hint and without its message", async () => {
    const denied = Object.assign(new Error(`Resource not accessible by integration ${KEY}`), {
      name: "HttpError",
      status: 403,
    });
    const rest: GitHubRest = { ...restWith().rest, pulls: { listFiles: () => Promise.reject(denied) } };
    const { env, core } = environment({ rest });
    await run(env);
    expect(core.failed).toBe(
      'ai-pr-review failed: HttpError (HTTP 403). Check that the workflow grants "pull-requests: write".',
    );
  });

  it("reports other errors by type and status only", async () => {
    const boom = Object.assign(new Error("secret detail"), { name: "HttpError", status: 502 });
    const rest: GitHubRest = { ...restWith().rest, pulls: { listFiles: () => Promise.reject(boom) } };
    const first = environment({ rest });
    await run(first.env);
    expect(first.core.failed).toBe("ai-pr-review failed: HttpError (HTTP 502)");

    const odd: GitHubRest = {
      ...restWith().rest,
      pulls: { listFiles: () => Promise.reject(new Error("x")) },
    };
    const second = environment({ rest: odd });
    await run(second.env);
    expect(second.core.failed).toBe("ai-pr-review failed: Error");

    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- a non-Error rejection on purpose
    const weird: GitHubRest = { ...restWith().rest, pulls: { listFiles: () => Promise.reject("string") } };
    const third = environment({ rest: weird });
    await run(third.env);
    expect(third.core.failed).toBe("ai-pr-review failed: UnknownError");
  });

  it("reports 'nothing' with zero findings", async () => {
    const rest: GitHubRest = {
      ...restWith().rest,
      pulls: { listFiles: () => Promise.resolve({ data: [] }) },
    };
    const { env, core } = environment({ rest });
    await run(env);
    expect(core.outputs).toEqual({ status: "nothing", findings: "0" });
  });
});
