import { verify } from "@octokit/webhooks-methods";
import { waitUntil } from "@vercel/functions";
import { WebhookPayloadSchema, type PRMetadata } from "../src/lib/types/webhook.js";
import { ALLOWED_EVENT_TYPES, ALLOWED_ACTIONS, DIFF_TOKEN_BUDGET } from "../src/lib/config/constants.js";
import { createInstallationClient } from "../src/lib/github/auth.js";
import { fetchPRDiff } from "../src/lib/github/diff.js";
import { parseDiff } from "../src/lib/diff/parser.js";
import { shouldIncludeFile, detectBinaryFile } from "../src/lib/diff/filter.js";
import { truncateDiffToBudget, estimateTokens } from "../src/lib/diff/tokenizer.js";
import { runAIReview } from "../src/lib/ai/review.js";
import { postReview } from "../src/lib/review/poster.js";

// 300 seconds = 5 minutes. Background review must complete within this window.
// Gemini API + GitHub API calls should finish in 30-120 seconds for typical PRs.
// Per ERR-04: explicit maxDuration for Vercel timeout handling.
export const maxDuration = 300;

// Patterns to strip from error messages before posting to PR comments.
// Prevents information disclosure of secrets and tokens (T-02-02, per threat model).
const SENSITIVE_PATTERNS: RegExp[] = [];

function stripSecrets(message: string): string {
  let stripped = message;

  // Strip environment variable values if they appear in error messages
  for (const [key, value] of Object.entries(process.env)) {
    if (value && value.length > 8 && stripped.includes(value)) {
      stripped = stripped.replaceAll(value, `[REDACTED:${key}]`);
    }
  }

  // Strip common API token patterns (GitHub, NVIDIA, OpenAI/Anthropic, AWS)
  stripped = stripped.replace(/gh[pousr]_[A-Za-z0-9_]{36,}/g, "[REDACTED:TOKEN]");
  stripped = stripped.replace(/nvapi-[A-Za-z0-9_-]{20,}/g, "[REDACTED:TOKEN]");
  stripped = stripped.replace(/sk-(?:proj-|ant-)?[A-Za-z0-9_-]{20,}/g, "[REDACTED:TOKEN]");
  stripped = stripped.replace(/\bAKIA[0-9A-Z]{16}\b/g, "[REDACTED:KEY]");

  // Strip any hex strings that look like keys (32+ hex chars)
  stripped = stripped.replace(
    /[a-f0-9]{32,}/gi,
    "[REDACTED:KEY]"
  );

  return stripped;
}

function extractFileDiffHeaders(rawDiff: string): Map<string, string> {
  const headers = new Map<string, string>();
  const sections = rawDiff.split(/^diff --git /m);
  for (const section of sections.slice(1)) {
    const firstNewline = section.indexOf("\n");
    const firstLine = firstNewline >= 0 ? section.slice(0, firstNewline) : section;
    const headerEnd = section.indexOf("\n@@ ");
    const header = headerEnd >= 0 ? section.slice(0, headerEnd) : section;
    const match = firstLine.match(/^a\/(.+?)\s+b\/(.+)$/);
    if (match) {
      const fullHeader = `diff --git ${header}`;
      headers.set(match[2], fullHeader);
      headers.set(match[1], fullHeader);
    }
  }
  return headers;
}

/**
 * Background task that processes the webhook after returning 2xx to GitHub.
 *
 * Per D-04: GitHub App authentication happens inside the background task, not
 * in the fast path. This keeps the fast path (HMAC verify + filter) under 1s.
 *
 * Per D-03: If the background task is killed by Vercel free tier termination,
 * the error handler won't run. This is accepted behavior — developer re-opens
 * the PR to trigger a new review.
 *
 * Per D-05 / ERR-01: Every step is wrapped in try/catch. On failure, a PR
 * comment is posted explaining the error. The handler always returns without
 * throwing — never affects the 2xx response.
 */
