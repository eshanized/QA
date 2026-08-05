import type { Octokit } from "@octokit/rest";
import type { ReviewEngineOutput } from "../ai/types.js";
import { formatCommentBody, buildSummaryBody } from "./formatter.js";
import { buildSummaryTable } from "./summary.js";

// Re-export formatter functions for convenience
export { formatCommentBody, buildSummaryBody } from "./formatter.js";
export { SEVERITY_EMOJI } from "./formatter.js";
export { buildSummaryTable } from "./summary.js";

/**
 * Posts a review to a GitHub PR via the Create Review API.
 *
 * - Zero findings → APPROVE event (REV-02)
 * - Findings present → REQUEST_CHANGES event (REV-03)
 * - Each inline comment includes severity emoji, quoted source, explanation (D-04)
 * - P3 findings filtered out (D-05)
 * - Single atomic review with all comments bundled (D-09)
 * - Summary body at top with verdict + count + list (D-02, D-03)
 * - On 422 error: immediate fallback to consolidated summary comment (REV-04, D-10)
 * - Non-422 errors re-thrown (not swallowed)
 * - All findings guaranteed to surface — inline or summary (REV-05)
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

  try {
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
  } catch (error: any) {
    // D-10: On 422, immediately abort and post consolidated summary comment (REV-04)
    if (error?.status === 422) {
      console.warn(
        `422 on review for PR #${prNumber}, falling back to summary comment: ${error.message}`
      );
      const summaryTable = buildSummaryTable(filteredFindings);
      await octokit.rest.issues.createComment({
        owner,
        repo,
        issue_number: prNumber,
        body: `**M31A QA Bot — Consolidated Review**\n\n${summaryTable}`,
      });
    } else {
      // Non-422 errors re-thrown (not swallowed)
      throw error;
    }
  }
}
