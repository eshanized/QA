import { createInstallationClient } from "../github/auth.js";
import { MAX_SOURCE_FILES_TO_FETCH, DIFF_TOKEN_BUDGET } from "../config/constants.js";
import {
  formatFileForAIWithLineNumbers,
  scoreFileRisk,
  truncateFileDiff,
} from "../diff/tokenizer.js";
import type { ParsedFile } from "../diff/types.js";
import { extractValidLines, validateFinding } from "./validate.js";
import { callGeminiFind } from "./client.js";
import { buildFindPrompt, verifyFindings } from "./prompt.js";
import { runPreflightChecks } from "./preflight.js";
import type {
  ReviewEngineInput,
  ReviewEngineOutput,
  Finding,
  ValidLinesMap,
} from "./types.js";

const PER_FILE_REVIEW_CONCURRENCY = 4;

const SEVERITY_ORDER: Record<Finding["severity"], number> = {
  P0: 0,
  P1: 1,
  P2: 2,
  P3: 3,
};

function getCanonicalFilePath(file: ParsedFile): string {
  return file.to && file.to !== "/dev/null" ? file.to : file.from;
}

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return [];
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  async function runWorker(): Promise<void> {
    while (nextIndex < items.length) {
      const idx = nextIndex++;
      results[idx] = await worker(items[idx]);
    }
  }

  const workerCount = Math.min(limit, items.length);
  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results;
}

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
 * Layered pipeline:
 * 0. Deterministic preflight checks (0 LLM tokens) for secrets, bidi chars,
 *    GitHub Actions script injection, SQL interpolation, and unsafe sinks.
 * 1. Pass 1: Risk-prioritized, line-numbered per-file adversarial review with
 *    bounded concurrency.
 * 2. Pass 2: Verify LLM findings against full numbered source code.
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

  // D-05: Extract valid line numbers from parsed diff (excludes deleted files)
  const validLinesMap = extractValidLines(parsedFiles);
  const filesReviewed = Object.keys(validLinesMap).length;

  const reviewableFiles = parsedFiles
    .filter((f) => !f.isDeletedFile && f.to !== "/dev/null")
    .sort((a, b) => {
      const riskDiff =
        scoreFileRisk(getCanonicalFilePath(b)) -
        scoreFileRisk(getCanonicalFilePath(a));
      return riskDiff !== 0 ? riskDiff : a.additions - b.additions;
    })
    .slice(0, MAX_SOURCE_FILES_TO_FETCH);

  // Stage 0: Deterministic zero-token preflight checks
  const preflightFindings = runPreflightChecks(reviewableFiles).filter((f) => {
    const fileLines = validLinesMap[f.file];
    return !fileLines || fileLines.includes(f.line);
  });

  // Pass 1: Per-file line-numbered review with bounded concurrency.
  // When given a single stub file without parsed changes (e.g. unit test mocks),
  // fall back to reviewing filteredDiff directly.
  const hasStructuredChanges = reviewableFiles.some((f) =>
    f.chunks.some((c) => c.changes.length > 0)
  );

  let rawLLMFindings: Finding[] = [];
  let initialSummary = "No issues found";
  let truncated = parsedFiles.filter((f) => !f.isDeletedFile && f.to !== "/dev/null").length > MAX_SOURCE_FILES_TO_FETCH;

  if (hasStructuredChanges) {
    const targets = reviewableFiles.filter((f) =>
      f.chunks.some((c) => c.changes.length > 0)
    );

    const perFileResults = await mapWithConcurrency(
      targets,
      PER_FILE_REVIEW_CONCURRENCY,
      async (file) => {
        const filePath = getCanonicalFilePath(file);
        const numberedDiff = truncateFileDiff(
          formatFileForAIWithLineNumbers(file),
          DIFF_TOKEN_BUDGET
        );
        const fileValidLines: ValidLinesMap = validLinesMap[filePath]
          ? { [filePath]: validLinesMap[filePath] }
          : validLinesMap;
        const findPrompt =
          prTitle !== undefined
            ? buildFindPrompt(numberedDiff, fileValidLines, { prTitle, prBody })
            : buildFindPrompt(numberedDiff, fileValidLines);

        try {
          const response = await callGeminiFind(
            findPrompt,
            numberedDiff,
            fileValidLines
          );
          return { ok: true as const, response };
        } catch (error) {
          if (targets.length === 1) {
            throw error;
          }
          console.warn(`Per-file review failed for ${filePath}:`, error);
          return { ok: false as const, error };
        }
      }
    );

    const successes = perFileResults.filter((r) => r.ok);
    if (successes.length === 0 && perFileResults.length > 0) {
      const firstFailure = perFileResults.find((r) => !r.ok);
      if (firstFailure && !firstFailure.ok) {
        throw firstFailure.error;
      }
    }

    const seenKeys = new Set<string>();
    for (const res of successes) {
      for (const finding of res.response.findings) {
        const key = `${finding.file}:${finding.line}:${finding.severity}`;
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          rawLLMFindings.push(finding);
        }
      }
    }
    if (successes.length === 1) {
      initialSummary = successes[0].response.summary || initialSummary;
    }
  } else {
    const findPrompt =
      prTitle !== undefined
        ? buildFindPrompt(filteredDiff, validLinesMap, { prTitle, prBody })
        : buildFindPrompt(filteredDiff, validLinesMap);
    const initialResponse = await callGeminiFind(
      findPrompt,
      filteredDiff,
      validLinesMap
    );
    rawLLMFindings = initialResponse.findings;
    initialSummary = initialResponse.summary || initialSummary;
  }

  // Pass 2 + local validation for LLM findings only
  let validatedLLMFindings: Finding[] = [];
  if (rawLLMFindings.length > 0) {
    const octokit = await createInstallationClient(installationId);
    const uniqueFiles = [...new Set(rawLLMFindings.map((f) => f.file))];
    const sourceCodeMap = await fetchSourceCodeForFiles(
      octokit,
      owner,
      repo,
      headSha,
      uniqueFiles
    );

    const verifiedFindings = await verifyFindings(
      rawLLMFindings,
      sourceCodeMap
    );

    for (const f of verifiedFindings) {
      const sourceCode = sourceCodeMap.get(f.file) || "";
      const validation = validateFinding(f, validLinesMap, sourceCode);
      if (validation.valid) {
        validatedLLMFindings.push(f);
      } else {
        console.log(`Filtered finding: ${validation.reason}`);
      }
    }
  }

  // Merge deterministic preflight findings and LLM findings.
  // Preflight wins on same file:line so redacted secret findings are never overwritten.
  const mergedMap = new Map<string, Finding>();
  for (const f of preflightFindings) {
    mergedMap.set(`${f.file}:${f.line}`, f);
  }
  for (const f of validatedLLMFindings) {
    const key = `${f.file}:${f.line}`;
    if (!mergedMap.has(key)) {
      mergedMap.set(key, f);
    }
  }

  const finalFindings = Array.from(mergedMap.values()).sort((a, b) => {
    const sevDiff = SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
    if (sevDiff !== 0) return sevDiff;
    const fileDiff = a.file.localeCompare(b.file);
    return fileDiff !== 0 ? fileDiff : a.line - b.line;
  });

  if (finalFindings.length === 0) {
    return {
      findings: [],
      summary:
        rawLLMFindings.length === 0
          ? initialSummary
          : "No high-confidence issues found",
      verdict: "APPROVE",
      truncated,
      filesReviewed,
    };
  }

  const verdict = "REQUEST_CHANGES";
  const summary = `Found ${finalFindings.length} issue(s): ${finalFindings
    .map((f) => `${f.severity} in ${f.file}:${f.line}`)
    .join(", ")}`;

  return {
    findings: finalFindings,
    summary,
    verdict,
    truncated,
    filesReviewed,
  };
}
