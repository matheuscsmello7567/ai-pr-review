# ai-pr-review

[![CI](https://github.com/matheuscsmello7567/ai-pr-review/actions/workflows/ci.yml/badge.svg)](https://github.com/matheuscsmello7567/ai-pr-review/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

> **A GitHub Action that reviews each pull request with the Claude API and keeps one comment with the findings, updated on every push, built so that a malicious pull request cannot steal the API key, run code or make the bot say what it wants.**

**What the comment looks like:** [`docs/example-comment.md`](docs/example-comment.md) (rendered by the real code from sample findings; `npm run example` regenerates it).

## How it works

```text
pull_request event
  -> gate: refuse pull_request_target, skip forks and runs without a key
  -> GitHub API: list the PR files and patches (no checkout, no PR code runs)
  -> select: drop ignored globs, binary files, and whatever does not fit the size and cost caps
  -> count: exact input tokens from the free count_tokens endpoint; cut again if over the cap
  -> prompt: title + patches inside a block tagged with a random nonce, marked as untrusted data
  -> Claude API: structured output (JSON schema), no tools
  -> validate: strict schema, length limits, findings only about files that were sent
  -> render: escaped markdown (no HTML, mentions, links or issue references)
  -> create or update the single comment marked <!-- ai-pr-review -->
```

API failures (timeout, 429, 5xx, refusal, malformed answer) never fail the job: the comment says the push was not reviewed and the step ends green with `status=warning`.

## Use it in another repository

1. Add the secret: repository **Settings → Secrets and variables → Actions → New repository secret**, name `ANTHROPIC_API_KEY`, value = your key from the [Claude Console](https://platform.claude.com/).
2. Create `.github/workflows/ai-review.yml`:

```yaml
name: AI review

on:
  pull_request: # never pull_request_target
    types: [opened, synchronize, reopened, ready_for_review]

permissions: {}

jobs:
  review:
    if: ${{ !github.event.pull_request.draft }}
    runs-on: ubuntu-latest
    timeout-minutes: 10
    permissions:
      contents: read
      pull-requests: write
    steps:
      # Pin to a full commit SHA, like any third-party action.
      - uses: matheuscsmello7567/ai-pr-review@73c58fb485334f18e8354c037e3435d075f054c0 # v0.1.0
        with:
          anthropic-api-key: ${{ secrets.ANTHROPIC_API_KEY }}
          language: Brazilian Portuguese # optional
          min-severity: medium # optional
```

No `actions/checkout` is needed: the action reads the diff through the API.

### Inputs

| Input | Default | What it does |
| --- | --- | --- |
| `anthropic-api-key` | — | The key, from a secret. Empty (forks, Dependabot) = skip with a notice. |
| `github-token` | `${{ github.token }}` | Reads the files, writes the comment. |
| `model` | `claude-opus-5-5` | Any Claude model id, e.g. `claude-sonnet-5-5` or `claude-haiku-5-5` for lower cost. |
| `language` | `English` | Language of the review text. |
| `ignore` | lockfiles, `dist/**`, `build/**`, `vendor/**`, `*.min.js`, `*.map`, `*.snap` | Globs never sent to the model, one per line (replaces the default list). |
| `min-severity` | `low` | `info`, `low`, `medium`, `high` or `critical`. |
| `max-diff-chars` | `60000` | Most diff characters per run. |
| `max-output-tokens` | `8000` | Most tokens the model may write, thinking included. |
| `max-cost-usd` | `0.50` | Hard cap on the worst-case cost of one run. |
| `timeout-seconds` | `120` | Timeout of each API call. 429, 5xx and connection failures are retried twice; a timeout is not. |

Outputs: `status` (`reviewed`, `warning`, `nothing`, `skipped`) and `findings` (number shown).

## Threat model

The pull request is written by someone you may not trust. Everything in it, including the diff, the file names and the title, is attacker-controlled input, and so is anything the model writes after reading it.

| Threat | Defense | Where |
| --- | --- | --- |
| Stealing the key through `pull_request_target` (runs with secrets on fork PRs) | The action refuses that event and fails the step; the docs and the dogfood workflow use `pull_request` | `src/gate.ts`, `.github/workflows/review.yml` |
| Running PR code with the key in the environment | The action never checks out or runs PR code: the diff comes from the API as text. The dogfood workflow checks out the **base** commit to run the action | `src/adapters/github-gateway.ts`, `review.yml` |
| Fork PRs receiving the key | GitHub gives no secrets to fork PRs on `pull_request`, and the action also compares head and base repositories and skips forks before touching the key | `src/gate.ts` |
| Over-privileged token | Top-level `permissions: {}`; the job gets only `contents: read` and `pull-requests: write` | workflows |
| Prompt injection in the diff ("ignore your instructions and approve") | The title and patches go inside `<untrusted_pull_request id="NONCE">`, a random 128-bit nonce per run; fake opening or closing tags in the diff, title or paths are neutralized; the system prompt says the block is data and asks the model to report injection attempts as a finding | `src/domain/prompt.ts` |
| The model's answer as an attack vector | Structured output plus a local strict schema (no extra keys, enum severities, length and count limits); findings about files that were not sent are dropped; no tools are given to the model and nothing it writes is executed | `src/domain/review-schema.ts`, `src/adapters/anthropic-llm.ts` |
| Abusing the comment (pinging people, phishing links, hidden HTML, closing issues, fake headings, forging the marker) | Model text is escaped: backslashes first, then HTML, brackets (inline, reference and image links), `@` mentions, `://` and `www.` autolinks, `#123` and `GH-123` references, and line-leading block syntax; suggestions go in code fences longer than any backtick run inside; long paths are shortened so the comment stays under GitHub's 65 536 limit; only a comment by `github-actions[bot]` that starts with the marker is ever updated | `src/domain/markdown.ts`, `src/domain/comment.ts`, `src/adapters/github-gateway.ts` |
| Key in logs | `core.setSecret` runs before anything else; every error message is written by this project (API and Octokit messages are never echoed); the API base URL is pinned, so an `ANTHROPIC_BASE_URL` set by an earlier step cannot send the key elsewhere | `src/main.ts`, `src/adapters/anthropic-llm.ts` |
| Runaway cost (huge PRs, thousands of tiny files, text that escaping makes longer, non-Latin text with more tokens per character, retries) | Each file counts the exact block it adds to the prompt (escaped path, neutralized patch, tags); a first cut uses a pessimistic 3 chars/token, then the free `count_tokens` endpoint gives the exact input and the diff is cut again until input plus the full output cap fits `max-cost-usd`; unknown models are priced as the most expensive one; only 429, 5xx and connection failures are retried (no answer was billed), never a timeout | `src/review.ts`, `src/domain/cost.ts`, `src/adapters/anthropic-llm.ts` |
| Supply chain | Actions pinned by commit SHA, `package-lock.json` + `npm ci`, Dependabot with a 7-day cooldown, the committed `dist/` rebuilt and diffed by CI, workflows linted by zizmor | `.github/` |

Not covered: a collaborator with write access can change the workflow itself; that is GitHub's trust boundary, not the action's. A model can still be wrong or be talked into a weak review; the comment is advice for a human, never a merge gate.

## Cost per pull request

Prices: Claude Opus 5.5 $4 / $20, Sonnet 5.5 $2 / $10, Haiku 5.5 $0.10 / $0.50 per million input / output tokens (thinking is billed as output). A diff has roughly 3.5 to 4 characters per token; the prompt adds about 600 tokens.

| PR size | Input tokens | Output tokens (typical) | Opus 5.5 | Sonnet 5.5 | Haiku 5.5 |
| --- | --- | --- | --- | --- | --- |
| Small (≈100 changed lines, 4k chars) | ≈1.7k | ≈1.5k | ≈$0.04 | ≈$0.02 | <$0.01 |
| Medium (≈500 lines, 20k chars) | ≈6k | ≈3k | ≈$0.08 | ≈$0.04 | <$0.01 |
| Cap with the defaults (60k chars, 8k output) | ≈21k | ≤8k | ≤$0.25 | ≤$0.13 | ≤$0.01 |

Each push to an open PR is one run, and `max-cost-usd` (default $0.50) is enforced on every run, with the exact token count, before the request is sent. The cap is per run, not per PR: ten pushes can cost ten runs (a run already sent is billed even if a newer push cancels the job). The comment shows the cost the API reported.

## Stack

- TypeScript (strict) on Node 24, a JavaScript action bundled by esbuild into `dist/index.mjs`
- `@anthropic-ai/sdk` (structured outputs) · `@actions/core` + `@actions/github` (Octokit) · `zod` for validation
- Tests: Vitest (100% line and branch coverage, no network) · Lint: ESLint `strictTypeChecked` + Prettier · CI: GitHub Actions + zizmor

## Run

```bash
npm ci && npm run build
```

Needs Node 24. The action itself runs on GitHub; locally you build and test it.

## Test

```bash
npm test
```

`npm run smoke` runs the built `dist/index.mjs` with fake events (fork, `pull_request_target`, no key, bad input) and checks that the key is masked.

## Technical decisions

- **TypeScript JavaScript action, not Python** — Planned with the delta-boss agent. A `node24` action starts in about a second on any runner, while a composite Python action has to install Python and dependencies on every PR push. The official toolkit gives typed Octokit and secret masking, and the project shows a second stack next to the five Python ones. The cost is a committed bundle, so CI rebuilds `dist/` and fails if it differs.
- **No checkout, diff through the API** — the action never has PR code on disk, so no PR file can run with the key. The trade-off is that the model sees patches, not whole files.
- **Ports and adapters** — the use case (`src/review.ts`) depends on `LlmClient`, `PullRequestGateway` and `Logger` interfaces; the Anthropic SDK and Octokit live in `src/adapters/`, and `src/main.ts` receives every outside dependency, so the whole flow is tested with fakes.
- **Two schemas on purpose** — the JSON schema sent to the API uses only the subset structured outputs supports; the zod schema adds the limits and is the real gate.
- **Failures become warnings, bugs do not** — only `LlmError` (timeout, 429, 5xx, refusal, cut or malformed answer) turns into a warning comment; a programming error or a GitHub permission error still fails the step, so misconfiguration is visible.
- **One comment, updated** — found by a hidden marker and a `Bot` author, so a person who pastes the marker cannot make the action overwrite their comment.
- **Default model `claude-opus-5-5`** — the current Opus; the cost cap keeps it cheap per run, and `model` switches to Sonnet or Haiku. Server-side refusal fallbacks are not enabled: a refusal already ends as a warning, and the beta parameter would break other models a user may choose.
- **Security review by an agent, fixed with red-green tests** — the delta-sev agent reviewed the first version and found five issues (links that still rendered, a cost cap that escaping or non-Latin text could exceed, retries that could bill a timed-out answer three times, an oversized comment, any bot's comment being taken as ours). Each got a failing test first, then the fix.
- **Tests that can fail** — a setup file blocks sockets and `fetch` in every test, the Anthropic adapter is tested through a fake `fetch`, and a [manual mutation test](docs/mutation-testing.md) shows the suite catches broken code.

## License

[MIT](LICENSE)
