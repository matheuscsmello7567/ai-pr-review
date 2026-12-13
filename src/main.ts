import { z } from "zod";
import type { GitHubRest } from "./adapters/github-gateway.js";
import { GitHubGateway } from "./adapters/github-gateway.js";
import { parseConfig } from "./config.js";
import { ConfigError } from "./domain/errors.js";
import { decide } from "./gate.js";
import type { LlmClient, Logger } from "./ports.js";
import { runReview } from "./review.js";

/** The parts of @actions/core the action uses. */
export interface ActionsCore extends Logger {
  getInput(name: string): string;
  setSecret(secret: string): void;
  setOutput(name: string, value: string): void;
  setFailed(message: string): void;
}

export interface ActionContext {
  readonly eventName: string;
  readonly repo: { readonly owner: string; readonly repo: string };
  readonly payload: unknown;
}

/** Everything main needs from the outside world, so tests can replace all of it. */
export interface Environment {
  readonly core: ActionsCore;
  readonly context: ActionContext;
  makeRest(token: string): GitHubRest;
  makeLlm(options: { apiKey: string; timeoutMs: number }): LlmClient;
  nonce(): string;
}

const PayloadSchema = z.object({
  pull_request: z.object({
    number: z.number().int().positive(),
    title: z.string(),
    head: z.object({ repo: z.object({ full_name: z.string() }).nullable() }),
    base: z.object({ repo: z.object({ full_name: z.string() }) }),
  }),
});

/** Describes an unexpected error by type and HTTP status only: messages may echo request data. */
function describeError(error: unknown): string {
  const name = error instanceof Error ? error.name : "UnknownError";
  const status =
    typeof error === "object" && error !== null && "status" in error && typeof error.status === "number"
      ? error.status
      : undefined;
  if (status === 403 || status === 404) {
    return `${name} (HTTP ${String(status)}). Check that the workflow grants "pull-requests: write".`;
  }
  return status === undefined ? name : `${name} (HTTP ${String(status)})`;
}

export async function run(env: Environment): Promise<void> {
  const { core } = env;
  try {
    // Masked before anything else runs, so no later log line can print it.
    const apiKey = core.getInput("anthropic-api-key");
    if (apiKey !== "") core.setSecret(apiKey);

    const config = parseConfig((name) => core.getInput(name));

    const payload = PayloadSchema.safeParse(env.context.payload);
    const pr = payload.success ? payload.data.pull_request : undefined;
    const decision = decide({
      eventName: env.context.eventName,
      hasPullRequest: pr !== undefined,
      baseRepo: pr?.base.repo.full_name ?? "",
      headRepo: pr?.head.repo?.full_name,
      hasApiKey: apiKey !== "",
    });
    if (!decision.run) {
      core.setOutput("status", "skipped");
      if (decision.level === "error") core.setFailed(decision.reason);
      else core.notice(decision.reason);
      return;
    }
    // decide() returns run: true only when the payload has a pull request.
    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    const pull = pr!;

    const token = core.getInput("github-token");
    if (token === "") throw new ConfigError("github-token is empty");

    const outcome = await runReview(
      {
        llm: env.makeLlm({ apiKey, timeoutMs: config.timeoutSeconds * 1000 }),
        pr: new GitHubGateway(env.makeRest(token), { ...env.context.repo, number: pull.number }),
        logger: core,
      },
      { config, title: pull.title, nonce: env.nonce() },
    );
    core.setOutput("status", outcome.status);
    core.setOutput("findings", outcome.status === "reviewed" ? String(outcome.findings) : "0");
  } catch (error) {
    if (error instanceof ConfigError) {
      core.setFailed(`Invalid input: ${error.message}`);
    } else {
      core.setFailed(`ai-pr-review failed: ${describeError(error)}`);
    }
  }
}
