import type { Octokit } from "@octokit/rest";
import type { ReviewEngineOutput } from "../ai/types.js";
import { formatCommentBody, buildSummaryBody } from "./formatter.js";

// Re-export formatter functions for convenience
export { formatCommentBody, buildSummaryBody } from "./formatter.js";
export { SEVERITY_EMOJI } from "./formatter.js";

/**
 * Posts a review to a GitHub PR via the Create Review API.
 *
 * - Zero findings → APPROVE event (REV-02)
 * - Findings present → REQUEST_CHANGES event (REV-03)
 * - Each inline comment includes severity emoji, quoted source, explanation (D-04)
 * - P3 findings filtered out (D-05)
 * - Single atomic review with all comments bundled (D-09)
 * - Summary body at top with verdict + count + list (D-02, D-03)
 */
export async function postReview(
  octokit: Octokit,
  owner: string,
  repo: string,
  prNumber: number,
  headSha: string,
  output: ReviewEngineOutput
): Promise<void> {
  // Filter out P3 findings (D-05)
  const filteredFindings = output.findings.filter((f) => f.severity !== "P3");

  // Build summary body (D-02, D-03)
  const summaryBody = buildSummaryBody(output.verdict, filteredFindings);

  // Build inline comments (D-04)
  const comments = filteredFindings.map((finding) => ({
    path: finding.file,
    line: finding.line,
    side: "RIGHT" as const,
    body: formatCommentBody(finding),
  }));

  // Determine event type
  const event = output.verdict === "APPROVE" ? "APPROVE" : "REQUEST_CHANGES";

  // Single atomic review call (D-09)
  await octokit.rest.pulls.createReview({
    owner,
    repo,
    pull_number: prNumber,
    commit_id: headSha,
    event,
    body: summaryBody,
    comments,
  });
}
