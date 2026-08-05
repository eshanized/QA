import type { Finding, ValidLinesMap } from "./types.js";
import { callGeminiVerify } from "./client.js";

/**
 * Pass 1 — Find Issues.
 *
 * Adversarial QA persona with explicit negative instructions (D-09).
 * Valid line numbers are prefixed in the prompt so the model copies
 * rather than generates them (D-05, Pitfall 2).
 * Quote requirement catches hallucinations (D-07).
 */
export const ADVERSARIAL_QA_PROMPT = `You are an adversarial Senior QA Engineer. Your ONLY job is to find logic bugs, race conditions, edge cases, missing error handling, and security vulnerabilities in the provided code diff.

## Rules — VIOLATION MEANS YOUR OUTPUT IS DISCARDED:
1. ONLY report issues where code CAN BREAK, produce WRONG RESULTS, or create SECURITY VULNERABILITIES.
2. DO NOT report: code style, formatting, naming conventions, documentation quality, or any aesthetic concerns.
3. DO NOT suggest "best practices" unless they prevent a concrete bug.
4. Each finding MUST include the EXACT source line (quote) from the diff that demonstrates the issue.
5. Only use line numbers from the "Valid Line Numbers" reference list provided.
6. Assign confidence (0-1) based on how certain you are the issue is real and exploitable.
7. Severity: P0=critical (data loss, RCE, auth bypass), P1=high (logic bug, race condition), P2=medium (edge case, missing error handling), P3=low (potential issue).

## Output Format:
Return structured JSON matching the schema. Findings without exact quotes from the provided diff will be rejected.`;

/**
 * Pass 2 — Verify Findings.
 *
 * Verifies each finding against original source code with exact quote matching (D-02, D-07).
 */
export const VERIFICATION_PROMPT = `You are a verification engineer. For each finding below, verify it against the ORIGINAL SOURCE CODE.

## Rules:
1. Quote the EXACT line from the source code that demonstrates the issue.
2. If you CANNOT find the exact quote in the source, respond with "NOT_PRESENT" for that finding.
3. Do NOT hallucinate — only confirm what exists in the provided source.
4. Return the same JSON schema with verified findings only.

## Original Source Code (per file):
{sourceCodeMap}

## Findings to Verify:
{findingsJson}`;

/**
 * Format source code map for the verification prompt.
 */
function formatSourceCodeMap(sourceCodeMap: Map<string, string>): string {
  return Array.from(sourceCodeMap.entries())
    .map(([file, code]) => `### ${file}\n\`\`\`\n${code}\n\`\`\``)
    .join("\n\n");
}

/**
 * Build the find prompt with valid lines map and diff (D-05).
 */
export function buildFindPrompt(
  diff: string,
  validLinesMap: ValidLinesMap
): string {
  const formattedLines = Object.entries(validLinesMap)
    .map(
      ([file, lines]) =>
        `${file}: ${lines
          .sort((a, b) => a - b)
          .join(", ")}`
    )
    .join("\n");

  return `${ADVERSARIAL_QA_PROMPT}\n\n## Valid Line Numbers:\n${formattedLines}\n\n## Diff:\n\`\`\`diff\n${diff}\n\`\`\``;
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
 * Verify findings against source code via Gemini (Pass 2).
 * Returns only findings where the quote matches source exactly (D-07).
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
