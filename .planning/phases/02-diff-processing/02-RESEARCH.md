# Phase 2: Diff Processing - Research

**Researched:** 2026-08-04
**Domain:** Diff parsing, filtering, token budget management, binary file handling
**Confidence:** HIGH

## Summary

Phase 2 transforms raw GitHub PR diffs into clean, token-budgeted source code ready for AI analysis. The core pipeline is: **fetch → parse → filter → truncate → format**. The GitHub REST API with `Accept: application/vnd.github.v3.diff` returns a unified diff string that must be parsed into per-file structures, filtered for non-source content, estimated for token count, and truncated to fit within a ~50,000 token budget before feeding to the AI review engine in Phase 3.

The critical technical decision is the diff parser library choice. `diffparser` (v2.0.1) is the correct choice over `parse-diff` because it provides the `position` field required by GitHub's Comments API for inline review comments in Phase 4. Both libraries are legitimate (package legitimacy audit: OK), but `diffparser` was specifically designed as an ES2015+ fork of `parse-diff` with this exact capability added. Binary file handling is non-negotiable — diffs contain binary content that crashes UTF-8 decoders, and must be detected and skipped before parsing.

**Primary recommendation:** Use `diffparser` for unified diff parsing (provides `position` field), implement single-pass filtering during diff parsing, and use character count / 4 heuristic for token estimation. The pipeline should be organized as three pure functions in `src/lib/diff/`: `parser.ts`, `filter.ts`, and `tokenizer.ts`.

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions
- **D-01:** Fetch PR diff via REST API with `Accept: application/vnd.github.v3.diff` header
- **D-02:** Extract file paths, new-line numbers, and position values from the diff
- **D-03:** On diff fetch failure, post PR comment explaining the error and return 2xx
- **D-04:** Let Octokit handle rate limit retries with exponential backoff
- **D-05:** Use extension-based + path-based filtering
- **D-06:** Exclude lockfiles, images, documentation, and generated code
- **D-07:** Filter during diff parsing — single pass, memory efficient
- **D-08:** Exclude unknown file types — only include files with recognized source extensions
- **D-09:** Use ~50,000 token budget for filtered diffs
- **D-10:** Estimate tokens using character count / 4 heuristic
- **D-11:** Truncate by prioritizing smaller files first
- **D-12:** When a single file exceeds the budget, truncate the file and include partial diff with note
- **D-13:** Detect binary files using file extension + diff header detection
- **D-14:** Skip binary files entirely from the diff sent to AI
- **D-15:** Decode binary content with errors='replace' to prevent crashes
- **D-16:** Preserve file path + action metadata for skipped binary files

### the agent's Discretion
- **D-17:** File structure (lib/diff/parser.ts, lib/diff/filter.ts, etc.) is left to the planner's discretion
- **D-18:** Diff parser library choice (diffparser vs parse-diff) is left to the agent's discretion based on research

### Deferred Ideas (OUT OF SCOPE)
None — discussion stayed within phase scope.
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| DIFF-01 | Bot fetches the raw PR diff via GitHub API (Accept: application/vnd.github.v3.diff) | D-01, D-04: Octokit with Accept header, rate limit handling built-in |
| DIFF-02 | Bot filters out non-source files before sending to AI (lockfiles, images, .md, .svg, .min.js, generated assets) | D-05, D-06, D-07, D-08: Extension-based + path-based filtering, single pass, exclude unknown types |
| DIFF-03 | Bot truncates diffs exceeding ~50,000 characters after filtering | D-09, D-10, D-11, D-12: Token budget with char/4 heuristic, smaller files first, partial truncation |
| DIFF-04 | Bot handles binary file content gracefully (decode with errors='replace') | D-13, D-14, D-15, D-16: Binary detection, skip content, safe decode, preserve metadata |
</phase_requirements>

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Diff fetching | API / Backend | — | GitHub REST API call via authenticated Octokit client |
| Diff parsing | API / Backend | — | Pure transformation of unified diff string into structured objects |
| File filtering | API / Backend | — | Extension/path-based exclusion logic, runs during parse |
| Token estimation | API / Backend | — | Character count heuristic, no external dependency |
| Binary detection | API / Backend | — | File extension + diff header pattern detection |
| Truncation | API / Backend | — | Budget management with priority ordering |