async function processWebhookBackground(metadata: PRMetadata): Promise<void> {
  try {
    // Per D-01: Fetch PR diff via GitHub REST API with diff media type
    const rawDiff = await fetchPRDiff(
      metadata.installationId,
      metadata.owner,
      metadata.repo,
      metadata.prNumber
    );

    // Parse diff into structured file objects
    const parsedFiles = parseDiff(rawDiff);

    // Filter files: exclude non-source files, detect binaries
    const fileHeaders = extractFileDiffHeaders(rawDiff);
    const includedFiles = new Set<string>();
    const excludedFiles: string[] = [];
    const binaryFiles: string[] = [];

    for (const file of parsedFiles) {
      const filePath = file.to && file.to !== "/dev/null" ? file.to : file.from;
      const isIncluded = shouldIncludeFile(filePath);
      const isBinary = detectBinaryFile(filePath, fileHeaders.get(filePath) ?? "");

      if (!isIncluded) {
        excludedFiles.push(filePath);
        continue;
      }

      if (isBinary) {
        binaryFiles.push(filePath);
        continue;
      }

      includedFiles.add(filePath);
    }

    // Truncate to token budget
    const filteredFiles = parsedFiles.filter((f) => {
      const filePath = f.to && f.to !== "/dev/null" ? f.to : f.from;
      return includedFiles.has(filePath);
    });
    const filteredDiff = truncateDiffToBudget(filteredFiles, DIFF_TOKEN_BUDGET);

    // Log results
    console.log(
      `Diff processing complete for PR #${metadata.prNumber} in ${metadata.owner}/${metadata.repo}`,
      {
        includedFiles: includedFiles.size,
        excludedFiles: excludedFiles.length,
        binaryFiles: binaryFiles.length,
        withinBudget: estimateTokens(filteredDiff) <= DIFF_TOKEN_BUDGET,
        totalTokens: estimateTokens(filteredDiff),
      }
    );

    // Skip AI review on draft PRs (acknowledged with 200)
    if (metadata.draft) {
      console.log(
        `Skipping AI review for draft PR #${metadata.prNumber} in ${metadata.owner}/${metadata.repo}`
      );
      return;
    }

    // Phase 3: AI Review Engine
    const reviewResult = await runAIReview({
      installationId: metadata.installationId,
      owner: metadata.owner,
      repo: metadata.repo,
      prNumber: metadata.prNumber,
      headSha: metadata.headSha,
      filteredDiff,
      parsedFiles: filteredFiles,
      prTitle: metadata.title,
      prBody: metadata.body,
    });

    console.log(
      `AI review complete for PR #${metadata.prNumber}: ${reviewResult.verdict} (${reviewResult.findings.length} findings)`
    );

    // Phase 4: Post review as GitHub review with inline comments
    const reviewOctokit = await createInstallationClient(metadata.installationId);
    await postReview(
      reviewOctokit,
      metadata.owner,
      metadata.repo,
      metadata.prNumber,
      metadata.headSha,
      reviewResult
    );

    console.log(
      `Review posted for PR #${metadata.prNumber}: ${reviewResult.verdict}`
    );
  } catch (error) {
    // Per ERR-01: catch all errors in background task
    // Per ERR-03: construct error message with details
    const rawMessage =
      error instanceof Error
        ? `${error.message}${error.stack ? `\n${error.stack}` : ""}`
        : String(error);

    // Per T-02-02: strip secrets before posting to PR (visible to collaborators)
    const strippedMessage = stripSecrets(rawMessage);

    try {
      const octokit = await createInstallationClient(metadata.installationId);

      // Per ERR-01 / ERR-03: post PR comment explaining the error
      await octokit.rest.issues.createComment({
        owner: metadata.owner,
        repo: metadata.repo,
        issue_number: metadata.prNumber,
        body: `**M31A Sentinel Error (AI Review)**\n\n\`\`\`\n${strippedMessage}\n\`\`\`\n\nThe AI review could not be completed. Please check the bot logs or re-open the PR to retry.`,
      });
    } catch (commentError) {
      // If we can't even post the error comment, log it — nothing more we can do
      console.error("Failed to post error comment to PR:", commentError);
    }
  }
  // Per D-01 / WH-05: never throws — background task always returns
}
export { processWebhookBackground };

export async function POST(request: Request): Promise<Response> {
  try {
    const rawBody = await request.text();

    const signatureHeader = request.headers.get("x-hub-signature-256");

    if (!signatureHeader) {
      return new Response("Invalid signature", { status: 401 });
    }

    const secret = process.env.GITHUB_WEBHOOK_SECRET;
    if (!secret) {
      console.error("GITHUB_WEBHOOK_SECRET environment variable is not set");
      return new Response("OK", { status: 200 });
    }

    const signatureValid = await verify(secret, rawBody, signatureHeader);

    if (!signatureValid) {
      return new Response("Invalid signature", { status: 401 });
    }

    const eventType = request.headers.get("x-github-event") ?? "";

    if (!ALLOWED_EVENT_TYPES.includes(eventType as (typeof ALLOWED_EVENT_TYPES)[number])) {
      return new Response("OK", { status: 200 });
    }

    const payload = JSON.parse(rawBody);

    const parsed = WebhookPayloadSchema.safeParse(payload);
    if (!parsed.success) {
      console.error("Invalid webhook payload:", parsed.error.format());
      return new Response("OK", { status: 200 });
    }

    const { action, pull_request, repository, installation } = parsed.data;

    if (!ALLOWED_ACTIONS.includes(action as (typeof ALLOWED_ACTIONS)[number])) {
      return new Response("OK", { status: 200 });
    }

    const metadata: PRMetadata = {
      prNumber: pull_request.number,
      owner: repository.owner.login,
      repo: repository.name,
      headSha: pull_request.head.sha,
      installationId: installation.id,
      title: pull_request.title,
      body: pull_request.body,
      draft: pull_request.draft,
    };

    // Launch background task and register with Vercel waitUntil() so the
    // serverless runtime keeps executing after returning HTTP 200.
    // Outside Vercel, waitUntil is a safe no-op.
    const backgroundPromise = processWebhookBackground(metadata);
    try {
      waitUntil(backgroundPromise);
    } catch (waitUntilError) {
      console.warn("waitUntil unavailable; continuing background task:", waitUntilError);
    }

    return new Response("OK", { status: 200 });
  } catch (error) {
    // Per ERR-02 / WH-05: catch block returns 200, never rethrows.
    // This catches errors that slip through the background task launch
    // (e.g., if void processWebhookBackground itself throws).
    console.error("Webhook handler error:", error);
    return new Response("OK", { status: 200 });
  }
}
