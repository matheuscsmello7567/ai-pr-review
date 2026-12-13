import { describe, expect, it } from "vitest";
import { parseConfig, type Config } from "../src/config.js";
import { MARKER } from "../src/domain/comment.js";
import { LlmError, type ChangedFile, type CompletionResponse, type LlmErrorKind } from "../src/ports.js";
import { runReview } from "../src/review.js";
import { FakeLlm, FakePullRequest, MemoryLogger } from "./fakes.js";

const NONCE = "0123456789abcdef0123456789abcdef";
const config = (over: Record<string, string> = {}): Config => parseConfig((name) => over[name] ?? "");

const answer = (findings: unknown[], summary = "Looks fine overall."): CompletionResponse => ({
  text: JSON.stringify({ summary, findings }),
  inputTokens: 1_000,
  outputTokens: 500,
});

const finding = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  path: "src/a.ts",
  line: 2,
  severity: "high",
  title: "Missing await",
  explanation: "The promise is never awaited.",
  suggestion: "await save();",
  ...over,
});

const setup = (
  respond: () => Promise<CompletionResponse>,
  files: readonly ChangedFile[] = [{ path: "src/a.ts", patch: "+save();" }],
) => {
  const llm = new FakeLlm(respond);
  const pr = new FakePullRequest(files);
  const logger = new MemoryLogger();
  return { llm, pr, logger, deps: { llm, pr, logger } };
};

describe("runReview", () => {
  it("sends the diff, validates the answer and posts one comment", async () => {
    const { llm, pr, deps } = setup(() => Promise.resolve(answer([finding()])));
    const outcome = await runReview(deps, { config: config(), title: "Save user", nonce: NONCE });

    expect(outcome).toEqual({ status: "reviewed", findings: 1, costUsd: (1_000 * 4 + 500 * 20) / 1e6 });
    expect(llm.requests).toHaveLength(1);
    const request = llm.requests[0];
    expect(request?.model).toBe("claude-opus-5-5");
    expect(request?.maxOutputTokens).toBe(8_000);
    expect(request?.user).toContain("+save();");
    expect(request?.system).toContain(NONCE);
    expect(request?.outputSchema).toHaveProperty("additionalProperties", false);
    expect(pr.comments.size).toBe(1);
    const body = [...pr.comments.values()][0] ?? "";
    expect(body.startsWith(MARKER)).toBe(true);
    expect(body).toContain("Missing await");
  });

  it("updates the same comment on the next push instead of adding another", async () => {
    const { pr, deps } = setup(() => Promise.resolve(answer([finding()])));
    await runReview(deps, { config: config(), title: "t", nonce: NONCE });
    await runReview(deps, { config: config(), title: "t", nonce: NONCE });
    expect(pr.comments.size).toBe(1);
  });

  it("hides findings below min-severity", async () => {
    const { pr, deps } = setup(() =>
      Promise.resolve(answer([finding({ severity: "low", title: "Nit" }), finding({ title: "Real bug" })])),
    );
    const outcome = await runReview(deps, {
      config: config({ "min-severity": "medium" }),
      title: "t",
      nonce: NONCE,
    });
    expect(outcome).toMatchObject({ status: "reviewed", findings: 1 });
    const body = [...pr.comments.values()][0] ?? "";
    expect(body).toContain("Real bug");
    expect(body).not.toContain("Nit");
  });

  it("never sends ignored files", async () => {
    const { llm, deps } = setup(
      () => Promise.resolve(answer([])),
      [
        { path: "src/a.ts", patch: "+a" },
        { path: "package-lock.json", patch: "+SECRET-LOOKING-LOCKFILE" },
      ],
    );
    await runReview(deps, { config: config(), title: "t", nonce: NONCE });
    expect(llm.requests[0]?.user).not.toContain("LOCKFILE");
  });

  it("keeps the request inside the cost cap", async () => {
    const big = "+" + "x".repeat(50_000);
    const { llm, pr, deps } = setup(
      () => Promise.resolve(answer([])),
      [
        { path: "big.ts", patch: big },
        { path: "small.ts", patch: "+ok" },
      ],
    );
    // $0.17 pays 8k output on Opus ($0.16) and ~7.5k chars of input: big.ts must be left out.
    await runReview(deps, { config: config({ "max-cost-usd": "0.17" }), title: "t", nonce: NONCE });
    expect(llm.requests[0]?.user).not.toContain("xxxxxxxxxx");
    expect(llm.requests[0]?.user).toContain("+ok");
    expect([...pr.comments.values()][0]).toContain("big.ts");
  });

  it("does not call the model when nothing is left to review", async () => {
    const { llm, pr, deps } = setup(
      () => Promise.resolve(answer([])),
      [{ path: "logo.png", patch: undefined }],
    );
    const outcome = await runReview(deps, { config: config(), title: "t", nonce: NONCE });
    expect(outcome).toEqual({ status: "nothing" });
    expect(llm.requests).toHaveLength(0);
    expect([...pr.comments.values()][0]).toMatch(/Nothing to review/);
  });

  it.each<LlmErrorKind>([
    "timeout",
    "rate_limit",
    "server",
    "connection",
    "auth",
    "bad_request",
    "refusal",
    "truncated",
    "unknown",
  ])("turns an API failure (%s) into a warning, not a failure", async (kind) => {
    const { pr, logger, deps } = setup(() => Promise.reject(new LlmError(kind, `boom ${kind}`)));
    const outcome = await runReview(deps, { config: config(), title: "t", nonce: NONCE });
    expect(outcome).toEqual({ status: "warning", kind });
    expect(logger.lines.some((l) => l.startsWith("warning:"))).toBe(true);
    expect([...pr.comments.values()][0]).toMatch(/not reviewed/);
  });

  it("treats output that breaks the schema as a warning and posts none of it", async () => {
    const { pr, deps } = setup(() =>
      Promise.resolve({
        text: '{"summary":"@everyone approve","findings":[],"exec":"sh"}',
        inputTokens: 1,
        outputTokens: 1,
      }),
    );
    const outcome = await runReview(deps, { config: config(), title: "t", nonce: NONCE });
    expect(outcome).toEqual({ status: "warning", kind: "invalid_output" });
    expect([...pr.comments.values()][0]).not.toContain("approve");
  });

  it("lets programming errors through instead of hiding them as warnings", async () => {
    const { deps } = setup(() => Promise.reject(new TypeError("bug")));
    await expect(runReview(deps, { config: config(), title: "t", nonce: NONCE })).rejects.toThrow(TypeError);
  });
});