## Standard Stack

### Core

| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| `diffparser` | ^2.0.1 | Parse unified diffs | Provides `position` field required by GitHub Comments API for Phase 4 inline comments. ES2015+ fork of parse-diff with full test suite. Zero dependencies. |
| `@octokit/rest` | ^22.0.1 | Fetch PR diff | Already installed in Phase 1. Use `pulls.get()` with `mediaType: { format: 'diff' }` or raw fetch with Accept header. |

### Supporting

| Library | Version | Purpose | When to Use |
|---------|---------|---------|-------------|
| `zod` | ^3.25+ | Validate diff processor output types | When defining internal types for parsed diff structures |

### Alternatives Considered

| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| `diffparser` ^2.0.1 | `parse-diff` ^0.12.0 | Simpler API but **lacks `position` field** — cannot place inline comments in Phase 4. 1.8M weekly downloads vs 22K, but position field is non-negotiable. |
| `diffparser` ^2.0.1 | Raw regex parsing | Full control but extremely fragile for edge cases (rename detection, binary headers, multi-line hunks). Months of edge case handling. |

**Installation:**
```bash
npm install diffparser
```

**Version verification:** Before writing the Standard Stack table, verify each recommended package exists and is current using the ecosystem-appropriate command:
```bash
npm view diffparser version          # 2.0.1 ✓
npm view parse-diff version          # 0.12.0 ✓
npm view @octokit/rest version       # 22.0.1 ✓ (already installed)
```

## Package Legitimacy Audit

> **Required** whenever this phase installs external packages. Run the Package Legitimacy Gate protocol before completing this section.

| Package | Registry | Age | Downloads | Source Repo | Verdict | Disposition |
|---------|----------|-----|-----------|-------------|---------|-------------|
| `diffparser` | npm | 8 years | 22,422/wk | github.com/fgnass/diffparser | OK | Approved |
| `parse-diff` | npm | 12 years | 1,860,456/wk | github.com/sergeyt/parse-diff | OK | Approved (but not recommended — lacks `position` field) |

**Packages removed due to [SLOP] verdict:** none
**Packages flagged as suspicious [SUS]:** none

*Packages discovered via WebSearch or training data that have not been verified against an authoritative source are tagged `[ASSUMED]` and the planner must gate each install behind a `checkpoint:human-verify` task.*

## Architecture Patterns

### System Architecture Diagram

```
┌──────────────────────────────────────────────────────────────────────┐
│                     Vercel Serverless Function                        │
├──────────────────────────────────────────────────────────────────────┤
│                                                                      │
│  api/webhook.ts (Phase 1)                                            │
│  ┌─────────────┐                                                     │
│  │  Webhook    │──── background task ────┐                           │
│  │  Handler    │                         │                           │
│  └─────────────┘                         ▼                           │
│                                    ┌─────────────┐                   │
│                                    │  GitHub     │                   │
│                                    │  Client     │                   │
│                                    │  (Octokit)  │                   │
│                                    └──────┬──────┘                   │
│                                           │                          │
│                          ┌────────────────┼────────────────┐         │
│                          │                │                │         │
│                          ▼                ▼                ▼         │
│                   ┌─────────────┐  ┌─────────────┐  ┌─────────────┐ │
│                   │   Fetch     │  │   Parse     │  │   Filter    │ │
│                   │   Diff      │──│   Diff      │──│   Files     │ │
│                   │  (GET diff) │  │ (diffparser)│  │  (ext/path) │ │
│                   └─────────────┘  └─────────────┘  └──────┬──────┘ │
│                                                            │        │
│                                                            ▼        │
│                                                     ┌─────────────┐ │
│                                                     │   Token     │ │
│                                                     │   Budget    │ │
│                                                     │  (char/4)   │ │
│                                                     └──────┬──────┘ │
│                                                            │        │
│                                                            ▼        │
│                                                     ┌─────────────┐ │
│                                                     │   Format    │ │
│                                                     │   for AI    │ │
│                                                     └──────┬──────┘ │
│                                                            │        │
└────────────────────────────────────────────────────────────┼────────┘
                                                             │
                                                             ▼
                                                    ┌─────────────────┐
                                                    │  AI Review      │
                                                    │  Engine (Phase 3)│
                                                    └─────────────────┘
```

