# Architecture Research

**Domain:** GitHub AI Code Review Bot (Vercel Serverless)
**Researched:** 2026-08-04
**Confidence:** HIGH

## Standard Architecture

### System Overview

```
┌──────────────────────────────────────────────────────────────────────┐
│                        GitHub Platform                                │
├──────────────────────────────────────────────────────────────────────┤
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────────────────────┐  │
│  │ PR Webhook  │  │ REST API    │  │ PR Review API               │  │
│  │ (POST)      │  │ (fetch diff)│  │ (create review + comments)  │  │
│  └──────┬──────┘  └──────┬──────┘  └──────────────┬──────────────┘  │
└─────────┼────────────────┼────────────────────────┼──────────────────┘
          │                │                        │
          ▼                ▼                        ▼
┌──────────────────────────────────────────────────────────────────────┐
│                     Vercel Serverless Function                        │
├──────────────────────────────────────────────────────────────────────┤
│  ┌─────────────┐  ┌──────────────┐  ┌───────────────┐               │
│  │  Webhook    │  │   GitHub     │  │   AI Review   │               │
│  │  Handler    │──│   Client     │──│   Engine      │               │
│  │  (verify +  │  │   (Octokit)  │  │   (Gemini)    │               │
│  │   route)    │  │              │  │               │               │
│  └─────────────┘  └──────────────┘  └───────────────┘               │
│         │                │                    │                       │
│         ▼                ▼                    ▼                       │
│  ┌─────────────────────────────────────────────────────────────┐    │
│  │                    Diff Processor                            │    │
│  │  (parse → filter → truncate → format for AI)                │    │
│  └─────────────────────────────────────────────────────────────┘    │
│         │                                                            │
│         ▼                                                            │
│  ┌─────────────────────────────────────────────────────────────┐    │
│  │                  Review Poster                               │    │
│  │  (batch comments → create review → fallback to summary)     │    │
│  └─────────────────────────────────────────────────────────────┘    │
└──────────────────────────────────────────────────────────────────────┘
```

### Component Responsibilities

| Component | Responsibility | Typical Implementation |
|-----------|----------------|------------------------|
| **Webhook Handler** | Receives GitHub POST, verifies HMAC signature, routes by event type, extracts PR metadata | Next.js API route (`app/api/webhook/route.ts`) with raw body parsing |
| **GitHub Client** | Authenticates as GitHub App installation, fetches PR diff, posts review comments | `octokit` + `@octokit/auth-app` with `createAppAuth()` |
| **Diff Processor** | Parses unified diff, filters non-source files, truncates to token budget, formats for AI | `parse-diff` npm package + custom filter logic |
| **AI Review Engine** | Sends filtered diff to Gemini with adversarial QA prompt, parses structured JSON response | `@google/generative-ai` SDK with Zod schema validation |
| **Review Poster** | Batches inline comments into a single PR review, falls back to summary on 422 errors | Octokit `pulls.createReview()` with comments array |

## Recommended Project Structure

```
src/
├── api/                          # Vercel serverless functions
│   └── webhook/
│       └── route.ts              # POST handler — the single entry point
├── lib/                          # Core business logic (pure functions, no HTTP)
│   ├── github/
│   │   ├── auth.ts               # GitHub App authentication (createAppAuth)
│   │   ├── client.ts             # Octokit instance factory
│   │   ├── diff.ts               # Fetch PR diff via REST API
│   │   └── review.ts             # Post review (batched inline + fallback)
│   ├── diff/
│   │   ├── parser.ts             # Parse unified diff with parse-diff
│   │   ├── filter.ts             # Exclude lockfiles, images, markdown, generated
│   │   └── tokenizer.ts          # Estimate token count, truncate if needed
│   ├── ai/
│   │   ├── client.ts             # Gemini SDK client initialization
│   │   ├── prompt.ts             # Adversarial QA system prompt
│   │   ├── schema.ts             # Zod schema for structured output
│   │   └── review.ts             # Call Gemini, parse response, validate
│   └── types/
│       ├── webhook.ts            # Webhook payload types
│       ├── review.ts             # Review finding types
│       └── github.ts             # GitHub API response types
├── config/
│   └── constants.ts              # File extension allowlists, token limits, etc.
└── __tests__/                    # Test files (mirrors src/ structure)
```

### Structure Rationale

