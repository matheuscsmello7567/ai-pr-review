import type { SkippedFile, SkipReason } from "./diff.js";
import { codeBlock, codeSpan, safeText } from "./markdown.js";
import type { Finding } from "./review-schema.js";
import { atLeast, type Severity, severityRank } from "./severity.js";

/** Hidden first line of the one comment this action keeps per pull request. */
export const MARKER = "<!-- ai-pr-review -->";

/** GitHub rejects comments above 65 536 characters; stay well under it. */
export const MAX_COMMENT_CHARS = 60_000;

const MAX_SKIPPED_LISTED = 20;
const MAX_PATH_SHOWN = 200;

export type Report =
  | {
      readonly kind: "reviewed";
      readonly summary: string;
      readonly findings: readonly Finding[];
      readonly hiddenBelowMinimum: number;
      readonly discarded: number;
      readonly reviewedFiles: number;
      readonly skipped: readonly SkippedFile[];
      readonly model: string;
      readonly costUsd: number;
    }
  | { readonly kind: "warning"; readonly reason: string }
  | { readonly kind: "nothing"; readonly skipped: readonly SkippedFile[] };

export function selectFindings(
  findings: readonly Finding[],
  minimum: Severity,
): { shown: readonly Finding[]; hidden: number } {
  const shown = findings
    .filter((f) => atLeast(f.severity, minimum))
    .sort((a, b) => severityRank(b.severity) - severityRank(a.severity));
  return { shown, hidden: findings.length - shown.length };
}

const HEADER = `${MARKER}\n## 🤖 AI review`;
const FOOTER =
  "\n\n---\n<sub>Posted by ai-pr-review. The model may be wrong; nothing it suggests is run automatically. This comment is updated on every push.</sub>";

const REASON_TEXT: Readonly<Record<SkipReason, string>> = {
  ignored: "ignored by the `ignore` input",
  "no-patch": "binary or too large for GitHub to show a diff",
  budget: "left out by the size or cost limit",
};

function location(finding: Finding): string {
  const text = finding.line > 0 ? `${finding.path}:${String(finding.line)}` : finding.path;
  return codeSpan(text);
}

function renderFinding(finding: Finding): string {
  const lines = [
    `### **${finding.severity.toUpperCase()}** ${location(finding)} ${safeText(finding.title, { oneLine: true })}`,
    "",
    safeText(finding.explanation),
  ];
  if (finding.suggestion !== "") {
    lines.push("", codeBlock(finding.suggestion));
  }
  return lines.join("\n");
}

/** Long paths keep their start and end; the list must never push the comment past the cap. */
function shorten(path: string): string {
  return path.length <= MAX_PATH_SHOWN
    ? path
    : `${path.slice(0, 100)}…${path.slice(-(MAX_PATH_SHOWN - 101))}`;
}

function renderSkipped(skipped: readonly SkippedFile[]): string {
  if (skipped.length === 0) return "";
  const listed = skipped
    .slice(0, MAX_SKIPPED_LISTED)
    .map((s) => `- ${codeSpan(shorten(s.path))}: ${REASON_TEXT[s.reason]}`);
  if (skipped.length > MAX_SKIPPED_LISTED) {
    listed.push(`- and ${String(skipped.length - MAX_SKIPPED_LISTED)} more`);
  }
  return `\n\n<details><summary>Files not reviewed (${String(skipped.length)})</summary>\n\n${listed.join("\n")}\n\n</details>`;
}

function renderReviewed(report: Extract<Report, { kind: "reviewed" }>): string {
  const head = [HEADER, "", safeText(report.summary)];
  const notes: string[] = [];
  if (report.hiddenBelowMinimum > 0) {
    notes.push(`${String(report.hiddenBelowMinimum)} finding(s) below \`min-severity\` not shown.`);
  }
  if (report.discarded > 0) {
    notes.push(`${String(report.discarded)} finding(s) about files outside the diff were discarded.`);
  }
  const meta = `\n\n<sub>${String(report.reviewedFiles)} file(s) reviewed with \`${report.model}\` · estimated cost $${report.costUsd.toFixed(4)}</sub>`;
  const tail = renderSkipped(report.skipped) + meta + FOOTER;

  let body = head.join("\n");
  if (report.findings.length === 0) {
    body += "\n\nNo findings at or above the configured severity. ✅";
  }
  let cut = 0;
  for (const [index, finding] of report.findings.entries()) {
    const piece = `\n\n${renderFinding(finding)}`;
    // Reserve room for the notes, the tail and the "not shown" line.
    if (body.length + piece.length + tail.length + 500 > MAX_COMMENT_CHARS) {
      cut = report.findings.length - index;
      break;
    }
    body += piece;
  }
  if (cut > 0) {
    notes.push(`${String(cut)} finding(s) not shown: the comment reached its size limit.`);
  }
  if (notes.length > 0) {
    body += `\n\n> ${notes.join("\n> ")}`;
  }
  return body + tail;
}

export function renderComment(report: Report): string {
  switch (report.kind) {
    case "reviewed":
      return renderReviewed(report);
    case "warning":
      return `${HEADER}\n\n⚠️ This push was not reviewed. ${report.reason} The pull request is not blocked; the next push will try again.${FOOTER}`;
    case "nothing":
      return `${HEADER}\n\nNothing to review: no file in this pull request has a diff the action can send.${renderSkipped(report.skipped)}${FOOTER}`;
  }
}