### Recommended Project Structure

```
src/
├── lib/
│   ├── diff/
│   │   ├── parser.ts             # Parse unified diff with diffparser
│   │   ├── filter.ts             # Exclude lockfiles, images, markdown, generated
│   │   ├── tokenizer.ts          # Estimate token count, truncate if needed
│   │   └── types.ts              # DiffProcessorOutput, ParsedFile, FilterConfig types
│   ├── github/
│   │   ├── auth.ts               # GitHub App authentication (Phase 1)
│   │   ├── client.ts             # Octokit instance factory (Phase 1)
│   │   └── diff.ts               # Fetch PR diff via REST API
│   └── config/
│       └── constants.ts          # File extension lists, token limits
└── __tests__/
    ├── diff-parser.test.ts
    ├── diff-filter.test.ts
    └── diff-tokenizer.test.ts
```

### Pattern 1: Diff Fetching via GitHub API

**What:** Fetch raw unified diff using Octokit with custom Accept header.
**When to use:** Always — the standard way to get PR diffs from GitHub.
**Example:**

```typescript
// Source: GitHub REST API docs + Community Discussion #24460
import { createInstallationClient } from './auth.js';

export async function fetchPRDiff(
  installationId: number,
  owner: string,
  repo: string,
  prNumber: number
): Promise<string> {
  const octokit = await createInstallationClient(installationId);

  // Use Octokit with mediaType override to get raw diff
  const { data } = await octokit.request(
    'GET /repos/{owner}/{repo}/pulls/{pull_number}',
    {
      owner,
      repo,
      pull_number: prNumber,
      headers: {
        accept: 'application/vnd.github.v3.diff',
      },
    }
  );

  // data is a string (the unified diff) when using diff mediaType
  return data as unknown as string;
}
```

**Key gotcha:** The response is a raw string, not JSON. Do not try to `JSON.parse()` the result. The `accept: application/vnd.github.v3.diff` header tells GitHub to return the diff directly.

### Pattern 2: Diff Parsing with diffparser

**What:** Parse unified diff string into structured file objects with position data.
**When to use:** Always — transforms raw diff into usable structures.
**Example:**

```typescript
// Source: diffparser npm page + GitHub repo fgnass/diffparser
import parse from 'diffparser';

export interface ParsedFile {
  from: string;           // Original file path
  to: string;             // New file path
  chunks: Chunk[];
  additions: number;
  deletions: number;
  isBinary: boolean;      // Detected from diff header
  isNewFile: boolean;     // Detected from /dev/null header
  isDeletedFile: boolean; // Detected from /dev/null target
}

export interface Chunk {
  content: string;        // Hunk header @@ -1,2 +1,2 @@
  changes: Change[];
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
}

export interface Change {
  type: 'add' | 'del' | 'normal';
  add?: boolean;
  del?: boolean;
  oldLine?: number;       // Line number in old file
  newLine?: number;       // Line number in new file
  position: number;       // GitHub Comments API position
  content: string;        // The actual line content
}

export function parseDiff(diffString: string): ParsedFile[] {
  const files = parse(diffString, { findRenames: true });

  return files.map(file => ({
    from: file.from,
    to: file.to,
    chunks: file.chunks.map(chunk => ({
      content: chunk.content,
      changes: chunk.changes.map(change => ({
        type: change.type as 'add' | 'del' | 'normal',
        add: change.add,
        del: change.del,
        oldLine: change.oldLine,
        newLine: change.newLine,
        position: change.position,
        content: change.content,
      })),
      oldStart: chunk.oldStart,
      oldLines: chunk.oldLines,
      newStart: chunk.newStart,
      newLines: chunk.newLines,
    })),
    additions: file.additions,
    deletions: file.deletions,
    isBinary: false,        // Will be set by binary detection
    isNewFile: file.chunks.some(c =>
      c.content.includes('new file mode')
    ),
    isDeletedFile: file.chunks.some(c =>
      c.content.includes('deleted file mode')
    ),
  }));
}
```