- **`api/webhook/route.ts`** is thin — it only verifies signature, parses body, and delegates to `lib/`. No business logic in the handler.
- **`lib/`** contains all logic as pure functions. This makes testing trivial — no HTTP mocking needed.
- **Separation of `github/` and `ai/`** keeps GitHub API concerns isolated from AI model concerns. Swapping Gemini for Claude means editing only `lib/ai/`.
- **`diff/`** is its own module because diff processing is the most complex piece — parsing, filtering, token estimation, and formatting are each distinct responsibilities.

## Architectural Patterns

### Pattern 1: HMAC Webhook Verification

**What:** Verify that webhook payloads genuinely come from GitHub using HMAC-SHA256 signatures.
**When to use:** Always, for every webhook endpoint. Non-negotiable security requirement.
**Trade-offs:** Requires raw body access (no JSON parsing before verification).

```typescript
// CRITICAL: Must use raw body, NOT parsed JSON
// GitHub signs the exact bytes; any transformation breaks the signature
import crypto from 'crypto';

function verifyWebhookSignature(
  rawBody: Buffer,
  signatureHeader: string | undefined,
  secret: string
): boolean {
  if (!signatureHeader) return false;

  // GitHub prepends "sha256=" — strip it before comparison
  const receivedSig = signatureHeader.replace(/^sha256=/, '');
  const expectedSig = crypto
    .createHmac('sha256', secret)
    .update(rawBody)
    .digest('hex');

  // ALWAYS use timing-safe comparison to prevent timing attacks
  return crypto.timingSafeEqual(
    Buffer.from(receivedSig, 'hex'),
    Buffer.from(expectedSig, 'hex')
  );
}
```

**Key gotcha:** In Next.js App Router, you must read the raw body before any JSON parsing. Use `request.arrayBuffer()` or `request.text()` to preserve exact bytes.

### Pattern 2: GitHub App Installation Authentication

**What:** Authenticate as a GitHub App installation using JWT → installation access token flow.
**When to use:** Every time you need to call GitHub API on behalf of the app.
**Trade-offs:** Tokens expire after 1 hour; Octokit handles refresh automatically.

```typescript
import { App } from 'octokit';

// Create the App instance (reusable across requests)
const app = new App({
  appId: process.env.GITHUB_APP_ID!,
  privateKey: process.env.GITHUB_PRIVATE_KEY!.replace(/\\n/g, '\n'),
});

// Get an authenticated Octokit for a specific installation
// The installation ID comes from the webhook payload: payload.installation.id
async function getInstallationClient(installationId: number) {
  return app.getInstallationOctokit(installationId);
}
```

**Why `octokit` over raw fetch:** The SDK handles JWT generation, token refresh, rate limiting, and automatic retries. For a serverless function with cold starts, this is critical — you don't want to manually manage token lifecycle.

**Key gotcha:** The private key from GitHub is in PKCS format. The `@octokit/auth-app` library handles this, but if you see `Bad credentials`, check that newlines in the private key env var are properly escaped (`\\n` → `\n`).

### Pattern 3: Diff Filtering Strategy

**What:** Aggressively filter non-source files before sending to AI to reduce token usage by 60-80%.
**When to use:** Always — cost control and quality improvement (less noise = better analysis).
**Trade-offs:** Over-filtering misses real bugs in non-standard files; under-filtering wastes tokens.

```typescript
// File extensions to EXCLUDE (non-source, noise-heavy)
const EXCLUDED_EXTENSIONS = new Set([
  // Lock files (huge, auto-generated, no logic)
  '.lock', '.lockb', '.sum',
  // Binary / generated
  '.png', '.jpg', '.gif', '.svg', '.ico', '.woff', '.woff2', '.ttf', '.eot',
  // Package manager artifacts
  'package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lockb',
  // Documentation (no logic to review)
  '.md', '.mdx', '.txt', '.rst',
  // Config files (low signal, high noise)
  '.eslintrc', '.prettierrc', 'tsconfig.json',
  // Generated / build output
  'dist/', 'build/', '.next/', 'coverage/',
]);

// File extensions to INCLUDE (source code only)
const SOURCE_EXTENSIONS = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs',
  '.py', '.rb', '.go', '.rs', '.java',
  '.sql', '.graphql', '.prisma',
]);

function shouldIncludeFile(filePath: string): boolean {
  const ext = filePath.split('.').pop()?.toLowerCase();
  const basename = filePath.split('/').pop() || '';

  // Explicit exclusion (check basename for lock files without extensions)
  if (EXCLUDED_EXTENSIONS.has(basename)) return false;

  // Extension-based filtering
  if (ext && EXCLUDED_EXTENSIONS.has(`.${ext}`)) return false;
  if (ext && SOURCE_EXTENSIONS.has(`.${ext}`)) return true;

  // Default: exclude unknown file types
  return false;
}
```

