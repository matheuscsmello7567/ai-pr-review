// Writes docs/example-comment.md with the real renderer and sample findings, so the
// README can show what the comment looks like. Run: npm run example
import { writeFileSync } from "node:fs";
import { renderComment } from "../src/domain/comment.js";

const body = renderComment({
  kind: "reviewed",
  summary:
    "The new endpoint stores the uploaded file before checking its size, and one error path swallows the exception.",
  findings: [
    {
      path: "src/upload.ts",
      line: 42,
      severity: "high",
      title: "File size is checked after the write",
      explanation:
        "`saveUpload()` writes the whole body to disk and only then compares it with `MAX_BYTES`, so a client can fill the disk with one request.",
      suggestion:
        'if (Number(req.headers["content-length"]) > MAX_BYTES) {\n  return res.status(413).end();\n}',
    },
    {
      path: "src/upload.ts",
      line: 57,
      severity: "medium",
      title: "Error is swallowed",
      explanation: "The `catch` block returns 200 without logging, so a failed upload looks like a success.",
      suggestion: "",
    },
  ],
  hiddenBelowMinimum: 1,
  discarded: 0,
  reviewedFiles: 3,
  skipped: [{ path: "package-lock.json", reason: "ignored" }],
  model: "claude-opus-5-5",
  costUsd: 0.0412,
});
writeFileSync("docs/example-comment.md", `${body}\n`);
