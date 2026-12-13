// Decides whether this run may call the model at all. Pure, so every branch is tested.

export interface GateInput {
  readonly eventName: string;
  readonly hasPullRequest: boolean;
  readonly baseRepo: string;
  /** Full name of the repository the PR branch lives in; undefined if it was deleted. */
  readonly headRepo: string | undefined;
  readonly hasApiKey: boolean;
}

export type GateDecision =
  | { readonly run: true }
  | { readonly run: false; readonly level: "error" | "notice"; readonly reason: string };

export function decide(input: GateInput): GateDecision {
  if (input.eventName === "pull_request_target") {
    return {
      run: false,
      level: "error",
      reason:
        "ai-pr-review refuses pull_request_target: that event runs with secrets on pull requests from forks. Use the pull_request event.",
    };
  }
  if (input.eventName !== "pull_request" || !input.hasPullRequest) {
    return {
      run: false,
      level: "error",
      reason: `ai-pr-review only runs on the pull_request event (got "${input.eventName}").`,
    };
  }
  if (input.headRepo !== input.baseRepo) {
    return {
      run: false,
      level: "notice",
      reason: "Pull request from a fork: skipped. The API key is never used for code from forks.",
    };
  }
  if (!input.hasApiKey) {
    return {
      run: false,
      level: "notice",
      reason:
        "No ANTHROPIC_API_KEY secret is available to this run (Dependabot PRs and new repositories have none): skipped.",
    };
  }
  return { run: true };
}
