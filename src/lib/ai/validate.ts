import type { ParsedFile } from "../diff/types.js";
import type { Finding, ValidLinesMap } from "./types.js";

/**
 * Extract valid line numbers from parsed diff files (D-05).
 *
 * Iterates diffparser chunks and uses newStart + newLines to compute
 * all commentable line numbers in the new version of each file.
 * These are the lines the model is allowed to reference.
 */
export function extractValidLines(parsedFiles: ParsedFile[]): ValidLinesMap {
  const map: ValidLinesMap = {};

  for (const file of parsedFiles) {
    // Deleted files have no RIGHT-side lines in the head commit;
    // GitHub's createReview API rejects inline comments on "/dev/null".
    if (file.isDeletedFile || file.to === "/dev/null") {
      continue;
    }

    const filePath = file.to && file.to !== "/dev/null" ? file.to : file.from;
    if (!filePath || filePath === "/dev/null") {
      continue;
    }

    const lines: number[] = [];

    for (const chunk of file.chunks) {
      for (let i = 0; i < chunk.newLines; i++) {
        lines.push(chunk.newStart + i);
      }
    }

    map[filePath] = [...new Set(lines)].sort((a, b) => a - b);
  }

  return map;
}

/**
 * Validate a single finding against the diff hunk boundaries and source code (D-06, D-07, D-08).
 *
 * Checks:
 * - Line number is within the diff hunk (D-06)
 * - Exact quote match against source code (D-07)
 * - Confidence >= 0.8 (D-08)
 * - Severity is P0-P2, not P3 (D-08)
 */
export function validateFinding(
  finding: Finding,
  validLines: ValidLinesMap,
  sourceCode: string
): { valid: boolean; reason?: string } {
  // D-06: Check line is in valid lines map
  const fileLines = validLines[finding.file];
  if (!fileLines || !fileLines.includes(finding.line)) {
    return {
      valid: false,
      reason: `Line ${finding.line} not in diff hunk for ${finding.file}`,
    };
  }

  // D-07: Check exact quote match
  if (sourceCode) {
    const sourceLines = sourceCode.split("\n");
    const actualLine = sourceLines[finding.line - 1]?.trim();
    const expectedQuote = finding.quote.trim();

    if (actualLine !== expectedQuote) {
      return {
        valid: false,
        reason: `Quote mismatch at ${finding.file}:${finding.line}. Expected: "${expectedQuote}", Got: "${actualLine}"`,
      };
    }
  }

  // D-08: Confidence threshold (configurable via QA_BOT_MIN_CONFIDENCE)
  const rawMin = Number(process.env.QA_BOT_MIN_CONFIDENCE);
  const minConfidence =
    Number.isFinite(rawMin) && rawMin >= 0 && rawMin <= 1 ? rawMin : 0.8;
  if (finding.confidence < minConfidence) {
    return {
      valid: false,
      reason: `Confidence ${finding.confidence} below threshold ${minConfidence}`,
    };
  }

  // D-08: Severity filter (P0-P2 only)
  if (finding.severity === "P3") {
    return { valid: false, reason: "Severity P3 filtered out" };
  }

  return { valid: true };
}
