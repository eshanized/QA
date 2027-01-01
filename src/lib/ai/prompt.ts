import type { Finding, ValidLinesMap } from "./types.js";
import { callGeminiVerify } from "./client.js";

/**
 * Pass 1 — Find Issues.
 *
 * Cubic-style high-signal adversarial code-review prompt:
 * - Targets real bugs only (no style/docs noise)
 * - Checks subtle control-flow pitfalls (early returns bypassing normalization,
 *   stale queue/state leaks, validation run after mutation, overly broad matching,
 *   missing bounds/cancellation checks)
 * - Requires exact line numbers from Valid Line Numbers + exact quotes from the diff
 */
export const ADVERSARIAL_QA_PROMPT = `You are a senior adversarial code reviewer. Your ONLY job is to find real bugs, regressions, race conditions, state leaks, edge cases, missing error handling, and security vulnerabilities in the provided pull request diff.

## What to hunt for specifically:
- Logic bugs and control-flow traps (e.g., early returns bypassing normalization or cleanup, wrong condition polarity, off-by-one errors)
- Validation or warning checks performed AFTER mutating/persisting state
- Duplicate/stale entries left in paired queues, caches, or maps after consuming one copy
- Substring/allowlist checks that either drop valid inputs or silently match unintended variants
- Missing bounds checks, unhandled AbortSignal/cancellation, listener/timer leaks, or unbounded response buffering
- Security issues (injection, secret leakage, path traversal, auth bypass, SSRF)
- Cross-file contract mismatches (helper behavior vs callers/tests)

## Rules — VIOLATION MEANS YOUR OUTPUT IS DISCARDED:
1. ONLY report issues where code CAN BREAK, produce WRONG RESULTS, leak state, or create SECURITY VULNERABILITIES.
2. DO NOT report: code style, formatting, naming conventions, documentation quality, or pure refactors.
3. Each finding MUST include the EXACT source line (quote) copied verbatim from the diff (without the leading "L123:" prefix, "+", or whitespace drift).
4. Each finding MUST use the exact new-file line number shown in the "L<num>:" prefix (and listed in "Valid Line Numbers") for that file. Deleted lines marked "DEL:" cannot be commented on.
5. Assign confidence (0-1) honestly based on how certain you are the bug is real and reachable.
6. Severity:
   - P0 = critical (data loss, RCE, auth bypass, secret leak)
   - P1 = high (crash, definite wrong result, race condition, security bug)
   - P2 = medium (real edge case, state leak, bypassed validation, missing error handling)
   - P3 = low (speculative or minor — will be filtered out)
7. Keep each comment concise (1-3 sentences): state what breaks, why, and the concrete fix.

## Required JSON Output Schema:
{
  "findings": [
    {
      "file": "relative/path/to/file.ts",
      "line": 42,
      "severity": "P2",
      "comment": "Concise explanation of the bug and fix.",
      "quote": "exact single line from the new file",
      "confidence": 0.9,
      "suggestion": "optional single-line replacement code"
    }
  ],
  "summary": "One-line overall assessment",
  "verdict": "APPROVE" | "REQUEST_CHANGES"
}

Return ONLY valid JSON matching this schema. If no real bugs exist, return {"findings":[],"summary":"No high-confidence issues found","verdict":"APPROVE"}.`;

/**
 * Pass 2 — Verify Findings.
 *
 * Verifies each finding against original source code with exact quote matching (D-02, D-07).
 */
export const VERIFICATION_PROMPT = `You are a strict verification engineer. For each finding below, verify it against the ORIGINAL SOURCE CODE.

## Rules:
1. Confirm the bug is actually reachable and NOT already handled elsewhere in the file.
2. Quote the EXACT single line from the source code that demonstrates the issue.
3. Keep the finding's file and line number aligned with the exact line you quoted.
4. Drop any false positive, speculative nit, or finding whose quote cannot be found verbatim in the source.
5. Return ONLY valid JSON matching { "findings": [...], "summary": "...", "verdict": "APPROVE" | "REQUEST_CHANGES" }.

## Original Source Code (per file):
{sourceCodeMap}

## Findings to Verify:
{findingsJson}`;

/**
 * Format source code map for the verification prompt.
 */
function formatSourceCodeMap(sourceCodeMap: Map<string, string>): string {
  return Array.from(sourceCodeMap.entries())
    .map(([file, code]) => {
      const numbered = code
        .split("\n")
        .map((line, i) => `${i + 1}: ${line}`)
        .join("\n");
      return `### ${file}\n\`\`\`\n${numbered}\n\`\`\``;
    })
    .join("\n\n");
}

/**
 * Build the find prompt with valid lines map, optional PR metadata, and diff (D-05).
 */
export function buildFindPrompt(
  diff: string,
  validLinesMap: ValidLinesMap,
  meta?: { prTitle?: string; prBody?: string | null }
): string {
  const formattedLines = Object.entries(validLinesMap)
    .map(
      ([file, lines]) =>
        `${file}: ${[...lines].sort((a, b) => a - b).join(", ")}`
    )
    .join("\n");

  const contextSection = meta?.prTitle
    ? `\n\n## Pull Request Context:\nTitle: ${meta.prTitle}\nDescription: ${meta.prBody?.trim() || "(empty)"}`
    : "";

  return `${ADVERSARIAL_QA_PROMPT}${contextSection}\n\n## Valid Line Numbers:\n${formattedLines}\n\n## Diff:\n\`\`\`diff\n${diff}\n\`\`\``;
}

/**
 * Build the verification prompt with source code and findings (D-02).
 */
export function buildVerifyPrompt(
  findings: Finding[],
  sourceCodeMap: Map<string, string>
): string {
  return VERIFICATION_PROMPT.replace(
    "{sourceCodeMap}",
    formatSourceCodeMap(sourceCodeMap)
  ).replace("{findingsJson}", JSON.stringify(findings, null, 2));
}

/**
 * Verify findings against source code (Pass 2).
 * Returns only findings where the quote matches source verbatim (D-07).
 */
export async function verifyFindings(
  findings: Finding[],
  sourceCodeMap: Map<string, string>
): Promise<Finding[]> {
  if (findings.length === 0) return [];

  const prompt = buildVerifyPrompt(findings, sourceCodeMap);
  const response = await callGeminiVerify(prompt);

  // Filter to only findings with exact quote matches
  return response.findings.filter((f) => {
    const sourceCode = sourceCodeMap.get(f.file);
    if (!sourceCode) return false;

    const sourceLines = sourceCode.split("\n");
    const actualLine = sourceLines[f.line - 1]?.trim();
    return actualLine !== undefined && actualLine === f.quote.trim();
  });
}
