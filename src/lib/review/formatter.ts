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
 * Deterministic marker embedded in each inline review comment so subsequent
 * `synchronize` runs can deduplicate findings cleanly.
 */
export function buildFindingFingerprint(finding: Finding): string {
  const normalizedComment = finding.comment
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .slice(0, 120);
  return `m31a-sentinel:${finding.file}:${finding.line}:${finding.severity}:${normalizedComment}`;
}

/**
 * Builds the Cubic-style inline review comment body:
 * - Machine-readable confidence & fingerprint metadata
 * - Bold emoji+severity badge + explanation
 * - Quoted source line
 * - Optional GitHub suggestion block
 * - Collapsible "Prompt for AI agents" block
 */
export function formatCommentBody(finding: Finding): string {
  const emoji = SEVERITY_EMOJI[finding.severity];
  const confidenceScore = Math.round(finding.confidence * 10);
  const fingerprint = buildFindingFingerprint(finding);

  let body = `<!-- ${fingerprint} -->\n`;
  body += `<!-- metadata:${JSON.stringify({ confidence: confidenceScore })} -->\n`;
  body += `**${emoji} ${finding.severity}**\n\n`;
  body += `> ${finding.quote}\n\n`;
  body += finding.comment;

  if (finding.suggestion) {
    body += `\n\n\`\`\`suggestion\n${finding.suggestion}\n\`\`\``;
  }

  body += `\n\n<details>\n<summary>Prompt for AI agents</summary>\n\n\`\`\`text\n`;
  body += `Check if this issue is valid — if so, understand the root cause and fix it. When an issue isn't valid or won't be fixed in this PR, reply in its thread with the reason and then resolve the thread. At ${finding.file}, line ${finding.line}:\n\n`;
  body += `<comment>${finding.comment}</comment>\n\n`;
  body += `<line_content>\n${finding.quote}\n</line_content>\n`;
  body += `\`\`\`\n\n</details>`;

  return body;
}

/**
 * Builds the Cubic-style review summary body.
 */
export function buildSummaryBody(
  verdict: "APPROVE" | "REQUEST_CHANGES",
  findings: Finding[],
  options?: { filesReviewed?: number; reviewEvent?: "COMMENT" | "APPROVE" | "REQUEST_CHANGES" }
): string {
  const scopeSuffix =
    options?.filesReviewed !== undefined
      ? ` across ${options.filesReviewed} file${options.filesReviewed === 1 ? "" : "s"}`
      : "";

  if (findings.length === 0) {
    return `✅ **APPROVE** — No high-confidence issues found${scopeSuffix}`;
  }

  const effectiveEvent = options?.reviewEvent ?? verdict;
  const header =
    effectiveEvent === "APPROVE"
      ? "✅ **APPROVE**"
      : effectiveEvent === "COMMENT"
        ? `**${findings.length} issue${findings.length === 1 ? "" : "s"} found**${scopeSuffix}`
        : `🔴 **REQUEST CHANGES** — ${findings.length} issue(s) found${scopeSuffix}:`;

  const list = findings
    .map(
      (f) =>
        `${SEVERITY_EMOJI[f.severity]} ${f.severity} in ${f.file}:${f.line} — ${f.comment}`
    )
    .join("\n");

  const agentPrompt = [
    "<details>",
    "<summary>Prompt for AI agents (unresolved issues)</summary>",
    "",
    "```text",
    "Check if these issues are valid — if so, understand the root cause of each and fix them. When an issue isn't valid or won't be fixed in this PR, reply in its thread with the reason and then resolve the thread.",
    "",
    ...findings.map(
      (f, idx) =>
        `${idx + 1}. [${f.severity}] ${f.file}:${f.line} — ${f.comment}`
    ),
    "```",
    "",
    "</details>",
  ].join("\n");

  return `${header}\n${list}\n\n${agentPrompt}`;
}
