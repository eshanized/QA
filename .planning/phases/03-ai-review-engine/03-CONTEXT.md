# Phase 3: AI Review Engine - Context

**Gathered:** 2026-08-04
**Status:** Ready for planning

<domain>
## Phase Boundary

Filtered diffs produce structured, high-confidence QA findings with accurate line references. This phase delivers the adversarial QA prompt, Gemini structured output with Zod schema, line validation against diff hunks, confidence filtering, and integration into the background task pipeline — the engine that transforms code into actionable review findings.
</domain>

<decisions>
## Implementation Decisions

### AI Prompt & Structured Output
- **D-01:** Use `@google/genai` SDK with `responseFormat` + Zod schema for guaranteed structured JSON output. — **Reversibility:** reversible — Swapping SDKs is localized to the AI client module.
- **D-02:** Two-pass approach: first pass finds issues, second pass validates each finding against source code (requires exact quote match). — **Reversibility:** costly — Removing the verification pass saves tokens/latency but loses hallucination protection; adding it later requires restructuring the prompt pipeline.
- **D-03:** Temperature 0.1-0.3 for deterministic analytical output. — **Reversibility:** reversible — Temperature is a config parameter.
- **D-04:** Structured output schema includes: file, line, severity (P0-P3), comment, quote (exact source line), confidence (0-1), suggestion (optional fix). — **Reversibility:** reversible — Schema changes are localized to Zod definition and prompt.

### Line Mapping & Validation
- **D-05:** Prefix valid line numbers in the prompt by extracting all commentable lines from parsed diff hunk boundaries. Model copies line numbers rather than generating them. — **Reversibility:** costly — Removing line prefixing reduces prompt tokens but increases hallucination risk significantly; adding it later requires prompt restructuring.
- **D-06:** Strict validation: every finding validated against parsed diff map before posting. Reject findings on lines outside hunk boundaries. Fall back to summary comment for rejected findings — never drop findings. — **Reversibility:** one-way — This is the core quality contract; changing it would require rearchitecting the validation pipeline across all phases.
- **D-07:** Require exact quote match — the model must quote the exact source line demonstrating the finding. If quote doesn't match actual source at that line, reject the finding. — **Reversibility:** reversible — Quote validation is additive; can be relaxed without breaking the pipeline.

### Confidence Filtering & Quality
- **D-08:** Filter findings by: exact quote match + confidence threshold (>= 0.8) + severity P0-P2 only. Drop P3 (low) findings. — **Reversibility:** reversible — Thresholds are config parameters; adjusting them is localized.
- **D-09:** Explicit negative instructions in prompt: "DO NOT report code style, formatting, naming conventions, documentation quality, or any aesthetic concerns. ONLY report issues where the code can break, produce wrong results, or create security vulnerabilities." — **Reversibility:** reversible — Prompt text changes are localized.