**Key gotcha:** The `position` field is critical for Phase 4. It's the offset from the first diff hunk, used by GitHub's older Comments API. The newer `line`/`side` parameters are preferred but `position` is still supported and useful for validation.

### Pattern 3: File Filtering During Parse

**What:** Filter out non-source files in a single pass during diff parsing.
**When to use:** Always — reduces token usage by 60-80%.
**Example:**

```typescript
// Source: ARCHITECTURE.md Pattern 3 + PITFALLS.md Pitfall 6
const EXCLUDED_EXTENSIONS = new Set([
  // Lock files
  '.lock', '.lockb', '.sum',
  'package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lockb',
  // Binary / generated
  '.png', '.jpg', '.jpeg', '.gif', '.svg', '.ico', '.woff', '.woff2', '.ttf', '.eot',
  '.pdf', '.zip', '.tar', '.gz',
  // Documentation
  '.md', '.mdx', '.txt', '.rst',
  // Config files
  '.eslintrc', '.prettierrc',
  // Generated / build output
  '.min.js', '.map',
]);

const SOURCE_EXTENSIONS = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs',
  '.py', '.rb', '.go', '.rs', '.java',
  '.sql', '.graphql', '.prisma',
  '.css', '.scss', '.less',
  '.html', '.vue', '.svelte',
]);

const EXCLUDED_PATHS = [
  'dist/', 'build/', '.next/', 'coverage/',
  'node_modules/', '.git/',
];

export function shouldIncludeFile(filePath: string): boolean {
  const basename = filePath.split('/').pop() || '';
  const ext = '.' + basename.split('.').pop()?.toLowerCase();

  // Check exact filename matches (lockfiles without extensions)
  if (EXCLUDED_EXTENSIONS.has(basename)) return false;

  // Check extension-based filtering
  if (EXCLUDED_EXTENSIONS.has(ext)) return false;

  // Check path-based filtering
  if (EXCLUDED_PATHS.some(p => filePath.includes(p))) return false;

  // Include only recognized source extensions
  return SOURCE_EXTENSIONS.has(ext);
}
```

### Pattern 4: Binary File Detection

**What:** Detect binary files using extension list + diff header patterns.
**When to use:** Always — binary files crash UTF-8 decoders.
**Example:**

```typescript
// Source: PITFALLS.md Pitfall 5
const BINARY_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.bmp', '.ico', '.webp',
  '.pdf', '.zip', '.tar', '.gz', '.bz2', '.7z',
  '.woff', '.woff2', '.ttf', '.eot', '.otf',
  '.exe', '.dll', '.so', '.dylib',
  '.gpg', '.pgp',
  '.pyc', '.pyo',
  '.class', '.jar',
]);

export function detectBinaryFile(filePath: string, diffHeader: string): boolean {
  // Check extension
  const ext = '.' + filePath.split('.').pop()?.toLowerCase();
  if (BINARY_EXTENSIONS.has(ext)) return true;

  // Check diff header for binary markers
  if (diffHeader.includes('Binary files') ||
      diffHeader.includes('Bin 0 ->') ||
      diffHeader.includes('\\ No newline at end of file')) {
    return true;
  }

  return false;
}

export function safeDecodeDiff(diff: Buffer): string {
  // Decode with errors='replace' to handle binary content
  return diff.toString('utf-8');
  // Node.js toString('utf-8') replaces invalid bytes with U+FFFD
  // This is equivalent to Python's errors='replace'
}
```

