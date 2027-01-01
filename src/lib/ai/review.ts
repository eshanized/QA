import { createInstallationClient } from "../github/auth.js";
import { MAX_SOURCE_FILES_TO_FETCH } from "../config/constants.js";
import { extractValidLines, validateFinding } from "./validate.js";
import { callGeminiFind } from "./client.js";
import { buildFindPrompt, verifyFindings } from "./prompt.js";
import type {
  ReviewEngineInput,
  ReviewEngineOutput,
  Finding,
} from "./types.js";

/**
 * Fetch source code for specific files from GitHub (D-02, Pass 2 support).
 * Used for exact quote verification against the actual source.
 */
export async function fetchSourceCodeForFiles(
  octokit: Awaited<ReturnType<typeof createInstallationClient>>,
  owner: string,
  repo: string,
  ref: string,
  files: string[]
): Promise<Map<string, string>> {
  const map = new Map<string, string>();

  for (const file of files.slice(0, MAX_SOURCE_FILES_TO_FETCH)) {
    try {
      const { data } = await octokit.rest.repos.getContent({
        owner,
        repo,
        path: file,
        ref,
      });

      if ("content" in data && data.content) {
        const content = Buffer.from(data.content, "base64").toString("utf-8");
        map.set(file, content);
      }
    } catch (error: unknown) {
      // Graceful degradation per ERR-04: handle 404 (not found) and 403 (rate limit)
      const errObj = error as {
        status?: number;
        response?: { status?: number };
      };
      const status = errObj?.status || errObj?.response?.status;
      if (status === 404) {
        console.warn(`Source not found for ${file} (404) — verification skipped`);
      } else if (status === 403) {
        console.warn(`Rate limited fetching ${file} (403) — verification skipped`);
      } else {
        console.warn(`Could not fetch source for ${file}:`, error);
      }
      map.set(file, "");
    }
  }

  return map;
}

/**
 * Run the full AI review engine (D-10).
 *
 * Two-pass approach (D-02):
 * 1. Pass 1: Find issues using adversarial QA prompt
 * 2. Pass 2: Verify each finding against full numbered source code
 *
 * Local validation (D-06, D-07, D-08) runs as a safety net after verification.
 */
export async function runAIReview(
  input: ReviewEngineInput
): Promise<ReviewEngineOutput> {
  const {
    installationId,
    owner,
    repo,
    headSha,
    filteredDiff,
    parsedFiles,
    prTitle,
    prBody,
  } = input;

  // Handle empty diff — no changes to review
  if (!filteredDiff || filteredDiff.trim().length === 0) {
    return {
      findings: [],
      summary: "No changes to review",
      verdict: "APPROVE",
      truncated: false,
      filesReviewed: 0,
    };
  }

  // D-05: Extract valid line numbers from parsed diff
  const validLinesMap = extractValidLines(parsedFiles);
  const filesReviewed = Object.keys(validLinesMap).length;

  // Pass 1: Find issues
  const findPrompt =
    prTitle !== undefined
      ? buildFindPrompt(filteredDiff, validLinesMap, { prTitle, prBody })
      : buildFindPrompt(filteredDiff, validLinesMap);
  const initialResponse = await callGeminiFind(
    findPrompt,
    filteredDiff,
    validLinesMap
  );

  if (initialResponse.findings.length === 0) {
    return {
      findings: [],
      summary: initialResponse.summary || "No issues found",
      verdict: "APPROVE",
      truncated: false,
      filesReviewed,
    };
  }

  // Fetch source code for verification (only for files with findings — token efficiency)
  const octokit = await createInstallationClient(installationId);
  const uniqueFiles = [
    ...new Set(initialResponse.findings.map((f) => f.file)),
  ];
  const sourceCodeMap = await fetchSourceCodeForFiles(
    octokit,
    owner,
    repo,
    headSha,
    uniqueFiles
  );

  // Pass 2: Verify findings against source
  const verifiedFindings = await verifyFindings(
    initialResponse.findings,
    sourceCodeMap
  );

  // D-06, D-07, D-08: Local validation as safety net
  const finalFindings: Finding[] = [];
  for (const f of verifiedFindings) {
    const sourceCode = sourceCodeMap.get(f.file) || "";
    const validation = validateFinding(f, validLinesMap, sourceCode);
    if (validation.valid) {
      finalFindings.push(f);
    } else {
      console.log(`Filtered finding: ${validation.reason}`);
    }
  }

  // Determine verdict
  const verdict = finalFindings.length > 0 ? "REQUEST_CHANGES" : "APPROVE";
  const summary =
    finalFindings.length > 0
      ? `Found ${finalFindings.length} issue(s): ${finalFindings
          .map((f) => `${f.severity} in ${f.file}:${f.line}`)
          .join(", ")}`
      : "No high-confidence issues found";

  return {
    findings: finalFindings,
    summary,
    verdict,
    truncated: false,
    filesReviewed,
  };
}
