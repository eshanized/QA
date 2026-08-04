# Phase 1: Webhook Foundation - Context

**Gathered:** 2026-08-04
**Status:** Ready for planning

<domain>
## Phase Boundary

A GitHub PR webhook is received, verified, and authenticated — the bot's entry point is solid and never breaks GitHub's redelivery cycle. This phase delivers the HTTP endpoint, HMAC verification, GitHub App authentication, event filtering, and the error handling framework that wraps all future phases.

</domain>

<decisions>
## Implementation Decisions

### Response Timing Strategy
- **D-01:** Return 2xx to GitHub immediately after HMAC verification + event filtering, then process the review asynchronously in a Vercel background task. — **Reversibility:** costly — Changing from async to sync later requires restructuring the handler and may break redelivery guarantees if timing assumptions are embedded.
- **D-02:** Use Vercel's background task API (`waitUntil()` or `unstable_recrawlBackgroundTask`) for async processing, not fire-and-forget promises or external queues. — **Reversibility:** reversible — Switching async mechanisms is localized to the handler.
- **D-03:** If the background review task is killed (Vercel free tier termination), accept the loss — developer can re-open the PR to trigger a new review. No retry queue or graceful degradation comment for v1. — **Reversibility:** reversible — Adding retry later is additive.
- **D-04:** Fast path (before 2xx) performs only HMAC verification + event type/action filtering. GitHub App authentication happens inside the background task, not in the fast path. — **Reversibility:** reversible — Moving auth into fast path is a localized change.

### Error Handling Framework
- **D-05:** Every step wrapped in try/catch. On failure, post a PR comment explaining the error. Always return 2xx to GitHub regardless of internal failure. — **Reversibility:** one-way — This is the core contract; changing it would require rearchitecting the error flow across all phases.

### HMAC Verification
- **D-06:** Use `@octokit/webhooks-methods` standalone `verify()` function for HMAC-SHA256 verification, not the full `@octokit/webhooks` package. Leaner, zero middleware overhead. — **Reversibility:** reversible — Swapping libraries is localized.

### Raw Body Capture
- **D-07:** Use Vercel's Web Handler API (Request/Response) which provides the raw body. Do NOT use Express or any middleware that parses JSON before signature verification — it destroys the bytes needed for HMAC. — **Reversibility:** costly — Adding middleware later requires restructuring the entire handler.

### Auth Token Caching
- **D-08:** Cache the GitHub App installation access token with ~50-minute TTL. Each webhook triggers JWT generation + token exchange; caching avoids redundant API calls on rapid PR activity. — **Reversibility:** reversible — Removing cache is localized; adding it later is also additive.

### the agent's Discretion
- **D-09:** File structure (lib/github.ts, api/webhook.ts, etc.) is left to the planner's discretion based on the codebase patterns and best practices. The agent should follow the project's established structure from PROJECT.md.
- **D-10:** TypeScript configuration (tsconfig.json) settings beyond the research recommendations (moduleResolution: "node16") are left to the agent's discretion.
- **D-11:** Package manager (npm) is locked per PROJECT.md. No decision needed.

</decisions>

<canonical_refs>
## Canonical References

**Downstream agents MUST read these before planning or implementing.**

### Project Context
- `.planning/PROJECT.md` — Project goals, constraints, tech stack decisions
- `.planning/REQUIREMENTS.md` — 26 v1 requirements with IDs (WH-01 to WH-05, ERR-01 to ERR-04 map to Phase 1)
- `.planning/ROADMAP.md` — Phase structure, goals, success criteria

### Research
- `.planning/research/STACK.md` — Technology recommendations (Gemini SDK, Octokit, diffparser)
- `.planning/research/ARCHITECTURE.md` — System structure, component boundaries, data flow
- `.planning/research/PITFALLS.md` — Critical pitfalls (HMAC raw body capture, 422 errors, binary files)

### External References
- Vercel Web Handler API — Request/Response pattern for serverless functions (no framework needed)
- `@octokit/webhooks-methods` — Standalone HMAC-SHA256 verification
- `@octokit/auth-app` — GitHub App JWT + installation token authentication

No additional external specs — requirements fully captured in decisions above.

</canonical_refs>

<code_context>
## Existing Code Insights

### Reusable Assets
- No existing codebase — this is a greenfield project. All code is new.

### Established Patterns
- Vercel Web Handler API: export `GET`/`POST` handler functions, no Express/framework needed
- `@google/genai` SDK (NOT deprecated `@google/generative-ai`) for Gemini integration
- `@octokit/rest` v22 for GitHub API calls

### Integration Points
- `/api/webhook` — Vercel serverless function entry point
- GitHub webhook → HMAC verify → filter → auth → background review pipeline

</code_context>

<specifics>
## Specific Ideas

- The user explicitly chose the adversarial QA persona (logic bugs only, zero style noise) — this shapes the prompt in Phase 3, but the error framework in Phase 1 must support posting PR comments on failure.
- The user wants the bot to be repo-agnostic by design — works off diffs and generic PR APIs, not codebase-specific indexing.

</specifics>

<deferred>
## Deferred Ideas

- **HMAC verification library choice:** User confirmed `@octokit/webhooks-methods` (leaner). No other areas were selected for discussion.
- **Auth token caching:** User did not select this for discussion — left to agent discretion (D-08).
- **Raw body capture:** User did not select this for discussion — left to agent discretion (D-07).

None — discussion stayed within phase scope.

</deferred>

---

*Phase: 1-Webhook Foundation*
*Context gathered: 2026-08-04*
