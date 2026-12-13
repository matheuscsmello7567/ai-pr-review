// Runs the committed bundle (dist/index.mjs) the way the Actions runner does, with fake
// events and no network, and checks the result. Proves the shipped file starts, reads
// inputs, masks the key and takes the safe exits, not just the TypeScript source.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const KEY = "sk-ant-smoke-test-key-not-real";
const dir = mkdtempSync(path.join(tmpdir(), "ai-pr-review-smoke-"));

function runBundle(name, eventName, payload, inputs) {
  const eventPath = path.join(dir, `${name}.json`);
  const outputPath = path.join(dir, `${name}.out`);
  writeFileSync(eventPath, JSON.stringify(payload));
  writeFileSync(outputPath, "");
  const env = {
    PATH: process.env.PATH,
    GITHUB_EVENT_NAME: eventName,
    GITHUB_EVENT_PATH: eventPath,
    GITHUB_REPOSITORY: "me/repo",
    GITHUB_OUTPUT: outputPath,
  };
  for (const [key, value] of Object.entries(inputs)) env[`INPUT_${key.toUpperCase()}`] = value;
  const result = spawnSync(process.execPath, ["dist/index.mjs"], { env, encoding: "utf8" });
  return { ...result, outputs: readFileSync(outputPath, "utf8") };
}

const pr = (head) => ({
  pull_request: {
    number: 1,
    title: "t",
    head: { repo: { full_name: head } },
    base: { repo: { full_name: "me/repo" } },
  },
});

const cases = [
  {
    name: "pull_request_target is refused",
    run: () => runBundle("target", "pull_request_target", pr("me/repo"), { "anthropic-api-key": KEY }),
    check: (r) => r.status === 1 && r.stdout.includes("refuses pull_request_target"),
  },
  {
    name: "fork PR is skipped",
    run: () => runBundle("fork", "pull_request", pr("someone/fork"), { "anthropic-api-key": KEY }),
    check: (r) => r.status === 0 && r.stdout.includes("fork") && r.outputs.includes("skipped"),
  },
  {
    name: "missing key is skipped",
    run: () => runBundle("nokey", "pull_request", pr("me/repo"), {}),
    check: (r) => r.status === 0 && r.stdout.includes("ANTHROPIC_API_KEY") && r.outputs.includes("skipped"),
  },
  {
    name: "bad input fails and the key is masked",
    run: () =>
      runBundle("badinput", "pull_request", pr("me/repo"), { "anthropic-api-key": KEY, "max-cost-usd": "x" }),
    check: (r) =>
      r.status === 1 && r.stdout.includes(`::add-mask::${KEY}`) && r.stdout.includes("Invalid input"),
  },
];

let failed = 0;
for (const c of cases) {
  const result = c.run();
  // The only place the key may appear is the add-mask command itself.
  const leaked = (result.stdout + result.stderr).replaceAll(`::add-mask::${KEY}`, "").includes(KEY);
  const ok = c.check(result) && !leaked;
  if (!ok) {
    failed++;
    process.stderr.write(`FAIL ${c.name}\n--- stdout\n${result.stdout}\n--- stderr\n${result.stderr}\n`);
  } else {
    process.stdout.write(`ok   ${c.name}\n`);
  }
}
process.exit(failed === 0 ? 0 : 1);