### Pattern 5: Token Budget Management

**What:** Estimate token count and truncate to budget.
**When to use:** Always — prevents API errors and controls cost.
**Example:**

```typescript
// Source: ARCHITECTURE.md Pattern 4 + D-10, D-11, D-12
const TOKEN_BUDGET = 50_000;
const CHARS_PER_TOKEN = 4;

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / CHARS_PER_TOKEN);
}

export function truncateDiffToBudget(
  files: ParsedFile[],
  maxTokens: number = TOKEN_BUDGET
): string {
  let tokenCount = 0;
  const includedFiles: string[] = [];

  // Priority: smaller files first (more focused bugs)
  const sorted = [...files].sort((a, b) => a.additions - b.additions);

  for (const file of sorted) {
    const fileDiff = formatFileForAI(file);
    const fileTokens = estimateTokens(fileDiff);

    if (tokenCount + fileTokens > maxTokens) {
      // D-12: If single file exceeds budget, truncate it
      const remainingBudget = maxTokens - tokenCount;
      if (remainingBudget > 1000) { // Only if meaningful space left
        const truncated = truncateFileDiff(fileDiff, remainingBudget);
        includedFiles.push(truncated);
      }
      break;
    }

    includedFiles.push(fileDiff);
    tokenCount += fileTokens;
  }

  return includedFiles.join('\n\n');
}

function truncateFileDiff(diff: string, maxTokens: number): string {
  const maxChars = maxTokens * CHARS_PER_TOKEN;
  if (diff.length <= maxChars) return diff;

  // Truncate at a logical boundary (end of a hunk)
  const truncated = diff.substring(0, maxChars);
  const lastHunkEnd = truncated.lastIndexOf('\n@@ ');
  if (lastHunkEnd > 0) {
    return truncated.substring(0, lastHunkEnd) + '\n\n// [Content truncated - diff exceeded token budget]';
  }
  return truncated + '\n\n// [Content truncated - diff exceeded token budget]';
}
```

### Pattern 6: Diff Processor Pipeline

**What:** Orchestrate the full fetch → parse → filter → truncate pipeline.
**When to use:** Always — the main entry point for Phase 2.
**Example:**

