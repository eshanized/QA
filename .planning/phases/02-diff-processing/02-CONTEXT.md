# Phase 2: Diff Processing - Context

**Gathered:** 2026-08-04
**Status:** Ready for planning

<domain>
## Phase Boundary

Raw PR diffs are transformed into clean, token-budgeted source code ready for AI analysis. This phase delivers diff fetching, file filtering, token budget management, and binary file handling — the infrastructure that prepares code for the AI review engine in Phase 3.

</domain>

<decisions>
## Implementation Decisions

### Diff Fetching Strategy
- **D-01:** Fetch PR diff via REST API with `Accept: application/vnd.github.v3.diff` header. Returns raw unified diff — simple, minimal parsing needed. — **Reversibility:** reversible — Switching to files endpoint is localized.
- **D-02:** Extract file paths, new-line numbers, and position values from the diff. Essential for inline comment placement in Phase 4. — **Reversibility:** reversible — Adding metadata extraction is additive.
- **D-03:** On diff fetch failure (404, rate limit, etc.), post PR comment explaining the error and return 2xx to GitHub. Consistent with Phase 1 error handling contract. — **Reversibility:** reversible — Changing error handling is localized.
- **D-04:** Let Octokit handle rate limit retries with exponential backoff. Built-in, well-tested, handles most cases. — **Reversibility:** reversible — Adding custom retry logic is additive.

### File Filtering Approach
- **D-05:** Use extension-based + path-based filtering. Exclude by file extension (.lock, .png, .md) AND by path patterns (dist/, build/, node_modules/). Covers 95% of cases with minimal complexity. — **Reversibility:** reversible — Adjusting filter lists is localized.
- **D-06:** Exclude lockfiles (package-lock.json, yarn.lock), images (.png, .jpg, .gif), documentation (.md), and generated code (.min.js, dist/, build/). Standard set from PITFALLS.md. — **Reversibility:** reversible — Modifying exclusion lists is additive.
- **D-07:** Filter during diff parsing — single pass, memory efficient. Skip entire files before processing their hunks. — **Reversibility:** reversible — Changing filter implementation is localized.
- **D-08:** Exclude unknown file types — only include files with recognized source extensions (.ts, .js, .py, etc.). Safer, avoids sending random files to AI. — **Reversibility:** reversible — Changing to include unknown types is additive.

### Token Budget Management
- **D-09:** Use ~50,000 token budget for filtered diffs. Covers most PRs, leaves room for system prompt + response. Aligns with DIFF-03 requirement. — **Reversibility:** reversible — Adjusting budget is localized.
- **D-10:** Estimate tokens using character count / 4 heuristic. Simple, no external dependencies, good enough for budget management. — **Reversibility:** reversible — Switching to tiktoken is additive.
- **D-11:** Truncate by prioritizing smaller files first — include smaller files first (more focused bugs), then add larger files until budget is hit. From ARCHITECTURE.md. — **Reversibility:** reversible — Changing truncation strategy is localized.
- **D-12:** When a single file exceeds the budget, truncate the file and include partial diff with a note that content was truncated. Better than skipping entirely. — **Reversibility:** reversible — Changing overflow behavior is localized.

### Binary File Handling
- **D-13:** Detect binary files using file extension + diff header detection. Check extension (.png, .jpg, .gif) AND look for 'Binary files' header in diff. Covers most cases. — **Reversibility:** reversible — Changing detection method is localized.
- **D-14:** Skip binary files entirely from the diff sent to AI. Binary content has no logic to review and wastes tokens. — **Reversibility:** reversible — Changing to include binary content is additive.
- **D-15:** Decode binary content with errors='replace' to prevent crashes. Replace undecodable bytes with replacement character. From PITFALLS.md. — **Reversibility:** reversible — Changing decode strategy is localized.
- **D-16:** Preserve file path + action (added/deleted/modified) metadata for skipped binary files. Useful context without the binary content. — **Reversibility:** reversible — Adjusting metadata preservation is additive.

### the agent's Discretion
- **D-17:** File structure (lib/diff/parser.ts, lib/diff/filter.ts, etc.) is left to the planner's discretion based on the codebase patterns and best practices. Follow the project's established structure from Phase 1.
- **D-18:** Diff parser library choice (diffparser vs parse-diff) is left to the agent's discretion based on research recommendations.

</decisions>

<canonical_refs>
## Canonical References

**Downstream agents MUST read these before planning or implementing.**

### Project Context
- `.planning/PROJECT.md` — Project goals, constraints, tech stack decisions
- `.planning/REQUIREMENTS.md` — 26 v1 requirements with IDs (DIFF-01 to DIFF-04 map to Phase 2)
- `.planning/ROADMAP.md` — Phase structure, goals, success criteria

### Research
- `.planning/research/STACK.md` — Technology recommendations (diffparser, token estimation)
- `.planning/research/ARCHITECTURE.md` — System structure, component boundaries, data flow (Diff Processor section)
- `.planning/research/PITFALLS.md` — Critical pitfalls (Pitfall 5: Binary files, Pitfall 6: Token waste)

### Prior Phase Context
- `.planning/phases/01-webhook-foundation/01-CONTEXT.md` — Phase 1 decisions (error handling contract, GitHub App auth)

### External References
- GitHub REST API: Get a pull request diff — `Accept: application/vnd.github.v3.diff`
- `diffparser` npm package — Unified diff parser with position field
- `parse-diff` npm package — Alternative diff parser

</canonical_refs>

<code_context>
## Existing Code Insights

### Reusable Assets
- `src/lib/github/auth.ts` — GitHub App authentication with token caching (D-08 from Phase 1)
- `src/lib/github/client.ts` — Octokit client factory with authenticated instance
- `api/webhook.ts` — Webhook handler with background task stub ready for Phase 2 integration
- `src/lib/config/constants.ts` — Environment variable keys and event type allowlists

### Established Patterns
- Vercel Web Handler API: export `GET`/`POST` handler functions, no Express/framework needed
- `@octokit/rest` v22 for GitHub API calls — handles auth, retries, rate limiting
- `@google/genai` SDK (NOT deprecated `@google/generative-ai`) for Gemini integration
- Error handling: every step wrapped in try/catch, post PR comment on failure, always return 2xx

### Integration Points
- `api/webhook.ts` background task → calls diff processor with PR metadata
- Diff processor output → feeds into AI Review Engine (Phase 3)
- Diff processor → uses authenticated Octokit client from Phase 1

</code_context>

<specifics>
## Specific Ideas

- The user chose ~50,000 token budget — aligns with DIFF-03 requirement and provides good coverage for most PRs
- The user wants binary files skipped entirely — no logic to review, wastes tokens
- The user wants unknown file types excluded — safer approach to avoid sending random files to AI
- The user chose character count / 4 for token estimation — simple, no dependencies, good enough

</specifics>

<deferred>
## Deferred Ideas

None — discussion stayed within phase scope.

</deferred>

---

*Phase: 2-Diff Processing*
*Context gathered: 2026-08-04*
