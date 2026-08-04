# Phase 2: Diff Processing - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-08-04
**Phase:** 02-diff-processing
**Areas discussed:** Diff fetching strategy, File filtering approach, Token budget management, Binary file handling

---

## Diff fetching strategy

| Option | Description | Selected |
|--------|-------------|----------|
| REST API with Accept: application/vnd.github.v3.diff | Simple GET /repos/{owner}/{repo}/pulls/{number} with diff header. Returns raw unified diff. Minimal parsing needed. | ✓ |
| REST API with files endpoint | GET /repos/{owner}/{repo}/pulls/{number}/files returns structured JSON with patch field per file. More metadata but requires reassembly. | |
| You decide | Leave to planner's discretion based on research | |

**User's choice:** REST API with Accept: application/vnd.github.v3.diff (Recommended)
**Notes:** User chose the recommended option for simplicity.

### Metadata extraction

| Option | Description | Selected |
|--------|-------------|----------|
| File paths + line numbers + position values | Extract file paths, new-line numbers, and position values for GitHub Comments API. Essential for inline comment placement in Phase 4. | ✓ |
| File paths + line numbers only | Simpler extraction. Position values can be computed later if needed. | |
| You decide | Leave to planner's discretion | |

**User's choice:** File paths + line numbers + position values (Recommended)
**Notes:** User chose the recommended option for Phase 4 integration.

### Error handling

| Option | Description | Selected |
|--------|-------------|----------|
| Post PR comment + return 2xx | If diff fetch fails (404, rate limit, etc.), post a PR comment explaining the error and return 2xx to GitHub. Consistent with Phase 1 error handling contract. | ✓ |
| Return 2xx silently | Log error but don't post PR comment. Avoids noise for transient failures. | |
| You decide | Leave to planner's discretion | |

**User's choice:** Post PR comment + return 2xx (Recommended)
**Notes:** User chose consistency with Phase 1 error handling contract.

### Rate limiting

| Option | Description | Selected |
|--------|-------------|----------|
| Let Octokit handle retries | Octokit has built-in retry logic with exponential backoff. Simple, well-tested, handles most cases. | ✓ |
| Implement custom retry logic | More control over retry behavior, but more code to maintain. | |
| You decide | Leave to planner's discretion | |

**User's choice:** Let Octokit handle retries (Recommended)
**Notes:** User chose simplicity and well-tested behavior.

---

## File filtering approach

| Option | Description | Selected |
|--------|-------------|----------|
| Extension-based + path-based | Exclude by file extension (.lock, .png, .md) AND by path patterns (dist/, build/, node_modules/). Covers 95% of cases with minimal complexity. | ✓ |
| Extension-based only | Simpler but misses path-based exclusions like dist/ or generated folders. | |
| Content-based detection | Analyze file content to detect binary/generated files. More accurate but complex and slow. | |
| You decide | Leave to planner's discretion | |

**User's choice:** Extension-based + path-based (Recommended)
**Notes:** User chose the recommended option for coverage and simplicity.

### Excluded types

| Option | Description | Selected |
|--------|-------------|----------|
| Lockfiles + images + docs + generated | package-lock.json, yarn.lock, .png, .jpg, .md, .min.js, dist/, build/. Standard set from PITFALLS.md. | ✓ |
| Lockfiles + images only | Minimal filtering. Keeps docs and generated code for context. | |
| Custom list | Specify your own exclusion list | |

**User's choice:** Lockfiles + images + docs + generated (Recommended)
**Notes:** User chose the standard set from PITFALLS.md.

### Implementation

| Option | Description | Selected |
|--------|-------------|----------|
| Filter during diff parsing | Parse unified diff, filter files as you iterate. Single pass, memory efficient. Skip entire files before processing their hunks. | ✓ |
| Filter after full parse | Parse all files first, then filter. Simpler code but processes files you'll discard. | |
| You decide | Leave to planner's discretion | |

**User's choice:** Filter during diff parsing (Recommended)
**Notes:** User chose efficiency over simplicity.

### Unknown file types

| Option | Description | Selected |
|--------|-------------|----------|
| Exclude unknown types | Only include files with recognized source extensions (.ts, .js, .py, etc.). Safer — avoids sending random files to AI. | ✓ |
| Include unknown types | Include files we don't recognize. More permissive but may waste tokens on irrelevant files. | |
| You decide | Leave to planner's discretion | |

**User's choice:** Exclude unknown types (Recommended)
**Notes:** User chose safety over permissiveness.

