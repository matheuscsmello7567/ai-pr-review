import { describe, expect, it } from "vitest";
import { codeBlock, codeSpan, safeText } from "../src/domain/markdown.js";

describe("safeText", () => {
  it("escapes HTML, so the model cannot hide text or forge our marker", () => {
    expect(safeText("<!-- ai-pr-review --><img src=x>")).toBe("&lt;!-- ai-pr-review --&gt;&lt;img src=x&gt;");
    expect(safeText("a & b")).toBe("a &amp; b");
  });

  it("breaks @mentions, so the bot never pings people or teams", () => {
    expect(safeText("cc @octocat and @org/team")).toBe("cc @​octocat and @​org/team");
  });

  it("breaks markdown links and images, so the comment carries no clickable phishing", () => {
    const out = safeText("[click](https://evil.example) ![x](https://evil.example/p.png)");
    expect(out).not.toMatch(/\]\(/);
    expect(out).not.toContain("https://");
  });

  it("breaks bare URLs that GitHub would autolink", () => {
    expect(safeText("see http://evil.example")).not.toContain("http://");
  });

  it("breaks GitHub closing keywords, so a review cannot close issues", () => {
    // `#` followed by a number is rendered literally.
    expect(safeText("fixes #12")).toBe("fixes #​12");
  });

  it("can collapse newlines for one-line fields", () => {
    expect(safeText("line 1\n\n# Heading", { oneLine: true })).toBe("line 1 \\# Heading");
  });
});

describe("codeBlock", () => {
  it("uses a fence longer than any backtick run inside, so the block cannot be closed early", () => {
    const block = codeBlock("const a = 1;\n```\n@octocat <b>x</b>\n````");
    const fence = block.split("\n")[0] ?? "";
    expect(fence).toBe("`````");
    expect(block.endsWith("\n`````")).toBe(true);
  });

  it("uses a three-backtick fence for plain code", () => {
    expect(codeBlock("x = 1")).toBe("```\nx = 1\n```");
  });
});

describe("codeSpan", () => {
  it("wraps plain text in single backticks", () => {
    expect(codeSpan("src/a.ts")).toBe("`src/a.ts`");
  });

  it("uses a longer delimiter and padding when the text has backticks, and flattens newlines", () => {
    expect(codeSpan("a``b")).toBe("```a``b```");
    expect(codeSpan("`x")).toBe("`` `x ``");
    expect(codeSpan("a\nb")).toBe("`a b`");
  });
});

describe("safeText against markdown that still renders as links or structure (delta-sev SEV-1)", () => {
  const cases: [string, RegExp][] = [
    ["visit www.evil-login.example/reset", /www\./],
    ["[Click to fix][r]\n\n[r]: //evil.example/login", /^\s*\[[^\]]*\]:/m],
    ["![ok][i]", /\]\[/],
    ["see GH-12", /GH-\d/],
    ["text\n```\nrest", /^(`{3}|~{3})/m],
    ["~~~\nrest", /^(`{3}|~{3})/m],
    ["# LGTM ✅", /^#/m],
    ["---", /^-/m],
    ["| a | b |", /^\|/m],
    ["1. approve", /^\d+\./m],
  ];

  it.each(cases)("neutralizes %j", (input, forbidden) => {
    expect(safeText(input)).not.toMatch(forbidden);
  });

  it("escapes a backslash first, so the model cannot undo an escape", () => {
    expect(safeText("\\[x](y)")).toBe("\\\\\\[x\\]\u200B(y)");
  });
});