### Pattern 4: Token Budget Management

**What:** Estimate token count and truncate diff to stay within AI model context window.
**When to use:** Always — prevents API errors and controls cost.
**Trade-offs:** Truncation loses context; aggressive truncation may miss important files.

```typescript
// Rough token estimation: ~4 chars per token for English code
function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

// Strategy: process files in priority order until budget is hit
function truncateDiffToBudget(
  files: ParsedFile[],
  maxTokens: number = 30_000
): string {
  let tokenCount = 0;
  const includedFiles: string[] = [];

  // Priority: smaller files first (more likely to have focused bugs)
  const sorted = [...files].sort((a, b) => a.additions - b.additions);

  for (const file of sorted) {
    const fileTokens = estimateTokens(file.diff);
    if (tokenCount + fileTokens > maxTokens) break;
    includedFiles.push(file.diff);
    tokenCount += fileTokens;
  }

  return includedFiles.join('\n\n');
}
```

### Pattern 5: Structured AI Output with Gemini

**What:** Use Gemini's native structured output mode to guarantee JSON schema adherence.
**When to use:** Always for programmatic consumption of AI output.
**Trade-offs:** Schema must be simple (Gemini supports subset of JSON Schema); complex unions may not work.

```typescript
import { GoogleGenerativeAI } from '@google/generative-ai';
import { z } from 'zod';

// Define the expected output schema with Zod
const FindingSchema = z.object({
  file: z.string().describe('Relative file path'),
  line: z.number().describe('Line number in the new file'),
  severity: z.enum(['P0', 'P1', 'P2', 'P3']),
  comment: z.string().describe('Clear explanation of the issue'),
  suggestion: z.string().optional().describe('Suggested fix, if applicable'),
});

const ReviewResponseSchema = z.object({
  findings: z.array(FindingSchema),
  summary: z.string().describe('One-line overall assessment'),
  verdict: z.enum(['APPROVE', 'REQUEST_CHANGES']),
});

// Convert Zod schema to JSON Schema for Gemini
import { zodToJsonSchema } from 'zod-to-json-schema';

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY!);

async function reviewCode(diff: string, prompt: string) {
  const model = genAI.getGenerativeModel({
    model: process.env.AI_MODEL || 'gemini-1.5-pro',
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: zodToJsonSchema(ReviewResponseSchema),
    },
  });

  const result = await model.generateContent([
    { text: prompt },
    { text: `\n\nDiff to review:\n\`\`\`diff\n${diff}\n\`\`\`` },
  ]);

  const raw = result.response.text();
  return ReviewResponseSchema.parse(JSON.parse(raw));
}
```

**Key gotcha:** Gemini's structured output supports a *subset* of JSON Schema. Avoid `$ref`, `anyOf` with complex unions, and `additionalProperties`. Keep schemas flat and simple. Test with your specific model version.

### Pattern 6: Batched Review Posting with Fallback

**What:** Post all inline comments in a single PR review (not individually), with fallback to summary comment on 422 errors.
**When to use:** Always — single review = one notification, not N.
**Trade-offs:** GitHub may reject comments on lines outside diff hunks (422); fallback is essential.

```typescript
async function postReview(
  octokit: Octokit,
  owner: string,
  repo: string,
  prNumber: number,
  findings: Finding[],
  commitId: string
) {
  // Map findings to GitHub review comment format
  const comments = findings.map(f => ({
    path: f.file,
    line: f.line,
    side: 'RIGHT' as const,
    body: `**${f.severity}** — ${f.comment}${f.suggestion ? `\n\n> Suggestion: ${f.suggestion}` : ''}`,
  }));

  try {
    // PRIMARY: Create a single review with all inline comments
    await octokit.rest.pulls.createReview({
      owner,
      repo,
      pull_number: prNumber,
      commit_id: commitId,
      event: findings.length > 0 ? 'REQUEST_CHANGES' : 'APPROVE',
      body: `## QA Review\n\n${findings.length} finding(s) identified.`,
      comments,
    });
  } catch (error: any) {
    if (error.status === 422) {
      // FALLBACK: Post as a single summary comment (no inline)
      const summary = findings
        .map(f => `- **${f.file}:${f.line}** (${f.severity}): ${f.comment}`)
        .join('\n');

      await octokit.rest.issues.createComment({
        owner,
        repo,
        issue_number: prNumber,
        body: `## QA Review (inline comments failed)\n\n${summary}`,
      });
    } else {
      throw error;
    }
  }
}
```

**Key gotcha (CRITICAL):** GitHub returns 422 if you try to comment on a line that isn't part of the diff hunk. The AI may correctly identify a bug at line 42, but if line 42 isn't in the diff, GitHub rejects it. The fallback to a summary comment is mandatory — never silently drop findings.

## Data Flow

### Request Flow

```
GitHub sends POST to /api/webhook
    │
    ▼