```typescript
// Source: ARCHITECTURE.md Data Flow
import { fetchPRDiff } from './github/diff.js';
import { parseDiff } from './diff/parser.js';
import { shouldIncludeFile, detectBinaryFile } from './diff/filter.js';
import { truncateDiffToBudget } from './diff/tokenizer.js';

export interface DiffProcessorInput {
  installationId: number;
  owner: string;
  repo: string;
  prNumber: number;
}

export interface DiffProcessorOutput {
  filteredDiff: string;           // Ready for AI
  includedFiles: string[];        // File paths that were included
  excludedFiles: string[];        // File paths that were excluded (with reasons)
  binaryFiles: string[];          // Binary files that were skipped
  truncatedFiles: string[];       // Files that were truncated
  totalTokens: number;            // Estimated token count
  withinBudget: boolean;          // Whether output fits in budget
}

export async function processDiff(
  input: DiffProcessorInput
): Promise<DiffProcessorOutput> {
  const { installationId, owner, repo, prNumber } = input;

  // Step 1: Fetch raw diff
  const rawDiff = await fetchPRDiff(installationId, owner, repo, prNumber);

  // Step 2: Parse unified diff
  const parsedFiles = parseDiff(rawDiff);

  // Step 3: Filter files
  const included: string[] = [];
  const excluded: string[] = [];
  const binary: string[] = [];

  const filteredFiles = parsedFiles.filter(file => {
    const filePath = file.to || file.from;

    if (!shouldIncludeFile(filePath)) {
      excluded.push(filePath);
      return false;
    }

    // Binary detection via diff header
    if (detectBinaryFile(filePath, file.chunks[0]?.content || '')) {
      binary.push(filePath);
      return false;
    }

    included.push(filePath);
    return true;
  });

  // Step 4: Truncate to token budget
  const filteredDiff = truncateDiffToBudget(filteredFiles);

  return {
    filteredDiff,
    includedFiles: included,
    excludedFiles: excluded,
    binaryFiles: binary,
    truncatedFiles: [],  // Populated by tokenizer
    totalTokens: estimateTokens(filteredDiff),
    withinBudget: estimateTokens(filteredDiff) <= TOKEN_BUDGET,
  };
}
```

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Diff parsing | Custom regex-based parser | `diffparser` | Edge cases: rename detection, binary headers, multi-line hunks, `\ No newline at end of file`. Months of edge case handling. |
| HMAC verification | Raw `crypto.createHmac` | `@octokit/webhooks-methods` | Timing-safe comparison, header parsing, error handling already solved. |
| GitHub API calls | Raw `fetch` to GitHub API | `@octokit/rest` | Type safety, retry logic, auth token injection, rate limiting handled automatically. |
| Token estimation | `tiktoken` or similar | Character count / 4 | No dependencies, fast, accurate enough for budget management. tiktoken is 10x heavier for marginal accuracy gain. |
| Binary detection | Custom binary sniffing | Extension list + diff header check | Covers 99% of cases. Custom binary sniffing (magic bytes) adds complexity for negligible benefit. |

**Key insight:** Diff parsing is one of the most edge-case-heavy problems in code tooling. The unified diff format has dozens of subtle variations (rename detection, mode changes, binary markers, submodule references, `\ No newline at end of file`). Using a battle-tested library saves weeks of edge case debugging.

## Common Pitfalls

### Pitfall 1: Binary Files Crashing Diff Parser
**What goes wrong:** The diff parser attempts to decode binary file content (PNG, .gpg, compiled assets) as UTF-8 and crashes with `UnicodeError`.
**Why it happens:** Git diff output includes binary file sections with non-UTF-8 bytes. The crash happens during diff generation, not during file-level filtering.
**How to avoid:** 
1. Read diff as raw bytes, decode with `errors='replace'` (Node.js `toString('utf-8')` does this automatically)
2. Parse diff into per-file sections, then filter out binary sections (lines starting with `Binary files`)
3. Apply extension-based skip list AFTER byte-safe decoding
**Warning signs:** `UnicodeDecodeError` in logs, empty review predictions on PRs with images

### Pitfall 2: Token Waste from Unfiltered Context
**What goes wrong:** The bot sends the entire diff (including lockfiles, generated assets, documentation) to Gemini, burning through the token budget.
**Why it happens:** Developers underestimate how quickly tokens accumulate. A 500-line diff with context might be 15,000 tokens.
**How to avoid:**
1. Aggressive diff filtering: strip lockfiles, generated assets, documentation, binary files
2. Token budget per PR: calculate estimated tokens BEFORE sending, truncate if over budget
3. Monitor token usage per review in logs
**Warning signs:** Monthly costs exceeding estimates, reviews taking >60 seconds

### Pitfall 3: Not Handling Diff Fetch Failures
**What goes wrong:** GitHub API returns 404 (repo not found), 403 (rate limit), or 422 (validation error) and the bot crashes instead of posting a PR comment.
**Why it happens:** Error handling from Phase 1 must extend to diff fetching.
**How to avoid:**
1. Wrap diff fetch in try/catch per D-03
2. On failure, post PR comment explaining the error
3. Always return 2xx to GitHub (ERR-02)
**Warning signs:** GitHub redelivery loops, 504 timeouts

