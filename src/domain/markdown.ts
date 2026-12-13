// Rendering of model text into the PR comment. The model read attacker-controlled
// content, so everything it wrote is treated as attacker-controlled too: it is shown,
// never interpreted. No HTML, no mentions, no links, no issue references.

const ZWSP = "​";

export interface SafeTextOptions {
  readonly oneLine?: boolean;
}

export function safeText(text: string, options: SafeTextOptions = {}): string {
  let out = text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/@/g, `@${ZWSP}`)
    .replace(/\]\(/g, `]${ZWSP}(`)
    .replace(/:\/\//g, `:${ZWSP}//`)
    .replace(/#(?=\d)/g, `#${ZWSP}`);
  if (options.oneLine === true) {
    out = out.replace(/\s+/g, " ").trim();
  }
  return out;
}

/** Fenced code block. Inside a fence GitHub renders nothing: no HTML, mentions or links. */
export function codeBlock(code: string): string {
  const longestRun = Math.max(0, ...Array.from(code.matchAll(/`+/g), (m) => m[0].length));
  const fence = "`".repeat(Math.max(3, longestRun + 1));
  return `${fence}\n${code}\n${fence}`;
}

/** Inline code span. Fence longer than any backtick run; newlines become spaces. */
export function codeSpan(text: string): string {
  const flat = text.replace(/[\r\n]+/g, " ");
  const longestRun = Math.max(0, ...Array.from(flat.matchAll(/`+/g), (m) => m[0].length));
  const tick = "`".repeat(longestRun + 1);
  const pad = flat.startsWith("`") || flat.endsWith("`") ? " " : "";
  return `${tick}${pad}${flat}${pad}${tick}`;
}
