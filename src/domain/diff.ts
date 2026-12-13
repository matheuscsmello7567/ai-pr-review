import path from "node:path";
import type { ChangedFile } from "../ports.js";

export interface IncludedFile {
  readonly path: string;
  readonly patch: string;
}

export type SkipReason = "ignored" | "no-patch" | "budget";

export interface SkippedFile {
  readonly path: string;
  readonly reason: SkipReason;
}

export interface FileSelection {
  readonly included: readonly IncludedFile[];
  readonly skipped: readonly SkippedFile[];
  readonly totalChars: number;
}

/**
 * Chooses which patches go to the model. Ignored globs and files without a patch are
 * left out, and the sum of the patches never passes `maxChars`: a file that does not
 * fit is skipped whole (a cut patch would make the model review half a change), and
 * smaller files after it can still go in. `sizeOf` is what one file really adds to the
 * prompt (review.ts passes the rendered block: tags, escaped path and neutralized patch),
 * so neither escaping nor thousands of tiny files can slip past the budget.
 */
export function selectFiles(
  files: readonly ChangedFile[],
  ignore: readonly string[],
  maxChars: number,
  sizeOf: (file: IncludedFile) => number = (file) => file.patch.length + file.path.length,
): FileSelection {
  const included: IncludedFile[] = [];
  const skipped: SkippedFile[] = [];
  let totalChars = 0;

  for (const file of files) {
    if (ignore.some((glob) => path.posix.matchesGlob(file.path, glob))) {
      skipped.push({ path: file.path, reason: "ignored" });
    } else if (file.patch === undefined || file.patch === "") {
      skipped.push({ path: file.path, reason: "no-patch" });
    } else {
      const candidate = { path: file.path, patch: file.patch };
      const size = sizeOf(candidate);
      if (totalChars + size > maxChars) {
        skipped.push({ path: file.path, reason: "budget" });
      } else {
        included.push(candidate);
        totalChars += size;
      }
    }
  }

  return { included, skipped, totalChars };
}
