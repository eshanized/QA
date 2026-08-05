# Phase 4: Review Posting - Research

**Researched:** 2026-08-05
**Domain:** GitHub Review API, inline comment formatting, error handling
**Confidence:** HIGH

## Summary

Phase 4 posts QA findings as GitHub PR reviews with inline comments. The GitHub Create Review API (`POST /repos/{owner}/{repo}/pulls/{pull_number}/reviews`) accepts a `comments[]` array that bundles all inline comments into a single atomic review with an event of APPROVE, REQUEST_CHANGES, or COMMENT. This is the correct approach per D-01 and D-09 — one API call, one notification, one review entry.

The critical architectural constraint is **atomicity**: if any single comment in the `comments[]` array targets a line outside the diff hunk, GitHub rejects the entire review with HTTP 422. This means Phase 4 must validate every comment's line number against the diff before posting, and must implement the D-10 fallback (consolidated summary comment via `issues.createComment()`) when the atomic review fails. The `line` parameter (not the deprecated `position`) should be used, with `side: "RIGHT"` for additions and context lines in the new file version.

GitHub suggestion syntax (` ```suggestion ` fenced code blocks in comment bodies) enables one-click code application from the PR UI. This is the standard pattern for automated review bots and should be used for D-06 suggestions. Markdown is fully supported in both review bodies and comment bodies, enabling the D-03 summary format and D-08 fallback table.

**Primary recommendation:** Use `octokit.rest.pulls.createReview()` with `line`/`side` comment parameters (not `position`), validate all lines against the diff before posting, and catch 422 errors to fall back to `octokit.rest.issues.createComment()` with the consolidated summary table.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Review creation | API / Backend | — | GitHub API call happens in serverless function |
| Inline comment formatting | API / Backend | — | Comment body construction is pure logic |
| Summary fallback | API / Backend | — | Markdown table generation is pure logic |
| Severity emoji mapping | API / Backend | — | Display logic, no external dependency |
| 422 error handling | API / Backend | — | Error catch + fallback posting |
| Suggestion formatting | API / Backend | — | GitHub-specific markdown syntax |

## Standard Stack

### Core
| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| `@octokit/rest` | ^22.0.1 | GitHub REST API client | Official GitHub client. `pulls.createReview()` with typed params. Handles auth, retries, rate limiting automatically. Already in project. |
| `@octokit/auth-app` | ^8.3.0 | GitHub App authentication | Token caching, JWT generation. Already in project from Phase 1. |

### Supporting
| Library | Version | Purpose | When to Use |
|---------|---------|---------|-------------|
| `zod` | ^3.23+ | Schema validation | Validate review payloads before posting. Already in project. |

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| `pulls.createReview()` | `issues.createComment()` | Loses inline anchoring. Only use as 422 fallback per D-10. |
| `line`/`side` params | `position` param | `position` is deprecated, harder to calculate, more error-prone. |
| Single atomic review | Multiple `createReviewComment()` calls | N notifications instead of 1. No approve/request-changes event. Noise. |

**Installation:** All packages already in `package.json`. No new dependencies needed.

## Package Legitimacy Audit

> No new packages installed. All packages are already in the project from prior phases.

| Package | Registry | Verdict | Disposition |
|---------|----------|---------|-------------|
| `@octokit/rest` | npm | OK | Approved (existing) |
| `@octokit/auth-app` | npm | OK | Approved (existing) |
| `zod` | npm | OK | Approved (existing) |

**Packages removed:** none
**Packages flagged:** none

## Architecture Patterns

### System Architecture Diagram

```
processWebhookBackground
        │
        ▼
   runAIReview()  ──→  ReviewEngineOutput { findings[], summary, verdict }
        │
        ▼
   postReview()  ──→  Build comments[] from findings
        │
        ▼
   octokit.rest.pulls.createReview()
        │
        ├──→ 200 OK  ──→  Review posted with inline comments
        │
        └──→ 422 Error  ──→  Catch → Build summary table
                              │
                              ▼
                    octokit.rest.issues.createComment()
                              │
                              ▼
                    Summary comment posted (fallback)
```

### Recommended Project Structure
```
src/lib/review/
├── poster.ts          # Main entry: postReview() function
├── formatter.ts       # Finding → GitHub comment formatting
├── summary.ts         # Summary body + fallback table generation
└── types.ts           # Review-specific types (if needed)
```

### Pattern 1: Atomic Review with Inline Comments
**What:** Single `pulls.createReview()` call with all findings bundled as comments.
**When to use:** Always — this is the primary posting path per D-01/D-09.
**Example:**
```typescript
// Source: GitHub REST API docs + octokit patterns
await octokit.rest.pulls.createReview({
  owner,
  repo,
  pull_number: prNumber,
  commit_id: headSha,  // Optional — defaults to latest
  event: "REQUEST_CHANGES",  // or "APPROVE"
  body: "REQUEST CHANGES — 3 issues found:\n🔴 P0 in auth.ts:15 — Token not refreshed",
  comments: [
    {
      path: "auth.ts",
      line: 15,  // Line in NEW file version, within diff context
      side: "RIGHT",  // "RIGHT" for additions/context, "LEFT" for deletions
      body: "**🔴 P0 Critical**\n\n`Token not refreshed`\n\nExplanation here.\n\n```suggestion\ntry {\n  await refresh();\n} catch (e) {\n  throw new AuthError(e);\n}\n```",
    },
  ],
});
```

### Pattern 2: Fallback Summary Comment
**What:** On 422 error, post consolidated summary via `issues.createComment()`.
**When to use:** When `pulls.createReview()` returns 422 (any comment invalid).
**Example:**
```typescript
// Source: D-07, D-08, D-10 decisions
try {
  await octokit.rest.pulls.createReview({ /* ... */ });
} catch (error: any) {
  if (error?.status === 422) {
    // D-10: Immediately abort entire review, post summary
    const summaryTable = buildSummaryTable(findings);
    await octokit.rest.issues.createComment({
      owner,
      repo,
      issue_number: prNumber,
      body: `**M31A QA Bot — Consolidated Review**\n\n| Severity | File | Line | Issue | Suggestion |\n|----------|------|------|-------|------------|\n${summaryTable}`,
    });
  } else {
    throw error;  // Re-throw non-422 errors
  }
}
```

### Pattern 3: Comment Body Formatting
**What:** Each inline comment includes severity badge, quoted source, explanation, and optional suggestion.
**When to use:** For every finding in the `comments[]` array per D-04/D-05/D-06.
**Example:**
```typescript
// Source: D-04, D-05, D-06 decisions
function formatCommentBody(finding: Finding): string {
  const emoji = SEVERITY_EMOJI[finding.severity];
  let body = `**${emoji} ${finding.severity}**\n\n`;
  body += `> ${finding.quote}\n\n`;
  body += finding.comment;
  
  if (finding.suggestion) {
    body += `\n\n\`\`\`suggestion\n${finding.suggestion}\n\`\`\``;
  }
  
  return body;
}

const SEVERITY_EMOJI: Record<string, string> = {
  P0: "🔴",
  P1: "🟠",
  P2: "🟡",
  P3: "⚪",
};
```

### Anti-Patterns to Avoid
- **Using `position` parameter:** Deprecated, requires counting diff hunk lines. Use `line`/`side` instead. `[CITED: docs.github.com/rest/pulls/comments]`
- **Posting individual `createReviewComment()` calls:** Creates N separate reviews/notifications. Always use `pulls.createReview()` with `comments[]`. `[CITED: github.com/anthropics/claude-code-action/issues/1049]`
- **Catching 422 and retrying the same request:** The 422 is atomic — all comments rejected. Don't retry; fall back to summary. `[CITED: github.com/JPHutchins/code-review/issues/57]`
- **Commenting on lines outside the diff:** Causes 422. Validate `line` against diff context before posting. `[CITED: docs.github.com/rest/pulls/comments]`

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| GitHub API client | Raw `fetch()` to api.github.com | `@octokit/rest` | Auth, retries, rate limiting, TypeScript types |
| Auth token management | Manual JWT + installation token exchange | `@octokit/auth-app` | Handles caching, refresh, token expiry |
| Diff position calculation | Manual `@@` hunk line counting | `line`/`side` params | `position` is deprecated; `line` is the file line number |
| Markdown escaping | Manual backtick/pipe escaping | Template literals | GitHub renders markdown natively in comment bodies |

**Key insight:** The `position` parameter requires counting lines from `@@` hunk headers — this is the #1 source of 422 errors in automated review bots. The `line` parameter is the actual line number in the new file version, which Phase 3 already provides via the `Finding.line` field. `[CITED: deadends.dev/communication/github-pr-review-comment-position]`

## Common Pitfalls

### Pitfall 1: Atomic Rejection — One Bad Comment Kills All
**What goes wrong:** A single comment targeting a line outside the diff hunk causes GitHub to reject the entire `comments[]` array with HTTP 422. No review is posted, no comments appear.
**Why it happens:** The Create Review API is atomic — it validates all comments before posting any. If one fails validation, all are rejected.
**How to avoid:** Validate every finding's `line` against the diff's valid line numbers before constructing the `comments[]` array. Use the `ValidLinesMap` from Phase 3's `extractValidLines()`. `[CITED: github.com/JPHutchins/code-review/issues/57]`
**Warning signs:** 422 error with message "Line could not be resolved" or "pull_request_review_thread.base".

### Pitfall 2: Using `position` Instead of `line`
**What goes wrong:** Comments appear on wrong lines, or 422 errors with "position is not a valid hunk position".
**Why it happens:** `position` is the 1-based index within the diff hunk, not the file line number. Line 100 in the file might be position 3 in the diff. The `position` parameter is deprecated.
**How to avoid:** Always use `line` (file line number) + `side` ("RIGHT" for new code, "LEFT" for deletions). `[CITED: deadends.dev/communication/github-pr-review-comment-position]`
**Warning signs:** Comments appearing on wrong lines, or 422 errors with position-related messages.

### Pitfall 3: Missing `start_side` for Multi-line Comments
**What goes wrong:** Multi-line range comments fail with 422 and misleading error about `start_line`.
**Why it happens:** GitHub requires `start_side` when `start_line` is provided for multi-line comments. The error message incorrectly blames `start_line`.
**How to avoid:** For single-line comments (which is our use case), don't use `start_line` at all. If multi-line is ever needed, always provide both `start_line` and `start_side`. `[CITED: github.com/PyGithub/PyGithub/pull/3294]`
**Warning signs:** 422 with "pull_request_review_thread.start_line must precede the end line".

### Pitfall 4: GitHub Suggestion Syntax Escaping
**What goes wrong:** Suggestion code blocks don't render correctly when the suggestion contains backticks.
**Why it happens:** Nested backtick fences need different delimiter counts. Three backticks inside a ```suggestion block breaks the outer fence.
**How to avoid:** Use four backticks for the outer suggestion fence: `````suggestion`...`````. Or use tildes: `~~~suggestion`...`~~~`. `[CITED: github.com/github/markup/issues/1687]`
**Warning signs:** Suggestion block appears as literal text instead of a one-click "Apply suggestion" button.

### Pitfall 5: Approve Event Requires No Body
**What goes wrong:** Sending `event: "APPROVE"` with a `body` parameter may cause unexpected behavior or validation issues.
**Why it happens:** GitHub's API is inconsistent — `body` is documented as "required when using REQUEST_CHANGES or COMMENT" but `APPROVE` works with or without body. The safer pattern is to include body for all events.
**How to avoid:** Always include `body` in the review, even for APPROVE. The summary body at the top (per D-02) provides useful context. `[CITED: docs.github.com/rest/pulls/reviews]`
**Warning signs:** Review posted but body is empty or missing.

## Code Examples

### Example 1: Complete Review Posting Flow
```typescript
// Source: GitHub REST API docs + Phase 3 Finding schema
import type { Finding, ReviewEngineOutput } from "../ai/types.js";

const SEVERITY_EMOJI: Record<string, string> = {
  P0: "🔴", P1: "🟠", P2: "🟡", P3: "⚪",
};

export async function postReview(
  octokit: Octokit,
  owner: string,
  repo: string,
  prNumber: number,
  headSha: string,
  output: ReviewEngineOutput,
  validLinesMap: Record<string, number[]>
): Promise<void> {
  // Filter to P0-P2 only (D-05)
  const findings = output.findings.filter(f => f.severity !== "P3");
  
  // Build summary body (D-02, D-03)
  const summaryBody = buildSummaryBody(output.verdict, findings);
  
  // Build inline comments (D-04, D-06)
  const comments = findings
    .filter(f => isValidComment(f, validLinesMap))  // Pre-validate
    .map(f => ({
      path: f.file,
      line: f.line,
      side: "RIGHT" as const,
      body: formatCommentBody(f),
    }));
  
  const event = output.verdict === "APPROVE" ? "APPROVE" : "REQUEST_CHANGES";
  
  try {
    // D-09: Single atomic review
    await octokit.rest.pulls.createReview({
      owner, repo, pull_number: prNumber,
      commit_id: headSha,
      event,
      body: summaryBody,
      comments,
    });
  } catch (error: any) {
    // D-10: 422 → immediate fallback to summary
    if (error?.status === 422) {
      console.warn(`422 on review, falling back to summary: ${error.message}`);
      const summaryTable = buildSummaryTable(findings);
      await octokit.rest.issues.createComment({
        owner, repo, issue_number: prNumber,
        body: `**M31A QA Bot — Consolidated Review**\n\n${summaryTable}`,
      });
    } else {
      throw error;
    }
  }
}
```

### Example 2: Comment Body with Suggestion
```typescript
// Source: D-04, D-05, D-06, GitHub suggestion syntax
function formatCommentBody(finding: Finding): string {
  const emoji = SEVERITY_EMOJI[finding.severity];
  let body = `**${emoji} ${finding.severity}**\n\n`;
  body += `> ${finding.quote}\n\n`;
  body += finding.comment;
  
  if (finding.suggestion) {
    // D-06: Suggestion in fenced code block
    body += `\n\n\`\`\`suggestion\n${finding.suggestion}\n\`\`\``;
  }
  
  return body;
}
```

### Example 3: Summary Table Fallback (D-07, D-08)
```typescript
// Source: D-07, D-08 decisions
function buildSummaryTable(findings: Finding[]): string {
  const header = "| Severity | File | Line | Issue | Suggestion |\n|----------|------|------|-------|------------|";
  const rows = findings.map(f => {
    const emoji = SEVERITY_EMOJI[f.severity];
    const suggestion = f.suggestion || "—";
    return `| ${emoji} ${f.severity} | ${f.file} | ${f.line} | ${f.comment} | ${suggestion} |`;
  });
  return [header, ...rows].join("\n");
}

function buildSummaryBody(verdict: string, findings: Finding[]): string {
  if (findings.length === 0) {
    return "✅ **APPROVE** — No high-confidence issues found";
  }
  
  const header = verdict === "APPROVE"
    ? "✅ **APPROVE**"
    : "🔴 **REQUEST CHANGES**";
  
  const list = findings
    .map(f => `${SEVERITY_EMOJI[f.severity]} ${f.severity} in ${f.file}:${f.line} — ${f.comment}`)
    .join("\n");
  
  return `${header} — ${findings.length} issue(s) found:\n${list}`;
}
```

### Example 4: Valid Line Check
```typescript
// Source: Pitfall 1 — validate before posting
function isValidComment(
  finding: Finding,
  validLinesMap: Record<string, number[]>
): boolean {
  const validLines = validLinesMap[finding.file];
  if (!validLines) return false;
  return validLines.includes(finding.line);
}
```

## Validation Architecture

### Test Framework
| Property | Value |
|----------|-------|
| Framework | vitest ^4.1.10 |
| Config file | vitest.config.ts (inherited from root) |
| Quick run command | `npx vitest run src/__tests__/review-poster.test.ts` |
| Full suite command | `npx vitest run` |

### Phase Requirements → Test Map
| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| REV-01 | Posts inline review comments at exact lines | unit | `npx vitest run src/__tests__/review-poster.test.ts -t "inline"` | ❌ Wave 0 |
| REV-02 | Approves clean PRs (zero issues) | unit | `npx vitest run src/__tests__/review-poster.test.ts -t "approve"` | ❌ Wave 0 |
| REV-03 | Requests changes on PRs with issues | unit | `npx vitest run src/__tests__/review-poster.test.ts -t "request-changes"` | ❌ Wave 0 |
| REV-04 | Falls back to summary comment on 422 | unit | `npx vitest run src/__tests__/review-poster.test.ts -t "422"` | ❌ Wave 0 |
| REV-05 | Never silently drops QA feedback | unit | `npx vitest run src/__tests__/review-poster.test.ts -t "never-drops"` | ❌ Wave 0 |

### Sampling Rate
- **Per task commit:** `npx vitest run src/__tests__/review-poster.test.ts`
- **Per wave merge:** `npx vitest run`
- **Phase gate:** Full suite green before `/gsd-verify-work`

### Wave 0 Gaps
- [ ] `src/__tests__/review-poster.test.ts` — covers REV-01 through REV-05
- [ ] `src/lib/review/poster.ts` — main entry point (to be created)
- [ ] `src/lib/review/formatter.ts` — comment formatting (to be created)
- [ ] `src/lib/review/summary.ts` — summary body + table (to be created)

## Security Domain

### Applicable ASVS Categories

| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | yes | GitHub App auth via `@octokit/auth-app` (Phase 1) |
| V3 Session Management | no | Stateless serverless — no sessions |
| V4 Access Control | yes | GitHub App installation-scoped permissions |
| V5 Input Validation | yes | Zod validation on Finding schema before posting |
| V6 Cryptography | no | No custom crypto — GitHub handles auth |

### Known Threat Patterns for GitHub Review API

| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Comment injection (malicious finding content) | Tampering | Sanitize comment body; escape backticks in suggestions |
| Rate limit abuse (too many reviews) | Denial of Service | Single review per PR; secondary rate limit awareness |
| Token leakage in error messages | Information Disclosure | `stripSecrets()` from Phase 1 applied to all error output |
| Review on wrong commit (force push) | Tampering | Use `commit_id` from webhook payload (head SHA) |

## Sources

### Primary (HIGH confidence)
- [docs.github.com/rest/pulls/reviews] — Create Review API: parameters, events, comments array format
- [docs.github.com/rest/pulls/comments] — Create Review Comment API: line/side/position parameters, 422 causes
- [docs.github.com/rest/using-the-rest-api/rate-limits-for-the-rest-api] — Rate limits: 5K/hr primary, 80/min content creation
- [github.com/anthropics/claude-code-action/issues/1049] — Batching inline comments into single review (real-world validation)
- [github.com/JPHutchins/code-review/issues/57] — Atomic rejection: one invalid comment 422s entire review
- [deadends.dev/communication/github-pr-review-comment-position] — position vs line: 92% fail rate with position

### Secondary (MEDIUM confidence)
- [github.com/PyGithub/PyGithub/pull/3294] — Missing start_side causes misleading 422 error
- [github.com/github/markup/issues/1687] — Suggestion backtick escaping with four backticks
- [brandonwie.dev/posts/github-pr-review-api-inline-comments] — Working examples of line/side params
- [github.com/cli/cli/issues/13358] — 422 errors resolved by using reviews endpoint instead of comments endpoint

### Tertiary (LOW confidence)
- None — all findings verified against official GitHub docs or real-world production usage

## Metadata

**Confidence breakdown:**
- Standard Stack: HIGH — all packages already in project, versions verified
- Architecture: HIGH — patterns validated against GitHub docs and production bot implementations
- Pitfalls: HIGH — each pitfall documented with real 422 error messages and fix rates

**Research date:** 2026-08-05
**Valid until:** 2026-09-05 (stable — GitHub REST API changes infrequently)

---

*Research for: Phase 4 — Review Posting*
*Project: M31A QA Bot*
