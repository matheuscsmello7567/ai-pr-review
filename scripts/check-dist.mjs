// Fails when the committed bundle differs from a fresh build: changed, deleted or new
// (untracked) files under dist/ all count. `git diff` alone misses untracked files.
import { execFileSync } from "node:child_process";

execFileSync(process.execPath, ["build.mjs"], { stdio: "inherit" });
const status = execFileSync("git", ["status", "--porcelain", "--", "dist"], { encoding: "utf8" });
if (status.trim() !== "") {
  process.stderr.write(`dist/ is out of date. Run \`npm run build\` and commit:\n${status}`);
  process.exit(1);
}
process.stdout.write("dist/ matches the source.\n");
