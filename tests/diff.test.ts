import { describe, expect, it } from "vitest";
import { selectFiles } from "../src/domain/diff.js";
import type { ChangedFile } from "../src/ports.js";

const file = (path: string, patch: string | undefined): ChangedFile => ({ path, patch });

describe("selectFiles", () => {
  it("keeps files in order while they fit the character budget", () => {
    const result = selectFiles([file("a.ts", "+aaaa"), file("b.ts", "+bb")], [], 100);
    expect(result.included.map((f) => f.path)).toEqual(["a.ts", "b.ts"]);
    expect(result.totalChars).toBe(5 + 4 + 3 + 4);
    expect(result.skipped).toEqual([]);
  });

  it("skips ignored globs, including nested paths", () => {
    const result = selectFiles(
      [file("package-lock.json", "+x"), file("dist/index.js", "+x"), file("src/a.ts", "+x")],
      ["package-lock.json", "dist/**"],
      100,
    );
    expect(result.included.map((f) => f.path)).toEqual(["src/a.ts"]);
    expect(result.skipped).toEqual([
      { path: "package-lock.json", reason: "ignored" },
      { path: "dist/index.js", reason: "ignored" },
    ]);
  });

  it("skips binary or huge files that GitHub sends without a patch", () => {
    const result = selectFiles([file("logo.png", undefined), file("a.ts", "")], [], 100);
    expect(result.included).toEqual([]);
    expect(result.skipped).toEqual([
      { path: "logo.png", reason: "no-patch" },
      { path: "a.ts", reason: "no-patch" },
    ]);
  });

  it("never exceeds the budget: a file that does not fit is skipped, smaller ones still go in", () => {
    const result = selectFiles(
      [file("big.ts", "x".repeat(54)), file("huge.ts", "x".repeat(43)), file("s.ts", "x".repeat(36))],
      [],
      100,
    );
    expect(result.included.map((f) => f.path)).toEqual(["big.ts", "s.ts"]);
    expect(result.skipped).toEqual([{ path: "huge.ts", reason: "budget" }]);
    expect(result.totalChars).toBe(100);
  });

  it("counts the path and a per-file overhead, so many tiny files still hit the budget", () => {
    const files = Array.from({ length: 10 }, (_, i) => file(`f${String(i)}.ts`, "+"));
    const result = selectFiles(files, [], 100, (f) => f.patch.length + f.path.length + 14);
    // each file: 1 (patch) + 5 (path) + 14 = 20 -> five fit in 100
    expect(result.included).toHaveLength(5);
    expect(result.skipped.filter((s) => s.reason === "budget")).toHaveLength(5);
  });
});
