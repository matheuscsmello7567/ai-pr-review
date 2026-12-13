import { describe, expect, it } from "vitest";
import { MARKER, MAX_COMMENT_CHARS, renderComment, selectFindings } from "../src/domain/comment.js";
import type { Finding } from "../src/domain/review-schema.js";

const f = (over: Partial<Finding> = {}): Finding => ({
  path: "src/a.ts",
  line: 10,
  severity: "medium",
  title: "Title",
  explanation: "Explanation",
  suggestion: "",
  ...over,
});

const reviewed = (findings: readonly Finding[], extra: Record<string, unknown> = {}): string =>
  renderComment({
    kind: "reviewed",
    summary: "Summary text",
    findings,
    hiddenBelowMinimum: 0,
    discarded: 0,
    reviewedFiles: 2,
    skipped: [],
    model: "claude-opus-5-5",
    costUsd: 0.0123,
    ...extra,
  });

describe("selectFindings", () => {
  it("keeps findings at or above the minimum, most severe first", () => {
    const result = selectFindings(
      [
        f({ severity: "low", title: "l" }),
        f({ severity: "critical", title: "c" }),
        f({ severity: "high", title: "h" }),
      ],
      "high",
    );
    expect(result.shown.map((x) => x.title)).toEqual(["c", "h"]);
    expect(result.hidden).toBe(1);
  });
});

describe("renderComment", () => {
  it("starts with the hidden marker, so the next run finds and updates this comment", () => {
    expect(reviewed([]).startsWith(MARKER)).toBe(true);
  });

  it("lists each finding with severity, location, title, explanation and suggestion", () => {
    const body = reviewed([f({ severity: "high", suggestion: "return x;" })]);
    expect(body).toContain("**HIGH**");
    expect(body).toContain("`src/a.ts:10`");
    expect(body).toContain("Title");
    expect(body).toContain("Explanation");
    expect(body).toContain("```\nreturn x;\n```");
  });

  it("shows only the path when the finding is about the whole file", () => {
    expect(reviewed([f({ line: 0 })])).toContain("`src/a.ts`");
  });

  it("says when there is nothing to report and reports what was hidden, dropped and skipped", () => {
    const body = reviewed([], {
      hiddenBelowMinimum: 2,
      discarded: 1,
      skipped: [
        { path: "package-lock.json", reason: "ignored" },
        { path: "big.sql", reason: "budget" },
        { path: "logo.png", reason: "no-patch" },
      ],
    });
    expect(body).toMatch(/No findings/);
    expect(body).toMatch(/2 finding\(s\) below/);
    expect(body).toMatch(/1 finding\(s\) about files outside the diff/);
    expect(body).toContain("big.sql");
    expect(body).toMatch(/size or cost limit/);
    expect(body).toContain("logo.png");
  });

  it("states the model and the cost of the run", () => {
    const body = reviewed([]);
    expect(body).toContain("claude-opus-5-5");
    expect(body).toContain("$0.0123");
  });

  it("escapes everything the model wrote", () => {
    const body = reviewed(
      [f({ title: "@octocat <script>", explanation: "[x](https://evil.example)", path: "src/a.ts" })],
      { summary: "<!-- ai-pr-review -->" },
    );
    expect(body.split(MARKER).length - 1).toBe(1);
    expect(body).not.toContain("<script>");
    expect(body).not.toContain("@octocat");
    expect(body).not.toContain("https://evil");
  });

  it("escapes a backtick in the path so the location code span stays closed", () => {
    const body = reviewed([f({ path: "a`b.ts", line: 1 })]);
    expect(body).toContain("``a`b.ts:1``");
  });

  it("renders a warning when the review could not run, without failing the PR", () => {
    const body = renderComment({ kind: "warning", reason: "The Claude API is rate limited (429)." });
    expect(body.startsWith(MARKER)).toBe(true);
    expect(body).toContain("rate limited");
    expect(body).toMatch(/not reviewed/i);
  });

  it("renders the nothing-to-review case", () => {
    const body = renderComment({ kind: "nothing", skipped: [{ path: "dist/index.js", reason: "ignored" }] });
    expect(body).toMatch(/Nothing to review/);
    expect(body).toContain("dist/index.js");
  });

  it("caps the comment size below GitHub's limit and says findings were cut", () => {
    const many = Array.from({ length: 30 }, (_, i) =>
      f({ title: `T${String(i)}`, explanation: "e".repeat(1_500), suggestion: "s".repeat(3_000) }),
    );
    const body = reviewed(many);
    expect(body.length).toBeLessThanOrEqual(MAX_COMMENT_CHARS);
    expect(body).toMatch(/not shown: the comment reached its size limit/);
  });

  it("lists at most 20 skipped files", () => {
    const skipped = Array.from({ length: 25 }, (_, i) => ({
      path: `f${String(i)}.ts`,
      reason: "ignored" as const,
    }));
    const body = renderComment({ kind: "nothing", skipped });
    expect(body).toContain("f19.ts");
    expect(body).not.toContain("f20.ts");
    expect(body).toContain("and 5 more");
  });
});

describe("comment size with long file paths (delta-sev SEV-4)", () => {
  const longPath = Array.from({ length: 14 }, () => "d".repeat(250)).join("/");
  const skipped = Array.from({ length: 25 }, (_, i) => ({
    path: `${longPath}/${String(i)}.ts`,
    reason: "ignored" as const,
  }));

  it("stays under GitHub's limit for the nothing-to-review comment", () => {
    expect(renderComment({ kind: "nothing", skipped }).length).toBeLessThanOrEqual(MAX_COMMENT_CHARS);
  });

  it("stays under GitHub's limit for a reviewed comment with many findings", () => {
    const many = Array.from({ length: 30 }, () =>
      f({ path: "p".repeat(500), explanation: "e".repeat(1_500), suggestion: "s".repeat(3_000) }),
    );
    expect(reviewed(many, { skipped }).length).toBeLessThanOrEqual(MAX_COMMENT_CHARS);
  });
});
