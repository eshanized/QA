import type { Finding } from "../ai/types.js";

/**
 * Severity emoji mapping per D-05.
 */
export const SEVERITY_EMOJI: Record<string, string> = {
  P0: "🔴",
  P1: "🟠",
  P2: "🟡",
  P3: "⚪",
};

/**
 * Builds the body of an inline review comment per D-04/D-06.
 *
 * Format:
 * - Bold emoji+severity badge
 * - Quoted source line
 * - Explanation text
 * - Optional suggestion in fenced code block
 */
export function formatCommentBody(finding: Finding): string {
  const emoji = SEVERITY_EMOJI[finding.severity];
  let body = `**${emoji} ${finding.severity}**\n\n`;
  body += `> ${finding.quote}\n\n`;
  body += finding.comment;

  if (finding.suggestion) {
    body += `\n\n\`\`\`suggestion\n${finding.suggestion}\n\`\`\``;
  }

  return body;
}

/**
 * Builds the review summary body per D-02/D-03.
 *
 * For zero findings: "✅ APPROVE — No high-confidence issues found"
 * For findings: "REQUEST CHANGES — N issue(s) found:\n..."
 */
export function buildSummaryBody(
  verdict: "APPROVE" | "REQUEST_CHANGES",
  findings: Finding[]
): string {
  if (findings.length === 0) {
    return "✅ **APPROVE** — No high-confidence issues found";
  }

  const header =
    verdict === "APPROVE" ? "✅ **APPROVE**" : "🔴 **REQUEST CHANGES**";

  const list = findings
    .map(
      (f) =>
        `${SEVERITY_EMOJI[f.severity]} ${f.severity} in ${f.file}:${f.line} — ${f.comment}`
    )
    .join("\n");

  return `${header} — ${findings.length} issue(s) found:\n${list}`;
}
