import type { Octokit } from "@octokit/rest";
import type { Finding, ReviewEngineOutput } from "../ai/types.js";
import {
  buildFindingFingerprint,
  formatCommentBody,
  buildSummaryBody,
} from "./formatter.js";
import { buildSummaryTable } from "./summary.js";

// Re-export formatter functions for convenience
export {
  buildFindingFingerprint,
  formatCommentBody,
  buildSummaryBody,
} from "./formatter.js";
export { SEVERITY_EMOJI } from "./formatter.js";
export { buildSummaryTable } from "./summary.js";

export type ReviewEvent = "COMMENT" | "APPROVE" | "REQUEST_CHANGES";

function resolveReviewEvent(verdict: "APPROVE" | "REQUEST_CHANGES"): ReviewEvent {
  const mode = process.env.QA_BOT_REVIEW_EVENT?.trim().toUpperCase();
  if (mode === "AUTO") {
    return verdict;
  }
  // Default to non-blocking COMMENT reviews like Cubic.
  return "COMMENT";
}

const DEDUP_PAGE_SIZE = 100;
const MAX_DEDUP_PAGES = 5;

async function fetchExistingReviewFingerprints(
  octokit: Octokit,
  owner: string,
  repo: string,
  prNumber: number
): Promise<Set<string>> {
  const existing = new Set<string>();
  const listFn = octokit.rest?.pulls?.listReviewComments;
  if (typeof listFn !== "function") {
    return existing;
  }
  try {
    for (let page = 1; page <= MAX_DEDUP_PAGES; page++) {
      const { data } = await listFn({
        owner,
        repo,
        pull_number: prNumber,
        per_page: DEDUP_PAGE_SIZE,
        page,
      });
      const comments = data ?? [];
      for (const comment of comments) {
        const body = typeof comment.body === "string" ? comment.body : "";
        const match = body.match(/<!--\s*m31a-(?:sentinel|qa):([^>]+?)\s*-->/);
        if (match?.[1]) {
          existing.add(`m31a-sentinel:${match[1]}`);
        }
      }
      if (comments.length < DEDUP_PAGE_SIZE) {
        break;
      }
    }
  } catch (error) {
    console.warn("Could not list existing review comments for dedup:", error);
  }
  return existing;
}

/**
 * Posts a Cubic-style PR review via GitHub's Create Review API.
 *
 * - Filters out P3 findings (D-05)
 * - Deduplicates findings already posted on earlier pushes
 * - Defaults to non-blocking COMMENT reviews (`QA_BOT_REVIEW_EVENT=AUTO` enables APPROVE/REQUEST_CHANGES)
 * - Bundles inline comments + summary + "Prompt for AI agents" atomically
 * - Falls back to a consolidated Markdown summary comment on HTTP 422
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
  const severityFiltered = output.findings.filter((f) => f.severity !== "P3");

  // Deduplicate against prior bot comments on the same PR
  const existingFingerprints = await fetchExistingReviewFingerprints(
    octokit,
    owner,
    repo,
    prNumber
  );
  const filteredFindings: Finding[] = severityFiltered.filter(
    (f) => !existingFingerprints.has(buildFindingFingerprint(f))
  );

  // If all findings were already posted on an earlier push, skip posting noise
  if (severityFiltered.length > 0 && filteredFindings.length === 0) {
    console.log(
      `All ${severityFiltered.length} finding(s) for PR #${prNumber} were already posted; skipping duplicate review.`
    );
    return;
  }

  const event = resolveReviewEvent(output.verdict);
  const summaryBody = buildSummaryBody(output.verdict, filteredFindings, {
    filesReviewed: output.filesReviewed,
    reviewEvent: event,
  });

  const comments = filteredFindings.map((finding) => ({
    path: finding.file,
    line: finding.line,
    side: "RIGHT" as const,
    body: formatCommentBody(finding),
  }));

  try {
    await octokit.rest.pulls.createReview({
      owner,
      repo,
      pull_number: prNumber,
      commit_id: headSha,
      event,
      body: summaryBody,
      comments,
    });
  } catch (error: unknown) {
    const errObj = error as { status?: number; message?: string };
    if (errObj?.status === 422) {
      console.warn(
        `422 on review for PR #${prNumber}, falling back to summary comment: ${errObj.message}`
      );
      const summaryTable = buildSummaryTable(filteredFindings);
      await octokit.rest.issues.createComment({
        owner,
        repo,
        issue_number: prNumber,
        body: `**M31A Sentinel — Consolidated Review**\n\n${summaryTable}`,
      });
    } else {
      throw error;
    }
  }
}