### Integration & Error Handling
- **D-10:** AI Review Engine runs sequentially in the existing background task (processWebhookBackground) after diff processing, before review posting. — **Reversibility:** reversible — Moving to separate async step is additive.
- **D-11:** Gemini timeout 240s (below Vercel's 300s maxDuration). On timeout, post PR comment explaining the review timed out, return 2xx to GitHub. — **Reversibility:** reversible — Timeout value is config; error handling follows Phase 1 contract.
- **D-12:** Zod schema validation on AI output. If validation fails, post PR comment: "AI returned malformed response — review could not complete." Return 2xx to GitHub. — **Reversibility:** one-way — This follows the Phase 1 error handling contract (ERR-01, ERR-03); changing it would require rearchitecting error flow.

### the agent's Discretion
- **D-13:** File structure (lib/ai/client.ts, lib/ai/prompt.ts, lib/ai/schema.ts, lib/ai/review.ts) is left to the planner's discretion based on codebase patterns.
- **D-14:** Exact confidence threshold (0.8) and severity cutoff (P0-P2) are config values the planner can tune.
- **D-15:** Two-pass prompt templates and exact adversarial QA wording are left to the planner's discretion, guided by the constraints in D-02, D-09.

</decisions>

<canonical_refs>
## Canonical References

**Downstream agents MUST read these before planning or implementing.**

### Project Context
- `.planning/PROJECT.md` — Project goals, constraints, tech stack decisions
- `.planning/REQUIREMENTS.md` — 26 v1 requirements with IDs (AI-01 to AI-06, PERS-01, PERS-02 map to Phase 3)
- `.planning/ROADMAP.md` — Phase structure, goals, success criteria

### Research
- `.planning/research/STACK.md` — Technology recommendations (@google/genai SDK, Zod schema, structured output)
- `.planning/research/ARCHITECTURE.md` — System structure, component boundaries, data flow (AI Review Engine section)
- `.planning/research/PITFALLS.md` — Critical pitfalls (Pitfall 2: Hallucinated line numbers, Pitfall 4: Vercel timeout, Pitfall 7: Persona bleed)

### Prior Phase Context
- `.planning/phases/01-webhook-foundation/01-CONTEXT.md` — Phase 1 decisions (error handling contract, GitHub App auth, background task pattern)
- `.planning/phases/02-diff-processing/02-CONTEXT.md` — Phase 2 decisions (diff parser, filter, tokenizer, integration points)

### External References
- `@google/genai` SDK v2.15.0 — Structured output with Zod schemas via `responseFormat` config
- `diffparser` npm package — Unified diff parser with position field for line validation
- GitHub REST API: Create a review — `POST /repos/{owner}/{repo}/pulls/{pull_number}/reviews` with comments array
- Vercel Functions: maxDuration configuration — `export const maxDuration = 300;`

</canonical_refs>

<code_context>
## Existing Code Insights

### Reusable Assets
- `src/lib/github/auth.ts` — GitHub App authentication with token caching (D-08 from Phase 1)
- `src/lib/github/client.ts` — Octokit client factory with authenticated instance
- `src/lib/github/diff.ts` — Fetch PR diff via REST API with diff media type
- `src/lib/diff/parser.ts` — Parse unified diff with diffparser, extracts position/line data
- `src/lib/diff/filter.ts` — File filtering, binary detection, extension allowlists
- `src/lib/diff/tokenizer.ts` — Token estimation, truncation to budget
- `api/webhook.ts` — Webhook handler with background task (processWebhookBackground) ready for AI integration
- `src/lib/config/constants.ts` — Environment variable keys, token budget (50K), event allowlists

### Established Patterns
- Vercel Web Handler API: export `GET`/`POST` handler functions, no Express/framework needed
- `@octokit/rest` v22 for GitHub API calls — handles auth, retries, rate limiting
- `@google/genai` SDK (NOT deprecated `@google/generative-ai`) for Gemini integration
- Error handling: every step wrapped in try/catch, post PR comment on failure, always return 2xx
- Background task pattern: `void processWebhookBackground(metadata)` — non-blocking, errors caught internally

### Integration Points
- `api/webhook.ts` background task → calls diff processor → calls AI review engine → calls review poster
- AI Review Engine → uses filtered diff from Phase 2 output
- AI Review Engine → outputs structured findings → feeds into Review Poster (Phase 4)
- AI Review Engine → uses authenticated Octokit client from Phase 1 for any needed file context fetching

</code_context>

<specifics>
## Specific Ideas

- The user explicitly chose two-pass verification (find + validate) to catch hallucinated line numbers — this shapes the prompt design and adds a second LLM call but provides strong quality guarantees.
- The user wants exact quote matching as a hard requirement — findings without verifiable source quotes are rejected.
- The adversarial QA persona is enforced through explicit negative instructions in the prompt (no style, formatting, docs feedback).
- Confidence threshold (0.8) and severity cutoff (P0-P2) are tuned for high signal-to-noise — the bot should only surface findings it's confident about.
- Timeout hierarchy: Gemini 240s < Vercel 300s ensures we can always post an error comment before function termination.

</specifics>

<deferred>
## Deferred Ideas

None — discussion stayed within phase scope.
</deferred>

---

*Phase: 3-AI Review Engine*
*Context gathered: 2026-08-04*