---

## Token budget management

| Option | Description | Selected |
|--------|-------------|----------|
| ~30,000 tokens | Sweet spot for Gemini 1.5 Pro. Covers most PRs, leaves room for system prompt + response. Cost: ~$0.04/review. | |
| ~50,000 tokens | More context for complex PRs. Higher cost but fewer truncations. | ✓ |
| ~10,000 tokens | Aggressive filtering. Fastest and cheapest but may miss context. | |
| You decide | Leave to planner's discretion | |

**User's choice:** ~50,000 tokens
**Notes:** User chose more context for complex PRs. Aligns with DIFF-03 requirement.

### Estimation method

| Option | Description | Selected |
|--------|-------------|----------|
| Character count / 4 | Simple heuristic: ~4 chars per token for English code. Fast, no external dependencies. Good enough for budget management. | ✓ |
| Use tiktoken library | More accurate token counting using OpenAI's tokenizer. Adds dependency but precise. | |
| You decide | Leave to planner's discretion | |

**User's choice:** Character count / 4 (Recommended)
**Notes:** User chose simplicity over precision.

### Truncation strategy

| Option | Description | Selected |
|--------|-------------|----------|
| Priority: smaller files first | Include smaller files first (more likely to have focused bugs), then add larger files until budget is hit. From ARCHITECTURE.md. | ✓ |
| Priority: more changes first | Include files with most additions/deletions first. Captures the most active areas. | |
| Priority: random/round-robin | Sample from all files evenly. Avoids bias but may miss important context. | |
| You decide | Leave to planner's discretion | |

**User's choice:** Priority: smaller files first (Recommended)
**Notes:** User chose the strategy from ARCHITECTURE.md.

### Single file overflow

| Option | Description | Selected |
|--------|-------------|----------|
| Truncate the file and include partial diff | Include the file but truncate its diff to fit. Add a note that content was truncated. | ✓ |
| Skip the file entirely | If a single file is too large, skip it completely. May miss important changes. | |
| You decide | Leave to planner's discretion | |

**User's choice:** Truncate the file and include partial diff (Recommended)
**Notes:** User chose to include partial content over skipping entirely.

---

## Binary file handling

| Option | Description | Selected |
|--------|-------------|----------|
| File extension + diff header detection | Check extension (.png, .jpg, .gif) AND look for 'Binary files' header in diff. Covers most cases. | ✓ |
| Extension only | Simpler but misses binary files with unusual extensions. | |
| Content analysis | Analyze file content for binary patterns. More accurate but complex. | |
| You decide | Leave to planner's discretion | |

**User's choice:** File extension + diff header detection (Recommended)
**Notes:** User chose the recommended option for coverage.

### Handling

| Option | Description | Selected |
|--------|-------------|----------|
| Skip entirely from diff | Don't include binary file content in the diff sent to AI. Binary content has no logic to review and wastes tokens. | ✓ |
| Include with placeholder | Include a note that binary file was modified but don't include content. | |
| You decide | Leave to planner's discretion | |

**User's choice:** Skip entirely from diff (Recommended)
**Notes:** User chose to skip binary content entirely.

### Decoding errors

| Option | Description | Selected |
|--------|-------------|----------|
| Decode with errors='replace' | Replace undecodable bytes with replacement character. Never crashes, preserves structure. From PITFALLS.md. | ✓ |
| Decode with errors='backslashreplace' | Show hex bytes for undecodable content. More verbose but preserves exact bytes. | |
| Skip on decode error | If decoding fails, skip the file entirely. Simpler but may miss valid content. | |
| You decide | Leave to planner's discretion | |

**User's choice:** Decode with errors='replace' (Recommended)
**Notes:** User chose the safe option from PITFALLS.md.

### Metadata preservation

| Option | Description | Selected |
|--------|-------------|----------|
| File path + action (added/deleted/modified) | Keep file path and whether it was added, deleted, or modified. Useful for context but no content. | ✓ |
| File path only | Minimal metadata. Just know the file exists in the diff. | |
| You decide | Leave to planner's discretion | |

**User's choice:** File path + action (added/deleted/modified) (Recommended)
**Notes:** User chose useful context without binary content.

---

## the agent's Discretion

- File structure (lib/diff/parser.ts, lib/diff/filter.ts, etc.) — left to planner's discretion
- Diff parser library choice (diffparser vs parse-diff) — left to agent's discretion based on research

## Deferred Ideas

None — discussion stayed within phase scope.
