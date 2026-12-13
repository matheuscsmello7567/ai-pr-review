// Entry point bundled into dist/index.mjs. Only wiring: real @actions/core, the real
// Octokit and the real Anthropic SDK. All logic is in main.ts and is tested there.
import { randomBytes } from "node:crypto";
import * as core from "@actions/core";
import { context, getOctokit } from "@actions/github";
import { AnthropicLlm } from "./adapters/anthropic-llm.js";
import { run } from "./main.js";

await run({
  core,
  context,
  makeRest: (token) => getOctokit(token).rest,
  makeLlm: (options) => new AnthropicLlm(options),
  nonce: () => randomBytes(16).toString("hex"),
});