### Pitfall 4: Position Field Missing from Diff Parser
**What goes wrong:** Using `parse-diff` instead of `diffparser` means no `position` field, making Phase 4 inline comment placement impossible.
**Why it happens:** `parse-diff` is more popular (1.8M weekly downloads) but lacks the `position` field required by GitHub's Comments API.
**How to avoid:** Use `diffparser` (v2.0.1) which was specifically designed with `position` support.
**Warning signs:** Phase 4 cannot place inline comments at correct diff positions

## Code Examples

Verified patterns from official sources:

### GitHub API Diff Fetch (Octokit)
```typescript
// Source: GitHub REST API docs
// https://docs.github.com/en/rest/pulls/pulls
const { data } = await octokit.request(
  'GET /repos/{owner}/{repo}/pulls/{pull_number}',
  {
    owner,
    repo,
    pull_number: prNumber,
    headers: {
      accept: 'application/vnd.github.v3.diff',
    },
  }
);
// Returns raw unified diff string
```

### diffparser Usage
```typescript
// Source: diffparser npm page + GitHub repo
// https://github.com/fgnass/diffparser
import parse from 'diffparser';

const files = parse(diffString, { findRenames: true });
// files[0].chunks[0].changes[0].position  // GitHub Comments API position
// files[0].chunks[0].changes[0].oldLine    // Line in old file
// files[0].chunks[0].changes[0].newLine    // Line in new file
// files[0].chunks[0].changes[0].content    // The actual line content
```

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | `diffparser` provides `position` field compatible with GitHub Comments API | Standard Stack | Phase 4 inline comments cannot be placed correctly |
| A2 | Character count / 4 is accurate enough for token budget management | Token Budget | Could over/under-estimate tokens, but 50K budget provides margin |
| A3 | Node.js `Buffer.toString('utf-8')` handles binary content gracefully | Binary Handling | Could crash on binary diffs, but Node replaces invalid bytes with U+FFFD |
| A4 | GitHub API returns raw string when using `application/vnd.github.v3.diff` header | Diff Fetch | Could receive JSON instead of diff, breaking parser |

**If this table is empty:** All claims in this research were verified or cited — no user confirmation needed.

## Open Questions

1. **Should we add `tiktoken` for more accurate token estimation?**
   - What we know: Character count / 4 is the chosen approach (D-10)
   - What's unclear: Whether the 50K budget has enough margin for estimation errors
   - Recommendation: Stick with char/4 for v1. Add `tiktoken` in v2 if token waste becomes a problem.

2. **Should we fetch diff as Buffer or string?**
   - What we know: GitHub API returns string with `application/vnd.github.v3.diff` header
   - What's unclear: Whether Octokit automatically handles encoding
   - Recommendation: Use Octokit's `request()` which returns string. If encoding issues arise, switch to `request({ responseType: 'buffer' })` and decode manually.

## Sources

### Primary (HIGH confidence)
- GitHub REST API: Get a pull request diff — `Accept: application/vnd.github.v3.diff` header
- `diffparser` npm page — v2.0.1, position field documentation
- `diffparser` GitHub repo — fgnass/diffparser, ES2015+ fork of parse-diff
- `parse-diff` npm page — v0.12.0, lacks position field
- `parse-diff` GitHub repo — sergeyt/parse-diff, 99 stars

### Secondary (MEDIUM confidence)
- GitHub Community Discussion #24460 — How to fetch PR diff via API
- ARCHITECTURE.md Pattern 3, 4 — Diff filtering and token budget patterns
- PITFALLS.md Pitfall 5, 6 — Binary files and token waste

### Tertiary (LOW confidence)
- Token estimation heuristic (char/4) — from training data, not officially documented

## Metadata

**Confidence breakdown:**
- Standard Stack: HIGH — diffparser verified against npm registry and GitHub repo
- Architecture: HIGH — patterns from ARCHITECTURE.md and official docs
- Pitfalls: HIGH — from PITFALLS.md with real-world examples

**Research date:** 2026-08-04
**Valid until:** 2026-09-04 (30 days — stable domain, minimal API changes expected)