Webhook Handler
    ├── Verify HMAC signature → reject if invalid (401)
    ├── Parse event type from X-GitHub-Event header
    ├── Filter: only process "pull_request" with action "opened"
    └── Extract: PR number, repo, head SHA, installation ID
    │
    ▼
GitHub Client (authenticated as installation)
    ├── Fetch PR diff via GET /repos/{owner}/{repo}/pulls/{number}
    └── Returns unified diff string
    │
    ▼
Diff Processor
    ├── Parse unified diff → array of file objects
    ├── Filter out non-source files (lockfiles, images, etc.)
    ├── Estimate token count per file
    ├── Sort by priority (smaller files first)
    ├── Truncate to 30K token budget
    └── Format as unified diff string for AI
    │
    ▼
AI Review Engine
    ├── Build system prompt (adversarial QA persona)
    ├── Append filtered diff to prompt
    ├── Call Gemini with structured output schema
    ├── Parse JSON response → validate with Zod
    └── Return: findings[], summary, verdict
    │
    ▼
Review Poster
    ├── Map findings → GitHub review comments
    ├── Try: createReview() with inline comments
    ├── On 422: fallback to single summary comment
    └── Always: return 200 to GitHub (prevent retries)
```

### State Management

**No persistent state.** This is a stateless serverless function:

- Each webhook invocation is independent
- No database needed — GitHub is the source of truth for PR state
- No queue needed — Vercel handles concurrency; review completes before HTTP response
- Auth tokens are regenerated fresh each invocation (Octokit handles caching within the function lifetime)

### Key Data Flows

1. **Webhook → Review:** GitHub POST → verify → fetch diff → filter → AI → post review → 200
2. **Auth flow:** Webhook payload `installation.id` → createAppAuth → installation token → authenticated Octokit
3. **Diff flow:** REST API → unified diff → parse → filter → truncate → format for AI
4. **Review flow:** AI JSON output → validate schema → map to GitHub comments → createReview → fallback on 422

## Scaling Considerations

| Scale | Architecture Adjustments |
|-------|--------------------------|
| 0-100 PRs/month | Current architecture is fine. Single serverless function, no queue, no cache. |
| 100-1K PRs/month | Add response caching for identical diffs. Consider streaming to avoid Vercel timeout. |
| 1K+ PRs/month | Move to queue-based processing (QStash/Vercel Cron). Add rate limiting for GitHub API. |

### Scaling Priorities

1. **First bottleneck:** Vercel function timeout (10s on Hobby, 60s on Pro). If AI + GitHub API calls exceed this, use streaming or background queue.
2. **Second bottleneck:** GitHub API rate limits (5000 requests/hour for authenticated apps). Batch all operations into single API calls.
3. **Third bottleneck:** Gemini API latency. For very large diffs, consider chunking and parallel API calls.

## Anti-Patterns

### Anti-Pattern 1: Parsing JSON Before Signature Verification

**What people do:** Parse `req.body` as JSON, then verify HMAC signature.
**Why it's wrong:** JSON parsing can normalize the payload (reorder keys, change whitespace), breaking the HMAC signature. GitHub signs the *exact bytes*.
**Do this instead:** Read raw body with `request.arrayBuffer()` or `request.text()`, verify signature, THEN parse JSON.

### Anti-Pattern 2: Posting Individual Review Comments

**What people do:** Call `createReviewComment()` once per finding, creating N separate comments.
**Why it's wrong:** Each comment triggers a separate GitHub notification. A PR with 10 findings sends 10 emails. Also, GitHub rate-limits comment creation.
**Do this instead:** Use `createReview()` with a `comments[]` array to batch all inline comments into a single review event.

### Anti-Pattern 3: Using AI Model Directly Without Structured Output

**What people do:** Send prompt to Gemini, parse the free-text response with regex or string splitting.
**Why it's wrong:** LLM output is non-deterministic. The model may wrap JSON in markdown code blocks, add commentary, or produce malformed JSON. Parsing is fragile.
**Do this instead:** Use Gemini's native `response_schema` with Zod validation. If the model can't produce valid JSON, you catch it immediately rather than silently posting wrong comments.

### Anti-Pattern 4: Not Handling 422 Errors on Inline Comments

**What people do:** Try to post inline comments, catch errors, and silently drop them.
**Why it's wrong:** The 422 error means the line isn't in the diff hunk — this is common and expected. The AI correctly identified a bug, but GitHub won't let you comment on that specific line.
**Do this instead:** Fall back to a consolidated summary comment. Never silently lose findings. The PR author should always see the review.

## Integration Points

### External Services

| Service | Integration Pattern | Notes |
|---------|---------------------|-------|
| **GitHub REST API** | Octokit with `@octokit/auth-app` | Installation tokens expire in 1 hour; Octokit handles refresh |
| **GitHub Webhooks** | Raw POST to `/api/webhook` | Must verify HMAC-SHA256 signature; respond within 10s |
| **Gemini API** | `@google/generative-ai` SDK | Use `response_schema` for structured output; 2M token window |
| **Vercel** | Serverless Functions | No persistent process; function timeout applies |

### Internal Boundaries

| Boundary | Communication | Notes |
|----------|---------------|-------|
| `api/webhook` → `lib/*` | Direct function calls | Handler is thin; delegates immediately |
| `lib/github/*` → `lib/diff/*` | Data passing (diff string) | GitHub client returns raw diff; diff processor handles parsing |
| `lib/diff/*` → `lib/ai/*` | Data passing (formatted text) | Diff processor outputs AI-ready text |
| `lib/ai/*` → `lib/github/*` | Data passing (findings[]) | AI returns structured findings; review poster maps to GitHub format |

## Build Order Implications

Based on the data flow, the recommended build order is:

1. **GitHub Auth** (`lib/github/auth.ts`) — foundation for everything; test with real GitHub App credentials
2. **Webhook Handler** (`api/webhook/route.ts`) — verify signature, parse body; can test with curl
3. **Diff Processor** (`lib/diff/parser.ts`, `filter.ts`) — independent of GitHub auth; can test with fixture diffs
4. **AI Client** (`lib/ai/client.ts`, `prompt.ts`, `schema.ts`) — independent of GitHub; can test with mock diffs
5. **Review Poster** (`lib/github/review.ts`) — depends on auth + AI output; test with real GitHub API
6. **Integration** — wire everything together in webhook handler

**Why this order:** Steps 1-4 can be developed and tested independently. Step 5 requires a real GitHub repo. Step 6 is integration. This minimizes blocked dependencies.

## Sources

- GitHub Docs: [Validating webhook deliveries](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries)
- GitHub Docs: [Authenticating as a GitHub App installation](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/authenticating-as-a-github-app-installation)
- GitHub Docs: [REST API for pull request reviews](https://docs.github.com/en/rest/pulls/reviews)
- GitHub Docs: [REST API for pull request review comments](https://docs.github.com/en/rest/pulls/comments)
- Octokit: [`@octokit/auth-app`](https://github.com/octokit/auth-app.js)
- Octokit: [`octokit`](https://github.com/octokit/octokit.js)
- Google AI: [Structured outputs](https://ai.google.dev/gemini-api/docs/structured-output)
- Google AI: [`@google/generative-ai`](https://ai.google.dev/gemini-api/docs/structured-output)
- Vercel: [Configuring Maximum Duration](https://vercel.com/docs/functions/configuring-functions/duration)
- `parse-diff`: [Unified diff parser](https://github.com/sergeyt/parse-diff)
- Community: [GitHub PR Review API Inline Comments](https://brandonwie.dev/posts/github-pr-review-api-inline-comments)
- Community: [Claude Code Action — batching inline comments](https://github.com/anthropics/claude-code-action/issues/1049)

---
*Architecture research for: GitHub AI Code Review Bot*
*Researched: 2026-08-04*
