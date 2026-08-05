# Phase 4: Review Posting - Context

**Gathered:** 2026-08-05
**Status:** Ready for planning

<domain>
## Phase Boundary

QA findings are posted on the PR as actionable inline comments, with a consolidated summary fallback that never loses feedback. This phase delivers the GitHub review creation, inline comment formatting, severity-based visual treatment, approve/request-changes flow, and 422 error handling — the final output that surfaces every finding to the developer.
</domain>

<decisions>
## Implementation Decisions

### Review Structure
- **D-01:** Use GitHub's Create Review API (`POST /repos/{owner}/{repo}/pulls/{pull_number}/reviews`) with inline comments. Single atomic review with approve/request-changes. — **Reversibility:** reversible — Switching to issue comments is localized.
- **D-02:** Include a summary body at the top of the review showing verdict + finding count + list of findings (file, line, severity, brief description). — **Reversibility:** reversible — Summary format changes are localized.
- **D-03:** Summary format: `REQUEST CHANGES — 3 issues found:\n🔴 P0 in auth.ts:15 — Token not refreshed\n🟠 P1 in parser.ts:42 — Off-by-one\n🟡 P2 in review.ts:88 — Missing error handling` — **Reversibility:** reversible — Format changes are localized.

### Comment Body Detail
- **D-04:** Each inline comment includes: severity emoji badge + quoted source line + explanation + optional suggestion in code block. Full context approach. — **Reversibility:** reversible — Comment format changes are localized.
- **D-05:** Severity display: emoji badges — 🔴 P0 Critical, 🟠 P1 High, 🟡 P2 Medium, ⚪ P3 Low (P3 filtered out per Phase 3 D-08). — **Reversibility:** reversible — Display format is localized.
- **D-06:** Suggestions displayed in fenced code blocks for easy copy-paste. — **Reversibility:** reversible — Format changes are localized.

### Summary Fallback Content
- **D-07:** When inline comments fail (GitHub 422), post consolidated summary comment with full findings: Markdown table with Severity, File, Line, Issue, Suggestion columns. — **Reversibility:** reversible — Fallback format changes are localized.
- **D-08:** Summary table format: `| 🔴 P0 | auth.ts | 15 | Token not refreshed | Add try/catch around refresh |` — **Reversibility:** reversible — Table format changes are localized.

### Batch Posting Approach
- **D-09:** Post all findings as a single review API call. All inline comments bundled in one atomic review with approve/request-changes. — **Reversibility:** reversible — Changing to file-grouped batches is additive.
- **D-10:** On 422 error during review posting, immediately abort entire review and post consolidated summary comment. No retry of individual comments. — **Reversibility:** reversible — Fallback strategy changes are localized.

### the agent's Discretion
- **D-11:** File structure (lib/review/poster.ts, lib/review/formatter.ts, etc.) is left to the planner's discretion based on codebase patterns from Phase 1-3.
- **D-12:** Exact emoji mappings and Markdown table formatting details are left to the planner's discretion.
- **D-13:** Integration point into `processWebhookBackground` is left to the planner's discretion (replacing the TODO at line 125-126).

</decisions>

<canonical_refs>
## Canonical References

**Downstream agents MUST read these before planning or implementing.**

### Project Context
- `.planning/PROJECT.md` — Project goals, constraints, tech stack decisions
- `.planning/REQUIREMENTS.md` — 26 v1 requirements with IDs (REV-01 to REV-05 map to Phase 4)
- `.planning/ROADMAP.md` — Phase structure, goals, success criteria

### Research
- `.planning/research/STACK.md` — Technology recommendations (@octokit/rest, GitHub Review API)
- `.planning/research/ARCHITECTURE.md` — System structure, component boundaries, data flow (Review Posting section)
- `.planning/research/PITFALLS.md` — Critical pitfalls (Pitfall 3: 422 errors on inline comments)

### Prior Phase Context
- `.planning/phases/01-webhook-foundation/01-CONTEXT.md` — Phase 1 decisions (error handling contract, GitHub App auth)
- `.planning/phases/02-diff-processing/02-CONTEXT.md` — Phase 2 decisions (diff parser, filter, tokenizer)
- `.planning/phases/03-ai-review-engine/03-CONTEXT.md` — Phase 3 decisions (AI output format, Finding schema, ReviewResponse)

### External References
- GitHub REST API: Create a review — `POST /repos/{owner}/{repo}/pulls/{pull_number}/reviews` with comments array
- GitHub REST API: Create a review comment — `POST /repos/{owner}/{repo}/pulls/{pull_number}/comments`
- `@octokit/rest` v22 — GitHub API client with auth, retries, rate limiting

</canonical_refs>

<code_context>
## Existing Code Insights

### Reusable Assets
- `src/lib/ai/types.ts` — `Finding`, `ReviewResponse`, `ReviewEngineOutput` schemas ready for posting
- `src/lib/github/auth.ts` — GitHub App authentication with token caching (Phase 1)
- `src/lib/github/client.ts` — Octokit client factory with authenticated instance
- `api/webhook.ts` — Background task with TODO at line 125-126 ready for Phase 4 integration

### Established Patterns
- `@octokit/rest` v22 for GitHub API calls — handles auth, retries, rate limiting
- Error handling: every step wrapped in try/catch, post PR comment on failure, always return 2xx
- Background task pattern: `void processWebhookBackground(metadata)` — non-blocking, errors caught internally
- Secrets stripping: `stripSecrets()` function prevents information disclosure in PR comments

### Integration Points
- `api/webhook.ts` background task → calls review poster after `runAIReview()` (line 125-126)
- Review poster → uses `ReviewEngineOutput` from Phase 3 AI engine
- Review poster → uses authenticated Octokit client from Phase 1
- Review poster → falls back to `octokit.rest.issues.createComment()` on 422

</code_context>

<specifics>
## Specific Ideas

- The user chose GitHub's Review API for atomicity — approve/request-changes and inline comments happen in one API call
- The user wants a summary body at the top with verdict + count + list — gives quick overview before diving into inline details
- The user wants full context in each inline comment — severity emoji, quoted source, explanation, and suggestion in code block
- The user wants Markdown table format for the fallback summary — structured, scannable, easy to compare findings
- The user chose immediate fallback on 422 — no retry complexity, ensures no findings are silently dropped

</specifics>

<deferred>
## Deferred Ideas

None — discussion stayed within phase scope.
</deferred>

---

*Phase: 4-Review Posting*
*Context gathered: 2026-08-05*
